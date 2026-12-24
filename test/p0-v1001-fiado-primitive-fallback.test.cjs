'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('hechos.js degrades cleanly without Web Crypto, skips malformed legacy IDs, and exposes ultimoError()', async () => {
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
  // Deliberately omit crypto.getRandomValues to prove primitive Math.random fallback works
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
    crypto: undefined,
    TextEncoder,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    dispatchEvent: () => {},
    addEventListener: () => {},
    setTimeout, clearTimeout, Date, Math, Number, String, Array, Object, JSON, Promise, Error, DOMException, console,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);

  const saved = await ctx.AMG.Hechos.registrar('cartera_cargo', { clienteId: 'c1', monto: 5, opId: 'op-1' });
  assert.ok(saved, 'must continue working even with malformed legacy ID and missing Web Crypto');
  assert.match(saved.instanceId, /^ledger-[a-f0-9]{32}$/);
  assert.equal(saved.id, saved.instanceId + '-1');
  assert.equal(ctx.AMG.Hechos.ultimoError(), null);

  failWrite = true;
  const failed = await ctx.AMG.Hechos.registrar('cartera_abono', { clienteId: 'c1', monto: 1, opId: 'op-fail' });
  assert.equal(failed, null);
  const ue = ctx.AMG.Hechos.ultimoError();
  assert.ok(ue && ue.name === 'QuotaExceededError');
  assert.match(ue.message, /quota reached/);
});

test('cartera.js uses _errorHecho with AMG.Hechos.ultimoError across all 4 write paths', () => {
  const src = read('docs/cartera.js');
  assert.match(src, /function _errorHecho\(base\)/);
  assert.match(src, /AMG\.Hechos\.ultimoError/);
  assert.equal((src.match(/throw _errorHecho\(/g) || []).length, 4);
});

test('fiado posting retries once on transient failure and appends exact HTTP/error detail', () => {
  const app = read('src/app/app-inline-01.js');
  assert.match(app, /if \(deudaRes\.status >= 500\) deudaRes = await _postFiar\(\)/);
  assert.match(app, /Debt posting failed \(\$\{deudaRes\.status\}\$\{_det\}\)/);
  assert.match(app, /_causaFiado/);
});

test('plan-pagos-ui errorAsignacion, direct payment, reversal, and /aplicar 503 preserve exact error details', () => {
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
  assert.match(src, /var _stAb = e && e\.status \? \("HTTP " \+ e\.status \+ ": "\) : ""/);
  assert.match(src, /_errRev = " \(HTTP " \+ res\.status/);
  const mb = read('docs/mock-backend.js');
  assert.match(mb, /Payment saved, but allocation not confirmed\." \+ _detA/);
});

test('hechos.js sanitizes corrupt localStorage meta.contador (Infinity/float) and keeps writing', async () => {
  const src = read('docs/hechos.js');
  const ls = new Map();
  ls.set('f123_owned', JSON.stringify({ instanceId: 'inst' }));
  ls.set('f123_hechos_meta_v1', JSON.stringify({ instanceId: 'inst', contador: 1e309, reloj: {}, ultimoHash: '' }));
  const rows = [];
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
        add: (h) => { pending++; return makeReq(() => { rows.push(h); return h.id; }, tx, doneOne); },
      });
      return tx;
    },
    close: () => {},
  };
  const ctx = {
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    indexedDB: { open: () => { const req = { result: fakeDB, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null }; queueMicrotask(() => req.onsuccess && req.onsuccess({ target: req })); return req; }, databases: async () => [] },
    crypto: undefined, TextEncoder,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    dispatchEvent: () => {}, addEventListener: () => {},
    setTimeout, clearTimeout, Date, Math, Number, String, Array, Object, JSON, Promise, Error, DOMException, console,
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  const saved = await ctx.AMG.Hechos.registrar('cartera_cargo', { clienteId: 'c1', monto: 2 });
  assert.ok(saved, 'corrupt meta.contador must never block writing a new entry');
  assert.equal(saved.id, 'inst-1');
});
