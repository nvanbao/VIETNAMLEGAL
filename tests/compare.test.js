import test from "node:test"
import assert from "node:assert/strict"
import { diffProvisions, evaluateLegalRelation, COMPARISON_FIXTURES } from "../src/compare.js"

test("T05: Sửa đổi một khoản không đánh dấu hết hiệu lực toàn bộ văn bản", () => {
  const fx = COMPARISON_FIXTURES.find((c) => c.caseId === "T05")
  const diff = diffProvisions(fx.oldProvisions, fx.newProvisions)
  const legal = evaluateLegalRelation(fx.relation)

  assert.equal(diff.summary.unchanged, 2)
  assert.equal(diff.summary.modified, 1)
  assert.equal(legal.verified, true)
  assert.equal(legal.wholeDocExpired, false)
  assert.match(legal.legalStatusLabel, /một phần/i)
})

test("T06: Văn bản thay thế có chuyển tiếp hiển thị căn cứ và phạm vi", () => {
  const fx = COMPARISON_FIXTURES.find((c) => c.caseId === "T06")
  const diff = diffProvisions(fx.oldProvisions, fx.newProvisions)
  const legal = evaluateLegalRelation(fx.relation)

  assert.equal(legal.wholeDocExpired, true)
  assert.equal(legal.hasTransition, true)
  assert.ok(legal.legalBasis)
  assert.ok(legal.transitionSummary)
  // Điều 12 đổi số thành Điều 14 (Chuyển tiếp) giữ nguyên câu chữ
  const renumbered = diff.items.find((i) => i.key === "d14")
  assert.ok(renumbered)
  assert.equal(renumbered.changeType, "unchanged")
  assert.equal(renumbered.renumberedFrom, "Điều 12")
})

test("T07: Diff không làm biến đổi dữ liệu nguồn và không tự kết luận hiệu lực khi chưa duyệt", () => {
  const fx = COMPARISON_FIXTURES.find((c) => c.caseId === "T07")
  const before = JSON.stringify(fx.oldProvisions)
  const diff = diffProvisions(fx.oldProvisions, fx.newProvisions)
  const after = JSON.stringify(fx.oldProvisions)
  const legal = evaluateLegalRelation(fx.relation)

  assert.equal(before, after)
  assert.equal(diff.summary.modified, 1)
  assert.equal(legal.verified, false)
  assert.equal(legal.legalStatusLabel, "CHƯA XÁC MINH HIỆU LỰC")
})
