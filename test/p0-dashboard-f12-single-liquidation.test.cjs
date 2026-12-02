'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(repo, 'src', 'dashboard', 'dashboard-main.js'), 'utf8');
const minSrc = fs.readFileSync(path.join(repo, 'docs', 'dashboard-main.min.js'), 'utf8');

function cut(s, a, b) {
  const i = s.indexOf(a), j = s.indexOf(b, i + 1);
  assert.ok(i >= 0 && j > i, 'slice not found: ' + a);
  return s.slice(i, j);
}

const cmSaldos = new Function(
  cut(src, '  function cmPendienteVenta(', '  function cmPendienteDe(') +
  cut(src, '  function cmSaldos(filas)', '  function cmSaldosPeriodo(') +
  '\nreturn cmSaldos;'
)();

test('F12: dashboard settlement tuple key prevents delimiter collisions in both orders', () => {
  const row = (r, p, n) => ({
    mes: '2026-11',
    ubicacionId: r,
    _obligations: [{ payeeId: p, dueCents: n, paidCents: n + 1, heldCents: n + 2, signedAmountCents: 1000 }]
  });
  const pairs = [
    [row('a|b', 'c', 100), row('a', 'b|c', 200)],
    [row('r1|x', 'p1', 300), row('r1', 'x|p1', 400)]
  ];
  for (const rows of pairs) {
    for (const input of [rows, rows.slice().reverse()]) {
      const res = cmSaldos(input);
      assert.equal(res.length, 2, 'distinct (month, rack, payee) tuples must never merge');
      for (const v of input) {
        const o = v._obligations[0];
        const hit = res.find((x) => x.ubicacionId === v.ubicacionId && x.payeeId === o.payeeId);
        assert.equal(hit.dueCents, o.dueCents);
        assert.equal(hit.paidCents, o.paidCents);
        assert.equal(hit.heldCents, o.heldCents);
      }
    }
  }
  assert.ok(minSrc.includes('JSON.stringify([') && minSrc.includes('filasPorPercha'), 'minified dashboard bundle must contain F12 + single-pass liquidation');
});

test('L02: local dashboard liquidation computes cmFilasDesde once across all racks', () => {
  const code =
    cut(src, '  function cmAjustes(', '  function cmFilas(mes)') +
    cut(src, '  function cmSaldos(filas)', '  function cmSaldosPeriodo(') +
    cut(src, '  function cmPendienteVenta(', '  function cmPendienteDe(');
  const block = cut(src, '    var liqPorPercha = ', '    return {\n      productos: productos,');
  const run = new Function(
    'ventas', 'e', '_ledgerObs', '_ledgerCore', '_ledgerDueRackMes', '_ledgerHeldRackMes', 'ubic', 'mesActual',
    'function mesLocalDe(x){return String(x||"").slice(0,7)};function cmMesActual(){return mesActual};\n' +
    code +
    '\nlet calls=0;const original=cmFilasDesde;cmFilasDesde=(...args)=>{calls++;return original(...args)};\n' +
    block + '\nreturn { liquidaciones, calls };'
  );
  const groups = 15;
  const ventas = Array.from({ length: 150 }, (_, i) => ({
    id: 's' + i, ubicacionId: 'r' + (i % groups), ubicacionNombre: 'Rack ' + (i % groups),
    fecha: '2026-11-10', mes: '2026-11', precioUnit: 35, cantidad: 1,
    comisionPct: 20, comisionAsociado: 7, netoCasa: 28, promotoraId: 'p1'
  }));
  const obligations = ventas.map((v) => ({
    kind: 'sale', sourceId: v.id, locationId: v.ubicacionId, payeeId: 'p1',
    order: '2026-11-10|' + v.id, signedAmountCents: 700, dueCents: 700, paidCents: 0, heldCents: 0
  }));
  const ubic = Object.fromEntries(Array.from({ length: groups }, (_, i) => ['r' + i, { id: 'r' + i, nombre: 'Rack r' + i, promotoraId: 'p1' }]));
  const e = { ubicaciones: Object.values(ubic), ajustesComision: [], payoutConflicts: [] };
  const dueMap = Object.fromEntries(Object.keys(ubic).map((r) => ['2026-11|' + r, 7000]));
  const out = run(ventas, e, obligations, { money: (c) => c / 100 }, dueMap, {}, ubic, '2026-11');
  assert.equal(out.calls, 1, 'cmFilasDesde must be called exactly once');
  assert.equal(out.liquidaciones.length, groups);
  for (const liq of out.liquidaciones) {
    assert.equal(liq.payoutBalances.length, 1);
    assert.equal(liq.payoutBalances[0].dueCents, 7000);
  }
});
