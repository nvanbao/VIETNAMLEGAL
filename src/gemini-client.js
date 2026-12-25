// Bộ kết nối Gemini API Free Tier cho dữ liệu pháp luật CÔNG KHAI.
// - Đặt API key trong header `x-goog-api-key` (KHÔNG đặt trên URL, KHÔNG in ra log).
// - Trả về JSON { answer, citations[] } để validateCitations() kiểm chứng 100% trích dẫn (T13).
// - Khi gặp HTTP 429, ném lỗi QUOTA_EXCEEDED để dừng êm và giữ tìm kiếm hoạt động (T12).

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
const DEFAULT_FALLBACK_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.5-flash"]

function parseModelJson(rawText) {
  const trimmed = String(rawText || "").trim()
  if (!trimmed) return { answer: "", citations: [] }
  // Bóc lớp ```json ... ``` nếu model vô tình bao lại
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()
  const parsed = JSON.parse(unwrapped)
  return {
    answer: String(parsed?.answer || "").trim(),
    citations: Array.isArray(parsed?.citations)
      ? parsed.citations.map((c) => ({
          docId: String(c?.docId || "").trim(),
          provisionLabel: c?.provisionLabel ? String(c.provisionLabel).trim() : null
        }))
      : []
  }
}

export function createGeminiModelClient({
  apiKey,
  model = "gemini-3.1-flash-lite",
  fallbackModels = DEFAULT_FALLBACK_MODELS,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000
} = {}) {
  const key = String(apiKey || "").trim()
  if (!key) {
    throw new Error("GEMINI_API_KEY_MISSING: Chưa cấu hình khóa Gemini API.")
  }

  const modelOrder = Array.from(new Set([model, ...fallbackModels].filter(Boolean)))

  return async function geminiModelClient({ systemPrompt, userPrompt, context = [] }) {
    const contextByDoc = new Map(context.map((c) => [c.docId, c]))
    const contextList = context.map((c) => c.docId).filter(Boolean).join(", ")
    const instruction = [
      systemPrompt,
      `Các số hiệu (docId) hợp lệ duy nhất: ${contextList}.`,
      "BẮT BUỘC trả về JSON hợp lệ với đúng 2 trường:",
      '{"answer": "câu trả lời tiếng Việt ngắn gọn, rõ căn cứ, không tư vấn thay chuyên gia", "citations": [{"docId": "ghi đúng số hiệu đầy đủ như 72/2020/QH14, KHÔNG dùng số thứ tự 1, 2", "provisionLabel": null}]}',
      "Không tạo ra docId không nằm trong danh sách số hiệu hợp lệ."
    ].join("\n")

    let lastError = null

    for (const candidateModel of modelOrder) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${GEMINI_API_BASE}/${encodeURIComponent(candidateModel)}:generateContent`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": key
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json"
            }
          }),
          signal: controller.signal
        })

        if (res.status === 429) {
          const err = new Error("Đã đạt giới hạn hạn mức Gemini API Free Tier (HTTP 429).")
          err.status = 429
          err.code = "QUOTA_EXCEEDED"
          throw err
        }

        if (res.status === 404) {
          lastError = new Error(`Model ${candidateModel} không khả dụng (HTTP 404).`)
          continue
        }

        if (!res.ok) {
          let detail = `HTTP ${res.status}`
          try {
            const errJson = await res.json()
            if (errJson?.error?.message) detail = `${detail}: ${errJson.error.message}`
          } catch {
            // bỏ qua lỗi đọc body
          }
          const err = new Error(`Gemini API lỗi (${detail})`)
          err.status = res.status
          throw err
        }

        const data = await res.json()
        const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("") || ""
        const parsed = parseModelJson(rawText)

        // Bổ sung metadata title/sourceUrl/effectiveStatus từ context đã duyệt (KHÔNG tin dữ liệu ngoài)
        const enrichedCitations = parsed.citations.map((c) => {
          const meta = contextByDoc.get(c.docId)
          return {
            docId: c.docId,
            provisionLabel: c.provisionLabel,
            title: meta?.title || "",
            sourceUrl: meta?.sourceUrl || "",
            effectiveStatus: meta?.effectiveStatus || "CHƯA XÁC MINH HIỆU LỰC"
          }
        })

        return {
          model: candidateModel,
          answer: parsed.answer,
          citations: enrichedCitations
        }
      } catch (err) {
        if (err?.status === 429 || err?.code === "QUOTA_EXCEEDED") throw err
        lastError = err
        if (err?.status && err.status !== 404) throw err
      } finally {
        clearTimeout(timer)
      }
    }

    throw lastError || new Error("Không tìm thấy mô hình Gemini Free khả dụng.")
  }
}
