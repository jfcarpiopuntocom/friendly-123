const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const path=require('node:path');
const file=name=>path.join(__dirname,'../docs',name);
const scripts=['estado-ab.min.js','estado-idb.min.js','core/payout-ledger.min.js','core/ledger.min.js','core/sales-audit.js','core/business-read-model.min.js','customer-profile.js','core/demo-huellas.min.js','mock-backend.min.js','hechos.min.js','cartera.min.js','plan-pagos.min.js','plan-pagos-ui.min.js'];
for(const engine of [chromium,webkit]) {
test(engine.name()+' new credit sale and two-purchase payment survive stale local counter and reload',async t=>{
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
  const result=await page.evaluate(async()=>{
    const api=async(u,data)=>{
      const res=await fetch('/api/'+u,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
      const j=await res.json(); if(!res.ok)throw Error(u+': '+j.error);return j;
    };
    await api('clientes/importar',{clientes:[{nombre:'QA'}]});
    const id=(await api('clientes')).find(c=>c.nombre==='QA').id;
    const cl='clientes/'+id+'/';
    await api(cl+'fiar',{monto:108,motivo:'QA'});
    const old=(await AMG.Hechos.todos())[0],meta=AMG.Hechos.meta();
    meta.contador+=2;
    localStorage.setItem('f123_hechos_meta_v1',JSON.stringify(meta));
    const prod=(await api('productos')).find(x=>x.stockActual>1&&x.tipoProducto==='normal');
    const sale=await api('productos/'+prod.id+'/venta',{cantidad:1,clienteId:id,info:{formaPago:'fiado',fiadoAtomico:true,precioOverride:3},modoComision:'counter'});
    const debt={monto:3,ventaId:sale.ventaId,motivo:'Sale on credit: QA'};
    const a=await api(cl+'fiar',debt), b=await api(cl+'fiar',debt);
    abonarCliente(id,'QA');
    return {id,old,stock:prod.stockActual,after:sale.producto.stockActual,saldos:[a.saldo,b.saldo],ids:[a.movimientoId,b.movimientoId]};
  });
  assert.deepEqual(result.saldos,[-111,-111]);
  assert.equal(result.stock-1,result.after);
  assert.ok(result.ids[0]);assert.equal(result.ids[0],result.ids[1]);
  const chips=page.locator('.pp-chip[data-k]');
  await chips.first().click();await chips.last().click();
  assert.equal(await page.locator('#pp-ab-monto').inputValue(),'111.00');
  await page.locator('#pp-ab-ok').click();
  await page.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
  const second=await context.newPage();await boot(second);
  await boot(page);
  const summary=await page.evaluate(async id=>{
    const rows=await AMG.Hechos.todos();
    const info=await AMG.Cartera.saldoDeCliente(id);
    return {rows,balance:info.saldo,valid:info.integridad.ok,writer:AMG.Hechos.instanceId()};
  },result.id);
  assert.equal(summary.balance,0);assert.equal(summary.valid,true);
  assert.deepEqual(summary.rows.find(r=>r.id===result.old.id),result.old);
  assert.equal(summary.rows.filter(r=>r.tipo==='cartera_abono').length,1);
  assert.equal(summary.rows.filter(r=>r.tipo==='cartera_aplicacion').length,1);
  assert.notEqual(summary.writer,result.old.instanceId);
  const post=id=>AMG.Cartera.registrarMovimiento(id,'abono',2,'test',{opId:'customer-payment:concurrent-123'});
  const rs=await Promise.all([page.evaluate(post,result.id),second.evaluate(post,result.id)]);
  assert.equal(rs[0].id,rs[1].id);
  assert.equal(await page.evaluate(async()=> (await AMG.Hechos.todos()).filter(h=>h.tipo==='cartera_abono').length),2);
});
test(engine.name()+' two tabs opening a new ledger stream cannot post two charges for the same sale',async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const ctx=await browser.newContext();
  await ctx.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  const pages=await Promise.all([ctx.newPage(),ctx.newPage()]);
  for(const p of pages){
    await p.goto('http://localhost/');
    for(const s of ['hechos.min.js','cartera.min.js'])await p.addScriptTag({path:file(s)});
  }
  await pages[0].evaluate(()=>{
    localStorage.setItem('f123_hechos_meta_v1',JSON.stringify({instanceId:AMG.Hechos.instanceId(),contador:3}));
  });
  // Force both tabs past their initial receipt lookup before either can commit.
  let ready=0,release;
  const gate=new Promise(r=>{release=r});
  await ctx.exposeFunction('bothRead',()=>{if(++ready===2)release();return gate});
  const ids=await Promise.all(pages.map(p=>p.evaluate(async()=>{
    const before=AMG.Hechos.registrar;
    AMG.Hechos.registrar=async(...args)=>{await bothRead();return before(...args)};
    const r=await AMG.Cartera.registrarMovimiento('qa','cargo',5,'qa',{ventaId:'unique-sale'});
    return r.id;
  })));
  assert.equal(ids[0],ids[1]);
  assert.equal(await pages[0].evaluate(async()=> (await AMG.Hechos.todos()).length),1);
});
}
