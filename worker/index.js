// Cloudflare Worker cho VIETNAMLEGAL (gói Free: 100k req/ngày, 10ms CPU, 50 subrequests, 5 Cron).
// TUYỆT ĐỐI không lưu secret trong mã nguồn và không xử lý hồ sơ mật ở Worker.

import {
  checkChinhPhuUpdates,
  fetchChinhPhuDocument,
  isAllowedOfficialSourceUrl
} from "../src/source-fetcher.js"
import { goldenSampleRecords } from "../src/golden-sample.js"
import { answerPublicLegalQuery } from "../src/rag.js"
import { createGeminiModelClient } from "../src/gemini-client.js"

const BASE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
}

const HTML_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'"

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  })
}

function supabaseHeaders(apiKey, prefer) {
  const headers = {
    apikey: apiKey,
    "Content-Type": "application/json"
  }
  if (apiKey.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${apiKey}`
  }
  if (prefer) headers.Prefer = prefer
  return headers
}

function toIsoDate(raw) {
  const m = String(raw || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

async function computeStableHash(item) {
  const canonical = JSON.stringify({
    id: String(item.id || "").trim(),
    title: String(item.title || "").trim(),
    issuer: String(item.issuer || "").trim(),
    issuedAt: String(item.issuedAt || "").trim(),
    effectiveAt: String(item.effectiveAt || "").trim(),
    sourceUrl: String(item.sourceUrl || item.url || "").trim(),
    pdfUrls: Array.isArray(item.pdfUrls) ? [...item.pdfUrls].sort() : []
  })
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

async function runDailyIngestion(env, fetchImpl = globalThis.fetch) {
  const startedAt = new Date().toISOString()
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      ok: false,
      skipped: true,
      reason: "SUPABASE_NOT_CONFIGURED",
      startedAt
    }
  }

  const baseUrl = String(env.SUPABASE_URL).replace(/\/+$/, "")
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY).trim()

  try {
    // limit=3 để an toàn trong giới hạn 10ms CPU & 50 subrequests của Workers Free
    const result = await checkChinhPhuUpdates({ limit: 3, fetchImpl })
    let inserted = 0

    for (const item of result.items || []) {
      const upsertDoc = await fetchImpl(`${baseUrl}/rest/v1/documents?on_conflict=number`, {
        method: "POST",
        headers: supabaseHeaders(serviceKey, "resolution=merge-duplicates,return=representation"),
        body: JSON.stringify([
          {
            number: item.id,
            title: item.title,
            type: item.type || "Chưa phân loại",
            issuer: item.issuer || "Chưa xác minh",
            signer: item.signer || "",
            issued_at: toIsoDate(item.issuedAt),
            effective_at: toIsoDate(item.effectiveAt)
          }
        ])
      })
      if (!upsertDoc.ok) continue
      const docRows = await upsertDoc.json()
      const docId = docRows?.[0]?.id
      if (!docId) continue

      const contentHash = await computeStableHash(item)
      const insertVersion = await fetchImpl(
        `${baseUrl}/rest/v1/document_versions?on_conflict=document_id,content_hash`,
        {
          method: "POST",
          headers: supabaseHeaders(serviceKey, "resolution=ignore-duplicates,return=representation"),
          body: JSON.stringify([
            {
              document_id: docId,
              version_no: 1,
              source_url: item.sourceUrl || item.url || "",
              content_hash: contentHash,
              review_status: "pending_review",
              effective_status: "CHƯA XÁC MINH HIỆU LỰC"
            }
          ])
        }
      )
      if (insertVersion.ok) {
        const created = await insertVersion.json()
        if (Array.isArray(created) && created.length > 0) inserted++
      }
    }

    await fetchImpl(`${baseUrl}/rest/v1/ingestion_jobs`, {
      method: "POST",
      headers: supabaseHeaders(serviceKey, "return=minimal"),
      body: JSON.stringify([
        {
          source_id: "vanban-chinhphu",
          status: "completed",
          attempt: 1,
          started_at: startedAt,
          finished_at: new Date().toISOString()
        }
      ])
    })

    return {
      ok: true,
      scanned: result.items?.length || 0,
      insertedPendingReview: inserted,
      errors: result.errors?.length || 0
    }
  } catch (err) {
    return {
      ok: false,
      reason: "INGESTION_ERROR",
      message: err?.message || "Lỗi không xác định"
    }
  }
}

export default {
  async fetch(request, env) {
    const parsedUrl = new URL(request.url)
    const path = parsedUrl.pathname

    // Chặn tuyệt đối các route riêng tư
    if (path === "/private" || path.startsWith("/private/")) {
      return new Response("Not Found", { status: 404, headers: BASE_SECURITY_HEADERS })
    }

    if (path === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "vietnamlegal-worker",
        env: env?.APP_ENV || "free-tier",
        supabaseConfigured: Boolean(env?.SUPABASE_URL && env?.SUPABASE_SERVICE_ROLE_KEY),
        geminiConfigured: Boolean(env?.GEMINI_API_KEY),
        emailConfigured: Boolean(env?.EMAIL_PROVIDER && env?.EMAIL_API_KEY && env?.EMAIL_SENDER),
        timestamp: new Date().toISOString()
      })
    }

    if (path === "/api/check-updates" && request.method === "GET") {
      try {
        const result = await checkChinhPhuUpdates({ limit: 5 })
        return jsonResponse(result, 200)
      } catch (err) {
        return jsonResponse(
          {
            error: "Không kết nối được Cổng Thông tin điện tử Chính phủ.",
            detail: err?.message || "Lỗi kết nối"
          },
          502
        )
      }
    }

    if (path === "/api/fetch-source" && request.method === "GET") {
      const targetUrl = parsedUrl.searchParams.get("url") || ""
      if (!isAllowedOfficialSourceUrl(targetUrl)) {
        return jsonResponse(
          { error: "Chỉ hỗ trợ đường dẫn chính thức thuộc https://vanban.chinhphu.vn/." },
          400
        )
      }
      try {
        const doc = await fetchChinhPhuDocument(targetUrl)
        return jsonResponse({ item: doc }, 200)
      } catch (err) {
        return jsonResponse({ error: err?.message || "Không lấy được thông tin từ nguồn." }, 502)
      }
    }

    if (path === "/api/ai/public" && request.method === "POST") {
      let body = {}
      try {
        body = await request.json()
      } catch {
        return jsonResponse({ error: "Dữ liệu yêu cầu không hợp lệ." }, 400)
      }
      const modelClient = env?.GEMINI_API_KEY
        ? createGeminiModelClient({ apiKey: env.GEMINI_API_KEY })
        : null
      const result = await answerPublicLegalQuery({
        query: String(body?.query || ""),
        catalog: goldenSampleRecords,
        modelClient
      })
      return jsonResponse(result, result.code === "QUOTA_EXCEEDED" ? 429 : 200)
    }

    if (path === "/" || path === "/manifest.webmanifest" || path === "/sw.js") {
      if (!env?.ASSETS?.fetch) {
        return new Response("Assets binding missing", { status: 500, headers: BASE_SECURITY_HEADERS })
      }
      const assetRes = await env.ASSETS.fetch(request)
      if (!assetRes.ok) return assetRes
      const headers = new Headers(assetRes.headers)
      for (const [k, v] of Object.entries(BASE_SECURITY_HEADERS)) headers.set(k, v)
      if (path === "/") headers.set("Content-Security-Policy", HTML_CSP)
      if (path === "/manifest.webmanifest") headers.set("Content-Type", "application/manifest+json; charset=utf-8")
      if (path === "/sw.js") {
        headers.set("Content-Type", "application/javascript; charset=utf-8")
        headers.set("Service-Worker-Allowed", "/")
      }
      return new Response(assetRes.body, { status: assetRes.status, headers })
    }

    return new Response("Not Found", { status: 404, headers: BASE_SECURITY_HEADERS })
  },

  async scheduled(_controller, env, ctx) {
    const task = runDailyIngestion(env)
    if (ctx?.waitUntil) ctx.waitUntil(task)
    return task
  }
}

export { runDailyIngestion }
