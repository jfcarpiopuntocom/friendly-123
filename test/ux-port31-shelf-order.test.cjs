'use strict';
const {historical}=require('./helpers/ux-port31-reviewed-asset.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const baseline='eb8bafc754a89055b35ddce637ac12f0956eae53';
const paths=['docs/vista-perchas.js','docs/vista-perchas.min.js'];
const bounds=[["  let _ordenPercha =","  // Percha activa en el modal"],["let _ordenPercha=","let perchaGestionId="]],sortBounds=[["        ms.sort((a, b) => {\n          const va = a[col], vb = b[col];","      } else {\n        ms.sort((a, b) => (ORDEN"],["ms.sort((a,b)=>{const va=a[col],vb=b[col];","}else ms.sort((a,b)=>(ORDEN"]];
function chunk(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j)}
const rows=[{id:'unknown',cumplimiento:null},{id:'zero',cumplimiento:0},{id:'ten',cumplimiento:10},{id:'missing'},{id:'two',cumplimiento:2}];
function order(src,i,asc){const code=chunk(src,...sortBounds[i]);const ms=structuredClone(rows);vm.runInNewContext(code,{ms,col:'cumplimiento',_ordenPercha:{asc}});return ms.map(x=>x.id)}
for(const [i,path] of paths.entries())test('UX shelves null-last ascending/descending '+path,()=>{
 const src=fs.readFileSync(path,'utf8'),old=execFileSync('git',['show',baseline+':'+path],{encoding:'utf8'});
 assert.notDeepEqual(order(old,i,true),['zero','two','ten','unknown','missing']);
 assert.deepEqual(order(src,i,true),['zero','two','ten','unknown','missing']);
 assert.deepEqual(order(src,i,false),['ten','two','zero','unknown','missing']);
 // All unrelated code, including transfers and report projection, is byte identical.
 const historic=historical(path,src,'afec425504e97187c7f282f65181230361b158c5');assert.equal(chunk(src,...bounds[i]),chunk(historic,...bounds[i]));assert.equal(chunk(src,...sortBounds[i]),chunk(historic,...sortBounds[i]));let normalized=historic.replace(chunk(historic,...bounds[i]),chunk(old,...bounds[i])).replace(chunk(historic,...sortBounds[i]),chunk(old,...sortBounds[i]));
 const oldRender=[["      body.innerHTML = resumenHtml + repartoHtml + `<div style=\"display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;\">","    } catch (err) {\n      body.innerHTML ="],["body.innerHTML=resumenHtml+repartoHtml+`<div style=\"display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;\">","}catch(err){body.innerHTML="]],newRender=[["      const esLang = String(window.OCI18n?.locale?.() || 'en').startsWith('es');","    } catch (err) {\n      body.innerHTML ="],["const esLang=String(window.OCI18n?.locale?.()||\"en\").startsWith(\"es\"),barraFiltro","}catch(err){body.innerHTML="]];
 normalized=normalized.replace(chunk(normalized,...newRender[i]),chunk(old,...oldRender[i]));
 assert.equal(normalized,old);
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX shelves sort preference and touch controls '+name,async()=>{
 const browser=await engine.launch();
 try{
  const page=await browser.newPage();
  await page.route('https://fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<div id="vp-orden"></div>'}));
  await page.goto('https://fixture.test/');
  for(const [i,path] of paths.entries()){
   const src=fs.readFileSync(path,'utf8');
   const init=chunk(src,...bounds[i]);
   const result=await page.evaluate(init=>{
    const cont=document.createElement('div');cont.id='vp-orden';
    document.getElementById('vp-orden').replaceWith(cont);
    sessionStorage.setItem('f123_vp_orden','{"col":"cumplimiento","asc":false}');
    return new Function('const COLUMNAS_PERCHA=[{key:"nombre",label:"Name"},{key:"ventasMes",label:"Monthly sales"},{key:"cumplimiento",label:"Target %"}];let calls=0;const cargar=()=>calls++;'+init+';pintarBotonesOrdenPercha();const b=document.querySelector("[data-ord-percha-col=cumplimiento]");const initial=b.classList.contains("hundida")&&b.textContent.endsWith("↓");const height=getComputedStyle(b).minHeight;b.click();return {initial,height,calls,saved:JSON.parse(sessionStorage.getItem("f123_vp_orden"))};')();
   },init);
   assert.deepEqual(result,{initial:true,height:'44px',calls:1,saved:{col:'cumplimiento',asc:true}});
  }
 }finally{await browser.close()}
});
