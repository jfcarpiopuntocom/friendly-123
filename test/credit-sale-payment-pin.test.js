'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {startServer,openDevice}=require('./helpers/e2e-app.cjs');

for(const engine of [chromium,webkit]) for(const mode of ['normal','secondary failure','wrong amount']) test(mode+' '+engine.name()+' owned notebook: two credit sales, one payment and reopening',{timeout:90000},async t=>{
 const {srv,base}=await startServer();
 t.after(()=>srv.close());
 const browser=await engine.launch();
 t.after(()=>browser.close());
 const {page:p}=await openDevice(browser,base,{prePin:true});
 p.setDefaultTimeout(18000);
 await p.evaluate(async()=>{
  await OCSecure.guardarSecreto('641',['260'],'357','');
  OCI18n.setLang('es');
 });
 async function login(){
  await p.waitForSelector('#oc-pad',{state:'attached'});
  if(await p.locator('#oc-gate').isVisible())for(const d of '641')await p.locator('#oc-pad button[data-d="'+d+'"]').click();
  await p.waitForFunction(()=>OCAuth.rolActual()==='dueno'&&window.__ocPostPinListo);
  assert.equal(await p.evaluate(()=>OCAuth.esDemo()),false);
  if(await p.locator('#am-welcome.abierto').isVisible())await p.locator('#am-welcome-ok').click();
  if(await p.locator('#am-welcome-reminder.abierto').isVisible()){
   await p.locator('#am-rec-check').check();
   await p.locator('#am-rec-continuar').click();
  }
 }
 await login();
 const {item,id}=await p.evaluate(async()=>{
  async function add(path,data){
   const r=await fetch('/api/'+path,{method:'POST',body:JSON.stringify(data)});
   if(!r.ok)throw Error(await r.text());
   return (await r.json()).id;
  }
  const id=await add('clientes',{nombre:'Synthetic customer'});
  const item=await add('productos',{nombre:'Synthetic item',barcode:'SYN-PAYMENT-001',precio:3,costo:1,stockInicial:2});
  return {id,item};
 });
 await p.locator('button[data-vista="escanear"]').click();
 const degraded=mode!=='normal';
 if(mode==='wrong amount')await p.evaluate(()=>{
  const original=window.fetch;
  window.fetch=async(url,opts)=>{
   const r=await original(url,opts);
   if(!String(url).endsWith('/cartera')||!window.failures)return r;
   const v=await r.json();
   for(const c of v.consumosPendientes)c.monto+=0.01;
   window.changed=true;
   return new Response(JSON.stringify(v));
  };
 });
 if(degraded)await p.evaluate(()=>{
  const register=AMG.Cartera.registrarMovimiento;
  window.failures=0;
  AMG.Cartera.registrarMovimiento=async function(...args){
   if(args[1]==='cargo'&&args[4]?.ventaId){window.failures++;throw Error('Synthetic secondary failure');}
   return register.apply(this,args);
  };
 });
 for(const amount of [108,3]){
  await p.locator('[data-vender-tile="'+item+'"]').click();
  await p.locator('#vi-cliente').selectOption(id);
  await p.locator('#vi-fiado').check();
  if(amount===108){
   await p.locator('#vi-precio-toggle').click();
   await p.locator('#vi-precio-override').fill(String(amount));
  }
  await p.locator('#vi-confirmar').click();
  await p.locator('#vi-cliente').waitFor({state:'detached'});
  if(degraded){
   await p.waitForFunction(()=>!_ventasEnCurso.size);
   assert.equal(await p.evaluate(()=>window.failures),amount===108?1:2);
   if(mode==='wrong amount'){
    assert.equal(await p.evaluate(()=>window.changed),true);
    assert.equal(await p.locator('#oc-fiado-aviso').count(),1);
    return;
   }
   assert.equal(await p.locator('#oc-fiado-aviso').count(),0);
  }else await p.waitForFunction(async ([id,n])=>(await AMG.Hechos.todos()).filter(h=>h.tipo==='cartera_cargo'&&h.datos.clienteId===id).length===n,[id,amount===108?1:2]);
 }
 await p.locator('button[data-vista="clientes"]').click();
 const card=p.locator('.cliente-card[data-cliente-id="'+id+'"]');
 await card.locator('button[onclick^="ocPagarDeuda"]').click();
 const chips=p.locator('#pp-ab-consumos .pp-chip');
 await chips.first().click();await chips.last().click();
 assert.equal(await chips.count(),2);
 assert.equal(Number(await p.locator('#pp-ab-monto').inputValue()),111);
 await p.locator('#pp-ab-ok').click();
 await p.locator('#pp-modal-abono').waitFor({state:'detached'});
 await p.reload();await login();
 await p.locator('button[data-vista="clientes"]').click();
 await card.locator('[id^="cartera-"] > span').first().filter({hasText:/Cuenta saldada.*0[.,]00/}).waitFor();
 const info=await p.evaluate(async id=>(await fetch('/api/clientes/'+id+'/cartera')).json(),id);
 const state=await p.evaluate(async item=>{
  const product=await (await fetch('/api/productos/'+item)).json();
  const sales=await (await fetch('/api/ventas/todas')).json();
  return {stock:product.stockActual,ids:sales.filter(s=>s.productoId===item).map(s=>s.id)};
 },item);
 assert.equal(state.stock,0);
 assert.deepEqual(info.historial.filter(m=>m.tipo==='cargo').map(m=>m.monto).sort((a,b)=>a-b),[3,108]);
 assert.equal(new Set(state.ids).size,2);
 assert.deepEqual(info.historial.filter(m=>m.tipo==='cargo').map(m=>m.ventaId).sort(),state.ids.sort());
 assert.equal(info.saldo,0);assert.equal(info.historial.length,3);
 assert.equal(info.historial.filter(x=>x.tipo==='cargo'&&x.estado==='pagado').length,2);
 assert.equal(info.historial.filter(x=>x.tipo==='abono'&&x.monto===111).length,1);
});
