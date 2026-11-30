'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../docs/core/payout-ledger.js');
const M=Number.MAX_SAFE_INTEGER;
const item=(n,i,offset=false)=>({kind:'sale',sourceId:'s'+i,payeeId:'p',amountCents:n,offset});
const receipt=(items,n)=>({id:'r',opId:'o',status:'paid',locationId:'r',payeeId:'p',amountCents:n,items});
function rng(){let x=939;return n=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)%n}}
test('F27: unsafe intermediate sum cannot authorize one cent in place of two',()=>{
 const items=[item(M,0),item(2,1),item(M,2,true)];
 assert.notEqual(R.validatePayoutRecord(receipt(items,1)),null);
 assert.equal(R.validatePayoutRecord(receipt(items,2)),null);
 assert.equal(R.validatePayoutRecord(receipt([items[2],items[0],items[1]],2)),null);
});
test('F27: 1500 exact boundary histories and permutations agree with integer oracle',()=>{
 const r=rng();
 for(let i=0;i<1500;i++){
  const n=1+r(10000),a=M-r(50),b=M-r(50);
  const items=[item(a,0),item(b,1),item(n,2),item(a,3,true),item(b,4,true)];
  for(let j=items.length-1;j>0;j--){const k=r(j+1);[items[j],items[k]]=[items[k],items[j]]}
  const exact=items.reduce((sum,it)=>sum+(it.offset?-1n:1n)*BigInt(it.amountCents),0n);
  assert.equal(exact,BigInt(n));
  assert.equal(R.validatePayoutRecord(receipt(items,n)),null,'seed '+i);
  assert.notEqual(R.validatePayoutRecord(receipt(items,n+1)),null,'wrong amount '+i);
 }
});
test('F27: individual invalid amounts and unsafe total stay rejected',()=>{
 for(const n of [NaN,Infinity,-1,0,1.5,M+1])assert.notEqual(R.validatePayoutRecord(receipt([item(n,0)],1)),null);
 assert.notEqual(R.validatePayoutRecord(receipt([item(M,0),item(2,1)],M)),null);
});

test('F27 baseline witness accepts wrong total and rejects correct one',()=>{const B=historic.load("docs/core/payout-ledger.js");const items=[item(M,0),item(2,1),item(M,2,true)];assert.equal(B.validatePayoutRecord(receipt(items,1)),null);assert.notEqual(B.validatePayoutRecord(receipt(items,2)),null);});
