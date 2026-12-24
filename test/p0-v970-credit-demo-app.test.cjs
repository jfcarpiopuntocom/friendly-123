'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const root=process.env.PRODUCT_DIR||path.resolve(__dirname,'..');
const docs=path.join(root,'docs');
const {chromium,webkit}=createRequire(path.join(root,'package.json'))('playwright');
const origin='https://demo-credit.synthetic.test';
const types={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
async function ready(page){
 await page.waitForFunction(()=>window.OCAuth&&window.OCI18n&&document.getElementById('oc-pad'),null,{timeout:15000});
 await page.evaluate(()=>OCI18n.setLang('es'));
 if(await page.locator('#oc-gate').isVisible()){
  for(const digit of ['4','5','6'])await page.locator('#oc-pad button[data-d="'+digit+'"]').click();
 }
 try{
  await page.waitForFunction(()=>window.__ocPostPinListo===true&&window.AMG?.Hechos&&window.fiarCliente&&window.OCTienda?.cuadernoId&&window.OCAuth.esDemo(),null,{timeout:30000});
 }catch(e){
  const state=await page.evaluate(()=>({role:window.OCAuth?.rolActual(),demo:window.OCAuth?.esDemo(),postPin:window.__ocPostPinListo,hechos:!!window.AMG?.Hechos,fiar:typeof window.fiarCliente,gate:document.getElementById('oc-msg')?.textContent}));
  throw Error('Real demo boot failed: '+JSON.stringify(state),{cause:e});
 }
 const identity=await page.evaluate(()=>({owned:localStorage.getItem('f123_owned'),active:localStorage.getItem('f123_tienda_activa'),joined:OCTienda.esUnida(),license:OCTienda.licenciaActual(),id:OCTienda.cuadernoId()}));
 assert.equal(identity.owned,null,'fresh unlicensed demo, not synthetic licensed fixture');
 assert.ok(identity.active===null||identity.active==='', 'own notebook marker is absent or empty');assert.equal(identity.joined,false);assert.ok(!identity.license);assert.match(identity.id,/^local-/);
}
async function open(page,id){await page.evaluate(id=>fiarCliente(id,'Synthetic demo credit'),id);await page.waitForFunction(()=>document.getElementById('pp-ok')&&!document.getElementById('pp-ok').disabled);}
async function fill(page){await page.locator('#pp-monto').fill('5');await page.locator('#pp-motivo').fill('Synthetic demo credit');}
async function ledger(page,id){return page.evaluate(async id=>{const facts=(await AMG.Hechos.todos()).filter(h=>h.tipo==='cartera_cargo'&&h.datos.clienteId===id);const info=await (await fetch('/api/clientes/'+id+'/cartera')).json();return {facts,saldo:info.saldo};},id);}
async function demoContext(browser){
   const ctx=await browser.newContext({serviceWorkers:'block'});
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    const f=path.resolve(docs,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!f.startsWith(docs+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return route.fulfill({status:404,body:'synthetic missing static asset'});
    return route.fulfill({status:200,contentType:types[path.extname(f)]||'application/octet-stream',path:f});
   });
   return ctx;
}

for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test(name+' full unlicensed demo app: real mock backend, lost ACK reload, new equal credit',{timeout:120000},async()=>{
  const browser=await engine.launch({headless:true});
  try{
   const ctx=await demoContext(browser);
   const page=await ctx.newPage();
   page.on('pageerror',e=>console.log('DEMO pageerror:',String(e.message)));
   await page.goto(origin+'/index.html',{waitUntil:'load'});
   await ready(page);
   // Use canonical seed customer. A custom customer legitimately trips the
   // ownership guard on reload; never weaken that guard for a test.
   const id='c01';
   const baseline=await ledger(page,id);
   assert.ok(Number.isFinite(baseline.saldo),'canonical seed has readable ledger');
   await page.evaluate(id=>{const raw=fetch.bind(window);window.fetch=async(u,o)=>{const res=await raw(u,o);if(String(u)==='/api/clientes/'+id+'/fiar'&&o?.method==='POST'){window.__sent=JSON.parse(o.body);throw Error('synthetic lost ACK after actual local backend');}return res;};},id);
   await open(page,id);await fill(page);await page.locator('#pp-ok').click();
   await page.waitForFunction(()=>document.getElementById('pp-msg')?.textContent.includes('por confirmar'));
   const first=await ledger(page,id);
   assert.equal(first.facts.length,baseline.facts.length+1);
   assert.equal(Math.round(first.saldo*100),Math.round(baseline.saldo*100)-500);
   const added=first.facts.filter(h=>!baseline.facts.some(b=>b.id===h.id));
   assert.equal(added.length,1);assert.equal(added[0].datos.monto,5);
   const op=added[0].datos.opId;assert.match(op,/^customer-credit:/);
   assert.deepEqual(first.facts.filter(h=>h.id!==added[0].id),baseline.facts);
   await page.reload({waitUntil:'domcontentloaded'});await ready(page);
   await open(page,id);assert.equal(await page.locator('#pp-monto').inputValue(),'5');assert.equal(await page.locator('#pp-monto').isEditable(),false);
   await page.locator('#pp-ok').click();await page.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));
   const recovered=await ledger(page,id);assert.deepEqual(recovered,first,'same immutable ledger after replay');
   await open(page,id);await fill(page);await page.locator('#pp-ok').click();await page.waitForFunction(()=>!document.getElementById('pp-modal-fiar'));
   const second=await ledger(page,id);
   assert.equal(second.facts.length,baseline.facts.length+2);
   assert.equal(Math.round(second.saldo*100),Math.round(baseline.saldo*100)-1000);
   const newFacts=second.facts.filter(h=>!baseline.facts.some(b=>b.id===h.id));
   assert.equal(new Set(newFacts.map(h=>h.datos.opId)).size,2);
   assert.deepEqual(second.facts.find(h=>h.id===added[0].id),added[0]);
  }finally{await browser.close();}
 });

 test(name+' payment references preserve the payment method across tabs and reloads',{timeout:90000},async()=>{
  const browser=await engine.launch({headless:true});
  try {
   const ctx=await demoContext(browser);
   const first=await ctx.newPage(), second=await ctx.newPage();
   for(const page of [first,second]){
    await page.goto(origin+'/index.html');
    await ready(page);
   }
   const pay=(page,key,metodoPago,monto=10)=>page.evaluate(async body=>{
    const res=await fetch('/api/clientes/c01/abonar',{
     method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    return {status:res.status,id:(await res.json()).movimientoId};
   },{opId:'customer-payment:f04-synthetic-'+key,metodoPago,monto});
   // Simulate two first-use tabs that generated distinct local author IDs.
   // Hold the real digests until both tabs have read the same ledger tail.
   let release;
   const authors=[];
   const barrier=new Promise(resolve=>{release=resolve;});
   for(const [index,page] of [first,second].entries()){
    await page.exposeFunction('bothRead',author=>{
     authors.push(author);
     if(authors.length===2) release();
     return barrier;
    });
    await page.evaluate(index=>{
     const read=Storage.prototype.getItem;
     Storage.prototype.getItem=function(key){
      if(String(key).endsWith('f123_hechos_instancia')) return 'loc-test-'+index;
      return read.call(this,key);
     };
     const digest=crypto.subtle.digest.bind(crypto.subtle);
     crypto.subtle.digest=async (algorithm,data)=>{
      if(new TextDecoder().decode(data).includes('customer-payment:f04-synthetic-1')){
       crypto.subtle.digest=digest;
       await window.bothRead(JSON.parse(new TextDecoder().decode(data)).instanceId);
      }
      return digest(algorithm,data);
     };
    },index);
   }
   const [original,retry]=await Promise.all([pay(first,1,'efectivo'),pay(second,1,'efectivo')]);
   assert.deepEqual(authors.sort(),['loc-test-0','loc-test-1']);
   assert.equal(original.status,200);
   assert.ok(original.id);
   assert.deepEqual(retry,original);
   assert.equal((await pay(second,1,'transferencia')).status,409);
   assert.equal((await pay(first,1,'efectivo',11)).status,409);
   assert.equal((await pay(second,1)).status,409);
   const [cash,transfer]=await Promise.all([pay(first,2,'efectivo'),pay(second,3,'transferencia')]);
   const legacy=await pay(second,4);
   for(const receipt of [cash,transfer,legacy]){
    assert.equal(receipt.status,200);
    assert.ok(receipt.id);
   }
   await second.close();
   await first.reload();
   await ready(first);
   assert.deepEqual(await pay(first,4),legacy);
   assert.equal((await pay(first,4,'tarjeta')).status,409);
   assert.deepEqual(await pay(first,1,'efectivo'),original);
   assert.equal((await pay(first,3,'saldo_a_favor')).status,409);
   const result=await first.evaluate(async()=>{
    const facts=(await AMG.Hechos.todos()).filter(h=>h.tipo==='cartera_abono'&&h.datos.clienteId==='c01');
    const view=await (await fetch('/api/clientes/c01/cartera')).json();
    return {saldo:view.saldo,ok:view.integridad.ok,receipts:facts.map(h=>[h.id,h.datos.metodoPago||null,h.datos.monto])};
   });
   assert.equal(result.saldo,40);
   assert.equal(result.ok,true);
   assert.equal(new Set(result.receipts.map(r=>r[0])).size,4);
   assert.deepEqual(result.receipts.sort(),[
    [original.id,'efectivo',10],[cash.id,'efectivo',10],[transfer.id,'transferencia',10],[legacy.id,null,10]
   ].sort());
  } finally {await browser.close();}
 });
}

// Real demo PIN and rendered controls. Never substitute the role, invoke a
// modal directly or POST a payment from the test.
for (const engine of [chromium, webkit]) {
 test(engine.name()+' UI flow: customer card, partial transfer, reopen, cash settlement', {timeout:120000},async()=>{
  const browser=await engine.launch();
  try {
   const ctx=await demoContext(browser);
   let page,card,pay;
   async function reopen(){
    if(page)await page.close();
    page=await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.setViewportSize(engine===webkit ? {width:390,height:844} : {width:1280,height:800});
    card=page.locator('.cliente-card[data-cliente-id="c01"]');
    pay=card.locator('button[onclick^="ocPagarDeuda"]');
    await page.goto(origin+'/index.html');
    await customers();
   }
   const wallet=async()=>page.evaluate(async()=>{
    const res=await fetch('/api/clientes/c01/cartera');
    if(!res.ok)throw Error('Cartera HTTP '+res.status);
    return res.json();
   });
   async function customers(){
    await ready(page);
    assert.equal(await page.evaluate(()=>OCAuth.rolActual()),'dueno');
    await page.locator('button[data-vista="clientes"]').click();
    await card.waitFor();
   }
   async function collect(amount,method){
    await pay.click();
    const chip=page.locator('#pp-ab-consumos .pp-chip').filter({hasText:'Synthetic demo credit'});
    await chip.click();
    await page.locator('#pp-ab-monto').fill(amount);
    await page.locator('#pp-ab-metodos [data-mp="'+method+'"]').click();
    await page.locator('#pp-ab-ok').click();
    await page.locator('#pp-modal-abono').waitFor({state:'detached'});
    await reopen();
    return wallet();
   }
   await reopen();
   assert.equal((await wallet()).saldo,0);
   await card.locator('button[onclick^="fiarCliente"]').click();
   await page.waitForSelector('#pp-ok:enabled');
   await fill(page);
   await page.locator('#pp-ok').click();
   await page.locator('#pp-modal-fiar').waitFor({state:'detached'});
   await pay.waitFor();
   assert.equal((await wallet()).saldo,-5);
   const partial=await collect('2.35','transferencia');
   assert.equal(partial.saldo,-2.65);
   assert.equal(partial.consumosPendientes.length,1);
   assert.equal(partial.consumosPendientes[0].pendiente,2.65);
   await card.locator('#cartera-c01 > span').first().filter({hasText:/Deuda.*2[.,]65/}).waitFor();
   const paid=await collect('2.65','efectivo');
   assert.equal(paid.saldo,0);
   assert.deepEqual(paid.consumosPendientes,[]);
   assert.equal(paid.historial.length,3);
   assert.deepEqual(paid.historial.filter(m=>m.tipo==='abono').map(m=>[m.metodoPago,m.monto,m.sinAsignar]).sort(),
     [['efectivo',2.65,0],['transferencia',2.35,0]]);
   assert.equal(paid.historial.find(m=>m.tipo==='cargo').estado,'pagado');
   await card.locator('#cartera-c01 > span').first().filter({hasText:/Cuenta saldada.*0[.,]00/}).waitFor();
   assert.equal(await pay.count(),0);
  } finally {await browser.close();}
 });
}
