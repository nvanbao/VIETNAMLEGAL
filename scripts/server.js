import "./build.js"
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
import {
  checkChinhPhuUpdates,
  fetchChinhPhuDocument,
  isAllowedOfficialSourceUrl
} from "../src/source-fetcher.js"

const html = readFileSync("dist/index.html")
const manifest = readFileSync("dist/manifest.webmanifest")
const sw = readFileSync("dist/sw.js")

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
  return res.writeHead(404, BASE_HEADERS).end()
}).listen(4173, "127.0.0.1", () => console.log("http://127.0.0.1:4173"))
