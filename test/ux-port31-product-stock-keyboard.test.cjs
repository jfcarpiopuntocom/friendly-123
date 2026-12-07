'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const {chromium,webkit}=require('playwright');

const source=fs.readFileSync('src/app/app-inline-01.js','utf8');
function cut(a,z,from=0){
  const start=source.indexOf(a,from),end=source.indexOf(z,start+a.length);
  assert.ok(start>=0&&end>start,[a,z].join(' / '));
  return source.slice(start,end);
}
const productKeys=cut('function activarTecladoProducto(','function mostrarFormNuevoProducto(');
const stockDialog=cut('function pedirCantidadStock(){','function pedirMotivoAjuste');
const expense=cut('async function registrarGasto(){','function fechaGastoVisible(');
const saleStart=source.indexOf('async function abrirPanelVentaInfo(');
const saleKeys=cut('  const cantidad = caja.querySelector("#vi-cantidad");','  const selCli =',saleStart);
const courtesyWiring=cut('  const chkCort = document.getElementById("vi-cortesia");','  // HOTFIX Belén',saleStart);
const taxWiring=cut('  { const cc = document.getElementById("vi-cortesia");','  _viPintarImpuesto =',saleStart);
const price=cut('  const pintarImpuestoVenta = () =>','  fetch(`${API}/config/impuesto`)',saleStart);

for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
  test('Product keyboard, stock shortcuts and the sale total use the existing actions ('+name+')',async()=>{
    const browser=await engine.launch({headless:true,timeout:8500});
    try{
      const page=await browser.newPage({viewport:{width:320,height:610}});
      page.setDefaultTimeout(3500);
      const html='<div id="modalFicha"><button id="cerrarModalFicha">Close</button><main id="panel"><div class="ficha-producto"><input id="np-barcode" type="text"><input id="np-nombre" type="text"><button type="button" id="save">Save</button></div></main></div>';
      await page.setContent(html);
      await page.addScriptTag({content:productKeys+stockDialog+';window.t=k=>k;'});
      await page.evaluate(()=>{
        window.actions={save:0,close:0,sale:0};
        document.getElementById('save').onclick=()=>actions.save++;
        document.getElementById('cerrarModalFicha').onclick=()=>actions.close++;
        activarTecladoProducto(document.getElementById('panel'),'np','#save');
      });
      await page.waitForFunction(()=>document.activeElement?.id==='np-barcode');
      await page.locator('#np-nombre').press('Enter');
      await page.locator('#np-nombre').press('Escape');
      assert.deepEqual(await page.evaluate(()=>actions),{save:1,close:1,sale:0});
      await page.evaluate(()=>{
        document.getElementById('np-barcode').remove();
        activarTecladoProducto(document.getElementById('panel'),'np','#save');
      });
      await page.waitForFunction(()=>document.activeElement?.id==='np-nombre');

      const dialog=page.locator('#oc-cantidad-modal'),input=dialog.locator('#oc-cant-n');
      await page.evaluate(()=>{window.intent=pedirCantidadStock();});
      await dialog.locator('[data-cant-fijar]').click();
      assert.ok(await dialog.locator('[data-cant-err]').isVisible());
      const chip=dialog.getByRole('button',{name:'+5',exact:true});
      assert.ok((await chip.boundingBox()).height>=44);
      await chip.click();
      assert.ok(await dialog.isVisible());
      assert.equal(await input.inputValue(),'5');
      await input.press('Enter');
      assert.deepEqual(await page.evaluate(()=>intent),{modo:'sumar',n:5});
      await page.evaluate(()=>{window.intent=pedirCantidadStock();});
      await dialog.locator('[data-cant-fijar]').press('Escape');
      assert.equal(await page.evaluate(()=>intent),null);

      await page.setContent('<main id="caja"><button data-vi-step="-1">−</button><input type="number" id="vi-cantidad" min="1" step="1" value="1"><button data-vi-step="1">+</button><input id="vi-cortesia" type="checkbox"><input id="vi-fiado" type="checkbox"><span id="vi-cf-hint"></span><input id="vi-precio-override" type="number" min="0" step="any"><button id="vi-confirmar">Confirm <span id="vi-total"></span></button><p id="vi-impuesto"></p></main>');
      await page.addScriptTag({content:
        'const caja=document.getElementById("caja"),p={precio:12,precioRebajado:10,exentoImpuesto:false};let _viCfgImp={activo:true,tasa:10,modo:"agregado"};const precioEntradaElegido=()=>null,fmtMoney=n=>"$"+n.toFixed(2);window.t=()=>"{name} {tax} {total}";window.confirmaciones=0;const cancelarPanelVentaInfo=()=>caja.remove();'+
        saleKeys+price+courtesyWiring+taxWiring+';cantidad.addEventListener("input",pintarImpuestoVenta);caja.querySelector("#vi-precio-override").addEventListener("input",pintarImpuestoVenta);confirmar.onclick=()=>confirmaciones++;pintarImpuestoVenta();'});
      const qty=page.locator('#vi-cantidad'),total=page.locator('#vi-total');
      assert.match(await total.textContent(),/\$11\.00/);
      await page.locator('[data-vi-step="-1"]').click();assert.equal(await qty.inputValue(),'1');
      await page.locator('[data-vi-step="1"]').click();assert.equal(await qty.inputValue(),'2');
      assert.match(await total.textContent(),/\$22\.00/);
      await page.locator('#vi-precio-override').fill('12');
      assert.match(await total.textContent(),/\$26\.40/);
      await page.locator('#vi-cortesia').check();assert.match(await total.textContent(),/\$0\.00/);
      await page.locator('#vi-fiado').check();assert.equal(await page.locator('#vi-cortesia').isChecked(),false);assert.match(await total.textContent(),/\$26\.40/);
      await qty.press('Enter');assert.equal(await page.evaluate(()=>confirmaciones),1);
      await qty.press('Escape');assert.equal(await page.locator('#caja').count(),0);

      await page.setContent('<main id="vista-gastos"><input id="gastoConcepto"><input id="gastoMonto" type="number"><input id="gastoFecha" type="date"><span id="gastoMsg" role="status"></span></main>');
      await page.addScriptTag({content:
        'window.expenseWrites=[];const API="/api";const cargarGastos=()=>{};const nativeTimer=window.setTimeout;window.setTimeout=(fn,ms)=>ms===4000?(window.clearExpenseNotice=fn,1):nativeTimer(fn,ms);window.fetch=async(url,req)=>{expenseWrites.push(JSON.parse(req.body));return new Response("{}");};'+expense});
      const concept=page.locator('#gastoConcepto'),amount=page.locator('#gastoMonto');
      await amount.press('Enter');
      assert.equal(await concept.evaluate(el=>el===document.activeElement),true);
      await concept.fill('Synthetic receipt');
      await concept.press('Enter');
      assert.equal(await amount.evaluate(el=>el===document.activeElement),true);
      await amount.fill('5.25');
      await amount.press('Enter');
      assert.equal(await concept.evaluate(el=>el===document.activeElement),true);
      assert.deepEqual(await page.evaluate(()=>expenseWrites.map(w=>[w.concepto,w.monto])),[['Synthetic receipt',5.25]]);
      assert.equal(await page.locator('#gastoMsg').textContent(),'Expense recorded.');
      await page.evaluate(()=>clearExpenseNotice());
      assert.equal(await page.locator('#gastoMsg').textContent(),'');
    }finally{await browser.close();}
  });
}
