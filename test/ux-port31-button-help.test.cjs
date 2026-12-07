'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const html=fs.readFileSync('docs/index.html','utf8'),i18n=fs.readFileSync('docs/i18n.min.js','utf8');
const markers=["data-vista=\"hoy\"","data-vista=\"inventario\"","data-vista=\"escanear\"","data-vista=\"perchas\"","data-vista=\"clientes\"","data-vista=\"comisiones\"","data-vista=\"gastos\"","data-vista=\"etiquetas\"","data-vista=\"avanzado\"","id=\"btnAltaProducto\"","id=\"btnVaciarCarrito\"","id=\"btnSellarVenta\"","id=\"cerrarModal\"","id=\"cerrarModalFicha\""];
test('UX help Spanish matches the real credit CTA and leaves sync untouched',()=>{
 const help=fs.readFileSync('docs/help-ui.js','utf8'),min=fs.readFileSync('docs/help-ui.min.js','utf8');
 for(const text of ["<b>Record debt (fiado)</b> y <b>Registrar pago</b> llevan lo que cada cliente debe o tiene a favor.","<b>Record debt (fiado)</b> cuando un cliente se lleva algo para pagar después; <b>Registrar pago</b> cuando abona."]) assert.ok(help.includes(text));
 for(const text of ["<b>Record debt (fiado)</b> y <b>Registrar pago</b> llevan lo que cada cliente debe o tiene a favor.","<b>Record debt (fiado)</b> cuando un cliente se lleva algo para pagar despu\\xE9s; <b>Registrar pago</b> cuando abona."]) assert.ok(min.includes(text));
 assert.ok(fs.readFileSync('src/app/app-inline-01.js','utf8').includes('Record debt (fiado)</button>'));
 assert.match(i18n,/"cust.recordCredit":"Registrar pago"/);
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX buttons never submit an enclosing form and close names are localized '+name,async()=>{
 const browser=await engine.launch();
 try{
  const page=await browser.newPage();
  const buttons=markers.map(marker=>html.split('\n').find(l=>l.includes(marker)&&/<button\b/.test(l)).match(/<button\b[^>]*>/)[0]+'X</button>').join('');
  await page.route('https://fixture.test/',r=>r.fulfill({status:200,contentType:'text/html',body:'<!doctype html><form id="fixture">'+buttons+'</form>'}));
  await page.goto('https://fixture.test/');
  await page.addScriptTag({content:i18n});
  const types=await page.locator('#fixture button').evaluateAll(bs=>bs.map(b=>b.type));
  assert.equal(types.length,markers.length);assert.ok(types.every(t=>t==='button'));
  for(const lang of ['en','es']){
   await page.evaluate(lang=>{window.OCI18n.setLang(lang);window.OCI18n.applyStatic()},lang);
   for(const id of ['cerrarModal','cerrarModalFicha']){
    const b=page.locator('#'+id),expected=lang==='es'?'Cerrar':'Close';
    assert.equal(await b.getAttribute('aria-label'),expected);
    assert.equal(await b.getAttribute('title'),expected);
   }
  }
 }finally{await browser.close()}
});
