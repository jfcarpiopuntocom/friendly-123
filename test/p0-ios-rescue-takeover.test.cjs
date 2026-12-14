'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
async function run(source,mode,URLImpl){
 let now=0,seq=0;const timers=new Map(),calls={deleted:0,unregistered:0,navigated:0,updated:0},status={textContent:""},manual={hidden:true};
 const timer=(fn,ms)=>{let id=++seq;timers.set(id,{fn,at:now+ms});return id;},cancel=id=>timers.delete(id);
 const worker=(shell,generation,silent=false)=>({state:"activated",scriptURL:"https://test.invalid/friendly-123/sw.js",postMessage(msg,ports){if(!silent&&ports?.[0])ports[0].postMessage({tipo:"shell-actual",shell,cacheGeneration:generation})}});
 let controller=worker("f123-shell-v963","-golden501",mode==="silent");
 const reg={scope:"https://test.invalid/friendly-123/",active:controller,update:async()=>{calls.updated++;if(mode==="failure")throw Error("install rejected");const adopt=()=>{controller=worker("f123-shell-v974","-golden512");reg.active=controller};if(mode==="success"||mode==="intermediate")adopt();if(mode==="delayed")timer(adopt,3200);return reg},unregister:async()=>{calls.unregistered++;throw Error("unregister rejected")}};
 if(mode==="replacing"||mode==="intermediate"){
   controller.scriptURL=reg.scope+"old-sw.js";
   controller.postMessage=()=>{calls.legacyQuery=true;};
   reg.waiting={scriptURL:reg.scope+"sw.js",state:"installed",postMessage(msg){
    if(msg.tipo==="skip-waiting"){
     controller=mode==="intermediate"?worker("f123-shell-v970","-golden508"):worker("f123-shell-v974","-golden512");
     reg.active=controller;reg.waiting=null;
    }
   }};
 }
 const sw={get controller(){return controller},getRegistration:async()=>reg,getRegistrations:async()=>[reg],register:async()=>reg,addEventListener(){},removeEventListener(){}};
 const loc={href:"https://test.invalid/friendly-123/reenganchar.html",origin:"https://test.invalid",pathname:"/friendly-123/reenganchar.html",replace(){calls.navigated++}};
 const fakeFetch=async()=>({ok:true,json:async()=>({version:"v0.9.74",shell:"f123-shell-v974",cacheGeneration:"golden512"})});
 class MC{constructor(){const p={onmessage:null,close(){}};this.port1=p;this.port2={postMessage(data){p.onmessage?.({data})}}}}
 const doc={getElementById(id){return id==="status"?status:manual}},cache={keys:async()=>["f123-shell-v963-golden501"],delete:async()=>{calls.deleted++;return true}};
 new Function("navigator","location","document","fetch","caches","sessionStorage","setTimeout","clearTimeout","MessageChannel","URL","Date",source)({serviceWorker:sw},loc,doc,fakeFetch,cache,{removeItem(){}},timer,cancel,MC,URLImpl,{now:()=>now});
 for(let step=0;step<1000;step++){
   // Drain all promise continuations before advancing the next timer.
   for(let i=0;i<40;i++)await Promise.resolve();
   if(calls.navigated||!manual.hidden)return {...calls,status:status.textContent,manual:manual.hidden,elapsed:now,pending:timers.size};
   const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!next)throw Error("Recovery stalled without timers");
   timers.delete(next[0]);now=next[1].at;next[1].fn();
 }
 throw Error("Recovery did not terminate");
}
const source=fs.readFileSync('docs/reenganchar.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
for(const mode of ['failure','success','delayed','silent','never']){
 test('P0 v963 -> v974: '+mode+' preserves old shell and waits for verified takeover',async()=>{
  const r=await run(source,mode,URL);
  assert.equal(r.deleted,0);assert.equal(r.unregistered,0);assert.equal(r.updated,1);assert.equal(r.pending,0);
  const success=mode==='success'||mode==='delayed';
  assert.equal(r.navigated,success?1:0);assert.equal(r.manual,success);
  if(mode==='delayed')assert.ok(r.elapsed>=3200);
  if(mode==='silent'||mode==='never'){assert.match(r.status,/TAKEOVER_TIMEOUT/);assert.ok(r.elapsed>=90000);}
 });
}

test('a replacement already waiting takes control without updating the obsolete worker',async()=>{
 const r=await run(source,'replacing',URL);
 assert.equal(r.updated,0);assert.ok(!r.legacyQuery);
 assert.equal(r.navigated,1);
 assert.equal(r.deleted+r.unregistered+r.pending,0);
});

test('after intermediate takeover, update once and navigate only after the published shell answers',async()=>{
 const r=await run(source,'intermediate',URL);
 assert.equal(r.updated,1);assert.ok(!r.legacyQuery);
 assert.equal(r.navigated,1);
 assert.equal(r.deleted+r.unregistered+r.pending,0);
});
