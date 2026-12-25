// Script kiểm chứng Email Free Tier (G08 / T11).
// MẶC ĐỊNH chỉ chạy dry-run (KHÔNG gửi email thật).
// Chỉ gửi thật 1 email công khai khi truyền rõ: node scripts/test-email-g08.mjs --send --to <email>

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { createEmailNotifier } from "../src/email-adapter.js"

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const WORKSPACE_DIR = path.resolve(APP_DIR, "..")

function loadEnv() {
  const vars = {}
  const envPath = path.join(APP_DIR, ".env.local")
  if (!existsSync(envPath)) return vars
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const idx = line.indexOf("=")
    if (idx > 0) vars[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "")
  }
  return vars
}

const args = process.argv.slice(2)
const shouldSend = args.includes("--send")
const toIdx = args.indexOf("--to")
const targetEmail = toIdx >= 0 ? String(args[toIdx + 1] || "").trim() : ""

const env = { ...loadEnv(), ...process.env }
const provider = String(env.EMAIL_PROVIDER || "").trim()
const apiKey = String(env.EMAIL_API_KEY || "").trim()
const sender = String(env.EMAIL_SENDER || "").trim()

const configured = Boolean(provider && apiKey && sender)
if (!configured) {
  console.error("Thiếu cấu hình EMAIL_PROVIDER / EMAIL_API_KEY / EMAIL_SENDER trong app/.env.local.")
  process.exitCode = 1
} else if (!shouldSend) {
  // Dry-run an toàn: không gọi API gửi thư thật
  const mockNotifier = createEmailNotifier({
    provider,
    apiKey,
    sender,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ id: "dry_run_id" }) })
  })
  const optOut = await mockNotifier.sendNotification({
    recipient: { email: "test@example.com", emailOptIn: false },
    eventKey: "dry-run-evt-1",
    subject: "[DRY-RUN]",
    text: "Kiểm tra opt-out"
  })
  const sent = await mockNotifier.sendNotification({
    recipient: { email: "test@example.com", emailOptIn: true },
    eventKey: "dry-run-evt-2",
    subject: "[DRY-RUN]",
    text: "Kiểm tra chống trùng"
  })
  const dup = await mockNotifier.sendNotification({
    recipient: { email: "test@example.com", emailOptIn: true },
    eventKey: "dry-run-evt-2",
    subject: "[DRY-RUN]",
    text: "Kiểm tra chống trùng"
  })
  console.log(JSON.stringify({ mode: "dry-run", provider, sender, optOut: optOut.status, first: sent.status, retry: dup.status }, null, 2))
} else {
  if (!targetEmail) {
    console.error("Khi dùng --send cần chỉ định --to <email>")
    process.exitCode = 1
  } else {
    const notifier = createEmailNotifier({ provider, apiKey, sender })
    const eventKey = `g08-smoke-${new Date().toISOString().slice(0, 10)}`
    const first = await notifier.sendNotification({
      recipient: { email: targetEmail, emailOptIn: true },
      eventKey,
      subject: "[VIETNAMLEGAL] Kiểm thử thông báo văn bản mới (G08)",
      text: "Đây là email kiểm thử công khai từ hệ thống VIETNAMLEGAL (gói miễn phí, không chứa hồ sơ mật). Văn bản mẫu: Luật Bảo vệ môi trường 72/2020/QH14 — https://vietnamlegal.vietnamlegal.workers.dev"
    })
    const retry = await notifier.sendNotification({
      recipient: { email: targetEmail, emailOptIn: true },
      eventKey,
      subject: "[VIETNAMLEGAL] Kiểm thử chống gửi trùng (G08)",
      text: "Không được gửi lần 2."
    })
    const summary = {
      checkedAt: new Date().toISOString(),
      mode: "live-send",
      provider,
      sender,
      to: targetEmail,
      eventKey,
      first,
      retry
    }
    console.log(JSON.stringify(summary, null, 2))
    mkdirSync(path.join(WORKSPACE_DIR, "qa", "evidence"), { recursive: true })
    writeFileSync(path.join(WORKSPACE_DIR, "qa", "evidence", "g08-email-verify.log"), JSON.stringify(summary, null, 2) + "\n", "utf8")
  }
}
