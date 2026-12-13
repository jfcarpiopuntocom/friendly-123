'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('F123Diag ring buffer caps at 150 entries and captures global errors without throwing', () => {
  const src = read('src/app/app-inline-01.js');
  const start = src.indexOf('(function initF123Diag()');
  const end = src.indexOf('})();', start) + 5;
  assert.ok(start >= 0 && end > start);
  const listeners = {};
  let persistRequested = false;
  const ctx = {
    window: {
      addEventListener: (name, fn) => { listeners[name] = fn; },
    },
    navigator: {
      storage: {
        persisted: async () => false,
        persist: async () => { persistRequested = true; return true; },
      },
    },
    Date, String, Object,
  };
  vm.runInNewContext(src.slice(start, end), ctx);
  assert.ok(ctx.window.F123Diag);
  for (let i = 0; i < 200; i++) ctx.window.F123Diag.log('test', 'CODE_' + i, new Error('msg ' + i));
  assert.equal(ctx.window.F123Diag.dump().length, 150);
  assert.equal(ctx.window.F123Diag.dump()[0].code, 'CODE_50');

  listeners.error({ error: new Error('boom') });
  listeners.unhandledrejection({ reason: 'rejected-promise' });
  const tail = ctx.window.F123Diag.dump().slice(-2);
  assert.equal(tail[0].code, 'UNCAUGHT_ERROR');
  assert.equal(tail[1].code, 'UNHANDLED_REJECTION');

  ctx.window.F123Diag.clear();
  assert.equal(ctx.window.F123Diag.dump().length, 0);
  return new Promise(r => setTimeout(() => { assert.equal(persistRequested, true); r(); }, 10));
});

test('SW and recovery enforce fetch timeouts and same-origin skip-waiting guard', () => {
  const sw = read('docs/sw.js');
  assert.match(sw, /SW_FETCH_TIMEOUT/);
  assert.match(sw, /SW_SHELL_TIMEOUT/);
  assert.match(sw, /ev\.origin && ev\.origin !== self\.location\.origin/);

  const reeng = read('docs/reenganchar.html');
  assert.match(reeng, /vCtrl\.abort\(\)/);
});

test('auth PIN rotation, sync rollout, IDB black-box, cart cents and noopener guards are wired', () => {
  const auth = read('docs/auth-ui.js');
  assert.match(auth, /rotCtrl\.abort\(\)/);
  assert.match(auth, /clearTimeout\(rotTimer\)/);

  const sync = read('docs/sync-yjs.js');
  assert.match(sync, /rCtrl && rCtrl\.abort\(\)/);

  const backend = read('docs/mock-backend.js');
  assert.match(backend, /req\.onblocked = req\.onerror = function/);
  assert.match(backend, /cajaSettled = true/);

  const app = read('src/app/app-inline-01.js');
  assert.match(app, /subtotalCents \+= lineCents/);
  assert.match(app, /w\.opener = null/);
  assert.match(app, /"noopener,noreferrer"/);
});
