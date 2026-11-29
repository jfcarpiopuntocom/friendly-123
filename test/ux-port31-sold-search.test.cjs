'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const files=['src/app/app-inline-01.js','docs/app-inline-01.min.js'],ends=["// Gestor de categorías (JFC 2026-09-01)","async function ocMontarTraslado("];
const start="function montarBuscadorVender(productos)";
const sources=files.map((p,i)=>{const s=fs.readFileSync(p,'utf8'),a=s.indexOf(start),b=s.indexOf(ends[i],a+1);assert.ok(a>=0&&b>a);return s.slice(a,b)});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX Sold zero results, clear, Escape and refreshed catalog '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const src of sources){
   const page=await browser.newPage();
   try{
    await page.setContent('<input type="search" id="venderBuscarInput"><div id="venderCategoriaChips"></div><div id="gridVender"><button data-vender-tile="a">Taza</button><button data-vender-tile="b">Libro</button></div>');
    await page.evaluate(src=>{
     window.t=()=>"All";window.OCI18n={locale:()=>'es-EC'};
     window._productosVenderCache=[{id:'a',nombre:'Taza',categoria:'Arte',sku:'T-12',barcode:'12345'},{id:'b',nombre:'Libro',categoria:'Libros',sku:'L-3',barcode:'67890'}];
     window.fetch=()=>{throw Error('search must never fetch')};
     const boot=new Function('window','document','let _venderCategoriaActiva="";const escHtml=s=>String(s);'+src+';return montarBuscadorVender;');
     window.fixtureSearch=boot(window,document);window.fixtureSearch(window._productosVenderCache);
    },src);
    const input=page.locator('#venderBuscarInput'),shown=()=>page.locator('#gridVender [data-vender-tile]:visible').count();
    assert.equal(await shown(),2);await input.fill('12345');assert.equal(await shown(),1);
    await input.fill('not-found');assert.equal(await shown(),0);assert.equal(await page.locator('#venderVacioMsg').count(),1);
    assert.match(await page.locator('#venderVacioMsg').innerText(),/Sin productos/);
    await page.locator('#venderLimpiarFiltros').click();assert.equal(await shown(),2);assert.equal(await input.inputValue(),'');assert.equal(await page.locator('#venderVacioMsg').count(),0);
    await page.locator('[data-chip-cat="Arte"]').click();assert.equal(await shown(),1);
    await input.fill('not-found');await input.press('Escape');assert.equal(await shown(),1);
    await page.evaluate(()=>{window._productosVenderCache=[{id:'a',nombre:'Nuevo',categoria:'Arte',sku:'N-99'}];document.querySelector('[data-vender-tile="b"]').remove();window.fixtureSearch(window._productosVenderCache);window.fixtureSearch(window._productosVenderCache)});
    await input.fill('Taza');assert.equal(await shown(),0);await input.fill('N-99');assert.equal(await shown(),1);
    await input.fill('no');assert.equal(await page.locator('#venderVacioMsg').count(),1);await page.locator('#venderLimpiarFiltros').click();assert.equal(await shown(),1);
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
