'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(repo, 'docs', 'vista-perchas.js'), 'utf8');
const minSrc = fs.readFileSync(path.join(repo, 'docs', 'vista-perchas.min.js'), 'utf8');

function loadHistory(source, hist, histCheckpoints, measure = false) {
  const a = source.indexOf('historyHashes: async (id) => {');
  const alt = a >= 0 ? a : source.indexOf('historyHashes:async');
  assert.ok(alt >= 0, 'historyHashes not found');
  const b = source.indexOf('readPerId:', alt);
  assert.ok(b > alt, 'readPerId not found');
  const block = source.slice(alt, b).trim().replace(/,$/, '');
  const ctx = vm.createContext({ hist, histCheckpoints });
  if (measure) {
    vm.runInContext('globalThis.scans=0;const old=Array.prototype.indexOf;Array.prototype.indexOf=function(...a){scans+=this.length;return old.apply(this,a)};', ctx);
  }
  const fn = vm.runInContext('({' + block + '}).historyHashes', ctx);
  return { fn, scans: () => ctx.scans || 0 };
}

for (const [label, code] of [['source', src], ['minified', minSrc]]) {
  test(`v0.9.62 (${label}): historyHashes preserves exact order with O(N) Set and zero indexOf scans`, async () => {
    const n = 500;
    const values = Array.from({ length: n }, (_, i) => 'h' + i);
    const p = loadHistory(code, { s: values }, { s: ['h10', 'extra'] }, true);
    const out = JSON.parse(JSON.stringify(await p.fn('s')));
    assert.deepEqual(out, values.slice().reverse().concat(['extra']));
    assert.equal(p.scans(), 0, 'must not use quadratic Array.prototype.indexOf scans');

    // Prototype keys still isolated
    const proto = loadHistory(code, {}, {});
    assert.deepEqual(JSON.parse(JSON.stringify(await proto.fn('constructor'))), []);
  });
}
