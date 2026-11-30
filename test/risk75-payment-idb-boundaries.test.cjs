'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {chromium,webkit}=require('playwright');
const src=fs.readFileSync('src/pago-intento-idb.mjs','utf8'),served=fs.readFileSync('docs/pago-intento-idb.mjs','utf8');
const key={kind:'payment',clientId:'synthetic-client'},ns='a'.repeat(64);
function openProbe(code){
 let request={},fire,clears=0,closed=0,aborts=0;
 const ctx={TextEncoder,setTimeout:(f,ms)=>{assert.equal(ms,8000);fire=f;return 1;},clearTimeout:()=>clears++};
 const make=vm.runInNewContext(code.replace('export function','function')+';createPaymentIntentStore',ctx);
 const store=make({indexedDB:{open(){request={};return request}},namespace:ns});
 return {store,request:()=>request,timeout:()=>{assert.equal(typeof fire,'function','no bounded open watchdog');fire()},result:()=>({close(){closed++},objectStoreNames:{contains:()=>true}}),stats:()=>({closed,clears,aborts}),transaction:()=>({abort(){aborts++}})};
}
test('F03 payment intent open watchdog rejects without ACK and closes late success',async()=>{
 assert.equal(src,served);
 const h=openProbe(src),pending=h.store.get(key);const outcome=assert.rejects(pending,/open timeout/i);h.timeout();await outcome;
 h.request().result=h.result();h.request().onsuccess();
 assert.equal(h.stats().closed,1);
});
test('F06 payment blocked request rejects; late migration cannot write, late handle closes',async()=>{
 const h=openProbe(src),pending=h.store.get(key);const outcome=assert.rejects(pending,/blocked/i);h.request().onblocked();await outcome;
 h.request().transaction=h.transaction();h.request().onupgradeneeded();
 assert.equal(h.stats().aborts,1);
 h.request().result=h.result();h.request().onsuccess();
 assert.equal(h.stats().closed,1);
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test('F01 native payment intent: abort after successful add/put rolls back '+name,async()=>{
 const browser=await engine.launch();try{
 const context=await browser.newContext();await context.route('http://127.0.0.1:43180/**',r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));const page=await context.newPage();await page.goto('http://127.0.0.1:43180/');
 await page.addScriptTag({content:src.replace('export function createPaymentIntentStore','window.createPaymentIntentStore = function createPaymentIntentStore')});
 const evidence=await page.evaluate(async({key,ns})=>{
 const store=createPaymentIntentStore({indexedDB,namespace:ns}),value={opId:'synthetic-001',monto:35,abonoId:null};
 const abortAfterSuccess=async(method,work)=>{
 const original=IDBObjectStore.prototype[method];let successes=0,rejected=false;
 IDBObjectStore.prototype[method]=function(...args){const request=original.apply(this,args),tx=this.transaction;queueMicrotask(()=>request.addEventListener('success',()=>{successes++;tx.abort()},{once:true}));return request};
 try{await work()}catch(_){rejected=true}finally{IDBObjectStore.prototype[method]=original}
 return {successes,rejected};
 };
 const add=await abortAfterSuccess('add',()=>store.putIfAbsent({...key,value,expectedGeneration:0}));
 const afterAdd=await store.observe(key);const retry=await store.putIfAbsent({...key,value,expectedGeneration:0});
 const replace=await abortAfterSuccess('put',()=>store.replaceIfOp({...key,expectedOpId:value.opId,value:{...value,abonoId:'receipt'}}));
 const afterReplace=await store.observe(key);
 const remove=await abortAfterSuccess('put',()=>store.removeIfOp({...key,expectedOpId:value.opId}));
 const afterRemove=await store.observe(key);
 const finalRemove=await store.removeIfOp({...key,expectedOpId:value.opId});
 const final=await store.observe(key);
 return {add,afterAdd,retry,replace,afterReplace,remove,afterRemove,finalRemove,final,value};
 },{key,ns});
 for(const k of ['add','replace','remove'])assert.deepEqual(evidence[k],{successes:1,rejected:true});
 assert.deepEqual(evidence.afterAdd,{value:null,generation:0});
 assert.equal(evidence.retry.created,true);
 assert.deepEqual(evidence.afterReplace,{value:evidence.value,generation:0});
 assert.deepEqual(evidence.afterRemove,{value:evidence.value,generation:0});
 assert.equal(evidence.finalRemove,true);assert.deepEqual(evidence.final,{value:null,generation:1});
 }finally{await browser.close()}
 });
}
