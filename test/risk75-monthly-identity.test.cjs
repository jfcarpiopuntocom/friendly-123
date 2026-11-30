'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../docs/core/business-read-model.js');
const original=historic.load("docs/core/business-read-model.js");
const v={id:0,productoId:'p',fechaLocal:'2026-11-12',cantidad:1,precioUnit:10,costoUnit:2,noCommission:true};
const g={id:'e',fecha:'2026-11-12',monto:3};
const month='2026-11',zone='America/Guayaquil';
function check(r){
 assert.equal(r.rows.filter(x=>!x.returned).reduce((n,x)=>n+x.amountCents,0),r.salesCents);
 assert.equal(r.rows.reduce((n,x)=>n+x.amountCents,0),r.netCents);
 assert.equal(r.expenses.reduce((n,x)=>n+Math.round(x.monto*100),0),r.expensesCents);
}
test('F12/F26 monthly: numeric zero ID and repeated expense reconcile to totals',()=>{
 const prior=original.monthly([v,{...v}],[g,{...g}],month,zone);
 assert.equal(prior.rows.length,2);assert.equal(prior.expenses.length,2);
 const r=R.monthly([v,{...v}],[g,{...g}],month,zone);
 assert.equal(r.salesCents,1000);assert.equal(r.expensesCents,300);
 assert.equal(r.rows.length,1);assert.equal(r.expenses.length,1);check(r);
});
function rng(){let x=939;return n=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)%n}}
test('F12/F26 monthly: 2000 generated replay histories preserve rows and amounts',()=>{
 const rnd=rng();
 for(let i=0;i<2000;i++){
 const sales=Array.from({length:1+rnd(12)},(_,j)=>({...v,id:j===0?0:'s'+j,precioUnit:(1+rnd(10000))/100,cantidad:1+rnd(4),devuelta:rnd(3)===0,fechaDevolucion:'2026-11-13'}));
 const expenses=Array.from({length:rnd(9)},(_,j)=>({...g,id:j===0?0:'e'+j,monto:(1+rnd(10000))/100}));
 if(rnd(2)){sales.push({...v,id:null},{...v,id:''});expenses.push({...g,id:null},{...g,id:''});}
 const replay=a=>a.flatMap(x=>x.id==null||x.id===''?[x]:rnd(2)?[x,{...x}]:[x]);
 const baseline=R.monthly(sales,expenses,month,zone),result=R.monthly(replay(sales),replay(expenses),month,zone);
 assert.deepEqual(result,baseline,'seed '+i);check(result);
 }
});
test('F12/F26 monthly: contradictions remain unknown in both permutations',()=>{
 for(const sales of [[v,{...v,precioUnit:12}],[{...v,precioUnit:12},v]])for(const expenses of [[g,{...g,monto:9}],[{...g,monto:9},g]]){
 const r=R.monthly(sales,expenses,month,zone);
 assert.equal(r.salesCents,null);assert.equal(r.expensesCents,null);assert.equal(r.rows.length,0);assert.equal(r.expenses.length,0);
 }
});
test('F12/F26 monthly: no identity invented, dates corrected, returns retained',()=>{
 const r=R.monthly([{...v,id:null},{...v,id:''},{...v,id:null},{...v,id:''}],[{...g,id:null},{...g,id:''}],month,zone);
 assert.equal(r.rows.length,4);assert.equal(r.expenses.length,2);check(r);
 const dated={...v,fechaLocal:undefined,fecha:'2026-12-01T04:59:59.000Z',relojDesfaseMs:2000,devuelta:true,fechaDevolucion:'2027-01-01'};
 assert.equal(R.monthly([dated,dated],[],'2026-11',zone).rows.length,0);
 assert.equal(R.monthly([dated,dated],[],'2026-12',zone).netCents,1000);
 const returns=R.monthly([dated,dated],[],'2027-01',zone);
 assert.equal(returns.netCents,-1000);assert.equal(returns.rows.length,1);check(returns);
});
