'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const base=historic.source("docs/cartera.js"),candidate=fs.readFileSync('docs/cartera.js','utf8');
function make(code,facts){let n=0;const g={AMG:{Hechos:{todos:async()=>facts.slice()}},count(){n++}};const c=code.replace('function calcularSaldo(todos, clienteId, ventas) {','function calcularSaldo(todos, clienteId, ventas) {global.count();');new Function('window',c)(g);return {api:g.AMG.Cartera,calls:()=>n}}
test('H12 exact candidate previews remain equivalent; only selected is simulated',async()=>{
 const facts=[{id:'cargo',tipo:'cartera_cargo',ts:1,datos:{clienteId:'c',monto:10}},{id:'payment',tipo:'cartera_abono',ts:2,datos:{clienteId:'c',monto:4}},{id:'bound',tipo:'cartera_cargo',ts:3,datos:{clienteId:'c',monto:3,ventaId:'bound-sale'}}];
 const sales=Array.from({length:100},(_,i)=>({id:'v'+i,clienteId:'c',precioUnit:i+1,cantidad:1,info:{formaPago:'fiado'}}));
 sales.push({id:'bound-sale',clienteId:'c',precioUnit:3,cantidad:1,info:{formaPago:'fiado'}},{id:'other',clienteId:'z',precioUnit:100,cantidad:1,info:{formaPago:'fiado'}});
 const before=JSON.stringify([facts,sales]);const a=make(base,facts),b=make(candidate,facts);const full=await a.api.opcionesVinculo('c','cargo',sales);
 assert.equal(full.opciones.length,100);assert.equal(a.calls(),101);
 const first=await b.api.opcionesVinculo('c','cargo',sales,{previewId:''});assert.equal(b.calls(),2);
 assert.equal(first.opciones.filter(x=>Number.isFinite(x.saldoDespues)).length,1);assert.deepEqual(first.opciones[0],full.opciones[0]);
 for(const row of full.opciones){const previous=b.calls(),r=await b.api.opcionesVinculo('c','cargo',sales,{previewId:row.ventaId});assert.equal(b.calls()-previous,2);assert.deepEqual(r.opciones.find(o=>o.ventaId===row.ventaId),row);assert.equal(r.opciones.filter(o=>Number.isFinite(o.saldoDespues)).length,1);}
 assert.deepEqual(await b.api.opcionesVinculo('c','cargo',sales),full);assert.equal(JSON.stringify([facts,sales]),before);
 console.log('H12 101 → 2 calculations at initial open; all 100 previews exact');
});
const app=fs.readFileSync('src/app/app-inline-01.js','utf8');const i=app.indexOf('async function ocVincularCargo('),j=app.indexOf('async function ocDesvincularCargo(',i);
assert.ok(i>=0&&j>i);
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('H12 selected preview cannot be overwritten by stale request '+name,async()=>{
 const browser=await engine.launch();try{
 const page=await browser.newPage();await page.setContent('<div id="oc-modal-overlay"><div id="oc-modal-msg"></div><div id="oc-modal-botones"></div></div>');
 await page.addScriptTag({content:'const API="/api";let _ocModalResolve=null;window.t=x=>x;const escHtml=x=>String(x),fmtMoney=x=>String(x),_textoSaldoCartera=x=>String(x),ocAlert=async()=>{},_refrescarTrasVinculo=()=>{};window.OCAuth={rolActual:()=>"dueno"};window.OCTienda={cuadernoId:()=>"a"};window.pending=[];window.posts=0;const opts=[{ventaId:"1",valorActual:1,saldoAntes:-10,saldoDespues:-1},{ventaId:"2",valorActual:2,saldoAntes:-10},{ventaId:"3",valorActual:3,saldoAntes:-10}];window.fetch=async(url,init)=>{if(init){posts++;return {ok:true,json:async()=>({})}}if(url.endsWith("preview="))return {ok:true,json:async()=>({cargo:{monto:10},opciones:opts})};return new Promise(resolve=>pending.push({url,resolve}));};window.answer=(n,id,amount)=>pending[n].resolve({ok:true,json:async()=>({opciones:[{ventaId:id,saldoAntes:-10,saldoDespues:amount}]})});'+app.slice(i,j)});
 await page.evaluate(()=>{window.modal=ocVincularCargo("c","cargo")});
 const sel=page.locator('#oc-vinc-sel'),ok=page.locator('[data-ui="cartera.link-accept"]');await sel.waitFor();assert.equal(await page.locator('#oc-vinc-prev').textContent(),'cust.linkBefore: -10  →  cust.linkAfter: -1');
 await sel.selectOption('2');assert.equal(await ok.isDisabled(),true);await sel.selectOption('3');
 await page.evaluate(()=>answer(1,'3',-3));await page.waitForFunction(()=>!document.querySelector('[data-ui="cartera.link-accept"]').disabled);
 await page.evaluate(()=>answer(0,'2',-2));assert.equal(await page.locator('#oc-vinc-prev').textContent(),'cust.linkBefore: -10  →  cust.linkAfter: -3');
 await sel.selectOption('2');assert.equal(await ok.isDisabled(),true);
 await page.evaluate(()=>{window.OC_AUTH_SESSION_EPOCH=1;answer(2,'2',-2)});assert.equal(await ok.isDisabled(),true);assert.equal(await page.evaluate(()=>posts),0);
 }finally{await browser.close()}
});
