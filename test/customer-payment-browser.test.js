const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium,webkit}=require('playwright');
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])for(const lang of ['en','es']){
 test(`customer payment holds submit and recovers lost response after reload (${name}, ${lang})`,async()=>{
  const web=await engine.launch({headless:true});
  try{
   const page=await web.newPage();await page.goto(pathToFileURL(path.resolve(__dirname,'../docs/index.html')).href,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.AMG&&AMG.Hechos&&window.abonarCliente&&window.OCI18n);
   if(process.env.F123_PAYMENT_BASELINE)await page.addScriptTag({content:fs.readFileSync(path.join(process.env.F123_PAYMENT_BASELINE,'plan-pagos-ui.js'),'utf8')});
   const id=await page.evaluate(async lang=>{
    OCAuth.rolActual=()=> 'dueno';OCI18n.setLang(lang);document.getElementById('oc-gate')?.remove();
    const c=await (await fetch('/api/clientes',{method:'POST',body:JSON.stringify({nombre:'Synthetic payment fixture'})})).json();
    await fetch('/api/clientes/'+c.id+'/fiar',{method:'POST',body:JSON.stringify({monto:15})});
    const orig=window.fetch;
    window.fetch=async(u,o)=>{
     const result=await orig(u,o);
     if(String(u)==='/api/clientes/'+c.id+'/cartera'&&(!o||!o.method)){
      const cartera=await result.json();
      cartera.consumosPendientes=[
       {cargoKey:'cargo:one',motivo:'First purchase',monto:9.50,pendiente:9.50,estado:'pendiente'},
       {cargoKey:'cargo:partial',motivo:'Partial purchase',monto:7,pendiente:4.25,estado:'parcial'},
       {cargoKey:'cargo:two',motivo:'Second purchase',monto:1.25,pendiente:1.25,estado:'pendiente'}
      ];
      return new Response(JSON.stringify(cartera),{status:result.status,headers:{'Content-Type':'application/json'}});
     }
     if(String(u).endsWith('/abonar')&&o&&o.method==='POST'){
      window.__paymentBody=JSON.parse(o.body);
      await new Promise(r=>{window.__releasePayment=r});
      throw Error('synthetic lost response');
     }
     return result;
    };
    AMG.PlanPagos={...AMG.PlanPagos,estadoDelPlan:async()=>({hayPlan:true,diferencia:0,montoCuota:5})};
    abonarCliente(c.id,'Synthetic <em>payment</em> & fixture');return c.id;
   },lang);
   const title=page.locator('#pp-modal-abono h3');
   const prefix=lang==='es'?'Registrar abono':'Record a payment';
   assert.equal(await title.textContent(),prefix+' — Synthetic <em>payment</em> & fixture');
   assert.equal(await title.locator('em').count(),0,'the customer name is text');
   const amount=page.locator('#pp-ab-monto');
   const summary=page.locator('#pp-ab-partial-hint');
   const chips=page.locator('#pp-ab-consumos .pp-chip');
   const partial=chips.filter({hasText:'Partial purchase'});
   const first=chips.filter({hasText:'First purchase'});
   await partial.waitFor({state:'visible'});
   const amounts=page.locator('#pp-ab-atajos button');
   await amounts.last().waitFor({state:'visible'});
   // Measure the shipped cascade. Global button rules can leave an invisible
   // label after selecting a different tender, even with a correct aria state.
   const tenders=page.locator('#pp-ab-metodos button');
   for(const method of ['transferencia','tarjeta','efectivo']){
    await page.locator('[data-mp="'+method+'"]').click();
    const rendered=await tenders.evaluateAll(items=>items.map(el=>{
     const css=getComputedStyle(el);
     return {method:el.dataset.mp,on:el.getAttribute('aria-pressed'),
      ink:css.webkitTextFillColor||css.color,background:css.backgroundColor};
    }));
    assert.equal(rendered.length,3);
    for(const chip of rendered){
     assert.equal(chip.on,String(chip.method===method));
     assert.notEqual(chip.ink,chip.background,'visible payment method '+chip.method);
    }
   }
   const labels=await amounts.allTextContents();
   assert.match(labels[0],lang==='es'?/Pagar todo.*15[.,]00/:/Pay full.*15[.,]00/);
   assert.match(labels[1],lang==='es'?/1 cuota.*5[.,]00/:/1 installment.*5[.,]00/);
   assert.ok((await amounts.last().boundingBox()).height>=44);
   await amounts.first().click();assert.equal(await amount.inputValue(),'15.00');
   await amounts.last().click();assert.equal(await amount.inputValue(),'5.00');
   assert.equal(await page.evaluate(()=>window.__paymentBody),undefined);
   await amount.fill('');
   assert.deepEqual(await chips.evaluateAll(items=>items.map(el=>el.dataset.k)),['cargo:partial','cargo:one','cargo:two']);
   await partial.click();
   assert.equal(await amount.inputValue(),'4.25');
   await amount.fill('5');
   assert.match(await summary.textContent(),lang==='es'?/supera lo seleccionado/:/exceeds the selection/);
   await page.locator('#pp-ab-ok').click();
   const excess=page.locator('#pp-ab-exceso-acciones button');
   assert.match(await excess.last().textContent(),/0[.,]75/);
   await first.click();
   assert.equal(await excess.count(),0,'changing purchases invalidates the old split');
   assert.equal(await page.locator('#pp-ab-msg').textContent(),'');
   assert.equal(await amount.inputValue(),'5');
   await first.click();
   await page.locator('#pp-ab-ok').click();
   await excess.first().click();
   assert.equal(await amount.inputValue(),'4.25');
   assert.equal(await excess.count(),0);
   await amount.fill('');
   await first.click();
   assert.equal(await amount.inputValue(),'13.75');
   assert.match(await summary.textContent(),lang==='es'?/seleccionado.*a pagar/:/selected.*to pay/);
   assert.equal(await page.evaluate(()=>window.__paymentBody),undefined);
   await partial.click();await first.click();
   await amount.fill('15');await page.locator('#pp-ab-ok').click();
   await page.waitForFunction(()=>typeof window.__releasePayment==='function');
   await new Promise(r=>setTimeout(r,1200));
   assert.equal(await page.locator('#pp-ab-ok').isDisabled(),true,'submit remains locked while the payment is pending');
   assert.ok(await page.evaluate(()=>window.__paymentBody.opId),'an intention key travels to the durable receipt');
   await page.evaluate(()=>window.__releasePayment());
   await page.waitForFunction(()=>document.getElementById('pp-ab-msg').textContent.length>0);
   const facts=await page.evaluate(()=>AMG.Hechos.todos());assert.equal(facts.filter(h=>h.tipo==='cartera_abono').length,1);
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.abonarCliente&&window.AMG&&AMG.Hechos);
   await page.evaluate(({id,lang})=>{OCAuth.rolActual=()=> 'dueno';OCI18n.setLang(lang);document.getElementById('oc-gate')?.remove();abonarCliente(id,'Synthetic payment fixture');},{id,lang});
   await page.waitForFunction(()=>document.getElementById('pp-ab-monto').value==='15.00');
   await page.locator('#pp-ab-ok').click();await page.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
   const final=await page.evaluate(async id=>({info:await (await fetch('/api/clientes/'+id+'/cartera')).json(),facts:await AMG.Hechos.todos()}),id);
   assert.equal(final.info.saldo,0);assert.equal(final.facts.filter(h=>h.tipo==='cartera_abono').length,1);
   assert.equal(final.info.integridad.ok,true);assert.deepEqual(final.facts,facts,'confirmation retry preserves the exact original receipts');
   await page.evaluate(async id=>{await cargarClientes();await pintarSaldoCartera(id);},id);
   assert.match(await page.locator('#cartera-'+id).innerText(),lang==='es'?/Cuenta saldada/:/Account settled/);
   assert.match(await page.locator('#cartera-'+id).innerText(),/15\.00/);
  }finally{await web.close();}
 });
}
