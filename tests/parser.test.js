import test from "node:test"
import assert from "node:assert/strict"
import {
  normalizeLegalText,
  parseLegalStructure,
  extractRelationCandidates,
  detectPdfScanNeedsOcr
} from "../src/parser.js"

const SAMPLE_LAW = `
Chương I
QUY ĐỊNH CHUNG
Điều 1. Phạm vi điều chỉnh
1. Văn bản này quy định chi tiết một số điều của Luật Bảo vệ môi trường số 72/2020/QH14.
a) Áp dụng với cơ quan nhà nước;
đ) Áp dụng với tổ chức, cá nhân có liên quan.

Điều 14a. Quy định bổ sung về báo cáo
Sửa đổi, bổ sung khoản 2 Điều 5 Nghị định số 08/2022/NĐ-CP về thời hạn nộp.

Điều 15. Điều khoản chuyển tiếp
Hồ sơ đã tiếp nhận trước ngày có hiệu lực tiếp tục thực hiện theo quy định cũ.
`

test("normalizeLegalText giữ chuẩn Unicode NFC tiếng Việt", () => {
  const nfd = "Ba\u0309o ve\u0323\u0302 mo\u0302i tru\u031bo\u031b\u0300ng"
  const out = normalizeLegalText(nfd)
  assert.equal(out, out.normalize("NFC"))
})

test("parseLegalStructure tách đúng Chương, Điều (kể cả Điều 14a), Khoản và Điểm đ)", () => {
  const nodes = parseLegalStructure(SAMPLE_LAW)
  const chapter = nodes.find((n) => n.kind === "chapter")
  const d1 = nodes.find((n) => n.kind === "article" && n.label === "Điều 1")
  const d14a = nodes.find((n) => n.kind === "article" && n.label === "Điều 14a")
  const k1 = nodes.find((n) => n.kind === "clause" && n.label === "Khoản 1")
  const ptD = nodes.find((n) => n.kind === "point" && n.label === "Điểm đ)")

  assert.ok(chapter)
  assert.ok(d1)
  assert.equal(d1.parentKey, chapter.key)
  assert.ok(d14a)
  assert.ok(k1)
  assert.equal(k1.parentKey, d1.key)
  assert.ok(ptD)
  assert.equal(ptD.parentKey, k1.key)
})

test("extractRelationCandidates trích ứng viên và luôn yêu cầu người duyệt xác nhận", () => {
  const cands = extractRelationCandidates(SAMPLE_LAW)
  const types = new Set(cands.map((c) => c.type))
  assert.ok(types.has("guides"))
  assert.ok(types.has("amends"))
  assert.ok(types.has("transition"))
  assert.ok(cands.every((c) => c.candidate === true && c.requiresHumanReview === true))
})

test("detectPdfScanNeedsOcr nhận diện đúng PDF scan vs PDF có text layer", () => {
  const scan = detectPdfScanNeedsOcr({ textLength: 50, pageCount: 10, hasImages: true })
  assert.equal(scan.needsOcr, true)
  assert.equal(scan.status, "NEEDS_OCR_MANUAL")

  const digital = detectPdfScanNeedsOcr({ textLength: 15000, pageCount: 5, hasImages: false })
  assert.equal(digital.needsOcr, false)
  assert.equal(digital.status, "TEXT_LAYER_AVAILABLE")
})
