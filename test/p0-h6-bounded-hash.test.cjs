'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, webcrypto } = require('node:crypto');

const verifierSrc = fs.readFileSync(path.join(__dirname, '../docs/core/hechos-chain-readonly.js'), 'utf8');

function loadVerifier(cryptoObj = webcrypto) {
  const w = { crypto: cryptoObj, TextEncoder };
  w.window = w;
  vm.runInNewContext(verifierSrc, w);
  return w.F123HechosChain.verificarCadenas;
}

function weak(s) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0;
    h1 = (h1 * 0x01000193) >>> 0;
    h2 = (h2 + c * (i + 1)) >>> 0;
  }
  return 'w:' + h1.toString(16) + h2.toString(16);
}

function makeFact(author, num, prev, mode = 'strong', pad = 0) {
  const h = {
    id: author + '-' + num,
    instanceId: author,
    autor: 'dueno',
    reloj: { [author]: num },
    ts: 1763400000000 + num,
    tipo: 'cartera_abono',
    datos: { monto: num, marker: 'é'.repeat(pad) },
    hashPrevio: prev
  };
  const raw = JSON.stringify(h);
  h.hash = mode === 'weak' ? weak(raw) : createHash('sha256').update(raw).digest('hex');
  return h;
}

function corpus(n, mode = 'strong', pad = 0) {
  const heads = new Map();
  const rows = [];
  for (let i = 0; i < n; i++) {
    const author = 'author' + (i % 4);
    const seq = Math.floor(i / 4) + 1;
    const fact = makeFact(author, seq, heads.get(author) || '', mode === 'mixed' && i % 3 === 0 ? 'weak' : 'strong', pad);
    heads.set(author, fact.hash);
    rows.push(fact);
  }
  return rows;
}

function makeTracker(onStart) {
  let active = 0, peak = 0, calls = 0;
  return {
    crypto: {
      subtle: {
        digest(...args) {
          calls++;
          active++;
          peak = Math.max(peak, active);
          if (onStart) onStart(calls);
          return webcrypto.subtle.digest(...args).finally(() => { active--; });
        }
      }
    },
    stats: () => ({ active, peak, calls })
  };
}

const plain = x => JSON.parse(JSON.stringify(x));

test('H6 bounded hash window caps outstanding digests at 64 across 2048 facts without mutating input', async () => {
  const rows = corpus(2048, 'strong', 64);
  const saved = structuredClone(rows);
  const t = makeTracker();
  const res = plain(await loadVerifier(t.crypto)(rows));
  assert.deepEqual(res, { ok: true, origenes: 4, hechos: 2048 });
  assert.equal(t.stats().calls, 2048);
  assert.equal(t.stats().active, 0);
  assert.ok(t.stats().peak <= 64 && t.stats().peak > 0, 'peak concurrency must stay <= 64');
  assert.deepEqual(rows, saved);
});

test('H6 window boundaries (0, 1, 63, 64, 65, 127, 128, 129) verify valid and reject tail tamper', async () => {
  const fn = loadVerifier();
  for (const n of [0, 1, 63, 64, 65, 127, 128, 129]) {
    const rows = corpus(n, 'mixed');
    const ok = plain(await fn(rows));
    assert.equal(ok.ok, true, 'valid n=' + n);
    assert.equal(ok.hechos, n);
    if (n > 0) {
      const bad = structuredClone(rows);
      bad[n - 1].datos.monto += 1;
      assert.deepEqual(plain(await fn(bad)), { ok: false, razon: 'hash alterado' }, 'tamper n=' + n);
    }
  }
});

test('H6 preserves input-order first failure across windows and stops before later windows', async () => {
  const rows = corpus(160);
  rows[5].datos.monto = -9;
  const t = makeTracker();
  assert.deepEqual(plain(await loadVerifier(t.crypto)(rows)), { ok: false, razon: 'hash alterado' });
  assert.equal(t.stats().calls, 64);

  const mixedFail = corpus(160);
  mixedFail[63].datos.monto = -1;
  mixedFail[64].datos.monto = -2;
  const failingCrypto = {
    subtle: {
      digest(alg, bytes) {
        const monto = JSON.parse(new TextDecoder().decode(bytes)).datos.monto;
        if (monto === 1) return Promise.reject(new Error('synthetic digest error'));
        return webcrypto.subtle.digest(alg, bytes);
      }
    }
  };
  assert.deepEqual(plain(await loadVerifier(failingCrypto)(mixedFail)), { ok: false, razon: 'hash no verificable en este navegador' });
});

test('H6 snapshots input array before async hashing and isolates prototype author IDs', async () => {
  const mutable = corpus(130);
  const t = makeTracker(calls => {
    if (calls === 1) mutable.length = 0;
  });
  const res = plain(await loadVerifier(t.crypto)(mutable));
  assert.deepEqual(res, { ok: true, origenes: 4, hechos: 130 });
  assert.equal(t.stats().calls, 130);

  const protoRows = [];
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    const f1 = makeFact(name, 1, '');
    const f2 = makeFact(name, 2, f1.hash);
    protoRows.push(f1, f2);
  }
  assert.deepEqual(plain(await loadVerifier()(protoRows)), { ok: true, origenes: 4, hechos: 8 });
});

test('H6 fails closed when WebCrypto is unavailable or payload is unserializable, preserving weak legacy facts', async () => {
  const weakRows = Array.from({ length: 130 }, (_, i) => makeFact('w' + i, 1, '', 'weak'));
  assert.deepEqual(plain(await loadVerifier(null)(weakRows)), { ok: true, origenes: 130, hechos: 130 });
  assert.deepEqual(plain(await loadVerifier(null)(corpus(70, 'mixed'))), { ok: false, razon: 'hash no verificable en este navegador' });

  const circ = makeFact('c', 1, '');
  circ.datos.self = circ.datos;
  assert.deepEqual(plain(await loadVerifier()([circ])), { ok: false, razon: 'hash no verificable en este navegador' });
});
