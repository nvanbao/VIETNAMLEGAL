// Bộ tách cấu trúc văn bản pháp luật Việt Nam: Phần -> Chương -> Mục -> Điều -> Khoản -> Điểm.
// Kèm trích xuất ứng viên quan hệ (cần người duyệt xác nhận) và nhận diện PDF scan cần OCR thủ công.

export function normalizeLegalText(raw) {
  return String(raw || "")
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function makeKey(prefix, token, ordinal) {
  const clean = String(token || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
  return `${prefix}_${clean || ordinal}`
}

/**
 * Phân tách văn bản pháp luật thành mảng node cây phẳng có parentKey ổn định.
 * Hỗ trợ: Phần, Chương, Mục, Điều (kể cả Điều 14a, 14b), Khoản (1., 2.), Điểm (a), b), đ)).
 */
export function parseLegalStructure(rawText) {
  const text = normalizeLegalText(rawText)
  if (!text) return []

  const lines = text.split("\n")
  const nodes = []
  let ordinal = 0

  let curPart = null
  let curChapter = null
  let curSection = null
  let curArticle = null
  let curClause = null
  let activeNode = null

  const pushNode = (kind, label, token, bodyText, parentKey) => {
    ordinal++
    const keyBase = parentKey ? `${parentKey}__${makeKey(kind, token, ordinal)}` : makeKey(kind, token, ordinal)
    const node = {
      key: keyBase,
      kind,
      label: label.trim(),
      parentKey: parentKey || null,
      ordinal,
      text: String(bodyText || "").trim()
    }
    nodes.push(node)
    activeNode = node
    return node
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    let m
    if ((m = line.match(/^(Phần\s+(?:thứ\s+)?[IVXLC0-9]+)[.:\s-]*(.*)$/i))) {
      curPart = pushNode("part", m[1], m[1], m[2], null)
      curChapter = curSection = curArticle = curClause = null
      continue
    }
    if ((m = line.match(/^(Chương\s+[IVXLC0-9]+[a-zA-Z]?)[.:\s-]*(.*)$/i))) {
      curChapter = pushNode("chapter", m[1], m[1], m[2], curPart?.key || null)
      curSection = curArticle = curClause = null
      continue
    }
    if ((m = line.match(/^(Mục\s+[0-9]+[a-zA-Z]?)[.:\s-]*(.*)$/i))) {
      curSection = pushNode("section", m[1], m[1], m[2], curChapter?.key || curPart?.key || null)
      curArticle = curClause = null
      continue
    }
    if ((m = line.match(/^(Điều\s+(\d+[a-zA-Z]?))[.:\s]+(.*)$/i))) {
      curArticle = pushNode("article", m[1], `d${m[2]}`, m[3], curSection?.key || curChapter?.key || curPart?.key || null)
      curClause = null
      continue
    }
    if (curArticle && (m = line.match(/^(\d+)\.\s+(.*)$/))) {
      curClause = pushNode("clause", `Khoản ${m[1]}`, `k${m[1]}`, m[2], curArticle.key)
      continue
    }
    if ((curClause || curArticle) && (m = line.match(/^([a-zđ])\)\s+(.*)$/i))) {
      pushNode("point", `Điểm ${m[1]})`, `pt_${m[1]}`, m[2], (curClause || curArticle).key)
      continue
    }

    if (activeNode) {
      activeNode.text = activeNode.text ? `${activeNode.text}\n${line}` : line
    }
  }

  return nodes
}

/**
 * Quét sơ bộ các câu/điều có dấu hiệu sửa đổi, bổ sung, thay thế, bãi bỏ, hướng dẫn, chuyển tiếp.
 * Mọi kết quả chỉ là ứng viên (candidate) — bắt buộc người duyệt chuyên môn xác nhận.
 */
export function extractRelationCandidates(rawText) {
  const text = normalizeLegalText(rawText)
  if (!text) return []

  const patterns = [
    { type: "replaces", re: /(thay thế\s+(?:Nghị định|Luật|Thông tư|Quyết định|Bộ luật)[^.;\n]*)/gi },
    { type: "amends", re: /(sửa đổi,\s*bổ sung\s+(?:một số điều của\s+)?(?:Nghị định|Luật|Thông tư|Quyết định|Bộ luật|khoản|điều)[^.;\n]*)/gi },
    { type: "repeals", re: /(bãi bỏ\s+(?:toàn bộ\s+|một số điều của\s+)?(?:Nghị định|Luật|Thông tư|Quyết định|khoản|điều)[^.;\n]*)/gi },
    { type: "guides", re: /(quy định chi tiết\s+(?:một số điều\s+)?(?:của\s+)?(?:Luật|Nghị định|Bộ luật)[^.;\n]*)/gi },
    { type: "transition", re: /(điều khoản chuyển tiếp[^.\n]*|tiếp tục (?:áp dụng|thực hiện) theo quy định[^.;\n]*)/gi }
  ]

  const candidates = []
  const seen = new Set()
  for (const { type, re } of patterns) {
    let m
    while ((m = re.exec(text)) !== null) {
      const excerpt = m[1].trim().slice(0, 240)
      const dedup = `${type}::${excerpt.toLowerCase()}`
      if (seen.has(dedup)) continue
      seen.add(dedup)
      candidates.push({
        type,
        excerpt,
        candidate: true,
        requiresHumanReview: true
      })
    }
  }
  return candidates
}

/**
 * Nhận diện tệp PDF dạng ảnh scan không có lớp chữ (cấm chạy OCR trên Cloudflare Workers Free).
 */
export function detectPdfScanNeedsOcr({ textLength = 0, pageCount = 1, hasImages = false } = {}) {
  const safePages = Math.max(1, Number(pageCount) || 1)
  const charsPerPage = Math.max(0, Number(textLength) || 0) / safePages
  if (charsPerPage < 40 && (hasImages || Number(textLength) === 0)) {
    return {
      needsOcr: true,
      status: "NEEDS_OCR_MANUAL",
      charsPerPage: Math.round(charsPerPage),
      reason: "Tệp PDF có ít hoặc không có lớp văn bản (khả năng cao là bản scan). Đánh dấu chờ xử lý OCR bên ngoài Workers Free."
    }
  }
  return {
    needsOcr: false,
    status: "TEXT_LAYER_AVAILABLE",
    charsPerPage: Math.round(charsPerPage),
    reason: "Có đủ lớp văn bản để phân tách tự động."
  }
}
