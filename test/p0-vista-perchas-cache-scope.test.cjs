'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const sourcePath = path.join(repo, 'docs', 'vista-perchas.js');
const minPath = path.join(repo, 'docs', 'vista-perchas.min.js');

function extractCheckpointFn(src) {
  const start = src.indexOf('async function historialFotosCheckpointsExacto()');
  const end = src.indexOf('function photoVaultDiagnosticoHabilitado()', start);
  assert.ok(start >= 0 && end > start, 'historialFotosCheckpointsExacto slice not found');
  return src.slice(start, end);
}

function extractHistoryHashes(src) {
  const start = src.indexOf('historyHashes:async');
  const altStart = start >= 0 ? start : src.indexOf('historyHashes: async');
  assert.ok(altStart >= 0, 'historyHashes not found');
  const end = src.indexOf('readPerId:', altStart);
  assert.ok(end > altStart, 'readPerId boundary not found');
  return '{' + src.slice(altStart, end).trim().replace(/,$/, '') + '}';
}

function makeHarness(src) {
  const fnSrc = extractCheckpointFn(src);
  let namespace = 'tenant', book = 'A', hashCalls = 0, wait = null, throwIdentity = false;
  const storage = new Map();
  const key = (ns, id) => 'f123_caja_snapshots::' + encodeURIComponent(JSON.stringify([ns, id]));
  const window = {
    OCTienda: {
      cuadernoId: () => {
        if (throwIdentity) throw new Error('identity unavailable');
        return book;
      }
    },
    OCSecure: {
      hashTexto: async (raw) => {
        hashCalls++;
        if (wait) { const p = wait; wait = null; await p; }
        return raw;
      }
    }
  };
  const localStorage = {
    getItem: (k) => k === 'f123_tienda_activa' ? namespace : (storage.get(k) || null)
  };
  const api = new Function(
    'window', 'localStorage',
    'let _historialFotosCheckpointsPromise = null;\n' + fnSrc +
    '\nreturn { read: historialFotosCheckpointsExacto, invalidate: () => { _historialFotosCheckpointsPromise = null; } };'
  )(window, localStorage);

  function seed(ns, id, ubicaciones) {
    const rows = Array.isArray(ubicaciones) ? ubicaciones : [{ id: 'shared', fotoHash: ubicaciones }];
    const contenido = JSON.stringify({
      datos: {
        instanceId: id,
        _recuperacion: { confirmado: true, completo: true, namespace: ns, notebookId: id },
        ubicaciones: rows
      }
    });
    storage.set(key(ns, id), JSON.stringify([{ contenido, checksum: contenido }]));
  }

  return {
    ...api,
    seed,
    switchTo: (ns, id) => { namespace = ns; book = id; },
    failIdentity: (v) => { throwIdentity = v; },
    calls: () => hashCalls,
    hold: () => { let release; wait = new Promise((r) => { release = r; }); return release; }
  };
}

const plain = (x) => JSON.parse(JSON.stringify(x));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

for (const [label, filePath] of [['source', sourcePath], ['minified', minPath]]) {
  test(`v0.9.56 (${label}): checkpoint cache isolates notebooks and namespaces and discards late results`, async () => {
    const src = fs.readFileSync(filePath, 'utf8');
    const h = makeHarness(src);
    h.seed('tenant', 'A', 'photo-A');
    h.seed('tenant', 'B', 'photo-B');
    h.seed('other', 'A', 'photo-other-A');

    assert.deepEqual(plain(await h.read()), { shared: ['photo-A'] });
    h.switchTo('tenant', 'B');
    assert.deepEqual(plain(await h.read()), { shared: ['photo-B'] });
    h.switchTo('other', 'A');
    assert.deepEqual(plain(await h.read()), { shared: ['photo-other-A'] });

    // Late response discarded after switch
    h.switchTo('tenant', 'A');
    h.invalidate();
    const release = h.hold();
    const pending = h.read();
    h.switchTo('tenant', 'B');
    const current = await h.read();
    release();
    assert.deepEqual(plain(current), { shared: ['photo-B'] });
    assert.deepEqual(plain(await pending), {});

    // Missing or throwing notebookId clears cache and returns {}
    h.switchTo('tenant', '');
    assert.deepEqual(plain(await h.read()), {});
    h.switchTo('tenant', 'A');
    h.failIdentity(true);
    assert.deepEqual(plain(await h.read()), {});
    h.failIdentity(false);
    assert.deepEqual(plain(await h.read()), { shared: ['photo-A'] });
  });

  test(`v0.9.56 (${label}): prototype keys do not poison checkpoints or historyHashes`, async () => {
    const src = fs.readFileSync(filePath, 'utf8');
    const h = makeHarness(src);
    h.seed('tenant', 'A', [
      { id: 'normal', fotoHash: 'good' },
      { id: 'constructor', fotoHash: 'historic' },
      { id: '__proto__', fotoHash: 'proto-h' }
    ]);
    const res = await h.read();
    assert.deepEqual(res.normal, ['good']);
    assert.ok(own(res, 'constructor'));
    assert.deepEqual(res.constructor, ['historic']);
    assert.ok(own(res, '__proto__'));
    assert.deepEqual(res['__proto__'], ['proto-h']);

    const hhSrc = extractHistoryHashes(src);
    const makeHH = (hist, histCheckpoints) => new Function('hist', 'histCheckpoints', 'return (' + hhSrc + ').historyHashes')(hist, histCheckpoints);
    for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      assert.deepEqual(await makeHH({}, {})(id), []);
      const inherited = Object.create({ [id]: ['foreign'] });
      assert.deepEqual(await makeHH(inherited, {})(id), []);
      Object.defineProperty(inherited, id, { value: ['exact', 'earlier'], enumerable: true });
      const cp = Object.create(null);
      cp[id] = ['exact', 'check'];
      assert.deepEqual(await makeHH(inherited, cp)(id), ['earlier', 'exact', 'check']);
    }
  });
}
