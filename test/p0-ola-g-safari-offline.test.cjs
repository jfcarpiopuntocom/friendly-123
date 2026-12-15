'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = path.join(__dirname, '..', 'docs');

test('#23 storage-durabilidad.js detects iOS Safari non-standalone 7-day ITP risk and logs IOS_ITP_RISK', () => {
  const src = fs.readFileSync(path.join(DOCS, 'storage-durabilidad.js'), 'utf8');
  const ls = new Map();
  const diag = [];
  const env = {
    Date,
    JSON,
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      standalone: false,
      platform: 'iPhone',
      maxTouchPoints: 5,
    },
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)) },
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const r = env.OCStorageDurable.riesgoItpSafari();
  assert.equal(r.esIos, true);
  assert.equal(r.standalone, false);
  assert.equal(r.enRiesgo, true);
  assert.equal(r.diasLimite, 7);
  assert.equal(diag.filter((e) => e.t === 'IOS_ITP_RISK').length, 1);
});

test('#12 sync-outbox.js DLQ quarantines poison-pill ops after maxRetries and bounds storage', () => {
  const src = fs.readFileSync(path.join(DOCS, 'sync-outbox.js'), 'utf8');
  const ls = new Map();
  const diag = [];
  const env = {
    Date,
    JSON,
    Math,
    Object,
    Array,
    localStorage: {
      getItem: (k) => ls.get(k) ?? null,
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: (k) => ls.delete(k),
    },
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
    console: { warn() {} },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const dlq = env.OCOutbox.dlq;
  assert.equal(dlq.count(), 0);
  assert.equal(dlq.recordFailure('op-bad', { opId: 'op-bad' }, 'bad-schema', 3).quarantined, false);
  assert.equal(dlq.recordFailure('op-bad', { opId: 'op-bad' }, 'bad-schema', 3).quarantined, false);
  const third = dlq.recordFailure('op-bad', { opId: 'op-bad' }, 'bad-schema', 3);
  assert.equal(third.quarantined, true);
  assert.equal(dlq.count(), 1);
  assert.equal(dlq.list()[0].id, 'op-bad');
  assert.equal(diag.some((e) => e.t === 'OUTBOX_DLQ_QUARANTINE'), true);
  dlq.clear();
  assert.equal(dlq.count(), 0);
});

test('#21 idb-archivo.js includes zombie-connection retry and transaction watchdog', () => {
  const src = fs.readFileSync(path.join(DOCS, 'idb-archivo.js'), 'utf8');
  assert.match(src, /function _esConexionZombie\(/);
  assert.match(src, /function _conWatchdogTx\(/);
  assert.match(src, /IDB_WATCHDOG/);
});

test('#35 F123UpdateGuard blocks SW reload while money action or critical modal is active', () => {
  const src = fs.readFileSync(path.join(DOCS, 'ui-actions.js'), 'utf8');
  let openModal = false;
  let resolveSale;
  const env = {
    Date,
    AMG_FLAGS: { uiActionsEnabled: true },
    AMG: { EventBus: { emit() {} } },
    console: { info() {}, warn() {} },
    document: {
      addEventListener() {},
      getElementById: (id) => (openModal && id === 'plan-pagos-modal' ? { id } : null),
    },
    addEventListener() {},
    venderUno: () => new Promise((r) => { resolveSale = r; }),
  };
  env.window = env;
  vm.runInNewContext(src, env);

  assert.equal(env.F123UpdateGuard.busy(), false);
  env.venderUno('p1');
  assert.equal(env.F123UpdateGuard.busy(), true);
  resolveSale({ ok: true });

  env.F123UpdateGuard.markBusy('checkout');
  assert.equal(env.F123UpdateGuard.busy(), true);
  env.F123UpdateGuard.clearBusy('checkout');
  openModal = true;
  assert.equal(env.F123UpdateGuard.busy(), true);
  openModal = false;

  const updSrc = fs.readFileSync(path.join(DOCS, 'dashboard-updates.js'), 'utf8');
  assert.match(updSrc, /F123UpdateGuard\.busy\(\)/);
});

test('#36 cargador.js boot watchdog renders non-destructive recovery card if startup stalls', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'cargador.js'), 'utf8');
  const appended = [];
  const diag = [];
  let scheduledCb = null;
  const env = {
    Date,
    Promise,
    setTimeout(cb) { scheduledCb = cb; return 1; },
    clearTimeout() {},
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
    document: {
      getElementById: () => null,
      createElement(tag) {
        return { tagName: tag.toUpperCase(), style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, innerHTML: '' };
      },
      body: { appendChild(el) { appended.push(el); } },
    },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  env.OCCargador.iniciarBootWatchdog(5000);
  assert.equal(typeof scheduledCb, 'function');
  scheduledCb();
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'f123-boot-watchdog');
  assert.match(appended[0].innerHTML, /reenganchar\.html\?desde=boot-watchdog/);
  assert.equal(diag.some((e) => e.t === 'BOOT_WATCHDOG_SHOWN'), true);
});

test('#22 F123SafeMode enters read-only mode and mock-backend enforces 507 SAFE_MODE_READONLY', () => {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  const ini = src.indexOf('// #22 Emergency Read-Only Safe Mode');
  const fin = src.indexOf('// Local-first:');
  assert.ok(ini > 0 && fin > ini);
  const events = [];
  const win = {
    F123Diag: { record() {} },
    dispatchEvent(ev) { events.push(ev); },
  };
  win.window = win;
  const ctx = vm.createContext({
    window: win,
    String,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
  });
  vm.runInContext(src.slice(ini, fin), ctx);

  assert.equal(win.F123SafeMode.active(), false);
  win.F123SafeMode.enter('QUOTA_EXCEEDED');
  assert.equal(win.F123SafeMode.active(), true);
  assert.equal(win.F123SafeMode.reason(), 'QUOTA_EXCEEDED');
  assert.equal(events.some((e) => e.type === 'oc-safe-mode' && e.detail.active === true), true);
  win.F123SafeMode.exit();
  assert.equal(win.F123SafeMode.active(), false);
  assert.match(src, /codigo:\s*"SAFE_MODE_READONLY"/);
});

test('#13 sync-yjs.js includes live frame size and rate anti-storm circuit breaker', () => {
  const src = fs.readFileSync(path.join(DOCS, 'sync-yjs.js'), 'utf8');
  assert.match(src, /MAX_LIVE_FRAME_BYTES/);
  assert.match(src, /MAX_LIVE_FRAMES_PER_SEC/);
  assert.match(src, /SYNC_STORM_GUARD/);
  assert.match(src, /_permitirFrameLive\(/);
});
