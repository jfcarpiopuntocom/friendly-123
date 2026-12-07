/* Refresco del demo (JFC 2026-09-24, shell 375). Un visitante que vuelve con la
   semilla VIEJA guardada recibe la nueva una vez. Un negocio real (aparato
   activado) o un estado sin ventas semilla JAMAS se toca. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { browser } = require('./helpers/browser.cjs');

async function demoViejo(extra) {
  const a = browser();
  const b = await a.request('/api/respaldo/exportar');
  b.ventas.forEach(v => { v.split = null; });              // asi era la semilla antes de v372
  if (extra) extra(b);
  await a.request('/api/respaldo/importar', 'POST', b);
  a.localStorage.setItem('f123_demo_seed_v', '0');
  return a.localStorage;
}
const conSplit = async (app) => (await app.request('/api/respaldo/exportar')).ventas.filter(v => v.split).length;

test('a returning demo visitor gets the new seed once', async () => {
  const ls = await demoViejo();
  const b = browser(ls);
  assert.ok(await conSplit(b) >= 10, 'el demo viejo vuelve con comisiones');
  assert.equal(ls.getItem('f123_demo_seed_v'), '376');
});

test('demo sales produce zero Needs review across all commission history views', async () => {
  const H = require('../docs/core/commission-history.js');
  const b = browser();
  const exp = await b.request('/api/respaldo/exportar');
  for (const group of ['total', 'mes', 'producto', 'percha', 'cliente', 'comisionista']) {
    const view = H.project({ sales: exp.ventas, group, lang: 'en' });
    assert.equal(view.totals.unknownCommission, 0, group + ' must not show unknown commission in demo');
    assert.equal(view.reviews.length, 0, group + ' must have zero review items in demo');
  }
  const recovered = H.project({
    sales: [{ id: 'hist-1', fecha: '2026-11-10T12:00:00Z', cantidad: 1, precioUnit: 100, netoCasa: 80,
      reparto: [{ promotoraId: 'pr01', monto: 20 }] }],
    group: 'total', lang: 'en'
  });
  assert.equal(recovered.totals.unknownCommission, 0);
  assert.equal(recovered.totals.commission, 20);
});

test('an activated device is never refreshed', async () => {
  const ls = await demoViejo();
  ls.setItem('f123_owned', JSON.stringify({ instanceId: 'fixture' }));
  const b = browser(ls);
  assert.equal(await conSplit(b), 0, 'un aparato activado conserva lo suyo');
});

test('saved state without demo seed sales is never refreshed', async () => {
  const ls = await demoViejo(b => { b.ventas = b.ventas.map(v => ({ ...v, id: 'real-' + v.id })); });
  const b = browser(ls);
  assert.equal(await conSplit(b), 0, 'sin ventas vs- no se toca');
});
