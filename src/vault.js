// Kho hồ sơ mật cục bộ (Private Legal Workspace) và bộ kết nối AI Local an toàn.
// - Dùng chuẩn Web Crypto API: PBKDF2-SHA256 (200.000 vòng) + AES-256-GCM (không tự chế crypto).
// - Không gửi dữ liệu lên Cloud, Drive, Supabase, Gemini, Analytics hay Email.
// - AI Local chỉ chấp nhận địa chỉ loopback (127.0.0.1 / localhost), KHÔNG fallback sang AI Cloud.

const PBKDF2_ITERATIONS = 200_000
const SALT_BYTES = 16
const IV_BYTES = 12
const VAULT_SCHEMA_VERSION = 1

function getCrypto() {
  if (!globalThis.crypto?.subtle) {
    throw new Error("CRYPTO_UNAVAILABLE: Thiết bị không hỗ trợ Web Crypto API.")
  }
  return globalThis.crypto
}

function bytesToBase64(bytes) {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToBytes(b64) {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function sha256Hex(text) {
  const crypto = getCrypto()
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

async function deriveAesKey(passphrase, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const crypto = getCrypto()
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  )
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

export async function encryptVaultPayload(payload, passphrase) {
  if (!passphrase || String(passphrase).length < 6) {
    throw new Error("WEAK_PASSPHRASE: Mật khẩu mở khóa cần tối thiểu 6 ký tự.")
  }
  const crypto = getCrypto()
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS)

  const plaintext = new TextEncoder().encode(JSON.stringify(payload))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  )

  return {
    format: "VIETNAMLEGAL_ENCRYPTED_VAULT",
    schemaVersion: VAULT_SCHEMA_VERSION,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext),
    updatedAt: new Date().toISOString()
  }
}

export async function decryptVaultPayload(envelope, passphrase) {
  if (!envelope || envelope.format !== "VIETNAMLEGAL_ENCRYPTED_VAULT") {
    throw new Error("INVALID_VAULT_FORMAT: Định dạng kho mã hóa không hợp lệ.")
  }
  if (!passphrase) {
    throw new Error("EMPTY_PASSPHRASE: Vui lòng nhập mật khẩu mở khóa.")
  }
  const crypto = getCrypto()
  const salt = base64ToBytes(envelope.salt)
  const iv = base64ToBytes(envelope.iv)
  const ciphertext = base64ToBytes(envelope.ciphertext)
  const key = await deriveAesKey(passphrase, salt, envelope.iterations || PBKDF2_ITERATIONS)

  try {
    const plainBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext)
    return JSON.parse(new TextDecoder().decode(plainBuffer))
  } catch {
    const err = new Error("DECRYPT_FAILED: Sai mật khẩu hoặc dữ liệu mã hóa đã bị thay đổi.")
    err.code = "DECRYPT_FAILED"
    throw err
  }
}

/**
 * Tạo bản sao lưu mã hóa JSON kèm mã băm SHA-256 kiểm tra toàn vẹn (T20).
 */
export async function createEncryptedBackup(payload, passphrase) {
  const envelope = await encryptVaultPayload(payload, passphrase)
  const plaintextHash = await sha256Hex(JSON.stringify(payload))
  const envelopeHash = await sha256Hex(JSON.stringify(envelope))
  return JSON.stringify(
    {
      backupType: "VIETNAMLEGAL_LOCAL_BACKUP",
      createdAt: new Date().toISOString(),
      plaintextSha256: plaintextHash,
      envelopeSha256: envelopeHash,
      envelope
    },
    null,
    2
  )
}

/**
 * Khôi phục bản sao lưu mã hóa, xác minh mật khẩu và đối chiếu SHA-256 (T19, T20).
 */
export async function restoreEncryptedBackup(backupJson, passphrase) {
  let parsed
  try {
    parsed = JSON.parse(backupJson)
  } catch {
    throw new Error("INVALID_BACKUP_JSON: Tệp sao lưu không phải JSON hợp lệ.")
  }
  if (!parsed || parsed.backupType !== "VIETNAMLEGAL_LOCAL_BACKUP" || !parsed.envelope) {
    throw new Error("INVALID_BACKUP_FORMAT: Tệp sao lưu không đúng định dạng VIETNAMLEGAL.")
  }
  const actualEnvelopeHash = await sha256Hex(JSON.stringify(parsed.envelope))
  if (parsed.envelopeSha256 && actualEnvelopeHash !== parsed.envelopeSha256) {
    throw new Error("BACKUP_TAMPERED: Mã băm gói mã hóa không khớp.")
  }

  const data = await decryptVaultPayload(parsed.envelope, passphrase)
  const actualPlainHash = await sha256Hex(JSON.stringify(data))
  if (parsed.plaintextSha256 && actualPlainHash !== parsed.plaintextSha256) {
    throw new Error("BACKUP_INTEGRITY_FAILED: Mã băm nội dung sau giải mã không khớp.")
  }

  return { data, plaintextSha256: actualPlainHash, restoredAt: new Date().toISOString() }
}

/**
 * Kiểm tra nghiêm ngặt URL AI Local chỉ được trỏ tới thiết bị hiện tại (loopback).
 */
export function isLoopbackEndpoint(endpointUrl) {
  try {
    const parsed = new URL(endpointUrl)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]"
  } catch {
    return false
  }
}

/**
 * Gửi truy vấn tới AI Local (Ollama loopback).
 * - Chặn cứng mọi endpoint không phải loopback (chống rò rỉ ra Cloud).
 * - Khi AI Local tắt hoặc lỗi: trả mã lỗi cục bộ rõ ràng, KHÔNG fallback sang Gemini/Cloud (T17).
 */
export async function queryLocalAI({
  endpoint = "http://127.0.0.1:11434",
  model = "qwen2.5:1.5b",
  prompt = "",
  timeoutMs = 8000,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!isLoopbackEndpoint(endpoint)) {
    return {
      ok: false,
      code: "BLOCKED_NON_LOOPBACK",
      fallbackUsed: false,
      message: "Đã chặn kết nối vì địa chỉ AI không phải máy cục bộ (127.0.0.1/localhost). Không gửi hồ sơ mật ra ngoài."
    }
  }
  if (!String(prompt || "").trim()) {
    return { ok: false, code: "EMPTY_PROMPT", fallbackUsed: false, message: "Vui lòng nhập nội dung câu hỏi cục bộ." }
  }
  if (typeof fetchImpl !== "function") {
    return { ok: false, code: "LOCAL_AI_UNAVAILABLE", fallbackUsed: false, message: "Trình chạy không hỗ trợ gọi AI cục bộ." }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const target = `${endpoint.replace(/\/+$/, "")}/api/generate`
    const res = await fetchImpl(target, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt, stream: false }),
      signal: controller.signal
    })
    if (!res.ok) {
      return {
        ok: false,
        code: "LOCAL_AI_ERROR",
        fallbackUsed: false,
        message: `AI cục bộ trả mã lỗi ${res.status}. Hệ thống không chuyển sang AI trực tuyến.`
      }
    }
    const json = await res.json()
    return {
      ok: true,
      code: "OK",
      fallbackUsed: false,
      model,
      response: String(json?.response || "")
    }
  } catch {
    return {
      ok: false,
      code: "LOCAL_AI_UNAVAILABLE",
      fallbackUsed: false,
      message: "AI cục bộ chưa sẵn sàng trên máy này. Bạn vẫn soạn thảo và lưu hồ sơ mã hóa bình thường. Hệ thống không tự chuyển sang AI trực tuyến."
    }
  } finally {
    clearTimeout(timer)
  }
}
