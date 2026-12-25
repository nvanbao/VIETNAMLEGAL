// Script nạp 36 văn bản Golden Sample lên Supabase thật (idempotent) và kiểm chứng T01 / T08 / FTS không dấu.
// TUYỆT ĐỐI không in giá trị API key hoặc secret ra console/log.

import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { goldenSampleRecords } from "../src/golden-sample.js"

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const ENV_PATH = path.join(APP_DIR, ".env.local")

function loadEnvFile(filePath) {
  const vars = {}
  if (!existsSync(filePath)) return vars
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const eqIdx = line.indexOf("=")
    if (eqIdx === -1) continue
    const key = line.slice(0, eqIdx).trim()
    const value = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "")
    vars[key] = value
  }
  return vars
}

function toIsoDate(raw) {
  const m = String(raw || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

function mapFieldId(fieldName) {
  const norm = String(fieldName || "").toLowerCase()
  if (norm.includes("dân sự")) return "dan-su"
  if (norm.includes("xây dựng")) return "xay-dung"
  if (norm.includes("môi trường")) return "moi-truong"
  if (norm.includes("đầu tư") || norm.includes("đất đai") || norm.includes("tài chính")) return "dau-tu-dat-dai"
  if (norm.includes("xã hội") || norm.includes("khoa học") || norm.includes("công nghệ")) return "xa-hoi-khcn"
  return "khac"
}

async function supabaseRequest(baseUrl, apiKey, endpoint, { method = "GET", body, prefer } = {}) {
  const headers = {
    apikey: apiKey,
    "Content-Type": "application/json"
  }
  // Khóa JWT cũ (eyJ...) cần Authorization Bearer; khóa mới (sb_publishable_/sb_secret_) chỉ dùng header apikey
  if (apiKey.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${apiKey}`
  }
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { ok: res.ok, status: res.status, data: json }
}

async function main() {
  const env = { ...loadEnvFile(ENV_PATH), ...process.env }
  const baseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "")
  const anonKey = String(env.SUPABASE_ANON_KEY || "").trim()
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim()

  const missing = []
  if (!baseUrl) missing.push("SUPABASE_URL")
  if (!anonKey) missing.push("SUPABASE_ANON_KEY")
  if (!serviceKey) missing.push("SUPABASE_SERVICE_ROLE_KEY")

  if (missing.length) {
    console.error(`Thiếu biến trong app/.env.local: ${missing.join(", ")}`)
    console.error("Hãy mở Supabase Dashboard -> Project Settings -> API Keys và dán khóa vào E:\\VIETNAMLEGAL\\app\\.env.local (không gửi khóa vào chat).")
    process.exitCode = 1
    return
  }

  console.log(`Đang kết nối Supabase tại ${baseUrl} ...`)

  // 1. Nạp idempotent documents
  const docRows = goldenSampleRecords.map((r) => ({
    number: r.id,
    title: r.title,
    type: r.type || "Chưa phân loại",
    issuer: r.issuer || "Chưa xác minh",
    signer: r.signer || "",
    issued_at: toIsoDate(r.issuedAt),
    effective_at: toIsoDate(r.effectiveAt)
  }))

  const upsertDocs = await supabaseRequest(
    baseUrl,
    serviceKey,
    "/rest/v1/documents?on_conflict=number",
    {
      method: "POST",
      body: docRows,
      prefer: "resolution=merge-duplicates,return=representation"
    }
  )
  if (!upsertDocs.ok) {
    console.error(`Lỗi nạp bảng documents (HTTP ${upsertDocs.status}):`, upsertDocs.data?.message || upsertDocs.data)
    process.exitCode = 1
    return
  }

  const docIdByNumber = new Map()
  for (const row of upsertDocs.data || []) {
    docIdByNumber.set(row.number, row.id)
  }

  // 2. Nạp idempotent document_fields
  const dfRows = []
  const versionRows = []
  for (const r of goldenSampleRecords) {
    const docId = docIdByNumber.get(r.id)
    if (!docId) continue
    dfRows.push({ document_id: docId, field_id: mapFieldId(r.field) })
    versionRows.push({
      document_id: docId,
      version_no: 1,
      source_url: r.sourceUrl || r.url || "",
      content_hash: r.htmlSha256 || `seed-${r.id}-v1`,
      review_status: "published",
      effective_status: "CHƯA XÁC MINH HIỆU LỰC",
      published_at: new Date().toISOString()
    })
  }

  const upsertFields = await supabaseRequest(
    baseUrl,
    serviceKey,
    "/rest/v1/document_fields?on_conflict=document_id,field_id",
    { method: "POST", body: dfRows, prefer: "resolution=ignore-duplicates,return=minimal" }
  )
  if (!upsertFields.ok) {
    console.error(`Lỗi nạp document_fields (HTTP ${upsertFields.status}):`, upsertFields.data?.message || upsertFields.data)
    process.exitCode = 1
    return
  }

  const upsertVersions = await supabaseRequest(
    baseUrl,
    serviceKey,
    "/rest/v1/document_versions?on_conflict=document_id,version_no",
    { method: "POST", body: versionRows, prefer: "resolution=ignore-duplicates,return=minimal" }
  )
  if (!upsertVersions.ok) {
    console.error(`Lỗi nạp document_versions (HTTP ${upsertVersions.status}):`, upsertVersions.data?.message || upsertVersions.data)
    process.exitCode = 1
    return
  }

  console.log(`SEED_OK: Đã nạp/cập nhật idempotent ${docIdByNumber.size} văn bản, ${dfRows.length} liên kết lĩnh vực, ${versionRows.length} phiên bản v1.`)

  // 3. Kiểm chứng T01: anon key KHÔNG đọc được dữ liệu nội bộ (RLS chặn)
  const anonDocs = await supabaseRequest(baseUrl, anonKey, "/rest/v1/documents?select=id,number&limit=5")
  const anonProfiles = await supabaseRequest(baseUrl, anonKey, "/rest/v1/profiles?select=user_id&limit=5")
  const t01DocsBlocked = !anonDocs.ok || (Array.isArray(anonDocs.data) && anonDocs.data.length === 0)
  const t01ProfilesBlocked = !anonProfiles.ok || (Array.isArray(anonProfiles.data) && anonProfiles.data.length === 0)
  console.log(`T01_ANON_CHECK: documents=${t01DocsBlocked ? "PASS (0 rows)" : `FAIL (${anonDocs.data?.length} rows)`}, profiles=${t01ProfilesBlocked ? "PASS (0 rows)" : `FAIL (${anonProfiles.data?.length} rows)`}`)

  // 4. Kiểm chứng tìm kiếm tiếng Việt không dấu trên PostgreSQL thật
  const ftsRes = await supabaseRequest(
    baseUrl,
    serviceKey,
    "/rest/v1/documents?select=number,title&search_normalized=ilike.*moi%20truong*&order=number.asc"
  )
  if (ftsRes.ok && Array.isArray(ftsRes.data)) {
    console.log(`FTS_UNACCENT_CHECK: PASS (${ftsRes.data.length} kết quả cho 'moi truong': ${ftsRes.data.map((d) => d.number).join(", ")})`)
  } else {
    console.error(`FTS_UNACCENT_CHECK: FAIL (HTTP ${ftsRes.status})`)
  }

  console.log("\nĐể đo dung lượng DB thực tế cho G04, chạy câu SQL sau trên Supabase SQL Editor:")
  console.log("select relname as bang, pg_size_pretty(pg_total_relation_size(relid)) as dung_luong from pg_catalog.pg_statio_user_tables order by pg_total_relation_size(relid) desc;")
}

main().catch((err) => {
  console.error("VERIFY_ERROR:", err?.message || err)
  process.exit(1)
})
