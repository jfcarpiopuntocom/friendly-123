'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const cut=s=>{const a=s.indexOf('  function todos(tipo)'),b=s.indexOf('  // Verifica la cadena',a);assert.ok(a>=0&&b>a);return s.slice(a,b)};
async function probe(code,method,mode){
 let tx,req;
 const db={transaction(){req={result:method==='todos'?[{id:'b',ts:1,tipo:'cartera_abono'},{id:'a',ts:1,tipo:'cartera_abono'}]:0};tx={objectStore(){return {indexNames:{contains:()=>true},index:()=>({getAll:()=>req}),getAll:()=>req,count:()=>req}}};return tx}};
 const api=new Function('abrirDB','STORE',code+';return {todos,contar}')(async()=>db,'hechos');
 let state='pending',value;
 api[method]('cartera_abono').then(v=>{state='resolved';value=v},()=>{state='rejected'});
 const flush=()=>new Promise(r=>setImmediate(r));await flush();
 req.onsuccess();await flush();const afterSuccess=state;
 if(mode==='abort')tx.onabort?.();else tx.oncomplete?.();
 await flush();return {afterSuccess,state,value};
}
for(const method of ['todos','contar'])test('F01/H22 readonly terminal boundary '+method,async()=>{
 const baseline=cut(historic.source("docs/hechos.js"));
 const candidate=cut(fs.readFileSync('docs/hechos.js','utf8'));
 const old=await probe(baseline,method,'abort');assert.equal(old.afterSuccess,'resolved');assert.equal(old.state,'resolved');
 const abort=await probe(candidate,method,'abort');assert.equal(abort.afterSuccess,'pending');assert.equal(abort.state,'rejected');
 const ok=await probe(candidate,method,'complete');assert.equal(ok.afterSuccess,'pending');assert.equal(ok.state,'resolved');
 assert.deepEqual(ok.value,method==='todos'?[{id:'a',ts:1,tipo:'cartera_abono'},{id:'b',ts:1,tipo:'cartera_abono'}]:0);
});
