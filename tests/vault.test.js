import test from "node:test"
import assert from "node:assert/strict"
import {
  encryptVaultPayload,
  decryptVaultPayload,
  createEncryptedBackup,
  restoreEncryptedBackup,
  isLoopbackEndpoint,
  queryLocalAI
} from "../src/vault.js"

test("T19: Sai mật khẩu không giải mã được kho hồ sơ mật", async () => {
  const sample = { drafts: [{ title: "[MẪU GIẢ LẬP]", body: "SECRET_MARKER_VL_2026" }] }
  const env = await encryptVaultPayload(sample, "MatKhauDung123")
  assert.equal(JSON.stringify(env).includes("SECRET_MARKER_VL_2026"), false)

  await assert.rejects(() => decryptVaultPayload(env, "MatKhauSai999"), /DECRYPT_FAILED/)
})

test("T20: Sao lưu mã hóa và phục hồi khớp nội dung + SHA-256", async () => {
  const sample = {
    drafts: [{ id: "d1", title: "[MẪU GIẢ LẬP] Hồ sơ A", body: "Nội dung tiếng Việt có dấu · SECRET_MARKER_VL_2026" }]
  }
  const backupJson = await createEncryptedBackup(sample, "MatKhauSaoLuu@2026")
  assert.equal(backupJson.includes("SECRET_MARKER_VL_2026"), false)

  const restored = await restoreEncryptedBackup(backupJson, "MatKhauSaoLuu@2026")
  assert.deepEqual(restored.data, sample)
  assert.equal(restored.plaintextSha256.length, 64)

  // Làm sai lệch gói mã hóa -> phát hiện tamper
  const tampered = JSON.parse(backupJson)
  tampered.envelope.ciphertext = tampered.envelope.ciphertext.slice(0, -2) + "AA"
  await assert.rejects(() => restoreEncryptedBackup(JSON.stringify(tampered), "MatKhauSaoLuu@2026"), /BACKUP_TAMPERED/)
})

test("T17: Chặn endpoint AI ngoài loopback và không fallback cloud khi Local AI lỗi", async () => {
  assert.equal(isLoopbackEndpoint("http://127.0.0.1:11434"), true)
  assert.equal(isLoopbackEndpoint("http://localhost:11434"), true)
  assert.equal(isLoopbackEndpoint("https://generativelanguage.googleapis.com"), false)
  assert.equal(isLoopbackEndpoint("http://192.168.1.5:11434"), false)

  let calledExternal = false
  const blocked = await queryLocalAI({
    endpoint: "https://generativelanguage.googleapis.com",
    prompt: "Nội dung mật giả lập",
    fetchImpl: async () => {
      calledExternal = true
      return { ok: true, json: async () => ({ response: "leak" }) }
    }
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, "BLOCKED_NON_LOOPBACK")
  assert.equal(blocked.fallbackUsed, false)
  assert.equal(calledExternal, false)

  const offline = await queryLocalAI({
    endpoint: "http://127.0.0.1:11434",
    prompt: "Kiểm tra khi Ollama tắt",
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED")
    }
  })
  assert.equal(offline.ok, false)
  assert.equal(offline.code, "LOCAL_AI_UNAVAILABLE")
  assert.equal(offline.fallbackUsed, false)
})
