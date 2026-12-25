const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const path=require('node:path');
const file=name=>path.join(__dirname,'../docs',name);
const scripts=['estado-ab.min.js','estado-idb.min.js','core/payout-ledger.min.js','core/ledger.min.js','core/sales-audit.js','core/business-read-model.min.js','customer-profile.js','core/demo-huellas.min.js','mock-backend.min.js','hechos.min.js','cartera.min.js','plan-pagos.min.js','plan-pagos-ui.min.js'];
for(const engine of [chromium,webkit]) {
test(engine.name()+' credit receipts survive failed balance display, but never failed writes or conflicts',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!=='http://localhost')return r.abort();
    if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'});
    if(u.pathname==='/pago-intento-idb.mjs')return r.fulfill({contentType:'application/javascript',path:file('pago-intento-idb.mjs')});
    return r.abort();
  });
  async function boot(p) {
    await p.goto('http://localhost/');
    await p.evaluate(()=>{window.OCAuth={rolActual:()=>'admin',usuarioActual:()=>({nombre:'QA'})}});
    for(const s of scripts)await p.addScriptTag({path:file(s)});
  }
  const page=await context.newPage();
  page.setDefaultTimeout(4500);
  await boot(page);
  const log=await page.evaluate(async()=>{
    async function post(url,data,only=true){
      const headers={'Content-Type':'application/json'};
      if(only)headers['X-F123-Receipt']='only';
      const r=await fetch('/api/clientes/'+url,{method:'POST',headers,body:JSON.stringify(data)});
      return {status:r.status,...await r.json()};
    }
    await post('importar',{clientes:[{nombre:'QA'}]});
    const id=(await (await fetch('/api/clientes')).json()).find(c=>c.nombre==='QA').id;
    const api=(cmd,...args)=>post(id+'/'+cmd,...args);
    const c=AMG.Cartera, {saldoDeCliente,vistaCarteraSegunRol,registrarMovimiento}=c;
    const fail=()=>{throw Error('unavailable display')};
    const credit={monto:35,opId:'qa-credit-0001'},payment={monto:10,opId:'qa-payment-0001'};
    c.saldoDeCliente=fail;
    const a=await api('fiar',credit), b=await api('abonar',payment);
    const retry=await api('abonar',payment), legacy=await api('fiar',credit,false);
    c.saldoDeCliente=saldoDeCliente;
    const info=await c.saldoDeCliente(id);
    const facts=await AMG.Hechos.todos();
    const receipt=facts.find(f=>f.tipo==='cartera_abono');
    const parts={abonoId:receipt.id,partes:[{cargoKey:c.vistaCarteraSegunRol(info,'admin').consumosPendientes[0].cargoKey,monto:10}],opId:'qa-allocation-0001'};
    c.vistaCarteraSegunRol=fail;
    const assigned=await api('aplicar',parts);
    c.saldoDeCliente=async()=>({aplicacionesAceptadas:[]});
    const conflict=await api('aplicar',parts);
    c.saldoDeCliente=saldoDeCliente;
    c.vistaCarteraSegunRol=vistaCarteraSegunRol;
    c.registrarMovimiento=async()=>({id:'  '});
    const invalid=await api('abonar',{monto:15,opId:'qa-missing-id'});
    c.registrarMovimiento=registrarMovimiento;
    abonarCliente(id,'QA');
    return {a,b,retry,legacy,assigned,conflict,invalid,balance:info.saldo,n:facts.length,id};
  });
  assert.deepEqual([log.balance,log.n],[-25,2]);
  assert.deepEqual([log.a.status,log.b.status,log.assigned.status],[200,200,200]);
  assert.ok(log.a.movimientoId && log.b.movimientoId && log.assigned.aplicacionId);
  assert.equal(log.retry.movimientoId,log.b.movimientoId);
  assert.equal(log.legacy.saldoProvisional,true);
  assert.equal(log.legacy.saldo,undefined);
  assert.equal(log.conflict.status,409);
  assert.equal(log.invalid.status,503);
  await page.locator('.pp-chip[data-k]').first().click();
  await page.evaluate(()=>{AMG.Cartera.vistaCarteraSegunRol=()=>{throw Error('display failure')}});
  await page.locator('#pp-ab-ok').click();
  await page.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
  await boot(page);
  const final=await page.evaluate(async id=>{
    const rows=await AMG.Hechos.todos();
    return [(await AMG.Cartera.saldoDeCliente(id)).saldo,rows.filter(x=>x.tipo==='cartera_abono').length,rows.filter(x=>x.tipo==='cartera_aplicacion').length];
  },log.id);
  assert.deepEqual(final,[0,2,2]);
});
}
