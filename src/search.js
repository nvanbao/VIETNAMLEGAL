export const records = [
  ["91/2015/QH13","Bộ luật Dân sự","Dân sự","?classid=&docid=183188&pageid=27160"],
  ["50/2014/QH13","Luật Xây dựng","Xây dựng","?classid=1&docid=175348&pageid=27160"],
  ["72/2020/QH14","Luật Bảo vệ môi trường","Môi trường","?docid=202613&pageid=27160"],
  ["08/2022/NĐ-CP","Nghị định quy định chi tiết một số điều của Luật Bảo vệ môi trường","Môi trường","default.aspx?docid=205092&pageid=27160"]
].map(([id,title,field,path])=>({id,title,field,url:"https://vanban.chinhphu.vn/"+path}))
export function normalize(value){
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("đ","d").replace(/[^a-z0-9]+/g," ").trim()
}
export function search(query="",field=""){
  const words=normalize(query).split(" ")
  return records.filter(r=>(!field||field===r.field)&&words.every(w=>normalize(r.id+" "+r.title).includes(w)))
}
