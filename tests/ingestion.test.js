import test from "node:test"
import assert from "node:assert/strict"
import { records } from "../src/search.js"
import {
  REVIEW_STATUSES,
  createCatalogStore,
  ingestRecord,
  reviewRecord,
  getPublicCatalog,
  getReviewQueue
} from "../src/ingestion.js"

test("T08: Nhập lặp cùng nội dung không nhân đôi bản ghi", async () => {
  const store = createCatalogStore(records)
  const payload = {
    id: "99/2026/NĐ-CP",
    title: "[MẪU GIẢ LẬP] Nghị định thử nghiệm",
    field: "Môi trường",
    type: "Nghị định",
    issuer: "Chính phủ",
    url: "https://vanban.chinhphu.vn/",
    issuedAt: "25/12/2026",
    effectiveAt: "01/02/2027"
  }
  const first = await ingestRecord(store, payload, { nowIso: "2026-12-25T01:00:00Z" })
  const second = await ingestRecord(store, payload, { nowIso: "2026-12-25T02:00:00Z" })

  assert.equal(first.action, "created")
  assert.equal(second.action, "duplicate")
  assert.equal(getReviewQueue(store).length, 1)
})

test("T07/Version: Nội dung thay đổi tạo versionNo mới bất biến", async () => {
  const store = createCatalogStore([])
  const v1 = await ingestRecord(store, {
    id: "88/2026/NĐ-CP",
    title: "[MẪU GIẢ LẬP] Bản gốc v1",
    url: "https://vanban.chinhphu.vn/",
    issuedAt: "01/01/2026",
    effectiveAt: "01/02/2026"
  })
  const v2 = await ingestRecord(store, {
    id: "88/2026/NĐ-CP",
    title: "[MẪU GIẢ LẬP] Bản cập nhật v2",
    url: "https://vanban.chinhphu.vn/",
    issuedAt: "01/01/2026",
    effectiveAt: "01/02/2026"
  })

  assert.equal(v1.version.versionNo, 1)
  assert.equal(v2.action, "new_version")
  assert.equal(v2.version.versionNo, 2)
  assert.equal(store.versions.length, 2)
  assert.equal(store.versions[0].title, "[MẪU GIẢ LẬP] Bản gốc v1")
})

test("Thiếu nguồn hoặc ngày hiệu lực -> tự động chờ xác minh", async () => {
  const store = createCatalogStore([])
  const res = await ingestRecord(store, {
    id: "77/2026/TT-BTNMT",
    title: "[MẪU GIẢ LẬP] Thông tư thiếu nguồn",
    url: "",
    issuedAt: "",
    effectiveAt: ""
  })
  assert.equal(res.version.reviewStatus, REVIEW_STATUSES.PENDING_VERIFICATION)
  assert.ok(res.version.missingReasons.length >= 2)
})

test("T10: Bản nháp và bản chờ duyệt không xuất hiện trong danh mục công khai", async () => {
  const store = createCatalogStore(records)
  await ingestRecord(store, {
    id: "66/2026/NĐ-CP",
    title: "[MẪU GIẢ LẬP] Chưa duyệt",
    url: "https://vanban.chinhphu.vn/",
    issuedAt: "01/03/2026",
    effectiveAt: "01/04/2026"
  })
  const pub = getPublicCatalog(store)
  assert.equal(pub.length, 4)
  assert.equal(pub.some((r) => r.id === "66/2026/NĐ-CP"), false)
})

test("T03: Nhân viên gọi publish bị từ chối, kiểm duyệt viên duyệt thành công", async () => {
  const store = createCatalogStore(records)
  const ingested = await ingestRecord(store, {
    id: "55/2026/NĐ-CP",
    title: "[MẪU GIẢ LẬP] Kiểm tra phân quyền",
    url: "https://vanban.chinhphu.vn/",
    issuedAt: "01/03/2026",
    effectiveAt: "01/04/2026"
  })

  assert.throws(
    () =>
      reviewRecord(store, {
        id: ingested.version.id,
        versionNo: ingested.version.versionNo,
        actorRole: "staff",
        decision: REVIEW_STATUSES.PUBLISHED
      }),
    /FORBIDDEN/
  )

  const approved = reviewRecord(store, {
    id: ingested.version.id,
    versionNo: ingested.version.versionNo,
    actorRole: "reviewer",
    actorName: "Kiểm duyệt viên mẫu",
    decision: REVIEW_STATUSES.PUBLISHED
  })
  assert.equal(approved.reviewStatus, REVIEW_STATUSES.PUBLISHED)
  assert.equal(getPublicCatalog(store).length, 5)
})
