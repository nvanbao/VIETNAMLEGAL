import test from "node:test"
import assert from "node:assert/strict"
import { createEmailNotifier } from "../src/email-adapter.js"

test("T11: Tôn trọng opt-out và không gọi mạng", async () => {
  let called = false
  const notifier = createEmailNotifier({
    provider: "resend",
    apiKey: "re_test_dummy",
    sender: "onboarding@resend.dev",
    fetchImpl: async () => {
      called = true
      return { ok: true, status: 200, json: async () => ({ id: "msg_1" }) }
    }
  })

  const res = await notifier.sendNotification({
    recipient: { email: "user@example.com", emailOptIn: false },
    eventKey: "doc-72-2020-published",
    subject: "Cập nhật văn bản",
    text: "Nội dung công khai"
  })
  assert.equal(res.status, "skipped_opt_out")
  assert.equal(res.sent, false)
  assert.equal(called, false)
})

test("T11: Gửi thành công có Idempotency-Key và chặn gửi trùng khi retry cùng eventKey", async () => {
  let callCount = 0
  let seenIdempotencyKey = ""
  const notifier = createEmailNotifier({
    provider: "resend",
    apiKey: "re_test_dummy",
    sender: "onboarding@resend.dev",
    fetchImpl: async (_url, init) => {
      callCount++
      seenIdempotencyKey = init.headers["Idempotency-Key"]
      return { ok: true, status: 200, json: async () => ({ id: "msg_abc" }) }
    }
  })

  const first = await notifier.sendNotification({
    recipient: { email: "user@example.com", emailOptIn: true },
    eventKey: "evt-001",
    subject: "Thông báo mẫu",
    text: "Văn bản 72/2020/QH14"
  })
  const retry = await notifier.sendNotification({
    recipient: { email: "user@example.com", emailOptIn: true },
    eventKey: "evt-001",
    subject: "Thông báo mẫu",
    text: "Văn bản 72/2020/QH14"
  })

  assert.equal(first.status, "sent")
  assert.equal(first.sent, true)
  assert.equal(first.messageId, "msg_abc")
  assert.equal(seenIdempotencyKey, "user@example.com::evt-001")
  assert.equal(retry.status, "skipped_duplicate")
  assert.equal(retry.sent, false)
  assert.equal(callCount, 1)
})

test("Chặn tuyệt đối gửi dữ liệu mật qua Email", async () => {
  let called = false
  const notifier = createEmailNotifier({
    provider: "resend",
    apiKey: "re_test_dummy",
    sender: "onboarding@resend.dev",
    fetchImpl: async () => {
      called = true
      return { ok: true, status: 200, json: async () => ({}) }
    }
  })
  const res = await notifier.sendNotification({
    recipient: { email: "user@example.com", emailOptIn: true },
    eventKey: "evt-secret",
    subject: "Sao lưu",
    text: "Nội dung có SECRET_MARKER_VL_2026"
  })
  assert.equal(res.ok, false)
  assert.equal(res.status, "blocked_confidential")
  assert.equal(called, false)
})

test("Chạm ngưỡng maxDaily trả quota_exceeded và dừng gửi", async () => {
  const notifier = createEmailNotifier({
    provider: "resend",
    apiKey: "re_test_dummy",
    sender: "onboarding@resend.dev",
    maxDaily: 1,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ id: "msg_1" }) })
  })
  await notifier.sendNotification({
    recipient: { email: "a@example.com", emailOptIn: true },
    eventKey: "evt-1",
    subject: "1",
    text: "ok"
  })
  const second = await notifier.sendNotification({
    recipient: { email: "b@example.com", emailOptIn: true },
    eventKey: "evt-2",
    subject: "2",
    text: "ok"
  })
  assert.equal(second.ok, false)
  assert.equal(second.status, "quota_exceeded")
})
