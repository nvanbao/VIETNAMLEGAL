import "./build.js"
import { createServer } from "node:http"
import { readFileSync } from "node:fs"

const html = readFileSync("dist/index.html")
const manifest = readFileSync("dist/manifest.webmanifest")
const sw = readFileSync("dist/sw.js")

const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
}

createServer((req, res) => {
  const path = (req.url || "/").split("?")[0]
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
  return res.writeHead(404, BASE_HEADERS).end()
}).listen(4173, "127.0.0.1", () => console.log("http://127.0.0.1:4173"))
