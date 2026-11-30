'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../docs/core/payout-ledger.js');
const old=historic.load("docs/core/payout-ledger.js");
function fixture(a,b,c,d){return {sales:[{id:a,ubicacionId:'r',promotoraId:b,fecha:'2026-11-01',split:{montoComisionSocio:10}},{id:c,ubicacionId:'r',promotoraId:d,fecha:'2026-11-01',split:{montoComisionSocio:10}}],locations:[{id:'r'}],payouts:[{id:'p',opId:'o',status:'paid',locationId:'r',payeeId:b,amountCents:1000,items:[{kind:'sale',sourceId:a,payeeId:b,amountCents:1000}]}],month:'2026-11'}}
const sum=(a,k)=>a.reduce((s,o)=>s+o[k],0);
test('F12: RED one payout falsely settles two obligations; GREEN preserves independent tuples',()=>{
 const f=fixture('a|b','c','a','b|c');
 assert.equal(sum(old.buildObligations(f),'paidCents'),2000);
 const x=R.buildObligations(f);
 assert.equal(sum(x,'paidCents'),1000);assert.equal(sum(x,'dueCents'),1000);
 assert.equal(x.find(o=>o.sourceId==='a').dueCents,1000);
});
test('F12: unassigned payee is distinct from literal sentinel ID',()=>{
 assert.equal(old.key('sale','s',null),old.key('sale','s','__unassigned__'));
 assert.notEqual(R.key('sale','s',null),R.key('sale','s','__unassigned__'));
});
test('F12: 2000 delimiter collisions preserve independent obligations',()=>{
 for(let i=0;i<2000;i++){const a='a'+i,b='b'+i,c='c'+i;const x=R.buildObligations(fixture(a+'|'+b,c,a,b+'|'+c));assert.equal(sum(x,'paidCents'),1000);assert.equal(sum(x,'dueCents'),1000)}
});
test('F12: 2000 ordinary obligation histories preserve full projections',()=>{
 for(let i=0;i<2000;i++){const f=fixture('a'+i,'p'+i,'b'+i,'q'+i);f.payouts[0].amountCents=f.payouts[0].items[0].amountCents=i%1001;if(!f.payouts[0].amountCents)f.payouts=[];assert.deepEqual(R.buildObligations(f),old.buildObligations(f));assert.deepEqual(R.balancesByPayee(f),old.balancesByPayee(f))}
});
