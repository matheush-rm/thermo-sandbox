'use strict';
// Servidor local: node serve.js [porta]  →  http://localhost:8123
// Envia os cabeçalhos de _headers (COOP/COEP): sem eles, ou via file://, o navegador bloqueia SharedArrayBuffer e a sim roda sem worker/threads.
const http=require('http'),fs=require('fs'),path=require('path');
const port=+process.argv[2]||8123,types={'.js':'text/javascript','.html':'text/html; charset=utf-8'};
http.createServer((req,res)=>{
  const f=req.url.split('?')[0].slice(1)||'index.html',type=types[path.extname(f)];
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy','credentialless');
  res.setHeader('Cache-Control','no-store');
  if(!type||!/^[\w-]+\.\w+$/.test(f)){res.statusCode=404;return res.end();} // só arquivos da raiz
  fs.readFile(path.join(__dirname,f),(e,b)=>{if(e){res.statusCode=404;return res.end();}res.setHeader('Content-Type',type);res.end(b);});
}).listen(port,'127.0.0.1',()=>console.log('http://localhost:'+port));
