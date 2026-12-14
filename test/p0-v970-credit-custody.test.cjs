'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const {chromium,webkit}=createRequire(path.join(root,'package.json'))('playwright');
const source=fs.readFileSync(path.join(root,'docs/plan-pagos-ui.min.js'),'utf8');
const idb=fs.readFileSync(path.join(root,'docs/pago-intento-idb.mjs'),'utf8');
const license='F123-SYNTHETIC-CREDIT-TEST';
async function fixture(){
 const requests=[],receipts=new Map(),plans=[];
 const state={wrongAck:false,loseAck:false,legacy:false};
 const html='<!doctype html><html><head><meta charset="utf-8"><script>'+
 'localStorage.setItem("f123_owned",JSON.stringify({licenseCode:"'+license+'",instanceId:"synthetic-device-alpha"}));'+
 'window.__active="'+license+'";window.OCTienda={licenciaActual:()=>window.__active};window.OCAuth={rolActual:()=>window.__role||"dueno"};window.OCI18n={locale:()=>"es"};'+
 'window.AMG={PlanPagos:{estadoDelPlan:async()=>({hayPlan:false}),crearPlan:async(id,p)=>{window.__plans.push({id,p});if(window.__failPlan)throw Error("synthetic plan failure");}}};window.__plans=[];'+
 '</script><script defer src="/plan-pagos-ui.js"></script></head><body></body></html>';
 const server=http.createServer(async(req,res)=>{
  const send=(code,obj)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(obj));};
  if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'content-type':'text/html'});res.end(html);return;}
  if(req.method==='GET'&&req.url==='/plan-pagos-ui.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(state.legacy?require('node:child_process').execFileSync('git',['show','c297b0845aa6c6889edf67c82d2f607e65d9aa8e:docs/plan-pagos-ui.min.js'],{cwd:root,encoding:'utf8'}):source);return;}
  if(req.method==='GET'&&req.url==='/pago-intento-idb.mjs'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(state.legacy?require('node:child_process').execFileSync('git',['show','c297b0845aa6c6889edf67c82d2f607e65d9aa8e:docs/pago-intento-idb.mjs'],{cwd:root,encoding:'utf8'}):idb);return;}
  if(req.method==='POST'&&/^\/api\/clientes\/[^/]+\/fiar$/.test(req.url)){
   let chunks=[];for await(const c of req)chunks.push(c);
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8')),client=req.url.split('/')[3];
   requests.push({client,...body});
   const prev=receipts.get(body.opId);
   if(prev&&(prev.client!==client||prev.monto!==body.monto||prev.motivo!==body.motivo)){send(409,{error:'opId conflict'});return;}
   if(!prev)receipts.set(body.opId,{client,monto:body.monto,motivo:body.motivo,id:'receipt-'+receipts.size});
   if(state.loseAck){state.loseAck=false;send(503,{error:'synthetic lost ACK after commit'});return;}
   send(200,{opId:state.wrongAck?'wrong-reference':body.opId,movimientoId:receipts.get(body.opId).id});return;
  }
  send(404,{error:'synthetic missing route'});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {server,url:'http://127.0.0.1:'+server.address().port+'/',requests,receipts,plans,state};
}
async function open(p,client='c1'){
 await p.evaluate(id=>fiarCliente(id,'Synthetic customer'),client);
 await p.waitForFunction(()=>document.getElementById('pp-ok')&&!document.getElementById('pp-ok').disabled);
}
async function fill(p,monto=5,motivo='synthetic'){
 await p.locator('#pp-monto').fill(String(monto));await p.locator('#pp-motivo').fill(motivo);
}
async function done(p){await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar')||Boolean(document.getElementById('pp-msg')?.textContent.match(/No se envió|por confirmar|Fiado confirmado|No se pudo confirmar/)));}
async function send(p){await p.locator('#pp-ok').click();await done(p);}
async function newPage(ctx,f){const p=await ctx.newPage();await p.goto(f.url);await p.waitForFunction(()=>typeof fiarCliente==='function');return p;}
async function withFixture(engine,fn){const f=await fixture();let browser;try{browser=await engine.launch();const ctx=await browser.newContext();await fn(ctx,f);}finally{if(browser)await browser.close();await new Promise(r=>f.server.close(r));}}
async function seedCharge(p,f){
 if(!f.requests.length)return;
 await p.evaluate(async ({client,monto,motivo,opId})=>{
  if(!(await AMG.Hechos.todos()).some(h=>h.tipo==='cartera_cargo'))
   await AMG.Hechos.registrar('cartera_cargo',{clienteId:client,monto,motivo,opId});
 },f.requests[0]);
}
async function demo(p,ambiguous=false){
 await p.evaluate(ambiguous=>{
  if(ambiguous)localStorage.setItem('f123_owned','{}');else localStorage.removeItem('f123_owned');
  localStorage.setItem('f123_tienda_activa','');
  const id='local-synthetic-demo-notebook';
  localStorage.setItem('f123_caja_cuaderno_local',id);
  window.OCTienda={licenciaActual:()=>'',cuadernoId:()=>id,esUnida:()=>false};
  window.OCAuth.esDemo=()=>true;
 },ambiguous);
}
async function abortWrites(p){
 await p.evaluate(()=>{
  const raw=IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add=function(...args){const req=raw.apply(this,args);if(args[0]?.value?.opId?.startsWith('customer-credit:'))this.transaction.abort();return req;};
 });
}
async function corruptReadback(p){
 await p.route('**/pago-intento-idb.mjs',route=>{
  const wrapped=idb.replace('export function createPaymentIntentStore','function originalPaymentStore')+
   '\nexport function createPaymentIntentStore(args){const s=originalPaymentStore(args);let wrote=false;return {...s,putIfAbsent:async p=>{const r=await s.putIfAbsent(p);wrote=true;return r;},observe:async p=>{const r=await s.observe(p);if(wrote&&p.kind==="credit")return {...r,value:null};return r;}};}\n';
  return route.fulfill({contentType:'text/javascript',body:wrapped});
 });
}
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 const check=(title,fn)=>test(name+' '+title,{timeout:60000},()=>withFixture(engine,fn));
 check('upgrade confirms the exact historical fractional intent after ACK loss',async(ctx,f)=>{
  const p=await newPage(ctx,f);
  const old=require('node:child_process').execFileSync('git',['show','5d2e199bd5134aaa015aacf3bcab5415273ac629:docs/plan-pagos-ui.min.js'],{cwd:root,encoding:'utf8'});
  await p.route('**/plan-pagos-ui.js',r=>r.fulfill({contentType:'text/javascript',body:old}),{times:1});
  await p.reload();
  f.state.loseAck=true;
  await open(p);
  await fill(p,10.123);
  await p.locator('#pp-conplan').check();
  await p.locator('#pp-gracia').fill('1.5');
  await send(p);
  await p.reload();
  await p.evaluate(()=>fiarCliente('c1','Synthetic'));
  await p.waitForFunction(()=>!document.querySelector('#pp-ok').disabled || document.querySelector('#pp-msg').textContent);
  assert.equal(await p.locator('#pp-ok').isDisabled(),false);
  await p.locator('#pp-ok').click();
  await p.locator('#pp-modal-fiar').waitFor({state:'detached',timeout:3000});
  assert.deepEqual(f.requests,[f.requests[0],f.requests[0]]);
  assert.equal(f.requests[1].monto,10.123);
  assert.equal(await p.evaluate(()=>window.__plans[0].p.avisarDesdeDias),1.5);
  assert.equal(await p.evaluate(()=>window.__plans[0].p.recuperarPlanAnterior),true);
 });
 check('only the current excess split can send an assigned payment',async(ctx,f)=>{
  const p=await newPage(ctx,f),payments=[],allocations=[];
  await p.route('**/api/clientes/c1/*',async route=>{
   const req=route.request(),body=req.postDataJSON();
   if(req.url().endsWith('/abonar')){
    payments.push(body);
    return route.fulfill({json:{opId:body.opId,movimientoId:'payment-1'}});
   }
   if(req.url().endsWith('/aplicar')){
    allocations.push(body);
    return route.fulfill({json:{opId:body.opId,aplicacionId:'allocation-1'}});
   }
   return route.fulfill({json:{saldo:payments.length?-5:-15,consumosPendientes:[
    {cargoKey:'cargo:a',monto:4,pendiente:4},{cargoKey:'cargo:b',monto:3,pendiente:3}
   ]}});
  });
  await p.evaluate(()=>abonarCliente('c1','Synthetic'));
  const chips=p.locator('#pp-ab-consumos button'),confirm=p.locator('#pp-ab-exceso-acciones button').last();
  await chips.first().click();
  await p.locator('#pp-ab-monto').fill('10');
  await p.locator('#pp-ab-ok').click();
  const old=await confirm.elementHandle();
  await chips.last().click();
  await old.evaluate(button=>button.click());
  await p.locator('#pp-ab-ok').click();
  assert.match(await confirm.textContent(),/7[.,]00.*3[.,]00/);
  assert.equal(payments.length,0);
  await confirm.click();
  await p.locator('#pp-modal-abono').waitFor({state:'detached',timeout:3500});
  assert.deepEqual(payments.map(x=>x.monto),[10]);
  assert.deepEqual(allocations.map(x=>x.partes),[[{cargoKey:'cargo:a',monto:4},{cargoKey:'cargo:b',monto:3}]]);
 });
 check('missing balance never presents a settled account or suggested amount',async(ctx,f)=>{
  const p=await newPage(ctx,f);
  let response={consumosPendientes:[{cargoKey:'cargo:x',monto:12,pendiente:12}]};
  await p.route('**/api/clientes/c1/cartera',route=>route.fulfill({json:response}));
  await p.evaluate(()=>abonarCliente('c1','Synthetic'));
  const balance=p.locator('#pp-ab-ctx');
  await p.waitForFunction(()=>!document.querySelector('#pp-ab-ctx').textContent.includes('Cargando'));
  assert.match(await balance.textContent(),/No se pudo leer el saldo/);
  assert.equal(await p.locator('#pp-ab-consumos button,#pp-ab-atajos button').count(),0);
  response={saldo:-12};
  await balance.locator('button').click();
  await p.locator('#pp-ab-atajos button').first().waitFor({timeout:3500});
  assert.match(await balance.textContent(),/Debe .*12[.,]00/);
 });
 check('mobile credit preview matches every scheduled cent and rejects fractional terms',async(ctx,f)=>{
  const p=await newPage(ctx,f);
  await p.setViewportSize({width:320,height:568});
  await p.addScriptTag({content:fs.readFileSync(path.join(root,'docs/plan-pagos.min.js'),'utf8')});
  await open(p);
  await p.locator('#pp-conplan').check();
  const result=await p.evaluate(async()=>{
   const el=id=>document.getElementById('pp-'+id);
   let tested=0;
   for(let cents=1;cents<=100;cents++)for(let n=2;n<=20;n++){
    const total=cents/100;
    el('monto').value=total;
    el('cuotas').value=n;
    el('cuotas').dispatchEvent(new Event('input'));
    const summary=el('resumen').textContent;
    if(n>cents){
     if(!summary.includes('al menos $0.01'))return summary;
     tested++;
     continue;
    }
    const amounts=Array.from(summary.matchAll(/(\d+) × \$(\d+\.\d{2})/g))
     .flatMap(([,count,value])=>Array(Number(count)).fill(Math.round(Number(value)*100)));
    const plan={id:'p',tipo:'plan_pago_creado',ts:1,datos:{clienteId:'s',montoTotal:total,
     montoCuota:Math.floor(cents/n)/100,repartoCuotas:"resto-final-v1",numCuotas:n,primerVencimiento:new Date(2027,0,1).toISOString(),frecuencia:'mensual',diaAncla:1}};
    let cumulative=0;
    if(amounts.length!==n)return summary;
    for(let i=0;i<n;i++){
     const status=await AMG.PlanPagos.estadoDelPlan('s',new Date(2027,i,1),{todos:[plan]});
     if(amounts[i]!==Math.floor(cents/n)+Number(i>=n-cents%n)||amounts[i]<1)return summary;
     cumulative+=amounts[i];
     if(cumulative!==Math.round(status.esperadoAHoy*100))return summary;
    }
    if(cumulative!==cents)return summary;
    tested++;
   }
   return tested;
  });
  assert.equal(result,1900);
  assert.equal(await p.locator('#pp-modal-fiar').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await p.locator('#pp-cuotas').fill('2.5');
  await p.locator('#pp-ok').click();
  assert.match(await p.locator('#pp-msg').textContent(),/sin decimales/);
  await p.locator('#pp-cuotas').fill('3');
  await p.locator('#pp-monto').fill('1.005');
  await p.locator('#pp-ok').click();
  assert.match(await p.locator('#pp-msg').textContent(),/dos decimales/);
  assert.equal(f.requests.length,0);
  await p.locator('#pp-cancel').click();
  await p.evaluate(()=>window.OCI18n.locale=()=>'en');
  await open(p);
  await fill(p,100);
  await p.locator('#pp-conplan').check();
  assert.match(await p.locator('#pp-resumen').textContent(),/3 monthly payments/);
 });
 check('two tabs restoring the same plan create one durable fact',async(ctx,f)=>{const a=await newPage(ctx,f);f.state.loseAck=true;await open(a);await fill(a,100);await a.locator('#pp-conplan').check();await send(a);f.state.legacy=true;await a.reload();await a.waitForFunction(()=>typeof fiarCliente==='function');await open(a);await send(a);f.state.legacy=false;await a.reload();await a.waitForFunction(()=>typeof fiarCliente==='function');const b=await newPage(ctx,f);for(const p of [a,b]){await p.addScriptTag({content:fs.readFileSync(path.join(root,'docs/hechos.js'),'utf8')});await p.addScriptTag({content:fs.readFileSync(path.join(root,'docs/plan-pagos.min.js'),'utf8')});await seedCharge(p,f);await open(p);}await Promise.all([a.locator('#pp-ok').click(),b.locator('#pp-ok').click()]);for(const p of [a,b])await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar')||document.getElementById('pp-msg')?.textContent.includes('No se pudo recuperar'));const facts=await a.evaluate(()=>AMG.Hechos.todos());assert.equal(facts.filter(x=>x.tipo==='plan_pago_creado').length,1);assert.equal(f.receipts.size,1);});
 check('retry after durable plan write does not duplicate the plan or credit',async(ctx,f)=>{const p=await newPage(ctx,f);async function real(){await p.addScriptTag({content:fs.readFileSync(path.join(root,'docs/hechos.js'),'utf8')});await p.addScriptTag({content:fs.readFileSync(path.join(root,'docs/plan-pagos.min.js'),'utf8')});await seedCharge(p,f);}await real();f.state.loseAck=true;await open(p);await fill(p,100);await p.locator('#pp-conplan').check();await send(p);f.state.legacy=true;await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await open(p);await send(p);f.state.legacy=false;await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await real();await open(p);await p.evaluate(()=>{const del=IDBObjectStore.prototype.delete;IDBObjectStore.prototype.delete=function(k){const r=del.call(this,k);if(typeof k==='string'&&k.includes('credit-plan'))this.transaction.abort();return r;};});await p.locator('#pp-ok').click();await p.waitForFunction(()=>document.getElementById('pp-msg')?.textContent.includes('No se pudo recuperar'));let facts=await p.evaluate(()=>AMG.Hechos.todos());assert.equal(facts.filter(x=>x.tipo==='plan_pago_creado').length,1);await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await real();await open(p);await p.locator('#pp-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));facts=await p.evaluate(()=>AMG.Hechos.todos());assert.equal(facts.filter(x=>x.tipo==='plan_pago_creado').length,1);assert.equal(f.receipts.size,1);});
 check('legacy recovery restores agreed plan without a second credit',async(ctx,f)=>{const p=await newPage(ctx,f);f.state.loseAck=true;await open(p);await fill(p,100);await p.locator('#pp-conplan').check();await p.locator('#pp-cuotas').fill('4');await p.locator('#pp-desde').fill('2026-12-20');await send(p);f.state.legacy=true;await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await open(p);await send(p);assert.equal(f.receipts.size,1);f.state.legacy=false;await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await open(p);assert.equal(await p.locator('#pp-cuotas').inputValue(),'4');assert.equal(await p.locator('#pp-desde').inputValue(),'2026-12-20');await p.locator('#pp-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));assert.equal(await p.evaluate(()=>window.__plans.length),1);assert.equal(f.receipts.size,1);await open(p);await fill(p,5);await send(p);assert.equal(f.receipts.size,2);});
 check('successful plan releases recovery copy for the next credit',async(ctx,f)=>{const p=await newPage(ctx,f);await open(p);await fill(p,100);await p.locator('#pp-conplan').check();await send(p);assert.equal(await p.evaluate(()=>window.__plans.length),1);await open(p);await fill(p,5);await send(p);assert.equal(f.receipts.size,2);});
 check('payment preview shows the adjusted final installment',async(ctx,f)=>{const p=await newPage(ctx,f);await open(p);await fill(p,100);await p.locator('#pp-conplan').check();let summary=await p.locator('#pp-resumen').textContent();assert.match(summary,/33\.33/);assert.match(summary,/33\.34/);await p.locator('#pp-monto').fill('0.01');summary=await p.locator('#pp-resumen').textContent();assert.match(summary,/al menos \$0\.01/);
  await p.locator('#pp-ok').click();
  assert.match(await p.locator('#pp-msg').textContent(),/al menos/);
  assert.equal(f.requests.length,0);
  await p.locator('#pp-monto').fill('100');
  await p.locator('#pp-cuotas').fill('121');
  await p.locator('#pp-ok').click();
  assert.match(await p.locator('#pp-msg').textContent(),/120/);
  await p.locator('#pp-monto').fill('0.01');
  await p.locator('#pp-cuotas').fill('1');summary=await p.locator('#pp-resumen').textContent();assert.match(summary,/1 cuota de \$0\.01/);assert.equal(f.requests.length,0);});
 check('abort forbids POST',async(ctx,f)=>{const p=await newPage(ctx,f);await open(p);await fill(p);await abortWrites(p);await send(p);assert.equal(f.requests.length,0,'no POST after aborted native transaction');assert.match(await p.locator('#pp-msg').textContent(),/No se envió/);});
 check('readback mismatch forbids POST',async(ctx,f)=>{const p=await newPage(ctx,f);await corruptReadback(p);await open(p);await fill(p);await send(p);assert.equal(f.requests.length,0,'no POST without exact readback');});
 check('wrong ACK preserves pending intent',async(ctx,f)=>{const p=await newPage(ctx,f);f.state.wrongAck=true;await open(p);await fill(p);await send(p);assert.equal(f.requests.length,1);assert.equal(await p.locator('#pp-modal-fiar').count(),1,'wrong ACK cannot close modal');assert.match(await p.locator('#pp-msg').textContent(),/por confirmar/);const op=f.requests[0].opId;f.state.wrongAck=false;await p.locator('#pp-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));assert.equal(f.requests.length,2);assert.equal(f.requests[1].opId,op);assert.equal(f.receipts.size,1);});
 check('sequential equal credits are distinct',async(ctx,f)=>{const p=await newPage(ctx,f);await open(p);await fill(p);await send(p);await open(p);assert.equal(await p.locator('#pp-monto').isEditable(),true,'ACK frees intent for new legitimate credit');await fill(p);await send(p);assert.equal(f.receipts.size,2);assert.notEqual(f.requests[0].opId,f.requests[1].opId);});
 check('business switch blocks stale modal',async(ctx,f)=>{const p=await newPage(ctx,f);await open(p);await fill(p);await p.evaluate(()=>window.__active='F123-SYNTHETIC-OTHER');await send(p);assert.equal(f.requests.length,0,'stale business identity must block POST');});
 check('stale modal after ACK cannot issue second credit',async(ctx,f)=>{const a=await newPage(ctx,f),b=await newPage(ctx,f);await open(a);await open(b);await fill(a);await fill(b,7);await send(a);await send(b);assert.equal(f.requests.length,1,'stale generation must block POST');assert.equal(f.receipts.size,1);});
  check('lost ACK reload resumes same immutable opId',async(ctx,f)=>{const a=await newPage(ctx,f);f.state.loseAck=true;await open(a);await fill(a);await send(a);assert.equal(f.receipts.size,1);const op=f.requests[0].opId;await a.reload();await a.waitForFunction(()=>typeof fiarCliente==='function');await open(a);assert.equal(await a.locator('#pp-monto').inputValue(),'5');assert.equal(await a.locator('#pp-monto').isEditable(),false);assert.equal(await a.locator('#pp-motivo').isEditable(),false);await send(a);assert.deepEqual(f.requests.map(x=>x.opId),[op,op]);assert.equal(f.receipts.size,1);});
  check('lost ACK reload preserves the agreed plan',async(ctx,f)=>{const p=await newPage(ctx,f);f.state.loseAck=true;await open(p);await fill(p,100);await p.locator('#pp-conplan').check();await p.locator('#pp-cuotas').fill('4');await p.locator('#pp-frec').selectOption('semanal');await p.locator('#pp-desde').fill('2026-12-20');await send(p);assert.equal(f.receipts.size,1);await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await open(p);assert.equal(await p.locator('#pp-conplan').isChecked(),true);assert.equal(await p.locator('#pp-cuotas').inputValue(),'4');assert.equal(await p.locator('#pp-frec').inputValue(),'semanal');assert.equal(await p.locator('#pp-desde').inputValue(),'2026-12-20');await send(p);assert.equal(f.receipts.size,1);const plans=await p.evaluate(()=>window.__plans);assert.equal(plans.length,1);assert.equal(plans[0].p.numCuotas,4);assert.equal(plans[0].p.frecuencia,'semanal');});
  check('no storage blocks modal before submission',async(ctx,f)=>{const p=await newPage(ctx,f);await p.evaluate(()=>Object.defineProperty(window,'indexedDB',{value:undefined}));await p.evaluate(()=>fiarCliente('c1','Synthetic'));await p.waitForFunction(()=>document.getElementById('pp-msg')?.textContent.includes('No se puede guardar'));assert.equal(await p.locator('#pp-ok').isDisabled(),true);assert.equal(f.requests.length,0);});
  check('unlicensed demo keeps durable recovery and legitimate new credit',async(ctx,f)=>{const p=await newPage(ctx,f);await demo(p);f.state.loseAck=true;await open(p);await fill(p);await send(p);const op=f.requests[0].opId;await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await demo(p);await open(p);assert.equal(await p.locator('#pp-monto').isEditable(),false);await p.locator('#pp-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));assert.deepEqual(f.requests.map(x=>x.opId),[op,op]);assert.equal(f.receipts.size,1);await open(p);await fill(p);await send(p);assert.equal(f.receipts.size,2);});
  check('demo to licensed transition blocks stale modal',async(ctx,f)=>{const p=await newPage(ctx,f);await demo(p);await open(p);await fill(p);await p.evaluate(()=>{localStorage.setItem('f123_owned',JSON.stringify({licenseCode:'F123-SYNTHETIC-LICENSED',instanceId:'synthetic-device-alpha'}));window.OCTienda={licenciaActual:()=>'F123-SYNTHETIC-LICENSED',esUnida:()=>false};window.OCAuth.esDemo=()=>false;});await send(p);assert.equal(f.requests.length,0);});
  check('absent active marker is equivalent to empty; nonempty marker never grants demo',async(ctx,f)=>{const p=await newPage(ctx,f);await demo(p);await p.evaluate(()=>localStorage.removeItem('f123_tienda_activa'));await open(p);await fill(p);await send(p);assert.equal(f.receipts.size,1);await p.evaluate(()=>localStorage.setItem('f123_tienda_activa','::F123-SYNTHETIC-JOINED'));await p.evaluate(()=>fiarCliente('c1','Synthetic'));await p.waitForFunction(()=>document.getElementById('pp-msg')?.textContent.includes('No se puede guardar'));assert.equal(await p.locator('#pp-ok').isDisabled(),true);assert.equal(f.requests.length,1);});
  check('ambiguous owned identity is not silently treated as demo',async(ctx,f)=>{const p=await newPage(ctx,f);await demo(p,true);await p.evaluate(()=>fiarCliente('c1','Synthetic'));await p.waitForFunction(()=>document.getElementById('pp-msg')?.textContent.includes('No se puede guardar'));assert.equal(await p.locator('#pp-ok').isDisabled(),true);assert.equal(f.requests.length,0);});
  check('plan failure cannot resubmit confirmed credit',async(ctx,f)=>{const p=await newPage(ctx,f);await p.evaluate(()=>window.__failPlan=true);await open(p);await fill(p);await p.locator('#pp-conplan').check();await send(p);assert.equal(f.receipts.size,1);assert.equal(await p.locator('#pp-ok').isDisabled(),true);assert.match(await p.locator('#pp-msg').textContent(),/Fiado confirmado/);assert.equal(await p.evaluate(()=>window.__plans.length),1);await p.reload();await p.waitForFunction(()=>typeof fiarCliente==='function');await open(p);assert.match(await p.locator('#pp-ok').textContent(),/Recuperar plan/);assert.equal(await p.locator('#pp-monto').inputValue(),'5');await p.locator('#pp-ok').click();await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));assert.equal(f.receipts.size,1);});
}

for (const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]) {
 test(name+' assigned transfer keeps its method across lost ACK and reload',()=>withFixture(engine,async(ctx,f)=>{
  const p=await newPage(ctx,f),sent=[];
  await p.route('**/api/clientes/c1/*',async route=>{
   const req=route.request(), body=req.postDataJSON();
   let data={saldo:sent.length?-60:-100,telefono:'0999999999',consumosPendientes:[{cargoKey:'cargo:x',monto:100,pendiente:40,estado:'pendiente'}]};
   if(req.url().endsWith('/abonar')){
    sent.push(body);
    if(sent.length===1)return route.fulfill({status:503,json:{error:'lost'}});
    data={opId:body.opId,movimientoId:'payment-1'};
   } else if(req.url().endsWith('/aplicar')) data={opId:body.opId,aplicacionId:'applied'};
   await route.fulfill({json:data});
  });
  const show=()=>p.evaluate(()=>abonarCliente('c1','Synthetic'));
  await show();
  await p.locator('#pp-ab-consumos button').first().click({timeout:3500});
  await p.locator('[data-mp=transferencia]').click();
  await p.locator('#pp-ab-ok').click();
  await p.waitForFunction(()=>document.querySelector('#pp-ab-msg').textContent.length>0);
  assert.equal(sent[0].metodoPago,'transferencia');
  await p.reload();
  await show();
  await p.waitForFunction(()=>!document.querySelector('#pp-ab-ok').disabled);
  assert.ok(await p.evaluate(()=>document.querySelector('#pp-modal-abono').contains(document.activeElement)), 'recovery keeps focus');
  await p.keyboard.press('Shift+Tab');
  assert.ok(await p.evaluate(()=>document.querySelector('#pp-modal-abono').contains(document.activeElement)));
  assert.equal(await p.locator('[data-mp=transferencia]').getAttribute('aria-pressed'),'true');
  assert.equal(await p.locator('[data-mp=efectivo]').isDisabled(),true);
  await p.locator('#pp-ab-ok').click();
  await p.locator('#pp-modal-abono').waitFor({state:'detached',timeout:3500});
  assert.deepEqual(sent,[sent[0],sent[0]]);
  assert.equal(sent[0].monto,40);
  assert.match(await p.locator('#pp-recibo-toast').textContent(),/Saldo restante: \$60\.00/);
  assert.match(await p.locator('#pp-aviso-recibo').textContent(),/Saldo restante: \$60\.00/);
  const link=new URL(await p.locator('#pp-recibo-toast a').getAttribute('href'));
  assert.match(link.searchParams.get('text'),/Saldo restante: \$60\.00/);
 }));
}
