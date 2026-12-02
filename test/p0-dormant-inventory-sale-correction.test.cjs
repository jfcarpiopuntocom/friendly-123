'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { browser } = require('./helpers/browser.cjs');

function atTime(time) {
  const w = browser();
  w.OCAuth = { rolActual: () => 'dueno' };
  w.fixtureTime = time;
  vm.runInContext(`const FixtureDate = Date;
    Date = class extends FixtureDate {
      constructor(...args) { super(...(args.length ? args : [fixtureTime])); }
      static now() { return fixtureTime; }
    };`, w);
  return w;
}

async function syntheticSale() {
  const now = Date.parse('2026-11-30T17:00:00Z');
  const w = atTime(now - 90 * 86400000);
  const { id } = await w.request('/api/productos', 'POST', {
    nombre: 'Synthetic stock recency', barcode: 'LAB-STOCK-RECENCY', precio: 10, costo: 7,
    stockInicial: 20, umbralRojo: 1, umbralAmarillo: 2
  });
  const inventory = async () => (await w.request('/api/productos')).find((row) => row.id === id);
  w.fixtureTime = now;
  assert.equal((await inventory()).estado, 'negro', 'a 90-day-old item with no sales is dormant');
  const sale = await w.request('/api/productos/' + id + '/venta', 'POST', { cantidad: 1, info: { formaPago: 'efectivo' } });
  const before = await inventory();
  assert.equal(before.estado, 'verde');
  assert.equal(before.stockActual, 19);
  return { w, inventory, id, sale };
}

test('v0.9.61: inventory recalculates dormant stock after annulling a sale at the same history length', async () => {
  const { w, inventory, sale } = await syntheticSale();
  const saleCount = w.catalog().ventas.length;
  await w.request('/api/ventas/' + sale.ventaId + '/anular', 'POST', {});
  assert.equal(w.catalog().ventas.length, saleCount);
  assert.equal(w.catalog().ventas.find((row) => row.id === sale.ventaId).anulada, true);
  const after = await inventory();
  assert.equal(after.stockActual, 20);
  assert.equal(after.estado, 'negro', 'the annulled sale is excluded from recency');
});

test('v0.9.61: inventory recalculates dormant stock after receiving an annulment via sync', async () => {
  const { w, id, inventory, sale } = await syntheticSale();
  const replica = atTime(w.fixtureTime);
  await replica.receive(w);
  assert.equal(replica.catalog().ventas.find((row) => row.id === sale.ventaId).anulada, false);
  await replica.request('/api/ventas/' + sale.ventaId + '/anular', 'POST', {});
  assert.equal((await inventory()).estado, 'verde');
  const saleCount = w.catalog().ventas.length;
  await w.receive(replica);
  assert.equal(w.catalog().ventas.length, saleCount);
  assert.equal(w.catalog().ventas.find((row) => row.id === sale.ventaId).anulada, true);
  const after = await inventory();
  assert.equal(after.id, id);
  assert.equal(after.stockActual, 20);
  assert.equal(after.estado, 'negro');
});
