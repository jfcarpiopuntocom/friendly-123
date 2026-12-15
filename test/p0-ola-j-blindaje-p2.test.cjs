'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = process.env.OLA_J_DOCS || path.join(__dirname, '..', 'docs');

test('#37 dashboard-updates.js BFCache guard fires registered re-hydration hooks on persisted pageshow', () => {
  const src = fs.readFileSync(path.join(DOCS, 'dashboard-updates.js'), 'utf8');
  const listeners = {};
  const diag = [];
  const env = {
    Date, Math, JSON, String, Array, Promise, RegExp, setInterval() {}, setTimeout() {}, clearTimeout() {},
    document: { querySelector: () => null, getElementById: () => null, addEventListener() {} },
    navigator: {},
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  let hydrated = 0;
  env.F123BfcacheGuard.onRestore(() => { hydrated++; });
  listeners.pageshow({ persisted: false });
  assert.equal(hydrated, 0);
  listeners.pageshow({ persisted: true });
  assert.equal(hydrated, 1);
  assert.equal(env.F123BfcacheGuard.stats().restores, 1);
  assert.equal(diag.some((e) => e.t === 'BFCACHE_RESTORE'), true);
});

test('#32 device-identity.js Idle Auto-Lock pauses during active money lock and locks after timeout', () => {
  const src = fs.readFileSync(path.join(DOCS, 'device-identity.js'), 'utf8');
  let moneyLocked = true;
  const env = {
    Date, Math, Number, String, Array, Object,
    localStorage: { getItem: () => null, setItem() {} },
    F123MoneyLock: { isLocked: () => moneyLocked },
  };
  env.window = env;
  env.globalThis = env;
  vm.runInNewContext(src, env);

  let lockCalls = 0;
  env.F123IdleLock.configure(60000);
  env.F123IdleLock.onLock(() => { lockCalls++; });
  env.F123IdleLock.touch(1000);

  // Even past timeout, active money lock prevents auto-lock.
  assert.equal(env.F123IdleLock.check(70000), false);
  assert.equal(lockCalls, 0);

  // Once money lock clears, idle timeout triggers lock.
  moneyLocked = false;
  assert.equal(env.F123IdleLock.check(70000), true);
  assert.equal(lockCalls, 1);
  assert.equal(env.F123IdleLock.isLocked(), true);
});

test('#42 device-identity.js Optimistic State Scent tracks saving -> saved and runs rollback on failure', () => {
  const src = fs.readFileSync(path.join(DOCS, 'device-identity.js'), 'utf8');
  const env = {
    Date, Math, Number, String, Array, Object,
    localStorage: { getItem: () => null, setItem() {} },
  };
  env.window = env;
  env.globalThis = env;
  vm.runInNewContext(src, env);

  const scent = env.F123OptimisticScent;
  scent.begin('v1', 'Sale #1');
  assert.equal(scent.pendingCount(), 1);
  scent.confirm('v1');
  assert.equal(scent.get('v1').status, 'saved');
  assert.equal(scent.pendingCount(), 0);

  let rolledBack = '';
  scent.begin('v2', 'Sale #2', (why) => { rolledBack = why; });
  scent.fail('v2', 'quota_full');
  assert.equal(scent.get('v2').status, 'retry_needed');
  assert.equal(rolledBack, 'quota_full');
});

test('#7 invariantes.js OCCarteraGuard enforces exact-cent credit limit and overdue aging gate', () => {
  const src = fs.readFileSync(path.join(DOCS, 'invariantes.js'), 'utf8');
  const env = { Math, Number, Array, Object, Map, globalThis: {} };
  env.window = env;
  vm.runInNewContext(src, env);

  const ok = env.OCCarteraGuard.evaluarCredito({ saldoActual: 20, nuevoCargo: 15.5, limite: 50, diasMora: 10, maxDiasMora: 30 });
  assert.equal(ok.permitido, true);
  assert.equal(ok.disponibleCentavos, 3000);
  assert.equal(ok.tramoMora, '1-30');

  const overLimit = env.OCCarteraGuard.evaluarCredito({ saldoActual: 40, nuevoCargo: 10.01, limite: 50, diasMora: 0 });
  assert.equal(overLimit.permitido, false);
  assert.equal(overLimit.motivo, 'limite-excedido');

  const overdue = env.OCCarteraGuard.evaluarCredito({ saldoActual: 10, nuevoCargo: 5, limite: 100, diasMora: 65, maxDiasMora: 30 });
  assert.equal(overdue.permitido, false);
  assert.equal(overdue.motivo, 'mora-vencida');
  assert.equal(overdue.tramoMora, '61-90');
});

test('#50 device-identity.js F123PerfWatchdog records long tasks and memory snapshots without throwing', () => {
  const src = fs.readFileSync(path.join(DOCS, 'device-identity.js'), 'utf8');
  const diag = [];
  const env = {
    Date, Math, Number, String, Array, Object,
    localStorage: { getItem: () => null, setItem() {} },
    performance: { memory: { usedJSHeapSize: 50 * 1048576, jsHeapSizeLimit: 200 * 1048576 } },
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
  };
  env.window = env;
  env.globalThis = env;
  vm.runInNewContext(src, env);

  env.F123PerfWatchdog.recordTask(25);
  env.F123PerfWatchdog.recordTask(240);
  const mem = env.F123PerfWatchdog.sampleMemory();
  const st = env.F123PerfWatchdog.stats();
  assert.equal(st.longTasks, 1);
  assert.equal(st.maxTaskMs, 240);
  assert.equal(mem.usedMB, 50);
  assert.equal(diag.some((e) => e.t === 'LONG_TASK'), true);
});
