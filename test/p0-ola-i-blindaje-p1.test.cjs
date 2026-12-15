'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DOCS = process.env.OLA_I_DOCS || path.join(__dirname, '..', 'docs');

test('#5 audit-store.js hash-chain seals records and detects tampering', () => {
  const src = fs.readFileSync(path.join(DOCS, 'audit-store.js'), 'utf8');
  const env = {
    Date, Math, JSON, String, Array, Promise,
    AMG_FLAGS: { auditStoreEnabled: false },
    console: { info() {}, warn() {} },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const store = env.AMG.AuditStore;
  const r1 = store.sealRecord({ id: 'a1', ts: 1000, type: 'venta:completado', payload: { total: 10 } });
  const r2 = store.sealRecord({ id: 'a2', ts: 2000, type: 'gasto:completado', payload: { total: 5 } });
  assert.equal(store.verifyChain([r1, r2]).ok, true);

  const tampered = Object.assign({}, r1, { payload: { total: 999 } });
  const res = store.verifyChain([tampered, r2]);
  assert.equal(res.ok, false);
  assert.equal(res.brokenAt, 0);
});

test('#6 finance-report.js trialBalanceGate checks exact cent balance at day close', () => {
  const modPath = path.join(DOCS, 'core', 'finance-report.js');
  const src = fs.readFileSync(modPath, 'utf8');
  const env = {
    globalThis: {},
    OCBusinessReadModel: {},
    Map, Set, Symbol, Number, Math, String, Array, Object, Date, Intl, TypeError,
  };
  env.globalThis = env;
  vm.runInNewContext(src, env);

  const gate = env.OCFinanceProjection.trialBalanceGate;
  const ok = gate({ totalSalesCents: 10000, cashCents: 6000, transferCents: 3000, creditCents: 2000, courtesyCents: 0, returnsCents: 1000 });
  assert.equal(ok.balanced, true);
  assert.equal(ok.diffCents, 0);
  const bad = gate({ totalSalesCents: 10000, cashCents: 6000, transferCents: 2999, creditCents: 2000, courtesyCents: 0, returnsCents: 1000 });
  assert.equal(bad.balanced, false);
  assert.equal(bad.diffCents, 1);
});

test('#25 invariantes.js validarRespaldo accepts valid backups and rejects malformed or polluted payloads', () => {
  const src = fs.readFileSync(path.join(DOCS, 'invariantes.js'), 'utf8');
  const env = { Math, Number, Array, Object, Map, globalThis: {} };
  env.window = env;
  vm.runInNewContext(src, env);

  const ok = env.OCInvariantes.validarRespaldo({
    schemaVersion: 2,
    datos: { productos: [], ventas: [{ id: 'v1', precioUnit: 12.5 }], gastos: [] },
  });
  assert.equal(ok.ok, true);

  const badType = env.OCInvariantes.validarRespaldo({ datos: { productos: 'not-an-array' } });
  assert.equal(badType.ok, false);

  const badProto = env.OCInvariantes.validarRespaldo(JSON.parse('{"datos":{"constructor":"evil"}}'));
  assert.equal(badProto.ok, false);
});

test('#38 red-segura.js classifies HTTP 200 HTML login pages as captive_portal instead of JSON parse crash', async () => {
  const src = fs.readFileSync(path.join(DOCS, 'red-segura.js'), 'utf8');
  const diag = [];
  const env = {
    Date, JSON, String, Promise,
    F123Diag: { record: (t, d) => diag.push({ t, d }) },
    console: { warn() {} },
    fetch: async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : '') },
      text: async () => '<!doctype html><html><body>WiFi Login</body></html>',
    }),
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const res = await env.OCRedSegura.fetchJsonSeguro('https://relay.example.test/ping');
  assert.equal(res.ok, false);
  assert.equal(res.captive, true);
  assert.equal(res.error, 'captive_portal');
  assert.equal(diag.some((e) => e.t === 'CAPTIVE_PORTAL_DETECTED'), true);
});

test('#47 red-segura.js exports zero-PII diagnostic bundle with strict technical fields', () => {
  const src = fs.readFileSync(path.join(DOCS, 'red-segura.js'), 'utf8');
  const env = {
    Date, JSON, String, Promise,
    navigator: { onLine: true },
    console: { warn() {} },
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' }, text: async () => '{}' }),
    OCOutbox: { dlq: { count: () => 2 } },
    F123SafeMode: { active: () => false, reason: () => '' },
  };
  env.window = env;
  vm.runInNewContext(src, env);

  const bundle = env.OCDiagnostico.exportarZeroPii();
  assert.equal(bundle.schema, 'f123-diag-bundle-v1');
  assert.equal(bundle.online, true);
  assert.equal(bundle.outboxDlqCount, 2);
  assert.equal(bundle.safeMode.active, false);
  assert.equal('clientes' in bundle, false);
  assert.equal('ventas' in bundle, false);
});
