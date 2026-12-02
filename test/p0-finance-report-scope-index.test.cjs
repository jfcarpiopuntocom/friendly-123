'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const RM = require(path.join(repo, 'docs', 'core', 'business-read-model.js'));
const FR = require(path.join(repo, 'docs', 'core', 'finance-report.js'));
const frSrc = fs.readFileSync(path.join(repo, 'docs', 'core', 'finance-report.js'), 'utf8');
const loadFR = (rm) => new Function('module', 'globalThis', 'require', frSrc + '\nreturn module.exports')({ exports: {} }, {}, () => rm);

const sale = (i, key = 'r' + i, extra = {}) => ({
  id: 's' + i, ubicacionId: key, eventoId: 'e' + i, fecha: '2026-11-01',
  cantidad: 1, precioUnit: 35, costoUnit: 5, noCommission: true, ...extra
});
const expense = (id, extra = {}) => ({ id, ubicacionId: 'r1', fecha: '2026-11-01', monto: 2, ...extra });
const adj = (id, ventaId, extra = {}) => ({
  id, ventaId, fecha: '2026-11-10', montoComisionSocio: 1, montoNetoDueno: -1, tipo: 'normal', ...extra
});
const period = { from: '2026-11-01', to: '2026-11-30' };

test('L02 finance-report: disjoint expenses and adjustments scan 2N entries instead of (1+S)*N', () => {
  const n = 300, scopes = 30;
  const sales = Array.from({ length: n }, (_, i) => sale(i, 'r' + (i % scopes)));
  const expenses = Array.from({ length: n }, (_, i) => expense('g' + i, { ubicacionId: 'r' + (i % scopes) }));
  const adjustments = Array.from({ length: n }, (_, i) => adj('a' + i, 's' + i));
  let expScanned = 0, adjScanned = 0;
  const p = loadFR({
    ...RM,
    businessResult(x) {
      expScanned += (x.expenses || []).length;
      adjScanned += (x.adjustments || []).length;
      return RM.businessResult(x);
    }
  });
  const res = p.build({ sales, expenses, adjustments, period }, false);
  assert.equal(expScanned, 2 * n);
  assert.equal(adjScanned, 2 * n);
  assert.equal(res[0].result.expensesCents, 200 * n);
  assert.equal(res[0].result.houseAdjustmentsCents, -100 * n);
});

test('L02 finance-report: cross-scope conflicts quarantine affected scopes and general conflicts quarantine all', () => {
  const sales = [sale(1), sale(2), sale(3)];
  const generalConflict = [expense('g', { ubicacionId: 'r1', monto: 2 }), expense('g', { ubicacionId: 'todas', monto: 3 })];
  const rGen = FR.build({ sales, expenses: generalConflict, period }, false);
  assert.equal(rGen[1].result.expensesCents, null);
  assert.equal(rGen[2].result.expensesCents, null);
  assert.equal(rGen[3].result.expensesCents, null);

  const adjConflict = [adj('same', 's1'), adj('same', 's2', { montoNetoDueno: -2 })];
  const rAdj = FR.build({ sales, adjustments: adjConflict, period }, false);
  assert.equal(rAdj[1].result.houseShareCents, null);
  assert.equal(rAdj[2].result.houseShareCents, null);
  assert.equal(rAdj[3].result.houseShareCents, 3500);

  // Skipped legacy record with Symbol ubicacionId (throws TypeError on coercion) falls back safely
  const legacyExp = [expense('ok', { ubicacionId: 'r1' }), { id: 'bad', ubicacionId: Symbol('legacy'), fecha: '2026-11-01', monto: 5, borrado: true }];
  const rLeg = FR.build({ sales: [sale(1), sale(2)], expenses: legacyExp, period }, false);
  assert.equal(rLeg[1].result.expensesCents, 200);
  assert.equal(rLeg[2].result.expensesCents, 0);
});
