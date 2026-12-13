'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('F123SafeStorage handles corrupt JSON, readback verification and QuotaExceededError cleanly', () => {
  const src = read('src/app/app-inline-01.js');
  const start = src.indexOf('(function initF123Diag()');
  const end = src.indexOf('})();', start) + 5;
  const store = new Map();
  let quotaEvent = null;
  let forceQuota = false;
  const ctx = {
    window: {
      addEventListener: () => {},
      dispatchEvent: ev => { quotaEvent = ev; },
    },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        if (forceQuota) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
        store.set(k, String(v));
      },
      removeItem: k => store.delete(k),
    },
    navigator: {},
    Date, String, Object, JSON, Error,
  };
  vm.runInNewContext(src.slice(start, end), ctx);

  const ss = ctx.window.F123SafeStorage;
  assert.ok(ss);
  assert.equal(ss.setJSON('k1', { a: 1 }, { verify: true }), true);
  assert.deepEqual(ss.getJSON('k1'), { a: 1 });

  store.set('bad', '{not-json');
  assert.deepEqual(ss.getJSON('bad', { fallback: true }), { fallback: true });

  forceQuota = true;
  assert.equal(ss.setJSON('k2', { big: 1 }), false);
  assert.equal(quotaEvent && quotaEvent.type, 'oc-memoria-llena');
  assert.ok(ctx.window.F123Diag.dump().some(e => e.code === 'QUOTA_EXCEEDED'));

  forceQuota = false;
  assert.equal(ss.remove('k1'), true);
  assert.equal(ss.getJSON('k1', null), null);
});

test('Ola B timer hygiene, pre-restore snapshot and photo watchdog are wired', () => {
  const adv = read('docs/avanzado-extra.js');
  assert.match(adv, /if \(typeof document !== "undefined" && document\.hidden\) return; _pintarSyncMin\(\)/);
  assert.match(adv, /window\.addEventListener\("oc-logout", function \(\) \{ if \(window\._ocSyncMinTimer\)/);
  assert.match(adv, /await window\.ocConfirm\(_msgRest\)/);
  assert.match(adv, /if \(typeof cajaGuardarPunto === "function"\) await cajaGuardarPunto\(true\)/);
  assert.match(adv, /window\.F123Diag\.log\("storage", "QUOTA_HIGH"/);

  const sync = read('docs/sync-yjs.js');
  assert.match(sync, /API\.estado !== "activo" \|\| \(typeof document !== "undefined" && document\.hidden\)/);

  const perchas = read('docs/vista-perchas.js');
  assert.match(perchas, /estaCarga !== cargaEnCurso \|\| transcurrido >= 20000/);
});
