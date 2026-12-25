// Mô-đun nhập metadata, chống trùng lặp, quản lý phiên bản bất biến và kiểm duyệt dữ liệu.
// Phục vụ kiểm chứng: T03 (phân quyền publish), T08 (idempotent), T10 (chặn bản nháp chưa duyệt).

export const REVIEW_STATUSES = Object.freeze({
  DRAFT: "draft",
  PENDING_REVIEW: "pending_review",
  PENDING_VERIFICATION: "pending_verification",
  PUBLISHED: "published",
  REJECTED: "rejected"
})

export const ALLOWED_REVIEW_ROLES = new Set(["reviewer", "admin"])

function isValidHttpUrl(value) {
  if (!value || typeof value !== "string") return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

function stableHashInput(input) {
  return JSON.stringify({
    id: String(input.id || "").trim(),
    title: String(input.title || "").trim(),
    field: String(input.field || "").trim(),
    type: String(input.type || "").trim(),
    issuer: String(input.issuer || "").trim(),
    issuedAt: String(input.issuedAt || "").trim(),
    effectiveAt: String(input.effectiveAt || "").trim(),
    url: String(input.url || "").trim(),
    pdfUrls: Array.isArray(input.pdfUrls) ? [...input.pdfUrls].sort() : []
  })
}

async function computeSha256Hex(text) {
  const bytes = new TextEncoder().encode(text)
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

function cloneFrozen(value) {
  return Object.freeze(JSON.parse(JSON.stringify(value)))
}

/**
 * Tạo kho quản lý phiên bản cục bộ (tách biệt danh mục demo đã duyệt với bản nháp chờ duyệt).
 * @param {Array<object>} initialPublishedRecords
 */
export function createCatalogStore(initialPublishedRecords = []) {
  const versions = []
  const auditLogs = []
  const seenKeys = new Set()

  for (const rec of initialPublishedRecords) {
    const versionNo = rec.versionNo ?? 1
    const contentHash = rec.contentHash || `legacy-${rec.id}-v${versionNo}`
    const snapshot = cloneFrozen({
      ...rec,
      versionNo,
      contentHash,
      sourceUrl: rec.sourceUrl || rec.url || "",
      fetchedAt: rec.fetchedAt || rec.checkedAt || null,
      reviewStatus: rec.reviewStatus || REVIEW_STATUSES.PUBLISHED,
      effectiveStatus: rec.effectiveStatus || "CHƯA XÁC MINH HIỆU LỰC",
      reviewedBy: rec.reviewedBy || null,
      reviewedAt: rec.reviewedAt || null,
      legalBasis: rec.legalBasis || null
    })
    versions.push(snapshot)
    seenKeys.add(`${snapshot.id}::${contentHash}`)
  }

  return { versions, auditLogs, seenKeys }
}

/**
 * Nhập một bản ghi metadata mới vào hàng chờ kiểm duyệt.
 * - Nhập lặp cùng (id, contentHash) -> không nhân đôi (T08).
 * - Nội dung thay đổi -> tạo versionNo mới, giữ nguyên phiên bản cũ bất biến (T07).
 * - Thiếu nguồn URL hoặc ngày ban hành/hiệu lực không rõ -> pending_verification.
 */
export async function ingestRecord(store, input, options = {}) {
  const id = String(input?.id || "").trim()
  const title = String(input?.title || "").trim()
  if (!id || !title) {
    throw new Error("INVALID_INPUT: Thiếu số hiệu (id) hoặc tên văn bản (title).")
  }

  const nowIso = options.nowIso || new Date().toISOString()
  const providedHash = typeof input.contentHash === "string" && input.contentHash.trim()
    ? input.contentHash.trim().toLowerCase()
    : null
  const contentHash = providedHash || (await computeSha256Hex(stableHashInput(input)))
  const dedupKey = `${id}::${contentHash}`

  if (store.seenKeys.has(dedupKey)) {
    const existing = store.versions.find((v) => v.id === id && v.contentHash === contentHash)
    store.auditLogs.push(Object.freeze({
      action: "INGEST_SKIPPED_DUPLICATE",
      docId: id,
      versionNo: existing?.versionNo ?? null,
      at: nowIso,
      actor: options.actor || "system"
    }))
    return { action: "duplicate", version: existing }
  }

  const sourceUrl = String(input.sourceUrl || input.url || "").trim()
  const issuedAt = String(input.issuedAt || "").trim()
  const effectiveAt = String(input.effectiveAt || "").trim()
  const missingReasons = []

  if (!isValidHttpUrl(sourceUrl)) missingReasons.push("Thiếu hoặc sai định dạng URL nguồn chính thức")
  if (!issuedAt) missingReasons.push("Chưa rõ ngày ban hành")
  if (!effectiveAt) missingReasons.push("Chưa rõ ngày có hiệu lực")

  const initialStatus = missingReasons.length > 0
    ? REVIEW_STATUSES.PENDING_VERIFICATION
    : (input.asDraft ? REVIEW_STATUSES.DRAFT : REVIEW_STATUSES.PENDING_REVIEW)

  const existingVersions = store.versions.filter((v) => v.id === id)
  const nextVersionNo = existingVersions.reduce((max, v) => Math.max(max, v.versionNo), 0) + 1

  const version = cloneFrozen({
    id,
    title,
    field: String(input.field || "Khác").trim(),
    type: String(input.type || "Chưa phân loại").trim(),
    issuer: String(input.issuer || "Chưa xác minh").trim(),
    issuedAt: issuedAt || null,
    effectiveAt: effectiveAt || null,
    url: isValidHttpUrl(sourceUrl) ? sourceUrl : "",
    sourceUrl: isValidHttpUrl(sourceUrl) ? sourceUrl : "",
    pdfUrls: Array.isArray(input.pdfUrls) ? input.pdfUrls.filter(isValidHttpUrl) : [],
    contentHash,
    fileSha256: input.fileSha256 || null,
    fetchedAt: input.fetchedAt || nowIso,
    versionNo: nextVersionNo,
    reviewStatus: initialStatus,
    effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
    missingReasons,
    reviewedBy: null,
    reviewedAt: null,
    legalBasis: null,
    isMockFixture: Boolean(input.isMockFixture)
  })

  store.versions.push(version)
  store.seenKeys.add(dedupKey)
  store.auditLogs.push(Object.freeze({
    action: nextVersionNo > 1 ? "INGEST_NEW_VERSION" : "INGEST_CREATED",
    docId: id,
    versionNo: nextVersionNo,
    status: initialStatus,
    at: nowIso,
    actor: options.actor || "system"
  }))

  return { action: nextVersionNo > 1 ? "new_version" : "created", version }
}

/**
 * Thực hiện kiểm duyệt một phiên bản văn bản.
 * Chỉ reviewer hoặc admin mới được công bố (published) hoặc từ chối (rejected) — T03.
 */
export function reviewRecord(store, {
  id,
  versionNo,
  actorRole,
  actorName = "Ẩn danh",
  decision,
  legalBasis = "",
  effectiveStatus = "CHƯA XÁC MINH HIỆU LỰC",
  nowIso = new Date().toISOString()
}) {
  if (!ALLOWED_REVIEW_ROLES.has(actorRole)) {
    const err = new Error("FORBIDDEN: Chỉ kiểm duyệt viên hoặc quản trị viên mới có quyền duyệt/công bố.")
    err.code = "FORBIDDEN"
    throw err
  }
  if (decision !== REVIEW_STATUSES.PUBLISHED && decision !== REVIEW_STATUSES.REJECTED) {
    throw new Error("INVALID_DECISION: Quyết định phải là 'published' hoặc 'rejected'.")
  }

  const idx = store.versions.findIndex((v) => v.id === id && v.versionNo === versionNo)
  if (idx === -1) {
    throw new Error(`NOT_FOUND: Không tìm thấy ${id} phiên bản ${versionNo}.`)
  }

  const current = store.versions[idx]
  if (decision === REVIEW_STATUSES.PUBLISHED) {
    if (!isValidHttpUrl(current.sourceUrl)) {
      throw new Error("MISSING_SOURCE: Không thể công bố bản ghi thiếu URL nguồn chính thức.")
    }
    if (effectiveStatus !== "CHƯA XÁC MINH HIỆU LỰC" && !String(legalBasis).trim()) {
      throw new Error("MISSING_BASIS: Khi kết luận hiệu lực phải ghi rõ căn cứ điều khoản.")
    }
  }

  const updated = cloneFrozen({
    ...current,
    reviewStatus: decision,
    effectiveStatus: decision === REVIEW_STATUSES.PUBLISHED ? effectiveStatus : current.effectiveStatus,
    reviewedBy: actorName,
    reviewedRole: actorRole,
    reviewedAt: nowIso,
    legalBasis: String(legalBasis || "").trim() || null
  })

  // Tạo bản ghi lịch sử bất biến mới thay vì ghi đè đối tượng cũ
  store.versions[idx] = updated
  store.auditLogs.push(Object.freeze({
    action: decision === REVIEW_STATUSES.PUBLISHED ? "REVIEW_PUBLISHED" : "REVIEW_REJECTED",
    docId: id,
    versionNo,
    actor: actorName,
    role: actorRole,
    at: nowIso
  }))

  return updated
}

/**
 * Trả về danh mục công khai (chỉ phiên bản mới nhất đã published của từng văn bản).
 * Chặn triệt để bản nháp, chờ duyệt, chờ xác minh và bị từ chối (T10).
 */
export function getPublicCatalog(store) {
  const latestByDoc = new Map()
  for (const v of store.versions) {
    if (v.reviewStatus !== REVIEW_STATUSES.PUBLISHED) continue
    const prev = latestByDoc.get(v.id)
    if (!prev || v.versionNo > prev.versionNo) {
      latestByDoc.set(v.id, v)
    }
  }
  return Array.from(latestByDoc.values())
}

/**
 * Trả về hàng chờ kiểm duyệt (draft, pending_review, pending_verification, rejected).
 */
export function getReviewQueue(store) {
  return store.versions.filter((v) => v.reviewStatus !== REVIEW_STATUSES.PUBLISHED)
}
