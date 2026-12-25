import "./build.js"
import { createServer } from "node:http"
import { readFileSync, existsSync } from "node:fs"
import {
  checkChinhPhuUpdates,
  fetchChinhPhuDocument,
  isAllowedOfficialSourceUrl
} from "../src/source-fetcher.js"
import { goldenSampleRecords } from "../src/golden-sample.js"
import { answerPublicLegalQuery } from "../src/rag.js"
import { createGeminiModelClient } from "../src/gemini-client.js"

const html = readFileSync("dist/index.html")
const manifest = readFileSync("dist/manifest.webmanifest")
const sw = readFileSync("dist/sw.js")

function loadLocalEnv() {
  const vars = {}
  if (!existsSync(".env.local")) return vars
  for (const rawLine of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const eqIdx = line.indexOf("=")
    if (eqIdx === -1) continue
    const key = line.slice(0, eqIdx).trim()
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "")
    vars[key] = val
  }
  return vars
}

const localEnv = { ...loadLocalEnv(), ...process.env }

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
}

function sendJson(res, statusCode, payload) {
  return res
    .writeHead(statusCode, {
      ...BASE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    })
    .end(JSON.stringify(payload))
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on("data", (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error("Payload quá lớn"))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"))
      } catch {
        reject(new Error("JSON không hợp lệ"))
      }
    })
    req.on("error", reject)
  })
}

createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || "/", "http://127.0.0.1:4173")
  const path = parsedUrl.pathname

  if (path === "/") {
    return res
      .writeHead(200, {
        ...BASE_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'"
      })
      .end(html)
  }
  if (path === "/manifest.webmanifest") {
    return res
      .writeHead(200, { ...BASE_HEADERS, "Content-Type": "application/manifest+json; charset=utf-8" })
      .end(manifest)
  }
  if (path === "/sw.js") {
    return res
      .writeHead(200, { ...BASE_HEADERS, "Content-Type": "application/javascript; charset=utf-8", "Service-Worker-Allowed": "/" })
      .end(sw)
  }
  if (path === "/api/check-updates" && req.method === "GET") {
    try {
      const result = await checkChinhPhuUpdates({ limit: 5 })
      return sendJson(res, 200, result)
    } catch (err) {
      return sendJson(res, 502, {
        error: "Không kết nối được Cổng Thông tin điện tử Chính phủ. Vui lòng thử lại hoặc dùng mục bổ sung thủ công.",
        detail: err?.message || "Lỗi kết nối"
      })
    }
  }
  if (path === "/api/fetch-source" && req.method === "GET") {
    const targetUrl = parsedUrl.searchParams.get("url") || ""
    if (!isAllowedOfficialSourceUrl(targetUrl)) {
      return sendJson(res, 400, {
        error: "Chỉ hỗ trợ đường dẫn chính thức thuộc https://vanban.chinhphu.vn/."
      })
    }
    try {
      const doc = await fetchChinhPhuDocument(targetUrl)
      return sendJson(res, 200, { item: doc })
    } catch (err) {
      return sendJson(res, 502, {
        error: err?.message || "Không lấy được thông tin từ đường dẫn nguồn."
      })
    }
  }
  if (path === "/api/ai/public" && req.method === "POST") {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || "Yêu cầu không hợp lệ." })
    }
    const modelClient = localEnv.GEMINI_API_KEY
      ? createGeminiModelClient({ apiKey: localEnv.GEMINI_API_KEY })
      : null
    const result = await answerPublicLegalQuery({
      query: String(body?.query || ""),
      catalog: goldenSampleRecords,
      modelClient
    })
    return sendJson(res, result.code === "QUOTA_EXCEEDED" ? 429 : 200, result)
  }
  return res.writeHead(404, BASE_HEADERS).end()
}).listen(4173, "127.0.0.1", () => console.log("http://127.0.0.1:4173"))
