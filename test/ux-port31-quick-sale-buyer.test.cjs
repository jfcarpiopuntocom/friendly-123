'use strict';
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { test } = require('node:test');
const { startServer, openDevice } = require('./helpers/e2e-app.cjs');
for (const [name, engine] of [['Chromium',chromium],['WebKit',webkit]]) {
test('Sold quick sale carries only the explicit buyer ('+name+')', {timeout:45000}, async () => {
  const { srv, base } = await startServer();
  let browser;
  try {
    browser = await engine.launch({ headless: true });
    const { page } = await openDevice(browser, base, { width: 320, height: 640, prePin: true });
    page.setDefaultTimeout(6500);
    await page.evaluate(() => {
      OCAuth.rolActual = () => 'dueno';
      document.getElementById('oc-gate').style.display = 'none';
      document.body.style.overflow = '';
      window.dispatchEvent(new CustomEvent('oc-login', { detail: { rol: 'dueno', demo: false } }));
    });
    await page.waitForFunction(() => window.__ocPostPinListo && typeof window.cargarHoy === 'function');
    if (await page.locator('#am-welcome.abierto').isVisible()) await page.locator('#am-welcome-ok').click();
    const data=await page.evaluate(async()=>{
      const post=async (path,body)=>{
        const r=await fetch(path,{method:'POST',body:JSON.stringify(body)});
        if(!r.ok) throw Error('Synthetic data rejected '+r.status);
        return r.json();
      };
      const p=await post('/api/productos',{nombre:'Synthetic quick sale item',barcode:'QUICK-CUSTOMER',stockInicial:3,precio:12,costo:4});
      const c=await post('/api/clientes',{nombre:'Compradora sintética'});
      return {product:p.id,customer:c.id};
    });
    await page.locator('nav button[data-vista="escanear"]').click();
    await page.locator('#ventaCliente').selectOption(data.customer);
    await page.locator('#gridVender [data-vender-tile="'+data.product+'"]').click();
    const overlay=page.locator('#oc-ventainfo-overlay');
    const buyer=overlay.locator('#vi-cliente');
    await buyer.waitFor();
    assert.equal(await buyer.inputValue(),data.customer,'Quick Sale carries the explicit Sold customer');
    await page.evaluate(product=>abrirPanelVentaInfo(product,false),data.product);
    assert.equal(await buyer.inputValue(),'','other product entry points retain Walk-in');
    const stock=await page.evaluate(async id=>(await(await fetch('/api/productos/'+id)).json()).stockActual,data.product);
    assert.equal(stock,3);
    assert.equal(await page.evaluate(async()=> (await (await fetch('/api/ventas/todas')).json()).length),0);
  } finally {
    await browser?.close();
    await new Promise(r=>srv.close(r));
  }
});
}
