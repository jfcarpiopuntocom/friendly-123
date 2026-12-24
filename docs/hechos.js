/*!
 * hechos.js — Amigable-123 · MICELIO FASE A
 * ============================================================================
 * QUE ES ESTO
 * ----------------------------------------------------------------------------
 * El registro de HECHOS: la base del cuaderno compartido. Ver el documento de
 * diseño en _private/DISENO-MICELIO.md.
 *
 * La idea central, en una linea: dejar de sincronizar ESTADO y empezar a
 * sincronizar HECHOS.
 *
 *   Estado  -> "el producto X tiene 5 unidades".
 *              Es una OPINION sobre el mundo. Dos opiniones distintas se
 *              pisan, y la ultima en llegar borra a la otra. Eso es perdida
 *              de datos silenciosa cuando dos celulares vendieron offline.
 *
 *   Hecho   -> "a las 10:32, Ana vendio 2 unidades del producto X en D1".
 *              Es algo que PASO. Dos hechos distintos no se pisan: se SUMAN.
 *
 * El inventario deja de ser un numero guardado y pasa a ser el resultado de
 * aplicar todos los hechos conocidos. Si aparece un hecho viejo que faltaba,
 * se aplica y el numero se corrige solo. Nada se pierde porque nada se
 * sobreescribe.
 *
 * ----------------------------------------------------------------------------
 * FASE A: ESCRIBIR EN PARALELO, SIN QUE NADIE LEA
 * ----------------------------------------------------------------------------
 * Este archivo SOLO ESCRIBE. No cambia ninguna pantalla, no reemplaza al
 * estado actual y nadie consume todavia lo que guarda. Es deliberado:
 *
 *   - Riesgo cero. Si esto falla entero, la app sigue funcionando igual.
 *   - Empieza a acumular historia REAL desde ya, para que cuando lleguen las
 *     fases que la usan (reconstruir inventario, sincronizar, micelio) haya
 *     meses de hechos verdaderos en vez de una base vacia.
 *
 * NO conectar esto a la UI ni usarlo como fuente de verdad hasta la Fase B,
 * que primero reconstruye el inventario desde los hechos y lo COMPARA contra
 * el estado actual para detectar discrepancias sin que el usuario vea nada.
 *
 * ----------------------------------------------------------------------------
 * POR QUE NO ES audit-store.js
 * ----------------------------------------------------------------------------
 * Son dos cosas distintas y ambas deben existir:
 *
 *   audit-store.js  Forense LOCAL. "Quien hizo que, cuando, con que resultado"
 *                   para que JFC pueda auditar un negocio. Se queda en el
 *                   dispositivo y no necesita ordenarse contra nadie.
 *
 *   hechos.js       Registro REPLICABLE. Esta pensado para viajar entre
 *                   dispositivos y fusionarse sin perder nada. Por eso lleva
 *                   tres cosas que audit-store no necesita: identidad de
 *                   dispositivo, reloj vectorial y cadena de hash.
 *
 * ----------------------------------------------------------------------------
 * DECISIONES DE JFC QUE ESTE ARCHIVO RESPETA
 * ----------------------------------------------------------------------------
 * "guardar todo para siempre, el log es algo que es central, los logs"
 *   -> NO hay poda, ni limite de registros, ni borrado por antiguedad.
 *      El crecimiento se ataca comprimiendo y leyendo bajo demanda, NUNCA
 *      descartando. Si algun dia se agrega compactacion, debe conservar el
 *      hecho original, no reemplazarlo.
 *
 * ============================================================================
 */
(function (global) {
  "use strict";

  // FIX (JFC 2026-08-20, bug G2): DB_NAME/META_KEY eran literales compartidos
  // sin querer con AMIGABLE/Consultorio-123 (mismo bug ya corregido hoy en
  // consultorio-123). aislamiento.js ya aisla IndexedDB por app a nivel de
  // transporte, asi que esto no era un hoyo activo -- pero se corrige igual,
  // como segunda capa de defensa y por consistencia entre las 3 apps. Rename
  // CON migracion: nunca se borra la base vieja (es el ledger de ventas).
  var DB_NAME = "f123_hechos_db";
  var DB_NAME_VIEJA = "amg_hechos_db";
  var MIGRACION_KEY = "f123_hechos_migrado_v1";
  var DB_VERSION = 1;
  var STORE = "hechos";
  var META_KEY = "f123_hechos_meta_v1";   // contador local + reloj + ultimo hash

  // ---------------------------------------------------------------------------
  // Identidad del dispositivo
  // ---------------------------------------------------------------------------
  // El instanceId ya lo asigna auth-ui.js al activar (f123_owned). Si
  // todavia no existe (demo sin activar), se genera uno local y estable para
  // que los hechos de este dispositivo tengan autor desde el primer minuto.
  // Cuando el dispositivo se active de verdad, auth-ui.js escribira el suyo;
  // los hechos viejos conservan el id con el que nacieron, que es correcto:
  // fueron generados por este aparato antes de tener licencia.
  function deviceId() {
    try {
      /* BUG (JFC 2026-08-19): esto leia "amigable_owned", la clave de la app
         HERMANA. friendly-123 guarda en "f123_owned", asi que el instanceId
         NUNCA se encontraba y toda la cadena de hechos caia al id local
         anonimo "loc-...". El sello antifraude quedaba sin autor real en cada
         dispositivo activado. Clase de bug ya conocida: "codigo correcto pero
         no cambia nada" casi siempre es una clave vieja de localStorage. */
      var owned = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      if (owned.instanceId) return owned.instanceId;
    } catch (_) {}
    try {
      var local = localStorage.getItem("f123_hechos_instancia");
      if (local) return local;
      var nuevo = "loc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
      localStorage.setItem("f123_hechos_instancia", nuevo);
      return nuevo;
    } catch (_) {
      return "loc-efimero";
    }
  }

  // A new ledger stream is local to this device and notebook. Never change
  // the enrollment ID, PIN, or identifiers on already committed receipts.
  function instanceId(meta) {
    var device = deviceId();
    meta = meta || leerMeta();
    return meta.dispositivo === device && /^ledger-[a-f0-9]{32}$/.test(meta.instanceId)
      ? meta.instanceId : device;
  }

  function autorActual() {
    try {
      if (global.OCCurrentUser && global.OCCurrentUser.nombre) return String(global.OCCurrentUser.nombre);
    } catch (_) {}
    try {
      if (global.OCAuth && global.OCAuth.rolActual) return String(global.OCAuth.rolActual() || "");
    } catch (_) {}
    return "";
  }

  // ---------------------------------------------------------------------------
  // Meta local: contador, reloj vectorial y ultimo hash de la cadena
  // ---------------------------------------------------------------------------
  var metaVolatil = null;
  function leerMeta() {
    try {
      var m = JSON.parse(localStorage.getItem(META_KEY) || "null");
      if (metaVolatil && metaVolatil.dispositivo === deviceId() &&
          metaVolatil.ambito === localStorage.getItem("f123_tienda_activa") &&
          metaVolatil.anterior === JSON.stringify(m)) m = JSON.parse(metaVolatil.valor);
      if (m && typeof m === "object") {
        var _mc = Number(m.contador);
        m.contador = Number.isSafeInteger(_mc) && _mc >= 0 ? _mc : 0;
        m.reloj = (m.reloj && typeof m.reloj === "object") ? m.reloj : {};
        m.ultimoHash = typeof m.ultimoHash === "string" ? m.ultimoHash : "";
        return m;
      }
    } catch (_) {}
    return { contador: 0, reloj: {}, ultimoHash: "" };
  }

  function guardarMeta(m) {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(m));
      metaVolatil = null;
    } catch (_) {
      // Quota on the metadata sidecar does not undo a committed IDB receipt.
      // Keep its author recognizable by the activity log and sync in this tab.
      try {
        if (m.dispositivo) metaVolatil = { dispositivo: m.dispositivo,
          ambito: localStorage.getItem("f123_tienda_activa"),
          anterior: JSON.stringify(JSON.parse(localStorage.getItem(META_KEY) || "null")),
          valor: JSON.stringify(m) };
      } catch (_) {}
    }
  }

  // ---------------------------------------------------------------------------
  // Hash de encadenamiento
  // ---------------------------------------------------------------------------
  // Encadena los hechos DEL MISMO DISPOSITIVO: cada uno incluye el hash del
  // anterior, asi que alterar uno viejo rompe todos los siguientes y se nota.
  // Es tamper-EVIDENTE, no tamper-PROOF: prueba que algo se toco, no impide
  // tocarlo. La politica de privacidad debe decir exactamente eso y nada mas.
  //
  // Se usa SHA-256 via WebCrypto cuando esta disponible. En contextos sin
  // crypto.subtle (http plano en algunos navegadores viejos) se cae a un hash
  // simple no criptografico: sirve para detectar corrupcion accidental, NO
  // para detectar manipulacion deliberada. Se marca con prefijo "w:" para que
  // una auditoria futura sepa que ese tramo de la cadena es debil.
  function hashDebil(txt) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < txt.length; i++) {
      var c = txt.charCodeAt(i);
      h1 = (h1 ^ c) >>> 0; h1 = (h1 * 0x01000193) >>> 0;
      h2 = (h2 + c * (i + 1)) >>> 0;
    }
    return "w:" + h1.toString(16) + h2.toString(16);
  }

  function calcularHash(txt) {
    try {
      if (global.crypto && global.crypto.subtle && global.crypto.subtle.digest) {
        return global.crypto.subtle
          .digest("SHA-256", new TextEncoder().encode(txt))
          .then(function (buf) {
            return Array.from(new Uint8Array(buf))
              .map(function (b) { return b.toString(16).padStart(2, "0"); })
              .join("");
          })
          .catch(function () { return hashDebil(txt); });
      }
    } catch (_) {}
    return Promise.resolve(hashDebil(txt));
  }

  // ---------------------------------------------------------------------------
  // IndexedDB
  // ---------------------------------------------------------------------------
  var OPEN_TIMEOUT_MS = 8000;
  var UPGRADE_TIMEOUT_MS = 15000;
  var DATABASES_TIMEOUT_MS = 1500;
  var TX_TIMEOUT_MS = 10000;
  var MIGRACION_BACKOFF_MS = [0, 5000, 15000, 30000];
  function _abrirCruda(nombre, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB || typeof global.indexedDB.open !== "function") {
        reject(new Error("IndexedDB no disponible"));
        return;
      }
      var req;
      try { req = global.indexedDB.open(nombre, DB_VERSION); }
      catch (err) { reject(err); return; }
      var settled = false, watchdog = null;
      var baseMs = (typeof timeoutMs === "number" && timeoutMs > 0) ? timeoutMs : OPEN_TIMEOUT_MS;
      function resetWatchdog(ms) {
        if (watchdog) clearTimeout(watchdog);
        watchdog = setTimeout(function () {
          fail(new Error("IndexedDB open timed out: " + nombre));
        }, ms);
      }
      function fail(err) {
        if (settled) return;
        settled = true;
        if (watchdog) { clearTimeout(watchdog); watchdog = null; }
        reject(err);
      }
      resetWatchdog(baseMs);
      req.onupgradeneeded = function (e) {
        if (settled) {
          try { if (e && e.target && e.target.transaction && typeof e.target.transaction.abort === "function") e.target.transaction.abort(); } catch (_) {}
          return;
        }
        resetWatchdog(Math.max(baseMs, UPGRADE_TIMEOUT_MS));
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          // keyPath "id" = "<instanceId>-<contador>". Dos dispositivos NUNCA
          // generan el mismo id sin haberse coordinado, asi que la fusion no
          // puede colisionar. Es la propiedad que elimina de raiz la clase de
          // bug mas fea de un sistema distribuido.
          var st = db.createObjectStore(STORE, { keyPath: "id" });
          st.createIndex("ts", "ts", { unique: false });
          st.createIndex("tipo", "tipo", { unique: false });
          st.createIndex("instanceId", "instanceId", { unique: false });
        }
      };
      req.onsuccess = function (e) {
        var db = (e && e.target && e.target.result) || req.result;
        if (settled) {
          try { if (db && typeof db.close === "function") db.close(); } catch (_) {}
          return;
        }
        settled = true;
        if (watchdog) { clearTimeout(watchdog); watchdog = null; }
        resolve(db);
      };
      req.onerror = function () { fail(req.error || new Error("no se pudo abrir " + nombre)); };
      req.onblocked = function () { fail(new Error("IndexedDB bloqueado: " + nombre)); };
    });
  }

  function _migracionHecha() {
    try { return localStorage.getItem(MIGRACION_KEY) === "1"; } catch (_) { return false; }
  }
  var _migracionFallos = 0;
  var _migracionProximoIntento = 0;
  function _marcarMigracionHecha() {
    _migracionFallos = 0;
    _migracionProximoIntento = 0;
    try { localStorage.setItem(MIGRACION_KEY, "1"); } catch (_) {}
  }
  function _registrarFalloMigracion() {
    _migracionFallos++;
    var espera = MIGRACION_BACKOFF_MS[Math.min(_migracionFallos - 1, MIGRACION_BACKOFF_MS.length - 1)];
    _migracionProximoIntento = espera > 0 ? (Date.now() + espera) : 0;
  }
  function _listarDatabasesConLimite(timeoutMs) {
    if (!global.indexedDB || typeof global.indexedDB.databases !== "function") {
      return Promise.resolve(null);
    }
    return new Promise(function (resolve) {
      var settled = false;
      var ms = (typeof timeoutMs === "number" && timeoutMs > 0) ? timeoutMs : DATABASES_TIMEOUT_MS;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve(null);
      }, ms);
      function done(val) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      }
      try {
        Promise.resolve(global.indexedDB.databases()).then(
          function (list) { done(Array.isArray(list) ? list : null); },
          function () { done(null); }
        );
      } catch (_) {
        done(null);
      }
    });
  }
  var _migracionEnCurso = null;
  function _migrarDesdeBaseVieja(dbNueva) {
    if (_migracionHecha()) return Promise.resolve();
    if (_migracionProximoIntento && Date.now() < _migracionProximoIntento) return Promise.resolve();
    if (_migracionEnCurso) return _migracionEnCurso;
    var p = (async function () {
      // Verified absence via indexedDB.databases() avoids creating an empty legacy DB.
      // Bounded by DATABASES_TIMEOUT_MS so a hanging Safari/WebKit databases() call never stalls Hechos.
      // Timeout returns null and falls through to legacy open WITHOUT marking migration done.
      // aislamiento.js prefixes indexedDB.open() with "<namespace>::" without wrapping databases().
      try {
        var dbs = await _listarDatabasesConLimite(DATABASES_TIMEOUT_MS);
        if (Array.isArray(dbs)) {
          var iso = global.AMG && global.AMG.Aislamiento;
          var isoPrefijo = (iso && iso.namespace) ? (String(iso.namespace) + "::") : "";
          if (!dbs.some(function (d) {
            if (!d) return false;
            return d.name === DB_NAME_VIEJA ||
              (isoPrefijo && d.name === isoPrefijo + DB_NAME_VIEJA) ||
              d.name === "f123::" + DB_NAME_VIEJA;
          })) {
            _marcarMigracionHecha();
            return;
          }
        }
      } catch (_) {}
      var dbVieja = null;
      try {
        dbVieja = await _abrirCruda(DB_NAME_VIEJA);
      } catch (_) {
        // R8-03: transient open/blocked/timeout failure MUST NOT mark migration complete.
        _registrarFalloMigracion();
        return;
      }
      try {
        if (!dbVieja || !dbVieja.objectStoreNames || !dbVieja.objectStoreNames.contains(STORE)) {
          if (!Array.isArray(dbs) || dbs.some(function (d) { return d && d.name === DB_NAME_VIEJA; })) { _registrarFalloMigracion(); return; }
          _marcarMigracionHecha();
          return;
        }
        var lectura = await new Promise(function (resolve) {
          var timer = null;
          var done = false;
          var txLeer = null;
          function fin(ok, arr) {
            if (done) return;
            done = true;
            if (timer) { clearTimeout(timer); timer = null; }
            resolve({ ok: ok, registros: arr });
          }
          try {
            txLeer = dbVieja.transaction(STORE, "readonly");
            var reqTodos = txLeer.objectStore(STORE).getAll();
            var registros = null;
            timer = setTimeout(function () {
              try { if (txLeer && typeof txLeer.abort === "function") txLeer.abort(); } catch (_) {}
              fin(false, null);
            }, TX_TIMEOUT_MS);
            reqTodos.onsuccess = function () {
              registros = Array.isArray(reqTodos.result) ? reqTodos.result : [];
              if (!("oncomplete" in txLeer)) fin(true, registros);
            };
            reqTodos.onerror = function () { fin(false, null); };
            txLeer.oncomplete = function () { fin(registros !== null, registros || []); };
            txLeer.onerror = function () { fin(false, null); };
            txLeer.onabort = function () { fin(false, null); };
          } catch (_) { fin(false, null); }
        });
        if (!lectura.ok) {
          _registrarFalloMigracion();
          return;
        }
        if (!lectura.registros.length) {
          if (!Array.isArray(dbs) || dbs.some(function (d) { return d && d.name === DB_NAME_VIEJA; })) { _registrarFalloMigracion(); return; }
          _marcarMigracionHecha();
          return;
        }
        var escritoOk = await new Promise(function (resolve) {
          var timer = null;
          var done = false;
          var txEscribir = null;
          function fin(ok) {
            if (done) return;
            done = true;
            if (timer) { clearTimeout(timer); timer = null; }
            resolve(ok);
          }
          try {
            txEscribir = dbNueva.transaction(STORE, "readwrite");
            var putError = false;
            timer = setTimeout(function () {
              putError = true;
              try { if (txEscribir && typeof txEscribir.abort === "function") txEscribir.abort(); } catch (_) {}
              fin(false);
            }, TX_TIMEOUT_MS);
            for (var idx = 0; idx < lectura.registros.length; idx++) {
              try {
                var putReq = txEscribir.objectStore(STORE).put(lectura.registros[idx]);
                if (putReq && typeof putReq === "object") {
                  putReq.onerror = function () {
                    putError = true;
                    try { if (typeof txEscribir.abort === "function") txEscribir.abort(); } catch (_) {}
                  };
                }
              } catch (_) {
                putError = true;
                try { if (typeof txEscribir.abort === "function") txEscribir.abort(); } catch (_) {}
                break;
              }
            }
            txEscribir.oncomplete = function () {
              if (!putError && !done) {
                _marcarMigracionHecha();
                try { console.warn("[hechos] migrados " + lectura.registros.length + " hecho(s) desde la base compartida vieja"); } catch (_) {}
                fin(true);
              } else {
                fin(false);
              }
            };
            txEscribir.onerror = function () { fin(false); };
            txEscribir.onabort = function () { fin(false); };
          } catch (_) { fin(false); }
        });
        if (!escritoOk) _registrarFalloMigracion();
      } finally {
        try { if (dbVieja && typeof dbVieja.close === "function") dbVieja.close(); } catch (_) {}
      }
    })();
    _migracionEnCurso = p;
    return p.finally(function () { if (_migracionEnCurso === p) _migracionEnCurso = null; });
  }

  var _db = null;
  var _dbPromise = null;
  function abrirDB() {
    if (_db) {
      if (!_migracionHecha()) {
        var actual = _db;
        return _migrarDesdeBaseVieja(actual).then(function () {
          return _db === actual ? actual : abrirDB();
        });
      }
      return Promise.resolve(_db);
    }
    if (_dbPromise) return _dbPromise;
    var p = _abrirCruda(DB_NAME).then(function (db) {
      var cerrado = false;
      db.onclose = function () { cerrado = true; if (_db === db) _db = null; if (_dbPromise === p) _dbPromise = null; };
      db.onversionchange = function () {
        cerrado = true;
        try { db.close(); } catch (_) {}
        if (_db === db) _db = null;
        if (_dbPromise === p) _dbPromise = null;
      };
      return _migrarDesdeBaseVieja(db).then(function () {
        if (cerrado) {
          if (_db === db) _db = null;
          if (_dbPromise === p) _dbPromise = null;
          throw new Error("IndexedDB cerrado durante migracion: " + DB_NAME);
        }
        _db = db;
        return db;
      });
    }).catch(function (err) {
      if (_dbPromise === p) _dbPromise = null;
      throw err;
    });
    _dbPromise = p;
    return p;
  }

  function guardar(hecho) {
    return guardarConRevision(hecho);
  }

  function guardarConRevision(hecho, cantidadLeida) {
    return abrirDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readwrite");
        var fallo = null;
        var store = tx.objectStore(STORE);
        function agregar() {
          var req = store.add(hecho); // nunca sobrescribir un hecho existente
          req.onerror = function () { fallo = req.error; };
        }
        if (cantidadLeida === undefined) agregar();
        else {
          // First-use tabs may have different author IDs, so add() alone cannot
          // detect a concurrent receipt. Check the append-only ledger inside
          // this write transaction and retry the original opId lookup on change.
          var count = store.count();
          count.onsuccess = function () {
            if (count.result === cantidadLeida) return agregar();
            fallo = new Error('El registro cambió durante el abono.');
            fallo.name = 'RevisionChanged';
            tx.abort();
          };
        }
        tx.oncomplete = function () { resolve(hecho); };
        tx.onerror = function () { reject(fallo || tx.error); };
        tx.onabort = function () { reject(fallo || tx.error || new DOMException("hecho abortado", "AbortError")); };
      });
    });
  }

  // Un hecho remoto nunca puede reemplazar otro con el mismo ID. Verificamos
  // su contenido antes de importarlo y dejamos intacta la cadena local.
  function importarRemoto(hecho) {
    if (!hecho || typeof hecho.id !== "string" || !hecho.id ||
        typeof hecho.instanceId !== "string" || typeof hecho.hash !== "string" ||
        !hecho.hash || !hecho.reloj || !hecho.tipo || !Number.isFinite(Number(hecho.ts))) {
      return Promise.reject(new Error("hecho remoto invalido"));
    }
    var base = JSON.stringify({
      id: hecho.id, instanceId: hecho.instanceId, autor: hecho.autor,
      reloj: hecho.reloj, ts: hecho.ts, tipo: hecho.tipo,
      datos: hecho.datos, hashPrevio: hecho.hashPrevio
    });
    return (hecho.hash.slice(0, 2) === "w:" ? Promise.resolve(hashDebil(base)) : calcularHash(base)).then(function (hash) {
      if (hash !== hecho.hash) throw new Error("hash remoto no coincide");
      return abrirDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, "readwrite");
          var st = tx.objectStore(STORE), existente = null, nuevo = false, fallo = null;
          var leer = st.get(hecho.id);
          leer.onsuccess = function () {
            existente = leer.result;
            if (existente) {
              if (JSON.stringify(existente) !== JSON.stringify(hecho)) {
                fallo = new Error("colision de ID de hecho: " + hecho.id);
                tx.abort();
              }
              return;
            }
            st.add(hecho); nuevo = true;
          };
          tx.oncomplete = function () {
            if (nuevo) try {
              global.dispatchEvent(new CustomEvent("oc-hecho-remoto", { detail: { id: hecho.id, tipo: hecho.tipo } }));
              global.dispatchEvent(new CustomEvent("oc-sync-merge", { detail: { hechos: 1 } }));
            } catch (_) {}
            resolve(nuevo);
          };
          tx.onabort = function () { reject(fallo || tx.error || new DOMException("importacion de hecho abortada", "AbortError")); };
          tx.onerror = function (ev) { fallo = fallo || (ev.target && ev.target.error) || tx.error; };
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Registrar un hecho
  // ---------------------------------------------------------------------------
  var _cola = Promise.resolve();   // serializa: la cadena de hash no admite carreras
  var _ultimoError = null;
  function _registrarUltimoError(e) {
    if (!e) { _ultimoError = null; return; }
    _ultimoError = {
      name: String(e.name || "Error").slice(0, 60),
      message: String(e.message || e).slice(0, 140),
      status: Number.isFinite(Number(e.status)) ? Number(e.status) : null
    };
  }
  function _parseSeq(id, yo) {
    if (typeof id !== "string" || typeof yo !== "string" || !yo) return null;
    var prefix = yo + "-";
    if (id.indexOf(prefix) !== 0) return null;
    var tail = id.slice(prefix.length);
    if (!/^\d+$/.test(tail)) return null;
    var n = Number(tail);
    return Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER ? n : null;
  }
  function _randomHex16() {
    try {
      if (global.crypto && typeof global.crypto.getRandomValues === "function") {
        var bytes = global.crypto.getRandomValues(new Uint8Array(16));
        return Array.from(bytes, function (n) { return n.toString(16).padStart(2, '0'); }).join('');
      }
    } catch (_) {}
    // Primitive fallback when Web Crypto is unavailable in an older browser.
    var out = "";
    for (var i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  function construirYGuardar(tipo, datos, reintentos, opciones) {
    return todos().then(function (lista) {
      var repetido = opciones && opciones.repetido && opciones.repetido(lista);
      if (repetido) return repetido;
      var meta = leerMeta();
      var yo = instanceId(meta);
      var nuevoFlujo = false;
      // Metadata belongs to an author, not to the browser forever. Activation used
      // to carry an anonymous author's counter/hash into the licensed author and
      // generate a false sequence gap. IndexedDB is the committed source of truth;
      // reading its tail also recovers a lost/stale localStorage counter on reload.
      var colaAutor = lista.filter(function (h) { return h && h.instanceId === yo && _parseSeq(h.id, yo) !== null; }).sort(function (a, b) {
        return _parseSeq(a.id, yo) - _parseSeq(b.id, yo);
      });
      var ultimo = colaAutor[colaAutor.length - 1];
      var sec = ultimo ? _parseSeq(ultimo.id, yo) : 0;
      if (!Number.isSafeInteger(sec) || sec < 0 || sec >= Number.MAX_SAFE_INTEGER) throw new Error('secuencia local invalida');
      if (meta.instanceId === yo && meta.contador > sec) {
        // A second tab may have committed between todos() and leerMeta().
        // Recheck the row count in the write transaction. Never reuse a
        // sequence number or invent a predecessor on the original stream.
        if (!Number.isSafeInteger(meta.contador)) throw new Error('contador local invalido');
        meta.corte = { origen: yo, registrado: meta.contador, visible: sec, ultimoHash: meta.ultimoHash };
        meta.dispositivo = deviceId();
        meta.reloj[yo] = sec;
        yo = 'ledger-' + _randomHex16();
        sec = 0;
        ultimo = null;
        nuevoFlujo = true;
      }
      if (meta.dispositivo && meta.dispositivo !== deviceId()) {
        delete meta.dispositivo;
        delete meta.corte;
      }
      meta.instanceId = yo;
      meta.contador = sec + 1;
      meta.ultimoHash = ultimo ? ultimo.hash : '';
      // Reloj vectorial: cuantos hechos conoce este dispositivo de cada uno.
      // Comparando dos relojes se sabe, SIN depender de la hora del celular,
      // si un hecho paso antes que otro o si fueron concurrentes. Importa
      // porque un telefono con la fecha mal puesta arruinaria cualquier orden
      // basado en ts; ts queda solo para mostrarle algo legible al usuario.
      meta.reloj[yo] = meta.contador;

      var hecho = {
        id: yo + "-" + meta.contador,
        instanceId: yo,
        autor: autorActual(),
        reloj: JSON.parse(JSON.stringify(meta.reloj)),
        ts: Date.now(),
        tipo: String(tipo || "desconocido"),
        datos: datos == null ? {} : datos,
        hashPrevio: meta.ultimoHash,
        hash: ""
      };

      // El hash cubre todo el hecho MENOS el propio campo hash.
      var base = JSON.stringify({
        id: hecho.id, instanceId: hecho.instanceId, autor: hecho.autor,
        reloj: hecho.reloj, ts: hecho.ts, tipo: hecho.tipo,
        datos: hecho.datos, hashPrevio: hecho.hashPrevio
      });

      return calcularHash(base).then(function (h) {
        hecho.hash = h;
        meta.ultimoHash = h;
        var escritura = nuevoFlujo || (opciones && opciones.verificarRevision)
          ? guardarConRevision(hecho, lista.length) : guardar(hecho);
        return escritura.then(function () {
          // La meta se persiste SOLO si el hecho llego a disco. Al reves se
          // perderia un eslabon de la cadena y todo lo siguiente pareceria
          // manipulado sin serlo.
          guardarMeta(meta);
          _ultimoError = null;
          try { global.dispatchEvent(new CustomEvent("oc-hecho-local", { detail: hecho })); } catch (_) {}
          return hecho;
        });
      });
    }).catch(function (e) {
      // Two tabs can read the same tail before either commits. add() protects the
      // first receipt; the other tab must reread and append, never overwrite it.
      if (e && (e.name === 'ConstraintError' || e.name === 'RevisionChanged') && reintentos < 4) return construirYGuardar(tipo, datos, reintentos + 1, opciones);
      _registrarUltimoError(e);
      throw e;
    });
  }
  function registrar(tipo, datos, opciones) {
    var trabajo = _cola.then(function () { return construirYGuardar(tipo, datos, 0, opciones); });
    _cola = trabajo.catch(function (e) {
      _registrarUltimoError(e);
      try { console.warn("[hechos] no se pudo registrar:", e && e.message); } catch (_) {}
      return null;
    });
    return opciones && opciones.propagarConflicto ? trabajo.catch(function (e) {
      _registrarUltimoError(e);
      if (e && e.status === 409) throw e;
      return null;
    }) : _cola;
  }

  // ---------------------------------------------------------------------------
  // Lectura (para Fase B; hoy nadie la usa en produccion)
  // ---------------------------------------------------------------------------
  function todos(tipo) {
    return abrirDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readonly");
        var st = tx.objectStore(STORE);
        var req = tipo === undefined || !st.indexNames.contains("tipo") ? st.getAll() : st.index("tipo").getAll(tipo);
        var resultado, fallo;
        req.onsuccess = function () {
          // Orden estable: primero por ts, y ante empate por id, para que dos
          // dispositivos con el mismo conjunto de hechos produzcan la MISMA
          // lista. Sin desempate por id, dos replicas podrian discrepar.
          var r = (req.result || []).slice();
          if (tipo !== undefined) r = r.filter(function (h) { return h && h.tipo === tipo; });
          r.sort(function (a, b) { return (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
          resultado = r;
        };
        req.onerror = function () { fallo = req.error; };
        tx.oncomplete = function () { if (resultado === undefined) reject(new Error('lectura sin resultado')); else resolve(resultado); };
        tx.onerror = function () { reject(fallo || tx.error || new Error('lectura fallida')); };
        tx.onabort = function () { reject(fallo || tx.error || new Error('lectura abortada')); };
      });
    });
  }

  function contar() {
    return abrirDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readonly");
        var req = tx.objectStore(STORE).count();
        var resultado, fallo;
        req.onsuccess = function () { resultado = req.result; };
        req.onerror = function () { fallo = req.error; };
        tx.oncomplete = function () { if (resultado === undefined) reject(new Error('conteo sin resultado')); else resolve(resultado); };
        tx.onerror = function () { reject(fallo || tx.error || new Error('conteo fallido')); };
        tx.onabort = function () { reject(fallo || tx.error || new Error('conteo abortado')); };
      });
    });
  }

  // Verifica la cadena de hash de ESTE dispositivo. Devuelve el primer punto
  // donde se rompe, o null si esta intacta. Herramienta de diagnostico: no
  // corre sola, se llama a mano desde la consola o desde el panel.
  function verificarCadena() {
    return todos().then(function (lista) {
      var yo = instanceId();
      var meta = leerMeta();
      if (meta.corte && meta.dispositivo === deviceId()) {
        return { ok: false, razon: 'discontinuidad local registrada', corte: meta.corte };
      }
      var mios = lista.filter(function (h) { return h.instanceId === yo; });
      if (meta.instanceId === yo && meta.contador > mios.length) {
        return { ok: false, razon: 'secuencia local incompleta' };
      }
      mios.sort(function (a, b) {
        return (Number(a.id.split("-").pop()) || 0) - (Number(b.id.split("-").pop()) || 0);
      });
      var previo = "";
      for (var i = 0; i < mios.length; i++) {
        if (mios[i].hashPrevio !== previo) {
          return { ok: false, en: mios[i].id, esperaba: previo, encontro: mios[i].hashPrevio };
        }
        previo = mios[i].hash;
      }
      return null;
    });
  }

  // Comprueba TODAS las cadenas recibidas. Un hecho puede llegar antes de su
  // antecesor: se conserva, pero el saldo queda marcado como no verificado.
  // No repara ni descarta registros de clientes.
  var _cadenaVerificada = { firma: "", resultado: null };
  function verificarCadenas(lista) {
    if (!Array.isArray(lista)) return { ok: false, razon: "sin lectura de hechos" };
    // La UI consulta un saldo por cliente. Reutilizar la verificacion del MISMO
    // conjunto evita recalcular todos los SHA por cada tarjeta, sin confiar en
    // un cache si cualquier dato del conjunto cambia.
    var firma = JSON.stringify(lista);
    if (_cadenaVerificada.firma === firma && _cadenaVerificada.resultado) return _cadenaVerificada.resultado;
    var grupos = Object.create(null);
    for (var i = 0; i < lista.length; i++) {
      var h = lista[i], origen = h && h.instanceId;
      if (!origen || typeof h.id !== "string" || h.id.indexOf(origen + "-") !== 0) return { ok: false, razon: "identidad invalida", en: h && h.id };
      var sec = Number(h.id.slice(origen.length + 1));
      if (!Number.isSafeInteger(sec) || sec < 1) return { ok: false, razon: "secuencia invalida", en: h.id };
      (grupos[origen] || (grupos[origen] = [])).push({ h: h, sec: sec });
    }
    var origenes = Object.keys(grupos);
    for (var j = 0; j < origenes.length; j++) {
      var filas = grupos[origenes[j]].sort(function (a, b) { return a.sec - b.sec; });
      var previo = "", esperado = 1;
      for (var k = 0; k < filas.length; k++) {
        var f = filas[k];
        if (f.sec !== esperado) return { ok: false, razon: "hueco de secuencia", en: f.h.id, esperaba: esperado };
        if (f.h.hashPrevio !== previo) return { ok: false, razon: "enlace de hash roto", en: f.h.id };
        previo = f.h.hash; esperado++;
      }
    }
    var comprobacion = Promise.all(lista.map(function (h) {
      var base = JSON.stringify({ id: h.id, instanceId: h.instanceId, autor: h.autor,
        reloj: h.reloj, ts: h.ts, tipo: h.tipo, datos: h.datos, hashPrevio: h.hashPrevio });
      if (String(h.hash).slice(0, 2) !== "w:" && !(global.crypto && global.crypto.subtle)) return null;
      return String(h.hash).slice(0, 2) === "w:" ? hashDebil(base) : calcularHash(base);
    })).then(function (hashes) {
      for (var n = 0; n < hashes.length; n++) {
        if (hashes[n] === null) return { ok: false, razon: "hash no verificable en este navegador" };
        if (hashes[n] !== lista[n].hash) return { ok: false, razon: "hash alterado", en: lista[n].id };
      }
      return { ok: true, origenes: origenes.length, hechos: lista.length };
    });
    _cadenaVerificada = { firma: firma, resultado: comprobacion };
    return comprobacion;
  }

  // ---------------------------------------------------------------------------
  // Enganche pasivo al bus de eventos
  // ---------------------------------------------------------------------------
  // Se escucha el MISMO bus que audit-store.js, sin tocarlo. Solo interesan
  // los eventos que representan un cambio real del negocio ya consumado
  // (":completado"). Los ":error" no son hechos: describen algo que NO paso.
  var SUFIJOS = [":completado"];

  function esHecho(nombre) {
    if (!nombre) return false;
    for (var i = 0; i < SUFIJOS.length; i++) {
      if (String(nombre).slice(-SUFIJOS[i].length) === SUFIJOS[i]) return true;
    }
    return false;
  }

  // cartera.js y caja-chica.js ya llaman a Hechos.registrar() directo (para poder
  // esperar a que el hecho quede en disco) ademas de emitir el evento (para quien
  // escuche en vivo). Si este listener comodin tambien registrara esos eventos,
  // cada cargo/abono/ingreso/retiro quedaria duplicado. Se filtran aqui.
  var PREFIJOS_YA_REGISTRADOS_DIRECTO = ["cartera_", "caja_chica_"];

  function yaRegistradoDirecto(nombreSinSufijo) {
    for (var i = 0; i < PREFIJOS_YA_REGISTRADOS_DIRECTO.length; i++) {
      if (String(nombreSinSufijo).slice(0, PREFIJOS_YA_REGISTRADOS_DIRECTO[i].length) === PREFIJOS_YA_REGISTRADOS_DIRECTO[i]) return true;
    }
    return false;
  }

  function manejar(evt) {
    try {
      if (!evt) return;
      var nombre = evt.type || evt.nombre || evt.name;
      if (!esHecho(nombre)) return;
      var nombreLimpio = String(nombre).replace(/:completado$/, "");
      if (yaRegistradoDirecto(nombreLimpio)) return;
      registrar(nombreLimpio, evt.payload || evt.detail || {});
    } catch (_) {}
  }

  function arrancar() {
    try {
      if (global.AMG && global.AMG.EventBus && global.AMG.EventBus.on) {
        global.AMG.EventBus.on("*", manejar);
        return true;
      }
    } catch (_) {}
    return false;
  }

  global.AMG = global.AMG || {};
  global.AMG.Hechos = {
    VERSION: "1.0.0-faseA",
    registrar: registrar,
    importarRemoto: importarRemoto,
    todos: todos,
    contar: contar,
    verificarCadena: verificarCadena,
    verificarCadenas: verificarCadenas,
    instanceId: instanceId,
    meta: leerMeta,
    ultimoError: function () { return _ultimoError ? Object.assign({}, _ultimoError) : null; },
    _arrancar: arrancar
  };

  // Si el bus todavia no existe (orden de carga), se reintenta una vez cuando
  // el DOM este listo. No se insiste mas: Fase A no justifica un reintento
  // infinito, y si el bus nunca aparece la app funciona igual sin hechos.
  if (!arrancar()) {
    try {
      global.addEventListener("DOMContentLoaded", function () { arrancar(); }, { once: true });
    } catch (_) {}
  }
})(typeof window !== "undefined" ? window : this);
