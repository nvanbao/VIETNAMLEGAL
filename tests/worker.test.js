import test from "node:test"
import assert from "node:assert/strict"
import worker, { runDailyIngestion } from "../worker/index.js"

test("Worker /api/health trả 200 và không lộ secret", async () => {
  const res = await worker.fetch(new Request("https://vietnamlegal.example/api/health"), {
    APP_ENV: "free-tier",
    SUPABASE_URL: "https://demo.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_super_hidden"
  })
  assert.equal(res.status, 200)
  const text = await res.text()
  assert.equal(text.includes("sb_secret_super_hidden"), false)
  const json = JSON.parse(text)
  assert.equal(json.ok, true)
  assert.equal(json.supabaseConfigured, true)
  assert.equal(json.geminiConfigured, false)
})

test("Worker chặn /private trả 404", async () => {
  const res = await worker.fetch(new Request("https://vietnamlegal.example/private"), {})
  assert.equal(res.status, 404)
})

test("Worker /api/fetch-source chặn domain ngoài vanban.chinhphu.vn (SSRF)", async () => {
  const res = await worker.fetch(
    new Request("https://vietnamlegal.example/api/fetch-source?url=https://evil.example.com/"),
    {}
  )
  assert.equal(res.status, 400)
})

test("Worker gắn CSP chặt khi phục vụ / qua ASSETS", async () => {
  const mockAssets = {
    fetch: async () => new Response("<!doctype html><html></html>", { status: 200, headers: { "Content-Type": "text/html" } })
  }
  const res = await worker.fetch(new Request("https://vietnamlegal.example/"), { ASSETS: mockAssets })
  assert.equal(res.status, 200)
  assert.match(res.headers.get("Content-Security-Policy") || "", /connect-src 'self' http:\/\/127\.0\.0\.1:\*/)
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff")
})

test("Cron runDailyIngestion bỏ qua an toàn khi chưa cấu hình Supabase secret", async () => {
  const result = await runDailyIngestion({})
  assert.equal(result.ok, false)
  assert.equal(result.skipped, true)
  assert.equal(result.reason, "SUPABASE_NOT_CONFIGURED")
})
