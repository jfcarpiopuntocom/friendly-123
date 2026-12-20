// idb-archivo.js — friendly-123 (Fase 2 del plan de blindaje de datos, 2026-08-04)
// ============================================================================
// POR QUE: cuando localStorage se llena, guardarEstadoLocal() (mock-backend.js)
// tenia que elegir entre no guardar la venta de HOY o recortar el log de
// actividad VIEJO. El log de actividad es a la vez la evidencia forense de un
// robo y el insumo de la reconciliacion (hechos.js/reconciliacion.js) — hasta
// ahora, recortarlo significaba BORRARLO para siempre.
//
// Este archivo mueve los movimientos viejos a IndexedDB (sin techo practico de
// espacio, mismo criterio que idb-fotos.js) en vez de descartarlos. Nada se
// pierde: solo se muda de un almacen lleno a uno con espacio.
//
// CONTRATO: put() usa el id del propio movimiento como clave — reintentar con
// el mismo lote no duplica nada (sobrescribe con el mismo valor).
//
// Si IndexedDB no existe en este navegador: todas las funciones son no-op
// seguro (mismo criterio que idb-fotos.js) — guardarEstadoLocal() sigue
// funcionando como hoy, sin este resguardo extra pero sin romperse.
(function () {
  const DB_NAME = "f123_archivo";
  const STORE = "movimientos";
  const SOPORTADO = "indexedDB" in window;
  let dbPromise = null;
  let openedDb = null;

  function dropDb() {
    if (openedDb && typeof openedDb.close === "function") {
      try { openedDb.close(); } catch (_) {}
    }
    openedDb = null;
    dbPromise = null;
  }

  function esSafariMovil() {
    try {
      const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
      return /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
    } catch (_) { return false; }
  }

  function abrirDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let settled = false;
      const timeoutMs = esSafariMovil() ? 8000 : 15000;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        dropDb();
        reject(new Error("IndexedDB open timeout"));
      }, timeoutMs);
      let req;
      try {
        req = indexedDB.open(DB_NAME, 1);
      } catch (err) {
        clearTimeout(timer);
        dropDb();
        reject(err);
        return;
      }
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => {
        if (settled) {
          try { req.result && req.result.close && req.result.close(); } catch (_) {}
          return;
        }
        settled = true;
        clearTimeout(timer);
        openedDb = req.result;
        if (openedDb) {
          openedDb.onclose = () => dropDb();
          openedDb.onversionchange = () => dropDb();
        }
        resolve(req.result);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        dropDb();
        reject(req.error);
      };
      req.onblocked = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        dropDb();
        reject(new Error("IndexedDB bloqueado (otra pestaña con una version vieja abierta)"));
      };
    });
    return dbPromise;
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pageshow", function (ev) {
      if (ev && ev.persisted) dropDb();
    });
  }

  // #21 Safari IDB Zombie-Connection + Transaction Watchdog (Ola G):
  var TX_WATCHDOG_MS = 10000;
  function _esConexionZombie(err) {
    return !!(err && (err.name === "InvalidStateError" || err.name === "UnknownError"));
  }
  function _conWatchdogTx(nombre, fn) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        dropDb();
        try {
          if (typeof window !== "undefined" && window.F123Diag && typeof window.F123Diag.record === "function") {
            window.F123Diag.record("IDB_WATCHDOG", { store: DB_NAME, op: nombre });
          }
        } catch (_) {}
        reject(new Error("IndexedDB transaction timeout (" + nombre + ")"));
      }, TX_WATCHDOG_MS);
      const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); };
      const fail = (e) => { if (settled) return; settled = true; clearTimeout(timer); reject(e); };
      try { fn(done, fail); } catch (e) { fail(e); }
    });
  }

  // Archiva un lote. Idempotente: reintentar con el mismo lote no duplica.
  // Los movimientos sin id propio reciben uno sintetico estable (fecha+indice)
  // para que igual queden archivados sin romper el keyPath.
  function _canonStr(v) {
    if (v === null || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "number") return Number.isFinite(v) ? (Object.is(v, -0) ? "0" : JSON.stringify(v)) : "null";
    if (typeof v === "string") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map((el) => (el === undefined ? "null" : _canonStr(el))).join(",") + "]";
    if (typeof v === "object") {
      const ks = Object.keys(v).sort();
      const out = [];
      for (let i = 0; i < ks.length; i++) {
        if (v[ks[i]] !== undefined) out.push(JSON.stringify(ks[i]) + ":" + _canonStr(v[ks[i]]));
      }
      return "{" + out.join(",") + "}";
    }
    return "null";
  }

  function _idDeterminista(m, idx) {
    const s = _canonStr({
      tipo: m && m.tipo ? String(m.tipo) : "",
      fecha: m && m.fecha ? String(m.fecha) : "sinfecha",
      clienteId: m && m.clienteId ? String(m.clienteId) : "",
      monto: m && m.monto !== undefined ? m.monto : null,
      metodoPago: m && m.metodoPago ? String(m.metodoPago) : "",
      opId: m && m.opId ? String(m.opId) : "",
      nota: m && m.nota ? String(m.nota) : "",
      idx: Number.isInteger(idx) ? idx : 0,
    });
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193);
      h2 ^= (c + i) & 0xffff; h2 = Math.imul(h2, 0x85ebca6b);
    }
    const fecha = m && m.fecha ? String(m.fecha).slice(0, 10) : "sinfecha";
    return fecha + "_" + (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
  }

  // Coordinador de escritura exclusiva (Web Locks + BroadcastChannel + cola FIFO)
  let _writeTail = Promise.resolve();
  let _bc = null;
  try { if (typeof BroadcastChannel !== "undefined") _bc = new BroadcastChannel("f123-ledger-sync-v1"); } catch (_) { _bc = null; }

  function conCandado(fn, meta) {
    const exec = async () => {
      const res = await fn();
      if (_bc) { try { _bc.postMessage({ type: "COMMIT", ts: Date.now(), meta: meta || null }); } catch (_) {} }
      return res;
    };
    if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
      return navigator.locks.request("f123-idb-writer-v1", { mode: "exclusive" }, exec);
    }
    const next = _writeTail.then(exec, exec);
    _writeTail = next.catch(() => {});
    return next;
  }

  async function archivarLote(movimientos) {
    if (!SOPORTADO || !Array.isArray(movimientos) || !movimientos.length) return false;
    for (let intento = 0; intento < 2; intento++) {
      try {
        const db = await abrirDB();
        await _conWatchdogTx("archivarLote", (resolve, reject) => {
          const tx = db.transaction(STORE, "readwrite");
          const store = tx.objectStore(STORE);
          movimientos.forEach((m, i) => {
            const conId = m && m.id ? m : { ...m, id: _idDeterminista(m, i) };
            store.put(conId);
          });
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
        });
        return true;
      } catch (err) {
        if (_esConexionZombie(err) && intento === 0) { dropDb(); continue; }
        console.error("[idb-archivo] archivarLote:", err);
        return false;
      }
    }
    return false;
  }

  async function leerTodos() {
    if (!SOPORTADO) return [];
    for (let intento = 0; intento < 2; intento++) {
      try {
        const db = await abrirDB();
        return await _conWatchdogTx("leerTodos", (resolve, reject) => {
          const tx = db.transaction(STORE, "readonly");
          const req = tx.objectStore(STORE).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        });
      } catch (err) {
        if (_esConexionZombie(err) && intento === 0) { dropDb(); continue; }
        console.error("[idb-archivo] leerTodos:", err);
        return [];
      }
    }
    return [];
  }

  async function contar() {
    if (!SOPORTADO) return 0;
    for (let intento = 0; intento < 2; intento++) {
      try {
        const db = await abrirDB();
        return await _conWatchdogTx("contar", (resolve, reject) => {
          const tx = db.transaction(STORE, "readonly");
          const req = tx.objectStore(STORE).count();
          req.onsuccess = () => resolve(req.result || 0);
          req.onerror = () => reject(req.error);
        });
      } catch (err) {
        if (_esConexionZombie(err) && intento === 0) { dropDb(); continue; }
        return 0;
      }
    }
    return 0;
  }

  window.OCArchivo = { archivarLote, leerTodos, contar, conCandado, _idDeterminista, soportado: () => SOPORTADO };
  window.F123WriteCoord = { runExclusive: conCandado };
})();
