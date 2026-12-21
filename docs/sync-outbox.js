/*!
 * sync-outbox.js — Variante experimental Lote 4 (friendly123lab)
 *
 * QUE MEJORA sobre v0.9.95:
 * - Migra _failCounts y DLQ desde RAM/localStorage (tope 50) hacia object stores
 *   dedicados ("dlq" y "fail_counts") dentro de IndexedDB "f123_outbox" v2.
 * - Elimina el tope de 50 en IndexedDB (el tope de 50 solo aplica al fallback
 *   localStorage cuando IndexedDB no esta disponible o falla).
 * - Migra idempotentemente cualquier registro previo en localStorage
 *   ("f123_outbox_dlq_v1") hacia IndexedDB y limpia la clave legacy solo tras
 *   confirmar oncomplete.
 * - Conserva el contrato sincrono de window.OCOutbox.dlq y anade ready(),
 *   flush() y storageHealth() para observabilidad y pruebas deterministas.
 */
(function () {
  "use strict";

  var DB_NAME = "f123_outbox";
  var DB_VERSION = 2;
  var STORE = "cola";
  var STORE_DLQ = "dlq";
  var STORE_FAILS = "fail_counts";
  var LS_KEY = "f123_sync_pending";
  var DLQ_KEY = "f123_outbox_dlq_v1";
  var DLQ_LS_MAX = 50;
  var SOPORTADO = typeof indexedDB !== "undefined";

  var dbPromise = null;
  var dbActual = null;

  var _dlqCache = [];
  var _dlqById = Object.create(null);
  var _failCounts = Object.create(null);
  var _hydrated = false;
  var _hydrating = null;
  var _pendingWrites = Promise.resolve();
  var _seq = 0;

  function invalidarDB(db) {
    if (db && dbActual !== db) return;
    dbActual = null;
    dbPromise = null;
  }

  function siConexionRota(db, error) {
    if (db && error && (error.name === "InvalidStateError" || error.name === "UnknownError")) {
      invalidarDB(db);
      return true;
    }
    return false;
  }

  function abrirDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      var aperturaAbandonada = false;
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_DLQ)) {
          var dlqStore = db.createObjectStore(STORE_DLQ, { keyPath: "id" });
          dlqStore.createIndex("at", "at", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_FAILS)) {
          db.createObjectStore(STORE_FAILS, { keyPath: "opId" });
        }
      };
      req.onsuccess = function () {
        if (aperturaAbandonada) {
          try { if (req.result && typeof req.result.close === "function") req.result.close(); } catch (_) {}
          return;
        }
        var conexion = req.result;
        dbActual = conexion;
        conexion.onclose = function () { invalidarDB(conexion); };
        conexion.onversionchange = function () {
          invalidarDB(conexion);
          try { conexion.close(); } catch (_) {}
        };
        resolve(conexion);
      };
      req.onerror = function () { aperturaAbandonada = true; reject(req.error); };
      req.onblocked = function () {
        aperturaAbandonada = true;
        reject(new Error("IndexedDB bloqueado (otra pestana con una version vieja abierta)"));
      };
    });
    dbPromise = dbPromise.catch(function (e) { dbPromise = null; throw e; });
    return dbPromise;
  }

  function _readDlqLS() {
    try {
      var raw = localStorage.getItem(DLQ_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }

  function _writeDlqLS(arr) {
    try {
      localStorage.setItem(DLQ_KEY, JSON.stringify((arr || []).slice(-DLQ_LS_MAX)));
      return true;
    } catch (_) { return false; }
  }

  function _indexDlqEntry(entry) {
    if (!entry || !entry.id) return;
    var id = String(entry.id);
    if (_dlqById[id]) {
      for (var i = 0; i < _dlqCache.length; i++) {
        if (_dlqCache[i].id === id) { _dlqCache[i] = entry; break; }
      }
    } else {
      _dlqCache.push(entry);
    }
    _dlqById[id] = entry;
  }

  function _initSyncMirror() {
    if (_dlqCache.length > 0) return;
    var legacy = _readDlqLS();
    for (var i = 0; i < legacy.length; i++) _indexDlqEntry(legacy[i]);
  }

  function _enqueueIdb(fn) {
    _pendingWrites = _pendingWrites.then(fn).catch(function () {});
    return _pendingWrites;
  }

  async function _withStores(stores, mode, fn) {
    if (!SOPORTADO) throw new Error("IndexedDB no soportado");
    for (var intento = 0; intento < 2; intento++) {
      var db = null;
      try {
        db = await abrirDB();
        return await fn(db, mode, stores);
      } catch (e) {
        var rota = siConexionRota(db, e);
        if (!rota || intento === 1) throw e;
      }
    }
  }

  function _putEntryIdb(entry) {
    return _withStores([STORE_DLQ], "readwrite", function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_DLQ, "readwrite");
        tx.objectStore(STORE_DLQ).put(entry);
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transaccion DLQ abortada")); };
      });
    });
  }

  function _putFailCountIdb(opId, count, updatedAt) {
    return _withStores([STORE_FAILS], "readwrite", function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FAILS, "readwrite");
        tx.objectStore(STORE_FAILS).put({ opId: opId, count: count, updatedAt: updatedAt });
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transaccion fail_counts abortada")); };
      });
    });
  }

  function _deleteFailCountIdb(opId) {
    return _withStores([STORE_FAILS], "readwrite", function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FAILS, "readwrite");
        tx.objectStore(STORE_FAILS).delete(opId);
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transaccion delete fail_counts abortada")); };
      });
    });
  }

  function _clearDlqAndFailsIdb() {
    return _withStores([STORE_DLQ, STORE_FAILS], "readwrite", function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_DLQ, STORE_FAILS], "readwrite");
        tx.objectStore(STORE_DLQ).clear();
        tx.objectStore(STORE_FAILS).clear();
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transaccion clear DLQ abortada")); };
      });
    });
  }

  async function ready() {
    if (_hydrated) return true;
    if (_hydrating) return _hydrating;
    _hydrating = (async function () {
      _initSyncMirror();
      if (!SOPORTADO) { _hydrated = true; return false; }
      try {
        var snapshot = await _withStores([STORE_DLQ, STORE_FAILS], "readonly", function (db) {
          return new Promise(function (resolve, reject) {
            var tx = db.transaction([STORE_DLQ, STORE_FAILS], "readonly");
            var reqDlq = tx.objectStore(STORE_DLQ).getAll();
            var reqFails = tx.objectStore(STORE_FAILS).getAll();
            var out = { dlq: [], fails: [] };
            reqDlq.onsuccess = function () { out.dlq = reqDlq.result || []; };
            reqFails.onsuccess = function () { out.fails = reqFails.result || []; };
            tx.oncomplete = function () { resolve(out); };
            tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Hidratacion DLQ abortada")); };
          });
        });

        var legacy = _readDlqLS();
        var mergedIds = Object.create(null);
        for (var i = 0; i < snapshot.dlq.length; i++) {
          var row = snapshot.dlq[i];
          if (row && row.id) {
            mergedIds[String(row.id)] = true;
            _indexDlqEntry(row);
          }
        }

        // Migrar registros legacy desde localStorage sin perder ninguno
        var toMigrate = [];
        for (var j = 0; j < legacy.length; j++) {
          var leg = legacy[j];
          if (leg && leg.id && !mergedIds[String(leg.id)]) {
            mergedIds[String(leg.id)] = true;
            _indexDlqEntry(leg);
            toMigrate.push(leg);
          }
        }
        if (toMigrate.length > 0) {
          await _withStores([STORE_DLQ], "readwrite", function (db) {
            return new Promise(function (resolve, reject) {
              var tx = db.transaction(STORE_DLQ, "readwrite");
              var st = tx.objectStore(STORE_DLQ);
              for (var k = 0; k < toMigrate.length; k++) st.put(toMigrate[k]);
              tx.oncomplete = resolve;
              tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Migracion DLQ abortada")); };
            });
          });
          try { localStorage.removeItem(DLQ_KEY); } catch (_) {}
        } else if (legacy.length > 0) {
          try { localStorage.removeItem(DLQ_KEY); } catch (_) {}
        }

        for (var m = 0; m < snapshot.fails.length; m++) {
          var f = snapshot.fails[m];
          if (f && f.opId && Number.isFinite(f.count) && f.count > 0) {
            if (!_failCounts[f.opId] || f.count > _failCounts[f.opId]) {
              _failCounts[f.opId] = f.count;
            }
          }
        }
        _hydrated = true;
        return true;
      } catch (e) {
        try { console.warn("[sync-outbox] DLQ hidratacion fallo, usa localStorage:", e && e.message); } catch (_) {}
        _hydrated = true;
        return false;
      }
    })();
    return _hydrating;
  }

  async function guardar(blobCifrado) {
    var fallbackAntes = null;
    try { fallbackAntes = localStorage.getItem(LS_KEY); } catch (_) {}
    if (SOPORTADO) {
      for (var intento = 0; intento < 2; intento++) {
        var db = null;
        try {
          db = await abrirDB();
          await new Promise(function (resolve, reject) {
            var tx = db.transaction(STORE, "readwrite");
            tx.objectStore(STORE).put({ id: LS_KEY, blob: blobCifrado, guardado: Date.now() });
            tx.oncomplete = resolve;
            tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transaccion IndexedDB abortada")); };
          });
          try {
            var fallbackActual = localStorage.getItem(LS_KEY);
            if (fallbackActual === fallbackAntes || fallbackActual === blobCifrado) {
              localStorage.removeItem(LS_KEY);
            }
          } catch (_) {}
          return true;
        } catch (e) {
          var rota = siConexionRota(db, e);
          try { console.warn("[sync-outbox] IndexedDB fallo, cae a localStorage:", e && e.message); } catch (_) {}
          if (!rota) break;
        }
      }
    }
    try { localStorage.setItem(LS_KEY, blobCifrado); return true; } catch (_) { return false; }
  }

  async function leer() {
    try { var currentFallback = localStorage.getItem(LS_KEY); if (currentFallback) return currentFallback; } catch (_) {}
    if (SOPORTADO) {
      for (var intento = 0; intento < 2; intento++) {
        var db = null;
        try {
          db = await abrirDB();
          var fila = await new Promise(function (resolve, reject) {
            var tx = db.transaction(STORE, "readonly");
            var req = tx.objectStore(STORE).get(LS_KEY);
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { reject(req.error); };
          });
          if (fila && fila.blob) return fila.blob;
          break;
        } catch (e) {
          var rota = siConexionRota(db, e);
          try { console.warn("[sync-outbox] IndexedDB no disponible para leer, prueba localStorage:", e && e.message); } catch (_) {}
          if (!rota) break;
        }
      }
    }
    try { return localStorage.getItem(LS_KEY); } catch (_) { return null; }
  }

  function quarantine(op, reason) {
    _initSyncMirror();
    _seq += 1;
    var now = Date.now();
    var entry = {
      id: (op && (op.opId || op.id)) ? String(op.opId || op.id) : ("dlq-" + now + "-" + _seq),
      reason: String(reason || "unknown").slice(0, 160),
      at: now,
      op: op || null
    };
    _indexDlqEntry(entry);

    if (SOPORTADO) {
      _enqueueIdb(function () {
        return _putEntryIdb(entry).catch(function () {
          _writeDlqLS(_dlqCache);
        });
      });
    } else {
      _writeDlqLS(_dlqCache);
    }

    try {
      if (typeof window !== "undefined" && window.F123Diag && typeof window.F123Diag.record === "function") {
        window.F123Diag.record("OUTBOX_DLQ_QUARANTINE", { count: _dlqCache.length });
      }
    } catch (_) {}
    return entry;
  }

  function recordFailure(opId, op, reason, maxRetries) {
    var key = String(opId || (op && (op.opId || op.id)) || "");
    var limit = Math.max(1, Number(maxRetries) || 5);
    if (!key) return { quarantined: false, attempts: 0 };
    var next = (_failCounts[key] || 0) + 1;
    if (next >= limit) {
      delete _failCounts[key];
      if (SOPORTADO) {
        _enqueueIdb(function () { return _deleteFailCountIdb(key); });
      }
      var entry = quarantine(op || { opId: key }, reason);
      return { quarantined: true, attempts: next, entry: entry };
    }
    _failCounts[key] = next;
    if (SOPORTADO) {
      var ts = Date.now();
      _enqueueIdb(function () { return _putFailCountIdb(key, next, ts); });
    }
    return { quarantined: false, attempts: next };
  }

  function clearFailure(opId) {
    if (!opId) return;
    var key = String(opId);
    delete _failCounts[key];
    if (SOPORTADO) {
      _enqueueIdb(function () { return _deleteFailCountIdb(key); });
    }
  }

  function list() {
    _initSyncMirror();
    return _dlqCache.slice().sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
  }

  function count() {
    _initSyncMirror();
    return _dlqCache.length;
  }

  function clear() {
    _dlqCache = [];
    _dlqById = Object.create(null);
    _failCounts = Object.create(null);
    try { localStorage.removeItem(DLQ_KEY); } catch (_) {}
    if (SOPORTADO) {
      _enqueueIdb(function () { return _clearDlqAndFailsIdb(); });
    }
  }

  function flush() {
    return _pendingWrites;
  }

  async function storageHealth() {
    var persisted = null;
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persisted === "function") {
        persisted = await navigator.storage.persisted();
      }
    } catch (_) {}
    return {
      idbSupported: SOPORTADO,
      dbVersion: DB_VERSION,
      persisted: persisted,
      dlqCount: _dlqCache.length,
      trackedFailures: Object.keys(_failCounts).length
    };
  }

  window.OCOutbox = {
    guardar: guardar,
    leer: leer,
    dlq: {
      quarantine: quarantine,
      recordFailure: recordFailure,
      clearFailure: clearFailure,
      list: list,
      count: count,
      clear: clear,
      ready: ready,
      flush: flush,
      storageHealth: storageHealth,
      _failCountOf: function (opId) { return _failCounts[String(opId || "")] || 0; }
    }
  };
})();
