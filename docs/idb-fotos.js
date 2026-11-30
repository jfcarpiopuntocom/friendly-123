// idb-fotos.js — fotos de percha en IndexedDB, no en localStorage (JFC 2026-07-18).
//
// POR QUÉ: localStorage tiene un techo practico de ~5-10MB por origen. Cada
// foto de percha (resize a 640px, JPEG 0.8) pesa 200-800KB en base64. Con
// 10-15 perchas con foto, localStorage ya revienta — bug real reportado esta
// sesion: "No se pudo guardar la foto (espacio lleno)". IndexedDB no tiene ese
// techo practico (tipicamente cientos de MB a varios GB) y es async nativo:
// no bloquea el hilo principal como localStorage.setItem() de un blob grande.
//
// COMPATIBILIDAD: IndexedDB es tecnologia baseline (soporte >96% global,
// Chrome 23+/Firefox 10+/Safari 10+ — MDN/caniuse, verificado 2026-07-18). Aun
// asi, TODA funcion de este archivo hace feature-detection y cae de vuelta a
// localStorage si "indexedDB" no existe en window — nunca asume soporte.
//
// CONTRATO: mismo shape de funciones que el getFoto()/FOTO_KEY() que
// reemplaza en vista-perchas.js, para que el swap sea interno — nadie mas
// necesita cambiar. Las lecturas siguen siendo SINCRONAS desde el punto de
// vista de quien llama gracias al cache en memoria de vista-perchas.js (ver
// precargarFotos() ahi); este archivo solo expone la capa de persistencia.
(function () {
  const DB_NAME = "f123_fotos";
  const STORE = "perchas";
  /* B1 (JFC 2026-09-10): almacen direccionado por CONTENIDO. La foto se guarda
     con clave = SHA-256 de sus bytes (hex). Asi la MISMA foto se guarda una sola
     vez (dedup) y el sync solo mueve el hash como puntero: los bytes viajan
     aparte (a la nube del dueno, B3). El store "perchas" (por id) se mantiene
     intacto para no romper la vista actual; los dos conviven. */
  const STORE_BLOBS = "blobs";
  const SOPORTADO = "indexedDB" in window;
  let dbPromise = null, dbActual = null;
  function invalidarSiConexionRota(db, err) {
    if (!db || dbActual !== db || !err ||
        (err.name !== "InvalidStateError" && err.name !== "UnknownError")) return;
    // A failed current write is NOT a photo ACK. Reopen on the next operation.
    dbPromise = null; dbActual = null; _fotoBytesIdbConfirmados.clear();
  }
  // In-memory proof only: exact bytes successfully written with IDB tx.oncomplete
  // or reread from the strict IDB blobs store. Never trust hash-only pointers,
  // legacy fallback reads, or records from another browser session.
  const _fotoBytesIdbConfirmados = new Map();
  // Bound extra retained UI dataURL references; no eviction of durable IDB data.
  // Cache misses keep inline bytes in the business journal (fail safe).
  function _recordarFotoIdbConfirmada(hash, dataUrl) {
    const key = String(hash);
    if (_fotoBytesIdbConfirmados.has(key)) _fotoBytesIdbConfirmados.delete(key);
    _fotoBytesIdbConfirmados.set(key, dataUrl);
    if (_fotoBytesIdbConfirmados.size > 64)
      _fotoBytesIdbConfirmados.delete(_fotoBytesIdbConfirmados.keys().next().value);
  }
  function tieneFotoHashConfirmadoEnIdb(hash, dataUrl) {
    return SOPORTADO && !!hash && typeof dataUrl === "string" &&
      _fotoBytesIdbConfirmados.get(String(hash)) === dataUrl;
  }
  let _ultimoRescate = {
    at: 0,
    dbPreAislamiento: { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 },
    rawLocalStorage: { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 }
  };

  function abrirDB() {
    if (dbPromise) return dbPromise;
    let req;
    try { req = indexedDB.open(DB_NAME, 2); } catch (err) { return Promise.reject(err); }
    let promise, settled = false, watchdog = null;
    promise = new Promise((resolve, reject) => {
      const fail = err => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        if (dbPromise === promise) dbPromise = null;
        _fotoBytesIdbConfirmados.clear();
        reject(err);
      };
      // Safari may never fire success/error/blocked. Reject and release the
      // cached promise; old evidence stays intact for a later retry.
      watchdog = setTimeout(() => fail(new Error("IndexedDB photo open timed out")), 8000);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) { db.close(); return; }
        settled = true;
        clearTimeout(watchdog);
        dbActual = db;
        // Only the live connection can invalidate current photo witnesses.
        // Late WebKit events on obsolete handles must not revoke newer writes.
        db.onclose = () => {
          if (dbActual !== db) return;
          dbActual = null; _fotoBytesIdbConfirmados.clear();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          if (dbActual !== db) return;
          dbActual = null; _fotoBytesIdbConfirmados.clear();
          if (dbPromise === promise) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error("IndexedDB bloqueado (otra pestaña con una version vieja abierta)"));
    });
    dbPromise = promise;
    return promise;
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pageshow", function (ev) {
      if (ev && ev.persisted) { dbPromise = null; dbActual = null; }
    });
  }

  /* JFC C159: half-weight NEW capture policy, quality-first and fail-open.
     Compare codecs on the SAME canvas pixels. WebP q>=0.84 may deliver
     <=50% JPEG bytes without downscaling or transcoding a previously saved
     image. If the browser does not encode WebP, retain the original JPEG.
     The content SHA is computed by callers AFTER this choice, so relay/IDB
     keep their existing byte-verified contracts. Never rewrite old photos. */
  function optimizarCapturaFoto(canvas, jpegDataUrl, maxDataUrlChars = 180000, options = {}) {
    if (!canvas || typeof canvas.toDataURL !== "function" ||
        typeof jpegDataUrl !== "string" ||
        !/^data:image\/jpeg;base64,/.test(jpegDataUrl)) return jpegDataUrl;
    const cap = Number.isFinite(maxDataUrlChars) && maxDataUrlChars > 0
      ? Math.floor(maxDataUrlChars) : 180000;
    const target = Math.floor(jpegDataUrl.length * 0.50);
    let best = jpegDataUrl;
    // Stop at the HIGHEST encoding quality reaching 50%; never exceed relay
    // frame margin or fall below WebP quality 0.84 to chase a byte target.
    for (const q of [0.92, 0.88, 0.84]) {
      let candidate;
      try { candidate = canvas.toDataURL("image/webp", q); }
      catch (_) { break; }
      // Safari or older engines may return PNG if WebP ENCODING is unsupported.
      if (typeof candidate !== "string" ||
          !/^data:image\/webp;base64,/.test(candidate)) break;
      if (candidate.length > cap) continue;
      if (candidate.length <= target) return candidate;
      // If half is not reachable at safe fidelity, preserve the first
      // high-quality saving unless a lower tier saves at least 20% more.
      if (candidate.length < best.length &&
          (best === jpegDataUrl || candidate.length <= best.length * 0.80))
        best = candidate;
    }
    // Safari on iPhone currently does not reliably ENCODE WebP from canvas:
    // it can silently return PNG. A small same-pixel JPEG improvement is still
    // possible, but never chase 50% by ruining a legible receipt or photo.
    const sourceQuality = Number(options.jpegQuality);
    const minQuality = Number(options.jpegFloor);
    if (best === jpegDataUrl && Number.isFinite(sourceQuality) &&
        Number.isFinite(minQuality) && sourceQuality > minQuality && minQuality >= 0.72) {
      const nextQuality = Math.max(minQuality, sourceQuality - 0.08);
      try {
        const candidate = canvas.toDataURL("image/jpeg", nextQuality);
        if (typeof candidate === "string" &&
            /^data:image\/jpeg;base64,/.test(candidate) &&
            candidate.length <= cap && candidate.length <= best.length * 0.90)
          best = candidate;
      } catch (_) { /* Keep the proven JPEG / WebP fallback. */ }
    }
    return best;
  }

  // --- Direccionamiento por contenido (SHA-256) ---
  function _dataUrlABytes(dataUrl) {
    const i = String(dataUrl).indexOf(",");
    const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j);
    return u;
  }
  async function hashDeDataUrl(dataUrl) {
    // crypto.subtle exige contexto seguro (https o localhost); Pages es https.
    const h = await crypto.subtle.digest("SHA-256", _dataUrlABytes(dataUrl));
    return [].slice.call(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const claveBlob = (hash) => "f123_fotoblob_" + hash;

  async function guardarPorHash(hash, dataUrl) {
    if (!hash) return false;
    if (!SOPORTADO) { try { localStorage.setItem(claveBlob(hash), dataUrl); return true; } catch (_) { return false; } }
    let db = null;
    try {
      db = await abrirDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readwrite");
        tx.objectStore(STORE_BLOBS).put(dataUrl, hash); // put idempotente = dedup
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error("abortada"));
      });
      _recordarFotoIdbConfirmada(hash, dataUrl); // tx.oncomplete ACK
      return true;
    } catch (err) {
      invalidarSiConexionRota(db, err);
      _fotoBytesIdbConfirmados.delete(String(hash)); // a failed photo write cannot remain durable proof
      console.error("[idb-fotos] guardarPorHash:", err); return false;
    }
  }
  // Legacy hashed bytes may still live only in localStorage even while IDB
  // opens normally (pre-isolation / older PWA recovery). Read-only fallback.
  function leerHashLegado(hash) {
    try { return localStorage.getItem(claveBlob(hash)) || null; } catch (_) { return null; }
  }
  function hashesLegado() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("f123_fotoblob_") === 0) out.push(k.slice("f123_fotoblob_".length));
      }
    } catch (_) {}
    return out;
  }
  // Strict IDB-only read for copy-only rescue: unlike the public reader it
  // never treats a legacy localStorage fallback as a committed IDB copy.
  // Rejections are intentional: a failed read must NOT authorize overwriting
  // potentially newer IDB data; the recovery loop will count it as pending.
  async function leerHashSoloIdb(hash) {
    if (!hash) return null;
    if (!SOPORTADO) return leerHashLegado(hash);
    const db = await abrirDB();
    const dataUrl = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, "readonly");
      const req = tx.objectStore(STORE_BLOBS).get(hash);
      let result = null;
      req.onsuccess = () => { result = req.result || null; };
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error || new Error("lectura IDB fallida"));
      tx.onabort = () => reject(tx.error || new Error("lectura IDB abortada"));
      tx.oncomplete = () => resolve(result);
    });
    if (dataUrl) _recordarFotoIdbConfirmada(hash, dataUrl);
    else _fotoBytesIdbConfirmados.delete(String(hash));
    return dataUrl;
  }
  // App reads retain historical fallback; only rescue checks require strict IDB.
  async function leerPorHash(hash) {
    if (!hash) return null;
    if (!SOPORTADO) return leerHashLegado(hash);
    try {
      return (await leerHashSoloIdb(hash)) || leerHashLegado(hash);
    } catch (err) {
      _fotoBytesIdbConfirmados.delete(String(hash)); // stale cached proof MUST NOT survive IDB read error
      console.error("[idb-fotos] leerPorHash:", err);
      return leerHashLegado(hash);
    }
  }
  async function tieneHash(hash) { return !!(await leerPorHash(hash)); }
  // Never mistake a readable legacy fallback for a committed IndexedDB blob.
  // On unsupported browsers, the caller will attempt the local fallback write.
  async function tieneHashSoloIdb(hash) {
    if (!SOPORTADO) return false;
    return !!(await leerHashSoloIdb(hash));
  }
  // Full hash inventory, not blob bytes. Include orphaned legacy evidence so
  // memory-bounded replication never drops historic photos without pointers.
  async function hashesGuardados() {
    if (!SOPORTADO) return hashesLegado().filter((k) => !String(k).endsWith(".full")); // C204: tampoco sin IndexedDB se siembra la foto completa local
    try {
      const db = await abrirDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readonly");
        const req = tx.objectStore(STORE_BLOBS).getAllKeys();
        req.onsuccess = () => resolve([...new Set((req.result || []).map(String).concat(hashesLegado()))].filter((k) => !k.endsWith(".full"))); // C204: la foto completa local no se siembra (".full" = SUFIJO_COMPLETA)
        req.onerror = () => reject(req.error || new Error("inventario IDB: solicitud fallida"));
        tx.onerror = () => reject(tx.error || new Error("inventario IDB: transaccion fallida"));
        tx.onabort = () => reject(tx.error || new Error("inventario IDB: transaccion abortada"));
      });
    } catch (err) { console.error("[idb-fotos] hashesGuardados:", err); return hashesLegado(); }
  }

  // v449: export forense read-only del almacen content-addressed completo.
  // Conserva hash -> bytes aunque el puntero de una percha ya se haya perdido.
  // NO intenta asociar hashes huerfanos a ninguna percha.
  async function leerTodosPorHash() {
    if (!SOPORTADO) {
      const out = {};
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf("f123_fotoblob_") === 0) {
            const hash = k.slice("f123_fotoblob_".length);
            const dataUrl = localStorage.getItem(k);
            if (dataUrl) out[hash] = dataUrl;
          }
        }
      } catch (_) {}
      return out;
    }
    try {
      const db = await abrirDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readonly");
        const store = tx.objectStore(STORE_BLOBS);
        const out = {};
        const req = store.openCursor();
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) { out[String(cursor.key)] = cursor.value; cursor.continue(); }
          else {
            /* Port adapter, fail-safe: IndexedDB disponible NO implica que sea
               el unico lugar donde haya evidencia. Una sesion antigua pudo dejar
               blobs content-addressed en localStorage; se fusionan sin borrar ni
               pisar lo que IDB ya conoce. */
            try {
              for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k || k.indexOf("f123_fotoblob_") !== 0) continue;
                const hash = k.slice("f123_fotoblob_".length);
                const dataUrl = localStorage.getItem(k);
                if (dataUrl && !out[hash]) out[hash] = dataUrl;
              }
            } catch (_) {}
            resolve(out);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.error("[idb-fotos] leerTodosPorHash:", err);
      const out = {};
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf("f123_fotoblob_") === 0) {
            const hash = k.slice("f123_fotoblob_".length);
            const dataUrl = localStorage.getItem(k);
            if (dataUrl) out[hash] = dataUrl;
          }
        }
      } catch (_) {}
      return out;
    }
  }
  // Guarda una foto por su hash y DEVUELVE el hash — atajo para quien captura.
  async function guardarFotoContenido(dataUrl) {
    const hash = await hashDeDataUrl(dataUrl);
    if (!await guardarPorHash(hash, dataUrl)) throw new Error('Photo blob was not saved');
    return hash;
  }

  /* C204 (JFC): la foto completa vive SOLO en el aparato que la toma; al sync viaja una miniatura.
     - La miniatura es una foto normal con su propio SHA (el puntero fotoHash apunta a ella), asi el canal de fotos,
       la verificacion SHA y los aparatos viejos funcionan sin cambios.
     - La foto completa se guarda local bajo la clave "<hashMiniatura>.full": NO es un SHA, por eso
       hashesGuardados() la excluye del inventario que siembra el relay; leerTodosPorHash() SI la incluye
       (el respaldo manual conserva la foto completa). Nada existente se reescribe ni se borra.
     - Fail-open: si no se puede crear una miniatura claramente mas chica, se guarda la foto completa como siempre. */
  const MINIATURA_LADO = 400, MINIATURA_CALIDAD = 0.72, SUFIJO_COMPLETA = ".full";
  function crearMiniatura(dataUrl) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            if (!img.width || !img.height) return resolve(null);
            const esc = Math.min(1, MINIATURA_LADO / Math.max(img.width, img.height));
            const cv = document.createElement("canvas");
            try {
              cv.width = Math.max(1, Math.round(img.width * esc)); cv.height = Math.max(1, Math.round(img.height * esc));
              cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
              let out = cv.toDataURL("image/webp", MINIATURA_CALIDAD);
              if (!/^data:image\/webp;base64,/.test(out)) out = cv.toDataURL("image/jpeg", MINIATURA_CALIDAD);
              resolve(/^data:image\/(webp|jpeg);base64,/.test(out) ? out : null);
            } finally {
              cv.width = 0; cv.height = 0;
              img.onload = img.onerror = null; img.src = "";
            }
          } catch (_) { resolve(null); }
        };
        img.onerror = () => resolve(null);
        img.src = dataUrl;
      } catch (_) { resolve(null); }
    });
  }
  // Devuelve el hash que debe ir de puntero (miniatura, o la foto completa si no hay miniatura util).
  async function guardarFotoConMiniatura(dataUrl) {
    const mini = await crearMiniatura(dataUrl);
    if (!mini || mini.length * 1.5 > dataUrl.length) return guardarFotoContenido(dataUrl);
    const hash = await hashDeDataUrl(mini);
    // Primero la completa local: si falla, no se publica un puntero a una miniatura sin respaldo.
    if (!await guardarPorHash(hash + SUFIJO_COMPLETA, dataUrl)) throw new Error('Photo blob was not saved');
    if (!await guardarPorHash(hash, mini)) throw new Error('Photo blob was not saved');
    return hash;
  }
  const leerFotoCompletaPorHash = (hash) => hash ? leerPorHash(hash + SUFIJO_COMPLETA) : Promise.resolve(null);

  // Clave localStorage que usaba el formato viejo (antes de esta migracion).
  const claveVieja = (id) => "f123_foto_percha_" + id;
  function leerLegacyFoto(id) {
    try { return localStorage.getItem(claveVieja(id)); } catch (_) { return null; }
  }
  function leerLegacyTodas() {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("f123_foto_percha_") === 0) {
          const dataUrl = localStorage.getItem(k);
          if (dataUrl) out[k.slice("f123_foto_percha_".length)] = dataUrl;
        }
      }
    } catch (_) {}
    return out;
  }

  async function guardarFoto(id, dataUrl) {
    if (!SOPORTADO) {
      try { localStorage.setItem(claveVieja(id), dataUrl); return true; }
      catch (_) { return false; }
    }
    let db = null;
    try {
      db = await abrirDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(dataUrl, id);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("abortada"));
      });
      return true;
    } catch (err) {
      invalidarSiConexionRota(db, err);
      console.error("[idb-fotos] guardarFoto:", err);
      return false;
    }
  }

  async function leerFotoSoloIdb(id) {
    if (!SOPORTADO) return null;
    try {
      const db = await abrirDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) { return null; }
  }

  async function leerFoto(id) {
    if (!SOPORTADO) return leerLegacyFoto(id);
    try {
      const db = await abrirDB();
      const desdeIdb = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      return desdeIdb || leerLegacyFoto(id);
    } catch (err) {
      console.error("[idb-fotos] leerFoto:", err);
      return leerLegacyFoto(id);
    }
  }

  // Pointer publication needs a CERTAIN current photo, unlike the UI reader.
  // Successful IDB miss may use legacy bytes; IDB errors MUST reject instead.
  async function leerFotoConfirmada(id) {
    if (!SOPORTADO) return leerLegacyFoto(id);
    const db = await abrirDB();
    const current = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      let bytes = null;
      req.onsuccess = () => { bytes = req.result || null; };
      req.onerror = () => reject(req.error || new Error("Foto IDB: lectura fallida"));
      tx.onerror = () => reject(tx.error || new Error("Foto IDB: transaccion fallida"));
      tx.onabort = () => reject(tx.error || new Error("Foto IDB: transaccion abortada"));
      tx.oncomplete = () => resolve(bytes);
    });
    return current || leerLegacyFoto(id);
  }

  // Lee TODAS las fotos guardadas de una vez — usado por vista-perchas.js para
  // precargar el cache en memoria antes de pintar el grid (evita N lecturas
  // async individuales, una por tarjeta).
  async function leerTodas() {
    if (!SOPORTADO) {
      return leerLegacyTodas();
    }
    try {
      const db = await abrirDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const store = tx.objectStore(STORE);
        const out = {};
        const req = store.openCursor();
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) { out[cursor.key] = cursor.value; cursor.continue(); }
          else {
            const legacy = leerLegacyTodas();
            Object.keys(legacy).forEach((id) => { if (!out[id]) out[id] = legacy[id]; });
            resolve(out);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.error("[idb-fotos] leerTodas:", err);
      return leerLegacyTodas();
    }
  }

  /* PRIME DIRECTIVE 1AAA (JFC 2026-10-04): esta capa NO destruye fotos.
     Históricamente borrarFoto() eliminaba la copia por-id y la migración quitaba
     el original de localStorage. Un hotfix/render/sync no puede decidir que bytes
     del cliente "sobran". Se conserva el nombre borrarFoto por compatibilidad,
     pero ahora significa "dejar de usar en UI" y NO toca persistencia. Los bytes
     quedan como evidencia recuperable en el dispositivo. */
  async function borrarFoto(id) {
    try { console.warn("[idb-fotos] Prime Directive: foto preservada, no se elimina", String(id || "")); } catch (_) {}
    return true;
  }

  /* Copia cada foto por-id al store content-addressed y devuelve la relacion
     exacta id -> hash. Es idempotente: nunca borra ni renombra nada. Esto blinda
     evidencia vieja ANTES de cualquier self-heal, sync o render. */
  async function blindarEvidencia(snapshot) {
    const porId = snapshot === undefined ? await leerTodas() : snapshot;
    const legacy = leerLegacyTodas();
    const mapaIdHash = {};
    const hashes = new Map();
    async function blindar(dataUrl) {
      if (hashes.has(dataUrl)) return hashes.get(dataUrl);
      const hash = await guardarFotoContenido(dataUrl);
      if (hash) hashes.set(dataUrl, hash);
      return hash;
    }
    for (const id of Object.keys(porId || {})) {
      const dataUrl = porId[id];
      if (!dataUrl) continue;
      try {
        const hash = await blindar(dataUrl);
        if (hash) mapaIdHash[id] = hash;
      } catch (_) {}
    }
    /* Si el mismo shelf id conserva una foto legacy distinta de la copia IDB,
       ambas son evidencia. La legacy se blinda por hash para que el Recovery
       Vault pueda mostrarla; nunca reemplaza automaticamente la copia vigente. */
    for (const id of Object.keys(legacy || {})) {
      const dataUrl = legacy[id];
      if (!dataUrl) continue;
      try { await blindar(dataUrl); } catch (_) {}
    }
    return mapaIdHash;
  }

  async function inventariarEvidencia() {
    const porId = await leerTodas();
    const porHash = await leerTodosPorHash();
    const mapaIdHash = {};
    for (const id of Object.keys(porId || {})) {
      try {
        const dataUrl = porId[id];
        if (dataUrl) mapaIdHash[id] = await hashDeDataUrl(dataUrl);
      } catch (_) {}
    }
    return { porId: porId || {}, porHash: porHash || {}, mapaIdHash };
  }

  /* G10: rescate copy-only de la DB fisica pre-aislamiento.
     aislamiento.js conserva la unica capacidad autorizada para leer esa DB
     antigua y devuelve solo {perchas, blobs}. Esta capa copia evidencia a la
     DB namespaced actual sin borrar la fuente ni pisar una foto actual. */
  async function rescatarDbPreAislamiento() {
    try {
      const a = window.AMG && window.AMG.Aislamiento;
      if (!a || typeof a.leerFotosDbPreAislamiento !== "function") return { encontrada:false, perchas:0, blobs:0 };
      const vieja = await a.leerFotosDbPreAislamiento();
      if (!vieja) return { encontrada:false, perchas:0, blobs:0 };
      let perchas = 0, blobs = 0, blobsPendientes = 0;
      const porId = vieja.perchas || {};
      const porHash = vieja.blobs || {};
      const encontradasPerchas = Object.keys(porId).length;
      const encontradosBlobs = Object.keys(porHash).length;

      for (const id of Object.keys(porId)) {
        const bytes = porId[id];
        if (!bytes) continue;
        try {
          // Toda foto vieja se preserva por hash, incluso si el mismo id ya tiene
          // una foto mas nueva en la DB actual.
          try { await guardarFotoContenido(bytes); } catch (_) { blobsPendientes++; }
          const actual = await leerFotoSoloIdb(id);
          if (!actual && await guardarFoto(id, bytes)) perchas++;
        } catch (_) {}
      }

      for (const hash of Object.keys(porHash)) {
        const bytes = porHash[hash];
        if (!hash || !bytes) continue;
        try {
          const actual = await leerHashSoloIdb(hash);
          if (!actual && !await guardarPorHash(hash, bytes)) blobsPendientes++;
          else if (!actual) blobs++;
        } catch (_) { blobsPendientes++; }
      }

      try {
        localStorage.setItem("f123_fotos_db_preaislamiento_v1", JSON.stringify({
          copiadaEn: Date.now(), perchas: perchas, blobs: blobs, blobsPendientes: blobsPendientes
        }));
      } catch (_) {}
      return {
        encontrada:true,
        encontradasPerchas:encontradasPerchas,
        encontradosBlobs:encontradosBlobs,
        perchas:perchas,
        blobs:blobs,
        blobsPendientes:blobsPendientes
      };
    } catch (err) {
      try { console.warn("[idb-fotos] G10 rescate pre-aislamiento pendiente:", err && err.message ? err.message : err); } catch (_) {}
      return { encontrada:false, perchas:0, blobs:0 };
    }
  }

  /* G10b: rescate copy-only de fotos raw en localStorage fisico que pudieron
     aparecer DESPUES del marcador one-shot del aislamiento. La lectura raw la
     hace aislamiento.js mediante una capability allowlisted; esta capa valida de
     nuevo, blinda por hash y llena el slot por-id solo si sigue vacio. */
  async function rescatarLocalStoragePreAislamiento() {
    try {
      const a = window.AMG && window.AMG.Aislamiento;
      if (!a || typeof a.leerFotosLocalStoragePreAislamiento !== "function") {
        return { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 };
      }
      const vieja = a.leerFotosLocalStoragePreAislamiento() || { perchas:{}, blobs:{} };
      const porId = vieja.perchas || {}, porHash = vieja.blobs || {};
      const encontradasPerchas = Object.keys(porId).length;
      const encontradosBlobs = Object.keys(porHash).length;
      let perchas = 0, blobs = 0, blobsPendientes = 0;

      for (const id of Object.keys(porId)) {
        const bytes = porId[id];
        if (!id || typeof bytes !== "string" || !bytes.startsWith("data:image/")) continue;
        try {
          // Conserva SIEMPRE la evidencia por su hash real; nunca confia en un
          // nombre de clave para decidir el contenido.
          try { await guardarFotoContenido(bytes); } catch (_) { blobsPendientes++; }
          const actual = await leerFotoSoloIdb(id);
          if (!actual && await guardarFoto(id, bytes)) perchas++;
        } catch (_) {}
      }

      for (const hash of Object.keys(porHash)) {
        const bytes = porHash[hash];
        if (!/^[a-f0-9]{64}$/i.test(hash) || typeof bytes !== "string" || !bytes.startsWith("data:image/")) continue;
        try {
          const real = await hashDeDataUrl(bytes);
          // Si la clave legacy estaba corrupta/mal rotulada, preserva bajo el
          // hash REAL y no perpetua una asociacion falsa.
          const objetivo = real || hash;
          const actual = await leerHashSoloIdb(objetivo);
          if (!actual && !await guardarPorHash(objetivo, bytes)) blobsPendientes++;
          else if (!actual) blobs++;
        } catch (_) { blobsPendientes++; }
      }

      return {
        encontrada: encontradasPerchas > 0 || encontradosBlobs > 0,
        encontradasPerchas,
        encontradosBlobs,
        perchas,
        blobs,
        blobsPendientes
      };
    } catch (err) {
      try { console.warn("[idb-fotos] G10b rescate raw localStorage pendiente:", err && err.message ? err.message : err); } catch (_) {}
      return { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 };
    }
  }

  async function diagnosticoRecuperacion() {
    const porId = await leerTodas();
    const porHash = await leerTodosPorHash();
    return {
      at: _ultimoRescate.at || 0,
      current: {
        perchas: Object.keys(porId || {}).length,
        blobs: Object.keys(porHash || {}).length
      },
      dbPreAislamiento: Object.assign({}, _ultimoRescate.dbPreAislamiento),
      rawLocalStorage: Object.assign({}, _ultimoRescate.rawLocalStorage)
    };
  }

  // PRIME DIRECTIVE 1AAA: migración COPY-ONLY. Se copia el formato legacy a
  // IndexedDB, pero el original f123_foto_percha_* se conserva como segunda
  // evidencia. El escaneo se repite de forma idempotente por si aparece una
  // copia legacy después de una restauración/importación.
  // H19: share only work in the same wave, never cache a completed rescue.
  // Calls arriving after a scan begins request a trailing pass: an import can
  // introduce new legacy bytes during any await. No evidence is skipped.
  let rescateActual = null, rescateSiguiente = null;
  function migrarSiHaceFalta() {
    if (!SOPORTADO) return Promise.resolve();
    if (!rescateActual) {
      const ciclo = { iniciado: false, promesa: null };
      rescateActual = ciclo;
      ciclo.promesa = Promise.resolve().then(() => {
        ciclo.iniciado = true;
        return migrarFotosLegacy();
      }).finally(() => {
        if (rescateActual === ciclo) rescateActual = null;
      });
      return ciclo.promesa;
    }
    if (!rescateActual.iniciado) return rescateActual.promesa;
    if (!rescateSiguiente) {
      rescateSiguiente = rescateActual.promesa.catch(() => {}).then(() => {
        rescateSiguiente = null;
        return migrarSiHaceFalta();
      });
    }
    return rescateSiguiente;
  }
  async function migrarFotosLegacy() {
    // G10/G10b primero: rescatar ambas ventanas historicas en cada arranque.
    // Ambas son idempotentes y copy-only: no borran ni pisan una foto actual.
    const dbPre = await rescatarDbPreAislamiento();
    const rawLs = await rescatarLocalStoragePreAislamiento();
    _ultimoRescate = {
      at: Date.now(),
      dbPreAislamiento: dbPre || { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 },
      rawLocalStorage: rawLs || { encontrada:false, encontradasPerchas:0, encontradosBlobs:0, perchas:0, blobs:0 }
    };
    try { localStorage.setItem("f123_fotos_recovery_diag_v1", JSON.stringify(_ultimoRescate)); } catch (_) {}
    const FLAG = "f123_fotos_migradas_idb_v1";
    try {
      const claves = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("f123_foto_percha_") === 0) claves.push(k);
      }
      let todoOk = true;
      for (const k of claves) {
        const id = k.slice("f123_foto_percha_".length);
        const dataUrl = localStorage.getItem(k);
        if (dataUrl) {
          /* COPY-ONLY de verdad: no pisar una foto IDB mas nueva con la sombra
             legacy que conservamos por seguridad. Primero blindamos esos bytes
             por hash; despues llenamos el slot por-id solo si esta vacio. */
          try { await guardarFotoContenido(dataUrl); } catch (_) { todoOk = false; }
          const yaIdb = await leerFotoSoloIdb(id);
          if (!yaIdb) {
            const ok = await guardarFoto(id, dataUrl);
            if (!ok) todoOk = false;
          }
        }
      }
      if (todoOk) localStorage.setItem(FLAG, "copy-only");
    } catch (err) {
      console.error("[idb-fotos] migracion copy-only (se reintentara):", err);
    }
  }

  window.OCFotos = {
    guardarFoto, leerFoto, leerFotoConfirmada, leerTodas, borrarFoto, migrarSiHaceFalta,
    rescatarDbPreAislamiento, rescatarLocalStoragePreAislamiento,
    blindarEvidencia, inventariarEvidencia, diagnosticoRecuperacion,
    soportado: () => SOPORTADO,
    // B1 (content-addressed): guardar/leer por hash + protocolo tengo/quiero.
    hashDeDataUrl, guardarPorHash, leerPorHash, tieneHash, tieneHashSoloIdb, hashesGuardados, leerTodosPorHash, guardarFotoContenido,
    tieneFotoHashConfirmadoEnIdb, optimizarCapturaFoto, guardarFotoConMiniatura, leerFotoCompletaPorHash
  };
})();
