'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = process.env.OLA_K_DOCS || path.join(__dirname, '..', 'docs');

test('#8 caja-chica.js OCCajaGuard reconciles cash drawer in exact cents', () => {
  const src = fs.readFileSync(path.join(DOCS, 'caja-chica.js'), 'utf8');
  const env = { Math, Number, String, Array, Object, Promise };
  env.window = env;
  vm.runInNewContext(src, env);

  const exact = env.OCCajaGuard.cuadrarCaja({ apertura: 50, ingresos: 120.5, egresos: 20.5, retiros: 50, contado: 100 });
  assert.equal(exact.estado, 'exacto');
  assert.equal(exact.diferenciaCentavos, 0);
  assert.equal(exact.alerta, false);

  const short = env.OCCajaGuard.cuadrarCaja({ apertura: 50, ingresos: 100, egresos: 0, retiros: 0, contado: 145, tolerancia: 1 });
  assert.equal(short.estado, 'faltante');
  assert.equal(short.diferenciaCentavos, -500);
  assert.equal(short.alerta, true);
});

test('#15 device-identity.js F123ConflictScent records bounded sync conflict evidence', () => {
  const src = fs.readFileSync(path.join(DOCS, 'device-identity.js'), 'utf8');
  const diag = [];
  const env = {
    Date, Math, Number, String, Array, Object,
    localStorage: { getItem: () => null, setItem() {} },
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
  };
  env.window = env;
  env.globalThis = env;
  vm.runInNewContext(src, env);

  for (let i = 0; i < 60; i++) {
    env.F123ConflictScent.record('venta', 'v' + i, 'r1', 'r2', 'lww');
  }
  assert.equal(env.F123ConflictScent.count(), 50);
  assert.equal(diag.some((e) => e.t === 'SYNC_CONFLICT'), true);
});

test('#26 invariantes.js verificarMigracion catches dropped records and cent deltas', () => {
  const src = fs.readFileSync(path.join(DOCS, 'invariantes.js'), 'utf8');
  const env = { Math, Number, Array, Object, Map, globalThis: {} };
  env.window = env;
  vm.runInNewContext(src, env);

  const before = { ventas: [{ id: '1', precioUnit: 10, cantidad: 2 }, { id: '2', precioUnit: 5.5, cantidad: 1 }] };
  const afterOk = { ventas: [{ id: '1', precioUnit: 10, cantidad: 2 }, { id: '2', precioUnit: 5.5, cantidad: 1 }] };
  assert.equal(env.OCInvariantes.verificarMigracion(before, afterOk).ok, true);

  const afterDrop = { ventas: [{ id: '1', precioUnit: 10, cantidad: 2 }] };
  const res = env.OCInvariantes.verificarMigracion(before, afterDrop);
  assert.equal(res.ok, false);
  assert.equal(res.dropped, 1);
  assert.equal(res.deltaCents, -550);
});

test('#44 red-segura.js F123Capabilities classifies full, degraded, and offline-minimal tiers', () => {
  const src = fs.readFileSync(path.join(DOCS, 'red-segura.js'), 'utf8');
  const fullEnv = {
    Date, JSON, String, Promise, indexedDB: {},
    crypto: { subtle: {} },
    navigator: { serviceWorker: {}, locks: {}, onLine: true },
    BroadcastChannel: function () {},
    console: { warn() {} },
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' }, text: async () => '{}' }),
  };
  fullEnv.window = fullEnv;
  vm.runInNewContext(src, fullEnv);
  assert.equal(fullEnv.F123Capabilities.evaluar().tier, 'full');

  const minEnv = {
    Date, JSON, String, Promise,
    navigator: { onLine: false },
    console: { warn() {} },
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' }, text: async () => '{}' }),
  };
  minEnv.window = minEnv;
  vm.runInNewContext(src, minEnv);
  assert.equal(minEnv.F123Capabilities.evaluar().tier, 'offline-minimal');
});

test('#49 Ola K readiness contract verifies all Ola K shell modules stay under 10KB threshold', () => {
  for (const f of ['caja-chica.js', 'device-identity.js', 'invariantes.js', 'red-segura.js']) {
    const bytes = fs.statSync(path.join(DOCS, f)).size;
    assert.ok(bytes < 10240, `${f} exceeded 10KB threshold: ${bytes}`);
  }
});
