'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const {chromium,webkit}=createRequire(path.join(root,'package.json'))('playwright');
const read=name=>fs.readFileSync(path.join(root,'docs',name),'utf8');
const origin='https://credit-custody.synthetic.test';
const instance='synthetic-credit-ledger-device';
async function boot(ctx){
 const p=await ctx.newPage();
 await p.route('**/*',r=>{
  const u=r.request().url();
  if(u===origin||u===origin+'/')return r.fulfill({contentType:'text/html',body:'<!doctype html><html><head><title>Native ledger</title></head><body></body></html>'});
  if(u===origin+'/pago-intento-idb.mjs')return r.fulfill({contentType:'text/javascript',body:read('pago-intento-idb.mjs')});
  return r.abort();
 });
 await p.goto(origin);
 await p.evaluate(inst=>{
  localStorage.setItem('f123_hechos_migrado_v1','1');
  localStorage.setItem('f123_owned',JSON.stringify({licenseCode:'F123-SYNTHETIC-CREDIT-LEDGER',instanceId:inst}));
  window.OCTienda={cuadernoId:()=>inst,licenciaActual:()=>'F123-SYNTHETIC-CREDIT-LEDGER'};
  window.OCAuth={rolActual:()=>'dueno',usuarioActual:()=>({id:'synthetic-owner',nombre:'Synthetic Owner'})};
  window.OCI18n={locale:()=>'es-EC'};
  window.__calls=[];
  window.fetch=async(url,opts={})=>{
   if(String(url).endsWith('/api/clientes/c1/fiar')){
    const body=JSON.parse(opts.body);
    window.__calls.push(body);
    const r=await AMG.Cartera.registrarMovimiento('c1','cargo',body.monto,body.motivo||'',{opId:body.opId});
    if(window.__loseAck){window.__loseAck=false;return new Response(JSON.stringify({error:'synthetic response lost after real ledger commit'}),{status:503});}
    return new Response(JSON.stringify({opId:body.opId,movimientoId:r.id}),{status:200});
   }
   return new Response(JSON.stringify({}),{status:200});
  };
 },instance);
 for(const name of ['hechos.js','cartera.min.js','plan-pagos.min.js','plan-pagos-ui.min.js'])await p.addScriptTag({content:read(name)});
 await p.waitForFunction(()=>typeof fiarCliente==='function');
 return p;
}
async function open(p){await p.evaluate(()=>fiarCliente('c1','Synthetic customer'));await p.waitForFunction(()=>document.getElementById('pp-ok')&&!document.getElementById('pp-ok').disabled);}
async function fill(p){await p.locator('#pp-monto').fill('5');await p.locator('#pp-motivo').fill('Synthetic credit');}
async function finish(p){await p.waitForFunction(()=>!document.getElementById('pp-modal-fiar')||/No se envió|por confirmar|Fiado confirmado/.test(document.getElementById('pp-msg')?.textContent||''));}
async function click(p){await p.locator('#pp-ok').click();await finish(p);}
async function facts(p){return p.evaluate(async()=>{const todos=await AMG.Hechos.todos();const cargos=todos.filter(h=>h.tipo==='cartera_cargo'&&h.datos.clienteId==='c1');const projection=await AMG.Cartera.saldoDeCliente('c1');return {cargos,saldo:projection.saldo};});}
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test(name+' compiled UI + real ledger: abort, ACK loss, concurrent resume, legitimate new credit',{timeout:120000},async()=>{
  const browser=await engine.launch();
  try{
   const ctx=await browser.newContext();
   const a=await boot(ctx);
   await open(a);await fill(a);
   await a.evaluate(()=>{const raw=IDBObjectStore.prototype.add;window.__rawAdd=raw;IDBObjectStore.prototype.add=function(...args){const r=raw.apply(this,args);if(args[0]?.value?.opId?.startsWith('customer-credit:'))this.transaction.abort();return r;};});
   await click(a);
   assert.equal((await a.evaluate(()=>__calls)).length,0);
   assert.equal((await facts(a)).cargos.length,0);
   await a.evaluate(()=>{IDBObjectStore.prototype.add=window.__rawAdd;});
   await a.locator('#pp-cancel').click();
   await open(a);await fill(a);
   await a.evaluate(()=>window.__loseAck=true);
   await click(a);
   const first=await facts(a);
   assert.equal(first.cargos.length,1);
   assert.equal(first.saldo,-5);
   const op=first.cargos[0].datos.opId;
   assert.match(op,/^customer-credit:/);
   assert.match(await a.locator('#pp-msg').textContent(),/por confirmar/);
   await a.close();
   const b=await boot(ctx),c=await boot(ctx);
   await Promise.all([open(b),open(c)]);
   for(const p of [b,c]){
    assert.equal(await p.locator('#pp-monto').inputValue(),'5');
    assert.equal(await p.locator('#pp-monto').isEditable(),false);
   }
   await Promise.all([click(b),click(c)]);
   const after=await facts(b);
   assert.equal(after.cargos.length,1,'real ledger must contain one immutable charge');
   assert.equal(after.saldo,-5);
   assert.equal(after.cargos[0].datos.opId,op);
   assert.equal(after.cargos[0].id,first.cargos[0].id);
   assert.equal(after.cargos[0].hash,first.cargos[0].hash);
   const calls=(await b.evaluate(()=>__calls)).concat(await c.evaluate(()=>__calls));
   assert.ok(calls.length>=1&&calls.length<=2);
   assert.ok(calls.every(x=>x.opId===op),'only original opId may be resumed');
   for(const p of [b,c])if(await p.locator('#pp-modal-fiar').count())await p.locator('#pp-cancel').click();
   await open(b);assert.equal(await b.locator('#pp-monto').isEditable(),true);await fill(b);await click(b);
   const second=await facts(b);
   assert.equal(second.cargos.length,2);
   assert.equal(second.saldo,-10);
   assert.equal(new Set(second.cargos.map(h=>h.datos.opId)).size,2);
   assert.ok(second.cargos.some(h=>h.id===first.cargos[0].id&&h.hash===first.cargos[0].hash));
  }finally{await browser.close();}
 });
}

for (const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]) {
 test(name+' recovery includes interim payments and freezes original terms',async()=>{
  const browser=await engine.launch();
  try {
   const ctx=await browser.newContext({viewport:{width:320,height:580}});
   const a=await boot(ctx);
   await open(a);
   await a.locator('#pp-monto').fill('100');
   await a.locator('#pp-conplan').check();
   await a.locator('#pp-desde').fill('2020-01-31');
   await a.evaluate(()=>window.__loseAck=true);
   await click(a);
   const frozen=await a.locator('#pp-desde').isDisabled();
   await a.evaluate(()=>AMG.Cartera.registrarMovimiento('c1','abono',40,'Transfer',{opId:'customer-payment:synthetic-transfer',metodoPago:'transferencia'}));
   await a.close();
   const b=await boot(ctx);
   await open(b);
   await click(b);
   const result=await b.evaluate(()=>AMG.PlanPagos.estadoDelPlan('c1',new Date(2028,0,1)));
   assert.equal((await facts(b)).saldo,-60);
   assert.equal(result.abonadoDesdeElPlan,40);
   assert.equal(result.pendienteVencido,60);
   assert.equal(frozen,true);
  } finally {await browser.close();}
 });
}

for (const engine of [chromium, webkit]) {
 for (const credit of [true, false]) {
  const id = credit ? 'fiar' : 'abono';
  test(engine.name()+' keyboard focus stays in '+id+' and returns to its trigger', async () => {
   const browser = await engine.launch();
   try {
    const page = await boot(await browser.newContext());
    await page.evaluate(credit => {
     const trigger = document.createElement('button');
     trigger.id = 'trigger';
     trigger.textContent = 'Open';
     trigger.onclick = () => (credit ? fiarCliente : abonarCliente)('c1','Cliente QA');
     document.body.appendChild(trigger);
    }, credit);
    const trigger = page.locator('#trigger');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const modal = page.locator('#pp-modal-'+id);
    const cancel = modal.locator(credit ? '#pp-cancel' : '#pp-ab-cancel');
    await cancel.waitFor({timeout:3000});
    assert.equal(await modal.locator('[role=dialog]').getAttribute('aria-modal'),'true');
    assert.ok(await modal.evaluate(el => el.contains(document.activeElement)), 'initial focus');
    if (credit) {
     await page.keyboard.press('Tab');
     assert.equal(await page.evaluate(()=>document.activeElement.id),'pp-motivo');
     await page.keyboard.press('Tab');
     assert.equal(await page.evaluate(()=>document.activeElement.id),'pp-conplan');
    } else {
     await page.waitForFunction(()=>!document.getElementById('pp-ab-ok').disabled);
     await page.keyboard.press('Enter');
     assert.match(await modal.locator('#pp-ab-msg').textContent(), /válido/);
     assert.equal(await modal.locator('#pp-ab-ok').textContent(), 'Registrar abono');
     const group = modal.getByRole('group',{name:'Medio de pago'});
     for(const method of ['efectivo','transferencia','tarjeta']){
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.mp),method);
     }
     await page.keyboard.press('Space');
     assert.equal(await group.getByRole('button',{pressed:true}).textContent(),'Tarjeta');
    }
    const active = () => modal.evaluate(el => el.contains(document.activeElement));
    assert.ok(await active(), 'initial focus');
    await cancel.focus();
    await page.keyboard.press('Tab');
    assert.ok(await active(), 'Tab after last control');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await cancel.evaluate(el => el === document.activeElement), 'reverse wrap');
    await page.keyboard.press('Escape');
    assert.equal(await modal.count(),0);
    assert.ok(await trigger.evaluate(el => el === document.activeElement), 'restore trigger');
    await page.keyboard.press('Enter');
    await cancel.focus();
    await page.keyboard.press('Enter');
    assert.ok(await trigger.evaluate(el => el === document.activeElement), 'cancel restores trigger');
    assert.equal(await page.evaluate(async () => (await AMG.Hechos.todos()).length),0);
   } finally { await browser.close(); }
  });
 }
}

for (const engine of [chromium, webkit]) {
 test(engine.name()+' concurrent payment reversals commit once and reject a competing reference', async () => {
  const browser = await engine.launch();
  try {
   for (const same of [true, false]) {
    const ctx = await browser.newContext();
    const page = await boot(ctx);
    const result = await page.evaluate(async same => {
     const api = AMG.Cartera;
     await api.registrarMovimiento('c1','cargo',100,'QA',{opId:'customer-credit:synthetic-1000'});
     const ref = 'customer-payment:synthetic-0001';
     const payment = await api.registrarMovimiento('c1','abono',20,'QA',{opId:ref,metodoPago:'efectivo'});
     const undo = (opId,reason='QA') => api.revertirAbono('c1',payment.id,reason,{opId});
     const key = 'reverso-abono:synthetic-0001';
     const responses = await Promise.allSettled([undo(key),undo(same ? key : key+'x')]);
     const retries = await Promise.allSettled([undo(key,'otro motivo'),undo(key+'y')]);
     return {
      ids: responses.filter(r=>r.status==='fulfilled').map(r=>r.value.id),
      errors: responses.filter(r=>r.status==='rejected').map(r=>r.reason.status),
      retries: retries.map(r=>r.reason?.status)
     };
    },same);
    await page.close();
    const reopened = await boot(ctx);
    const stored = await reopened.evaluate(async()=>{
     const facts = await AMG.Hechos.todos();
     const info = await AMG.Cartera.saldoDeCliente('c1',[]);
     return {ids:facts.filter(h=>h.tipo==='cartera_reverso_abono').map(h=>h.id),
      balance:info.saldo, provisional:info.saldoProvisional, valid:info.integridad.ok};
    });
    assert.equal(stored.ids.length,1);
    assert.deepEqual(result.ids,same?[stored.ids[0],stored.ids[0]]:stored.ids);
    assert.deepEqual(result.errors,same?[]:[409]);
    assert.deepEqual(result.retries,[409,409]);
    assert.equal(stored.balance,-100);
    assert.equal(stored.provisional,false);
    assert.equal(stored.valid,true);
    await ctx.close();
   }
  } finally { await browser.close(); }
 });
}

for (const engine of [chromium, webkit]) {
 test(engine.name()+' reversal rejects expired authority and converges across two tabs', async () => {
  const browser=await engine.launch();
  try {
   const ctx=await browser.newContext();
   const a=await boot(ctx), b=await boot(ctx);
   const id=await a.evaluate(async()=>{
    const api=AMG.Cartera;
    await api.registrarMovimiento('c1','cargo',100,'QA',{opId:'customer-credit:synthetic-1000'});
    const p=await api.registrarMovimiento('c1','abono',20,'QA',{opId:'customer-payment:synthetic-0001',metodoPago:'efectivo'});
    return p.id;
   });
   const expired=await a.evaluate(async id=>{
    const undo=AMG.Cartera.revertirAbono('c1',id,'QA',{opId:'reverso-abono:expired'});
    window.OC_AUTH_SESSION_EPOCH=1;
    return undo.then(()=>0,e=>e.status);
   },id);
   assert.equal(expired,409);
   const result=await Promise.all([a,b].map((page,i)=>page.evaluate(async({id,i})=>{
    try {
     const rev=await AMG.Cartera.revertirAbono('c1',id,'QA',{opId:'reverso-abono:tab-'+i});
     return rev.id ? 200 : 0;
    } catch(e){return e.status;}
   },{id,i})));
   assert.deepEqual(result.sort(),[200,409]);
   const reopened=await boot(ctx);
   assert.deepEqual(await reopened.evaluate(async()=>{
    const info=await AMG.Cartera.saldoDeCliente('c1',[]);
    const facts=await AMG.Hechos.todos();
    return [info.saldo,info.integridad.ok,facts.filter(h=>h.tipo==='cartera_reverso_abono').length];
   }),[-100,true,1]);
  } finally { await browser.close(); }
 });
}
