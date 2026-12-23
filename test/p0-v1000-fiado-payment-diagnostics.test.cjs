'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('hechos.js keeps PR #1199 ledger-<32hex> stream recovery, ignores malformed legacy IDs, and records ultimoError', async () => {
  const src = read('docs/hechos.js');
  const ls = new Map();
  ls.set('f123_owned', JSON.stringify({ instanceId: 'inst' }));
  ls.set('f123_hechos_meta_v1', JSON.stringify({ instanceId: 'inst', contador: 12, reloj: { inst: 12 }, ultimoHash: 'h12' }));
  const rows = [
    { id: 'inst-10', instanceId: 'inst', autor: 'admin', reloj: { inst: 10 }, ts: 100, tipo: 'cartera_cargo', datos: { clienteId: 'c1', monto: 5 }, hashPrevio: '', hash: 'h10' },
    { id: 'inst-legacy-x', instanceId: 'inst', autor: 'admin', reloj: {}, ts: 101, tipo: 'nota', datos: {}, hashPrevio: '', hash: 'hx' },
  ];
  let failWrite = false;
  function makeReq(run, tx, doneOne) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try { req.result = run(); req.onsuccess && req.onsuccess({ target: req }); doneOne(); }
      catch (e) { req.error = e; tx.error = e; req.onerror && req.onerror({ target: req }); queueMicrotask(() => tx.onerror && tx.onerror({ target: tx })); }
    });
    return req;
  }
  const fakeDB = {
    objectStoreNames: { contains: (n) => n === 'hechos' },
    transaction: () => {
      const tx = { error: null, oncomplete: null, onerror: null, onabort: null, abort: () => { queueMicrotask(() => tx.onabort && tx.onabort()); } };
      let pending = 0;
      const doneOne = () => { if (--pending === 0 && !tx.error) queueMicrotask(() => tx.oncomplete && tx.oncomplete()); };
      tx.objectStore = () => ({
        indexNames: { contains: () => false },
        getAll: () => { pending++; return makeReq(() => rows.slice(), tx, doneOne); },
        count: () => { pending++; return makeReq(() => rows.length, tx, doneOne); },
        add: (h) => {
          pending++;
          return makeReq(() => {
            if (failWrite) throw Object.assign(new Error('quota reached'), { name: 'QuotaExceededError' });
            if (rows.some((r) => r.id === h.id)) throw Object.assign(new Error('dup'), { name: 'ConstraintError' });
            rows.push(h);
            return h.id;
          }, tx, doneOne);
        },
      });
      return tx;
    },
    close: () => {},
  };
  const ctx = {
    localStorage: {
      getItem: (k) => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    indexedDB: {
      open: () => {
        const req = { result: fakeDB, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onsuccess && req.onsuccess({ target: req }));
        return req;
      },
      databases: async () => [],
    },
    crypto: {
      getRandomValues: (arr) => crypto.randomFillSync(arr),
      subtle: { digest: async () => new Uint8Array([1, 2, 3, 4]).buffer },
    },
    TextEncoder,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    dispatchEvent: () => {},
    addEventListener: () => {},
    setTimeout, clearTimeout, Date, Math, Number, String, Array, Object, JSON, Promise, Error, DOMException, console,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);

  // Must NOT fail with NaN on inst-legacy-x and must switch to a new ledger-<32hex> stream per PR #1199
  const saved1 = await ctx.AMG.Hechos.registrar('cartera_cargo', { clienteId: 'c1', monto: 3.5, opId: 'op-new-1' });
  assert.ok(saved1, 'new credit fact must succeed going forward');
  assert.match(saved1.instanceId, /^ledger-[a-f0-9]{32}$/);
  assert.equal(saved1.id, saved1.instanceId + '-1');
  assert.equal(ctx.AMG.Hechos.ultimoError(), null);

  // Repeating opId returns existing receipt (no duplicate charge)
  const savedDup = await ctx.AMG.Hechos.registrar('cartera_cargo', { clienteId: 'c1', monto: 3.5, opId: 'op-new-1' }, {
    repetido: (list) => list.find((h) => h.datos && h.datos.opId === 'op-new-1') || null,
  });
  assert.equal(savedDup.id, saved1.id);
  assert.equal(rows.length, 3);

  // Subsequent payment continues cleanly on the new ledger stream
  const saved2 = await ctx.AMG.Hechos.registrar('cartera_abono', { clienteId: 'c1', monto: 3.5, opId: 'op-pay-1' });
  assert.equal(saved2.id, saved1.instanceId + '-2');
  assert.equal(rows.length, 4);

  // When a write fails (e.g. QuotaExceededError), ultimoError captures non-PII diagnostic detail
  failWrite = true;
  const failed = await ctx.AMG.Hechos.registrar('cartera_abono', { clienteId: 'c1', monto: 1, opId: 'op-fail-1' });
  assert.equal(failed, null);
  const ue = ctx.AMG.Hechos.ultimoError();
  assert.ok(ue && ue.name === 'QuotaExceededError');
  assert.match(ue.message, /quota reached/);
});

test('cartera.js surfaces AMG.Hechos.ultimoError detail when fact write returns null', () => {
  const src = read('docs/cartera.js');
  assert.match(src, /AMG\.Hechos\.ultimoError/);
  assert.match(src, /cartera: no se pudo guardar el hecho"\s*\+\s*det/);
});

test('fiado sale posting uses server montoVenta and appends HTTP/error detail on failure', () => {
  const mb = read('docs/mock-backend.js');
  const app = read('src/app/app-inline-01.js');
  assert.match(mb, /montoVenta:\s*\+montoBruto\.toFixed\(2\)/);
  assert.match(app, /data\.montoVenta/);
  assert.match(app, /Debt posting failed \(\$\{deudaRes\.status\}\$\{_det\}\)/);
  assert.match(app, /The sale was recorded, but the debt could not be confirmed\. Check the customer's balance first; do not repeat the sale\."\)\s*\+\s*_causaFiado/);
});

test('plan-pagos-ui errorAsignacion preserves exact message and appends safe status/message detail', () => {
  const src = read('docs/plan-pagos-ui.js');
  const fnStart = src.indexOf('var errorAsignacion = function (e)');
  const fnEnd = src.indexOf('\n      async function finalizar()', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const msg = { style: {}, textContent: '' };
  const fn = new Function('msg', 'pendienteAsignacion', 'es', src.slice(fnStart, fnEnd) + '\nreturn errorAsignacion;')(msg, { abonoId: null }, false);

  const err = new Error('cartera: no se pudo guardar el hecho [QuotaExceededError: quota]');
  err.status = 400;
  fn(err);
  assert.match(msg.textContent, /^Payment unconfirmed\. Resume with the same reference\./);
  assert.match(msg.textContent, /HTTP 400:/);
  assert.match(msg.textContent, /QuotaExceededError/);
});

test('auth-ui and avanzado-extra render f123-shell-v1000 as pre-1.0 v0.10.00', () => {
  const auth = read('docs/auth-ui.js');
  const av = read('docs/avanzado-extra.js');
  assert.match(auth, /n >= 100 && n < 10000/);
  assert.match(av, /n >= 100 && n < 10000/);
});
