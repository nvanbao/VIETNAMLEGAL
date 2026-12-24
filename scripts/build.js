import {readFileSync,mkdirSync,writeFileSync} from "node:fs"
mkdirSync("dist",{recursive:true})
writeFileSync("dist/index.html",readFileSync("src/index.html","utf8").replace("/*SEARCH*/",()=>readFileSync("src/search.js","utf8")))
