import test from "node:test"
import assert from "node:assert/strict"
import {records,search} from "../src/search.js"
test("Không dấu",()=>assert.equal(search("xay dung")[0].id,"50/2014/QH13"))
test("Số hiệu",()=>assert.equal(search("08/2022/nd-cp")[0].field,"Môi trường"))
test("Lĩnh vực",()=>assert.equal(search("","Môi trường").length,2))
test("Lọc kết hợp",()=>assert.equal(search("dân sự","Xây dựng").length,0))
test("Không có kết quả",()=>assert.deepEqual(search("xyz"),[]))
test("Mỗi văn bản có nguồn riêng",()=>assert.equal(new Set(records.map(r=>new URL(r.url).searchParams.get("docid"))).size,4))
