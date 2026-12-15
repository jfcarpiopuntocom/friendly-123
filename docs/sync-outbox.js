/*!
 * sync-outbox.js — R2: outbox persistente en IndexedDB (JFC 2026-08-20)
 *
 * QUE RESUELVE: la cola de operaciones pendientes de sincronizar (cambios
 * hechos offline, esperando a que el otro dispositivo las reciba) vivia
 * SOLO en localStorage ("f123_sync_pending"), con el cupo chico (~5-10MB)
 * compartido con TODO lo demas de la app. En un telefono viejo con el
 * storage casi lleno, guardar la cola podia fallar en silencio y una venta
 * offline se perdia sin que nadie lo notara.
 *
 * COMO SE USA: mismo par de funciones que ya existian
 * (guardarColaCifrada/restaurarCola en avanzado-extra.js), pero ahora
 * escriben primero en IndexedDB (cupo ordenes de magnitud mayor, mismo
 * motor que ya usa idb-archivo.js/idb-fotos.js) y SOLO si eso falla caen a
 * localStorage -- exactamente el comportamiento de hoy, sin regresion.
 * Nunca al reves: preferir localStorage cuando IndexedDB si esta
 * disponible perderia el beneficio del cupo grande.
 *
 * FALLA ABIERTO: si IndexedDB no esta soportado (Safari privado viejo,
 * algunos navegadores embebidos), se usa localStorage tal cual se hacia
 * antes de este archivo existir. Ningun camino nuevo puede dejar la app
 * peor que como estaba.
 */
(function () {
  "use strict";

  var DB_NAME = "f123_outbox";
  var STORE = "cola";
  var LS_KEY = "f123_sync_pending";
  var SOPORTADO = typeof indexedDB !== "undefined";
  var dbPromise = null, dbActual = null;
  function invalidarDB(db) {
    if (db && dbActual !== db) return;
    dbActual = null;
    dbPromise = null;
  }
  function siConexionRota(db, error) {
    if (db && error && (error.name === "InvalidStateError" || error.name === "UnknownError")) {
      // WebKit may invalidate a cached connection without an onclose event.
      // Retry only this dead handle, never overwrite a newer successful open.
      invalidarDB(db);
      return true;
    }
    return false;
  }

  function abrirDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      // onblocked puede ser seguido por onsuccess aun despues del rechazo:
      // cerrar esa conexion tardia evita mantener bloqueados otros upgrades.
      var aperturaAbandonada = false;
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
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
        reject(new Error("IndexedDB bloqueado (otra pestaña con una version vieja abierta)"));
      };
    });
    dbPromise = dbPromise.catch(function (e) { dbPromise = null; throw e; });
    return dbPromise;
  }

  async function guardar(blobCifrado) {
    // C170: an older IDB commit may finish after another tab wrote a NEWER
    // encrypted fallback. Snapshot the mirror BEFORE asynchronous IDB work.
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
            tx.onerror = tx.onabort = function () { reject(tx.error || new Error("Transacción IndexedDB abortada")); };
          });
          // Retire only the fallback this write actually superseded.
          // Another tab may have committed a newer encrypted queue to localStorage
          // while our IDB transaction was pending; never delete that other ACK.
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
    // If IDB's last write failed, the existing encrypted local fallback holds
    // the NEWER queue. A successful IDB commit removes this key (guardar()).
    // Prefer it on cold reopen; never resurrect the stale IDB row.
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
    // Compatible read of an older localStorage-only encrypted queue.
    try { return localStorage.getItem(LS_KEY); } catch (_) { return null; }
  }

  // #12 Outbox Poison-Pill Quarantine / Dead-Letter Queue (Ola G):
  // Isolates malformed or repeatedly failing ops so healthy sales keep syncing.
  var DLQ_KEY = "f123_outbox_dlq_v1";
  var DLQ_MAX = 50;
  var _failCounts = Object.create(null);

  function _readDlq() {
    try {
      var raw = localStorage.getItem(DLQ_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }
  function _writeDlq(arr) {
    try { localStorage.setItem(DLQ_KEY, JSON.stringify((arr || []).slice(-DLQ_MAX))); } catch (_) {}
  }
  function quarantine(op, reason) {
    var list = _readDlq();
    var entry = {
      id: (op && (op.opId || op.id)) ? String(op.opId || op.id) : ("dlq-" + Date.now()),
      reason: String(reason || "unknown").slice(0, 160),
      at: Date.now(),
      op: op || null
    };
    list.push(entry);
    _writeDlq(list);
    try {
      if (typeof window !== "undefined" && window.F123Diag && typeof window.F123Diag.record === "function") {
        window.F123Diag.record("OUTBOX_DLQ_QUARANTINE", { count: Math.min(list.length, DLQ_MAX) });
      }
    } catch (_) {}
    return entry;
  }
  function recordFailure(opId, op, reason, maxRetries) {
    var key = String(opId || (op && (op.opId || op.id)) || "");
    var limit = Math.max(1, Number(maxRetries) || 5);
    if (!key) return { quarantined: false, attempts: 0 };
    _failCounts[key] = (_failCounts[key] || 0) + 1;
    if (_failCounts[key] >= limit) {
      var attempts = _failCounts[key];
      delete _failCounts[key];
      var entry = quarantine(op || { opId: key }, reason);
      return { quarantined: true, attempts: attempts, entry: entry };
    }
    return { quarantined: false, attempts: _failCounts[key] };
  }
  function clearFailure(opId) {
    if (opId) delete _failCounts[String(opId)];
  }

  window.OCOutbox = {
    guardar: guardar,
    leer: leer,
    dlq: {
      quarantine: quarantine,
      recordFailure: recordFailure,
      clearFailure: clearFailure,
      list: _readDlq,
      count: function () { return _readDlq().length; },
      clear: function () { _failCounts = Object.create(null); try { localStorage.removeItem(DLQ_KEY); } catch (_) {} }
    }
  };
})();
