'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
function cut(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j);}
function read(name){return fs.readFileSync(path.join(root,name),'utf8');}
function fixture(source,hasIndex=true,fail=false){
 const rows=Array.from({length:20000},(_,i)=>({id:'sale-'+i,tipo:'venta',ts:i}));
 rows.push({id:'b',tipo:'cartera_abono',ts:3},{id:'a',tipo:'cartera_abono',ts:3},{id:'c',tipo:'cartera_abono',ts:2});
 let full=0,index=0,request,tx;
 const req=items=>{request={result:items};const current=tx;queueMicrotask(()=>{if(fail){request.error=Error('read failed');request.onerror();current.error=request.error;current.onabort?.();}else{request.onsuccess();queueMicrotask(()=>current.oncomplete?.());}});return request;};
 const st={indexNames:{contains:k=>hasIndex&&k==='tipo'},getAll:()=>{full++;return req(rows)},index:k=>{assert.equal(k,'tipo');return {getAll:t=>{index++;return req(rows.filter(h=>h.tipo===t));}};}};
 const db={transaction:(name,mode)=>{assert.equal(mode,'readonly');tx={objectStore:()=>st};return tx;}};
 const todos=new Function('abrirDB','STORE',cut(source,'function todos(','function contar(')+';return todos;')(()=>Promise.resolve(db),'hechos');
 return {todos,stats:()=>({full,index})};
}
for(const file of ['docs/hechos.js','docs/hechos.min.js']){
 test(file+' uses existing tipo index and preserves stable order',async()=>{const f=fixture(read(file));const r=await f.todos('cartera_abono');assert.deepEqual(r.map(x=>x.id),['c','a','b']);assert.deepEqual(f.stats(),{full:0,index:1});});
 test(file+' retains full read API and legacy fallback',async()=>{const f=fixture(read(file),false);assert.equal((await f.todos()).length,20003);assert.deepEqual((await f.todos('cartera_abono')).map(x=>x.id),['c','a','b']);assert.deepEqual(f.stats(),{full:2,index:0});});
 test(file+' rejects unavailable read',async()=>{const f=fixture(read(file),true,true);await assert.rejects(f.todos('cartera_abono'),/read failed/);});
}
for(const file of ['src/app/app-inline-01.js','docs/app-inline-01.min.js']){
 test(file+' Expenses requests only payment facts',()=>{const s=cut(read(file),'async function cargarGastos()','async function registrarGasto()');assert.match(s,/Hechos\.todos\("cartera_abono"\)/);assert.doesNotMatch(s,/Hechos\.todos\(\)/);});
}
