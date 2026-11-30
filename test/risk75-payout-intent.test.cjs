'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const original=historic.load("docs/core/payout-ledger.js"),candidate=require('../docs/core/payout-ledger.js');
const prior={id:'p',opId:'x',payeeId:'artist',locationId:'rack',period:'2026-11',amountCents:100,method:'efectivo'};
const input={payouts:[prior],opId:'x',payeeId:'artist',locationId:'rack',period:'2026-11',amountCents:100,method:'efectivo'};
test('F12 core refuses changed explicit payment intent, keeps legacy omitted fields',()=>{
 for(const [k,v] of [['method','transferencia'],['locationId','other'],['period','2026-10']]){
  assert.equal(original.planPayout({...input,[k]:v}).existing,true);
  assert.equal(candidate.planPayout({...input,[k]:v}).status,409);
 }
 for(const k of ['method','locationId','period','amountCents'])assert.equal(candidate.planPayout({...input,[k]:undefined}).existing,true);
 assert.equal(candidate.planPayout(input).payout,prior);
 assert.equal(candidate.planPayout({...input,amountCents:200}).status,409);
});
function predicate(path){const s=path===null?historic.source('docs/mock-backend.js'):fs.readFileSync(path,'utf8'),a=s.indexOf('  function _payoutMismaPeticion('),b=s.indexOf('  /* opts.dryRun',a);assert.ok(a>=0&&b>a);return new Function(s.slice(a,b)+';return _payoutMismaPeticion')();}
test('F12 backend retry predicate checks explicit payment method, preserves omitted legacy',()=>{
 const old=predicate(null),now=predicate('docs/mock-backend.js');
 assert.equal(old(prior,'rack','2026-11',{medioPago:'transferencia'}),true);
 assert.equal(now(prior,'rack','2026-11',{medioPago:'transferencia'}),false);
 for(const body of [{},{medioPago:null},{medioPago:''},{medioPago:'efectivo'}])assert.equal(now(prior,'rack','2026-11',body),true);
 assert.equal(now(prior,'other','2026-11',{}),false);
 assert.equal(now(prior,'rack','2026-10',{}),false);
 assert.equal(now(prior,'rack','2026-11',{amountCents:200}),false);
});
