// Mô-đun so sánh điều khoản và tách biệt kết quả so khớp chữ khỏi kết luận hiệu lực pháp lý.
// Phục vụ kiểm chứng: T05 (sửa một khoản), T06 (thay thế có chuyển tiếp), T07 (phiên bản bất biến).

function normalizeForMatch(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function tokenSimilarity(a, b) {
  const setA = new Set(normalizeForMatch(a).split(" ").filter(Boolean))
  const setB = new Set(normalizeForMatch(b).split(" ").filter(Boolean))
  if (setA.size === 0 && setB.size === 0) return 1
  if (setA.size === 0 || setB.size === 0) return 0
  let overlap = 0
  for (const w of setA) {
    if (setB.has(w)) overlap++
  }
  return overlap / new Set([...setA, ...setB]).size
}

/**
 * So sánh 2 danh sách điều khoản bất biến (không làm biến đổi dữ liệu nguồn - T07).
 * Hỗ trợ phát hiện đổi số điều (renumberedFrom) khi người dùng/parser ánh xạ hoặc nội dung tương đồng cao.
 */
export function diffProvisions(oldProvisions = [], newProvisions = []) {
  const oldSnapshot = JSON.parse(JSON.stringify(oldProvisions))
  const newSnapshot = JSON.parse(JSON.stringify(newProvisions))

  const oldByKey = new Map(oldSnapshot.map((p) => [p.key, p]))
  const matchedOldKeys = new Set()
  const items = []

  for (const np of newSnapshot) {
    let op = oldByKey.get(np.key)
    let renumberedFrom = null

    if (!op && np.renumberedFrom && oldByKey.has(np.renumberedFrom)) {
      op = oldByKey.get(np.renumberedFrom)
      renumberedFrom = op.label
    }

    if (!op) {
      // Thử gợi ý tương đồng chữ (CHỈ là gợi ý đọc, KHÔNG phải kết luận hiệu lực)
      let bestMatch = null
      let bestScore = 0
      for (const candidate of oldSnapshot) {
        if (matchedOldKeys.has(candidate.key)) continue
        const score = tokenSimilarity(candidate.text, np.text)
        if (score >= 0.72 && score > bestScore) {
          bestScore = score
          bestMatch = candidate
        }
      }
      if (bestMatch) {
        op = bestMatch
        renumberedFrom = bestMatch.label
      }
    }

    if (!op) {
      items.push({
        changeType: "added",
        changeLabel: "Bổ sung",
        key: np.key,
        oldLabel: null,
        newLabel: np.label,
        oldText: "",
        newText: np.text,
        renumberedFrom: null,
        textNote: "Điều khoản mới bổ sung ở bản sau."
      })
      continue
    }

    matchedOldKeys.add(op.key)
    const oldNorm = String(op.text || "").trim()
    const newNorm = String(np.text || "").trim()

    if (oldNorm === newNorm) {
      items.push({
        changeType: "unchanged",
        changeLabel: renumberedFrom ? "Giữ nguyên (đổi số điều)" : "Giữ nguyên",
        key: np.key,
        oldLabel: op.label,
        newLabel: np.label,
        oldText: op.text,
        newText: np.text,
        renumberedFrom,
        textNote: renumberedFrom
          ? `Câu chữ giống nhau; đổi ký hiệu từ ${renumberedFrom} sang ${np.label}. Cần kiểm duyệt độc lập hiệu lực.`
          : "Câu chữ không thay đổi giữa hai bản so sánh."
      })
    } else {
      items.push({
        changeType: "modified",
        changeLabel: "Sửa đổi",
        key: np.key,
        oldLabel: op.label,
        newLabel: np.label,
        oldText: op.text,
        newText: np.text,
        renumberedFrom,
        textNote: renumberedFrom
          ? `Nội dung sửa đổi và đổi ký hiệu từ ${renumberedFrom} sang ${np.label}.`
          : "Nội dung có thay đổi giữa hai bản."
      })
    }
  }

  for (const op of oldSnapshot) {
    if (!matchedOldKeys.has(op.key)) {
      items.push({
        changeType: "removed",
        changeLabel: "Bãi bỏ / Không còn",
        key: op.key,
        oldLabel: op.label,
        newLabel: null,
        oldText: op.text,
        newText: "",
        renumberedFrom: null,
        textNote: "Không xuất hiện trong bản mới. Không tự suy diễn hiệu lực nếu chưa có căn cứ."
      })
    }
  }

  const summary = {
    unchanged: items.filter((i) => i.changeType === "unchanged").length,
    modified: items.filter((i) => i.changeType === "modified").length,
    added: items.filter((i) => i.changeType === "added").length,
    removed: items.filter((i) => i.changeType === "removed").length,
    total: items.length
  }

  return Object.freeze({
    summary: Object.freeze(summary),
    items: Object.freeze(items.map((item) => Object.freeze(item))),
    disclaimer: "Kết quả so khớp câu chữ chỉ hỗ trợ đọc đối chiếu, không thay thế kết luận hiệu lực pháp lý."
  })
}

/**
 * Đánh giá kết luận hiệu lực pháp lý tách biệt với diff câu chữ.
 * - Sửa đổi một khoản KHÔNG đánh dấu hết hiệu lực toàn bộ văn bản (T05).
 * - Văn bản thay thế phải hiển thị rõ căn cứ pháp lý và phạm vi điều khoản chuyển tiếp (T06).
 */
export function evaluateLegalRelation(relation = {}) {
  const verified = Boolean(relation.reviewedBy && String(relation.legalBasis || "").trim())
  const type = relation.relationType || "reference"
  const scope = relation.scope || "partial"

  let wholeDocExpired = false
  let legalStatusLabel = "CHƯA XÁC MINH HIỆU LỰC"

  if (verified) {
    if (type === "replaces" && scope === "whole") {
      wholeDocExpired = true
      legalStatusLabel = relation.hasTransition
        ? "Hết hiệu lực toàn bộ (có điều khoản chuyển tiếp)"
        : "Hết hiệu lực toàn bộ"
    } else if (type === "amends" || type === "supplements") {
      wholeDocExpired = false
      legalStatusLabel = "Còn hiệu lực (bị sửa đổi, bổ sung một phần)"
    } else if (type === "repeals_partial") {
      wholeDocExpired = false
      legalStatusLabel = "Còn hiệu lực (bãi bỏ một phần)"
    } else {
      legalStatusLabel = relation.customStatusLabel || "Đã ghi nhận quan hệ"
    }
  }

  return Object.freeze({
    relationType: type,
    scope,
    verified,
    wholeDocExpired,
    legalStatusLabel,
    affectedTarget: relation.affectedTarget || "Chưa nêu rõ",
    legalBasis: relation.legalBasis || null,
    effectiveAt: relation.effectiveAt || null,
    hasTransition: Boolean(relation.hasTransition),
    transitionSummary: relation.transitionSummary || null,
    reviewedBy: relation.reviewedBy || null
  })
}

// 3 ca kiểm thử cấu trúc được gắn nhãn rõ ràng (KHÔNG giả làm dữ liệu pháp lý đã nghiệm thu)
export const COMPARISON_FIXTURES = Object.freeze([
  Object.freeze({
    caseId: "T05",
    badge: "MẪU KIỂM THỬ CẤU TRÚC · SỬA ĐỔI MỘT KHOẢN",
    title: "Ca T05: Sửa đổi một khoản không làm hết hiệu lực toàn văn",
    oldDocLabel: "Văn bản gốc (mẫu minh họa)",
    newDocLabel: "Văn bản sửa đổi một khoản (mẫu minh họa)",
    oldProvisions: [
      { key: "d1", label: "Điều 1", text: "Phạm vi điều chỉnh áp dụng cho hoạt động bảo vệ môi trường trong phạm vi toàn quốc." },
      { key: "d5_k1", label: "Điều 5 khoản 1", text: "Thời hạn nộp báo cáo quan trắc định kỳ là trước ngày 15 tháng 01 hằng năm." },
      { key: "d5_k2", label: "Điều 5 khoản 2", text: "Hồ sơ báo cáo được gửi bằng bản điện tử qua cổng dịch vụ công." }
    ],
    newProvisions: [
      { key: "d1", label: "Điều 1", text: "Phạm vi điều chỉnh áp dụng cho hoạt động bảo vệ môi trường trong phạm vi toàn quốc." },
      { key: "d5_k1", label: "Điều 5 khoản 1", text: "Thời hạn nộp báo cáo quan trắc định kỳ là trước ngày 05 tháng 01 hằng năm." },
      { key: "d5_k2", label: "Điều 5 khoản 2", text: "Hồ sơ báo cáo được gửi bằng bản điện tử qua cổng dịch vụ công." }
    ],
    relation: {
      relationType: "amends",
      scope: "partial",
      affectedTarget: "Chỉ Điều 5 khoản 1",
      legalBasis: "[MẪU T05] Khoản 1 Điều 2 Nghị định sửa đổi giả lập",
      effectiveAt: "Chưa áp dụng thật (dữ liệu kiểm thử)",
      hasTransition: false,
      reviewedBy: "Oracle Kiểm thử (giả lập)"
    }
  }),
  Object.freeze({
    caseId: "T06",
    badge: "MẪU KIỂM THỬ CẤU TRÚC · THAY THẾ CÓ CHUYỂN TIẾP",
    title: "Ca T06: Văn bản thay thế toàn bộ có điều khoản chuyển tiếp",
    oldDocLabel: "Văn bản cũ (mẫu minh họa)",
    newDocLabel: "Văn bản thay thế (mẫu minh họa)",
    oldProvisions: [
      { key: "d10", label: "Điều 10", text: "Cơ quan tiếp nhận hồ sơ thẩm định đánh giá tác động môi trường trả kết quả trong 45 ngày làm việc." },
      { key: "d12", label: "Điều 12", text: "Giấy phép đã cấp trước ngày văn bản này có hiệu lực tiếp tục áp dụng theo thời hạn ghi trên giấy phép." }
    ],
    newProvisions: [
      { key: "d10", label: "Điều 10", text: "Cơ quan tiếp nhận hồ sơ thẩm định đánh giá tác động môi trường trả kết quả trong 30 ngày làm việc." },
      { key: "d14", label: "Điều 14 (Chuyển tiếp)", renumberedFrom: "d12", text: "Giấy phép đã cấp trước ngày văn bản này có hiệu lực tiếp tục áp dụng theo thời hạn ghi trên giấy phép." },
      { key: "d15", label: "Điều 15", text: "Bổ sung yêu cầu công khai báo cáo đánh giá trên hệ thống thông tin quốc gia." }
    ],
    relation: {
      relationType: "replaces",
      scope: "whole",
      affectedTarget: "Toàn bộ văn bản cũ",
      legalBasis: "[MẪU T06] Điều 14 & Điều 16 Nghị định thay thế giả lập",
      effectiveAt: "Chưa áp dụng thật (dữ liệu kiểm thử)",
      hasTransition: true,
      transitionSummary: "Hồ sơ đã tiếp nhận hợp lệ trước thời điểm thay thế tiếp tục thực hiện theo quy định cũ cho đến khi hết thời hạn chuyển tiếp.",
      reviewedBy: "Oracle Kiểm thử (giả lập)"
    }
  }),
  Object.freeze({
    caseId: "T07",
    badge: "MẪU KIỂM THỬ CẤU TRÚC · HAI PHIÊN BẢN BẤT BIẾN",
    title: "Ca T07: So sánh hai phiên bản bất biến chưa có người duyệt hiệu lực",
    oldDocLabel: "Phiên bản v1 (mẫu minh họa)",
    newDocLabel: "Phiên bản v2 (mẫu minh họa)",
    oldProvisions: [
      { key: "d2", label: "Điều 2", text: "Hợp đồng xây dựng phải được lập thành văn bản có chữ ký người đại diện hợp pháp." },
      { key: "d3", label: "Điều 3", text: "Tạm ứng hợp đồng không vượt quá 30% giá trị hợp đồng." }
    ],
    newProvisions: [
      { key: "d2", label: "Điều 2", text: "Hợp đồng xây dựng phải được lập thành văn bản có chữ ký người đại diện hợp pháp." },
      { key: "d3", label: "Điều 3", text: "Tạm ứng hợp đồng không vượt quá 25% giá trị hợp đồng, trừ trường hợp đặc thù." }
    ],
    relation: {
      relationType: "amends",
      scope: "partial",
      affectedTarget: "Điều 3",
      legalBasis: "",
      effectiveAt: null,
      hasTransition: false,
      reviewedBy: null
    }
  })
])
