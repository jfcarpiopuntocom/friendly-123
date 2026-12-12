'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {IDBFactory,IDBObjectStore}=require('fake-indexeddb');
const url=pathToFileURL(path.join(__dirname,'../src/pago-intento-idb.mjs')).href;
const NS_A='a'.repeat(64),NS_B='b'.repeat(64);
async function setup(indexedDB=new IDBFactory(),namespace=NS_A){
  const {createPaymentIntentStore}=await import(url);
  return createPaymentIntentStore({indexedDB,namespace});
}
const info=(id,amount=5)=>({opId:'customer-payment:'+id,monto:amount,motivo:'Fixture'});
test('aborting the credit write also rolls back the plan shadow',async()=>{
 const s=await setup(),original=IDBObjectStore.prototype.add;
 IDBObjectStore.prototype.add=function(row,...rest){const req=original.call(this,row,...rest);if(row.key?.endsWith(',"credit"]'))this.transaction.abort();return req;};
 try {await assert.rejects(s.putIfAbsent({kind:'credit',clientId:'synthetic',value:{opId:'synthetic',monto:5,planAcordado:{numCuotas:2}}}));}
 finally {IDBObjectStore.prototype.add=original;}
 assert.equal(await s.get({kind:'credit',clientId:'synthetic'}),null);
 assert.equal(await s.get({kind:'credit-plan',clientId:'synthetic'}),null);
});
test('credit plan shadow survives legacy retirement and blocks a new credit',async()=>{
  const db=new IDBFactory(),a=await setup(db),b=await setup(db);
  const pending={opId:'customer-credit:synthetic',monto:100,motivo:'Fixture',planAcordado:{numCuotas:4,frecuencia:'semanal',primerVencimiento:'2026-12-20',avisarDesdeDias:0}};
  await a.putIfAbsent({kind:'credit',clientId:'synthetic',value:pending});
  assert.deepEqual(await b.get({kind:'credit-plan',clientId:'synthetic'}),pending);
  await b.removeIfOp({kind:'credit',clientId:'synthetic',expectedOpId:pending.opId});
  assert.deepEqual(await a.get({kind:'credit-plan',clientId:'synthetic'}),pending);
  await assert.rejects(a.putIfAbsent({kind:'credit',clientId:'synthetic',value:{opId:'new-credit',monto:1}}),/reconciliation/i);
  assert.equal(await a.get({kind:'credit',clientId:'synthetic'}),null);
  await a.removeIfOp({kind:'credit-plan',clientId:'synthetic',expectedOpId:pending.opId});
  assert.equal((await b.putIfAbsent({kind:'credit',clientId:'synthetic',value:{opId:'new-credit',monto:1}})).created,true);
});
test('racing credits retain the same winner in credit and plan shadow',async()=>{
 const db=new IDBFactory(),a=await setup(db),b=await setup(db);
 const make=id=>({opId:'customer-credit:'+id,monto:10,planAcordado:{numCuotas:3}});
 const results=await Promise.allSettled([a.putIfAbsent({kind:'credit',clientId:'synthetic',value:make('a')}),b.putIfAbsent({kind:'credit',clientId:'synthetic',value:make('b')})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
 assert.deepEqual(await a.get({kind:'credit',clientId:'synthetic'}),await a.get({kind:'credit-plan',clientId:'synthetic'}));
});
test('RED Belén: browser storage-full does not prevent IDB durable pending payment readback after reopen',async()=>{
  const indexedDB=new IDBFactory();
  const store=await setup(indexedDB);
  const pending=info('cold-restart');
  assert.deepEqual(await store.get({kind:'payment',clientId:'synthetic-client'}),null);
  assert.equal((await store.putIfAbsent({kind:'payment',clientId:'synthetic-client',value:pending})).created,true);
  const reopened=await setup(indexedDB);
  assert.deepEqual(await reopened.get({kind:'payment',clientId:'synthetic-client'}),pending);
});
test('two tabs racing separate opIds cannot replace the pending receipt or double-charge',async()=>{
  const indexedDB=new IDBFactory();
  const a=await setup(indexedDB),b=await setup(indexedDB);
  const res=await Promise.allSettled([
    a.putIfAbsent({kind:'payment',clientId:'same-client',value:info('tab-A')}),
    b.putIfAbsent({kind:'payment',clientId:'same-client',value:info('tab-B')})
  ]);
  assert.equal(res.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(res.filter(x=>x.status==='rejected').length,1);
  const saved=await a.get({kind:'payment',clientId:'same-client'});
  assert.ok(['customer-payment:tab-A','customer-payment:tab-B'].includes(saved.opId));
  assert.equal((await b.putIfAbsent({kind:'payment',clientId:'same-client',value:saved})).created,false,
    'same opId may be retried; it is not a new debit');
});
test("one customer's unpaid reference cannot leak into another client or license",async()=>{
  const indexedDB=new IDBFactory();
  const a=await setup(indexedDB,NS_A),b=await setup(indexedDB,NS_B);
  await a.putIfAbsent({kind:'payment',clientId:'cli-A',value:info('A')});
  assert.equal(await a.get({kind:'payment',clientId:'cli-B'}),null);
  assert.equal(await b.get({kind:'payment',clientId:'cli-A'}),null);
  assert.equal(await a.get({kind:'allocation',clientId:'cli-A'}),null);
});
test('receipt/allocation must preserve original opId; stale tab cannot overwrite or delete',async()=>{
  const s=await setup();
  await s.putIfAbsent({kind:'allocation',clientId:'cli-A',value:{opId:'customer-allocation:first',abonoId:null,partes:[{cargoKey:'sale:a',monto:5}]}});
  await assert.rejects(s.replaceIfOp({kind:'allocation',clientId:'cli-A',expectedOpId:'customer-allocation:stale',value:{opId:'customer-allocation:stale',abonoId:'old'}}),/conflict/i);
  await assert.rejects(s.removeIfOp({kind:'allocation',clientId:'cli-A',expectedOpId:'customer-allocation:stale'}),/conflict/i);
  assert.equal((await s.get({kind:'allocation',clientId:'cli-A'})).abonoId,null);
  const updated={opId:'customer-allocation:first',abonoId:'receipt-123',partes:[{cargoKey:'sale:a',monto:5}]};
  assert.equal((await s.replaceIfOp({kind:'allocation',clientId:'cli-A',expectedOpId:'customer-allocation:first',value:updated})).updated,true);
  assert.deepEqual(await s.get({kind:'allocation',clientId:'cli-A'}),updated);
  assert.equal(await s.removeIfOp({kind:'allocation',clientId:'cli-A',expectedOpId:'customer-allocation:first'}),true);
  assert.equal(await s.get({kind:'allocation',clientId:'cli-A'}),null);
});
test('IDB unavailable/quota/invalid data fails closed before any business request',async()=>{
  const {createPaymentIntentStore}=await import(url);
  assert.throws(()=>createPaymentIntentStore({indexedDB:new IDBFactory(),namespace:'unsafe-plaintext-license'}),/namespace/i);
  const s=await setup({open(){throw new Error('QuotaExceededError')}});
  await assert.rejects(s.putIfAbsent({kind:'payment',clientId:'cli-A',value:info('new')}),/QuotaExceeded|persistence/i);
  const sane=await setup();
  await assert.rejects(sane.putIfAbsent({kind:'payment',clientId:'cli-A',value:{opId:'',monto:5}}),/opId/i);
});

test('published offline IDB ESM is the reviewed source and matches the versioned SHA-256 shell manifest',()=>{
  const fs=require('node:fs'),crypto=require('node:crypto');
  const src=fs.readFileSync(path.join(__dirname,'../src/pago-intento-idb.mjs'));
  const shipped=fs.readFileSync(path.join(__dirname,'../docs/pago-intento-idb.mjs'));
  assert.ok(src.equals(shipped),'shipped business-money logic must be exactly the independently tested source');
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/version-manifest.json'),'utf8'));
  const ver=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/version.json'),'utf8'));
  const sw=fs.readFileSync(path.join(__dirname,'../docs/sw.js'),'utf8');
  assert.equal(manifest.version,ver.version);
  assert.equal(manifest.shell,ver.shell);
  assert.equal(manifest.files['./pago-intento-idb.mjs'],'sha256-'+crypto.createHash('sha256').update(shipped).digest('hex'));
  assert.match(sw,/"\.\/pago-intento-idb\.mjs"/,'new module must be in the offline PWA precache list');
});

test('stale empty observation after ACK is not a fresh payment generation',async()=>{
 const db=new IDBFactory(),a=await setup(db),b=await setup(db),key={kind:'payment',clientId:'generation-client'};
 const stale=await b.observe(key);
 assert.equal(stale.value,null);
 await a.putIfAbsent({...key,value:info('first'),expectedGeneration:stale.generation});
 await a.removeIfOp({...key,expectedOpId:'customer-payment:first'});
 await assert.rejects(b.putIfAbsent({...key,value:info('stale'),expectedGeneration:stale.generation}),/conflict/i);
 const fresh=await b.observe(key);
 assert.equal(fresh.value,null);assert.notEqual(fresh.generation,stale.generation);
 assert.equal((await b.putIfAbsent({...key,value:info('second'),expectedGeneration:fresh.generation})).created,true);
});

// Permanent cross-kind contract: compare payment generation in the same IDB
// transaction that creates a new allocation. This tests source, not a UI mock.
test('review2 allocation rejects stale payment generation without persisting anything',async()=>{
 const db=new IDBFactory(),a=await setup(db),b=await setup(db);
 const payment={kind:'payment',clientId:'cross-kind'},allocation={kind:'allocation',clientId:'cross-kind'};
 const observed=await b.observe(payment),initialAllocation=await b.observe(allocation);
 await a.putIfAbsent({...payment,value:info('confirmed'),expectedGeneration:observed.generation});
 await a.removeIfOp({...payment,expectedOpId:'customer-payment:confirmed'});
 const candidate={opId:'customer-allocation:stale',paymentOpId:'customer-payment:stale',monto:5,abonoId:null,paymentGeneration:observed.generation};
 await assert.rejects(b.putIfAbsent({...allocation,value:candidate,expectedGeneration:initialAllocation.generation}),/stale payment observation/);
 assert.deepEqual(await b.observe(allocation),initialAllocation,'stale write leaves both value and allocation generation unchanged');
 const fresh=await b.observe(payment);
 const next={...candidate,opId:'customer-allocation:fresh',paymentOpId:'customer-payment:fresh',paymentGeneration:fresh.generation};
 for(const generation of [-1,1.5,'1',null]){
  await assert.rejects(b.putIfAbsent({...allocation,value:{...next,paymentGeneration:generation},expectedGeneration:initialAllocation.generation}),/stale payment observation/);
  assert.deepEqual(await b.observe(allocation),initialAllocation);
 }
 assert.equal((await b.putIfAbsent({...allocation,value:next,expectedGeneration:initialAllocation.generation})).created,true);
 assert.deepEqual(await b.get(allocation),next);
});

test('review3 receipt handoff is atomic, exact and generation advancing',async()=>{
 const db=new IDBFactory(),a=await setup(db),b=await setup(db),pk={kind:'payment',clientId:'adopt'},ak={kind:'allocation',clientId:'adopt'};
 const p=info('adopt'),v={opId:'customer-allocation:adopt',paymentOpId:p.opId,abonoId:null,monto:p.monto,motivo:p.motivo,paymentGeneration:0,partes:[{cargoKey:'sale:a',monto:5}]};
 await a.putIfAbsent({...pk,value:p,expectedGeneration:0});await b.putIfAbsent({...ak,value:v,expectedGeneration:0});
 await a.removeIfOp({...pk,expectedOpId:p.opId,confirmedReceipt:'receipt-1'});
 assert.deepEqual(await b.observe(pk),{value:null,generation:1});
 assert.deepEqual(await b.observe(ak),{value:{...v,abonoId:'receipt-1'},generation:0});
 await assert.rejects(b.removeIfOp({...ak,expectedOpId:v.opId,onlyUnsent:true}),/may have been paid/);
 assert.deepEqual(await b.get(ak),{...v,abonoId:'receipt-1'});
 await b.removeIfOp({...ak,expectedOpId:v.opId});assert.equal(await b.get(ak),null);
 await assert.rejects(b.putIfAbsent({...pk,value:info('stale'),expectedGeneration:0}),/conflict/i);
 await b.putIfAbsent({...pk,value:info('fresh'),expectedGeneration:1});
});
test('review3 mismatched adoption cannot retire original or overwrite receipt; independent allocation unaffected',async()=>{
 for(const mode of ['amount','reason','receipt','independent']){
  const s=await setup(),pk={kind:'payment',clientId:'conflict'},ak={kind:'allocation',clientId:'conflict'},p=info('first');
  const a={opId:'customer-allocation:other',paymentOpId:mode==='independent'?'customer-payment:other':p.opId,monto:mode==='amount'?10:5,motivo:mode==='reason'?'different':p.motivo,abonoId:mode==='receipt'?'wrong':null,paymentGeneration:0,partes:[{cargoKey:'sale:a',monto:5}]};
  await s.putIfAbsent({...pk,value:p});await s.putIfAbsent({...ak,value:a});
  await assert.rejects(s.removeIfOp({...ak,expectedOpId:a.opId,onlyUnsent:true}),/may have been paid/);
  if(mode==='independent'){
   await s.removeIfOp({...pk,expectedOpId:p.opId,confirmedReceipt:'receipt-1'});
   assert.deepEqual(await s.observe(pk),{value:null,generation:1});
  }else{
   await assert.rejects(s.removeIfOp({...pk,expectedOpId:p.opId,confirmedReceipt:'receipt-1'}),/adopted receipt does not match/);
   assert.deepEqual(await s.observe(pk),{value:p,generation:0});
  }
  assert.deepEqual(await s.observe(ak),{value:a,generation:0});
 }
});
