'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');

test('#30 F123SafeJson strips __proto__, constructor and prototype without mutating Object.prototype', () => {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  const ini = src.indexOf('// #30 Prototype Pollution Stripper');
  const fin = src.indexOf('// Local-first:');
  assert.ok(ini > 0 && fin > ini);
  const win = {};
  win.window = win;
  const ctx = vm.createContext({ window: win, JSON, Object, Array });
  vm.runInContext(src.slice(ini, fin), ctx);

  assert.ok(win.F123SafeJson && typeof win.F123SafeJson.parse === 'function');
  const evil = '{"ok":true,"__proto__":{"polluted":true},"nested":{"constructor":{"prototype":{"x":1}},"safe":42}}';
  const parsed = win.F123SafeJson.parse(evil);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.nested.safe, 42);
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.nested, 'constructor'), false);

  const dirty = Object.assign(Object.create(null), { a: 1, constructor: 'bad', prototype: 'bad' });
  win.F123SafeJson.strip(dirty);
  assert.equal(dirty.a, 1);
  assert.equal('constructor' in dirty, false);
  assert.equal('prototype' in dirty, false);
});

test('#28 PIN lockout mirrors to localStorage (survives sessionStorage clear) and logs PIN_LOCKOUT', () => {
  const authSrc = fs.readFileSync(path.join(DOCS, 'auth-ui.js'), 'utf8');
  const ini = authSrc.indexOf('const BLOQUEO_TRAS_INTENTOS');
  const fin = authSrc.indexOf('// ---------- CSS ----------');
  assert.ok(ini > 0 && fin > ini);
  const bloque = authSrc.slice(ini, fin);

  const ss = new Map();
  const ls = new Map();
  const diagEvents = [];
  const ctx = {
    Date: { now: () => ctx.__reloj },
    JSON,
    Math,
    __reloj: Date.UTC(2026, 11, 14, 10, 0, 0),
    window: { F123Diag: { record: (type, data) => diagEvents.push({ type, data }) } },
    sessionStorage: { getItem: (k) => ss.get(k) ?? null, setItem: (k, v) => ss.set(k, String(v)), removeItem: (k) => ss.delete(k) },
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
  };
  vm.createContext(ctx);
  vm.runInContext(bloque + ';this.api={registrarFallo,registrarExito,msRestantesBloqueo,leerIntentos};', ctx);

  for (let i = 0; i < 10; i++) ctx.api.registrarFallo();
  assert.ok(ctx.api.msRestantesBloqueo() > 0 && ctx.api.msRestantesBloqueo() <= 60000);
  assert.equal(diagEvents.length, 1);
  assert.equal(diagEvents[0].type, 'PIN_LOCKOUT');

  // Closing the tab clears sessionStorage; localStorage mirror still enforces the 60 s lock.
  ss.clear();
  assert.ok(ctx.api.msRestantesBloqueo() > 0, 'lockout survives tab close');

  ctx.api.registrarExito();
  assert.equal(ctx.api.msRestantesBloqueo(), 0);
  assert.equal(ls.size, 0);

  // Accounting sub-gate must be wired to the same lockout guard.
  const subIdx = authSrc.indexOf('pedirSubclaveContable()');
  const subSrc = authSrc.slice(subIdx, subIdx + 4000);
  assert.match(subSrc, /msRestantesBloqueo\(\)/);
  assert.match(subSrc, /registrarFallo\(\)/);
  assert.match(subSrc, /registrarExito\(\)/);
});

test('#31 cargador.js verifies remote SHA-256 against version-manifest.json and falls back to local on mismatch', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'cargador.js'), 'utf8');
  const goodCode = 'window.__okCargador = 1;\n';
  const badCode = 'window.__hacked = 1;\n';
  const goodHash = 'sha256-' + crypto.createHash('sha256').update(Buffer.from(goodCode, 'utf8')).digest('hex');

  function makeEnv(remoteBody) {
    const appended = [];
    const diag = [];
    const env = {
      Date,
      Promise,
      TextEncoder,
      AbortController,
      setTimeout,
      clearTimeout,
      crypto: crypto.webcrypto,
      F123Diag: { record: (t, d) => diag.push({ t, d }) },
      console: { info() {}, warn() {} },
      document: {
        head: {
          appendChild(el) {
            appended.push(el);
            if (el.src && typeof el.onload === 'function') setImmediate(() => el.onload());
          },
        },
        createElement(tag) { return { tagName: tag.toUpperCase(), textContent: '', src: '' }; },
      },
      fetch(url) {
        if (String(url).includes('version-manifest.json')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ files: { './demo.js': goodHash } }) });
        }
        return Promise.resolve({ ok: true, text: () => Promise.resolve(remoteBody) });
      },
    };
    env.window = env;
    vm.runInNewContext(src, env);
    return { env, appended, diag };
  }

  // Matching hash executes verified remote code without falling back.
  const okRun = makeEnv(goodCode.replace(/\n/g, '\r\n'));
  const resOk = await okRun.env.OCCargador._cargarUno('./demo.js', 'https://cdn.example.test/docs/');
  assert.equal(resOk.desde, 'remoto');
  assert.equal(resOk.sri, true);
  assert.equal(okRun.env.OCCargador.estado().sriFallos, 0);
  assert.equal(okRun.appended.length, 1);
  assert.equal(okRun.appended[0].textContent.replace(/\r\n/g, '\n'), goodCode);

  // Tampered remote payload triggers SRI mismatch, records diag, and falls back to local script.
  const badRun = makeEnv(badCode);
  const resBad = await badRun.env.OCCargador._cargarUno('./demo.js', 'https://cdn.example.test/docs/');
  assert.equal(resBad.desde, 'local');
  assert.equal(badRun.env.OCCargador.estado().sriFallos, 1);
  assert.equal(badRun.env.OCCargador.estado().caidas, 1);
  assert.equal(badRun.diag.some((e) => e.t === 'CARGADOR_SRI_MISMATCH'), true);
});

test('#41 F123MoneyLock blocks concurrent double-tap on wrapped money actions and restores button state', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'ui-actions.js'), 'utf8');
  let calls = 0;
  let resolveSale;
  const events = [];
  const env = {
    Date,
    AMG_FLAGS: { uiActionsEnabled: true },
    AMG: { EventBus: { emit: (ev, p) => events.push({ ev, p }) } },
    F123Diag: { record: () => {} },
    console: { info() {}, warn() {} },
    document: { addEventListener() {} },
    addEventListener() {},
    venderUno(id) {
      calls += 1;
      return new Promise((r) => { resolveSale = () => r({ id, ok: true }); });
    },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const p1 = env.venderUno('p1');
  const p2 = env.venderUno('p1'); // double-tap while in flight
  assert.equal(p2, undefined);
  assert.equal(calls, 1);
  assert.equal(env.F123MoneyLock.stats().dedup, 1);
  assert.equal(events.some((e) => e.ev === 'venta_rapida:dedup'), true);

  resolveSale();
  const out = await p1;
  assert.equal(out.ok, true);

  // Explicit button lock helper disables and restores button.
  const btn = { disabled: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  let during = null;
  await env.F123MoneyLock.run('gasto:1', async () => { during = { disabled: btn.disabled, busy: btn.attrs['aria-busy'] }; return 1; }, btn);
  assert.deepEqual(during, { disabled: true, busy: 'true' });
  assert.equal(btn.disabled, false);
  assert.equal(btn.attrs['aria-busy'], undefined);
});

test('#3 Hamilton largest-remainder allocation sums exactly to total cents for arbitrary splits', () => {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  const ini = src.indexOf('function repartirHamiltonCentavos');
  const fin = src.indexOf('/* El reparto de UNA venta.');
  assert.ok(ini > 0 && fin > ini);
  const ctx = { Math, Number, Array, Object, window: {} };
  vm.runInNewContext(src.slice(ini, fin), ctx);

  const { repartirHamiltonCentavos, repartirHamilton } = ctx.window.F123Money;
  assert.deepEqual(repartirHamiltonCentavos(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(repartirHamiltonCentavos(1, [1, 1, 1]), [1, 0, 0]);
  assert.deepEqual(repartirHamiltonCentavos(1000, [33.33, 33.33, 33.34]), [333, 333, 334]);
  const split3 = repartirHamilton(10, [1, 1, 1]);
  assert.equal(Math.round(split3.reduce((a, b) => a + b, 0) * 100), 1000);
  const split2 = repartirHamilton(10.01, [50, 50]);
  assert.deepEqual(split2, [5.01, 5]);
});

test('#4 Period Close Freeze endpoints and 409 MES_CERRADO guards exist in mock-backend.js', () => {
  const src = fs.readFileSync(path.join(DOCS, 'mock-backend.js'), 'utf8');
  assert.match(src, /\/api\/contable\/meses-cerrados/);
  assert.match(src, /codigo:\s*"MES_CERRADO"/);
  assert.match(src, /function _mesCerradoDe\(/);
  assert.match(src, /const _mesVentaCerrado = \(_hayCant \|\| _hayPrecio\) \? _mesCerradoDe\(venta\.fecha\) : null;/);
});
