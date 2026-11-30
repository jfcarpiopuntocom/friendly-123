'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const paths=["docs/vista-perchas.js","docs/vista-perchas.min.js"],bounds=[["      const esLang = String(window.OCI18n?.locale?.() || 'en').startsWith('es');","    } catch (err) {\n      body.innerHTML ="],["const esLang=String(window.OCI18n?.locale?.()||\"en\").startsWith(\"es\"),barraFiltro","}catch(err){body.innerHTML="]];
function chunk(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j)}
const products=[
 {id:'yellow',nombre:'High margin',sku:'MARG',stockActual:99,umbralAmarillo:2,estado:'amarillo'},
 {id:'expired',nombre:'Expired',stockActual:20,umbralAmarillo:3,estado:'rojo'},
 {id:'unknown',nombre:'Unknown',stockActual:null,umbralAmarillo:10,estado:'naranja'},
 {id:'low',nombre:'Café "A"',sku:'LOW-001',barcode:'78600',stockActual:4,umbralAmarillo:5,estado:'naranja'},
 {id:'zero',nombre:'Empty',stockActual:0,umbralAmarillo:0,estado:'rojo'},
 {id:'healthy',nombre:'Healthy',stockActual:3,umbralAmarillo:1,estado:'verde'}
].map(p=>({...p,precio:1}));
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX shelves filter respects real thresholds, unknown and combined search '+name,async()=>{
 const browser=await engine.launch();
 try{
  const page=await browser.newPage();
  await page.setContent('<div id="shelf"></div>');
  await page.addScriptTag({content:fs.readFileSync('docs/core/business-read-model.js','utf8')});
  for(const [i,path] of paths.entries())for(const lang of ['en','es']){
   const code=chunk(fs.readFileSync(path,'utf8'),...bounds[i]);
   await page.evaluate(({code,products,lang})=>{
    window.OCI18n={locale:()=>lang};window.OCAuth={puedeGestionar:()=>true};
    const body=document.querySelector('#shelf'),color={bg:'#fff',border:'#000'};
    const SIMON={azul:color},esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
    new Function('body','prods','SIMON','esc','money','resumenHtml','repartoHtml','_cablearCompradores',code)(body,products,SIMON,esc,String,'','',()=>{});
   },{code,products,lang});
   const visible=()=>page.locator('[data-vp-prod]:visible').evaluateAll(a=>a.map(e=>e.dataset.vpProd));
   const search=page.locator('#vp-carpeta-buscar'),low=page.locator('#vp-carpeta-bajo');
   assert.equal((await visible()).length,6);
   await low.click();assert.deepEqual(await visible(),['low','zero']);assert.equal(await low.getAttribute('aria-pressed'),'true');
   await search.fill('78600');assert.deepEqual(await visible(),['low']);
   await search.fill('MARG');assert.deepEqual(await visible(),[]);assert.equal(await page.locator('#vp-carpeta-vacio').getAttribute('role'),'status');
   await search.press('Escape');assert.deepEqual(await visible(),['low','zero']);
   await low.click();await search.fill('Café "A"');assert.deepEqual(await visible(),['low']);assert.equal(await page.locator('#vp-carpeta-vacio').count(),0);
  }
 }finally{await browser.close()}
});
