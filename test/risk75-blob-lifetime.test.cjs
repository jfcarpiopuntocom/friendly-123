'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const candidate=fs.readFileSync('src/app/app-inline-01.js','utf8'),baseline=historic.source("src/app/app-inline-01.js");
function cut(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j)}
function code(s){return cut(s,'function leerFotoRedimensionada(','async function guardarEdicionProducto')+cut(s,'function imprimirSoloBarcode(','function cerrarModalEtiqueta')}
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('F43 Blob URLs and canvas released on success, decode and canvas failure '+name,async()=>{
 const browser=await engine.launch();try{
 const page=await browser.newPage();await page.setContent('<main></main>');
 await page.addScriptTag({content:code(candidate)});
 const result=await page.evaluate(async()=>{
  const live=new Set(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
  let created=0,revoked=0,downloads=0;
  URL.createObjectURL=b=>{const u=create(b);live.add(u);created++;return u};
  URL.revokeObjectURL=u=>{if(live.delete(u))revoked++;revoke(u)};
  const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===1500?0:ms,...args);
  HTMLAnchorElement.prototype.click=function(){downloads++};
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="black"/></svg>';
  const file=new Blob([svg],{type:'image/svg+xml'}),input={files:[file]},bad={files:[new Blob(['bad'],{type:'image/png'})]};
  for(let i=0;i<100;i++){if(!await leerFotoRedimensionada(input))throw Error('photo success');if(!await guardarBarcodeComoImagen(svg,{sku:'synthetic'}))throw Error('barcode success')}
  const draw=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(){throw Error('synthetic canvas failure')};
  const photoFail=await leerFotoRedimensionada(input),barcodeFail=await guardarBarcodeComoImagen(svg,{sku:'synthetic'});
  CanvasRenderingContext2D.prototype.drawImage=draw;
  const badPhoto=await leerFotoRedimensionada(bad),badBarcode=await guardarBarcodeComoImagen('not svg',{sku:'synthetic'});
  const originalImage=window.Image;window.Image=class {set src(v){}};
  window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?0:ms,...args);
  const hung=await leerFotoRedimensionada(input),hungCode=await guardarBarcodeComoImagen(svg,{sku:'synthetic'});window.Image=originalImage;
  await new Promise(r=>timer(r,30));return {created,revoked,live:live.size,downloads,photoFail,barcodeFail,badPhoto,badBarcode,hung,hungCode};
 });
 assert.equal(result.downloads,100);assert.equal(result.created,result.revoked);assert.equal(result.live,0);
 for(const k of ['photoFail','badPhoto','hung'])assert.equal(result[k],null);
 for(const k of ['barcodeFail','badBarcode','hungCode'])assert.equal(result[k],false);
 console.log('F43 '+name+': '+result.created+' URLs created and released');
 }finally{await browser.close()}
});
test('F43 RED baseline leaves Blob URL when canvas draw throws; candidate settles and releases',async()=>{
 function run(s){let active=0;let onload;const image=class {constructor(){onload=()=>this.onload()}get width(){return 10}get height(){return 10}set src(v){}};
 const fn=new Function('Image','URL','document','setTimeout','clearTimeout',cut(s,'function leerFotoRedimensionada(','async function guardarEdicionProducto')+'return leerFotoRedimensionada')(image,{createObjectURL(){active++;return 'blob:x'},revokeObjectURL(){active--}},{createElement:()=>({getContext:()=>({drawImage(){throw Error('draw failure')}})})},()=>1,()=>{});
 const promise=fn({files:[{}]});let thrown=false;try{onload()}catch(_){thrown=true}return {promise,active,thrown};}
 const old=run(baseline);assert.equal(old.thrown,true);assert.equal(old.active,1);
 const next=run(candidate);assert.equal(next.thrown,false);assert.equal(next.active,0);assert.equal(await next.promise,null);
});
