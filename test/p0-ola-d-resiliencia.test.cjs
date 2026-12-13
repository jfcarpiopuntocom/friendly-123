const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function fakeIndexedDB() {
  const stores = new Map();
  function ensureStore(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }
  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
    queueMicrotask(() => executor(req));
    return req;
  }
  return {
    _stores: stores,
    open(dbName) {
      return makeReq((req) => {
        const db = {
          objectStoreNames: { contains: (n) => stores.has(n) },
          createObjectStore: (n) => ensureStore(n),
          close() {},
          transaction(storeName) {
            const map = ensureStore(storeName);
            const pending = [];
            let aborted = false;
            const tx = { oncomplete: null, onabort: null, onerror: null, error: null };
            const finish = () => {
              queueMicrotask(() => {
                if (aborted) return;
                if (pending.length === 0 && tx.oncomplete) tx.oncomplete();
              });
            };
            tx.abort = () => {
              aborted = true;
              queueMicrotask(() => { if (tx.onabort) tx.onabort(); });
            };
            function schedule(fn) {
              const r = { result: undefined, error: null, onsuccess: null, onerror: null };
              pending.push(r);
              queueMicrotask(() => {
                const idx = pending.indexOf(r);
                if (idx >= 0) pending.splice(idx, 1);
                if (aborted) return;
                try {
                  fn(r);
                  if (r.onsuccess) r.onsuccess();
                } catch (err) {
                  r.error = err;
                  if (r.onerror) r.onerror();
                }
                if (pending.length === 0 && !aborted && tx.oncomplete) tx.oncomplete();
              });
              return r;
            }
            tx.objectStore = () => ({
              get(k) { return schedule((r) => { r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined; }); },
              add(v) {
                return schedule((r) => {
                  if (map.has(v.key)) throw new Error('Key already exists');
                  map.set(v.key, JSON.parse(JSON.stringify(v)));
                  r.result = v.key;
                });
              },
              put(v) {
                return schedule((r) => {
                  map.set(v.key, JSON.parse(JSON.stringify(v)));
                  r.result = v.key;
                });
              },
              delete(k) { return schedule((r) => { map.delete(k); r.result = undefined; }); },
              openCursor() {
                const entries = Array.from(map.entries());
                let i = 0;
                const r = { result: null, error: null, onsuccess: null, onerror: null };
                pending.push(r);
                function step() {
                  queueMicrotask(() => {
                    if (aborted) return;
                    if (i < entries.length) {
                      const [k, v] = entries[i++];
                      r.result = {
                        key: k,
                        value: JSON.parse(JSON.stringify(v)),
                        continue: () => step(),
                      };
                      if (r.onsuccess) r.onsuccess();
                    } else {
                      const idx = pending.indexOf(r);
                      if (idx >= 0) pending.splice(idx, 1);
                      r.result = null;
                      if (r.onsuccess) r.onsuccess();
                      if (pending.length === 0 && !aborted && tx.oncomplete) tx.oncomplete();
                    }
                  });
                }
                step();
                return r;
              },
            });
            return tx;
          },
        };
        req.result = db;
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
    },
  };
}

test('pago-intento-idb: listPending filters active intents by namespace and archiveConflictingPlan archives atomically', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'pago-intento-idb.mjs')).href);
  const idb = fakeIndexedDB();
  const nsA = 'a'.repeat(64);
  const nsB = 'b'.repeat(64);
  const storeA = mod.createPaymentIntentStore({ indexedDB: idb, namespace: nsA });
  const storeB = mod.createPaymentIntentStore({ indexedDB: idb, namespace: nsB });

  await storeA.putIfAbsent({
    clientId: 'cli-1',
    kind: 'credit',
    value: { opId: 'op-credit-1', monto: 50, planAcordado: { numCuotas: 2, frecuencia: 'mensual', primerVencimiento: '2026-12-20' } },
  });
  await storeB.putIfAbsent({
    clientId: 'cli-9',
    kind: 'payment',
    value: { opId: 'op-pay-9', monto: 20 },
  });

  // Retire credit so only credit-plan remains pending in nsA
  await storeA.removeIfOp({ clientId: 'cli-1', kind: 'credit', expectedOpId: 'op-credit-1' });

  const pendingA = await storeA.listPending();
  assert.equal(pendingA.length, 1);
  assert.equal(pendingA[0].clientId, 'cli-1');
  assert.equal(pendingA[0].kind, 'credit-plan');
  assert.equal(pendingA[0].value.opId, 'op-credit-1');

  // Reject wrong expectedOpId
  await assert.rejects(
    () => storeA.archiveConflictingPlan({ clientId: 'cli-1', expectedOpId: 'op-wrong', reason: 'active-plan-409' }),
    /original opId differs/
  );

  // Archive with matching expectedOpId
  const archived = await storeA.archiveConflictingPlan({
    clientId: 'cli-1',
    expectedOpId: 'op-credit-1',
    reason: 'active-plan-409',
  });
  assert.equal(archived, true);

  // No longer pending in nsA, while nsB stays untouched
  assert.equal((await storeA.listPending()).length, 0);
  assert.equal((await storeB.listPending()).length, 1);

  // Verify audit trail record exists in IDB store
  const keys = Array.from(idb._stores.get('intents').keys());
  assert.ok(keys.some((k) => k.includes(':conflict:1')), 'conflict archive key must be preserved');
});

test('src/pago-intento-idb.mjs and docs/pago-intento-idb.mjs are byte-identical', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'pago-intento-idb.mjs'), 'utf8');
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'pago-intento-idb.mjs'), 'utf8');
  assert.equal(src, docs);
});

test('Ola D guards: 409 escape hatch, pending-intents banner, cart session-epoch + cents, avanzado-extra ocAlert/ocConfirm & pre-restore checkpoints, vista-perchas decode watchdog', () => {
  const ppUi = fs.readFileSync(path.join(ROOT, 'docs', 'plan-pagos-ui.js'), 'utf8');
  assert.match(ppUi, /id\s*=\s*"pp-archivar-409"/);
  assert.match(ppUi, /archiveConflictingPlan\(/);
  assert.match(ppUi, /async function verificarIntentosPendientes\(/);
  assert.match(ppUi, /f123-pending-intents-banner/);
  assert.match(ppUi, /limpiarBannerIntentos\(\)/);

  const appInline = fs.readFileSync(path.join(ROOT, 'src', 'app', 'app-inline-01.js'), 'utf8');
  assert.match(appInline, /const epochInicio = window\.OC_AUTH_SESSION_EPOCH \|\| 0;/);
  assert.match(appInline, /Math\.round\(Number\(l\.precio \|\| 0\) \* 100\) \* Number\(l\.cantidad \|\| 0\)/);
  assert.match(appInline, /Session changed mid-checkout/);

  const avanzado = fs.readFileSync(path.join(ROOT, 'docs', 'avanzado-extra.js'), 'utf8');
  assert.match(avanzado, /function _avAlert\(/);
  assert.match(avanzado, /function _avConfirm\(/);
  assert.match(avanzado, /SYNC_IDS_QUOTA/);
  // Ensure no bare confirm( or alert( calls outside _avAlert / _avConfirm / comments / line 1083 fallback
  const bareLines = avanzado.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.endsWith('*/')) return false;
    if (trimmed.includes('window.ocConfirm') || trimmed.includes('window.ocAlert')) return false;
    if (trimmed.includes('try { alert(m)') || trimmed.includes('Promise.resolve(confirm(m))')) return false;
    return /\b(alert|confirm)\s*\(/.test(trimmed);
  });
  assert.deepEqual(bareLines, [], 'Expected zero bare alert()/confirm() calls in avanzado-extra.js');

  const perchas = fs.readFileSync(path.join(ROOT, 'docs', 'vista-perchas.js'), 'utf8');
  assert.match(perchas, /PERCHA_IMG_DECODE_TIMEOUT/);
  assert.match(perchas, /const liberarUrl = \(\) =>/);
});
