'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync('docs/idb-fotos.js','utf8');
function harness(){
 const from=source.indexOf('let rescateActual = null'),to=source.indexOf('async function migrarFotosLegacy()',from);
 assert.ok(from>=0 && to>from);
 let started=0;const releases=[];const evidence=[];
 const run=new Function('SOPORTADO','migrarFotosLegacy',source.slice(from,to)+'return migrarSiHaceFalta;')(true,()=>{started++;return new Promise((resolve,reject)=>releases.push({resolve,reject}));});
 return {run,releases,started:()=>started,evidence};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('H19 20 simultaneous photo rescue requests use a single scan; later refresh rescans',async()=>{
 const h=harness();const requests=Array.from({length:20},()=>h.run());await tick();
 assert.equal(h.started(),1);h.releases[0].resolve();await Promise.all(requests);
 const next=h.run();await tick();assert.equal(h.started(),2);h.releases[1].resolve();await next;
});
test('H19 concurrent arrivals after scan begins require exactly one trailing pass',async()=>{
 const h=harness();const first=h.run();await tick();
 const requests=Array.from({length:20},()=>h.run());assert.equal(h.started(),1);
 h.releases[0].resolve();await first;await tick();assert.equal(h.started(),2);
 h.releases[1].resolve();await Promise.all(requests);assert.equal(h.started(),2);
});
test('H19 failure does not poison next rescue or trailing callers',async()=>{
 const h=harness();const first=h.run();const rejected=assert.rejects(first,/failure/);await tick();
 const trailing=h.run();h.releases[0].reject(Error('failure'));await rejected;await tick();
 assert.equal(h.started(),2);h.releases[1].resolve();await trailing;
 const next=h.run();await tick();assert.equal(h.started(),3);h.releases[2].resolve();await next;
});
