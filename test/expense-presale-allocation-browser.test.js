'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');

for (const engine of [chromium, webkit]) test(engine.name() + ' supplier invoices with and without photo survive reload and pre-sale allocation', async () => {
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage(engine === webkit ? {
      viewport: {width:390, height:844}, isMobile:true, hasTouch:true
    } : {});
    await page.goto(pathToFileURL(path.resolve(__dirname, '../docs/index.html')).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.OCExpenseReceipt && window.OCAuth);
    const invoice = page.locator('#vista-gastos #gastoFactura');
    assert.equal(await invoice.count(), 1, 'Expenses must offer the supplier invoice number');
    assert.equal(await invoice.getAttribute('maxlength'), '60');
    await page.locator('#vista-gastos').evaluate(view => view.classList.add('activa'));
    for (const id of ['gastoConcepto','gastoCategoria','gastoMonto','gastoFecha','gastoFactura',
      'gastoMetodoPago','gastoFoto','gastoDestino']) {
      const field = page.locator('#vista-gastos #' + id);
      await field.waitFor({state:'visible', timeout:4000});
      assert.ok(await field.isEditable(), id + ' must be editable');
    }
    const submit = page.locator('#vista-gastos button[onclick="registrarGasto()"]');
    assert.ok(await submit.isVisible() && await submit.isEnabled());
    await invoice.fill('001-002-000000017', { timeout: 4000 });
    const result = await page.evaluate(async () => {
      OCAuth.rolActual = () => 'dueno';
      const request = async (url, method = 'GET', body) => {
        const response = await fetch(url, { method, body: body ? JSON.stringify(body) : undefined });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
      };
      const shelf = await request('/api/ubicaciones', 'POST', { nombre: 'Synthetic upcoming workshop', tipo: 'propio' });
      await cargarGastos();
      const select = document.getElementById('gastoDestino');
      const hasShelf = [...select.options].some(option => option.value === 'shelf:' + shelf.id);
      if (!hasShelf) return { hasShelf };
      select.value = 'shelf:' + shelf.id;
      document.getElementById('gastoConcepto').value = 'Synthetic preparation cost';
      document.getElementById('gastoMonto').value = '15';
      document.getElementById('gastoMetodoPago').value = 'transfer';
      const canvas = document.createElement('canvas');
      canvas.width = 300; canvas.height = 200;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; context.fillRect(0, 0, 300, 200);
      context.fillStyle = '#000'; context.fillText('Synthetic receipt $15', 20, 40);
      const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const files = new DataTransfer();
      files.items.add(new File([photo], 'synthetic-receipt.png', { type: 'image/png' }));
      document.getElementById('gastoFoto').files = files.files;
      await registrarGasto();
      const saved = (await request('/api/gastos')).gastos.find(expense => expense.concepto === 'Synthetic preparation cost');
      await OCExpenseReceipt.open(saved.facturaFotoHash);
      // C233: since C159 a receipt may be stored as WebP; the viewer accepts jpeg, png and webp (docs/expense-receipt.js).
      const receiptShown = !!document.querySelector('dialog[open] img[src^="data:image/jpeg;base64,"], dialog[open] img[src^="data:image/webp;base64,"], dialog[open] img[src^="data:image/png;base64,"]');
      return { hasShelf, shelfId: shelf.id, saved, receiptShown, sales: await request('/api/ventas/todas') };
    });
    assert.equal(result.hasShelf, true, 'A real shelf with no sales must be available for its preparation costs');
    assert.equal(result.saved.ubicacionId, result.shelfId);
    assert.equal(result.saved.metodoPago, 'transfer');
    assert.equal(result.saved.factura, '001-002-000000017');
    assert.equal(await invoice.inputValue(), '');
    assert.equal(result.saved.monto, 15);
    assert.match(result.saved.facturaFotoHash, /^[a-f0-9]{64}$/);
    assert.equal(result.receiptShown, true);
    assert.doesNotMatch(JSON.stringify(result.saved), /data:image/);
    await page.evaluate(async () => {
      document.querySelector('dialog[open]').close();
      document.getElementById('gastoConcepto').value = 'Synthetic without photo';
      document.getElementById('gastoMonto').value = '2';
    });
    await invoice.fill('000-0042', { timeout: 4000 });
    await submit.evaluate(button => button.click());
    await page.waitForFunction(() => document.getElementById('gastoFactura').value === '', null, {timeout:5000});
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.OCExpenseReceipt && window.OCAuth);
    const list = await page.evaluate(async () => {
      OCAuth.rolActual = () => 'dueno';
      await cargarGastos();
      return document.getElementById('listaGastos').textContent;
    });
    assert.match(list, /001-002-000000017/);
    assert.match(list, /000-0042/);
    assert.equal(result.sales.filter(sale => sale.ubicacionId === result.shelfId).length, 0);
  } finally {
    await browser.close();
  }
});
