import test from "node:test"
import assert from "node:assert/strict"
import {
  isAllowedOfficialSourceUrl,
  extractChinhPhuDocLinks,
  parseChinhPhuDetailHtml,
  checkChinhPhuUpdates
} from "../src/source-fetcher.js"

const SAMPLE_HOME_HTML = `
  <a href="/?pageid=27160&amp;docid=220872">Văn bản 1</a>
  <a href="/?pageid=27160&amp;docid=220872">Văn bản 1 trùng</a>
  <a href="https://vanban.chinhphu.vn/?pageid=27160&amp;docid=220867">Văn bản 2</a>
  <a href="https://example.com/?docid=999999">Host lạ</a>
  <a href="/?pageid=27160&amp;docid=220851">Văn bản 3</a>
`

const SAMPLE_DETAIL_HTML = `
  <table>
    <tr><td>Số ký hiệu</td><td>65/2026/TT-BYT</td></tr>
    <tr><td>Ngày ban hành</td><td>25-12-2026</td></tr>
    <tr><td>Ngày có hiệu lực</td><td>01-03-2027</td></tr>
    <tr><td>Loại văn bản</td><td>Thông tư</td></tr>
    <tr><td>Cơ quan ban hành</td><td>Bộ Y tế</td></tr>
    <tr><td>Người ký</td><td>Nguyễn Văn A</td></tr>
    <tr><td>Trích yếu</td><td>Quy định ti&ecirc;u chuẩn chế biến dược liệu</td></tr>
  </table>
  <a href="https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/65-byt.signed.pdf">PDF</a>
`

test("isAllowedOfficialSourceUrl chỉ chấp nhận https://vanban.chinhphu.vn", () => {
  assert.equal(isAllowedOfficialSourceUrl("https://vanban.chinhphu.vn/?pageid=27160&docid=220872"), true)
  assert.equal(isAllowedOfficialSourceUrl("http://vanban.chinhphu.vn/?docid=1"), false)
  assert.equal(isAllowedOfficialSourceUrl("https://evil.example.com/?docid=1"), false)
  assert.equal(isAllowedOfficialSourceUrl("http://127.0.0.1:11434/api/generate"), false)
  assert.equal(isAllowedOfficialSourceUrl("file:///etc/passwd"), false)
})

test("extractChinhPhuDocLinks loại trùng, bỏ host lạ và tôn trọng limit", () => {
  const links = extractChinhPhuDocLinks(SAMPLE_HOME_HTML, 2)
  assert.deepEqual(links, [
    "https://vanban.chinhphu.vn/?pageid=27160&docid=220872",
    "https://vanban.chinhphu.vn/?pageid=27160&docid=220867"
  ])
})

test("parseChinhPhuDetailHtml trích đúng metadata, PDF link và SHA-256", async () => {
  const url = "https://vanban.chinhphu.vn/?pageid=27160&docid=220872"
  const doc = await parseChinhPhuDetailHtml(SAMPLE_DETAIL_HTML, url)
  assert.equal(doc.id, "65/2026/TT-BYT")
  assert.equal(doc.type, "Thông tư")
  assert.equal(doc.issuer, "Bộ Y tế")
  assert.equal(doc.signer, "Nguyễn Văn A")
  assert.equal(doc.issuedAt, "25/12/2026")
  assert.equal(doc.effectiveAt, "01/03/2027")
  assert.equal(doc.field, "Chưa phân loại")
  assert.equal(doc.sourceUrl, url)
  assert.deepEqual(doc.pdfUrls, ["https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/65-byt.signed.pdf"])
  assert.equal(doc.htmlSha256.length, 64)
})

test("checkChinhPhuUpdates xử lý bình thường và bỏ qua link lỗi riêng lẻ", async () => {
  const mockFetch = async (url) => {
    if (url === "https://vanban.chinhphu.vn/") {
      return { ok: true, status: 200, text: async () => SAMPLE_HOME_HTML }
    }
    if (url.includes("220872")) {
      return { ok: true, status: 200, text: async () => SAMPLE_DETAIL_HTML }
    }
    return { ok: false, status: 500, text: async () => "error" }
  }
  const result = await checkChinhPhuUpdates({ limit: 3, fetchImpl: mockFetch })
  assert.equal(result.foundLinks, 3)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].id, "65/2026/TT-BYT")
  assert.equal(result.errors.length, 2)
})
