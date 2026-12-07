'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dashboardSrc = fs.readFileSync(path.join(__dirname, '../src/dashboard/dashboard-main.js'), 'utf8');
const fromIdx = dashboardSrc.indexOf('  function ventaEsDeCliente(');
const toIdx = dashboardSrc.indexOf('  /* ---------------------------------------------------------------- VISTAS', fromIdx);
assert.ok(fromIdx >= 0 && toIdx > fromIdx, 'Customer projection block not found in src/dashboard/dashboard-main.js');
const block = dashboardSrc.slice(fromIdx, toIdx);

const FIXED_NOW = Date.UTC(2026, 11, 1);
const FixedDate = class extends Date {
  static now() { return FIXED_NOW; }
};

function runPair(data) {
  const fn = new Function('datos', 'Date', block + '; return { indexed: clientesConCompras(), historical: clientesConComprasHistoricas(Date.now()) };');
  return fn(structuredClone(data), FixedDate);
}

test('L02 customer recency reduces identity reads from O(C*V) to O(C+V)', () => {
  let reads = 0;
  const datos = {
    clientes: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + i, nombre: 'Customer ' + i })),
    ventas: Array.from({ length: 720 }, (_, i) => ({
      get clienteId() { reads++; return 'c' + (i % 60); },
      fecha: '2026-11-30'
    }))
  };
  const fn = new Function('datos', 'Date', block + '; return clientesConCompras();');
  const rows = fn(datos, FixedDate);
  assert.equal(rows.length, 60);
  assert.ok(rows.every(r => r.recencia === 1));
  assert.ok(reads <= 2000, 'expected bounded O(V) identity reads, got ' + reads);
});

test('L02 customer recency preserves legacy uncoercible fallback and genuine matched TypeError', () => {
  const customer = { id: 'a', nombre: 'Ada' };
  const sale = { clienteId: 'a', fecha: '2026-11-30' };
  const uncoercible = { toString: null };

  const cases = [
    ['unmatched orphan sale date', [customer], [sale, { clienteId: 'orphan', fecha: uncoercible }], 1],
    ['customer name unused for ID matching', [{ ...customer, nombre: uncoercible }], [sale], 1],
    ['no purchases and no name matching', [{ ...customer, nombre: uncoercible }], [], undefined]
  ];
  for (const [label, clientes, ventas, expectedDays] of cases) {
    const { indexed, historical } = runPair({ clientes, ventas });
    assert.equal(indexed[0].recencia, expectedDays, label);
    assert.deepEqual(indexed, historical, label);
  }

  const matchedBad = { clientes: [customer], ventas: [{ ...sale, fecha: uncoercible }] };
  const runIndexed = new Function('datos', 'Date', block + '; return clientesConCompras();');
  const runHistorical = new Function('datos', 'Date', block + '; return clientesConComprasHistoricas(Date.now());');
  assert.throws(() => runHistorical(structuredClone(matchedBad), FixedDate), TypeError);
  assert.throws(() => runIndexed(structuredClone(matchedBad), FixedDate), TypeError);
});

test('L02 customer recency matches historical oracle across 1000 seeded histories including homonyms, prototype keys, and pending dates', () => {
  let seed = 954;
  const rnd = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const names = ['', 'Ada', '  ada ', 'Ana', 'constructor', 'toString', '__proto__', null, undefined];
  const ids = ['', null, undefined, 'c1', 'c2', 'c3', 'constructor', 'toString', '__proto__', 0, 7];
  const dates = [
    '2026-11-30', '2026-11-15', '2026-12-01T00:02:00Z',
    '2026-12-02T00:00:00Z', 'not-a-date', '', null, '1969-12-31'
  ];

  for (let i = 0; i < 1000; i++) {
    const clientes = Array.from({ length: rnd(10) }, () => ({
      id: ids[rnd(ids.length)],
      nombre: names[rnd(names.length)],
      ...(rnd(6) === 0 ? { recencia: rnd(5) } : {})
    }));
    const ventas = Array.from({ length: rnd(18) }, () => ({
      clienteId: rnd(2) ? ids[rnd(ids.length)] : '',
      clienteNombre: names[rnd(names.length)],
      fecha: dates[rnd(dates.length)],
      anulada: rnd(6) === 0
    }));
    const { indexed, historical } = runPair({ clientes, ventas });
    assert.deepEqual(indexed, historical, 'history ' + i);
  }
});
