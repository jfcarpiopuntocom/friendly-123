"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const OUTBOX_SRC = fs.readFileSync(path.join(ROOT, "docs/sync-outbox.js"), "utf8");
const LEDGER = require(path.join(ROOT, "docs/core/ledger.js"));
const Alerts = require(path.join(ROOT, "docs/post-merge-alerts.js"));

function createStorageMock(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function createFakeIDB(backing, opts = {}) {
  return {
    open(name, version) {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        let rec = backing.get(name);
        const needUpgrade = !rec || (version && version > rec.version);
        if (!rec) { rec = { version: version || 1, stores: new Map() }; backing.set(name, rec); }
        else if (needUpgrade) rec.version = version;
        req.result = {
          name,
          version: rec.version,
          objectStoreNames: { contains: (s) => rec.stores.has(s) },
          onclose: null,
          onversionchange: null,
          close() {},
          createObjectStore(s, spec) {
            const st = { keyPath: (spec && spec.keyPath) || "id", rows: new Map(), indexes: new Set() };
            rec.stores.set(s, st);
            return { createIndex: (idx) => st.indexes.add(idx) };
          },
          transaction(storeNames) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = { error: null, oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            let scheduled = false;
            const done = () => {
              if (scheduled || pending > 0) return;
              scheduled = true;
              queueMicrotask(() => {
                if (opts.abortTx) { tx.error = opts.abortTx; if (tx.onabort) tx.onabort(); }
                else if (tx.oncomplete) tx.oncomplete();
              });
            };
            tx.objectStore = (s) => {
              if (!names.includes(s) || !rec.stores.has(s)) throw new Error("ObjectStore missing: " + s);
              const st = rec.stores.get(s);
              return {
                put(val) { pending++; queueMicrotask(() => { st.rows.set(val[st.keyPath], structuredClone(val)); pending--; done(); }); return {}; },
                delete(k) { pending++; queueMicrotask(() => { st.rows.delete(k); pending--; done(); }); return {}; },
                clear() { pending++; queueMicrotask(() => { st.rows.clear(); pending--; done(); }); return {}; },
                get(k) { const r = {}; pending++; queueMicrotask(() => { const v = st.rows.get(k); r.result = v !== undefined ? structuredClone(v) : undefined; if (r.onsuccess) r.onsuccess(); pending--; done(); }); return r; },
                getAll() { const r = {}; pending++; queueMicrotask(() => { r.result = [...st.rows.values()].map((v) => structuredClone(v)); if (r.onsuccess) r.onsuccess(); pending--; done(); }); return r; }
              };
            };
            queueMicrotask(done);
            return tx;
          }
        };
        if (needUpgrade && req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    }
  };
}

function loadOutbox(ls, idb) {
  const ctx = {
    window: {},
    localStorage: ls,
    indexedDB: idb,
    navigator: { storage: { persisted: async () => true } },
    console: { warn() {} },
    Date, Promise, JSON, Object, Array, Number, String, Math, Error, setTimeout, clearTimeout
  };
  ctx.window = ctx;
  vm.runInNewContext(OUTBOX_SRC, ctx, { filename: "docs/sync-outbox.js" });
  return ctx.window.OCOutbox;
}

test("v0.9.96 DLQ en IndexedDB v2 conserva >50 ops y failCounts tras recarga", async () => {
  const ls = createStorageMock();
  const backing = new Map();
  const o1 = loadOutbox(ls, createFakeIDB(backing));
  await o1.dlq.ready();
  for (let i = 1; i <= 120; i++) o1.dlq.quarantine({ opId: "op-" + i }, "err-" + i);
  o1.dlq.recordFailure("r1", { opId: "r1" }, "net", 4);
  o1.dlq.recordFailure("r1", { opId: "r1" }, "net", 4);
  await o1.dlq.flush();

  const db = backing.get("f123_outbox");
  assert.equal(db.version, 2);
  assert.equal(db.stores.get("dlq").rows.size, 120);
  assert.equal(db.stores.get("fail_counts").rows.get("r1").count, 2);

  const o2 = loadOutbox(ls, createFakeIDB(backing));
  await o2.dlq.ready();
  assert.equal(o2.dlq.count(), 120);
  assert.equal(o2.dlq.recordFailure("r1", { opId: "r1" }, "net", 4).attempts, 3);
  const r4 = o2.dlq.recordFailure("r1", { opId: "r1" }, "net", 4);
  assert.equal(r4.quarantined, true);
  await o2.dlq.flush();
  assert.equal(db.stores.get("fail_counts").rows.has("r1"), false);
});

test("v0.9.96 DLQ migra legacy localStorage -> IDB y cae a localStorage ante abort", async () => {
  const ls = createStorageMock({ f123_outbox_dlq_v1: JSON.stringify([{ id: "leg-1", reason: "old", at: 1, op: { opId: "leg-1" } }]) });
  const backing = new Map();
  const o1 = loadOutbox(ls, createFakeIDB(backing));
  await o1.dlq.ready();
  assert.equal(o1.dlq.count(), 1);
  assert.equal(ls.getItem("f123_outbox_dlq_v1"), null);

  const ls2 = createStorageMock();
  const o2 = loadOutbox(ls2, createFakeIDB(new Map(), { abortTx: new Error("Quota") }));
  await o2.dlq.ready();
  o2.dlq.quarantine({ opId: "fb-1" }, "quota");
  await o2.dlq.flush();
  assert.equal(JSON.parse(ls2.getItem("f123_outbox_dlq_v1"))[0].id, "fb-1");
});

test("v0.9.96 post-merge-alerts clasifica excepciones reales de OCLedger y escapa XSS", () => {
  const facts = [
    { opId: "f1", tipo: "FIADO", clienteId: "ana", centavos: 6000, fecha: "2026-11-10", deviceId: "pc", hlcWallMs: 1000, hlcCounter: 1 },
    { opId: "f2", tipo: "FIADO", clienteId: "ana", centavos: 5000, fecha: "2026-11-12", deviceId: "tel", hlcWallMs: 2000, hlcCounter: 1 },
    { opId: "c1", tipo: "CIERRE_MES", mes: "2026-11", deviceId: "pc", hlcWallMs: 3000, hlcCounter: 1 },
    { opId: "a1", tipo: "ABONO", clienteId: "ana", centavos: 2000, fecha: "2026-11-15", deviceId: "pc", hlcWallMs: 4000, hlcCounter: 1 },
    { opId: "a2", tipo: "ABONO", clienteId: "ana", centavos: 2000, fecha: "2026-11-15", deviceId: "tel", hlcWallMs: 60000, hlcCounter: 1 }
  ];
  const rep = LEDGER.reconciliarPostMerge(facts, { creditLimits: { ana: 10000 } });
  const c = Alerts.clasificar(rep);
  assert.equal(c.counts.EXTEMPORANEO_POST_CIERRE, 2);
  assert.equal(c.counts.OFFLINE_CREDIT_LIMIT_OVERDRAFT, 1);
  assert.equal(c.counts.SUSPICIOUS_HUMAN_DUPLICATE, 1);

  const html = Alerts.renderHtml({
    ledgerBalanced: true,
    exceptions: [{ code: "OFFLINE_CREDIT_LIMIT_OVERDRAFT", opId: '"><script>x</script>', clienteId: "<b>ana</b>", debtCents: 15000, limitCents: 10000 }]
  }, { onToggleFilter: true });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes('role="region"'));
  assert.ok(html.includes("min-height:44px"));
});
