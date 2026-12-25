// Mô-đun quét và phân tích văn bản công khai từ Cổng Thông tin điện tử Chính phủ (vanban.chinhphu.vn).
// Chỉ chạy phía server cục bộ để đọc dữ liệu công khai; KHÔNG chạm dữ liệu mật.

const CHINHPHU_ORIGIN = "https://vanban.chinhphu.vn"
const CHINHPHU_HOST = "vanban.chinhphu.vn"
const DEFAULT_TIMEOUT_MS = 15000

const HTML_ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " "
}

function decodeHtmlEntities(input) {
  return String(input || "")
    .replace(/&(?:amp|lt|gt|quot|nbsp|#39|#x27);/gi, (m) => HTML_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""
    })
}

function stripTagsAndCollapse(raw) {
  return decodeHtmlEntities(String(raw || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
}

function extractTableValue(html, labelPattern) {
  const re = new RegExp(`${labelPattern}[\\s\\S]*?<td[^>]*>([\\s\\S]*?)<\\/td>`, "i")
  const m = String(html || "").match(re)
  return m ? stripTagsAndCollapse(m[1]) : ""
}

function normalizeDateVi(raw) {
  const value = String(raw || "").trim()
  const m = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)
  if (!m) return value
  return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}`
}

async function computeSha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ""))
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Chỉ cho phép https://vanban.chinhphu.vn/... để chống SSRF và chặn truy cập host nội bộ/lạ.
 */
export function isAllowedOfficialSourceUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false
  try {
    const parsed = new URL(rawUrl.trim())
    return parsed.protocol === "https:" && parsed.hostname === CHINHPHU_HOST
  } catch {
    return false
  }
}

/**
 * Trích tối đa `limit` liên kết văn bản duy nhất (docid=...) từ HTML trang chủ vanban.chinhphu.vn.
 */
export function extractChinhPhuDocLinks(homeHtml, limit = 5) {
  const seen = new Set()
  const links = []
  const re = /href=["']([^"'#]*docid=\d+[^"']*)["']/gi
  let match

  while ((match = re.exec(String(homeHtml || ""))) !== null) {
    const rawHref = decodeHtmlEntities(match[1]).trim()
    let fullUrl
    try {
      fullUrl = new URL(rawHref, `${CHINHPHU_ORIGIN}/`).toString()
    } catch {
      continue
    }
    if (!isAllowedOfficialSourceUrl(fullUrl)) continue
    const docId = new URL(fullUrl).searchParams.get("docid")
    if (!docId || seen.has(docId)) continue
    seen.add(docId)
    links.push(fullUrl)
    if (links.length >= limit) break
  }

  return links
}

/**
 * Phân tích trang chi tiết văn bản của vanban.chinhphu.vn thành bản ghi metadata chuẩn.
 */
export async function parseChinhPhuDetailHtml(html, sourceUrl) {
  const text = String(html || "")
  const id = extractTableValue(text, "Số ký hiệu")
  const title = extractTableValue(text, "Trích yếu")
  const type = extractTableValue(text, "Loại văn bản") || "Chưa phân loại"
  const issuer = extractTableValue(text, "Cơ quan ban hành") || "Chưa xác minh"
  const signer = extractTableValue(text, "Người ký")
  const fieldRaw = extractTableValue(text, "Lĩnh vực")
  const issuedAt = normalizeDateVi(extractTableValue(text, "Ngày ban hành"))
  const effectiveAt = normalizeDateVi(extractTableValue(text, "Ngày có hiệu lực"))

  const pdfSet = new Set()
  const pdfRe = /https?:\/\/datafiles\.chinhphu\.vn\/[^"'\s<>]+\.pdf/gi
  let pm
  while ((pm = pdfRe.exec(text)) !== null) {
    pdfSet.add(decodeHtmlEntities(pm[0]))
  }

  const htmlSha256 = await computeSha256Hex(text)
  return {
    id,
    title,
    type,
    issuer,
    signer,
    field: fieldRaw || "Chưa phân loại",
    issuedAt,
    effectiveAt,
    url: sourceUrl,
    sourceUrl,
    sourceName: "Cổng TTĐT Chính phủ",
    pdfUrls: Array.from(pdfSet),
    htmlSha256,
    fetchedAt: new Date().toISOString()
  }
}

async function fetchTextWithTimeout(url, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "VIETNAMLEGAL-LocalCheck/0.1 (public-legal-metadata)"
      }
    })
    if (!res.ok) {
      throw new Error(`Nguồn trả mã HTTP ${res.status}`)
    }
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Tải và phân tích 1 văn bản cụ thể từ https://vanban.chinhphu.vn/...
 */
export async function fetchChinhPhuDocument(rawUrl, fetchImpl = globalThis.fetch) {
  const url = String(rawUrl || "").trim()
  if (!isAllowedOfficialSourceUrl(url)) {
    const err = new Error("Chỉ hỗ trợ đường dẫn chính thức thuộc https://vanban.chinhphu.vn/.")
    err.code = "DISALLOWED_SOURCE_URL"
    throw err
  }
  const html = await fetchTextWithTimeout(url, fetchImpl)
  const doc = await parseChinhPhuDetailHtml(html, url)
  if (!doc.id || !doc.title) {
    const err = new Error("Không trích xuất được số hiệu hoặc trích yếu từ trang nguồn.")
    err.code = "PARSE_FAILED"
    throw err
  }
  return doc
}

/**
 * Quét danh sách văn bản mới nhất từ trang chủ vanban.chinhphu.vn.
 */
export async function checkChinhPhuUpdates({ limit = 5, fetchImpl = globalThis.fetch } = {}) {
  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 5))
  const homeUrl = `${CHINHPHU_ORIGIN}/`
  const homeHtml = await fetchTextWithTimeout(homeUrl, fetchImpl)
  const links = extractChinhPhuDocLinks(homeHtml, safeLimit)
  const items = []
  const errors = []

  for (const link of links) {
    try {
      const doc = await fetchChinhPhuDocument(link, fetchImpl)
      items.push(doc)
    } catch (err) {
      errors.push({ url: link, message: err?.message || "Lỗi không xác định" })
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    source: homeUrl,
    foundLinks: links.length,
    items,
    errors
  }
}
