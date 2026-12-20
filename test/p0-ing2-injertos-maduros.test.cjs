'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = path.join(__dirname, '..', 'docs');
const OCLedger = require(path.join(DOCS, 'core', 'ledger.js'));

function loadPlanPagos(fileName) {
  const src = fs.readFileSync(path.join(DOCS, fileName), 'utf8');
  const env = { Date, Math, Number, String, Array, Object, Boolean, RegExp, JSON, parseInt, parseFloat, isNaN, isFinite };
  env.window = env;
  env.globalThis = env;
  vm.runInNewContext(src, env);
  return env.AMG.PlanPagos;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

test('v0.9.95 Graft 1 · RFC 8785 JCS canonicalJson in OCLedger and AuditStore hash-chain survives nested key reordering', () => {
  const a = { id: 'v1', datos: { monto: 2000, nested: { z: 1, a: -0, list: [1, undefined, 2] } } };
  const b = { datos: { nested: { a: 0, list: [1, null, 2], z: 1 }, monto: 2000 }, id: 'v1' };
  assert.equal(OCLedger.canonicalJson(a), OCLedger.canonicalJson(b));
  assert.equal(OCLedger.canonicalJson({ b: 2, a: -0, c: undefined }), '{"a":0,"b":2}');

  // AuditStore sealRecord + verifyChain with reordered payload keys
  const auditSrc = fs.readFileSync(path.join(DOCS, 'audit-store.js'), 'utf8');
  const env = {
    Date, Math, Number, String, Array, Object, JSON, Promise,
    AMG_FLAGS: { auditStoreEnabled: false },
    console: { info() {}, warn() {} },
  };
  env.window = env;
  vm.runInNewContext(auditSrc, env);

  const rec = env.AMG.AuditStore.sealRecord({ id: 'r1', ts: 1000, type: 'abono:completado', payload: { b: 2, a: 1 } });
  const reordered = Object.assign({}, rec, { payload: { a: 1, b: 2 } });
  assert.equal(env.AMG.AuditStore.verifyChain([reordered]).ok, true);
});

test('v0.9.95 Graft 2 · plan-pagos.js and plan-pagos.min.js parse ISO YYYY-MM-DD without UTC-5 local shift', () => {
  for (const file of ['plan-pagos.js', 'plan-pagos.min.js']) {
    const pp = loadPlanPagos(file);
    const d0 = pp._sumarPeriodos('2026-10-01', 'mensual', 0);
    assert.equal(d0.getFullYear(), 2026, file);
    assert.equal(d0.getMonth(), 9, file); // October = 9
    assert.equal(d0.getDate(), 1, `${file} must keep day=1 even in UTC-5 timezones`);

    const dFeb = pp._sumarPeriodos('2026-01-31', 'mensual', 1, 31);
    assert.equal(dFeb.getMonth(), 1, file);
    assert.equal(dFeb.getDate(), 28, file);

    const dMar = pp._sumarPeriodos('2026-01-31', 'mensual', 2, 31);
    assert.equal(dMar.getMonth(), 2, file);
    assert.equal(dMar.getDate(), 31, file);

    assert.equal(pp.fechaEnPalabras('2026-10-01'), 'October 1', `${file} fechaEnPalabras must not shift to September 30`);
  }
});

test('v0.9.95 Graft 3 · OCLedger.reconciliarPostMerge enforces 1-of-N reversals, closed-period quarantine and overdraft/dup flags', () => {
  const facts = [
    { opId: 'f-oct', tipo: 'FIADO', clienteId: 'c1', centavos: 5000, fecha: '2026-10-10', deviceId: 'pc', hlcWallMs: 1000, hlcLogical: 0 },
    { opId: 'close-oct', tipo: 'CIERRE_MES', mes: '2026-10', deviceId: 'pc', hlcWallMs: 2000, hlcLogical: 0 },
    { opId: 'f-late', tipo: 'FIADO', clienteId: 'c1', centavos: 6000, fecha: '2026-10-25', deviceId: 'iphone', hlcWallMs: 3000, hlcLogical: 0 },
    { opId: 'a1', tipo: 'ABONO', clienteId: 'c1', centavos: 2000, metodoPago: 'efectivo', fecha: '2026-11-02', deviceId: 'pc', hlcWallMs: 4000, hlcLogical: 0 },
    { opId: 'a2', tipo: 'ABONO', clienteId: 'c1', centavos: 2000, metodoPago: 'efectivo', fecha: '2026-11-02', deviceId: 'iphone', hlcWallMs: 4050, hlcLogical: 0 },
    { opId: 'rev1', tipo: 'DEV_ABONO', clienteId: 'c1', centavos: 2000, reversesReceiptId: 'a1', fecha: '2026-11-03', deviceId: 'devA', hlcWallMs: 5000, hlcLogical: 0 },
    { opId: 'rev2', tipo: 'DEV_ABONO', clienteId: 'c1', centavos: 2000, reversesReceiptId: 'a1', fecha: '2026-11-03', deviceId: 'devB', hlcWallMs: 5000, hlcLogical: 0 },
  ];

  const r1 = OCLedger.reconciliarPostMerge(facts, { creditLimits: { c1: 10000 } });
  const r2 = OCLedger.reconciliarPostMerge(facts.slice().reverse(), { creditLimits: { c1: 10000 } });

  assert.equal(r1.stateCanonical, r2.stateCanonical);
  assert.equal(r1.ledgerBalanced, true);
  assert.equal(r1.periodTotals['2026-10'].fiadosCents, 5000);
  assert.equal(r1.periodTotals['2026-11'].extemporaneos, 1);
  assert.equal(r1.debtByClient.c1, 9000);
  assert.ok(r1.exceptions.some((e) => e.code === 'EXTEMPORANEO_POST_CIERRE'));
  assert.ok(r1.exceptions.some((e) => e.code === 'OFFLINE_CREDIT_LIMIT_OVERDRAFT'));
  assert.ok(r1.exceptions.some((e) => e.code === 'SUSPICIOUS_HUMAN_DUPLICATE'));
  assert.ok(r1.exceptions.some((e) => e.code === 'IGNORED_DUPLICATE_REVERSAL' && e.opId === 'rev2'));
});

test('v0.9.95 Graft 4 · idb-archivo.js deterministic fallback ID and F123WriteCoord exclusive lock', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'idb-archivo.js'), 'utf8');
  const env = {
    Date, Math, Number, String, Array, Object, JSON, Promise, Error, setTimeout, clearTimeout,
    console: { error() {} },
    indexedDB: undefined,
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const id1 = env.OCArchivo._idDeterminista({ tipo: 'ABONO', fecha: '2026-12-20', clienteId: 'c1', monto: 15 }, 0);
  const id2 = env.OCArchivo._idDeterminista({ monto: 15, clienteId: 'c1', fecha: '2026-12-20', tipo: 'ABONO' }, 0);
  assert.equal(id1, id2);

  let active = 0, maxActive = 0;
  await Promise.all([1, 2, 3].map(() => env.F123WriteCoord.runExclusive(async () => {
    active++;
    if (active > maxActive) maxActive = active;
    await new Promise((r) => setTimeout(r, 5));
    active--;
  })));
  assert.equal(maxActive, 1);
});

test('v0.9.95 Graft 5 · Stateful property-based fuzzing (1,000 multi-device partitions, clock skews & merges)', () => {
  const rng = mulberry32(20261220);
  const days = ['2026-10-05', '2026-10-20', '2026-11-04', '2026-11-18', '2026-12-01', '2026-12-20'];

  for (let run = 0; run < 1000; run++) {
    const facts = [];
    const abonos = [];
    let wall = 1700000000000;
    let closedOct = false;
    const nOps = 6 + Math.floor(rng() * 12);

    for (let i = 0; i < nOps; i++) {
      const skew = Math.floor((rng() - 0.5) * 2 * 86400000);
      wall += 1000 + Math.floor(rng() * 4000);
      const deviceId = rng() < 0.5 ? 'devA' : 'devB';
      const clienteId = rng() < 0.5 ? 'c1' : 'c2';
      const fecha = days[Math.floor(rng() * days.length)];
      const centavos = 1 + Math.floor(rng() * 20000);
      const r = rng();

      if (r < 0.12 && !closedOct) {
        closedOct = true;
        facts.push({ opId: `c-${run}-${i}`, tipo: 'CIERRE_MES', mes: '2026-10', deviceId, hlcWallMs: wall, hlcLogical: 0 });
      } else if (r < 0.52) {
        facts.push({ opId: `f-${run}-${i}`, tipo: 'FIADO', clienteId, centavos, fecha, deviceId, hlcWallMs: wall + skew, hlcLogical: i });
      } else if (r < 0.82) {
        const opId = `a-${run}-${i}`;
        abonos.push({ opId, clienteId, centavos });
        facts.push({ opId, tipo: 'ABONO', clienteId, centavos, metodoPago: 'efectivo', fecha, deviceId, hlcWallMs: wall + skew, hlcLogical: i });
      } else if (abonos.length > 0) {
        const t = abonos[Math.floor(rng() * abonos.length)];
        facts.push({ opId: `r-${run}-${i}`, tipo: 'DEV_ABONO', clienteId: t.clienteId, centavos: t.centavos, reversesReceiptId: t.opId, fecha, deviceId, hlcWallMs: wall + skew, hlcLogical: i });
      }
    }

    const chaos = shuffle(facts.concat(facts.slice(0, Math.ceil(facts.length / 2))), rng);
    const rA = OCLedger.reconciliarPostMerge(facts, { creditLimits: { c1: 50000, c2: 50000 } });
    const rB = OCLedger.reconciliarPostMerge(chaos, { creditLimits: { c1: 50000, c2: 50000 } });
    assert.equal(rA.stateCanonical, rB.stateCanonical);
    assert.equal(rA.ledgerBalanced, true);
    const sumDebt = Object.values(rA.debtByClient).reduce((x, y) => x + y, 0);
    const sumNet = Object.values(rA.periodTotals).reduce((x, p) => x + p.netDeltaCents, 0);
    assert.equal(sumDebt, sumNet);
  }
});
