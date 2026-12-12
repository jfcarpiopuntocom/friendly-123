'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, webkit } = require('playwright');
const source = fs.readFileSync('src/app/app-inline-01.js', 'utf8');
const start = source.indexOf('const consultarEstadoCuentaFiado =');
const end = source.indexOf('\nfunction _accionesVinculoCartera(', start);
assert.ok(start >= 0 && end > start);

const backend = fs.readFileSync('docs/mock-backend.js', 'utf8');
const viewStart = backend.indexOf('async function _vistaCarteraConVinculos');
const viewEnd = backend.indexOf('function _rolLocal()', viewStart);
const routeStart = backend.indexOf('if (path === "/api/clientes/carteras"');
const routeEnd = backend.indexOf('const mCliCartera', routeStart);
assert.ok(viewStart >= 0 && viewEnd > viewStart && routeStart >= 0 && routeEnd > routeStart);
const routeSource = backend.slice(viewStart, viewEnd) +
  '\nwindow.carteraRoute = async function(path, opts, q) { let _localRev=0, selloUltimo=0;\n' +
  backend.slice(routeStart, routeEnd) + '\n};';
const cartera = fs.readFileSync('docs/cartera.js', 'utf8');

for (const engine of [chromium, webkit]) test(engine.name() + ' prints from the customer card', async () => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="cartera-client" data-cliente-nombre="Cliente de prueba"></div>');
    await page.addScriptTag({content: source.slice(start, end) + '\nwindow.paint = pintarSaldoCartera;'});
    await page.addScriptTag({ content: cartera });
    await page.addScriptTag({ content: routeSource });
    await page.evaluate(async () => {
      window.OCAuth = { rolActual: () => 'dueno' };
      window.OCI18n = { locale: () => 'es-EC' };
      window.escHtml = String;
      window.fmtMoney = n => '$' + Number(n).toFixed(2);
      window.argHtml = JSON.stringify;
      window.t = String;
      window._accionesVinculoCartera = () => '';
      window.clientes = [{ id: 'client' }];
      window.ventas = [];
      window._rolLocal = () => window.OCAuth.rolActual();
      window.clonar = structuredClone;
      window.J = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
      window.AMG.Hechos = {
        todos: async () => [
          { id: 'charge', tipo: 'cartera_cargo', datos: { clienteId: 'client', monto: 35 } },
          { id: 'payment', tipo: 'cartera_abono', datos: { clienteId: 'client', monto: 10 } },
        ],
        verificarCadenas: async () => ({ ok: true }),
      };
      window.fetch = async url => {
        window.requested = url;
        const query = new URL(url, 'https://fixture.invalid');
        return window.carteraRoute(query.pathname, {}, query.searchParams);
      };
      const response = await fetch('/api/clientes/carteras?id=client');
      const info = (await response.json()).resultados[0].info;
      const originalOpen = window.open.bind(window);
      window.open = (...args) => {
        const printWindow = originalOpen(...args);
        printWindow.print = () => { printWindow.document.body.dataset.printed = 'yes'; };
        return printWindow;
      };
      await window.paint('client', info);
    });
    const opened = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Estado de cuenta' }).click();
    const popup = await opened;
    await popup.locator('body[data-printed="yes"]').waitFor();
    assert.equal(await popup.locator('h1').innerText(), 'Estado de cuenta');
    assert.match(await popup.locator('body').innerText(), /Cliente de prueba/);
    assert.match(await popup.locator('dl').innerText(), /25[.,]00/);
    assert.equal(await page.evaluate(() => window.requested), '/api/clientes/carteras?id=client');
    if (engine.name() === 'chromium') {
      const pdf = await popup.pdf({ format: 'A4' });
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
      if (process.env.STATEMENT_TEST_PDF) fs.writeFileSync(process.env.STATEMENT_TEST_PDF, pdf);
    }
    await popup.close();
    await page.evaluate(() => {
      const previousFetch = window.fetch;
      window.fetch = async url => {
        const response = await previousFetch(url);
        const data = await response.json();
        data.resultados[0].info.historialEnConflicto = true;
        return { ok: true, json: async () => data };
      };
    });
    await page.getByRole('button', { name: 'Estado de cuenta' }).click();
    await page.getByRole('status').filter({ hasText: 'Comprueba el cliente de la venta en Vendido' }).waitFor();
    assert.equal(page.context().pages().length, 1);
  } finally {
    await browser.close();
  }
});

test('statement reconciles only complete reversal pairs, independently of order', () => {
  const render = new Function(source.slice(source.indexOf('function statement(view)'),
    source.indexOf('async function', source.indexOf('function renderStatement('))) + '\nreturn renderStatement;')();
  const charge = { id: 'c', tipo: 'cargo', monto: 100, pendiente: 100 };
  const cash = { id: 'a', tipo: 'abono', monto: 20, sinAsignar: 20 };
  const payment = { id: 'b', tipo: 'abono', monto: 30, sinAsignar: 30, revertido: true };
  const reversal = { id: 'r', tipo: 'reverso_abono', abonoId: 'b', monto: 30, sinAsignar: 30 };
  const report = (rows, locale) => render({ puedeExportar: true, integridad: { ok: true },
    saldo: -80, historial: [charge, cash, ...rows] }, { locale });
  const result = report([reversal, payment]);
  assert.equal(result.status, 'ready');
  assert.match(result.html, /Abono revertido/);
  assert.match(result.html, /Reverso de abono/);
  assert.match(report([payment, reversal], 'en-US').html, /Payment reversal/);
  for (const rows of [[payment], [reversal], [payment, reversal, {...reversal, id: 'r2'}],
      [payment, {...reversal, monto: 29}], [payment, {...reversal, abonoId: 'a'}],
      [payment, reversal, payment], [payment, {...reversal, id: 'b'}],
      [payment, {...reversal, sinAsignar: 0}]]) {
    assert.equal(report(rows).status, 'pending');
  }
});
