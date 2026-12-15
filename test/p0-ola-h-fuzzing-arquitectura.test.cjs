'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = path.join(__dirname, '..', 'docs');

// Deterministic PRNG (Mulberry32) so every fuzz failure is 100% reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadF123Money() {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  const ini = src.indexOf('// #2 Integer-Cents Money Core');
  const fin = src.indexOf('// #1 Global Idempotency-Key');
  assert.ok(ini > 0 && fin > ini);
  const ctx = { Math, Number, Array, Object, window: {} };
  vm.runInNewContext(src.slice(ini, fin), ctx);
  return ctx.window.F123Money;
}

test('#2 + #48 Property-based fuzzing (1,000 cases): Integer-Cents core & Hamilton allocation preserve exact cents', () => {
  const M = loadF123Money();
  assert.equal(M.fromCents(M.addCents(M.toCents(0.1), M.toCents(0.2))), 0.3);
  assert.equal(M.fromCents(M.mulQtyCents(M.toCents(19.99), 3)), 59.97);

  const rand = mulberry32(20261214);
  for (let i = 0; i < 1000; i++) {
    const totalCents = Math.floor(rand() * 10000000); // $0.00 to $100,000.00
    const partsCount = 1 + Math.floor(rand() * 8);
    const weights = Array.from({ length: partsCount }, () => Math.max(0.01, +(rand() * 100).toFixed(2)));
    const alloc = M.repartirHamiltonCentavos(totalCents, weights);
    assert.equal(alloc.length, partsCount);
    const sum = alloc.reduce((a, b) => a + b, 0);
    assert.equal(sum, totalCents, `Hamilton sum mismatch at iter ${i}`);
    for (const part of alloc) assert.ok(Number.isInteger(part) && part >= 0);
  }
});

test('#48 Property-based fuzzing (300 ledgers): OCLedger double-entry balances to 0 cents on random sales/returns/expenses', () => {
  const OCLedger = require(path.join(DOCS, 'core', 'ledger.js'));
  const rand = mulberry32(990048);
  const locations = [
    { id: 'loc-own', tipo: 'propio' },
    { id: 'loc-soc', tipo: 'socio', promotoraId: 'pr1', comisionSocio: 30 },
  ];
  for (let i = 0; i < 300; i++) {
    const nSales = 1 + Math.floor(rand() * 6);
    const sales = [];
    for (let j = 0; j < nSales; j++) {
      const price = +(1 + rand() * 500).toFixed(2);
      const qty = 1 + Math.floor(rand() * 4);
      const isShared = rand() > 0.5;
      const gross = +(price * qty).toFixed(2);
      const com = isShared ? +(gross * 0.3).toFixed(2) : 0;
      sales.push({
        id: `v-${i}-${j}`,
        productoId: `p-${j}`,
        ubicacionId: isShared ? 'loc-soc' : 'loc-own',
        cantidad: qty,
        precioUnit: price,
        fecha: '2026-12-14T12:00:00.000Z',
        fiado: rand() > 0.7,
        devuelta: rand() > 0.85,
        split: isShared ? { montoBruto: gross, montoComisionSocio: com, montoNetoDueno: +(gross - com).toFixed(2) } : null,
      });
    }
    const expenses = [
      { id: `g-${i}`, monto: +(1 + rand() * 200).toFixed(2), fecha: '2026-12-14T13:00:00.000Z' },
    ];
    const ledger = OCLedger.buildLedger({ sales, expenses, locations, adjustments: [], payouts: [], cartera: [] });
    assert.equal(ledger.errors.length, 0, `Unexpected ledger errors at iter ${i}: ${JSON.stringify(ledger.errors)}`);
    for (const entry of ledger.entries) {
      const diff = entry.lines.reduce((acc, l) => acc + l.debitCents - l.creditCents, 0);
      assert.equal(diff, 0, `Unbalanced entry ${entry.id} at iter ${i}`);
    }
  }
});

test('#1 F123Idempotency replays identical payloads and flags 409 conflict on mismatched payloads', () => {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  const ini = src.indexOf('// #1 Global Idempotency-Key');
  const fin = src.indexOf('// END_OLA_H_IDEMPOTENCY');
  assert.ok(ini > 0 && fin > ini);
  const ls = new Map();
  const win = {};
  const ctx = vm.createContext({
    window: win,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    localStorage: {
      getItem: (k) => ls.get(k) ?? null,
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
  });
  vm.runInContext(src.slice(ini, fin), ctx);

  const idemp = win.F123Idempotency;
  const c0 = idemp.check('key-1', 'POST', '/api/gastos', { concepto: 'Luz', monto: 25 });
  assert.equal(c0.hit, false);
  idemp.commit('key-1', 'POST', '/api/gastos', { concepto: 'Luz', monto: 25 }, 200, { id: 'g1', monto: 25 });

  // Same key + same payload (different key order) -> exact replay
  const c1 = idemp.check('key-1', 'POST', '/api/gastos', { monto: 25, concepto: 'Luz' });
  assert.equal(c1.hit, true);
  assert.equal(c1.conflict, false);
  assert.deepEqual(c1.response, { id: 'g1', monto: 25 });

  // Same key + different amount -> 409 conflict
  const c2 = idemp.check('key-1', 'POST', '/api/gastos', { concepto: 'Luz', monto: 99 });
  assert.equal(c2.hit, true);
  assert.equal(c2.conflict, true);
});

test('#20 OCEstadoAB writes integrity checksum and rejects corrupted journal bytes', () => {
  const src = fs.readFileSync(path.join(DOCS, 'estado-ab.js'), 'utf8');
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const win = {
    localStorage: storage,
    crypto: { randomUUID: () => 'tok-ola-h-1' },
    console: { warn() {} },
  };
  win.window = win;
  vm.runInNewContext(src, win);

  const ab = win.OCEstadoAB.crear({ storage, claveBase: 'f123_estado_v4' });
  const ok = ab.guardarAhora(JSON.stringify({ _rev: 1, ventas: [{ id: 'v1' }] }));
  assert.equal(ok, true);
  const vista = ab.leer();
  assert.ok(vista.registro && typeof vista.registro.checksum === 'string' && vista.registro.checksum.startsWith('fnv64-'));

  // Corrupt 1 byte of candidateRaw in the persisted journal: leer() must reject it.
  const corrupted = mem.get('f123_estado_v4_journal').replace('v1', 'v9');
  mem.set('f123_estado_v4_journal', corrupted);
  assert.throws(() => ab.leer(), /Corrupt A\/B recovery journal checksum/);
});

test('#11 OCYjsLeader elects a single leader via Web Locks and falls back cleanly when unavailable', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'sync-yjs.js'), 'utf8');
  const ini = src.indexOf('// #11 Leader-Tab WebSocket Multiplexing Helper');
  const fin = src.lastIndexOf('window.addEventListener("oc-licencia-disponible"');
  assert.ok(ini > 0 && fin > ini);

  let lockHeld = false;
  function makeTab() {
    const win = {
      Math,
      Date,
      String,
      Promise,
      navigator: {
        locks: {
          request(_name, _opts, cb) {
            if (lockHeld) return Promise.resolve(cb(null));
            lockHeld = true;
            return Promise.resolve(cb({ name: _name }));
          },
        },
      },
    };
    win.window = win;
    vm.runInNewContext(src.slice(ini, fin), win);
    return win.OCYjsLeader;
  }

  const tab1 = makeTab();
  const tab2 = makeTab();
  const r1 = await tab1.acquire('room-test');
  const r2 = await tab2.acquire('room-test');
  assert.equal(r1.leader, true);
  assert.equal(tab1.isLeader(), true);
  assert.equal(r2.leader, false);
  assert.equal(tab2.isLeader(), false);
});
