'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const model=require('../docs/core/business-read-model.js'),baseline=historic.load("docs/core/business-read-model.js");
const date='2026-11-30',zone='America/Guayaquil';
const sale={id:'same',fechaLocal:date,cantidad:1,precioUnit:20,costoUnit:5,noCommission:true};
test('F17/H22 original counter depends on arrival order; candidate reports unknown in both',()=>{
 const other={...sale,fechaLocal:'2026-11-29'};
 assert.equal(baseline.daily([sale,other],date,zone).ventasCount,1);
 assert.equal(baseline.daily([other,sale],date,zone).ventasCount,0);
 for(const rows of [[sale,other],[other,sale],[sale,other,sale]])assert.deepEqual(model.daily(rows,date,zone),{entra:null,sale:null,gananciaHoy:null,ventasCount:null});
});
test('F17 1000 deterministic replay and permutation histories preserve count and money',()=>{
 let seed=1477;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n};
 for(let i=0;i<1000;i++){
  const rows=Array.from({length:1+rand(10)},(_,j)=>({...sale,id:'s'+j,fechaLocal:rand(2)?date:'2026-11-29'}));
  const expected=rows.filter(x=>x.fechaLocal===date).length;
  const replay=rows.flatMap(x=>Array.from({length:1+rand(4)},()=>({...x})));
  for(let j=replay.length-1;j>0;j--){const k=rand(j+1);[replay[j],replay[k]]=[replay[k],replay[j]]}
  const result=model.daily(replay,date,zone);
  assert.equal(result.ventasCount,expected);assert.equal(result.entra,expected*20);
  const conflict=[...replay,{...rows[0],fechaLocal:rows[0].fechaLocal===date?'2026-11-29':date}];
  assert.equal(model.daily(conflict,date,zone).ventasCount,null);
  assert.equal(model.daily(conflict.reverse(),date,zone).ventasCount,null);
 }
});
test('F17/F28 corrected time, returns, absent evidence and scope',()=>{
 const legacy={...sale,fechaLocal:undefined,fecha:'2026-11-30T04:59:59.000Z',relojDesfaseMs:2000};
 assert.equal(model.daily([legacy],date,zone).ventasCount,1);
 assert.equal(model.daily([{...sale,anulada:true}],date,zone).ventasCount,0);
 assert.equal(model.daily([{...sale,devuelta:true,fechaDevolucion:date}],date,zone).ventasCount,1);
 assert.equal(model.daily([{...sale,fechaLocal:'2026-11-31'}],date,zone).ventasCount,null);
 assert.equal(model.daily([],date,zone).ventasCount,0);
 assert.equal(model.daily([],'',zone).ventasCount,null);
 assert.equal(model.businessResult({sales:[sale],coverage:{sales:false}}).salesCount,null);
 assert.equal(model.businessResult({sales:[sale],coverage:{coherent:false}}).salesCount,null);
});
test('F17 null count propagated to actual source consumers',()=>{
 const b=fs.readFileSync('docs/mock-backend.js','utf8'),a=fs.readFileSync('src/app/app-inline-01.js','utf8'),d=fs.readFileSync('src/dashboard/dashboard-main.js','utf8');
 assert.ok(b.includes('ventasCount: dailyProjection ? dailyProjection.ventasCount : vh.length'));
 assert.ok(a.includes('textContent = data.resumenDia.ventasCount ?? "—"'));
 assert.ok(a.includes('data.resumenDia.ventasCount == null ? null'));
 assert.ok(a.includes('rd.ventasCount ?? "—"'));
 assert.ok(d.includes('nVentas: sinVentas || d.ventasCount == null ? null'));
});
