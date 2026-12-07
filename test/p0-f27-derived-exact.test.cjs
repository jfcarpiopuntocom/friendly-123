'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadReadModel(rel) {
  const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const mod = { exports: {} };
  new Function('module', 'exports', 'globalThis', src)(mod, mod.exports, {});
  return mod.exports;
}

const sourceModel = loadReadModel('docs/core/business-read-model.js');
const minModel = loadReadModel('docs/core/business-read-model.min.js');
const M = Number.MAX_SAFE_INTEGER;
const bigSale = { id: 'a', fecha: '2026-11-01', cantidad: 1, precioUnit: 90071992547409.9, costoUnit: 0, noCommission: true, ubicacionId: 'r' };
const priorReturn = i => ({ id: 'b', fecha: '2026-10-01', cantidad: 1, precioUnit: 0, costoUnit: i / 100, noCommission: true, devuelta: true, fechaDevolucion: '2026-11-02', ubicacionId: 'r' });
const directExp = i => ({ id: 'g', fecha: '2026-11-01', monto: i / 100, ubicacionId: 'r' });

for (const [label, R] of [['source', sourceModel], ['minified', minModel]]) {
  test(`F27 derived (${label}): intermediate overflow preserves exact representable contribution and houseAfterExpenses`, () => {
    assert.equal(R.saleAmounts(bigSale).houseCents, M);
    for (const i of [1, 7, 100, 500, 1000]) {
      for (const sales of [[bigSale, priorReturn(i)], [priorReturn(i), bigSale]]) {
        const res = R.businessResult({ sales, expenses: [directExp(i)], month: '2026-11', scope: { locationId: 'r' } });
        assert.equal(res.costCents, -i);
        assert.equal(res.directExpensesCents, i);
        assert.equal(res.contributionCents, M);
        assert.equal(res.houseAfterExpensesCents, M);
        assert.doesNotThrow(() => JSON.stringify(res));
      }
    }
  });

  test(`F27 derived (${label}): genuine overflow, missing evidence, incoherent cut, and inventory expense stay null`, () => {
    const run = (sales, expenses, extra = {}) => R.businessResult({ sales, expenses, month: '2026-11', scope: { locationId: 'r' }, ...extra });
    assert.equal(run([bigSale, priorReturn(100)], [directExp(99)]).contributionCents, null);
    assert.equal(run([bigSale, priorReturn(100)], [directExp(101)]).contributionCents, M - 1);
    assert.equal(run([bigSale, priorReturn(100)], [{ ...directExp(100), monto: null }]).contributionCents, null);
    assert.equal(run([bigSale, priorReturn(100)], [directExp(100)], { coverage: { coherent: false } }).contributionCents, null);
    assert.equal(run([bigSale, priorReturn(100)], [{ ...directExp(100), categoria: 'inventory' }]).houseAfterExpensesCents, null);
    assert.equal(run([bigSale, priorReturn(100)], [directExp(100)], { coverage: { adjustments: false } }).contributionCents, null);
  });
}

test('F27 derived: source and minified produce identical projections across 500 seeded histories', () => {
  let seed = 953;
  const rnd = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  for (let i = 0; i < 500; i++) {
    const sales = Array.from({ length: rnd(20) }, () => ({
      ...bigSale,
      id: 's' + rnd(16),
      cantidad: 1 + rnd(3),
      precioUnit: rnd(2000) / 100,
      costoUnit: rnd(3) ? rnd(500) / 100 : null,
      fecha: rnd(2) ? '2026-11-01' : '2026-10-01',
      devuelta: rnd(3) === 0,
      fechaDevolucion: rnd(3) ? '2026-11-10' : null
    }));
    const expenses = Array.from({ length: rnd(10) }, (_, j) => ({
      id: 'g' + j,
      fecha: rnd(3) ? '2026-11-01' : null,
      monto: rnd(4) ? rnd(1000) / 100 : null,
      ubicacionId: rnd(3) ? 'r' : 'todas',
      categoria: rnd(5) ? 'general' : 'inventory'
    }));
    const input = {
      sales,
      expenses,
      month: '2026-11',
      scope: rnd(2) ? { locationId: 'r' } : {},
      coverage: { coherent: rnd(10) !== 0 }
    };
    assert.deepEqual(minModel.businessResult(input), sourceModel.businessResult(input), 'history ' + i);
  }
});
