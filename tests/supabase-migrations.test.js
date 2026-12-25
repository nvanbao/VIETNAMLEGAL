import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const schemaSql = readFileSync(path.join(root, "supabase/migrations/0001_initial_schema.sql"), "utf8")
const rlsSql = readFileSync(path.join(root, "supabase/migrations/0002_rls_policies.sql"), "utf8")

const EXPECTED_TABLES = [
  "profiles",
  "legal_fields",
  "sources",
  "source_files",
  "documents",
  "document_fields",
  "document_versions",
  "provisions",
  "relations",
  "effectiveness",
  "reviews",
  "ingestion_jobs",
  "bookmarks",
  "subscriptions",
  "notifications",
  "ai_usage",
  "audit_logs",
  "backup_records",
  "app_settings"
]

test("Migration 0001 có đủ 19 bảng và hàm tiếng Việt không dấu", () => {
  for (const tbl of EXPECTED_TABLES) {
    assert.match(schemaSql, new RegExp(`create table if not exists public\\.${tbl}\\b`, "i"), `Thiếu bảng ${tbl}`)
  }
  assert.match(schemaSql, /function public\.vn_unaccent_normalize/i)
  assert.match(schemaSql, /trg_prevent_delete_published_version/i)
  // Không dùng cascade xóa document_versions
  assert.doesNotMatch(schemaSql, /document_versions[\s\S]{0,80}on delete cascade/i)
})

test("Migration 0002 bật RLS trên tất cả 19 bảng và có RPC kiểm duyệt an toàn", () => {
  for (const tbl of EXPECTED_TABLES) {
    assert.match(
      rlsSql,
      new RegExp(`alter table public\\.${tbl} enable row level security;`, "i"),
      `Bảng ${tbl} chưa bật RLS`
    )
  }
  assert.match(rlsSql, /function public\.publish_document_version/i)
  assert.match(rlsSql, /auth\.uid\(\) = user_id/i)
  assert.match(rlsSql, /FORBIDDEN:/i)
  // Đảm bảo không vô tình gắn secret thật trong SQL
  assert.doesNotMatch(schemaSql + rlsSql, /(eyJhbGciOi|AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,})/)
})
