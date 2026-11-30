'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const paths=[['source','docs/vista-perchas.js'],['served','docs/vista-perchas.min.js']];
for(const [kind,path] of paths)for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test(`Transfers reject stale GET responses (${kind} ${name})`,async()=>{
  const src=fs.readFileSync(path,'utf8'),a=src.indexOf('const transferenciasEnCurso'),b=src.indexOf('function init()',a);
  assert.ok(a>=0&&b>a,'transfer guards must be present in both source and served asset');
  const browser=await engine.launch();
  try{
   const page=await browser.newPage();
   await page.setContent('<div id="vp-transfers"></div>');
   await page.addScriptTag({content:`window.current='A';window.pending=[];window.OCTienda={cuadernoId:()=>current};window.t=k=>k;const $=id=>document.getElementById(id),esc=s=>String(s),API='/api',cargar=()=>{};window.fetch=(url,opts)=>new Promise(resolve=>pending.push({url,opts,resolve}));`+src.slice(a,b)+`;window.load=renderTransferencias;window.resolveAt=(i,n,ok=true)=>pending[i].resolve({ok,json:async()=>[{id:n,nombre:n,cantidad:1,desdeNombre:'Origin',haciaNombre:'Destination',estado:'solicitada'}]});`});
   const result=await page.evaluate(async()=>{
    const text=()=>document.querySelector('#vp-transfers').textContent;
    const a=load();current='B';const b=load();resolveAt(1,'B product');await b;resolveAt(0,'A product');await a;const cross=text();
    const c=load(),d=load();resolveAt(3,'New product');await d;resolveAt(2,'Old product');await c;const order=text();
    const e=load(),f=load();resolveAt(5,'Fresh product');await f;resolveAt(4,'Error',false);await e;const error=text();
    const g=load();window.dispatchEvent(new Event('oc-logout'));document.querySelector('#vp-transfers').textContent='Logged out';resolveAt(6,'Private product');await g;const logout=text();
    const h=load();window.dispatchEvent(new Event('oc-login'));document.querySelector('#vp-transfers').textContent='New session';resolveAt(7,'Prior session');await h;const login=text();
    const i=load();const newPanel=document.createElement('div');newPanel.id='vp-transfers';newPanel.textContent='Replacement panel';document.querySelector('#vp-transfers').replaceWith(newPanel);resolveAt(8,'Detached panel');await i;return {cross,order,error,logout,login,replacement:text()};
   });
   assert.match(result.cross,/B product/);assert.doesNotMatch(result.cross,/A product/);
   assert.match(result.order,/New product/);assert.doesNotMatch(result.order,/Old product/);
   assert.match(result.error,/Fresh product/);assert.doesNotMatch(result.error,/Could not load/);
   assert.equal(result.logout,'Logged out');assert.equal(result.login,'New session');assert.equal(result.replacement,'Replacement panel');
  }finally{await browser.close()}
 });
}
