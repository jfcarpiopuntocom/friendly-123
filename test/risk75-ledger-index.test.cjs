'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const PL=require('../docs/core/payout-ledger.js'),R=require('../docs/core/ledger.js');
const O=new Function('module','globalThis','require',historic.source("docs/core/ledger.js")+';return module.exports;')({exports:{}},{},()=>PL);
function rng(){let x=939;return n=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)%n}}
test('2000 historical sales and adjustment histories preserve every ledger entry, balance and diagnostic',()=>{
 const r=rng();
 for(let i=0;i<2000;i++){
 const ventas=Array.from({length:r(25)},(_,j)=>({id:'s'+j,ubicacionId:'r',promotoraId:'p'+r(4),fecha:'2026-11-01',precioUnit:30,cantidad:1,split:{montoBruto:30,montoComisionSocio:10,montoNetoDueno:20},anulada:r(8)===0,devuelta:r(8)===0,devolucionId:'a'+j}));
 const ajustes=Array.from({length:r(30)},(_,j)=>({id:r(8)?'a'+j:'a0',ubicacionId:'r',ventaId:'s'+r(25),fecha:'2026-11-02',tipo:r(2)?'devolucion':'ajuste',montoComisionSocio:(r(2000)-1000)/100}));
 const f={ventas,ajustes,ubicaciones:[{id:'r',promotoraId:'p'}]};const before=JSON.stringify(f);
 assert.deepEqual(R.buildLedger(f),O.buildLedger(f),'seed '+i);assert.equal(JSON.stringify(f),before);
 }
});
test('large adjustment ledger is equivalent and every entry balances',()=>{
 const f={ajustes:Array.from({length:4000},(_,j)=>({id:'a'+j,ubicacionId:'r',fecha:'2026-11-02',montoComisionSocio:j%2?-10:10})),ubicaciones:[{id:'r',promotoraId:'p'}]};
 const now=R.buildLedger(f);assert.deepEqual(now,O.buildLedger(f));assert.equal(now.entries.length,4000);
 for(const e of now.entries)assert.equal(e.lines.reduce((n,l)=>n+l.debitCents-l.creditCents,0),0);
});
