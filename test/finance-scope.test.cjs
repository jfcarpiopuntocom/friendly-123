'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const model = require('../docs/core/business-read-model.js');
const report = require('../docs/core/finance-report.js');

const period = { from: '2026-11-01', to: '2026-11-30' };
function sale(id, location, fields = {}) {
  return {
    id, ubicacionId: location, eventoId: location, eventoNombre: location, eventoFecha: '2026-11-10',
    fecha: '2026-11-10', cantidad: 1, precioUnit: 35, costoUnit: 10, noCommission: true, ...fields
  };
}
const adjustment = ventaId => ({
  id: 'adj', ventaId, fecha: '2026-11-10', montoComisionSocio: 1, montoNetoDueno: -1
});

test('rack and event reports retain cross-scope conflicts and adjustments on historical sales', () => {
  const sales = [
    sale('old', 'a', { fecha: '2026-10-01' }), sale('known', 'a'), sale('known-b', 'b'),
    sale('conflict', 'a'), sale('conflict', 'b', { precioUnit: 99 })
  ];
  for (const events of [false, true]) {
    const [whole, first, second] = report.build({ sales, adjustments: [adjustment('old')], period }, events);
    assert.equal(first.name, events ? 'a · 2026-11-10' : 'a');
    assert.equal(second.name, events ? 'b · 2026-11-10' : 'b');
    for (const { result } of [whole, first, second]) {
      assert.deepEqual(result.warnings, ['conflicting-sale']);
      assert.equal(result.netCents, null);
    }
    assert.deepEqual(first.result.sourceIds.sales, ['known']);
    assert.deepEqual(second.result.sourceIds.sales, ['known-b']);
    assert.deepEqual(first.result.sourceIds.adjustments, ['adj']);
    assert.deepEqual(second.result.sourceIds.adjustments, []);
    assert.equal(first.result.houseAdjustmentsCents, -100);
  }
});

test('rack and event reports hand unique sales to the core twice across all scopes', () => {
  const source = fs.readFileSync(path.join(__dirname, '../docs/core/finance-report.js'), 'utf8');
  const sales = Array.from({ length: 600 }, (_, i) => sale('s' + i, 'g' + i % 12, i % 5 ? {} : { fecha: '2026-10-01' }));
  let work = 0;
  const instrumented = { ...model, businessResult(input) { work += input.sales.length; return model.businessResult(input); } };
  const mod = { exports: {} };
  new Function('module', 'globalThis', 'require', source)(mod, {}, () => instrumented);
  for (const events of [false, true]) {
    work = 0;
    const rows = mod.exports.build({ sales, adjustments: [adjustment('s0')], period }, events);
    assert.equal(rows.length, 13);
    assert.equal(rows[0].result.netCents, 480 * 3500);
    assert.equal(rows[0].result.houseAdjustmentsCents, -100);
    assert.equal(work, sales.length * 2);
  }
});

test('deleted sales with legacy location or event keys preserve the report in both modes', () => {
  const clean = { sales: [sale('known', 'a'), sale('known-b', 'b')], period };
  const history = { id: 'legacy', borrado: true, ubicacionId: { toString: null }, eventoId: { toString: null } };
  for (const events of [false, true]) {
    const input = structuredClone({ ...clean, sales: [...clean.sales, history] });
    assert.deepEqual(report.build(input, events), report.build(clean, events));
    assert.equal(report.build(input, events)[0].result.netCents, 7000);
  }
});
