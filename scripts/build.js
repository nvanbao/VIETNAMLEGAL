import { readFileSync, mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs"

function toInlineScript(code) {
  // Chuyển ES module thuần thành mã inline an toàn chạy trong <script type="module"> của dist/index.html
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^\s*export\s+(?=(const|let|var|function|async\s+function|class)\b)/gm, "")
    .trim()
}

mkdirSync("dist", { recursive: true })

const modules = [
  "src/search.js",
  "src/golden-sample.js",
  "src/ingestion.js",
  "src/compare.js",
  "src/parser.js",
  "src/rag.js",
  "src/vault.js"
]
const bundled = modules
  .filter((file) => existsSync(file))
  .map((file) => `// === ${file} ===\n${toInlineScript(readFileSync(file, "utf8"))}`)
  .join("\n\n")

const html = readFileSync("src/index.html", "utf8").replace("/*SEARCH*/", () => bundled)
writeFileSync("dist/index.html", html, "utf8")

for (const asset of ["manifest.webmanifest", "sw.js", "_headers"]) {
  if (existsSync(`src/${asset}`)) {
    copyFileSync(`src/${asset}`, `dist/${asset}`)
  }
}
