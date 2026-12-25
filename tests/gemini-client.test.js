import test from "node:test"
import assert from "node:assert/strict"
import { createGeminiModelClient } from "../src/gemini-client.js"

test("createGeminiModelClient đặt khóa ở header x-goog-api-key và bóc JSON hợp lệ", async () => {
  let seenUrl = ""
  let seenHeaderKey = ""
  const client = createGeminiModelClient({
    apiKey: "TEST_KEY_NOT_REAL",
    model: "gemini-2.5-flash",
    fetchImpl: async (url, init) => {
      seenUrl = url
      seenHeaderKey = init.headers["x-goog-api-key"]
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      answer: "Luật 72/2020/QH14 ban hành ngày 17/11/2020.",
                      citations: [{ docId: "72/2020/QH14", provisionLabel: null }]
                    })
                  }
                ]
              }
            }
          ]
        })
      }
    }
  })

  const out = await client({
    systemPrompt: "Chỉ dẫn hệ thống",
    userPrompt: "Câu hỏi",
    context: [
      {
        docId: "72/2020/QH14",
        title: "Luật Bảo vệ môi trường",
        sourceUrl: "https://vanban.chinhphu.vn/?docid=202613&pageid=27160",
        effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC"
      }
    ]
  })

  assert.equal(seenUrl.includes("TEST_KEY_NOT_REAL"), false)
  assert.equal(seenHeaderKey, "TEST_KEY_NOT_REAL")
  assert.equal(out.citations.length, 1)
  assert.equal(out.citations[0].sourceUrl, "https://vanban.chinhphu.vn/?docid=202613&pageid=27160")
})

test("createGeminiModelClient gặp 429 ném QUOTA_EXCEEDED và 404 tự fallback model kế tiếp", async () => {
  const client429 = createGeminiModelClient({
    apiKey: "DUMMY",
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) })
  })
  await assert.rejects(() => client429({ systemPrompt: "", userPrompt: "", context: [] }), /429|hạn mức/)

  const tried = []
  const client404 = createGeminiModelClient({
    apiKey: "DUMMY",
    model: "model-missing",
    fallbackModels: ["gemini-2.5-flash"],
    fetchImpl: async (url) => {
      tried.push(url)
      if (url.includes("model-missing")) return { ok: false, status: 404, json: async () => ({}) }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"answer":"OK","citations":[]}' }] } }]
        })
      }
    }
  })
  const res = await client404({ systemPrompt: "", userPrompt: "", context: [] })
  assert.equal(tried.length, 2)
  assert.equal(res.model, "gemini-2.5-flash")
  assert.equal(res.answer, "OK")
})
