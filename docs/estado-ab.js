// Durable A/B preimages: a rejected candidate is never a recovery snapshot.
(function () {
  "use strict";
  const colas = new Map();
  function crear(opciones) {
    const storage = opciones.storage || window.localStorage;
    const base = opciones.claveBase;
    const claveJournal = base + "_journal";
    const leerClave = opciones.leer || function (clave) {
      const aislamiento = window.AMG && window.AMG.Aislamiento;
      return aislamiento && aislamiento.leerEstadoEstricto
        ? aislamiento.leerEstadoEstricto(clave) : storage.getItem(clave);
    };
    const clave = (letra) => base + "_" + letra;
    function cuerpo(raw) { try { return JSON.parse(raw); } catch (_) { return null; } }
    // #20 Atomic A/B Snapshot Checksum (Ola H): deterministic synchronous 64-bit
    // dual-FNV-1a digest over candidateRaw to detect truncated/corrupted bytes.
    function checksumAb(str) {
      var s = String(str || "");
      var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        h1 ^= c; h1 = Math.imul(h1, 0x01000193);
        h2 ^= (c + i) & 0xffff; h2 = Math.imul(h2, 0x85ebca6b);
      }
      return "fnv64-" + (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
    }
    /* v637 perf: cache de lectura por texto EXACTO, conservado entre llamadas.
       No afecta a la autoridad A/B: cada leer() vuelve a consultar journal,
       puntero y buffers físicos; solo evita repetir JSON.parse de bytes idénticos.
       Los cuerpos de lectura se congelan para no mutar el valor cacheado.
       guardarAhora usa cuerpo() NUEVO y mutable para asignar _abCommit. */
    const lecturas = new Map(), MAX_LECTURAS = 4;
    let memo = null;
    function cuerpoL(raw) {
      if (typeof raw !== "string") return cuerpo(raw);
      if (memo && memo.has(raw)) return memo.get(raw);
      let v;
      if (lecturas.has(raw)) {
        v = lecturas.get(raw);
        lecturas.delete(raw); // LRU, sin reparsear
      } else {
        v = cuerpo(raw);
        if (v && typeof v === "object") Object.freeze(v);
      }
      lecturas.set(raw, v);
      if (lecturas.size > MAX_LECTURAS) lecturas.delete(lecturas.keys().next().value);
      if (memo) memo.set(raw, v);
      return v;
    }
    function conMemo(fn) {
      const propio = !memo;
      if (propio) memo = new Map();
      try { return fn(); } finally { if (propio) memo = null; }
    }
    function nuevoToken() {
      const cripto = window.crypto;
      if (cripto && cripto.randomUUID) return cripto.randomUUID();
      if (!cripto || !cripto.getRandomValues) throw new Error("Secure storage transaction IDs unavailable");
      return Array.from(cripto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
    }
    function leer() { return conMemo(leerInterno); }
    function leerInterno() {
      for (let intento = 0; intento < 3; intento++) {
        const rawJournal = leerClave(claveJournal);
        const puntero = leerClave(base + "_ptr");
        const fisicos = { A: leerClave(clave("A")), B: leerClave(clave("B")) };
        if (rawJournal !== leerClave(claveJournal)) continue;
        if (rawJournal === null && puntero !== null && puntero !== "A" && puntero !== "B") throw new Error("Invalid A/B pointer");
        let registro = null, activo = puntero;
        const buffers = { ...fisicos };
        if (rawJournal !== null) {
          registro = cuerpoL(rawJournal);
          if (!registro || registro.v !== 1 || !["PREPARED", "COMMITTED"].includes(registro.phase) ||
              !["A", "B"].includes(registro.destino) || ![null, "A", "B"].includes(registro.activo) ||
              registro.activo === registro.destino ||
              !(registro.anterior === null || typeof registro.anterior === "string") ||
              typeof registro.token !== "string" || !registro.token ||
              typeof registro.candidateRaw !== "string" ||
              !cuerpoL(registro.candidateRaw) || cuerpoL(registro.candidateRaw)._abCommit !== registro.token ||
              cuerpoL(registro.candidateRaw)._rev !== registro.revision ||
              !Number.isSafeInteger(registro.revision) || registro.revision < 1 ||
              ![null, "A", "B"].includes(registro.punteroAnterior)) throw new Error("Invalid A/B recovery journal");
          if (registro.checksum !== undefined && registro.checksum !== checksumAb(registro.candidateRaw)) {
            throw new Error("Corrupt A/B recovery journal checksum");
          }
          if (registro.phase === "PREPARED") {
            buffers[registro.destino] = registro.anterior;
            activo = registro.activo;
          } else {
            activo = registro.destino;
            buffers[activo] = registro.candidateRaw;
          }
        }
        const conflictos = [], danados = [];
        if (registro) for (const letra of ["A", "B"]) {
          const raw = fisicos[letra], body = cuerpoL(raw);
          if (!body || typeof body !== "object") { if (raw !== null) danados.push(letra); continue; }
          const ajeno = letra === registro.destino && raw !== registro.candidateRaw &&
            (registro.phase !== "PREPARED" || raw !== registro.anterior);
          if (ajeno || Number(body._rev) > registro.revision) conflictos.push(letra);
        }
        const revisiones = Object.values(buffers).map(raw => Number((cuerpoL(raw) || {})._rev) || 0);
        return { activo, buffers, revMax: Math.max(0, ...revisiones, registro ? registro.revision : 0), registro, fisicos, puntero, rawJournal, conflictos, danados };
      }
      throw new Error("A/B state changed during recovery read");
    }
    let espejoPermitido = false;
    // (JFC 2026-10-28) causa real del ultimo fallo de guardarAhora (null = no hubo excepcion); la lee el clasificador de mock-backend.
    let ultimoError = null;
    function guardarAhora(raw) { return conMemo(() => guardarAhoraInterno(raw)); }
    // v761: the caller already kept every other copy as evidence; write the chosen copy over the conflict.
    function adoptar(raw) { return conMemo(() => guardarAhoraInterno(raw, true)); }
    function guardarAhoraInterno(raw, forzar) {
      espejoPermitido = false;
      ultimoError = null;
      try {
        const body = cuerpo(raw);
        if (!body || !Number.isSafeInteger(body._rev) || body._rev < 1) return false;
        if (!body._abCommit) { body._abCommit = nuevoToken(); raw = JSON.stringify(body); }
        let vista = leer();
        if (body._rev <= vista.revMax) return false;
        const anterior = vista.registro;
        if (vista.conflictos.length && !forzar) return false;
        if (!forzar && anterior && anterior.phase === "COMMITTED" && vista.fisicos[anterior.destino] !== anterior.candidateRaw) {
          espejoPermitido = true; // Corrupt physical bytes stay untouched; healthy IDB may still commit.
          return false;
        }
        if (!forzar && anterior && anterior.phase === "PREPARED") {
          const pendiente = vista.fisicos[anterior.destino];
          if (vista.puntero !== anterior.punteroAnterior ||
              (pendiente !== anterior.anterior && pendiente !== anterior.candidateRaw)) return false;
          espejoPermitido = true; // The pending bytes and preimage are known; IDB may still commit.
          if (pendiente !== anterior.anterior) {
            if (anterior.anterior === null) storage.removeItem(clave(anterior.destino));
            else storage.setItem(clave(anterior.destino), anterior.anterior);
            const observado = leerClave(clave(anterior.destino));
            if (observado !== anterior.anterior) {
              espejoPermitido = observado === anterior.candidateRaw &&
                leerClave(base + "_ptr") === vista.puntero && leerClave(claveJournal) === vista.rawJournal;
              return false;
            }
          }
          vista = leer();
        }
        if (body._rev <= vista.revMax) return false;
        const activo = vista.activo || "B", destino = activo === "A" ? "B" : "A";
        const registro = { v: 1, phase: "PREPARED", activo: vista.activo, destino,
          anterior: vista.buffers[destino], candidateRaw: raw, token: body._abCommit,
          revision: body._rev, punteroAnterior: vista.puntero, checksum: checksumAb(raw) };
        // v755: escape the full candidate text once and reuse it in both journal phases.
        const crudoJSON = JSON.stringify(raw);
        const diario = r => JSON.stringify(Object.assign({}, r, { candidateRaw: 0 }))
          .replace('"candidateRaw":0', () => '"candidateRaw":' + crudoJSON);
        const preparado = diario(registro);
        espejoPermitido = true;
        storage.setItem(claveJournal, preparado);
        if (leerClave(claveJournal) !== preparado) { espejoPermitido = false; return false; }
        storage.setItem(clave(destino), raw);
        if (leerClave(clave(destino)) !== raw || leerClave(base + "_ptr") !== vista.puntero ||
            leerClave(claveJournal) !== preparado) { espejoPermitido = false; return false; }
        registro.phase = "COMMITTED";
        // La preimagen solo se necesita en PREPARED; v636 acepta anterior:null en COMMITTED.
        registro.anterior = null;
        const confirmado = diario(registro);
        storage.setItem(claveJournal, confirmado);
        // v755: the next leer() finds this exact committed text already parsed (no full re-parse per sale).
        lecturas.delete(raw); lecturas.set(raw, Object.freeze(body));
        if (lecturas.size > MAX_LECTURAS) lecturas.delete(lecturas.keys().next().value);
        // A successful native atomic set is durable even if a later read fails.
        // The pointer is a legacy hint; the confirmed journal is the commit boundary.
        try { storage.setItem(base + "_ptr", destino); } catch (_) {}
        return true;
      } catch (e) { ultimoError = e || null; return false; }
    }
    function conCandado(ejecutar) {
      // P0: no Web Locks or 10-second wait. Synchronous A/B writes are
      // serialized within this tab; the strict durable sale path is fenced
      // separately by an atomic IndexedDB revision transaction.
      const previo = colas.get(base);
      const resultado = previo ? previo.then(ejecutar) : ejecutar();
      if (resultado && typeof resultado.then === "function") {
        const pendiente = Promise.resolve(resultado).then(() => {}, () => {});
        colas.set(base, pendiente);
        pendiente.then(() => { if (colas.get(base) === pendiente) colas.delete(base); });
      }
      return resultado;
    }
    return { leer, guardarAhora, adoptar, conCandado, nuevoToken, permiteEspejo: () => espejoPermitido, ultimoError: () => ultimoError,
      guardar: raw => conCandado(() => guardarAhora(raw)), claveJournal };
  }
  /* v767 (revision 13 nov 2026): el conflicto A/B ya NO pinta la franja roja fija.
     Lo que sigue funcionando igual: mock-backend bloquea los guardados nuevos (507),
     conserva TODAS las copias y el respaldo las incluye; nada de eso depende de la franja.
     El estado se registra en el canal de salud que ya existe (OCSalud.fallo, el mismo que
     usa mock-backend con "guardado-fallido": pinta la seccion en rojo en el Sonar de
     Avanzado y llega a los canarios), una vez por pagina, mas un log interno. Cero texto
     nuevo visible. Si OCSalud aun no cargo, va a window.__ocFallos (salud-app.js lo
     recoge al cargar). Prueba: test/ab-conflict-browser.test.cjs */
  var _conflictoRegistrado = false;
  function avisarConflicto() {
    if (_conflictoRegistrado) return;
    _conflictoRegistrado = true;
    try { console.warn("[estado-ab] saved copies conflict: all copies kept, new saves blocked"); } catch (_) {}
    try {
      if (window.OCSalud && typeof window.OCSalud.fallo === "function") window.OCSalud.fallo("", "ab-conflicto");
      else (window.__ocFallos = window.__ocFallos || []).push(["", "ab-conflicto"]);
    } catch (_) {}
    if (FRANJA_CONFLICTO_ACTIVA) pintarFranjaConflicto();
  }
  /* FEATURE DORMANT por regla de JFC 28 oct 2026 (prohibido cualquier modal, popup,
     banner o franja de aviso; los avisos van DENTRO de la UI existente). NO BORRAR.
     Para reactivar: poner FRANJA_CONFLICTO_ACTIVA = true (solo con orden expresa de JFC).
     Mock-backend sigue quitando #oc-ab-conflicto al resolverse el conflicto, asi que
     reactivarla no requiere mas cambios. */
  var FRANJA_CONFLICTO_ACTIVA = false;
  function pintarFranjaConflicto() {
    try {
      if (document.getElementById("oc-ab-conflicto")) return;
      const aviso = document.createElement("div"); aviso.id = "oc-ab-conflicto"; aviso.setAttribute("role", "alert");
      aviso.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:10005;background:#7C1722;color:#FFFFFF;font-size:16px;font-weight:700;padding:12px;text-align:center";
      const es = window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === "es";
      aviso.textContent = es ? "Hay copias guardadas en conflicto. Se conservaron todas; se muestra la última confirmada. Los guardados nuevos están bloqueados. El respaldo incluye ambas copias."
        : "Saved copies conflict. All copies are preserved; the last confirmed state is shown. New saves are blocked. The backup includes both copies.";
      (document.body || document.documentElement).appendChild(aviso);
    } catch (_) {}
  }
  window.OCEstadoAB = { crear, avisarConflicto };
})();
