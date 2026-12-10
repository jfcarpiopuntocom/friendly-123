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
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test(name+' full unlicensed demo app: real mock backend, lost ACK reload, new equal credit',{timeout:120000},async()=>{
  const browser=await engine.launch({headless:true});
  try{
   const ctx=await browser.newContext({serviceWorkers:'block'});
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    const f=path.resolve(docs,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!f.startsWith(docs+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return route.fulfill({status:404,body:'synthetic missing static asset'});
    return route.fulfill({status:200,contentType:types[path.extname(f)]||'application/octet-stream',path:f});
   });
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
}
