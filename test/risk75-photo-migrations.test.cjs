'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const src=fs.readFileSync('docs/idb-fotos.js','utf8');
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test('F06 photo IDB blocked upgrade preserves original and retries '+name,async()=>{
 const browser=await engine.launch();try{
 const context=await browser.newContext();await context.route('http://127.0.0.1:43179/**',r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));
 const old=await context.newPage(),fresh=await context.newPage();await old.goto('http://127.0.0.1:43179/');await fresh.goto('http://127.0.0.1:43179/');
 await old.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('f123_fotos',1);r.onupgradeneeded=()=>r.result.createObjectStore('perchas');r.onerror=()=>no(r.error);r.onsuccess=()=>{window.hold=r.result;const t=hold.transaction('perchas','readwrite');t.objectStore('perchas').put('legacy-bytes','old');t.oncomplete=ok;t.onabort=()=>no(t.error)}}));
 await fresh.addScriptTag({content:src});
 assert.equal(await fresh.evaluate(()=>OCFotos.guardarFoto('new','new-bytes')),false);
 await old.evaluate(()=>hold.close());
 await fresh.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('f123_fotos',2);r.onerror=()=>no(r.error);r.onsuccess=()=>{r.result.close();ok()}}));
 assert.equal(await fresh.evaluate(()=>OCFotos.guardarFoto('new','new-bytes')),true);
 assert.equal(await fresh.evaluate(()=>OCFotos.leerFoto('old')),'legacy-bytes');
 assert.equal(await fresh.evaluate(()=>OCFotos.leerFoto('new')),'new-bytes');
 }finally{await browser.close()}
 });
 test('F07 photo IDB aborted upgrade rolls back schema and retries '+name,async()=>{
 const browser=await engine.launch();try{
 const context=await browser.newContext();await context.route('http://127.0.0.1:43179/**',r=>r.fulfill({contentType:'text/html',body:'<html></html>'}));const page=await context.newPage(),diagnostics=[];page.on('console',msg=>{if(msg.type()==='error')diagnostics.push(msg.text())});await page.goto('http://127.0.0.1:43179/');
 await page.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('f123_fotos',1);r.onupgradeneeded=()=>r.result.createObjectStore('perchas');r.onerror=()=>no(r.error);r.onsuccess=()=>{const db=r.result,t=db.transaction('perchas','readwrite');t.objectStore('perchas').put('legacy-bytes','old');t.oncomplete=()=>{db.close();ok()};t.onabort=()=>no(t.error)}}));
 await page.evaluate(()=>{const open=IDBFactory.prototype.open,create=IDBDatabase.prototype.createObjectStore;let request;window.injected=0;IDBFactory.prototype.open=function(...args){request=open.apply(this,args);return request};IDBDatabase.prototype.createObjectStore=function(...args){const result=create.apply(this,args);if(args[0]==='blobs'){injected++;request.transaction.abort()}return result};window.restore=()=>{IDBFactory.prototype.open=open;IDBDatabase.prototype.createObjectStore=create}});
 await page.addScriptTag({content:src});
 assert.equal(await page.evaluate(()=>OCFotos.guardarFoto('new','new-bytes')),false);
 assert.equal(await page.evaluate(()=>injected),1);
 await page.evaluate(()=>restore());
 const prior=await page.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('f123_fotos',1);r.onerror=()=>no(r.error);r.onsuccess=()=>{const db=r.result,t=db.transaction('perchas'),g=t.objectStore('perchas').get('old');let v;g.onsuccess=()=>{v={version:db.version,stores:Array.from(db.objectStoreNames),old:g.result}};g.onerror=()=>no(g.error);t.oncomplete=()=>{db.close();ok(v)};t.onabort=()=>{db.close();no(t.error)}}}));
 assert.deepEqual(prior,{version:1,stores:['perchas'],old:'legacy-bytes'});
 assert.equal(await page.evaluate(()=>OCFotos.guardarFoto('new','new-bytes')),true,JSON.stringify(diagnostics));
 assert.equal(await page.evaluate(()=>OCFotos.leerFoto('old')),'legacy-bytes');
 assert.equal(await page.evaluate(()=>OCFotos.leerFoto('new')),'new-bytes');
 }finally{await browser.close()}
 });
}
