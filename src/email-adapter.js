// Bộ gửi Email thông báo công khai (hỗ trợ Resend Free & Brevo Free).
// Đảm bảo:
//   - T11: Tôn trọng lựa chọn opt-out và chống gửi trùng theo (email, eventKey) + Idempotency-Key.
//   - Bảo mật: Tuyệt đối cấm gửi hồ sơ mật / nội dung mã hóa cục bộ qua email.
//   - Zero-cost Guard: Chặn gửi khi chạm ngưỡng ngày (mặc định 90 < trần 100/ngày của Resend Free).

const CONFIDENTIAL_MARKERS = ["VIETNAMLEGAL_ENCRYPTED_VAULT", "VIETNAMLEGAL_LOCAL_BACKUP", "SECRET_MARKER_VL_2026"]

function containsConfidentialContent(text) {
  const s = String(text || "")
  return CONFIDENTIAL_MARKERS.some((marker) => s.includes(marker))
}

export function createEmailNotifier({
  provider = "resend",
  apiKey = "",
  sender = "",
  maxDaily = 90,
  fetchImpl = globalThis.fetch
} = {}) {
  const normalizedProvider = String(provider || "").toLowerCase().trim()
  const key = String(apiKey || "").trim()
  const from = String(sender || "").trim()
  const sentKeys = new Set()
  let sentToday = 0

  return {
    getStats() {
      return {
        provider: normalizedProvider,
        sentToday,
        maxDaily,
        remainingToday: Math.max(0, maxDaily - sentToday),
        dedupCount: sentKeys.size
      }
    },

    async sendNotification({ recipient, eventKey, subject, text, isConfidential = false }) {
      const toEmail = String(recipient?.email || "").trim().toLowerCase()
      const cleanEventKey = String(eventKey || "").trim()
      if (!toEmail || !cleanEventKey) {
        return { ok: false, status: "invalid_input", sent: false, message: "Thiếu địa chỉ người nhận hoặc eventKey." }
      }

      // 1. Tôn trọng lựa chọn opt-out (T11)
      if (recipient?.emailOptIn !== true) {
        return { ok: true, status: "skipped_opt_out", sent: false, eventKey: cleanEventKey }
      }

      // 2. Chặn tuyệt đối dữ liệu mật đi qua email
      if (isConfidential || containsConfidentialContent(subject) || containsConfidentialContent(text)) {
        return {
          ok: false,
          status: "blocked_confidential",
          sent: false,
          message: "Đã chặn gửi email vì phát hiện dấu hiệu hồ sơ mật/cục bộ."
        }
      }

      // 3. Chống gửi trùng khi retry hoặc job chạy lặp (T11)
      const dedupKey = `${toEmail}::${cleanEventKey}`
      if (sentKeys.has(dedupKey)) {
        return { ok: true, status: "skipped_duplicate", sent: false, eventKey: cleanEventKey }
      }

      // 4. Quota guard bảo vệ hạn mức miễn phí
      if (sentToday >= maxDaily) {
        return {
          ok: false,
          status: "quota_exceeded",
          sent: false,
          message: `Đã đạt ngưỡng an toàn ${maxDaily} email/ngày. Tạm dừng gửi và không tự nâng cấp trả phí.`
        }
      }

      if (!key || !from) {
        return { ok: false, status: "not_configured", sent: false, message: "Chưa cấu hình EMAIL_API_KEY hoặc EMAIL_SENDER." }
      }

      let res
      if (normalizedProvider === "resend") {
        res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "Idempotency-Key": dedupKey
          },
          body: JSON.stringify({
            from,
            to: [toEmail],
            subject: String(subject || "Thông báo cập nhật văn bản pháp luật"),
            text: String(text || "")
          })
        })
      } else if (normalizedProvider === "brevo") {
        res = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: {
            "api-key": key,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            sender: { email: from, name: "VIETNAMLEGAL" },
            to: [{ email: toEmail }],
            subject: String(subject || "Thông báo cập nhật văn bản pháp luật"),
            textContent: String(text || "")
          })
        })
      } else {
        return { ok: false, status: "unsupported_provider", sent: false, message: `Nhà cung cấp không được hỗ trợ: ${normalizedProvider}` }
      }

      if (res.status === 429) {
        return { ok: false, status: "quota_exceeded", sent: false, message: "Nhà cung cấp email báo vượt hạn mức (HTTP 429)." }
      }

      if (!res.ok) {
        return { ok: false, status: "provider_error", sent: false, httpStatus: res.status, message: `Dịch vụ email trả mã lỗi HTTP ${res.status}.` }
      }

      let messageId = null
      try {
        const json = await res.json()
        messageId = json?.id || json?.messageId || null
      } catch {
        // bỏ qua nếu response rỗng
      }

      sentKeys.add(dedupKey)
      sentToday++
      return { ok: true, status: "sent", sent: true, messageId, eventKey: cleanEventKey }
    }
  }
}
