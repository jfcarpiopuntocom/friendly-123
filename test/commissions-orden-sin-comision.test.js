// JFC 2026-09-30 (v431) + Belen 2026-12-01 (v0.9.47): en Commissions el resumen del mes va ARRIBA
// de "Summary by product", los productos con comision se listan, y los productos con $0 confirmado
// se ocultan de la lista sin alterar el total "Everything sold".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path'); const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

test('Commissions: month summary first, commissioned products listed, confirmed $0 products hidden without altering totals', async () => {
  const web = await chromium.launch({ headless: true });
  try {
    const pg = await web.newPage({ viewport: { width: 1280, height: 900 } });
    await pg.goto(pathToFileURL(path.resolve(__dirname, '../docs/index.html')).href, { waitUntil: 'networkidle' });
    const r = await pg.evaluate(async () => {
      window.OCAuth = Object.assign({}, window.OCAuth, { rolActual: () => 'dueno' });
      const req = async (u, m = 'GET', bd) => (await fetch(u, { method: m, headers: bd ? { 'Content-Type': 'application/json' } : undefined, body: bd ? JSON.stringify(bd) : undefined })).json();
      const mesActual = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
      const cuadreAntes = await req(`/api/comisiones/cuadre?mes=${mesActual}`);
      const pr = await req('/api/promotoras', 'POST', { nombre: 'Esteban Orden', comisionBase: 60 });
      const own = await req('/api/ubicaciones', 'POST', { nombre: 'Propia Orden', tipo: 'propio' });
      const a = await req('/api/productos', 'POST', { nombre: 'ZZ Con comision', barcode: 'ORD-CC', precio: 50, stockInicial: 5, ubicacionId: own.id, comisionistaId: pr.id });
      const c = await req('/api/productos', 'POST', { nombre: 'ZZ Sin comision', barcode: 'ORD-SC', precio: 10, stockInicial: 5, ubicacionId: own.id });
      await req(`/api/productos/${a.id}/venta`, 'POST', { cantidad: 1 });
      await req(`/api/productos/${c.id}/venta`, 'POST', { cantidad: 1 });
      const cuadreDespues = await req(`/api/comisiones/cuadre?mes=${mesActual}`);
      document.querySelector('[data-vista="comisiones"]').click();
      await new Promise((res) => setTimeout(res, 2500));
      // C231: the month summary lives in the month view; all dates is the default since Belen 2026-11-21.
      cambiarMesComisiones(mesActual);
      await new Promise((res) => setTimeout(res, 2500));
      const sec = document.getElementById('comm-panel-product');
      const html = sec.innerHTML;
      const sin = document.getElementById('comm-sin-comision');
      const dentro = (n) => [...sec.querySelectorAll('[data-comm-product-card]')].find((x) => x.dataset.search.includes(n));
      const buscador = document.getElementById('comm-product-search');
      buscador.value = 'ZZ Sin'; buscador.dispatchEvent(new Event('input'));
      const sinTrasBuscar = dentro('ZZ Sin');
      buscador.value = 'ZZ Con'; buscador.dispatchEvent(new Event('input'));
      const conTrasBuscar = dentro('ZZ Con');
      const deltaTotal = Number(((cuadreDespues.totalVentas || 0) - (cuadreAntes.totalVentas || 0)).toFixed(2));
      const deltaConCom = Number(((cuadreDespues.conComision?.monto || 0) - (cuadreAntes.conComision?.monto || 0)).toFixed(2));
      const deltaPropias = Number(((cuadreDespues.perchasPropias?.monto || 0) - (cuadreAntes.perchasPropias?.monto || 0)).toFixed(2));
      return {
        mesAntes: html.indexOf('comm-by-product-heading') > html.indexOf(document.querySelector('#comm-panel-product .tag-card').outerHTML.slice(0, 40)),
        headingDespuesDelMes: sec.innerText.indexOf('Everything sold') < sec.innerText.indexOf('Summary by product'),
        conFuera: !!dentro('ZZ Con') && !(sin && sin.contains(dentro('ZZ Con'))),
        sinOculto: !dentro('ZZ Sin') && !sinTrasBuscar && !html.includes('ZZ Sin comision'),
        conVisibleAlBuscar: !!conTrasBuscar && conTrasBuscar.style.display !== 'none',
        deltaTotal,
        deltaConCom,
        deltaPropias,
        muestraTotalActual: sec.innerText.includes('$' + Number(cuadreDespues.totalVentas || 0).toFixed(2)),
      };
    });
    assert.ok(r.headingDespuesDelMes, 'the month summary comes before Summary by product');
    assert.ok(r.conFuera, 'a commissioned product is in the main list');
    assert.ok(r.sinOculto, 'a confirmed $0 commission product is hidden from Commissions list');
    assert.ok(r.conVisibleAlBuscar, 'searching still finds the commissioned product');
    assert.equal(r.deltaTotal, 60, 'Everything sold total delta includes both $50 commissioned + $10 confirmed $0 sales');
    assert.equal(r.deltaConCom, 50, 'With commission total delta remains exact ($50)');
    assert.equal(r.deltaPropias, 10, 'Own racks total delta includes the hidden confirmed $0 sale ($10)');
    assert.ok(r.muestraTotalActual, 'rendered Everything sold figure matches cuadre totalVentas');
  } finally { await web.close(); }
});
