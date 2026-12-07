'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const model=require('../docs/core/business-read-model.js');
const original=historic.load("docs/core/business-read-model.js");
require('../docs/core/sales-audit.js');
const audit=globalThis.OCSalesAudit,zone='America/Guayaquil';
const sale={id:'synthetic',fecha:'2026-11-30T04:59:59.000Z',relojDesfaseMs:2000,cantidad:1,precioUnit:20,costoUnit:5,noCommission:true,info:{formaPago:'efectivo'}};
test('F28 RED legacy clock correction crosses Ecuador midnight; GREEN daily money and count agree with Sold',()=>{
 assert.equal(audit.dayOf(sale,zone),'2026-11-30');
 assert.equal(original.daily([sale],'2026-11-29',zone).entra,20);
 assert.equal(original.daily([sale],'2026-11-30',zone).entra,0);
 assert.deepEqual(model.daily([sale],'2026-11-29',zone),{entra:0,sale:0,gananciaHoy:0,ventasCount:0});
 assert.deepEqual(model.daily([sale],'2026-11-30',zone),{entra:20,sale:5,gananciaHoy:15,ventasCount:1});
});
test('F28 600 boundary cases against independent fixed-offset oracle',()=>{
 let cases=0;
 for(const [tz,hours] of [['America/Guayaquil',-5],['UTC',0],['Asia/Tokyo',9]])for(let i=-100;i<100;i++){
  const ms=Date.UTC(2026,10,30,-hours)+i*1000;
  const v={...sale,fecha:new Date(ms).toISOString(),relojDesfaseMs:-2*i*1000};
  const expected=new Date(ms+v.relojDesfaseMs+hours*3600000).toISOString().slice(0,10);
  const other=new Date(Date.parse(expected)+(i>0?1:-1)*86400000).toISOString().slice(0,10);
  assert.equal(audit.dayOf(v,tz),expected);
  assert.equal(model.daily([v],expected,tz).entra,20);
  assert.equal(model.daily([v],expected,tz).ventasCount,1);
  assert.equal(model.daily([v],other,tz).entra,0);
  assert.equal(model.monthly([v],[],expected.slice(0,7),tz).netCents,2000);
  cases++;
 }
 assert.equal(cases,600);
});
test('F28 month boundary, frozen civil date, legacy date-only and return date',()=>{
 const cross={...sale,fecha:'2026-12-01T04:59:59.000Z'};
 assert.equal(model.monthly([cross],[],'2026-11',zone).netCents,0);
 assert.equal(model.monthly([cross],[],'2026-12',zone).netCents,2000);
 const backwards={...cross,fecha:'2026-12-01T05:00:01.000Z',relojDesfaseMs:-2000};
 assert.equal(model.monthly([backwards],[],'2026-11',zone).netCents,2000);
 assert.equal(model.monthly([backwards],[],'2026-12',zone).netCents,0);
 assert.equal(model.daily([{...sale,fechaLocal:'2026-11-29'}],'2026-11-29',zone).entra,20);
 assert.equal(model.daily([{...sale,fecha:'2026-11-29'}],'2026-11-29',zone).entra,20);
 const returned={...cross,devuelta:true,fechaDevolucion:'2027-01-01'};
 assert.equal(model.monthly([returned],[],'2026-12',zone).netCents,2000);
 assert.equal(model.monthly([returned],[],'2027-01',zone).netCents,-2000);
});
