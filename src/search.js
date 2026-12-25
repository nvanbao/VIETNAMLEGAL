// Danh mục 4 văn bản tham chiếu công khai (metadata đối chiếu trực tiếp từ vanban.chinhphu.vn ngày 25/12/2026).
// Lưu ý: Chưa có bước kiểm duyệt chuyên môn xác nhận tình trạng hiệu lực hiện tại (sửa đổi/bổ sung/thay thế).

export const records = [
  {
    id: "91/2015/QH13",
    title: "Bộ luật Dân sự",
    field: "Dân sự",
    type: "Bộ luật",
    issuer: "Quốc hội",
    signer: "Nguyễn Sinh Hùng",
    issuedAt: "24/11/2015",
    effectiveAt: "01/01/2017",
    effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
    reviewStatus: "published",
    sourceName: "Cổng TTĐT Chính phủ",
    checkedAt: "2026-12-25",
    url: "https://vanban.chinhphu.vn/?classid=&docid=183188&pageid=27160",
    pdfUrls: [
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2016/01/91.signed.pdf",
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2016/01/91_.pdf"
    ],
    htmlSha256: "8a9460b144b22e4941d93fe4c97f54793b8e8bee98fdebb2d3226361e06e90ae",
    note: "Đã đối chiếu số hiệu, cơ quan, ngày ban hành, ngày có hiệu lực ban đầu và tệp PDF ký số. Chưa xác minh toàn văn sửa đổi hiện tại."
  },
  {
    id: "50/2014/QH13",
    title: "Luật Xây dựng",
    field: "Xây dựng",
    type: "Luật",
    issuer: "Quốc hội",
    signer: "Nguyễn Sinh Hùng",
    issuedAt: "18/06/2014",
    effectiveAt: "01/01/2015",
    effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
    reviewStatus: "published",
    sourceName: "Cổng TTĐT Chính phủ",
    checkedAt: "2026-12-25",
    url: "https://vanban.chinhphu.vn/?classid=1&docid=175348&pageid=27160",
    pdfUrls: [
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2014/08/50_xaydung.signed.pdf"
    ],
    htmlSha256: "568f903b6163e40cd295b8864173c4226c6ba55c22ee806d914423f4db2ae2ce",
    note: "Đã đối chiếu metadata gốc và PDF ký số. Cần kiểm duyệt viên bổ sung văn bản sửa đổi, bổ sung và tình trạng hiệu lực hiện hành."
  },
  {
    id: "72/2020/QH14",
    title: "Luật Bảo vệ môi trường",
    field: "Môi trường",
    type: "Luật",
    issuer: "Quốc hội",
    signer: "Nguyễn Thị Kim Ngân",
    issuedAt: "17/11/2020",
    effectiveAt: "01/01/2022",
    effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
    reviewStatus: "published",
    sourceName: "Cổng TTĐT Chính phủ",
    checkedAt: "2026-12-25",
    url: "https://vanban.chinhphu.vn/?docid=202613&pageid=27160",
    pdfUrls: [
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2021/02/72.signed.pdf"
    ],
    htmlSha256: "318e24442b64aee1268b55ee9c2d6a516fa795e3b239d1456f21690f7886f6cd",
    note: "Đã đối chiếu metadata gốc và PDF ký số. Có nghị định hướng dẫn liên quan (ví dụ 08/2022/NĐ-CP)."
  },
  {
    id: "08/2022/NĐ-CP",
    title: "Nghị định quy định chi tiết một số điều của Luật Bảo vệ môi trường",
    field: "Môi trường",
    type: "Nghị định",
    issuer: "Chính phủ",
    signer: "Lê Văn Thành",
    issuedAt: "10/01/2022",
    effectiveAt: "10/01/2022",
    effectiveStatus: "CHƯA XÁC MINH HIỆU LỰC",
    reviewStatus: "published",
    sourceName: "Cổng TTĐT Chính phủ",
    checkedAt: "2026-12-25",
    url: "https://vanban.chinhphu.vn/default.aspx?docid=205092&pageid=27160",
    pdfUrls: [
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2022/01/08-nd.signed.pdf",
      "https://datafiles.chinhphu.vn/cpp/files/vbpq/2022/01/pl-08-nd.pdf"
    ],
    htmlSha256: "24482f7d5831ce002fc7eea8181b2bc04ecd1e8b7ae6a5cacf21ea204683ecaf",
    note: "Đã đối chiếu metadata gốc, PDF ký số và phụ lục. Chưa kiểm duyệt các nghị định sửa đổi kế tiếp."
  }
]

export function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function search(query = "", field = "") {
  const normalizedQuery = normalize(query)
  const words = normalizedQuery ? normalizedQuery.split(" ") : []
  return records.filter(
    (r) =>
      (!field || field === r.field) &&
      words.every((w) => normalize(r.id + " " + r.title).includes(w))
  )
}

/**
 * Tìm kiếm nâng cao trên tập dữ liệu bất kỳ — chỉ trả về bản ghi đã duyệt (reviewStatus === "published").
 */
export function advancedSearch(dataset = records, filters = {}) {
  const { query = "", field = "", issuer = "", type = "", year = "" } = filters
  const normalizedQuery = normalize(query)
  const words = normalizedQuery ? normalizedQuery.split(" ") : []

  return dataset.filter((r) => {
    if (r.reviewStatus && r.reviewStatus !== "published") return false
    if (field && r.field !== field) return false
    if (issuer && r.issuer !== issuer) return false
    if (type && r.type !== type) return false
    if (year && !(String(r.issuedAt || "").includes(year) || String(r.id || "").includes(`/${year}/`))) {
      return false
    }
    const haystack = normalize(
      [r.id, r.title, r.field, r.type, r.issuer, r.note].filter(Boolean).join(" ")
    )
    return words.every((w) => haystack.includes(w))
  })
}
