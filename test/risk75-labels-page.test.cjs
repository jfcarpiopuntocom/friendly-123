'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const source=fs.readFileSync('src/app/app-inline-01.js','utf8');
const min=fs.readFileSync('docs/app-inline-01.min.js','utf8');
function cut(s){const a=s.indexOf('async function cargarEtiquetas()'),b=s.indexOf('async function abrirEtiqueta(',a);assert.ok(a>=0&&b>a);return s.slice(a,b)}
for(const [engineName,engine] of [['Chromium',chromium],['WebKit',webkit]])for(const [kind,code] of [['source',source],['served',min]]){
 test('H18 labels bounded/search complete '+engineName+' '+kind,async()=>{
 const browser=await engine.launch();
 try {
 const page=await browser.newPage();
 await page.setContent('<html lang="es"><div id="gridEtiquetas"></div></html>');
 await page.addScriptTag({content: 'const API="/api";let ubicacionActual="u";window.t=k=>k;window.OCAuth={rolActual:()=>"dueno"};window.OCTienda={cuadernoId:()=>"a"};window.rows=Array.from({length:2000},(_,i)=>({id:"p"+i,nombre:"Café "+i,sku:"SKU"+i,barcode:"BC"+i,precio:i}));window.fetch=async()=>({ok:true,json:async()=>rows});const escHtml=x=>String(x),argHtml=x=>JSON.stringify(x).replace(/"/g,"&quot;"),fmtMoney=x=>String(x);window.selected=[];window.abrirEtiqueta=x=>selected.push(x);'+cut(code)});
 await page.evaluate(()=>cargarEtiquetas());
 assert.equal(await page.locator('.etiqueta-card').count(),60);
 await page.locator('#oc-label-next').click();assert.match(await page.locator('#oc-label-count').textContent(),/61–120 \/ 2000/);
 await page.locator('#oc-label-prev').click();assert.match(await page.locator('#oc-label-count').textContent(),/1–60 \/ 2000/);
 await page.locator('#oc-label-query').fill('cafe 1999');assert.equal(await page.locator('.etiqueta-card').count(),1);assert.match(await page.locator('.nombre-prod').textContent(),/1999/);
 await page.locator('#oc-label-query').fill('BC1998');assert.equal(await page.locator('.etiqueta-card').count(),1);assert.match(await page.locator('.sku-prod').textContent(),/SKU1998/);
 await page.locator('.etiqueta-card').click();assert.deepEqual(await page.evaluate(()=>selected),['p1998']);
 await page.locator('.etiqueta-card').press('Enter');assert.deepEqual(await page.evaluate(()=>selected),['p1998','p1998']);
 await page.locator('#oc-label-query').fill('not found');assert.equal(await page.locator('.etiqueta-card').count(),0);
 await page.locator('#oc-label-query').fill('');assert.equal(await page.locator('.etiqueta-card').count(),60);
 await page.evaluate(()=>{rows=rows.slice(0,2);return cargarEtiquetas()});assert.equal(await page.locator('.etiqueta-card').count(),2);assert.equal(await page.locator('#oc-label-query').count(),0);
 }finally{await browser.close()}
 });
}
