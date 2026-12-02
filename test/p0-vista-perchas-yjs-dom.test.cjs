'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const sourcePath = path.join(repo, 'docs', 'vista-perchas.js');
const minPath = path.join(repo, 'docs', 'vista-perchas.min.js');

function extractYjs(src) {
  const a = src.indexOf('async function historialFotosExacto()');
  const b = src.indexOf('async function historialFotosCheckpointsExacto()', a);
  assert.ok(a >= 0 && b > a, 'historialFotosExacto slice not found');
  return src.slice(a, b);
}

function makeYjsFixture(src) {
  const slice = extractYjs(src);
  let license = 'A', book = 'A', ns = 'tenant', calls = 0, hold = null, fail = false;
  const makeProvider = (id) => ({
    codigoCuaderno: id,
    doc: {},
    idb: {},
    roomId: 'room-' + id,
    async historialFotosPorPercha() {
      calls++;
      const hash = this.doc.hash || this.codigoCuaderno;
      if (hold) { const h = hold; hold = null; await h; }
      return { shared: [hash] };
    }
  });
  const window = {
    OCYjs: makeProvider('A'),
    OCTienda: {
      licenciaActual: () => { if (fail) throw new Error('identity'); return license; },
      cuadernoId: () => book
    }
  };
  const localStorage = { getItem: () => ns };
  const api = new Function(
    'window', 'localStorage',
    'let _historialFotosExactoPromise = null;\n' + slice +
    '\nreturn { read: historialFotosExacto, invalidate: () => { _historialFotosExactoPromise = null; } };'
  )(window, localStorage);
  return {
    ...api,
    window,
    calls: () => calls,
    switchTo: (id) => { license = book = id; window.OCYjs = makeProvider(id); },
    setLicense: (v) => { license = v; },
    setBook: (v) => { book = v; },
    setNamespace: (v) => { ns = v; },
    fail: (v) => { fail = v; },
    hold: () => { let release; hold = new Promise((r) => { release = r; }); return release; }
  };
}

const tick = () => Promise.resolve();

for (const [label, filePath] of [['source', sourcePath], ['minified', minPath]]) {
  test(`v0.9.58 (${label}): Yjs photo history cache isolates provider/doc/license/notebook/namespace and rejects late results`, async () => {
    const src = fs.readFileSync(filePath, 'utf8');
    const f = makeYjsFixture(src);
    assert.deepEqual(await f.read(), { shared: ['A'] });
    f.switchTo('B');
    assert.deepEqual(await f.read(), { shared: ['B'] });

    // Stale license & destroyed doc fail closed
    f.setLicense('C');
    assert.deepEqual(await f.read(), {});
    f.setLicense('B');
    f.window.OCYjs.doc.isDestroyed = true;
    assert.deepEqual(await f.read(), {});
    f.window.OCYjs.doc.isDestroyed = false;
    assert.deepEqual(await f.read(), { shared: ['B'] });

    // Late response discarded after switch
    f.invalidate();
    const rel = f.hold();
    const p = f.read();
    await tick();
    f.switchTo('A');
    assert.deepEqual(await f.read(), { shared: ['A'] });
    rel();
    assert.deepEqual(await p, {});

    // Cancelled queued read never invokes provider
    const f2 = makeYjsFixture(src);
    const q = f2.read();
    f2.invalidate();
    assert.deepEqual(await q, {});
    assert.equal(f2.calls(), 0);

    // Throwing localStorage (opaque origin / restricted storage) must not break Yjs photo history
    const secWin = { OCYjs: { async historialFotosPorPercha() { return { u1: ['orphan-hash'] }; } } };
    const throwingLS = { getItem() { throw new Error('SecurityError'); } };
    const readSec = new Function('window', 'localStorage', 'let _historialFotosExactoPromise=null;\n' + extractYjs(src) + '\nreturn historialFotosExacto;')(secWin, throwingLS);
    assert.deepEqual(await readSec(), { u1: ['orphan-hash'] });
  });
}

test('v0.9.58 (source): pintarFotosPerchas incremental Map index preserves exact first-match order and avoids O(N^2) Array.from.find', () => {
  const src = fs.readFileSync(sourcePath, 'utf8');
  const a = src.indexOf('  function pintarFotosPerchas(');
  const b = src.indexOf('  /* FOTO', a);
  assert.ok(a >= 0 && b > a);
  const body = src.slice(a, b);
  assert.ok(body.includes('new Map()') && !body.includes('Array.from(visuales).find'));

  // Simulate DOM with duplicate shelf IDs and mixed IMG/DIV nodes
  const mkNode = (id, tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      dataset: { vpFotoVisual: String(id) },
      className: '',
      src: null,
      replacedWith: null,
      replaceWith(next) { this.replacedWith = next; }
    };
    return el;
  };
  const nodes = [mkNode('a', 'img'), mkNode('a', 'img'), mkNode('b', 'div'), mkNode('constructor', 'img')];
  const grid = { querySelectorAll: () => nodes };
  const section = { classList: { contains: (c) => c === 'activa' } };
  const document = {
    createElement: (t) => ({ tagName: t.toUpperCase(), className: '', src: '', alt: '', loading: '', decoding: '', dataset: {}, style: { cssText: '' } })
  };
  const photos = new Map([['a', 'data:a'], ['b', 'data:b'], ['constructor', 'data:ctor']]);
  const fn = new Function('$', 'document', 'getFoto', 'cargaEnCurso', body + '\nreturn pintarFotosPerchas;')(
    (k) => k === 'vista-perchas' ? section : grid, document, (id) => photos.get(String(id)), 1
  );
  fn([{ id: 'a' }, { id: 'b' }, { id: 'constructor' }], 1);
  assert.equal(nodes[0].src, 'data:a', 'first matching node updated');
  assert.equal(nodes[1].src, null, 'duplicate node untouched');
  assert.equal(nodes[2].replacedWith && nodes[2].replacedWith.src, 'data:b', 'div replaced with img');
  assert.equal(nodes[3].src, 'data:ctor', 'prototype key handled safely by Map');
});
