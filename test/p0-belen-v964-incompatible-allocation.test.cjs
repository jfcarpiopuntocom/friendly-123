'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), http=require('node:http');
const root=path.resolve(__dirname,'..');
const original=fs.readFileSync(path.join(root,'docs/plan-pagos-ui.js'),'utf8');
const originalStore=fs.readFileSync(path.join(root,'docs/pago-intento-idb.mjs'),'utf8');
const patched=fs.readFileSync(path.join(root,'docs/plan-pagos-ui.min.js'),'utf8'), patchedStore=originalStore;
function block(s){const a=s.indexOf('function guardarReferenciaPago(clave,'),b=s.indexOf('function modalAnular(',a);assert(a>=0&&b>a);return s.slice(a,b);}
function script(s){return '(function(global){var generacionSesionPlanes=0,API="/api";const esc=v=>String(v??""),fmt=v=>"$"+Number(v).toFixed(2),refrescarHoy=()=>{};'+block(s)+'})(window);';}
const {chromium,webkit}=require('playwright');
for(const [name,engine] of Object.entries({chromium,webkit}))test(name+' v964 shipped source/min and native atomic recovery',{timeout:120000},async()=>{
 let server,browser;
 const ledger=new Map(),calls=[];
 try{
 server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),p=u.pathname;
  if(p==='/base.js'||p==='/candidate.js'){res.setHeader('Content-Type','application/javascript');return res.end(script(p==='/base.js'?original:patched));}
  if(p==='/pago-intento-idb.mjs'){res.setHeader('Content-Type','application/javascript');return res.end(u.searchParams.get('base')?originalStore:patchedStore);}
  if(p.endsWith('/cartera')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({saldo:-35,consumosPendientes:[{cargoKey:'cargo:fixture',motivo:'Synthetic purchase',monto:35,pendiente:35,estado:'pendiente'}]}));}
  if(p.endsWith('/abonar')&&req.method==='POST'){let raw='';req.on('data',x=>raw+=x);req.on('end',()=>{
   const d=JSON.parse(raw),key=JSON.stringify([p,d.opId]);calls.push({p,...d});
   if(!ledger.has(key))ledger.set(key,{opId:d.opId,movimientoId:'receipt-'+ledger.size,monto:d.monto});
   const receipt=ledger.get(key);res.setHeader('Content-Type','application/json');
   if(receipt.monto!==d.monto){res.statusCode=409;return res.end(JSON.stringify({error:'amount conflict'}));}
   res.end(JSON.stringify(receipt));});return;}
  if(p.endsWith('/aplicar')){res.statusCode=500;return res.end('Unexpected allocation');}
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><body><script src="/'+(p==='/base'?'base':'candidate')+'.js"></script></body>');
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await engine.launch();
 const context=await browser.newContext();
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const setup=async(mode,id,amount,bad,lang='es')=>{
  const p=await context.newPage();await p.goto(origin+'/'+mode);
  await p.evaluate(async({id,amount,bad,lang})=>{
   const license='SYNTHETIC-'+id,instance='fixture-device';
   localStorage.setItem('f123_owned',JSON.stringify({licenseCode:license,instanceId:instance}));
   window.OCAuth={rolActual:()=> 'dueno'};window.OCTienda={licenciaActual:()=>license};window.OCI18n={locale:()=>lang};
   window.AMG={PlanPagos:{estadoDelPlan:async()=>({hayPlan:false})}};
   const bytes=new TextEncoder().encode('f123-credit-intent-v1:'+license+'\u0000'+instance);
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   const {createPaymentIntentStore}=await import('/pago-intento-idb.mjs');
   window.store=createPaymentIntentStore({indexedDB,namespace:hash});window.ns=hash;
   window.payment={opId:'customer-payment:'+id,monto:amount,motivo:'Abono'};
   await store.putIfAbsent({clientId:id,kind:'payment',value:payment});
   if(bad){window.allocation={opId:'customer-allocation:'+id,paymentOpId:payment.opId,abonoId:null,partes:[{cargoKey:'cargo:fixture',monto:bad}],monto:bad,motivo:'Abono'};await store.putIfAbsent({clientId:id,kind:'allocation',value:allocation});}
   window.openModal=()=>abonarCliente(id,'Synthetic');
   openModal();
  },{id,amount,bad,lang});
  await p.waitForFunction(()=>!document.getElementById('pp-ab-ok')?.disabled);
  return p;
 };
 for(const mode of ['base','candidate']){
  const id='GUARD-'+mode.toUpperCase(),p=await setup(mode,id,35,0);
  await p.locator('.pp-chip').click();await p.locator('#pp-ab-monto').fill('10');
  await p.locator('#pp-ab-ok').click();
  await p.waitForFunction(()=>!document.getElementById('pp-ab-ok')?.disabled);
  const saved=await p.evaluate(id=>store.get({clientId:id,kind:'allocation'}),id);
  assert.equal(saved,null);assert.match(await p.locator('#pp-ab-msg').textContent(),/importe original/);
  assert.equal(calls.length,0);await p.close();
 }
 const id='RECOVER',p=await setup('candidate',id,10,35);
 const oldOp='customer-payment:'+id;
 ledger.set(JSON.stringify(['/api/clientes/'+id+'/abonar',oldOp]),{opId:oldOp,movimientoId:'already-committed',monto:10});
 await p.locator('#pp-ab-change').click();
 await p.waitForFunction(()=>document.getElementById('pp-ab-monto').value==='10.00'&&!document.getElementById('pp-ab-ok').disabled);
 const state=await p.evaluate(async id=>{
   const paymentState=await store.get({clientId:id,kind:'payment'}),a=await store.observe({clientId:id,kind:'allocation'});
   const archived=await new Promise((resolve,reject)=>{const q=indexedDB.open('f123_payment_intents_v1',1);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,tx=db.transaction('intents'),r=tx.objectStore('intents').getAll();r.onsuccess=()=>resolve(r.result.filter(x=>x.reason==='amount-mismatch'&&x.key.startsWith(JSON.stringify([ns,id,'allocation']))));tx.oncomplete=()=>db.close();};});
   return {paymentState,a,archived};
 },id);
 assert.equal(state.paymentState.opId,oldOp);assert.equal(state.a.value,null);assert.equal(state.a.generation,1);assert.equal(state.archived.length,1);assert.equal(state.archived[0].value.monto,35);assert.equal(calls.length,0);
 await p.locator('#pp-ab-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
 assert.equal(calls.length,1);assert.equal(calls[0].opId,oldOp);assert.equal(ledger.size,1);
 await p.evaluate(()=>openModal());await p.waitForFunction(()=>!document.getElementById('pp-ab-ok')?.disabled);
 await p.locator('#pp-ab-monto').fill('25');await p.locator('#pp-ab-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
 assert.equal(ledger.size,2);assert.equal([...ledger.values()].reduce((s,r)=>s+r.monto,0),35);
 await p.close();
 const race=await setup('candidate','RACE',10,35,'en');
 const outcomes=await race.evaluate(async()=>{
   const k={clientId:'RACE',kind:'allocation'},stale=await store.observe(k);
   await store.replaceIfOp({...k,expectedOpId:allocation.opId,value:{...allocation,abonoId:'receipt-proof'}});
   let rejected=false;try{await store.archiveIncompatibleAllocation({clientId:'RACE',payment,allocation});}catch(_){rejected=true;}
   return {rejected,after:await store.observe(k),stale};
 });
 assert.equal(outcomes.rejected,true);assert.equal(outcomes.after.value.abonoId,'receipt-proof');assert.equal(outcomes.after.generation,outcomes.stale.generation);
 await race.close();
 const stale=await setup('candidate','STALE',10,35);
 await stale.locator('#pp-ab-change').click();
 await stale.waitForFunction(()=>document.getElementById('pp-ab-monto').value==='10.00'&&!document.getElementById('pp-ab-ok').disabled);
 await stale.evaluate(()=>store.removeIfOp({clientId:'STALE',kind:'payment',expectedOpId:payment.opId}));
 const before=calls.length;
 await stale.locator('#pp-ab-ok').click();await stale.waitForFunction(()=>!document.getElementById('pp-ab-ok')?.disabled);
 assert.equal(calls.length,before);assert.match(await stale.locator('#pp-ab-msg').textContent(),/referencia anterior cambió/);
 }finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));}
});
