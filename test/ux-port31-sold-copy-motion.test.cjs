'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const read=p=>fs.readFileSync(p,'utf8');
test('UX Sold instructions describe existing selector without touching Undo',()=>{
 const html=read('docs/index.html'),dict=read('docs/i18n.js'),min=read('docs/i18n.min.js');
 assert.ok(html.indexOf('id="ventaCliente"')<html.indexOf('id="gridVender"'));
 assert.ok(html.includes("2. Pick the customer (if any) in the selector above the product grid."));
 for(const text of ["Pick a customer (if any) above the product grid, open a product, review the sale details and confirm. Scroll down for the day's close.","2. Pick the customer (if any) in the selector above the product grid.","Elige el cliente (si aplica) encima de la cuadrícula de productos, abre un producto, revisa los datos de la venta y confirma. Baja para registrar el cierre del día.","2. Elige el cliente (si aplica) en el selector encima de la cuadrícula de productos."])assert.ok(dict.includes(text),text);
 for(const text of ["Pick a customer (if any) above the product grid, open a product, review the sale details and confirm. Scroll down for the day's close.","2. Pick the customer (if any) in the selector above the product grid.","Elige el cliente (si aplica) encima de la cuadr\\xEDcula de productos, abre un producto, revisa los datos de la venta y confirma. Baja para registrar el cierre del d\\xEDa.","2. Elige el cliente (si aplica) en el selector encima de la cuadr\\xEDcula de productos."])assert.ok(min.includes(text),text);
 assert.match(html,/data-i18n="sold.step3"[^>]*>[^<]*5s/);
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX reduced motion terminates infinite animation only when requested '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const reducedMotion of ['reduce','no-preference']){
   const page=await browser.newPage({reducedMotion});
   try{
    await page.setContent('<html class="ui2"><style>@keyframes pulse{from{opacity:1}to{opacity:.5}}.probe{animation:pulse 2.2s infinite;transition:opacity 1s;scroll-behavior:smooth}</style><style>'+read('docs/ui2.css')+'</style><div class="probe">Status</div></html>');
    const m=await page.evaluate(()=>{const s=getComputedStyle(document.querySelector('.probe'));return {duration:parseFloat(s.animationDuration),count:s.animationIterationCount,scroll:s.scrollBehavior,transition:s.transitionDuration}});
    if(reducedMotion==='reduce'){assert.equal(m.count,'1');assert.ok(m.duration<=.001);assert.equal(m.scroll,'auto');assert.equal(m.transition,'0s')}
    else{assert.equal(m.count,'infinite');assert.equal(m.duration,2.2);assert.equal(m.scroll,'smooth')}
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
