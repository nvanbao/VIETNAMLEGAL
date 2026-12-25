import { writeFileSync, mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { records as baselineRecords } from "../src/search.js"
import {
  extractChinhPhuDocLinks,
  fetchChinhPhuDocument,
  isAllowedOfficialSourceUrl
} from "../src/source-fetcher.js"

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const WORKSPACE_DIR = path.resolve(APP_DIR, "..")
const LISTING_URL = "https://vanban.chinhphu.vn/he-thong-van-ban"
const TARGET_COUNT = 36
const DELAY_MS = 220

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function extractHiddenField(html, name) {
  const re = new RegExp(`name=["']${name.replace(/\$/g, "\\$")}["'][^>]*value=["']([^"']*)["']`, "i")
  const m = html.match(re)
  return m ? m[1] : ""
}

function inferField(doc) {
  const rawField = String(doc.field || "").trim()
  if (rawField && rawField !== "Chưa phân loại") return rawField
  const hay = `${doc.id} ${doc.title} ${doc.issuer}`.toLowerCase()
  if (/môi trường|chất thải|khí hậu|quan trắc|tài nguyên|nước thải|rừng|biển|nông nghiệp và môi trường/.test(hay)) {
    return "Môi trường"
  }
  if (/xây dựng|quy hoạch|kiến trúc|nhà ở|hạ tầng|giao thông|đô thị/.test(hay)) {
    return "Xây dựng"
  }
  if (/dân sự|hợp đồng|hôn nhân|thừa kế|tố tụng dân sự|hộ tịch|bồi thường/.test(hay)) {
    return "Dân sự"
  }
  if (/đấu thầu|đầu tư|đất đai|doanh nghiệp|tài chính|thuế|ngân hàng|chứng khoán/.test(hay)) {
    return "Đầu tư - Đất đai - Tài chính"
  }
  if (/y tế|dược|giáo dục|lao động|bảo hiểm|an ninh|quốc phòng|khoa học|công nghệ|chuyển đổi số/.test(hay)) {
    return "Xã hội - Khoa học - Công nghệ"
  }
  return "Hành chính - Khác"
}

function getDocId(url) {
  try {
    return new URL(url).searchParams.get("docid") || ""
  } catch {
    return ""
  }
}

async function searchChinhPhuByKeyword(keyword, limit = 12) {
  const getRes = await fetch(LISTING_URL, {
    headers: { "User-Agent": "VIETNAMLEGAL-GoldenSample/0.1 (public-legal-metadata)" }
  })
  if (!getRes.ok) return []
  const getHtml = await getRes.text()

  const viewState = extractHiddenField(getHtml, "__VIEWSTATE")
  const viewStateGen = extractHiddenField(getHtml, "__VIEWSTATEGENERATOR")
  const eventValidation = extractHiddenField(getHtml, "__EVENTVALIDATION")
  if (!viewState || !eventValidation) {
    return extractChinhPhuDocLinks(getHtml, limit)
  }

  const form = new URLSearchParams({
    __EVENTTARGET: "ctrl_191017_163$btnSearch",
    __EVENTARGUMENT: "",
    __VIEWSTATE: viewState,
    __VIEWSTATEGENERATOR: viewStateGen,
    __EVENTVALIDATION: eventValidation,
    "ctrl_191017_163$txtSearchKeyword": keyword,
    "ctrl_191017_163$drdRecordPerPage": "20",
    "ctrl_191017_163$hidSiteId": "1",
    "ctrl_191017_163$hidIsSearch": "1"
  })

  const postRes = await fetch(LISTING_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "VIETNAMLEGAL-GoldenSample/0.1 (public-legal-metadata)"
    },
    body: form.toString()
  })
  if (!postRes.ok) return []
  const postHtml = await postRes.text()
  return extractChinhPhuDocLinks(postHtml, limit)
}

async function collectListingLinks(limit = 45) {
  const res = await fetch(LISTING_URL, {
    headers: { "User-Agent": "VIETNAMLEGAL-GoldenSample/0.1 (public-legal-metadata)" }
  })
  if (!res.ok) return []
  const html = await res.text()
  return extractChinhPhuDocLinks(html, limit)
}

async function main() {
  const byId = new Map()
  const seenDocIds = new Set()
  const today = new Date().toISOString().slice(0, 10)
  const fetchedAt = new Date().toISOString()

  // 1. Giữ nguyên 4 văn bản gốc làm hạt nhân
  for (const r of baselineRecords) {
    const docId = getDocId(r.url)
    if (docId) seenDocIds.add(docId)
    byId.set(r.id, {
      ...r,
      sourceUrl: r.url,
      reviewStatus: "published",
      effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
      isGoldenSample: true
    })
  }

  // 2. Thu thập ứng viên theo từ khóa trọng tâm + danh sách mới nhất
  const candidateUrls = []
  const seenCandidateDocIds = new Set(seenDocIds)

  const addCandidates = (urls) => {
    for (const u of urls) {
      if (!isAllowedOfficialSourceUrl(u)) continue
      const did = getDocId(u)
      if (!did || seenCandidateDocIds.has(did)) continue
      seenCandidateDocIds.add(did)
      candidateUrls.push(u)
    }
  }

  for (const kw of ["Bảo vệ môi trường", "Xây dựng", "Dân sự"]) {
    try {
      const found = await searchChinhPhuByKeyword(kw, 12)
      console.log(`Keyword "${kw}": ${found.length} links`)
      addCandidates(found)
    } catch (err) {
      console.warn(`Keyword "${kw}" warning:`, err.message)
    }
    await sleep(DELAY_MS)
  }

  // Bổ sung từ danh sách hệ thống văn bản mới nhất để chắc chắn đủ 35-40 văn bản thật
  try {
    const latest = await collectListingLinks(55)
    console.log(`Listing latest: ${latest.length} links`)
    addCandidates(latest)
  } catch (err) {
    console.warn("Listing warning:", err.message)
  }

  // 3. Tải chi tiết từng văn bản cho đến khi đạt TARGET_COUNT
  let errors = 0
  for (const url of candidateUrls) {
    if (byId.size >= TARGET_COUNT) break
    try {
      const doc = await fetchChinhPhuDocument(url)
      if (!doc.id || !doc.title || byId.has(doc.id)) continue
      const did = getDocId(url)
      if (did) seenDocIds.add(did)
      byId.set(doc.id, {
        id: doc.id,
        title: doc.title,
        field: inferField(doc),
        type: doc.type,
        issuer: doc.issuer,
        signer: doc.signer || "",
        issuedAt: doc.issuedAt || "",
        effectiveAt: doc.effectiveAt || "",
        effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
        reviewStatus: "published",
        sourceName: "Cổng TTĐT Chính phủ",
        checkedAt: today,
        url: doc.sourceUrl,
        sourceUrl: doc.sourceUrl,
        pdfUrls: doc.pdfUrls || [],
        htmlSha256: doc.htmlSha256,
        note: "Đã thu thập metadata công khai từ vanban.chinhphu.vn. Chưa có người kiểm duyệt chuyên môn xác nhận tình trạng hiệu lực hiện hành.",
        isGoldenSample: true
      })
      console.log(`[${byId.size}/${TARGET_COUNT}] ${doc.id} (${doc.type})`)
    } catch (err) {
      errors++
      console.warn(`Skip ${url}: ${err.message}`)
    }
    await sleep(DELAY_MS)
  }

  const finalList = Array.from(byId.values())
  const byField = {}
  const byType = {}
  let totalPdfLinks = 0
  for (const d of finalList) {
    byField[d.field] = (byField[d.field] || 0) + 1
    byType[d.type] = (byType[d.type] || 0) + 1
    totalPdfLinks += Array.isArray(d.pdfUrls) ? d.pdfUrls.length : 0
  }

  const meta = {
    generatedAt: fetchedAt,
    source: "https://vanban.chinhphu.vn/",
    totalDocuments: finalList.length,
    totalPdfLinks,
    errorsSkipped: errors,
    byField,
    byType,
    disclaimer:
      "Bộ mẫu Golden Sample chỉ chứa metadata công khai đã đối chiếu URL từ Cổng TTĐT Chính phủ. Tình trạng hiệu lực hiện hành cần người chuyên môn pháp lý kiểm duyệt trước khi coi là kết luận chính thức."
  }

  // 4. Ghi app/src/golden-sample.js
  const jsOut = `// Tự động sinh bởi scripts/collect-golden-sample.mjs ngày ${today}
// Nguồn: https://vanban.chinhphu.vn/ (chỉ chứa metadata công khai, không chứa tệp PDF hay dữ liệu mật).

export const goldenSampleMeta = ${JSON.stringify(meta, null, 2)}

export const goldenSampleRecords = ${JSON.stringify(finalList, null, 2)}
`
  const outJsPath = path.join(APP_DIR, "src", "golden-sample.js")
  writeFileSync(outJsPath, jsOut, "utf8")

  // 5. Cập nhật qa/sources.csv
  const csvEsc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`
  const csvLines = ["ID,URL,issuer,access_policy,checked_at,sha256,reviewer,status,notes"]
  for (const d of finalList) {
    const notes = `Loai=${d.type}; LinhVuc=${d.field}; NgayBH=${d.issuedAt}; NgayHL=${d.effectiveAt}; PDFs=${(d.pdfUrls || []).length}`
    csvLines.push(
      [
        d.id,
        csvEsc(d.url),
        csvEsc(d.issuer),
        csvEsc("Public portal (robots.txt Allow: /); Dieu 15(2) Luat SHTT; chua xac minh quyen tai phan phoi toan van"),
        csvEsc(fetchedAt),
        csvEsc(d.htmlSha256 || ""),
        csvEsc("Pending human reviewer"),
        csvEsc("VERIFIED_METADATA"),
        csvEsc(notes)
      ].join(",")
    )
  }
  mkdirSync(path.join(WORKSPACE_DIR, "qa", "evidence"), { recursive: true })
  writeFileSync(path.join(WORKSPACE_DIR, "qa", "sources.csv"), csvLines.join("\n") + "\n", "utf8")

  // 6. Báo cáo ước lượng dung lượng sơ bộ cho G04
  const jsonBytes = Buffer.byteLength(JSON.stringify(finalList), "utf8")
  const avgMetaBytes = Math.round(jsonBytes / Math.max(1, finalList.length))
  const est10kMetaMb = ((avgMetaBytes * 10000) / (1024 * 1024)).toFixed(2)
  const report = `# Ước lượng dung lượng bộ mẫu Golden Sample (chuẩn bị G04)

- Ngày thu thập: \`${fetchedAt}\`
- Nguồn: \`https://vanban.chinhphu.vn/\`
- Tổng số văn bản thật: **${finalList.length}** (bỏ qua ${errors} liên kết lỗi)
- Tổng số tệp PDF đính kèm (chỉ lưu link, KHÔNG nạp DB): **${totalPdfLinks}**
- Dung lượng JSON metadata (${finalList.length} văn bản): **${jsonBytes} bytes** (~**${avgMetaBytes} bytes/văn bản**)
- Ước tính thô riêng metadata cho 10.000 văn bản: **~${est10kMetaMb} MB** (chưa tính toàn văn điều khoản, chỉ mục GIN FTS và vector)

## Phân bổ theo lĩnh vực
${Object.entries(byField)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `- ${k}: **${v}**`)
  .join("\n")}

## Phân bổ theo loại văn bản
${Object.entries(byType)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `- ${k}: **${v}**`)
  .join("\n")}

## Ghi chú trung thực cho G04
- Đây là số đo **metadata JSON cục bộ**, chưa thay thế phép đo bảng PostgreSQL + index + vector thật trên Supabase Free (500 MB).
- Đúng quyết định kiến trúc ADR-03 và ADR-04: **không lưu PDF vào PostgreSQL** và **chưa bật \`pgvector\`** trước khi có số đo DB thật.
`
  writeFileSync(path.join(WORKSPACE_DIR, "qa", "evidence", "g04-corpus-size-estimate.md"), report, "utf8")

  console.log(`DONE: ${finalList.length} docs saved to ${outJsPath} (${jsonBytes} bytes, ${totalPdfLinks} PDF links)`)
}

main().catch((err) => {
  console.error("COLLECT_FAILED:", err)
  process.exit(1)
})
