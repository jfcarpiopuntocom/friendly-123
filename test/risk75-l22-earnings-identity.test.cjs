'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const RM=require('../docs/core/business-read-model.js'),F=require('../docs/core/finance-report.js');
const period={from:'2026-11-01',to:'2026-11-30'},zone='America/Guayaquil';
const sale=(extra={})=>({id:'s1',fecha:'2026-11-01',cantidad:1,precioUnit:35,costoUnit:10,productoId:'p',productoNombre:'P',split:{montoBruto:35,montoComisionSocio:0,montoNetoDueno:35},...extra});
const rows=sales=>F.earnings({sales,period,zone},'product');
test('L22 control: unique sale and exact replay preserve profit',()=>{
 const a=sale();assert.equal(rows([a])[0].profitCents,2500);assert.deepEqual(rows([a,a]),rows([a]));
});
test('L22: object key permutation is not an economic conflict',()=>{
 const a=sale(),b=Object.fromEntries(Object.entries(a).reverse());
 assert.equal(RM.businessResult({sales:[a,b],period,zone}).netCents,3500);
 assert.deepEqual(rows([a,b]),rows([a]),'reordered JSON keys cannot erase known profit');
});
test('L22: conflicting same-ID sale cannot choose net by arrival order',()=>{
 const a=sale(),b=sale({precioUnit:10,split:{montoBruto:10,montoComisionSocio:0,montoNetoDueno:10}});
 for(const sales of [[a,b],[b,a]]){
 assert.equal(RM.businessResult({sales,period,zone}).netCents,null);
 assert.equal(rows(sales)[0].netCents,null,'conflicting net must be unknown, not first arrival');
 }
});
test('L22: conflicting product group cannot retain a verified arbitrary sale',()=>{
 const a=sale(),b=sale({precioUnit:10,split:{montoBruto:10,montoComisionSocio:0,montoNetoDueno:10}});
 for(const sales of [[a,b],[b,a]])assert.equal(rows(sales).find(x=>x.key==='p').profitCents,null,'affected product must not certify profit');
});
