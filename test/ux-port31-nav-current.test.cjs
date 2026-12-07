'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const html=fs.readFileSync('docs/index.html','utf8');
const files=['src/app/app-inline-01.js','docs/app-inline-01.min.js'];
const sources=files.map((p,i)=>{const s=fs.readFileSync(p,'utf8');const a=s.indexOf('document.querySelectorAll("nav button").forEach(btn');const b=s.indexOf(i?',(function(){var CLAVE="f123_ui_pos"':'/* F5 CONSERVA LA POSICION',a);assert.ok(a>=0&&b>a);return s.slice(a,b)});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX native active navigation mirrors aria-current '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const source of sources){
   const page=await browser.newPage();
   try{
    const nav=html.match(/<nav>[\s\S]*?<\/nav>/)[0];
    await page.setContent(nav+'<main>'+['hoy','inventario','escanear','perchas','clientes','comisiones','gastos','etiquetas','avanzado'].map(v=>'<section class="vista'+(v==='hoy'?' activa':'')+'" id="vista-'+v+'"></section>').join('')+'</main>');
    await page.evaluate(src=>{window.refreshes=0;new Function('refrescarVistaActiva',src)(()=>window.refreshes++)},source);
    async function check(v,n){assert.deepEqual(await page.locator('nav [aria-current="page"]').evaluateAll(a=>a.map(e=>e.dataset.vista)),[v]);assert.deepEqual(await page.locator('nav button.activo').evaluateAll(a=>a.map(e=>e.dataset.vista)),[v]);assert.equal(await page.locator('.vista.activa').getAttribute('id'),'vista-'+v);assert.equal(await page.evaluate(()=>window.refreshes),n)}
    await check('hoy',0);let n=0;
    for(const v of ['inventario','escanear','comisiones','hoy']){await page.locator('nav button[data-vista="'+v+'"]').click();await check(v,++n)}
    await page.evaluate(()=>document.querySelector('nav button[data-vista="clientes"]').click());await check('clientes',++n);
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
