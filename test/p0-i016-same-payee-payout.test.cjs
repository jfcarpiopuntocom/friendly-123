'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..');
const sourcePath = path.join(repo, 'docs', 'core', 'payout-ledger.js');
const minPath = path.join(repo, 'docs', 'core', 'payout-ledger.min.js');

function loadLedger(filePath) {
  const ctx = { window: {}, globalThis: {} };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), ctx, { filename: filePath });
  return ctx.OCPayoutLedger;
}

for (const [label, filePath] of [['source', sourcePath], ['minified', minPath]]) {
  test(`I-016 (${label}): same-payee two-role sale credits partial payment once and preserves 2 obligation rows`, () => {
    const L = loadLedger(filePath);
    const sale = {
      id: 'v-same-1',
      fecha: '2026-11-15T10:00:00Z',
      ubicacionId: 'r1',
      split: {
        reparto: [
          { rol: 'vendedor', promotoraId: 'pA', monto: 10 },
          { rol: 'asistente', promotoraId: 'pA', monto: 10 }
        ]
      }
    };
    const locations = [{ id: 'r1', promotoraId: 'pA' }];

    const p1 = L.planPayout({
      sales: [sale], locations, payouts: [],
      month: '2026-11', locationId: 'r1', payeeId: 'pA',
      amountCents: 1000, opId: 'op1', id: 'pay1', method: 'efectivo'
    });
    assert.equal(p1.payout.amountCents, 1000);

    const obs1 = L.buildObligations({ sales: [sale], locations, payouts: [p1.payout], month: '2026-11', locationId: 'r1' });
    assert.equal(obs1.length, 2, 'both role obligations must remain visible');
    assert.equal(obs1[0].paidCents, 1000);
    assert.equal(obs1[0].dueCents, 0);
    assert.equal(obs1[1].paidCents, 0);
    assert.equal(obs1[1].dueCents, 1000);

    const bal1 = L.balancesByPayee({ sales: [sale], locations, payouts: [p1.payout], month: '2026-11', locationId: 'r1' })[0];
    assert.equal(bal1.paidCents, 1000);
    assert.equal(bal1.dueCents, 1000);

    // Second partial payment ($6) -> remaining $4
    const p2 = L.planPayout({
      sales: [sale], locations, payouts: [p1.payout],
      month: '2026-11', locationId: 'r1', payeeId: 'pA',
      amountCents: 600, opId: 'op2', id: 'pay2', method: 'efectivo'
    });
    const bal2 = L.balancesByPayee({ sales: [sale], locations, payouts: [p1.payout, p2.payout], month: '2026-11', locationId: 'r1' })[0];
    assert.equal(bal2.paidCents, 1600);
    assert.equal(bal2.dueCents, 400);

    // Final $4 closes the sale cleanly
    const p3 = L.planPayout({
      sales: [sale], locations, payouts: [p1.payout, p2.payout],
      month: '2026-11', locationId: 'r1', payeeId: 'pA',
      amountCents: 400, opId: 'op3', id: 'pay3', method: 'efectivo'
    });
    const bal3 = L.balancesByPayee({ sales: [sale], locations, payouts: [p1.payout, p2.payout, p3.payout], month: '2026-11', locationId: 'r1' })[0];
    assert.equal(bal3.paidCents, 2000);
    assert.equal(bal3.dueCents, 0);

    // Reversing p2 ($6) restores exactly $6 due
    const rev2 = { ...p2.payout, id: 'rev2', opId: 'op-rev2', reversalOf: 'pay2' };
    const balRev = L.balancesByPayee({ sales: [sale], locations, payouts: [p1.payout, p2.payout, p3.payout, rev2], month: '2026-11', locationId: 'r1' })[0];
    assert.equal(balRev.paidCents, 1400);
    assert.equal(balRev.dueCents, 600);

    // Direct overpayment ($25 against $20 total) attributes $5 excess once on last row
    const overPay = {
      id: 'pay-over', opId: 'op-over', status: 'paid', payeeId: 'pA', locationId: 'r1', amountCents: 2500,
      items: [{ kind: 'sale', sourceId: 'v-same-1', payeeId: 'pA', amountCents: 2500 }]
    };
    const obsOver = L.buildObligations({ sales: [sale], locations, payouts: [overPay], month: '2026-11', locationId: 'r1' });
    assert.equal(obsOver[0].paidCents, 1000);
    assert.equal(obsOver[0].dueCents, 0);
    assert.equal(obsOver[1].paidCents, 1500);
    assert.equal(obsOver[1].dueCents, -500);
    const balOver = L.balancesByPayee({ sales: [sale], locations, payouts: [overPay], month: '2026-11', locationId: 'r1' })[0];
    assert.equal(balOver.paidCents, 2500);
    assert.equal(balOver.dueCents, -500);
  });

  test(`I-016 (${label}): voided same-payee sale emits one void row matching actual cash paid`, () => {
    const L = loadLedger(filePath);
    const sale = {
      id: 'v-void-same',
      fecha: '2026-11-15T10:00:00Z',
      ubicacionId: 'r1',
      anulada: true,
      anuladaEn: '2026-11-20T10:00:00Z',
      split: {
        reparto: [
          { rol: 'vendedor', promotoraId: 'pA', monto: 10 },
          { rol: 'asistente', promotoraId: 'pA', monto: 10 }
        ]
      }
    };
    const locations = [{ id: 'r1', promotoraId: 'pA' }];
    const paid10 = {
      id: 'pay-v1', opId: 'op-v1', status: 'paid', payeeId: 'pA', locationId: 'r1', amountCents: 1000,
      items: [{ kind: 'sale', sourceId: 'v-void-same', payeeId: 'pA', amountCents: 1000 }]
    };
    const obs = L.buildObligations({ sales: [sale], locations, payouts: [paid10], month: '2026-11', locationId: 'r1' });
    const voids = obs.filter((o) => o.kind === 'void');
    assert.equal(voids.length, 1, 'must emit exactly one void recovery per (sale, payeeId)');
    assert.equal(voids[0].amountCents, -1000);
    assert.equal(voids[0].dueCents, -1000);
  });

  test(`I-016 (${label}): same-payee multi-role return adjustment consumes payout credit once`, () => {
    const L = loadLedger(filePath);
    const sale = {
      id: 'v-ret-same',
      fecha: '2026-11-10T10:00:00Z',
      ubicacionId: 'r1',
      split: {
        reparto: [
          { rol: 'vendedor', promotoraId: 'pA', monto: 15 },
          { rol: 'asistente', promotoraId: 'pA', monto: 15 }
        ]
      }
    };
    const adjustment = {
      id: 'aj-dev-v-ret-same',
      tipo: 'devolucion',
      ventaId: 'v-ret-same',
      fecha: '2026-11-12T10:00:00Z',
      ubicacionId: 'r1',
      reparto: [
        { rol: 'vendedor', promotoraId: 'pA', monto: -5 },
        { rol: 'asistente', promotoraId: 'pA', monto: -5 }
      ]
    };
    const locations = [{ id: 'r1', promotoraId: 'pA' }];
    const partialAdjPayout = {
      id: 'pay-adj-1', opId: 'op-adj-1', status: 'paid', payeeId: 'pA', locationId: 'r1', amountCents: 500,
      items: [{ kind: 'adjustment', sourceId: 'aj-dev-v-ret-same', payeeId: 'pA', amountCents: 500 }]
    };
    const obs = L.buildObligations({
      sales: [sale], adjustments: [adjustment], locations, payouts: [partialAdjPayout],
      month: '2026-11', locationId: 'r1'
    });
    const adjRows = obs.filter((o) => o.kind === 'adjustment');
    assert.equal(adjRows.length, 2);
    const totalAdjPaid = adjRows.reduce((s, r) => s + r.paidCents, 0);
    const totalAdjDue = adjRows.reduce((s, r) => s + r.dueCents, 0);
    assert.equal(totalAdjPaid, 500, 'credit of $5 must not be double-counted as $10');
    assert.equal(totalAdjDue, -500, 'remaining -$5 adjustment due must be preserved');
  });
}
