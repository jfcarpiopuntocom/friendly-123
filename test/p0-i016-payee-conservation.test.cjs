'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const ledger = require('../docs/core/payout-ledger.js');
const { browser } = require('./helpers/browser.cjs');

const rowsOf = input => ledger.buildObligations(input).map(o => [o.signedAmountCents, o.paidCents, o.dueCents]);
const person = 'same-payee';
const fecha = '2026-11-21';
const sale = { id: 's', fecha, ubicacionId: 'rack', split: { reparto: [
  { rol: 'vendedor', promotoraId: person, monto: 7 }, { rol: 'asistente', promotoraId: person, monto: 13 }
]} };
const receipt = (kind, sourceId, amountCents, extra = {}) => ({
  id: 'p', opId: 'one', status: 'paid', payeeId: person, amountCents,
  items: [{ kind, sourceId, payeeId: person, amountCents, ...extra }]
});

test('I-016 applies one receipt across role rows and preserves role amounts, residuals and overpayment', () => {
  const input = { sales: [sale], payouts: [receipt('sale', 's', 1000)] };
  const before = structuredClone(input);
  assert.deepEqual(rowsOf(input), [[700, 700, 0], [1300, 300, 1000]]);
  assert.deepEqual(input, before);
  assert.deepEqual(rowsOf({ ...input, sales: [{ ...sale, liquidada: true }] }), rowsOf(input));
  const next = ledger.planPayout({ ...input, id: "p2", opId: "second", payeeId: person, amountCents: 1000 });
  assert.equal(next.payout.amountCents, 1000);
  assert.deepEqual(rowsOf({ ...input, payouts: [...input.payouts, next.payout] }), [[700, 700, 0], [1300, 1300, 0]]);
  assert.deepEqual(rowsOf({ ...input, payouts: [receipt('sale', 's', 2150)] }), [[700, 700, 0], [1300, 1450, -150]]);
  const held = ledger.buildObligations({ ...input, holdDays: 7, asOf: '2026-11-22T00:00:00Z' });
  assert.deepEqual(held.map(o => [o.paidCents, o.dueCents, o.heldCents || 0]), [[700, 0, 0], [300, 0, 1000]]);
});

test('I-016 a consumed return and a void each credit the beneficiary only once', () => {
  const adjustment = { id: 'aj-dev-s', ventaId: 's', tipo: 'devolucion', fecha, ubicacionId: 'rack', reparto: [
    { promotoraId: person, monto: -7 }, { promotoraId: person, monto: -13 }
  ]};
  const paid = receipt('sale', 's', 1000);
  const credit = { ...receipt('adjustment', adjustment.id, 750, { offset: true }), id: 'credit', opId: 'credit' };
  const input = { sales: [sale], adjustments: [adjustment], payouts: [paid, credit] };
  const returned = rowsOf(input);
  assert.deepEqual(returned.filter(r => r[0] < 0), [[-700, 700, -0], [-1300, 50, -1250]]);
  const voided = ledger.buildObligations({ ...input, sales: [{ ...sale, anulada: true }] });
  assert.equal(voided.filter(o => o.kind === 'void').reduce((sum, o) => sum + o.dueCents, 0), -250);
  const recovery = { ...receipt('void', 's', 250, { offset: true }), id: 'recovery', opId: 'recovery' };
  const recovered = ledger.buildObligations({ ...input, sales: [{ ...sale, anulada: true }], payouts: [paid, credit, recovery] });
  assert.equal(recovered.filter(o => o.kind === 'void').reduce((sum, o) => sum + o.paidCents, 0), 250);
  assert.equal(recovered.filter(o => o.kind === 'void').reduce((sum, o) => sum + o.dueCents, 0), 0);
});

test('I-016 isolated sale and partial payment reconcile after replay, reopen and reversal', async () => {
  const state = new Map();
  const storage = {
    get length() { return state.size; },
    key: i => [...state.keys()][i],
    getItem: name => state.get(name) ?? null,
    setItem: (name, value) => state.set(name, String(value)),
    removeItem: name => state.delete(name)
  };
  const open = () => { const app = browser(storage); app.OCAuth = { rolActual: () => 'dueno' }; return app; };
  let app = open();
  const payee = await app.request('/api/promotoras', 'POST', { nombre: 'Synthetic payee', comisionBase: 20 });
  const rack = await app.request('/api/ubicaciones', 'POST', { nombre: 'Synthetic rack', tipo: 'socio' });
  await app.request('/api/ubicaciones/' + rack.id, 'PUT', { promotoraId: payee.id });
  const item = await app.request('/api/productos', 'POST', {
    nombre: 'Synthetic', sku: 'I016-GATE', barcode: 'I016-GATE', precio: 100, costo: 20, stockInicial: 2, ubicacionId: rack.id
  });
  await app.request('/api/productos/' + item.id + '/venta', 'POST', {
    cantidad: 1, modoComision: 'associate', promotoraId: payee.id, asistenteId: payee.id, asistentePct: 50
  });
  const original = await app.request('/api/respaldo/exportar');
  const sold = original.ventas.find(v => v.productoId === item.id);
  assert.deepEqual(sold.split.reparto.map(r => [r.rol, r.promotoraId, r.monto]), [
    ['vendedor', payee.id, 10], ['asistente', payee.id, 10]
  ]);
  const req = { ubicacionId: rack.id, payeeId: payee.id, amountCents: 1000, medioPago: 'efectivo', opId: 'one-i016' };
  const { payout } = await app.request('/api/payouts', 'POST', req);
  assert.equal(payout.amountCents, 1000);
  app = open();
  const replay = await app.request('/api/payouts', 'POST', req);
  assert.equal(replay.payout.id, payout.id);
  const after = await app.request('/api/respaldo/exportar');
  assert.equal(after.payouts.filter(p => p.opId === req.opId).length, 1);
  const due = async () => (await app.request('/api/liquidaciones')).find(row => row.ubicacionId === rack.id).stillDue;
  assert.equal(await due(), 10, 'a single 10 USD receipt must leave 10 USD due');
  await app.request('/api/payouts/' + payout.id + '/reverse', 'POST', { reason: 'Synthetic correction' });
  assert.equal(await due(), 20);
  const final = await app.request('/api/respaldo/exportar');
  assert.equal(final.payouts.find(x => x.id === payout.id).amountCents, 1000);
  const saleFacts = ({ rev, ...fields }) => fields;
  assert.deepEqual(final.ventas.map(saleFacts), original.ventas.map(saleFacts));
  assert.deepEqual(final.movimientos.slice(0, original.movimientos.length), original.movimientos);
  const audit = final.movimientos.slice(original.movimientos.length);
  assert.deepEqual(audit.map(entry => [entry.tipo, entry.detalle.payoutId, entry.detalle.amount]), [
    ["payout", payout.id, 10], ["payout-reversal", payout.id, 10]
  ]);
});
