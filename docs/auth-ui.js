// auth-ui.js — Control de acceso de Olimpo Control (100% en el navegador,
// sin servidor: las claves viven en localStorage). Dos capas claramente
// separadas: DUEÑO y EMPLEADO. Dentro de la del dueño, la info contable
// (cuentas T, P&L, balance) queda detrás de una SUBCLAVE aparte.
//
// ===========================================================================
// NOTAS DE DISEÑO (no visibles al usuario — comentarios de mantenimiento)
// ---------------------------------------------------------------------------
// La clave es un PIN de 3 DÍGITOS. El backbone real y lo que se compara es el
// número (ej. "159"). Cada tecla del pad MUESTRA su dígito (el usuario ve y
// toca dígitos) y, como adorno, unos emojis.
//
// SEGURIDAD / por qué los emojis se BARAJAN en cada carga:
//   En la versión anterior cada dígito tenía un TRÍO FIJO de emojis. Eso era
//   un fallo: el trío fijo ERA el dígito a la vista de cualquiera (delataba el
//   código). Ahora los emojis se reparten aleatoriamente entre las teclas en
//   cada apertura del candado (son intercambiables, no forman un grupo fijo
//   por dígito) y las casillas de la clave se ENMASCARAN con ● al ingresar.
//   Así ni el adorno ni las casillas revelan el código interno.
//
// Si en el futuro JFC quiere que la clave se ingrese por emojis en vez de por
// dígitos, el cambio es: mapear cada emoji tocado a su dígito subyacente. Hoy
// se ingresa por dígito (lo pidió explícitamente: "agrega dígitos").
//
// SEGURIDAD DE LOS PINS (crypto-store.js, cargar ANTES que este archivo):
//   Los 3 PINs (dueño, encargado(s), subclave contable) ya NO viven en texto
//   plano en localStorage. Se validan contra hashes PBKDF2 vía window.OCSecure
//   — ver crypto-store.js para el detalle. Este archivo solo orquesta la UI y
//   llama a OCSecure para verificar/guardar; nunca compara strings de PIN
//   directamente.
// ===========================================================================
(function () {
  // Ping: sends activation + login checkins to the license worker.
  // Fire-and-forget — never blocks UI. Worker URL obfuscated to deter scraping.
  // NO CLOUD (JFC, regla dura, ver PRIVACY.md): este es EL UNICO lugar del
  // codigo con permiso de mandar datos fuera del dispositivo, y SOLO estos
  // campos: instanceId, licenseCode, email/nombre/apellido/cedula/whatsapp
  // (todos opcionales, solo si el dueno los ingreso), y el estado de accion
  // (register/login/update). JAMAS productos, ventas, clientes, inventario,
  // ni nada de negocio. Ver worker.js para el lado servidor de esta regla.
  /* BUG EN PRODUCCION, encontrado el 2026-08-19 con un cliente real ya activado.
   Esta cadena apuntaba a amigable-licencias.jfcarpio.workers.dev — el Worker
   de la app HERMANA. friendly-123 llevaba reportando TODAS sus activaciones a
   la KV de amigable, asi que el panel de friendly-123 salia vacio y no habia
   forma de aprobarle la licencia a nadie: los datos existian, pero en la otra
   caja. Los registros afectados se migraron a mano a la KV de friendly-123
   ese mismo dia.
   Ahora apunta a friendly123-licencias.jfcarpio.workers.dev, que es el Worker
   propio declarado en cloudflare-worker/wrangler.toml.
   AL PORTAR ESTE ARCHIVO ENTRE LAS TRES APPS: esta linea es lo PRIMERO que hay
   que revisar. Cada app tiene su Worker y su KV, y copiarla tal cual vuelve a
   meter este bug. */
var _ocEp = "=YXZk5ycyV2ay92du8WawJXYjZmauMXYpNmblNWas1yMyETesRmbllmcm9yL6MHc0RHa";
  var OC_WORKER_URL = (function () { try { return atob(_ocEp.split("").reverse().join("")); } catch (_) { return ""; } })();
  /* A3 — CORTACIRCUITOS DEL HEARTBEAT (JFC 2026-08-19).
     Patron tomado de cockatiel (github.com/connor4312/cockatiel), escrito a
     mano en 20 lineas: el manifiesto de la app es sin dependencias y el bundle
     ya pesa de mas.

     Sin esto, con el wifi caido o el Worker abajo, cada login volvia a intentar
     y a esperar los 8 segundos del timeout. En una feria con mala senal eso es
     la app entera trabada 8s por entrada, bateria quemada, y el panel de fallas
     llenandose de la MISMA falla.

     Tras 5 fallos seguidos el circuito se abre 5 minutos: durante ese rato
     enviarHeartbeat() sale de inmediato sin tocar la red. Un solo exito lo
     cierra y resetea la cuenta. El estado vive en memoria a proposito: recargar
     la pagina da otra oportunidad, que es lo que un usuario espera al recargar
     porque "no funcionaba". */
  var _cbFallos = 0, _cbAbiertoHasta = 0;
  var CB_TOPE = 5, CB_PAUSA_MS = 5 * 60 * 1000;
  function _cbBloqueado() { return Date.now() < _cbAbiertoHasta; }
  function _cbFallo() {
    _cbFallos++;
    if (_cbFallos >= CB_TOPE) {
      _cbAbiertoHasta = Date.now() + CB_PAUSA_MS;
      _cbFallos = 0;
      try { console.warn("[heartbeat] " + CB_TOPE + " fallos seguidos: se pausa 5 min"); } catch (_) {}
    }
  }
  function _cbExito() { _cbFallos = 0; _cbAbiertoHasta = 0; }

  async function enviarHeartbeat(datos) {
    try {
      if (_cbBloqueado()) return;   // circuito abierto: ni se toca la red
      var url = (localStorage.getItem("f123_cf_worker_url") || "").trim() || OC_WORKER_URL;
      if (!url) return;
      var trim = function (v, n) { if (v == null) return v; var s = String(v); return s.length > n ? s.slice(0, n) : s; };
      /* GUARD ANTI-DESAPARICIÓN DE LICENCIA (JFC 2026-08-26 — "ya no sale la
         licencia de Sarah en el panel"). Un heartbeat con licenseCode vacío puede
         hacer que el Worker sobrescriba con "" la fila de una licencia REAL y el
         cliente desaparezca del panel — lo último que puede pasar. Redundancia:
         si datos.licenseCode viene vacío o no es una F123 válida, se OMITE el
         campo del payload — el Worker no puede pisar un valor bueno con vacío.
         Nunca se envía "" como licenseCode.
         (2026-08-27, JFC): se QUITÓ la autocuración que recuperaba la licencia
         desde la sala de sync (salaActiva). Eso era lo que REVERTÍA la licencia
         a un valor viejo de una sala anterior — el bug de "mi licencia cambió
         sola". La licencia es la que el dueño puso deliberadamente; el heartbeat
         solo la reporta, nunca la re-deriva de otro lado. */
      var _licSegura = String(datos.licenseCode || "").trim();
      var payload = {
        producto: "friendly-123",
        instanceId: trim(datos.instanceId, 100),
        email: trim(datos.email, 160),
        whatsapp: trim(datos.whatsapp, 20),
        nombre: trim(datos.nombre, 120),
        apellido: trim(datos.apellido, 120),
        cedula: trim(datos.cedula, 40),
        activatedAt: datos.activatedAt,
        accion: trim(datos.accion, 30),
      };
      /* NOMBRE DEL NEGOCIO AL PANEL (JFC 2026-08-27). El dueño escribe el nombre
         de su tienda con el lapicito en la app (f123_owned.nombreNegocio); ese dato
         nunca viajaba al Worker, así que la columna "Negocio" del panel salía vacía
         y JFC no sabía a qué negocio pertenece cada licencia. Ahora se adjunta —
         solo si NO está vacío, para no pisar con "" un nombre ya guardado (el
         Worker también protege, cinturón y tirantes). */
      if (datos.nombreNegocio && String(datos.nombreNegocio).trim()) {
        payload.nombreNegocio = trim(String(datos.nombreNegocio).trim(), 120);
        try {
          const ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
          if (String(ow.nombreNegocio || "").trim() === payload.nombreNegocio) {
            payload.nombreNegocioRev = Math.max(0, Number(ow.nombreNegocioRev) || 0);
            payload.nombreNegocioTs = Math.max(0, Number(ow.nombreNegocioTs) || 0);
          }
        } catch (_) {}
      }
      /* Apodo del aparato (v456): el que se pone con el lapicito del encabezado.
         Se lee al enviar; solo si no esta vacio (el Worker tampoco lo borra). */
      try {
        var _apodo = (window.OCMicelio && window.OCMicelio.miApodo) ? String(window.OCMicelio.miApodo() || "").trim() : "";
        if (_apodo) payload.apodo = trim(_apodo, 60);
      } catch (_) {}
      // Solo se adjunta la licencia si es una F123 válida: jamás un "" que borre
      // la fila de un cliente real en el Worker (ver guard de arriba).
      if (/^F123-/i.test(_licSegura)) payload.licenseCode = trim(_licSegura, 40);
      /* Autorreporte de fallas de la app, pegado al heartbeat que ya viaja.
         Cero endpoints nuevos, cero dependencias. El payload se arma por LISTA
         BLANCA en salud-app.js: no puede llevar datos de negocio. */
      try {
        var _err = window.AMG && window.AMG.Salud ? window.AMG.Salud.paraEnviar() : null;
        if (_err && _err.length) payload.errores = _err;
      } catch (_) {}
      /* Plan canarios F3 (JFC 2026-09-25): resumen de salud por lista blanca
         (salud-app.js OCSalud). Solo numeros y codigos. */
      try { if (window.OCSalud) payload.salud = window.OCSalud.resumen(); } catch (_) {}
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 8000);
      try {
        var res = await fetch(url.replace(/\/+$/, "") + "/checkin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });
        if (res && res.ok) { _cbExito(); } else { _cbFallo(); }
        if (res && res.ok) {
          /* Se limpian SOLO si el Worker confirmo: con wifi caido los errores
             se quedan y viajan en el proximo heartbeat. */
          try { if (payload.errores && window.AMG && window.AMG.Salud) window.AMG.Salud.limpiar(); } catch (_) {}
          var r = await res.json();
          // Ignore a delayed reply if the user has since changed device or notebook.
          // A stale "minima" must not override the full license of another identity.
          var _identidadActual = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
          if (String(_identidadActual.instanceId || "") !== String(payload.instanceId || "") ||
              String(_identidadActual.licenseCode || "").trim().toUpperCase() !== String(payload.licenseCode || "").trim().toUpperCase()) return r;
          if (r && typeof r.estado === "string" && /^[a-z]{2,20}$/.test(r.estado)) { // whitelist 2026-07-17: una respuesta corrupta del worker no puede escribir estados basura
            var owned = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
            owned.licenseEstado = r.estado;
            owned.licenseEstadoAt = Date.now();
            localStorage.setItem("f123_owned", JSON.stringify(owned));
          }
          /* RESCATE AUTOMATICO DE LICENCIA (JFC 2026-09-25, caso Belen: un telefono de
             idiomARTE quedo SIN licencia, fuera de su cuaderno, mostrando datos de muestra).
             JFC le pone la licencia desde su panel (lapiz -> /reapuntar) y el Worker la
             devuelve en el latido. Antes la app la IGNORABA y habia que pegarla a mano en
             Advanced. Ahora: si ESTE aparato no tiene licencia y el Worker trae una F123
             valida, la adopta, se recarga UNA vez y el sync arranca en su cuaderno.
             Nunca reemplaza una licencia que el aparato ya tenga. No borra datos: al
             unirse, la fusion suma (add-only). */
          try {
            var _licNueva = String((r && r.licenseCode) || "").trim().toUpperCase();
            var _ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
            var _licActual = String(_ow.licenseCode || "").trim().toUpperCase();
            if (_ow.instanceId && !/^F123-/.test(_licActual) && /^F123-[0-9A-Z*~$=-]{8,34}$/.test(_licNueva)) {
              _ow.licenseCode = _licNueva;
              if (!/^F123-/i.test(String(_ow.syncCode || ""))) _ow.syncCode = _licNueva;
              localStorage.setItem("f123_owned", JSON.stringify(_ow));
              try { localStorage.setItem("f123_licencia_rescatada_en", String(Date.now())); } catch (_) {}
              try { sessionStorage.setItem("f123_rescate_reload_pendiente", "1"); } catch (_) {}
              setTimeout(function () {
                try {
                  if (typeof window.__f123RecargarEnSplash === "function") window.__f123RecargarEnSplash("rescate-licencia");
                } catch (_) {}
              }, 1200);
            }
          } catch (_) {}
          /* APARATO DE JFC (v349). Lo decide JFC en su panel ("Aparato JFC").
             true  -> se marca lord (entra como soporte/invitado a tiendas ajenas)
                      y fija la licencia canónica del lord si aún no existe.
             false -> JFC la quitó a propósito: se desmarca.
             Ausente -> no se toca nada (aparatos ya marcados siguen igual). */
          /* DORMIDO v350 (JFC 2026-09-22: JFC es el DUEÑO de la app, no "soporte"; lo de lord/soporte/invitado era de cuando el sync viejo fallaba). El botón "Aparato JFC" se
             reemplazó por "A mi licencia principal" en el panel: un aparato de
             JFC es un aparato EN su licencia principal, sin marca aparte.
             NO BORRAR. Para reactivar: quitar el "false &&" de abajo. */
          if (false && r && r.soporte === true) {
            try {
              localStorage.setItem("f123_lord", "1");
              if (!localStorage.getItem("f123_lord_licencia_canonica")) {
                var ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
                var cand = String(ow.syncCode || ow.licenseCode || "").trim().toUpperCase().replace(/\s+/g, "");
                if (cand && /^F123-/i.test(cand)) localStorage.setItem("f123_lord_licencia_canonica", cand);
              }
            } catch (_) {}
          } else if (false && r && r.soporte === false) {
            try { localStorage.removeItem("f123_lord"); } catch (_) {}
          }
          return r;
        }
      } catch (eRed) {
        _cbFallo();          // timeout, DNS caido, offline: cuenta como fallo
        throw eRed;
      } finally { clearTimeout(t); }
    } catch (_) { /* never block UI */ }
  }

  /* LATIDO DE SALUD DEL CANARIO (plan canarios F3, JFC 2026-09-25). Solo en un
     aparato de la licencia lord, entrando como dueno, en /next/: cada 3 min
     mide el cuadre y manda la salud, para que un rojo llegue dentro de la
     ventana de 33 min y frene la promocion a los clientes. Los clientes NO
     hacen esto: ellos mandan salud solo en su latido de login. */
  setInterval(function () {
    try {
      if (!rol || rol !== "dueno" || !window.OCSalud || !window.OCSalud.esLord() || window.OCSalud.canal() !== "next") return;
      var ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      if (!ow.instanceId) return;
      window.OCSalud.medirCuadre().then(function () {
        enviarHeartbeat({ instanceId: ow.instanceId, licenseCode: String(ow.licenseCode || "").trim().toUpperCase(), accion: "salud" }).catch(function () {});
      });
    } catch (_) {}
  }, 3 * 60 * 1000);

  // El panel de licencias no escucha los latidos cifrados del equipo. Enviar
  // el apodo confirmado al editarlo, sin esperar otro login ni mover licencia.
  window.addEventListener("oc-apodo-actualizado", function () {
    try {
      var ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      if (!ow.instanceId) return;
      enviarHeartbeat({ instanceId: ow.instanceId, licenseCode: ow.licenseCode || "",
        email: ow.email || "", whatsapp: ow.whatsapp || "", nombre: ow.nombre || "",
        nombreNegocio: ow.nombreNegocio || "", accion: "sync-nombre" }).catch(function () {});
    } catch (_) {}
  });

  function heartbeatLogin(owned) {
    if (!owned || !owned.instanceId) return;
    let pendiente = null;
    try { pendiente = JSON.parse(localStorage.getItem("f123_join_pending_v1") || "null"); } catch (_) {}
    const codigo = String(owned.licenseCode || "").trim().toUpperCase();
    const joinExplicito = !!(pendiente && pendiente.instanceId === owned.instanceId &&
      String(pendiente.licenseCode || "").trim().toUpperCase() === codigo && /^F123-/.test(codigo));
    const datos = { instanceId: owned.instanceId, licenseCode: codigo, email: owned.email || "",
      whatsapp: owned.whatsapp || "", nombre: owned.nombre || "", nombreNegocio: owned.nombreNegocio || "",
      accion: joinExplicito ? "join" : "login" };
    return enviarHeartbeat(datos).then(function (respuesta) {
      // Con red caída se conserva el marcador para el próximo login. Solo la
      // confirmación del Worker para esta misma licencia cierra el reenganche.
      if (joinExplicito && respuesta && String(respuesta.licenseCode || "").trim().toUpperCase() === codigo) {
        try {
          const actual = JSON.parse(localStorage.getItem("f123_join_pending_v1") || "null");
          if (actual && actual.instanceId === owned.instanceId && String(actual.licenseCode || "").trim().toUpperCase() === codigo)
            localStorage.removeItem("f123_join_pending_v1");
        } catch (_) {}
      }
      return respuesta;
    });
  }


  let rol = null; // "dueno" | "empleado"
  // Rol DEMO (JFC, 2026-07-02): la clave 456 entra con acceso de dueño pero SIN
  // poder cambiar claves ni correo. Para que un cliente pruebe todo sin bloquear
  // al dueño ni secuestrar la recuperación. Es el PIN de demo anunciado en el
  // gate (2026-08-27): 456 demo · 260 empleado · 357 contador · 789 activar.
  const DEMO_PIN = "456";
  // Apropiacion (JFC 2026-07-08): 789 convierte ESTE dispositivo en la
  // instancia propia del comprador — datos propios, correo propio, control
  // de PINs. Una sola vez por dispositivo: una vez apropiado, 789 deja de
  // ser codigo de activacion y pasa a ser (o no) el PIN de dueno. No se
  // puede redundar la apropiacion en el mismo dispositivo.
  const ACTIVATION_PIN = "789";
  function dispositivoApropiado() {
    try {
      var ow = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      // Legacy installs can preserve their real license but lose instanceId.
      // Such devices must never silently fall back to a demo notebook.
      if (ow.instanceId || /^F123-/i.test(String(ow.licenseCode || "").trim())) return true;
      // Existing joined notebooks remain protected even when owned metadata
      // has been lost; never reinterpret a joined customer's history as demo.
      if (localStorage.getItem("f123_tienda_activa")) return true;
      var tiendas = JSON.parse(localStorage.getItem("f123_tiendas") || "{}") || {};
      if (Object.keys(tiendas).length > 0) return true;
      // If identity metadata was lost but durable custom business records remain,
      // never mistake this browser for a fresh demo. Pure read: no migration,
      // reseed, backup deletion or license substitution.
      var huellas = window.OCDemoHuellas;
      if (!huellas) return false; // classification not available; do not guess
      var campos = [
        ["productos", "esProducto"], ["clientes", "esCliente"],
        ["ubicaciones", "esUbicacion"], ["ventas", "esVenta"],
        ["promotoras", "esPromotora"], ["sucursales", "esSucursal"]
      ];
      for (var b of ["f123_estado_v4_A", "f123_estado_v4_B", "f123_estado_v4"]) {
        var raw = localStorage.getItem(b);
        if (!raw) continue;
        var estado;
        try { estado = JSON.parse(raw); } catch (_) { return true; } // corrupt evidence is not a clean demo
        if (!estado || typeof estado !== "object") continue;
        for (var spec of campos) {
          if (typeof huellas[spec[1]] !== "function") continue;
          var filas = estado[spec[0]];
          if (Array.isArray(filas) && filas.some(function (item) { return item && !huellas[spec[1]](item); })) return true;
        }
      }
      return false;
    } catch (_) { return false; }
  }
  // Codigo de sala para "sincro-equipos" (homologado de AMIGABLE, 2026-07-23).
  // Independiente del licenseCode del Worker de licencias (ese es server-side
  // y hoy no se genera localmente en friendly-123) — este codigo es SOLO la
  // semilla del cifrado E2E de sync-realtime.js, generado 100% local.

  /* ==========================================================================
     CODIGO DE LICENCIA = CASI UNA LLAVE PRIVADA (JFC, 2026-08-14).
     Este valor ES la sala de sincronizacion del equipo. Quien lo tiene, entra.
     Por eso se genera como un secreto y no como un identificador bonito.

     ALFABETO: Crockford Base32. Sin I, L, O ni U, que son las que la gente
     confunde al teclear o al dictar por telefono. Es un estandar, no un
     invento local, y la IETF lo esta publicando como referencia.

     ENTROPIA: 16 caracteres = 80 bits. Con 8 caracteres eran 40 bits, que se
     rompen offline en horas con una GPU de presupuesto. 80 bits es el piso
     recomendado para un secreto de consumo.

     ALEATORIEDAD: crypto.getRandomValues, el CSPRNG del navegador. Math.random
     es PREDECIBLE: con unos pocos codigos emitidos se reconstruye su estado y
     se predicen los siguientes. Ese era el fallo real, no la longitud.

     VERIFICACION: simbolo de chequeo mod-37 de Crockford al final. Atrapa el
     error de un caracter y casi toda transposicion, ANTES de que alguien
     termine en una sala vacia sin entender por que no se sincroniza.

     NO cambiar a Math.random ni acortar. Si hace falta mas, se suben grupos.
     ========================================================================== */
  var OC_B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  var OC_CHK = OC_B32 + "*~$=U";   /* 37 simbolos, como manda Crockford */

  function _ocAzar(n) {
    var out = new Uint8Array(n);
    try {
      (self.crypto || self.msCrypto).getRandomValues(out);
      return out;
    } catch (_) {
      /* Ultimo recurso, solo si el navegador no expone WebCrypto. Se marca en
         consola a proposito: si esto aparece, el codigo NO es un secreto. */
      try { console.warn("licencia: sin WebCrypto, calidad de aleatoriedad degradada"); } catch (__) {}
      for (var i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
      return out;
    }
  }

  /* Simbolo de verificacion mod 37 sobre el valor numerico del cuerpo. */
  function _ocCheck(cuerpo) {
    var acc = 0;
    for (var i = 0; i < cuerpo.length; i++) {
      var v = OC_B32.indexOf(cuerpo.charAt(i));
      if (v < 0) return "";
      acc = (acc * 32 + v) % 37;
    }
    return OC_CHK.charAt(acc);
  }

  /* Normaliza lo que el usuario tecleo: mayusculas, sin guiones, y con las
     sustituciones que define Crockford (I y L valen 1, O vale 0). */
  function _ocNormalizar(txt) {
    return String(txt || "").toUpperCase().replace(/[^0-9A-Z*~$=]/g, "")
      .replace(/[IL]/g, "1").replace(/O/g, "0");
  }

  /* Valida el simbolo de verificacion. Devuelve true si NO se puede juzgar
     (codigo viejo sin simbolo): nunca rechaza una licencia legitima ya emitida.
     Esto es un guard, no una puerta. */
  function ocLicenciaVerificada(txt) {
    var s = _ocNormalizar(txt);
    var pre = s.replace(/^(AMG|F123|C123)/, "");
    if (pre.length !== 17) return true;      /* longitud vieja: sin juicio */
    return _ocCheck(pre.slice(0, 16)) === pre.charAt(16);
  }
  function generarCodigoSync() {
    var bytes = _ocAzar(16);
    var cuerpo = "";
    for (var i = 0; i < 16; i++) cuerpo += OC_B32.charAt(bytes[i] % 32);
    var completo = cuerpo + _ocCheck(cuerpo);
    /* 4 grupos de 4 mas el simbolo de verificacion al final. */
    return "F123-" + completo.slice(0, 4) + "-" + completo.slice(4, 8) +
           "-" + completo.slice(8, 12) + "-" + completo.slice(12, 17);
  }
  /* AVISO DE LICENCIA — uno solo para los dos casos (JFC 2026-08-19).
     Se usa en el alta normal y en el rescate. Es el mismo mensaje que el dueno
     ya conoce de la pantalla de activacion, para que un rescate no se sienta
     como un incidente sino como la app diciendole su codigo.
     No se cierra tocando afuera ni con Escape: cerrarlo sin querer es perder
     el codigo de vista. Solo el boton lo cierra. */
  function mostrarAvisoLicencia(codigo, esRescate) {
    try {
      if (!codigo) return;
      var viejo = document.getElementById("oc-lic-aviso");
      if (viejo) viejo.remove();
      var m = document.createElement("div");
      m.id = "oc-lic-aviso";
      m.style.cssText = "position:fixed;inset:0;z-index:10050;background:#0F1923CC;display:flex;" +
        "align-items:center;justify-content:center;padding:20px;";
      var seguro = String(codigo).replace(/[&<>"']/g, "");
      m.innerHTML =
        '<div style="background:#FFFFFF;border-radius:15px;padding:24px 22px;max-width:430px;width:100%;">' +
        '<h3 style="font-size:20px;margin:0 0 10px;color:#0F1923;">' +
        (esRescate ? "Your license code" : "Your license code") + "</h3>" +
        (esRescate
          ? '<p style="font-size:15px;line-height:1.55;margin:0 0 12px;color:#2C3E50;">This is the license code for your business. Write it down somewhere safe — you will not be asked for it every day, but it is what identifies your business.</p>'
          : '<p style="font-size:15px;line-height:1.55;margin:0 0 12px;color:#2C3E50;">This is the license code for your business. Write it down somewhere safe.</p>') +
        '<div style="text-align:center;font-family:var(--font-mono,monospace);font-size:22px;font-weight:700;' +
        'letter-spacing:.08em;color:#E86040;background:#FFF6F2;border-left:4px solid #E86040;' +
        'border-radius:0 10px 10px 0;padding:14px;margin:0 0 12px;word-break:break-all;">' + seguro + "</div>" +
        '<p style="font-size:15px;line-height:1.55;margin:0 0 14px;color:#2C3E50;">' +
        "<strong>This code is private to your team.</strong> Keep it safe and share it only inside your team.</p>" +
        '<button type="button" id="oc-lic-x" style="width:100%;min-height:48px;padding:12px;border-radius:10px;' +
        'border:none;background:#E86040;color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;font-size:16px;' +
        'font-weight:700;cursor:pointer;">Got it written down</button>' +
        "</div>";
      document.body.appendChild(m);
      document.getElementById("oc-lic-x").addEventListener("click", function () { try { m.remove(); } catch (_) {} });
    } catch (_) { /* el aviso es un extra: si falla, no rompe el login */ }
  }
  try { window.OCMostrarLicencia = mostrarAvisoLicencia; } catch (_) {}

  let demoSesion = false;
  let listo = window.OCSecure.migrarSiHaceFalta(); // promesa: migra oc_auth viejo (si existe) sin perder lo que el propietario ya configuró

  // ---------------------------------------------------------------------------
  // BLOQUEO POR FUERZA BRUTA (tronco 1 del árbol de problemas, JFC 2026-06-30)
  // ---------------------------------------------------------------------------
  // Al 10º intento fallido seguido, el teclado se bloquea 60s con cuenta
  // regresiva visible. Se guarda en sessionStorage (no localStorage) a
  // propósito: sobrevive a una recarga de página DURANTE el bloqueo (no es
  // una forma de saltárselo — recargar no libera el candado antes de tiempo),
  // pero se limpia solo si se cierra la pestaña, lo cual es aceptable porque
  // reabrir la pestaña no es un vector de fuerza bruta realista en un POS
  // físico. La ÚNICA forma de destrabarlo es que pasen los 60s de verdad; NO
  // hay botón de "reintentar" que lo salte.
  const BLOQUEO_TRAS_INTENTOS = 10;
  const BLOQUEO_DURACION_MS = 60 * 1000;
  // JFC 2026-11-11 ("Maximo 60 s y se reinicia a las 24 h"): el candado dura 60 s como
  // maximo y los fallos vuelven a cero solos 24 h despues del ultimo fallo.
  const REINICIO_FALLOS_MS = 24 * 60 * 60 * 1000;
  const LOCK_PERSIST_KEY = "f123_pin_lock_v1";
  function _normIntentos(st) {
    if (!st || typeof st !== "object") return { fallos: 0, bloqueadoHasta: 0, ultimoFallo: 0 };
    const fallos = Math.max(0, Math.min(BLOQUEO_TRAS_INTENTOS, Number(st.fallos) || 0));
    const bloqueadoHasta = Math.max(0, Number(st.bloqueadoHasta) || 0);
    const ultimoFallo = Math.max(0, Number(st.ultimoFallo) || 0);
    if (fallos > 0 && Date.now() - (ultimoFallo || bloqueadoHasta || 0) >= REINICIO_FALLOS_MS) {
      return { fallos: 0, bloqueadoHasta: bloqueadoHasta > Date.now() ? bloqueadoHasta : 0, ultimoFallo: 0 };
    }
    return { fallos, bloqueadoHasta, ultimoFallo };
  }
  function leerIntentos() {
    let ss;
    try { ss = _normIntentos(JSON.parse(sessionStorage.getItem("oc_intentos"))); }
    catch { ss = { fallos: 0, bloqueadoHasta: 0, ultimoFallo: 0 }; }
    let ls = null;
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.getItem === "function") {
        ls = _normIntentos(JSON.parse(localStorage.getItem(LOCK_PERSIST_KEY)));
      }
    } catch (_) {}
    if (!ls) return ss;
    return {
      fallos: Math.max(ss.fallos, ls.fallos),
      bloqueadoHasta: Math.max(ss.bloqueadoHasta, ls.bloqueadoHasta),
      ultimoFallo: Math.max(ss.ultimoFallo, ls.ultimoFallo)
    };
  }
  function guardarIntentos(x) {
    const raw = JSON.stringify(x);
    try { sessionStorage.setItem("oc_intentos", raw); } catch (_) {}
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.setItem === "function") {
        localStorage.setItem(LOCK_PERSIST_KEY, raw);
      }
    } catch (_) {}
  }
  function registrarFallo() {
    const st = leerIntentos();
    st.fallos += 1;
    st.ultimoFallo = Date.now();
    if (st.fallos >= BLOQUEO_TRAS_INTENTOS) {
      st.bloqueadoHasta = Date.now() + BLOQUEO_DURACION_MS;
      st.fallos = 0;
      try {
        if (typeof window !== "undefined" && window.F123Diag && typeof window.F123Diag.record === "function") {
          window.F123Diag.record("PIN_LOCKOUT", { durationMs: BLOQUEO_DURACION_MS });
        }
      } catch (_) {}
    }
    guardarIntentos(st);
  }
  function registrarExito() {
    try { sessionStorage.removeItem("oc_intentos"); } catch (_) {}
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.removeItem === "function") {
        localStorage.removeItem(LOCK_PERSIST_KEY);
      }
    } catch (_) {}
  }
  function msRestantesBloqueo() {
    const st = leerIntentos();
    return Math.max(0, st.bloqueadoHasta - Date.now());
  }

  // ---------- CSS ----------
  const css = document.createElement("style");
  css.textContent = `
  /* iOS: sin overscroll-behavior, arrastrar el dedo sobre el gate pasaba el
     gesto al <body> de atras y la pagina real se movia debajo de una capa que
     ni deberia ser tocable; al volver, el logo quedaba aplastado arriba porque
     align-items:center recorta por arriba cuando el contenido desborda.
     overflow-y + margin:auto permiten desplazar DENTRO del gate sin recortar. */
  #oc-gate{position:fixed;inset:0;z-index:9999;background:var(--azul-oscuro,#1c3049);
    display:flex;align-items:center;justify-content:center;padding:20px;
    overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;overscroll-behavior-y:contain;}
  /* Borde del candado AZUL (JFC 2026-09-22: prefiere el look de AMIGABLE, no
     naranja). --brass en el :root de index.html es #5294AC (azul-teal), no
     "bronce" pese al nombre de la variable; --rust es el naranja de marca
     #E86040. NO cambiar a --rust sin pedirselo antes a JFC. */
  #oc-gate .caja{background:#FFF8E8;border:2px solid var(--brass,#5294AC);
    border-radius:8px;padding:26px 22px;max-width:420px;width:100%;box-sizing:border-box;min-width:0;text-align:center;
    margin:auto;flex:0 0 auto;}
  #oc-gate .oc-gate-dashboard{display:inline-flex;align-items:center;justify-content:center;min-height:44px;
    box-sizing:border-box;margin:6px auto 0;padding:6px 16px;border:2px solid #0F1923;
    border-radius:6px;background:#FFF8E8;color:#0F1923;-webkit-text-fill-color:#0F1923;
    font-size:14px;font-weight:700;text-decoration:underline;touch-action:manipulation;}
  #oc-gate .oc-gate-dashboard:focus-visible{outline:3px solid #FFF8E8;outline-offset:2px;box-shadow:0 0 0 6px #0F1923;}
  #oc-gate #oc-gate-dashboard-desktop{display:none;}
  @media (min-width:780px) and (pointer:fine){
    #oc-gate .oc-gate-tools{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}
    #oc-gate .oc-gate-tools .oc-lang-pill{margin:0 !important;}
    #oc-gate #oc-gate-dashboard{display:none;}
    #oc-gate #oc-gate-dashboard-desktop{display:inline-flex;margin:0;}
  }
  #oc-gate h2{font-family:var(--font-display,sans-serif);color:var(--ink,#211c14);font-size:22px;margin:0 0 4px;}
  #oc-gate .sub{font-size:15px;font-weight:700;color:var(--ink,#211c14);margin-bottom:18px;}
  #oc-gate .oc-gate-logo img{width:min(70vw,280px);max-width:100%;height:auto;filter:drop-shadow(0 2px 5px rgba(178,70,31,.22));}
  #oc-gate #oc-gate-tagline{font-weight:800;color:var(--rust,#b2461f) !important;-webkit-text-fill-color:var(--rust,#b2461f) !important;}
  #oc-gate #oc-gate-negocio{border-left:4px solid var(--rust,#b2461f);background:#fff7e6;padding:9px 12px;border-radius:5px;}
  .oc-slots{display:flex;gap:10px;justify-content:center;margin-bottom:16px;}
  .oc-slots .slot{width:58px;height:58px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;
    display:flex;align-items:center;justify-content:center;font-size:26px;background:var(--crema,#f3e8cd);color:var(--ink,#211c14);}
  .oc-slots .slot.lleno{border-color:var(--rust,#b2461f);}
  .oc-pad{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;}
  .oc-pad button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;
    padding:8px 4px;border:2px solid var(--ink,#211c14);border-radius:6px;background:var(--crema,#f3e8cd);
    cursor:pointer;min-height:54px;
    /* Hundimiento de tecla (JFC 2026-09-01): canto/relieve inferior en reposo;
       al presionar la tecla baja hasta el canto y la sombra colapsa, dando la
       sensacion de que se hunde en el panel (mismo idioma que header/metal-tecla).
       Solo sombra rgba de la tinta existente — cero colores nuevos. */
    box-shadow:0 2px 0 rgba(15,25,35,.55);
    transition:transform .07s ease, box-shadow .07s ease;}
  .oc-pad button .dig{font-family:var(--font-display,sans-serif);font-weight:700;font-size:20px;color:var(--ink,#211c14);line-height:1;}
  #oc-gate .oc-pad button:nth-child(3n+1){border-color:var(--rust,#b2461f);}
  #oc-gate .oc-pad button:focus-visible{outline:3px solid var(--rust,#b2461f);outline-offset:2px;}
  .oc-pad button:active{transform:translateY(2px); box-shadow:0 0 0 rgba(15,25,35,0);}
  /* La casilla llena se ve presionada hacia adentro (sombra interior sutil). */
  .oc-slots .slot.lleno{box-shadow:inset 0 2px 3px rgba(15,25,35,.22);}
  @media (prefers-reduced-motion: reduce){ .oc-pad button{transition:none;} }
  /* FIX 2026-07-07 (JFC: "se agrandan y arruinan todo"): digitar rapido el PIN
     disparaba el double-tap zoom de iOS. touch-action:manipulation lo elimina
     sin tocar el pinch-zoom de accesibilidad. */
  #oc-gate button, .oc-subgate button{touch-action:manipulation;}
  .oc-acciones{display:flex;gap:8px;margin-top:14px;}
  .oc-acciones button{flex:1;font-family:var(--font-display,sans-serif);font-size:14px;padding:12px;
    border-radius:6px;border:2px solid var(--azul-medio,#2c4a68);background:var(--blanco-calido,#fbf5e8);
    color:var(--azul-medio,#2c4a68);cursor:pointer;min-height:44px;text-transform:uppercase;}
  .oc-msg{min-height:20px;font-size:14px;font-weight:700;color:var(--rojo,#a3392a);margin-top:12px;}
  #oc-gate.err .caja,.oc-subgate.err .caja{animation:ocshake .35s;}
  @keyframes ocshake{0%,100%{transform:translateX(0)}25%{transform:translateX(-8px)}75%{transform:translateX(8px)}}
  #oc-logout{font-family:var(--font-display,sans-serif);font-size:13px;padding:8px 12px;border-radius:5px;
    border:2px solid var(--brass,#9c7a35);background:transparent;color:var(--blanco-calido,#fbf5e8);
    cursor:pointer;text-transform:uppercase;}
  /* FIX 2026-07-02: la vista se renombró de "liquidaciones" a "comisiones";
     este selector seguía apuntando al data-vista viejo y el EMPLEADO veía el
     botón Comisiones (datos financieros del dueño). Mantener sincronizado con
     el data-vista del nav en index.html. */
  body.rol-empleado nav button[data-vista="comisiones"]{display:none!important;}
  /* Rol CONTADOR (JFC 2026-07-15): PIN 357 directo en el candado principal
     entra en modo solo-lectura contable — sin POS, inventario, clientes ni
     botones de exportar/importar/caja fuerte. Solo se ve el nav "contable"
     y el reporte CSV (informativo, no exporta el negocio completo). */
  body.rol-contador nav button:not([data-vista="contable"]):not([data-vista="avanzado"]){display:none!important;}
  /* Staff keeps its local device-name control without loading owner/accounting panels. */
  body.rol-empleado #vista-avanzado > :not(#oc-identity-settings),
  body.rol-contador #vista-avanzado > :not(#oc-identity-settings),
  body.rol-empleado #oc-identity-store-edit,
  body.rol-contador #oc-identity-store-edit{display:none!important;}
  body.rol-contador #oc-exportar,
  body.rol-contador #oc-importar-file,
  body.rol-contador label[for="oc-importar-file"],
  body.rol-contador #oc-caja-guardar,
  body.rol-contador #oc-caja-ver{display:none!important;}
  #oc-acct-lock{text-align:center;padding:22px;}
  #oc-acct-lock button{font-family:var(--font-display,sans-serif);font-size:14px;padding:12px 20px;
    border-radius:6px;border:2px solid var(--rust,#b2461f);background:var(--rust,#b2461f);
    color:var(--blanco-calido,#fbf5e8);cursor:pointer;min-height:44px;}
  .oc-subgate{position:fixed;inset:0;z-index:9999;background:rgba(28,48,73,0.92);
    display:flex;align-items:center;justify-content:center;padding:20px;
    overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;overscroll-behavior-y:contain;}
  .oc-subgate > .caja{margin:auto;flex:0 0 auto;}
  /* Rol DEMO: ocultar cambio de claves y de correo (todo lo demás funciona) */
  body.rol-demo #oc-clave-block, body.rol-demo #oc-email-edit,
  body.rol-demo #oc-email-save, body.rol-demo #oc-email-in{display:none!important;}
  /* Rol ADMIN: ve todo lo que ve el dueño EXCEPTO cambiar credenciales del dueño
     y gestionar otros admins (eso es exclusivo del dueño). El campo de admin
     en la sección Equipo se oculta por JS en avanzado-extra.js. */
  body.rol-admin #oc-c-owner,
  body.rol-admin label:has(#oc-c-owner){display:none!important;}
  body.rol-admin #oc-email-edit,
  body.rol-admin #oc-email-save,
  body.rol-admin #oc-email-in{display:none!important;}
  /* Rol SOPORTE (JFC 2026-08-27): JFC como maintenance/support en una tienda
     ajena (lord). Ve inventario y fotos para verificar integridad, pero NO
     precios/números ni datos de contacto de clientes. Selectores de los
     precios más visibles (tarjetas de inventario, etiquetas, totales) y de
     los campos de contacto de clientes. El sanitizador JS (soporte-visual.js)
     refuerza esto en re-renders. */
  body.rol-soporte .ficha-producto .precio,
  body.rol-soporte .etiqueta-card .precio-prod,
  body.rol-soporte .etiqueta-imprimible .precio-grande,
  body.rol-soporte .precio,
  body.rol-soporte .total,
  body.rol-soporte .monto,
  body.rol-soporte [data-precio],
  body.rol-soporte [data-monto]{display:none!important;}
  body.rol-soporte #cliTelefono,
  body.rol-soporte #cliEmail,
  body.rol-soporte [data-contacto],
  body.rol-soporte .cli-tel,
  body.rol-soporte .cli-email{display:none!important;}
  `;
  document.head.appendChild(css);

  // ---------------------------------------------------------------------------
  // Construye un teclado de PIN reutilizable (lo usan el candado principal y el
  // de la subclave contable).
  //   padEl   : contenedor del grid de teclas
  //   slotsEl : contenedor de las 3 casillas (se enmascaran con ●)
  //   onComplete(code) : callback cuando se ingresan 3 dígitos
  // Devuelve un objeto { reset } para limpiar la entrada.
  // ---------------------------------------------------------------------------
  function montarTeclado(padEl, slotsEl, onComplete) {
    let entrada = [];
    let ultimoVisible = -1;
    let ocultarTimer = null;
    // Teclas solo con el digito (JFC 2026-10-27): se quitaron los emojis barajados.
    padEl.innerHTML = "";
    for (let d = 0; d <= 9; d++) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.d = String(d);
      b.innerHTML = `<span class="dig">${d}</span>`;
      padEl.appendChild(b);
    }
    const slots = () => slotsEl.querySelectorAll(".slot");
    function pintar() {
      slots().forEach((s, i) => {
        if (entrada[i] != null) {
          s.textContent = i === ultimoVisible ? String(entrada[i]) : "●";
          s.classList.add("lleno");
        } else {
          s.textContent = "";
          s.classList.remove("lleno");
        }
      });
    }
    function revelarUltimo() {
      if (ocultarTimer) clearTimeout(ocultarTimer);
      ultimoVisible = entrada.length - 1;
      pintar();
      ocultarTimer = setTimeout(() => { ultimoVisible = -1; pintar(); }, 300);
    }
    // BUG FIJADO: montarTeclado() se vuelve a llamar en cada reintento (un PIN
    // equivocado re-baraja el teclado). Antes esto hacía padEl.addEventListener
    // de nuevo cada vez, ACUMULANDO listeners sobre el mismo nodo persistente
    // (#oc-pad / #oc-pad2 nunca se recrean, solo su innerHTML). Resultado: tras
    // N intentos fallidos, el siguiente PIN correcto disparaba validar()/
    // alCompletar() N+1 veces en paralelo. Fix: el listener se monta UNA sola
    // vez por nodo (guardado en un dataset flag) y lee el callback/estado
    // vigente desde padEl._ocTeclado, que cada llamada a montarTeclado() sí
    // reemplaza por completo.
    function borrarUltimo() {
      if (ocultarTimer) clearTimeout(ocultarTimer);
      ocultarTimer = null;
      entrada.pop();
      ultimoVisible = -1;
      pintar();
    }
    padEl._ocTeclado = { entrada: () => entrada, push: (d) => entrada.push(d), borrarUltimo, revelarUltimo, onComplete };
    if (!padEl.dataset.ocListenerMontado) {
      padEl.dataset.ocListenerMontado = "1";
      padEl.addEventListener("click", (e) => {
        const st = padEl._ocTeclado; // siempre el estado de la montada MÁS RECIENTE
        const b = e.target.closest("button[data-d]"); if (!b || st.entrada().length >= 3 || padEl.getAttribute("aria-busy") === "true") return;
        st.push(Number(b.dataset.d));
        st.revelarUltimo();
        if (st.entrada().length === 3) { const code = st.entrada().join(""); setTimeout(() => st.onComplete(code), 0); }
      });
    }
    pintar();
    return { reset: () => { if (ocultarTimer) clearTimeout(ocultarTimer); ocultarTimer = null; ultimoVisible = -1; entrada = []; pintar(); } };
  }

  // ---------- Candado principal (DUEÑO / EMPLEADO) ----------
  const gate = document.createElement("div");
  gate.id = "oc-gate";
  gate.innerHTML = `
    <div class="caja">
      <div class="oc-gate-logo" style="text-align:center;margin-bottom:4px;">
        <img src="./img/logo-720.png" width="720" height="147" fetchpriority="high" alt="friendly-123" style="width:min(70vw,280px);max-width:100%;height:auto;display:inline-block;"
             onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='block';">
        <h2 style="display:none;">friendly-123</h2>
      </div>
      <p id="oc-gate-tagline" style="margin:6px 0 10px;font-size:13px;font-weight:800;color:#A83D1F !important;-webkit-text-fill-color:#A83D1F !important;text-align:center;font-family:var(--font-mono,monospace);letter-spacing:.05em;">${window.t("auth.gate.tagline")}</p>
      <div class="oc-gate-tools">
        <div class="oc-lang-pill" role="group" aria-label="Language" style="display:inline-flex;border:1.5px solid var(--azul-medio,#2E6278);border-radius:999px;overflow:hidden;background:#fff;margin:0 auto 10px;">
          <button type="button" class="oc-lang-btn" data-lang="en">EN</button>
          <button type="button" class="oc-lang-btn" data-lang="es">ES</button>
        </div>
        <a id="oc-gate-dashboard-desktop" class="oc-gate-dashboard" href="./dashboard.html">${window.t("auth.gate.dashboard")}</a>
      </div>
      <div class="sub">${window.t("auth.gate.subtitle")}</div>
      <!-- CLARIDAD DE NEGOCIO (JFC 2026-08-25): "antes de entrar debiera decirme
           a que negocio/tienda estoy entrando". Se llena abajo desde
           f123_owned.nombreNegocio (queda guardado local tras el primer login,
           asi que sale aun sin conexion). Si no hay nombre aun, no se muestra. -->
      <div id="oc-gate-negocio" style="display:none;margin:0 0 14px;text-align:center;font-size:14px;line-height:1.35;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;"></div>
      <div class="oc-slots" id="oc-slots"><div class="slot"></div><div class="slot"></div><div class="slot"></div></div>
      <div class="oc-pad" id="oc-pad"></div>
      <div class="oc-acciones">
        <button type="button" id="oc-borrar">${window.t("auth.gate.clear")}</button>
        <button type="button" id="oc-recuperar">${window.t("auth.gate.forgot")}</button>
      </div>
      <!-- C216 (JFC 22 nov 2026: "no recuerdo haber pedido un boton ADICIONAL amarillo de reenganche cuando siempre
           ha habido el EMERGENCY RECOVERY ABAJO Y A ESO ME REFERIA"): boton amarillo oc-reenganche-btn RETIRADO.
           La recuperacion es el "Emergency recovery" de siempre (details#oc-gate-purge, al fondo). NO reponer sin orden de JFC. -->
      <button type="button" id="oc-unirse-equipo" style="background:none;border:none;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;font-size:13px;text-decoration:underline;cursor:pointer;margin-top:10px;padding:6px;display:block;width:100%;text-align:center;">${window.t("auth.gate.joinTeam")}</button>
      <div class="oc-msg" id="oc-msg" role="status"></div>
      <!-- CODIGOS DEMO (2026-08-14). Sin esto el visitante ve un teclado y no
           sabe que teclear. Los mismos codigos que anuncia checklist.html: si
           se cambian aqui, cambiarlos alli tambien. -->
      <!-- v360 (Hugo/Paco/Luis #26): textos traducibles EN/ES. El "30" de la prueba
           está escrito en auth.gate.tryCodes: si cambia PRUEBA_DIAS, cambiarlo allí. -->
      <div id="oc-gate-demo-pins" style="margin:14px 0 0;padding:12px;border:2px dashed var(--rust,#b2461f);border-radius:6px;text-align:center;">
        <p style="margin:0 0 6px;font-size:16px;font-weight:800;color:#A83D1F !important;-webkit-text-fill-color:#A83D1F !important;" data-i18n="auth.gate.tryTitle">First time? Try these codes</p>
        <p style="margin:0;font-size:16px;line-height:1.6;color:#211c14 !important;-webkit-text-fill-color:#211c14 !important;" data-i18n-html="auth.gate.tryCodes">${(window.t && window.t("auth.gate.tryCodes")) || ""}</p>
        <p style="margin:8px 0 0;font-size:14px;line-height:1.5;color:#211c14 !important;-webkit-text-fill-color:#211c14 !important;" data-i18n="auth.gate.tryNote">${(window.t && window.t("auth.gate.tryNote")) || "Each code shows the app the way that person sees it. The employee does not see the profits."}</p>
      </div>
      <p id="oc-gate-landing" style="margin:12px 0 0;font-size:14px;line-height:1.5;text-align:center;color:#211c14 !important;-webkit-text-fill-color:#211c14 !important;" data-i18n-html="auth.gate.landing">${(window.t && window.t("auth.gate.landing")) || ""}</p>
      <p id="oc-gate-links" style="margin:10px 0 0;text-align:center;"><a href="./save.html" data-i18n="gancho.cta.precio" style="display:inline-block;min-height:44px;line-height:44px;padding:0 8px;font-size:14px;font-weight:700;text-decoration:underline;color:#A83D1F !important;-webkit-text-fill-color:#A83D1F !important;">See the one-time price</a></p>
      <p id="oc-gate-pwa-rescue" style="margin:8px 0;text-align:center;"><a href="./pwa-rescue.html" style="display:inline-block;min-height:44px;padding:10px 8px;font-size:14px;color:var(--azul-medio,#2c4a68);text-decoration:underline;font-weight:700;" data-i18n="auth.gate.pwaRescue">${(window.t && window.t("auth.gate.pwaRescue")) || "Two apps installed? PWA rescue"}</a></p>
      <p id="oc-gate-info" style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#211c14 !important;-webkit-text-fill-color:#211c14 !important;text-align:center;">friendly-123 turns the boring, overwhelming part of running a business into something alive: your products speak in colors that light up on their own when it's time to act. Works offline, your data is yours alone, and there are no subscriptions or ads from anyone. Your business, in color.</p>
      <p id="oc-gate-build" style="margin:8px 0 0;font-size:12px;letter-spacing:.06em;color:#211c14 !important;-webkit-text-fill-color:#211c14 !important;text-align:center;">&nbsp;</p>
      <!-- Acceso al "campo de pruebas" (workshop) RETIRADO (JFC 2026-09-10):
           ya no se quiere que la gente acceda al workshop desde el candado.
           Se elimina el enlace; el workshop sigue existiendo en su URL, solo que
           ya no se enlaza desde aquí. NO reponer sin orden expresa de JFC. -->
      <!-- ============================================================
           FAILSAFE DE VERSIÓN — "Purge & Reload" (JFC 2026-09-08)
           ------------------------------------------------------------
           POR QUÉ EXISTE: el 2026-09 distintos dispositivos/browsers se
           quedaron sirviendo un index.html VIEJO desde el service worker /
           CacheStorage (mezcla de versiones: cada quien veía una app y hasta
           un nombre de tienda distinto). Este botón es el botón de escape que
           cualquier usuario puede pulsar para salir de una versión pegada.
           Va al PIE del candado del PIN a propósito: es la única pantalla que
           TODOS ven en común, sin haber entrado aún.

           QUÉ HACE (y qué NO — CRÍTICO, no romper esto):
             - Desregistra solo los service workers de Friendly y sus canales.
             - Borra solo caches de shell de Friendly; conserva otras apps del origen.
             - Recarga duro -> baja el index.html nuevo desde el origen.
           NO TOCA localStorage NI sessionStorage. Borrar esos destruiría el
           inventario, los PINs, la licencia y el nombre de tienda del cliente
           (PRIME DIRECTIVE 1A + REGLA 8c: jamás perder datos reales). El
           problema de "versión vieja" es 100% de caché/SW; los datos NO son la
           causa y NO se tocan. Si alguna sesión futura agrega aquí un
           localStorage.clear(), está rompiendo a un cliente vivo: NO lo hagas.
           ============================================================ -->
      <details id="oc-gate-purge" style="margin:20px 0 0;padding-top:16px;border-top:1px solid rgba(156,122,53,.35);text-align:center;">
        <summary id="oc-recovery-summary" style="font-size:15px;font-weight:700;color:var(--ink,#211c14);cursor:pointer;padding:8px;">Emergency recovery</summary>
        <button type="button" id="oc-purge-btn" aria-label="Repair app loading" style="display:inline-block;background:var(--sim-naranja,#F97316);color:#0A0A0F !important;-webkit-text-fill-color:#0A0A0F !important;opacity:1;border:2px solid #0A0A0F;border-radius:8px;padding:12px 22px;font-size:15px;font-weight:700;letter-spacing:.02em;cursor:pointer;box-shadow:0 3px 0 #0A0A0F;">Repair app loading</button>
        <p id="oc-purge-help" style="margin:10px 0 0;font-size:13px;line-height:1.5;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;">Updates arrive automatically. Use this only if the app fails to open, with an internet connection. It repairs cached app files without deleting your notebook data.</p>
        <div id="oc-purge-log" style="display:none;margin:10px auto 0;max-width:320px;font-size:13px;line-height:1.5;text-align:left;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;background:#FFFFFF;border:1.5px solid #0A0A0F;border-radius:6px;padding:10px;"></div>
      </details>
      <a id="oc-gate-dashboard" class="oc-gate-dashboard" href="./dashboard.html">${window.t("auth.gate.dashboard")}</a>
    </div>`;
  document.body.appendChild(gate);
  // (El enlace "campo de pruebas"/workshop se retiró — JFC 2026-09-10. Ya no hay
  // nada que ocultar aquí.)

  // Emergency repair belongs to this app only, never other projects sharing an origin.
  function scopeFriendly(scope) {
    try { const here=new URL(location.href),base=new URL('./',here).pathname.replace(/\/(next|previo)\/$/,'/'),other=new URL(scope);return other.origin===here.origin && [base,base+'next/',base+'previo/'].includes(other.pathname); } catch (_) { return false; }
  }
  function cacheFriendly(name) { return /^f123-shell-v\d+(?:-|$)/.test(String(name || '')); }
  // FAILSAFE "Purge & Reload" (JFC 2026-09-08). Ver el comentario largo en el
  // markup del gate arriba. Regla dura: NO borrar localStorage/sessionStorage.
  try {
    var _purgeBtn = document.getElementById("oc-purge-btn");
    if (_purgeBtn && !_purgeBtn._ocWired) {
      _purgeBtn._ocWired = true;
      _purgeBtn.addEventListener("click", async function () {
        if (window.__f123PurgeEnCurso) return;
        var log = document.getElementById("oc-purge-log");
        var linea = function (txt) {
          if (!log) return;
          log.style.display = "block";
          var d = document.createElement("div");
          d.textContent = txt;
          log.appendChild(d);
        };
        if (navigator.onLine === false) {
          linea(window.t ? window.t('auth.gate.repairOffline','Connect to the internet before using emergency recovery.') : 'Connect to the internet before using emergency recovery.');
          return;
        }
        window.__f123PurgeEnCurso = true;
        _purgeBtn.disabled = true;
        _purgeBtn.style.opacity = "1";
        _purgeBtn.textContent = "Purging…";
        /* C217 (JFC 22 nov 2026: "lo que importaba era devolverle la EFECTIVIDAD a ese boton en EMERGENCY RECOVERY";
           "no es ningun rescate, es forzar la version actual"): el boton de siempre fuerza la version actual con reenganchar.html, probada en WebKit/Chromium contra un service
           worker viejo cache-first (test/p0-c210-safari-legacy-rescue.browser.cjs): comprueba la version en la red,
           desregistra SOLO el SW de esta app, borra SOLO caches f123-shell-vN y hace UNA navegacion a la version nueva.
           Nunca toca IndexedDB, localStorage ni sessionStorage de negocio (PRIME DIRECTIVE 1). La limpieza en pagina
           de abajo queda como respaldo si esta navegacion no se puede hacer. */
        try {
          // C220: if the browser does not leave the page, re-enable the button after 12 s so it never stays stuck.
          setTimeout(function () { if (document.visibilityState !== "hidden") { window.__f123PurgeEnCurso = false; _purgeBtn.disabled = false; try { _purgeBtn.textContent = (window.t ? window.t('auth.gate.repair','Repair app loading') : 'Repair app loading'); } catch (_) {} } }, 12000);
          location.replace(new URL("./reenganchar.html?desde=emergencia&t=" + Date.now(), location.href).href);
          return;
        } catch (eRescate) { console.warn("[f123] purge: forzar version actual no disponible, limpieza en pagina", eRescate); }
        if (log) log.innerHTML = "";
        /* FORTIFICADO (JFC 2026-09-22): telefonos viejos (Safari iOS 2015-2018,
           WebViews Android viejos) se quedaban COLGADOS en "Purging..." porque
           unregister()/caches.delete() a veces nunca resuelve en esos motores, y
           ademas location.reload(true) ya no fuerza bypass del disco-cache HTTP
           en navegadores modernos (el parametro esta deprecado/ignorado) -- ese
           era un SEGUNDO nivel de cache (aparte de CacheStorage) que dejaba
           sirviendo el index.html viejo aun despues de limpiar todo lo demas.
           Fix: (a) cada paso async tiene timeout propio, asi nunca cuelga mas de
           unos segundos aunque el motor este roto; (b) la recarga final usa una
           URL con query cache-busting (?_purge=timestamp) en vez de
           reload(true), que SI evita el disco-cache HTTP en todos los motores;
           (c) si un paso falla igual se intenta la recarga -- media limpieza es
           mejor que ninguna, y un fallo aislado no debe dejar al usuario
           atrapado sin poder reintentar. Sigue sin tocar localStorage ni
           sessionStorage (datos reales del negocio). */
        function conTimeout(promesa, ms, etiqueta) {
          return Promise.race([
            promesa,
            new Promise(function (_, rej) {
              setTimeout(function () { rej(new Error(etiqueta + " timed out")); }, ms);
            })
          ]);
        }
        var huboError = false;
        try {
          // 1) Desregistrar todos los service workers de este dominio (con timeout
          //    por si el motor viejo nunca resuelve la promesa).
          if ("serviceWorker" in navigator) {
            try {
              var regs = (await conTimeout(navigator.serviceWorker.getRegistrations(), 4000, "getRegistrations")).filter(function(r){return scopeFriendly(r.scope);});
              if (regs && regs.length) {
                var okUnreg = 0;
                for (var i = 0; i < regs.length; i++) {
                  try { await conTimeout(regs[i].unregister(), 4000, "unregister"); okUnreg++; }
                  catch (eReg) { console.warn("[f123] purge: unregister fallo", eReg); }
                }
                linea("Service worker unregistered (" + okUnreg + "/" + regs.length + ").");
              } else {
                linea("No service worker to remove.");
              }
            } catch (eSw) {
              huboError = true;
              linea("Service worker step skipped (old browser).");
              console.warn("[f123] purge: paso SW fallo/timeout", eSw);
            }
          } else {
            linea("This browser has no service worker (nothing to remove).");
          }
          // 2) Borrar todo CacheStorage (los shells viejos f123-shell-vNN), con
          //    timeout y borrado uno-por-uno para que un nombre atascado no frene
          //    a los demas.
          if ("caches" in window) {
            try {
              var nombres = (await conTimeout(caches.keys(), 4000, "caches.keys")).filter(cacheFriendly);
              var okCache = 0;
              for (var j = 0; j < nombres.length; j++) {
                try { await conTimeout(caches.delete(nombres[j]), 4000, "caches.delete"); okCache++; }
                catch (eDel) { console.warn("[f123] purge: caches.delete fallo", nombres[j], eDel); }
              }
              linea("Cache cleared (" + okCache + "/" + nombres.length + ").");
            } catch (eCache) {
              huboError = true;
              linea("Cache step skipped (old browser).");
              console.warn("[f123] purge: paso caches fallo/timeout", eCache);
            }
          } else {
            linea("This browser has no CacheStorage (nothing to clear here).");
          }
          // NO se toca localStorage ni sessionStorage: son los datos del cliente.
          linea(huboError ? "Done (partial). Reloading the newest version…" : "Done. Reloading the newest version…");
          console.log("[f123] purge failsafe: SW + caches cleared (best-effort), localStorage preserved.");
        } catch (err) {
          huboError = true;
          linea("Some cleanup failed, reloading anyway: " + (err && err.message ? err.message : String(err)));
          console.warn("[f123] purge failsafe error:", err);
        } finally {
          // Recarga SIEMPRE se intenta, con o sin error arriba: quedarse pegado
          // en la pantalla del candado es peor que una recarga con limpieza
          // parcial. cache-bust por query string evita el disco-cache HTTP que
          // reload(true) ya no puede forzar en navegadores modernos.
          setTimeout(function () {
            try {
              // Discard only version-navigation latches; business state remains in place.
              sessionStorage.removeItem("f123_act_sola_pendiente");
              sessionStorage.removeItem("f123_autorecarga");
              sessionStorage.removeItem("f123_reload_al_entrar");
              var url = location.pathname + "?_purge=" + Date.now() + location.hash;
              window.__f123MarcarRecarga && window.__f123MarcarRecarga("purga-failsafe");
              location.replace(url);
            } catch (eNav) {
              try { location.reload(true); } catch (_) { try { location.reload(); } catch (__){ window.__f123PurgeEnCurso = false; _purgeBtn.disabled = false; } }
            }
          }, 900);
        }
      });
    }
  } catch (_) {}

  function pintarGateIdioma() {
    const tt = function (k, fb) { try { return window.t ? window.t(k, fb) : (fb || k); } catch (_) { return fb || k; } };
    try {
      const tag = document.getElementById("oc-gate-tagline");
      if (tag) tag.textContent = tt("auth.gate.tagline", "Stop guessing. Start seeing.");
      const sub = gate.querySelector(".sub");
      if (sub) sub.textContent = tt("auth.gate.subtitle", "Enter your 3-digit PIN");
      const borrar = document.getElementById("oc-borrar");
      if (borrar) borrar.textContent = tt("auth.gate.clear", "Clear");
      const summary=document.getElementById('oc-recovery-summary');
      if(summary)summary.textContent=tt('auth.gate.emergency','Emergency recovery');
      gate.querySelectorAll('.oc-gate-dashboard').forEach(link => {
        link.textContent=tt('auth.gate.dashboard','Dashboard');
      });
      const repair=document.getElementById('oc-purge-btn');
      if(repair && !repair.disabled)repair.textContent=tt('auth.gate.repair','Repair app loading');
      const help=document.getElementById('oc-purge-help');
      if(help)help.textContent=tt('auth.gate.repairHelp','Updates arrive automatically. Use this only if the app fails to open, with an internet connection. It repairs cached app files without deleting your notebook data.');
      const rec = document.getElementById("oc-recuperar");
      if (rec) rec.textContent = tt("auth.gate.forgot", "Forgot?");
      const join = document.getElementById("oc-unirse-equipo");
      if (join) join.textContent = tt("auth.gate.joinTeam", "Join a shared notebook");
      /* Textos marcados con data-i18n / data-i18n-html dentro del candado (pistas, enlace de precio). */
      try { if (window.OCI18n && window.OCI18n.applyStatic) window.OCI18n.applyStatic(gate); } catch (_) {}
    } catch (_) {}
  }
  try { window.addEventListener("oc-lang-change", pintarGateIdioma); } catch (_) {}
  pintarGateIdioma();
  /* BUG FIX (JFC 2026-09-03): el toggle EN/ES del candado se quedó roto. Sus
     botones se crean dentro del gate (dinámico) DESPUÉS de que corre el IIFE de
     index.html que ata los clicks, así que nunca recibían listener. Se ata aquí
     por delegación en el propio gate — funciona sin importar el orden de carga. */
  try {
    gate.addEventListener("click", function (e) {
      var b = e.target && e.target.closest ? e.target.closest(".oc-lang-btn") : null;
      if (b && b.dataset && b.dataset.lang && window.OCI18n && window.OCI18n.setLang) {
        window.OCI18n.setLang(b.dataset.lang);
      }
    });
  } catch (_) {}

  /* SIN FLASH DEL CANDADO TRAS RELOAD (JFC 2026-08-28). Si hay sesión activa
     guardada (sessionStorage f123_sesion), el gate se oculta YA, en cuanto se
     crea, para que el refresh forzado de versión aterrice directo en la UI
     interna y el candado no parpadee ni un instante. El auto-login de abajo
     completa la entrada cuando la migración de claves (listo) termina. */
  try {
    const _ses = JSON.parse(sessionStorage.getItem("f123_sesion") || "null");
    if (_ses && _ses.rol && !(_ses.rol === "demo" && dispositivoApropiado())) {
      gate.style.display = "none"; document.body.style.overflow = "";
    }
  } catch (_) {}

  /* Name this device NO va en el candado (JFC): va una sola vez, ya dentro
     de la app (header / Advanced). El markup y el bind del gate se retiraron. */

  /* Rotula el negocio al que se entra ANTES de teclear el PIN. Solo en un
     dispositivo ya activado/unido (dispositivoApropiado): en un dispositivo de
     muestra no hay negocio real y saldrian los PINs demo, no esto. El nombre
     sale de f123_owned.nombreNegocio, que queda guardado local tras el primer
     login (por eso funciona sin conexion). Fail-safe: cualquier fallo deja el
     banner oculto, nunca rompe el candado. */
  function pintarNegocioGate() {
    try {
      const el = document.getElementById("oc-gate-negocio");
      if (!el) return;
      const _esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      // C195 Safari: a burst of encrypted Sync3 merges must not rebuild a
      // visually identical PIN gate 100+ times while a user enters digits.
      const _pintar = (texto, licencia, sinSincronizar) => {
        const html = '<span style="font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink-soft,#5d5340);">'
          + _esc(window.t("auth.gate.enteringBiz")) + '</span><br><strong style="font-family:var(--font-display,serif);font-size:18px;">'
          + _esc(texto) + '</strong>'
          + (licencia ? _lic4Linea(licencia) : '')
          + (sinSincronizar ? '<div style="margin-top:6px;font-size:12px;color:var(--gold,#9c7a35);">'
            + _esc(window.t("sync.panel.joined", "Joined. This device is now syncing with the team."))
            + '</div>' : '');
        // Compare the source markup, not DOM innerHTML serialization (Safari normalizes entities).
        if (el._ocGateMarkup !== html) { el.innerHTML = html; el._ocGateMarkup = html; }
        if (el.style.display !== "block") el.style.display = "block";
      };
      /* LICENCIA A LA QUE UNO SE UNE, en el candado (JFC 2026-09-08, pedido de
         Belén: "que se vea a qué me estoy uniendo, así nadie se une a ciegas").
         Se muestran SOLO los últimos 4 caracteres — máxima privacidad, cero
         confusión. Es como el periscopio pero para el join: parte de cumplir la
         promesa de shared digital notebook. Alta legibilidad (tinta, no gris). */
      const _lic4Linea = (lic) => {
        const s = String(lic || "").replace(/\s+/g, "");
        if (s.length < 4) return "";
        return '<div style="margin-top:6px;font-size:13px;font-weight:700;letter-spacing:.06em;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;">'
          + _esc(window.t("auth.gate.license", "License")) + ' ••••' + _esc(s.slice(-4)) + '</div>';
      };
      /* RAMA TIENDA UNIDA (multi-tienda, JFC 2026-08-26). CRÍTICO: rotular la
         tienda ACTIVA, no la propia. Antes esta función leía SIEMPRE
         f123_owned.nombreNegocio (la tienda propia), así que al entrar a la
         tienda de otro equipo la pantalla seguía diciendo el nombre de la
         tienda propia — el bug exacto que reportó JFC ("sigue diciendo entering
         James Bond Store"). Ahora, si la tienda activa es una UNIDA, se muestra
         su nombre namespaceado; y si todavía no sincronizó (sin nombre), la cola
         de la licencia, para que igual sepas a qué equipo entras.
         El camino de la tienda PROPIA (abajo) queda idéntico a antes: cero
         cambio para el cliente en producción. */
      const T = window.OCTienda;
      if (T && T.esUnida && T.esUnida()) {
        let nom = (T.nombreActivo && T.nombreActivo().trim()) || "";
        // The UI store can hydrate after encrypted Yjs metadata. Display ONLY
        // the current fully recovered team's name; never use the own-sidecar name.
        if (!nom) try {
          const Y = window.OCYjs;
          const own = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
          const lic = T.licenciaActual && T.licenciaActual();
          if (lic && own.licenseCode === lic && Y && Y.roomId && Y.canal &&
              Y.canal.recuperando === false && Y.meta && typeof Y.meta.get === "function") {
            nom = String(Y.meta.get("nombreNegocio") || "").trim();
          }
        } catch (_) {}
        let sinSincronizar = false;
        if (!nom) {
          const lic = (T.licenciaActual && T.licenciaActual()) || "";
          nom = lic ? ("Team · ..." + String(lic).slice(-6)) : "";
          /* JFC 2026-08-28 (A2, "se pierde todo"): una tienda unida recién
             creada no tiene nombre ni datos hasta que el sync trae lo del
             equipo. Antes solo se veía el nombre/cola de licencia y, al entrar,
             la tienda parecía vacía (el usuario creía que perdió todo). Ahora se
             añade una nota clara de que está sincronizando. */
          sinSincronizar = true;
        }
        if (!nom) { el.style.display = "none"; return; }
        const licU = (T.licenciaActual && T.licenciaActual()) || "";
        _pintar(nom, licU, sinSincronizar);
        return;
      }
      /* RAMA TIENDA PROPIA (JFC 2026-08-26): SÍ mostrar el nombre de la tienda —
         uno debe saber siempre a qué cuaderno está entrando (best practice:
         "you are entering: X"). JFC lo pidió de vuelta explícitamente. */
      const owned = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      // The active notebook is authoritative. f123_owned can retain a previous
      // activation name while this notebook already has a newer synced name.
      let activo = (T && typeof T.nombreActivo === "function") ? String(T.nombreActivo() || "").trim() : "";
      // The installed PWA may have the same licensed notebook in its OWN slot
      // while the browser has it in JOINED. The name is the encrypted room's,
      // not the classification of this local device.
      if (!activo) try {
        const Y = window.OCYjs;
        const lic = T && T.licenciaActual && T.licenciaActual();
        if (lic && owned.licenseCode === lic && Y && Y.roomId && Y.canal &&
            Y.canal.recuperando === false && Y.meta && typeof Y.meta.get === "function")
          activo = String(Y.meta.get("nombreNegocio") || "").trim();
      } catch (_) {}
      const nombre = activo;
      if (!dispositivoApropiado() || !nombre) { el.style.display = "none"; return; }
      const licP = (owned && typeof owned.licenseCode === "string") ? owned.licenseCode : "";
      _pintar(nombre, licP, false);
    } catch (_) { try { const el = document.getElementById("oc-gate-negocio"); if (el) el.style.display = "none"; } catch (__) {} }
  }
  /* Pinta la versión REAL del shell técnico como etiqueta pública v0.7.08.
     Para detectar mezclas SW/HTML seguimos comparando IDs internos exactos. */
  function pintarBuildGate() {
    try {
      fetch("./version.json?ts=" + Date.now(), { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((vj) => {
        if (!vj) return;
        const el = document.getElementById("oc-gate-build");
        if (!el) return;
        const shellServidor = String(vj.shell || "");
        const versionVisible = function (id) {
          const m = /^f123-shell-v([1-9][0-9]*)$/.exec(String(id || ""));
          if (!m) return "";
          const n = Number(m[1]);
          if (n >= 1000 && n < 2000) return "v1.0." + (n - 1000);
          return n >= 100 && n < 1000
            ? "v0." + Math.floor(n / 100) + "." + String(n % 100).padStart(2, "0")
            : "v" + n;
        };
        const ver = String(vj.releaseName || versionVisible(shellServidor) || "");
        const normal = function () {
          el.style.color = "";
          try { el.style.removeProperty("-webkit-text-fill-color"); } catch (_) {}
          el.textContent = ver || versionVisible(shellServidor);
        };
        /* The active Service Worker knows its shell. CacheStorage can contain
           both old and newly downloaded shells; its last key is not evidence
           of which worker controls this page. Ask the controller directly. */
        const sw = navigator.serviceWorker;
        if (!sw || !sw.controller) { normal(); return; }
        let responded = false;
        const onShell = function (event) {
          if (!event.data || event.data.tipo !== "shell-actual" || responded) return;
          responded = true;
          clearTimeout(timeout);
          sw.removeEventListener("message", onShell);
          const activa = String(event.data.shell || "");
          if (activa && shellServidor && activa !== shellServidor) {
            const activaPublica = versionVisible(activa) || "versión anterior";
            el.style.opacity = "1";
            el.style.color = "#E8365D";
            try { el.style.setProperty("-webkit-text-fill-color", "#E8365D", "important"); } catch (_) {}
            el.textContent = activaPublica + " — actualización automática pendiente (última: " + (ver || versionVisible(shellServidor)) + ").";
          } else {
            normal();
          }
        };
        sw.addEventListener("message", onShell);
        const timeout = setTimeout(function () {
          if (responded) return;
          responded = true;
          sw.removeEventListener("message", onShell);
          el.textContent = (ver ? (ver + " · ") : "") + "versión instalada sin verificar";
        }, 2000);
        try { sw.controller.postMessage({ tipo: "que-shell" }); }
        catch (_) { clearTimeout(timeout); sw.removeEventListener("message", onShell); normal(); }
      }).catch(() => {});
    } catch (_) {}
  }
  pintarBuildGate();
  // E2: the controlling worker can change WITHOUT a page reload. Recheck the
  // authoritative shell after both activation and its broadcast. Do not offer
  // cache purge or disturb the PIN currently being entered.
  try {
    var swBuildGate = navigator.serviceWorker;
    if (swBuildGate) {
      swBuildGate.addEventListener("controllerchange", pintarBuildGate);
      swBuildGate.addEventListener("message", function (e) {
        if (e && e.data && e.data.tipo === "shell-actualizado") pintarBuildGate();
      });
    }
  } catch (_) {}
  pintarNegocioGate();
  /* REPINTAR EL CANDADO CUANDO EL NOMBRE DE LA TIENDA LLEGA POR SYNC (JFC
     2026-08-27: "tampoco viajaba a la página del PIN, no sabes a dónde te unes").
     Al unirse a un equipo, el nombre del negocio llega DESPUÉS (cuando sincroniza);
     mock-backend emite oc-negocio-actualizado y aquí el candado pasa de "Team ·
     …licencia" a mostrar el nombre real ("idiomARTE") sin recargar. */
  try { window.addEventListener("oc-negocio-actualizado", function () { try { pintarNegocioGate(); } catch (_) {} }); } catch (_) {}
  // A store reload or cross-tab merge may hydrate the canonical shop name without
  // emitting oc-negocio-actualizado; repaint the PIN label from the active notebook.
  try { window.addEventListener("oc-sync-merge", function () { try { pintarNegocioGate(); } catch (_) {} }); } catch (_) {}
  // v769: the same merge event also checks a PIN typed before the device was ready (see pinEnEspera below validar).
  try { window.addEventListener("oc-sync-merge", function () { try { revisarPinEnEspera(); } catch (_) {} }); } catch (_) {}

  let teclado = null;
  let intervaloCountdown = null;
  async function validarDesdeTeclado(code) {
    const pad = $("oc-pad"), msg = $("oc-msg");
    if (pad.getAttribute("aria-busy") === "true") return;
    const checking = window.OCI18n?.locale?.().startsWith("es") ? "Verificando PIN…" : "Checking PIN…";
    const previousColor = msg.style.color;
    pad.setAttribute("aria-busy", "true");
    msg.style.color = "var(--ink,#0F1923)";
    msg.textContent = checking;
    try {
      return await validar(code);
    } finally {
      pad.removeAttribute("aria-busy");
      if (msg.textContent === checking) {
        msg.textContent = "";
        msg.style.color = previousColor;
      }
    }
  }
  function nuevoTeclado() {
    clearInterval(intervaloCountdown);
    const restante = msRestantesBloqueo();
    if (restante > 0) return mostrarBloqueo(restante);
    // Re-monta el teclado (re-baraja emojis) cada vez que aparece el candado.
    $("oc-pad").style.display = "";
    teclado = montarTeclado($("oc-pad"), $("oc-slots"), validarDesdeTeclado);
    $("oc-borrar").disabled = false;
  }
  // Reemplaza el teclado por una cuenta regresiva. No hay botón para saltarla:
  // la única salida es que el tiempo real transcurra (ver nota arriba).
  function mostrarBloqueo(msRestantes) {
    $("oc-pad").style.display = "none";
    $("oc-borrar").disabled = true;
    const pintar = () => {
      const restante = msRestantesBloqueo();
      if (restante <= 0) { clearInterval(intervaloCountdown); nuevoTeclado(); return; }
      $("oc-msg").style.color = "var(--rojo,#a3392a)";
      $("oc-msg").textContent = window.tf("auth.gate.tooManyAttempts", {s: Math.ceil(restante / 1000)});
    };
    pintar();
    intervaloCountdown = setInterval(pintar, 1000);
  }
  function $(id) { return document.getElementById(id); }

  function error(txt) {
    $("oc-msg").style.color = "var(--rojo,#a3392a)";
    $("oc-msg").textContent = txt;
    gate.classList.add("err");
    setTimeout(() => gate.classList.remove("err"), 400);
    nuevoTeclado(); // limpia y re-baraja (o muestra el bloqueo, si ya se cumplió)
  }
  async function alinearYEntrar(code, rolEntrada) {
    try {
      if (window.OCSecure && window.OCSecure.recordarPinQueAbre) {
        if (rolEntrada === "dueno" || rolEntrada === "empleado" || rolEntrada === "contador") {
          window.OCSecure.recordarPinQueAbre(code, rolEntrada);
        }
      }
      // Authentication is read-only: do not re-hash or mutate the owner's PIN
      // on every login. PIN changes belong exclusively to Advanced/Team.
      // In particular, a verified team PIN must never replace the PWA's
      // existing local owner verifier.
    } catch (_) {}
    return entrar(rolEntrada);
  }
  // A configured license has a single Owner PIN revision on the license Worker.
  // No central result may change notebook quantities or local credentials.
  async function verificarPinOwnerCentral(code, esPinLocalDueno) {
    let owned,lic;
    try {
      owned=JSON.parse(localStorage.getItem("f123_owned")||"null")||{};
      lic=String(owned.licenseCode||"").trim().toUpperCase();
      const active=window.OCTienda&&window.OCTienda.licenciaActual&&
        String(window.OCTienda.licenciaActual()||"").trim().toUpperCase();
      // Synthetic/offline fixture hosts have no registered Worker identity.
      // They must keep testing the existing local credential path.
      if(/^localhost$|^127\.0\.0\.1$|^fixture\.invalid$/.test(location.hostname))return "unconfigured";
      // v754 (JFC 12 nov): an incomplete local identity cannot be checked centrally, so the device's own saved PIN
      // decides ("unavailable", as with no network). Only the Worker's explicit mismatch (404 below) blocks the Owner.
      if(!/^F123-[A-Z0-9*~$=-]{8,34}$/.test(lic)||!owned.instanceId||
         (active && active!==lic)) return "unavailable";
      // v754: no network (or heartbeat breaker open) gives the same "unavailable" as a failed fetch, without the 2.4 s wait.
      // C220 (JFC 22 nov 2026, LORD + 555 fallo en un aparato): typing the PIN is a user action; the heartbeat breaker must
      // never skip the central PIN check (it left the Owner on the old "PINs not synchronized" path).
      if(typeof navigator!=="undefined"&&navigator.onLine===false)return "unavailable";
      const url=OC_WORKER_URL; // PINs must never be sent to a localStorage-controlled origin.
      const endpoint=new URL(url);if(endpoint.protocol!=="https:"||endpoint.hostname!=="friendly123-licencias.jfcarpio.workers.dev")return "unavailable";
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000); // C220: 2.4 s was too short on slow LatAm networks
      try {
        const response=await fetch(endpoint.origin+"/pin/verify",{
          method:"POST",mode:"cors",cache:"no-store",signal:controller.signal,
          headers:{"Content-Type":"application/json"},
          // pinTs only for this device's own Owner PIN: a typed foreign PIN can never claim to be the most recent change.
          body:JSON.stringify({licenseCode:lic,instanceId:owned.instanceId,pin:String(code),
            pinTs:esPinLocalDueno&&window.OCSecure&&window.OCSecure.ownerPinTs?(Number(window.OCSecure.ownerPinTs())||0):0})
        });
        if(response.status===200){
          const data=await response.json();
          if(data.ok===true&&Number.isSafeInteger(data.revision)&&data.revision>0){
            // Central verification is authoritative. Adopt its PIN locally
            // through the existing durable Owner rotation intent; replay into
            // Yjs is handled separately when the encrypted channel is ready.
            if(window.OCSecure && window.OCSecure.adoptarPinOwnerCentralVerificado){
              try{await window.OCSecure.adoptarPinOwnerCentralVerificado(String(code),data.revision,lic)}catch(_){}
            }
            try{localStorage.setItem("f123_pin_central_seen:"+lic,JSON.stringify({revision:data.revision,at:Date.now()}))}catch(_){}
            return "owner";
          }
          return "unavailable";
        }
        if(response.status===401)return "wrong";
        if(response.status===429)return "locked";
        // Only the PIN authority's explicit mismatch blocks the Owner; a generic 404 means the route is not deployed.
        if(response.status===404){let d=null;try{d=await response.json()}catch(_){}return d&&d.reason==="license-instance-mismatch"?"unavailable-identity":"unconfigured";}
        if(response.status===409)return "unconfigured";
        return "unavailable";
      }finally{clearTimeout(timer)}
    }catch(_){return "unavailable"}
  }
  // A deliberate Owner rotation first commits a CAS revision to the
  // license authority. Login merely verifies; it can never rotate on its own.
  async function rotarPinOwnerCentral(oldPin,newPin){
    let own;try{own=JSON.parse(localStorage.getItem("f123_owned")||"null")||{}}catch(_){return {ok:false,reason:"identity-unavailable"}}
    const lic=String(own.licenseCode||"").trim().toUpperCase();
    const instanceId=own.instanceId;
    if(/^localhost$|^127\.0\.0\.1$|^fixture\.invalid$/.test(location.hostname))return {ok:true,unconfigured:true};
    if(!/^F123-[A-Z0-9*~$=-]{8,34}$/.test(lic)||!instanceId)return {ok:false,reason:"identity-unavailable"};
    const raw=OC_WORKER_URL; // pin secret cannot go to a user-overridden URL.
    let endpoint;try{endpoint=new URL(raw)}catch(_){return {ok:false,reason:"network-unavailable"}}
    if(endpoint.protocol!=="https:"||endpoint.hostname!=="friendly123-licencias.jfcarpio.workers.dev")return {ok:false,reason:"network-unavailable"};
    // Clients already in production must retain their local Owner PIN editing
    // until this exact license has actually adopted a central authority.
    // Once a central revision was seen, outages never authorize a rollback.
    const centralSeen=()=>{
      try {
        const v=JSON.parse(localStorage.getItem("f123_pin_central_seen:"+lic)||"null");
        return !!(v&&Number.isSafeInteger(v.revision)&&v.revision>0);
      }catch(_){return false}
    };
    const legacyWhenUnprovisioned=()=>centralSeen()
      ? {ok:false,reason:"central-authority-unavailable"}
      : {ok:true,unconfigured:true};
    const params={licenseCode:lic,instanceId,pin:String(oldPin)};
    const rotCtrl=typeof AbortController==="function"?new AbortController():null;
    const rotTimer=typeof setTimeout==="function"?setTimeout(()=>{try{rotCtrl&&rotCtrl.abort();}catch(_){}},8000):null;
    try{
      const check=await fetch(endpoint.origin+"/pin/verify",{method:"POST",cache:"no-store",signal:rotCtrl?rotCtrl.signal:undefined,headers:{"Content-Type":"application/json"},body:JSON.stringify(params)});
      if(check.status===409||check.status===503)return legacyWhenUnprovisioned();
      // v651: same reading as login. A 404 without this reason means the central route is not deployed, not a wrong PIN.
      if(check.status===404){let d=null;try{d=await check.json()}catch(_){}return d&&d.reason==="license-instance-mismatch"?{ok:false,reason:"identity-unavailable"}:legacyWhenUnprovisioned();}
      if(!check.ok)return {ok:false,reason:"current-pin-rejected"};
      const current=await check.json();
      if(!current.ok||!Number.isSafeInteger(current.revision))return {ok:false,reason:"revision-unavailable"};
      const response=await fetch(endpoint.origin+"/pin/rotate",{method:"POST",cache:"no-store",signal:rotCtrl?rotCtrl.signal:undefined,headers:{"Content-Type":"application/json"},body:JSON.stringify({...params,newPin:String(newPin),expectedRevision:current.revision})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.ok!==true)return {ok:false,reason:response.status===409?"revision-conflict":"central-update-failed"};
      try{localStorage.setItem("f123_pin_central_seen:"+lic,JSON.stringify({revision:result.revision,at:Date.now()}))}catch(_){}
      return {ok:true,revision:result.revision};
    }catch(_){return legacyWhenUnprovisioned()}finally{if(rotTimer!=null&&typeof clearTimeout==="function")clearTimeout(rotTimer);}
  }
  window.F123CentralPin={verificar:verificarPinOwnerCentral,rotar:rotarPinOwnerCentral};
  // PHASE 1: one reported local Owner credential per device per day.
  // Reports do not modify or revoke any credential, and the server stores a
  // peppered digest only. All devices remain on local PIN until JFC activates.
  function registrarPinOwnerExistente(pin){
    try{
      if(/^localhost$|^127\.0\.0\.1$|^fixture\.invalid$/.test(location.hostname))return;
      const own=JSON.parse(localStorage.getItem("f123_owned")||"null")||{};
      const lic=String(own.licenseCode||"").trim().toUpperCase(),id=String(own.instanceId||"");
      if(!/^F123-[A-Z0-9*~$=-]{8,34}$/.test(lic)||!/^[a-zA-Z0-9_-]{6,120}$/.test(id))return;
      // Fase 1: a failed upload must NOT pretend this device has reported.
      // Existing legacy marker records attempts, not confirmed reports.
      const marker="f123_pin_census:"+lic+":"+id;
      const now=Date.now();
      const lastSuccess=Number(localStorage.getItem(marker+":ok")||0);
      const lastAttempt=Number(localStorage.getItem(marker)||0);
      // v654 transition (JFC 2026-11-03): the report carries the time of this device's last explicit Owner PIN change by
      // owner/admin, so the license authority can seal the most recent one. A newer change bypasses the throttles once.
      let pinTs=0;try{pinTs=Number(window.OCSecure.ownerPinTs())||0}catch(_){}
      const mismoTs=(localStorage.getItem(marker+":ts")||"0")===String(pinTs);
      if(mismoTs&&lastSuccess>0&&now>=lastSuccess&&now-lastSuccess<86400000)return;
      // Max one failed attempt per six hours, even if login is repeated.
      // This avoids quota storms and still lets an outage recover without
      // leaving a customer's prior PIN unreported for a whole day.
      if(mismoTs&&lastAttempt>0&&now>=lastAttempt&&now-lastAttempt<21600000)return;
      const dest=new URL(OC_WORKER_URL);
      if(dest.protocol!=="https:"||dest.hostname!=="friendly123-licencias.jfcarpio.workers.dev")return;
      try{localStorage.setItem(marker,String(now));localStorage.setItem(marker+":ts",String(pinTs))}catch(_){}
      const controller=new AbortController(),t=setTimeout(()=>controller.abort(),2000);
      fetch(dest.origin+"/pin/report",{
        method:"POST",mode:"cors",cache:"no-store",credentials:"omit",
        redirect:"error",referrerPolicy:"no-referrer",signal:controller.signal,
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({licenseCode:lic,instanceId:id,pin:String(pin),pinTs})
      }).then(async r=>{
        if(!r.ok)return;
        const data=await r.json().catch(()=>null);
        if(data&&data.ok===true)try{localStorage.setItem(marker+":ok",String(Date.now()))}catch(_){}
      },()=>{}).finally(()=>clearTimeout(t));
    }catch(_){}
  }

  /* ===== v769 · PIN TECLEADO ANTES DE QUE EL APARATO ESTE LISTO (JFC 13 nov 2026) =====
     Medido en la tienda real (app publicada, aparato nuevo): el PIN tecleado mientras la sala cifrada aun no habia
     traido los PINs del equipo caia en la rama "Your store's name and team PINs have not finished synchronizing" y se
     DESCARTABA: no se encolaba ni se reintentaba, y el usuario tenia que volver a teclearlo sin saber cuando.
     Ahora ese codigo queda en pinEnEspera (SOLO en memoria de esta pagina: nunca localStorage/IDB/sessionStorage)
     y se valida UNA vez, solo, cuando Y.canal.accesoListo() es true (la misma prueba de v753/v764).
     Reglas (no cambiar sin JFC):
       - El reintento pasa por validar() entera: central, 789 en tienda unida, PIN obsoleto con cambio pendiente,
         aparato sin credencial y bloqueo por intentos siguen igual. Un PIN incorrecto se cuenta igual que si se tecleara.
       - Una sola llamada: si el reintento vuelve a caer en "no listo", NO se reencola (sin bucles ni llamadas extra
         al Worker de licencias).
       - Un PIN nuevo tecleado reemplaza al que esperaba. Tope 10 min; se suelta al entrar, al ocultarse el candado
         o al vencer.
       - Solo se reintenta con el teclado vacio y visible (no borra digitos que alguien esta tecleando, no corre
         durante la cuenta regresiva de bloqueo) y tras 1 s seguido de "listo", para que las credenciales de la sala
         (crypto-store instalarCredencialesDesdeSala, asincrono tras el merge) alcancen a guardarse.
       - Sin texto nuevo: solo los mensajes existentes.
     PARA REVERTIR: quitar este bloque, el escucha oc-sync-merge de revisarPinEnEspera y el parametro esReintento. */
  const PIN_ESPERA_MAX_MS = 600000, PIN_ESPERA_ASENTADO_MS = 1000;
  let pinEnEspera = null, pinEsperaHasta = 0, pinEsperaListoDesde = 0, pinEsperaTimer = null;
  // Same readiness proof as the 789 branch (v764) and crypto-store instalarCredencialesDesdeSala (v753).
  function canalAccesoListo(Y) {
    return !!(Y && Y.canal && (typeof Y.canal.accesoListo === "function" ? Y.canal.accesoListo() : Y.canal.recuperando === false));
  }
  function soltarPinEnEspera() {
    pinEnEspera = null; pinEsperaListoDesde = 0;
    if (pinEsperaTimer) { clearInterval(pinEsperaTimer); pinEsperaTimer = null; }
  }
  function guardarPinEnEspera(code) {
    pinEnEspera = String(code); pinEsperaHasta = Date.now() + PIN_ESPERA_MAX_MS; pinEsperaListoDesde = 0;
    if (!pinEsperaTimer) pinEsperaTimer = setInterval(revisarPinEnEspera, 1000); // local check only: no network
  }
  function revisarPinEnEspera() {
    if (!pinEnEspera || rol || Date.now() > pinEsperaHasta || !gate.isConnected || gate.style.display === "none") return soltarPinEnEspera();
    const pad = $("oc-pad"), st = pad && pad._ocTeclado;
    if (!canalAccesoListo(window.OCYjs) || !pad || pad.style.display === "none" || (st && st.entrada().length)) { pinEsperaListoDesde = 0; return; }
    const ahora = Date.now();
    if (!pinEsperaListoDesde) { pinEsperaListoDesde = ahora; return; }
    if (ahora - pinEsperaListoDesde < PIN_ESPERA_ASENTADO_MS) return;
    const code = pinEnEspera;
    soltarPinEnEspera();
    Promise.resolve().then(function () { return validar(code, true); }).catch(function () {});
  }

  async function validar(code, esReintento) {
    if (!esReintento) soltarPinEnEspera(); // v769: a newly typed PIN replaces the waiting one
    await listo;
    if (code === ACTIVATION_PIN && !dispositivoApropiado()) { registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {} if (teclado) teclado.reset(); return iniciarActivacion(); } // keypad must be empty when the customer returns from the chooser
    /* identificarPin ANTES de verificarOwner/Empleado (esos suman fallos
       al candado). Un PIN bueno no puede quedar fuera por el XOR viejo. */
    const rolHash = (window.OCSecure.identificarPin) ? await window.OCSecure.identificarPin(code) : null;
    // Central decision supersedes stale per-browser Owner PINs when reachable.
    // Never allow central rejection to become a staff/artist PIN bypass.
    const central=(rolHash==="dueno"||!rolHash) && dispositivoApropiado()
      ? await verificarPinOwnerCentral(code, rolHash==="dueno") : "unconfigured";
    if(central==="owner"){registrarExito();try{window.OCSecure.limpiarLockouts&&window.OCSecure.limpiarLockouts()}catch(_){}return alinearYEntrar(code,"dueno")}
    if(central==="wrong"&&rolHash==="dueno"){
      error("Este PIN Owner fue reemplazado en el panel JFC. Usa el PIN central vigente.");
      return;
    }
    if(central==="locked"){error("Acceso Owner bloqueado temporalmente por seguridad.");return}
    if(central==="unavailable-identity"&&rolHash==="dueno"){
      error("La identidad de la licencia no coincide con el registro central. Recupera la licencia desde el panel.");return;
    }
    // Sync4 C17: resolve Admin/Employee PIN centrally via JFC panel (/team/verify) so
    // brand-new or linked devices unlock immediately without waiting on legacy Sync3.
    window.__f123CentralTeamPrincipal = null;
    if ((!rolHash || rolHash === "empleado" || rolHash === "admin") && dispositivoApropiado() && central !== "owner" &&
        !/^localhost$|^127.0.0.1$|^fixture.invalid$/.test(location.hostname) &&
        !(typeof navigator !== "undefined" && navigator.onLine === false)) { // C220: breaker never skips a typed PIN
      try {
        const ownC17 = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
        const licC17 = String(ownC17.licenseCode || "").trim().toUpperCase();
        const instC17 = String(ownC17.instanceId || "").trim();
        const epC17 = new URL(OC_WORKER_URL);
        if (/^F123-[A-Z0-9*~$=-]{8,34}$/.test(licC17) && instC17 &&
            epC17.protocol === "https:" && epC17.hostname === "friendly123-licencias.jfcarpio.workers.dev") {
          const ctrlC17 = new AbortController(), tC17 = setTimeout(() => ctrlC17.abort(), 2400);
          try {
            const rTeam = await fetch(epC17.origin + "/team/verify", {
              method: "POST", mode: "cors", cache: "no-store", signal: ctrlC17.signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ licenseCode: licC17, instanceId: instC17, pin: String(code) })
            });
            // C220: a 429 from the shared team bucket must not lock out a PIN this device already knows; fall through to the local check.
            if (rTeam && rTeam.status === 429 && !rolHash) { error("Acceso bloqueado temporalmente por seguridad."); return; }
            const dTeam = rTeam ? await rTeam.json().catch(() => null) : null;
            if (rTeam && rTeam.status === 403 && dTeam && dTeam.reason === "team-not-verified" &&
                (rolHash === "admin" || rolHash === "empleado")) {
              error("Este PIN de equipo fue reemplazado o desactivado en el panel JFC.");
              return;
            }
            if (dTeam && dTeam.ok === true && dTeam.principal &&
                (dTeam.principal.role === "admin" || dTeam.principal.role === "empleado")) {
              window.__f123CentralTeamPrincipal = Object.freeze({
                subject: dTeam.principal.subject,
                role: dTeam.principal.role,
                roleRevision: dTeam.principal.roleRevision,
                pin: String(code)
              });
              registrarExito();
              try { window.OCSecure.limpiarLockouts && window.OCSecure.limpiarLockouts(); } catch (_) {}
              return alinearYEntrar(code, dTeam.principal.role);
            }
          } finally { clearTimeout(tC17); }
        }
      } catch (_) {}
    }
    /* v660 (critic A #3, 2026-11-04; JFC: no customer loses access, local-first): with no network the Owner enters with
       the PIN this device holds. Once a central revision was seen, that local Owner PIN is the one the central authority
       last confirmed and adopted here (adoptarPinOwnerCentralVerificado), so an outage never locks the owner out.
       Rotation still needs the central authority (rotarPinOwnerCentral keeps "central-authority-unavailable"). */
    /* JFC 2026-11-03: "LA GENTE YA TIENE SUS PIN, NO LES PUEDES IMPONER COSAS". On a device joined to an existing store, the factory
       789 never opens it as Owner: people keep their own PIN. It opens only if the store itself says its Owner PIN is 789.
       Creating a new store with 789 is not affected. */
    let _aparatoUnido = joinPendienteVivo();
    try {
      const _licU = String((JSON.parse(localStorage.getItem("f123_owned") || "{}") || {}).licenseCode || "").trim().toUpperCase();
      _aparatoUnido = _aparatoUnido || (!!_licU && localStorage.getItem("f123_aparato_unido") === _licU) || !!(window.OCTienda && window.OCTienda.esUnida && window.OCTienda.esUnida());
    } catch (_) {}
    /* v654 (OpenCode audit 2026-11-03): devices that joined BEFORE v654 carry no join flag, so on ANY device the store's own
       Owner PIN, once known, beats the factory 789. Mock-backend adopts that PIN locally when it arrives (aplicar remoto). */
    if (rolHash === "dueno" && code === ACTIVATION_PIN && central !== "owner") {
      const Ya = window.OCYjs, equipoA = Ya && Ya.meta && typeof Ya.meta.get === "function" ? Ya.meta.get("pinsRol") : null;
      if (equipoA && equipoA.owner && equipoA.owner !== ACTIVATION_PIN) {
        error("Your store's name and team PINs have not finished synchronizing. No incorrect PIN attempt has been recorded.");
        return;
      }
    }
    if (rolHash === "dueno" && code === ACTIVATION_PIN && central !== "owner" && _aparatoUnido) {
      const Y = window.OCYjs, equipo = Y && Y.meta && typeof Y.meta.get === "function" ? Y.meta.get("pinsRol") : null;
      /* v654 (audit 2026-11-03): recovery finishing is NOT proof of the store PIN. Only the store's own pinsRol.owner === 789,
         or the photo flag, may open a joined device with 789. Without either, the device waits for its store's PIN. */
      let tiendaDice789 = false;
      try {
        const lic = String((JSON.parse(localStorage.getItem("f123_owned") || "{}") || {}).licenseCode || "").trim().toUpperCase();
        tiendaDice789 = !!lic && localStorage.getItem("f123_pin_tienda_789") === lic; // a flag from another license never counts
      } catch (_) {}
      const tiendaEs789 = !!(equipo && equipo.owner === ACTIVATION_PIN);
      /* JFC 2026-11-03: «789 ... sirva como universal o fallback, pero NO puede ser un breach ... lo que pusieron eso se queda».
         Fallback: no own PIN anywhere (none in this store's data after recovery finished, and the license authority answered
         "unconfigured": nothing sealed and no device ever reported one) -> 789 opens. Any own PIN -> central says "wrong" above. */
      /* v764 (QA limpia2): a parent no device holds kept "recuperando" forever. Same proof as v753 credentials:
         relay HEAD read and no pending struct writing PIN/role metadata (canal.accesoListo includes recuperando===false). */
      const sinPinPropio = !(equipo && equipo.owner) && central === "unconfigured" && !!(Y && Y.canal &&
        (typeof Y.canal.accesoListo === "function" ? Y.canal.accesoListo() : Y.canal.recuperando === false));
      if (!(tiendaEs789 || (tiendaDice789 && !(equipo && equipo.owner)) || sinPinPropio)) {
        error("Your store's name and team PINs have not finished synchronizing. No incorrect PIN attempt has been recorded.");
        return;
      }
    }
    // The factory 789 is never reported as a store's central Owner PIN (it would then open that store anywhere).
    if (rolHash === "dueno") { if (central === "unconfigured" && code !== ACTIVATION_PIN) registrarPinOwnerExistente(code); registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {} return alinearYEntrar(code, "dueno"); }
    if (rolHash === "empleado") {
      registrarExito();
      try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {}
      try {
        const uNom = await verificarUsuarioNombrado(code);
        if (uNom && uNom.rol === "admin") {
          // JFC 2026-11-03: stores may be used only through admins for weeks; an admin login also reports this
          // device's own Owner PIN (never 456/789) so the license authority can absorb the most recent one.
          try { const own = window.OCSecure && window.OCSecure.leerPinsVisibles && String((window.OCSecure.leerPinsVisibles() || {}).owner || "");
            if (/^\d{3}$/.test(own) && own !== ACTIVATION_PIN && own !== DEMO_PIN && dispositivoApropiado()) registrarPinOwnerExistente(own); } catch (_) {}
        }
        if (uNom) { window.OCCurrentUser = uNom; return alinearYEntrar(code, uNom.rol === "admin" ? "admin" : "empleado"); }
      } catch (_) {}
      return alinearYEntrar(code, "empleado");
    }
    if (rolHash === "contador") { registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {} return alinearYEntrar(code, "contador"); }
    if (code === DEMO_PIN && !dispositivoApropiado()) { registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {} return entrar("demo"); }
    if (code === DEMO_PIN && dispositivoApropiado()) {
      // 456 must never unlock real customer data or consume a lockout attempt.
      error("PIN 456 is for an unlicensed demo, not an existing store. This device is linked to a business; its team PINs are recovered from that business.");
      return;
    }
    const uNombrado = await verificarUsuarioNombrado(code);
    if (uNombrado) { window.OCCurrentUser = uNombrado; registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {} return alinearYEntrar(code, uNombrado.rol === "admin" ? "admin" : "empleado"); }
    /* ARTISTA (benchmark #6, JFC 2026-09-24). Va al final a proposito: un PIN
       integrado o de equipo gana siempre. Si el PIN de artista choca con otro
       (p. ej. llego asi por sync), el backend responde conflicto y NO se abre
       nada: falla cerrado. El artista entra con rol propio "artista", nunca
       como empleado; la compuerta deny-by-default vive en mock-backend.js. */
    const art = await verificarArtista(code);
    if (art && art.conflicto) { error(window.t ? window.t("artist.gate.conflict") : "This artist PIN clashes with another PIN. Ask the owner to change it."); return; }
    if (art && art.id) {
      window.OCCurrentUser = null;
      window.OCCurrentArtista = { id: art.id, nombre: art.nombre };
      try { sessionStorage.setItem("f123_sesion_artista", JSON.stringify(window.OCCurrentArtista)); } catch (_) {}
      registrarExito(); try { if (window.OCSecure.limpiarLockouts) window.OCSecure.limpiarLockouts(); } catch (_) {}
      return entrar("artista");
    }
    // A newly joined notebook with no verified owner credentials cannot
    // classify an entered PIN as wrong. Avoid lockouts while encrypted replay
    // is incomplete or the team's PIN metadata has not arrived.
    try {
      const T = window.OCTienda, Y = window.OCYjs;
      if (T && T.esUnida && (T.esUnida() || joinPendienteVivo())) {
        const team = Y && Y.meta && typeof Y.meta.get === "function" ? Y.meta.get("pinsRol") : null;
        const owner = String((team && team.owner) || "");
        /* v769: readiness uses canalAccesoListo (v753/v764: HEAD read + no pending struct writing PIN/role metadata),
           like the 789 branch above. Before, recuperando!==false kept a store whose history has a parent no device holds
           (v762) here forever: its wrong PINs were never counted and a waiting PIN could never be retried. */
        if (!Y || !Y.roomId || !Y.canal || !canalAccesoListo(Y) ||
            !/^\d{3}$/.test(owner) || owner === "456" || owner === "789") {
          // v769: keep the typed code in memory and validate it once when the device is ready (never re-queued by the retry).
          if (!esReintento) guardarPinEnEspera(code);
          error("Your store's name and team PINs have not finished synchronizing. No incorrect PIN attempt has been recorded.");
          return;
        }
      }
    } catch (_) {
      error("Team credential status is unavailable. No incorrect PIN attempt has been recorded.");
      return;
    }
    // A licensed browser with no local verifier has not proven an incorrect PIN:
    // it may not have completed authenticated notebook credential recovery.
    // Do not consume lockout attempts for an unavailable credential store.
    // Never grant access here; only the existing recovery flow may restore it.
    if (dispositivoApropiado() && window.OCSecure.estadoSecreto &&
        window.OCSecure.estadoSecreto() === "vacio") {
      error("This browser has no saved PIN credentials for this business. Use the existing recovery or join flow; your PIN has not been rejected.");
      return;
    }
    const sb = window.OCSecure.segundosBloqueo ? (window.OCSecure.segundosBloqueo("login") || 0) : 0;
    if (sb > 0) { error(window.tf("auth.gate.tooManyAttemptsRetry", {s: sb})); return; }
    registrarFallo();
    try { if (window.OCSecure.anotarFalloLogin) window.OCSecure.anotarFalloLogin(); } catch (_) {}
    const restante = msRestantesBloqueo();
    // REGLA DURA (JFC 2026-07-29, tras un papelon en vivo con un prospecto:
    // "no puedo arriesgarme a que la app no se vea porque algo paso con los
    // PINs, eso NO debe pasar"): en un dispositivo NUNCA activado, un PIN que
    // no coincide con nada NUNCA deja la pantalla trabada — cae directo a
    // demo. Es seguro porque un dispositivo sin activar YA esta mostrando
    // datos de muestra genericos, nunca datos reales de un negocio.
    //
    // En un dispositivo YA activado esto NO puede hacer lo mismo: "demo" no
    // es un set de datos separado, es el MISMO localStorage real con acceso
    // nivel-dueño (ver mas abajo, esDemo() solo oculta un par de botones de
    // UI). Caer a demo ahi seria exactamente el backdoor que el codigo ya
    // bloqueaba antes ("cualquiera que teclee 456 veria los datos reales").
    // Por eso en un dispositivo activado se mantiene el error + reintento,
    // pero con el camino de recuperacion siempre visible (mas abajo).
    if (!dispositivoApropiado()) {
      registrarExito();
      entrar("demo");
      mostrarAvisoCaidaDemo();
      return;
    }
    if (restante > 0) { error(window.tf("auth.gate.tooManyAttempts", {s: Math.ceil(restante / 1000)})); return; }
    // Guard G2 (JFC 2026-08-04): si el secreto está corrupto (no vacío, sino
    // ILEGIBLE), NINGÚN PIN va a funcionar jamás, y sin esto el dueño vería
    // "Clave incorrecta" para siempre sin ninguna pista de que el problema
    // no es que se equivocó de número.
    if (window.OCSecure.estadoSecreto && window.OCSecure.estadoSecreto() === "corrupto") {
      error(window.t("auth.gate.secretCorrupted"));
      return;
    }
    const nFallos = leerIntentos().fallos;
    if (nFallos >= 2) { error(window.t("auth.gate.wrongPin") + " " + window.t("auth.gate.forgotHint")); return; }
    error(window.t("auth.gate.wrongPin"));
  }
  function joinPendienteVivo() {
    try {
      const j = JSON.parse(localStorage.getItem("f123_join_pending_v1") || "null"), o = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
      return !!(j && j.instanceId && j.instanceId === o.instanceId && j.licenseCode === o.licenseCode);
    } catch (_) { return false; }
  }
  // Aviso post-caida-a-demo: nunca deja al usuario preguntandose por que ve
  // datos de muestra en vez de esperar una pantalla de error. Reutiliza el
  // toast de auth (mismo mecanismo visual que el resto del gate).
  function mostrarAvisoCaidaDemo() {
    try {
      const existente = document.getElementById("oc-aviso-demo-fallback");
      if (existente) existente.remove();
      const t = document.createElement("div");
      t.id = "oc-aviso-demo-fallback";
      t.style.cssText = "position:fixed;left:16px;right:16px;top:calc(env(safe-area-inset-top,0px) + 12px);z-index:10005;"
        + "background:#1c3049;color:#F8F9FB;padding:12px 14px;border-radius:8px;font-size:14px;"
        + "box-shadow:0 6px 20px rgba(0,0,0,.35);display:flex;align-items:center;gap:10px;max-width:480px;margin:0 auto;";
      // BUG FIJADO (JFC 2026-08-19, caza de produccion): el aviso estaba en
      // espanol dentro de una app cuyo idioma default es ingles. En modo EN
      // el usuario veia castellano puro.
      var _es_a = (function(){try{return window.OCI18n&&window.OCI18n.getLang()==="es";}catch(_){return false;}})();
      t.innerHTML = '<span style="flex:1;">'
        + (_es_a ? 'Ese PIN no se reconoció — estás viendo el modo demo. ' : 'That PIN was not recognized — you are viewing demo mode. ')
        + '<button id="oc-aviso-demo-reintentar" style="background:none;border:none;color:#8ecbff;text-decoration:underline;font-weight:700;cursor:pointer;padding:0;font-size:14px;">'
        + (_es_a ? 'Reintentar mi PIN' : 'Retry my PIN') + '</button></span>'
        + '<button id="oc-aviso-demo-cerrar" style="background:none;border:none;color:#F8F9FB;font-size:18px;cursor:pointer;padding:0 2px;" aria-label="'
        + (_es_a ? 'Cerrar' : 'Close') + '">×</button>';
      document.body.appendChild(t);
      const cerrar = () => { if (t.isConnected) t.remove(); };
      document.getElementById("oc-aviso-demo-cerrar").addEventListener("click", cerrar);
      document.getElementById("oc-aviso-demo-reintentar").addEventListener("click", () => { cerrar(); cerrarSesion(); });
      setTimeout(cerrar, 10000);
    } catch (_) {}
  }
  // Consulta al backend si el PIN corresponde a un encargado nombrado.
  // Retorna { id, nombre, rol } o null. Si la red o el endpoint fallan,
  // retorna null silenciosamente (no bloquea el flujo normal).
  async function verificarUsuarioNombrado(pin) {
    try {
      const r = await fetch("/api/usuarios/verificar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (!r.ok) return null;
      return await r.json(); // { id, nombre, rol }
    } catch (_) { return null; }
  }
  // PIN de artista (benchmark #6). { id, nombre } si abre; { conflicto: true }
  // si choca con otro PIN; null si no es de nadie o si algo falla.
  async function verificarArtista(pin) {
    try {
      const r = await fetch("/api/artistas/verificar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const d = await r.json();
      if (r.status === 409 && d && d.codigo === "ARTISTA_PIN_CONFLICTO") return { conflicto: true };
      return r.ok ? d : null;
    } catch (_) { return null; }
  }
  // ===========================================================================
  // SECUENCIA DE APROPIACION (789) — JFC 2026-07-08
  // El comprador convierte este dispositivo en SU instancia. Flujo:
  //   1) elige empezar vacio o conservar lo ya cargado
  //   2) registra su correo (unico requisito, para recuperacion)
  //   3) se genera un instanceId unico (datos atados a su negocio)
  //   4) el PIN de dueno queda en 789 (con nudge a cambiarlo)
  // Todo local: cero servidor, cero dependencia del creador. La sincronizacion
  // con otros dispositivos va por los canales de Avanzado (WhatsApp/QR/copiar).
  // ===========================================================================
  let modalActivacion = null;
  function construirModalActivacion() {
    if (modalActivacion) return modalActivacion;
    var st = document.getElementById("oc-act-style") || document.createElement("style");
    st.id = "oc-act-style";
    st.textContent = ""
      + "#oc-act{position:fixed;inset:0;z-index:10010;background:#0F1923;display:flex;align-items:center;justify-content:center;padding:18px;}"
      + "#oc-act-card{background:#F8F9FB;width:100%;max-width:460px;border-radius:14px;border:2px solid #C4CDD8;border-top:4px solid #E86040;padding:26px 22px 24px;box-shadow:0 12px 40px #060d14;max-height:92vh;overflow-y:auto;}"
      + "#oc-act .marca{font-family:var(--font-mono,monospace);font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#2E6278 !important;-webkit-text-fill-color:#2E6278 !important;margin:0 0 6px;}"
      + "#oc-act h2{font-family:var(--font-display,sans-serif);font-size:24px;font-weight:700;line-height:1.15;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin:0 0 10px;}"
      + "#oc-act p{font-family:var(--font-body,sans-serif);font-size:15px;line-height:1.5;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin:0 0 14px;}"
      + "#oc-act label.op{display:block;border:2px solid #C4CDD8;border-radius:10px;padding:12px 14px;margin:0 0 10px;cursor:pointer;background:#FFFFFF;}"
      + "#oc-act label.op input{margin-right:8px;}"
      + "#oc-act label.op strong{font-size:15px;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;}"
      + "#oc-act label.op span{display:block;font-size:14px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;margin-top:2px;}"
      + "#oc-act .lbl{display:block;font-size:14px;font-weight:700;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin:14px 0 6px;}"
      + "#oc-act input[type=email]{width:100%;box-sizing:border-box;padding:11px 12px;border:2px solid #5294AC;border-radius:8px;font-size:16px;font-family:var(--font-mono,monospace);color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;background:#FFFFFF;}"
      + "#oc-act .primario{width:100%;min-height:48px;margin-top:16px;padding:14px;border-radius:9px;border:2px solid #E86040;background:#E86040;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-size:16px;font-weight:700;cursor:pointer;}"
      + "#oc-act .secundario{width:100%;min-height:44px;margin-top:10px;padding:11px;border-radius:9px;border:2px solid #5294AC;background:transparent;color:#2E6278 !important;-webkit-text-fill-color:#2E6278 !important;font-size:15px;font-weight:700;cursor:pointer;}"
      /* Fila de acciones pegada al fondo de la tarjeta (JFC 2026-10-27): en un
         celular 375x667 "Activar mi negocio" quedaba bajo el doblez. sticky dentro
         de la tarjeta que hace scroll => siempre visible, objetivos >=44px. */
      + "#oc-act .acciones{position:sticky;bottom:-24px;background:#F8F9FB;margin:0 -22px -24px;padding:8px 22px 14px;border-top:1px solid #C4CDD8;}"
      + "#oc-act .acciones .primario{margin-top:0;}"
      + "@media (max-height:700px){#oc-act-card{padding:16px 18px 24px;}#oc-act .acciones{margin:0 -18px -24px;padding:8px 18px 14px;}#oc-act h2{font-size:21px;margin-bottom:6px;}#oc-act p{margin-bottom:8px;}#oc-act .lbl{margin:8px 0 4px;}#oc-act label.op{padding:8px 12px;margin-bottom:6px;}}"
      + "#oc-act .msg{font-size:14px;font-weight:700;margin:10px 0 0;color:#B0183E !important;-webkit-text-fill-color:#B0183E !important;}"
      + "#oc-act .ok{color:#0F7A3D !important;-webkit-text-fill-color:#0F7A3D !important;}"
      + "@media (prefers-color-scheme: dark){#oc-act-card{background:#F8F9FB;}#oc-act h2,#oc-act p,#oc-act label.op strong,#oc-act .lbl,#oc-act input[type=email]{color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;}#oc-act label.op span{color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;}#oc-act .primario{color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;}}";
    if (!st.parentNode) document.head.appendChild(st);

    var wrap = document.createElement("div");
    wrap.id = "oc-act";
    wrap.innerHTML = ""
      + '<div id="oc-act-card">'
      +   '<div id="oc-act-form">'
      +     '<p class="marca">' + window.t("auth.act.tagline") + '</p>'
      +     '<h2>' + window.t("auth.act.title") + '</h2>'
      +     '<p>' + window.t("auth.act.intro") + '</p>'
      +     '<p style="font-weight:700;">' + window.t("auth.act.dataPromise") + '</p>'
      +     '<label class="op"><input type="radio" name="oc-act-datos" value="vaciar" checked><strong>' + window.t("auth.act.startEmptyTitle") + '</strong><span>' + window.t("auth.act.startEmptyDesc") + '</span></label>'
      +     '<label class="op"><input type="radio" name="oc-act-datos" value="conservar"><strong>' + window.t("auth.act.keepTitle") + '</strong><span>' + window.t("auth.act.keepDesc") + '</span></label>'
      /* NOMBRE COMPLETO (JFC 2026-08-27). Se pide en la activación para saber
         QUIÉN es el dueño de cada licencia en el panel — hasta ahora solo había
         correo y WhatsApp, y la columna Nombre salía vacía. Va primero porque es
         lo más natural de responder. */
      +     '<label class="lbl" for="oc-act-nombre">' + window.t("auth.act.nameLabel") + '</label>'
      +     '<input id="oc-act-nombre" type="text" autocomplete="name" placeholder="' + window.t("auth.act.namePlaceholder") + '">'
      +     '<label class="lbl" for="oc-act-email">' + window.t("auth.act.emailLabel") + '</label>'
      +     '<input id="oc-act-email" type="email" inputmode="email" autocomplete="email" placeholder="' + window.t("auth.act.emailPlaceholder") + '">'
      /* TELEFONO OBLIGATORIO (JFC 2026-08-19, regla para TODAS sus apps).
         Antes el telefono se pedia despues, en Avanzado, y era opcional: JFC
         se quedaba sin forma de contactar a un dueno con problemas. Un correo
         se rebota, se va a spam o no se lee en semanas; un WhatsApp llega.
         El telefono es MAS importante que la cedula. Se pide aqui, en la
         activacion, y sin el no se activa.
         Se valida a mano y NO se depende de intl-tel-input: esa libreria viene
         de un CDN, y un campo obligatorio de la activacion no puede quedar
         atado a que un CDN responda. Si carga, mejora el campo; si no, el
         campo funciona igual. */
      +     '<label class="lbl" for="oc-act-tel">' + window.t("auth.act.phoneLabel") + '</label>'
      +     '<input id="oc-act-tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="' + window.t("auth.act.phonePlaceholder") + '">'
      +     '<p style="font-size:13px;line-height:1.45;margin:4px 0 0;color:var(--ink-soft,#5d5340);">' + window.t("auth.act.phoneHint") + '</p>'
      +     '<p id="oc-act-msg" class="msg"></p>'
      +     '<div class="acciones">'
      +       '<button id="oc-act-confirmar" class="primario">' + window.t("auth.act.confirmBtn") + '</button>'
      +       '<button id="oc-act-cancelar" class="secundario">' + window.t("auth.act.cancelBtn") + '</button>'
      +     '</div>'
      +   '</div>'
      +   '<div id="oc-act-exito" style="display:none;">'
      +     '<p class="marca">' + window.t("auth.act.doneTagline") + '</p>'
      +     '<h2>' + window.t("auth.act.doneTitle") + '</h2>'
      +     '<p id="oc-act-exito-txt"></p>'
      +     '<button id="oc-act-entrar" class="primario">' + window.t("auth.act.enterBtn") + '</button>'
      +   '</div>'
      + '</div>';
    document.body.appendChild(wrap);
    modalActivacion = wrap;

    var emailIn = wrap.querySelector("#oc-act-email");
    var msgEl = wrap.querySelector("#oc-act-msg");
    function setMsg(t, ok) { msgEl.textContent = t; msgEl.className = ok ? "msg ok" : "msg"; }

    wrap.querySelector("#oc-act-cancelar").addEventListener("click", function () { wrap.style.display = "none"; });

    wrap.querySelector("#oc-act-confirmar").addEventListener("click", async function () {
      var nombreIn = wrap.querySelector("#oc-act-nombre");
      var nombreCompleto = (nombreIn && nombreIn.value || "").trim().slice(0, 120);
      if (nombreCompleto.length < 2) { setMsg("Please enter your full name."); if (nombreIn) nombreIn.focus(); return; }
      var email = (emailIn.value || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setMsg(window.t("auth.act.invalidEmail")); emailIn.focus(); return; }
      var telIn = wrap.querySelector("#oc-act-tel");
      var telCrudo = (telIn && telIn.value || "").trim();
      var telDigitos = telCrudo.replace(/\D/g, "");
      /* 7 digitos es el minimo de un numero local corto en cualquier pais; 15
         es el maximo del estandar E.164. Entre esos dos se acepta, con o sin
         codigo de pais: exigir un formato exacto rebota numeros legitimos y el
         objetivo es poder escribirle a la persona, no auditar su numero. */
      if (telDigitos.length < 7 || telDigitos.length > 15) {
        setMsg(window.t("auth.act.invalidPhone"));
        if (telIn) telIn.focus();
        return;
      }
      var vaciar = (wrap.querySelector('input[name="oc-act-datos"]:checked') || {}).value !== "conservar";
      var btn = wrap.querySelector("#oc-act-confirmar");
      btn.disabled = true; setMsg(window.t("auth.act.activating"), true);
      var idInstancia = (globalThis.crypto && globalThis.crypto.randomUUID)
        ? globalThis.crypto.randomUUID()
        : (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
      try {
        await fetch("/api/instancia/activar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vaciar: vaciar, instanceId: idInstancia }) });
      } catch (_) {}
      // Guard G1 (JFC 2026-08-04): antes esto ignoraba si fijarOwnerPin de
      // verdad guardó el PIN 789 — si localStorage estaba lleno, la app
      // seguía todo el flujo de activación (instancia, sync, "owned") y al
      // final le decía al dueño "tu PIN es 789" aunque el PIN real guardado
      // siguiera siendo el 888 de demo. Ahora, si falla, se detiene ANTES de
      // dejar el dispositivo en un estado a medias y avisa honesto. (2026-08-27:
      // 888 ya no es demo — es PIN de dueño libre; el demo es 456.)
      var pinGuardado = false;
      try { pinGuardado = await window.OCSecure.fijarOwnerPin("789"); } catch (_) {}
      if (!pinGuardado) {
        btn.disabled = false;
        setMsg("Could not activate (device storage is full). Free up space and tap \"Activate my business\" again — nothing was left half done.");
        return;
      }
      try { window.OCSecure.actualizarCorreo(email); } catch (_) {}
      if (vaciar) {
        /* PRIME DIRECTIVE 1AAA: "start empty" vacia el cuaderno visible, pero
           NO destruye fotos legacy del dispositivo. Quedan como evidencia local
           y G04 puede ofrecerlas luego en Photo Recovery Vault. */
        /* BUG REAL (JFC 2026-08-19): el dueno elegia "empezar vacio" y al
           siguiente arranque volvian los datos de demo. El auto-heal de
           mock-backend.js veia el catalogo en cero y lo trataba como una
           averia. Esta marca le dice que el vacio fue una DECISION, no un
           accidente. Se deja permanente a proposito: el dispositivo nunca
           debe volver a reseedear la demo por su cuenta. */
        try { localStorage.setItem("f123_vaciado_deliberado", String(Date.now())); } catch (_) {}
        /* El espejo de IndexedDB tambien guarda estado. Si conserva una
           revision con el catalogo de demo, el rescate asincrono del arranque
           puede repintarla encima del negocio vacio. Se borra aqui. */
        try { if (window.OCEstadoIDB && window.OCEstadoIDB.borrar) window.OCEstadoIDB.borrar(); } catch (_) {}
      }
      // Sincro-equipos (homologado de AMIGABLE, 2026-07-23): generar el codigo
      // de sala y activar sync en el mismo instante — sin pantalla extra. Sync
      // queda encendido 24/7 desde ahora, no es un "modo evento".
      var syncCode = generarCodigoSync();
      try { if (window.OCSyncControl) window.OCSyncControl.activar(syncCode); } catch (_) {}
      /* BUG DE RAIZ, arreglado el 2026-08-19: aqui se guardaba SOLO syncCode.
         licenseCode nunca se escribia, asi que el heartbeat de mas abajo
         mandaba licenseCode:"" siempre y NINGUNA instancia de friendly-123
         llegaba a registrar su licencia en el panel. Encima la pantalla de
         exito mostraba el syncCode rotulado "Your license code", que es la
         confusion licencia/sala que JFC venia senalando.
         Ahora se guardan los dos, y por ahora son el MISMO valor: la licencia
         identifica al negocio y de ella se deriva la sala del equipo. Se
         guardan en campos separados a proposito, para poder rotar la sala en
         el futuro sin tocar la licencia. */
      var licenseCode = syncCode;
      try { window.OCSecure.actualizarWhatsapp && window.OCSecure.actualizarWhatsapp(telDigitos); } catch (_) {}
      try { localStorage.setItem("f123_owned", JSON.stringify({ instanceId: idInstancia, nombre: nombreCompleto, email: email, whatsapp: telDigitos, activatedAt: Date.now(), syncCode: syncCode, licenseCode: licenseCode })); } catch (_) {}
      // NO marcar f123_bienvenida_v3 aqui — el wizard debe mostrarse de verdad
      // tras el primer login post-activacion (ver welcome-ui.js). Bug anterior:
      // se marcaba "vista" en este punto sin que el usuario la viera nunca.
      registrarExito();
      // Pedir storage persistente al momento de activacion — Chrome puede evictar
      // IndexedDB/localStorage "best-effort" bajo presion de espacio sin avisar.
      // Fase 1 (2026-08-04): ya no es fire-and-forget — storage-durabilidad.js
      // LEE el resultado y lo recuerda, para poder avisar si quedo denegado.
      try { if (window.OCStorageDurable) window.OCStorageDurable.verificarYSolicitar(); } catch (_) {}
      // Ping: record new activation in license panel
      var ow2 = {}; try { ow2 = JSON.parse(localStorage.getItem("f123_owned") || "null") || {}; } catch (_) {}
      enviarHeartbeat({ instanceId: idInstancia, licenseCode: ow2.licenseCode || "", email: email, whatsapp: telDigitos, nombre: nombreCompleto, activatedAt: ow2.activatedAt, nombreNegocio: ow2.nombreNegocio || "", accion: "register" });
      var seguro = email.replace(/[&<>"']/g, "");
      wrap.querySelector("#oc-act-exito-txt").innerHTML =
        "Your owner PIN is <strong>789</strong> — change it anytime in Advanced &rarr; Keys. " +
        "We saved <strong>" + seguro + "</strong> to recover your access. " +
        "To use your system on another phone or tablet, go to Advanced &rarr; Sync." +
           "<br><br>Your license code: <strong style='font-family:monospace;letter-spacing:.1em;font-size:18px;color:#E86040;'>" + String(syncCode).replace(/[&<>]/g, "") + "</strong>" +
           "<p style='margin:10px 0 0;font-size:15px;line-height:1.5;color:#0F1923;background:#FFF6F2;border-left:4px solid #E86040;border-radius:0 8px 8px 0;padding:10px 12px;'>" +
           "<strong>This code is private to your team.</strong> Whoever has it gets into your data. " +
           "Write it down somewhere safe and share it only inside your team, one to one. That way you never have to change it.</p>";
      wrap.querySelector("#oc-act-form").style.display = "none";
      wrap.querySelector("#oc-act-exito").style.display = "block";
    });

    wrap.querySelector("#oc-act-entrar").addEventListener("click", function () {
      wrap.style.display = "none";
      entrar("dueno");
      /* BUG REAL (JFC 2026-08-19): "puse 7-8-9 y dije que prefiero la tienda
         vacia PERO SIGUEN CARGADAS LAS CAMISETAS DE METALLICA".

         El backend SI se vaciaba. Lo que no pasaba era el repintado: entrar()
         solo fuerza un click de navegacion para los roles empleado y admin, y
         al activar tu negocio entras como dueno. Las vistas conservaban el
         dibujo anterior — el catalogo de demo — aunque los datos detras ya
         estuvieran en cero. El dueno veia su tienda "llena" de productos que
         ya no existian.

         Se reutiliza el evento que ya existe para repintar todo despues de un
         rescate de estado: mismo camino probado, cero logica nueva. */
      try { window.dispatchEvent(new CustomEvent("oc-estado-rescatado")); } catch (_) {}
    });

    return wrap;
  }
  /* BIFURCACION ANTES DE ACTIVAR (JFC 2026-08-19, caso propio en vivo).
     ESTO ES LO QUE LE CREO DOS LICENCIAS A JFC: puso 789 en su celular
     pensando que asi entraba a su negocio, y 789 no entra a ningun negocio:
     CREA UNO NUEVO, con instancia y licencia nuevas. El camino correcto
     ("New to this team?") existia desde siempre, pero estaba abajo y en letra
     chica mientras 789 salia anunciado en la pantalla del PIN.

     Un dispositivo nuevo casi nunca es un negocio nuevo: casi siempre es el
     segundo telefono de alguien que YA tiene su negocio. Preguntar una vez
     cuesta un toque; no preguntar cuesta una licencia duplicada y un dueno
     que no entiende por que su inventario esta vacio.

     No se pregunta si el dispositivo ya esta apropiado: ahi 789 ya no es el
     codigo de activacion (ver ACTIVATION_PIN). */
  function iniciarActivacion() {
    if (document.getElementById("oc-act-bifurcacion")) return;
    var b = document.createElement("div");
    b.id = "oc-act-bifurcacion";
    b.style.cssText = "position:fixed;inset:0;z-index:10005;background:#0F1923EE;display:flex;align-items:center;justify-content:center;padding:20px;";
    b.innerHTML =
      '<div style="background:#FFFFFF;border-radius:16px;padding:26px 22px;max-width:440px;width:100%;text-align:left;">' +
      '<h2 style="font-size:21px;font-weight:800;margin:0 0 10px;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;">' + window.t("auth.choice.title") + '</h2>' +
      '<p style="font-size:16px;line-height:1.5;margin:0 0 18px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;">' + window.t("auth.choice.body") + '</p>' +
      '<button type="button" id="oc-act-nuevo" style="width:100%;min-height:52px;padding:14px;border:none;border-radius:12px;background:#E86040;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-weight:800;font-size:16px;cursor:pointer;">' + window.t("auth.choice.newBtn") + '</button>' +
      '<p style="font-size:14px;line-height:1.45;margin:6px 0 16px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;">' + window.t("auth.choice.newDesc") + '</p>' +
      '<button type="button" id="oc-act-unirme" style="width:100%;min-height:52px;padding:14px;border:2px solid #2C3E50;border-radius:12px;background:transparent;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;font-weight:800;font-size:16px;cursor:pointer;">' + window.t("auth.choice.otherBtn") + '</button>' +
      '<p style="font-size:14px;line-height:1.45;margin:6px 0 16px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;">' + window.t("auth.choice.otherDesc") + '</p>' +
      '<button type="button" id="oc-act-nada" style="width:100%;min-height:44px;background:none;border:none;font-size:15px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;cursor:pointer;">' + window.t("auth.choice.never") + '</button>' +
      "</div>";
    document.body.appendChild(b);
    var cerrar = function () { try { b.remove(); } catch (_) {} };
    document.getElementById("oc-act-nada").addEventListener("click", cerrar);
    document.getElementById("oc-act-unirme").addEventListener("click", function () {
      cerrar();
      try { abrirUnirseEquipo(); } catch (_) {}
    });
    document.getElementById("oc-act-nuevo").addEventListener("click", function () {
      cerrar();
      _activacionRealmente();
    });
  }

  function _activacionRealmente() {
    /* Se reconstruye en cada apertura para tomar el idioma vigente (EN/ES). */
    try { if (modalActivacion) { modalActivacion.remove(); modalActivacion = null; } } catch (_) {}
    var w = construirModalActivacion();
    w.querySelector("#oc-act-form").style.display = "block";
    w.querySelector("#oc-act-exito").style.display = "none";
    w.querySelector("#oc-act-msg").textContent = "";
    w.querySelector("#oc-act-confirmar").disabled = false;
    w.style.display = "flex";
    setTimeout(function () { var e = w.querySelector("#oc-act-email"); if (e) e.focus(); }, 80);
  }

  function entrar(nuevoRol) {
    try { sessionStorage.removeItem("f123_reload_al_entrar"); } catch (_) {}
    const esDemo = nuevoRol === "demo";
    if (!esDemo) {
      try {
        var owned = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
        if (owned.licenseEstado === "bloqueada") {
          error("This instance is blocked. Contact the friendly-123 administrator.");
          return;
        }
      } catch (_) {}
    }
    // A diferencia del demo (que navega con acceso de dueño), "contador" es
    // un rol propio: NO se remapea a "dueno", queda aislado y solo-lectura.
    demoSesion = esDemo;
    rol = esDemo ? "dueno" : nuevoRol;
    /* v441 (JFC 2026-10-02): dueno/admin en un aparato SIN cuaderno propio = esta viendo la demo
       (misma regla que _esAparatoDemo de mock-backend). Solo avisa al canario; no cambia la entrada. */
    try {
      if ((nuevoRol === "dueno" || nuevoRol === "admin") && !localStorage.getItem("f123_owned") && !localStorage.getItem("f123_tienda_activa")) {
        if (window.OCSalud && window.OCSalud.demoVisto) window.OCSalud.demoVisto("app");
      }
    } catch (_) {}
    /* SESIÓN PERSISTENTE (JFC 2026-08-28). El reload forzado de versión
       recargaba la página y volvía a mostrar el candado, sacando al usuario
       logueado a mitad de uso. Se guarda la sesión en sessionStorage (sobrevive
       al reload, se borra al cerrar la pestaña/navegador) y se restaura al
       arrancar. El timeout de inactividad (30 min) y el logout manual la
       limpian, así que no es un bypass de seguridad. */
    try { sessionStorage.setItem("f123_sesion", JSON.stringify({ rol: nuevoRol, demo: esDemo })); } catch (_) {}
    document.body.classList.toggle("rol-empleado", rol === "empleado");
    document.body.classList.toggle("rol-dueno", rol === "dueno");
    document.body.classList.toggle("rol-demo", esDemo);
    document.body.classList.toggle("rol-contador", rol === "contador");
    document.body.classList.toggle("rol-admin", rol === "admin");
    document.body.classList.toggle("rol-artista", rol === "artista"); // benchmark #6: artista.js tapa la app con su vista
    /* ROL SOPORTE (JFC 2026-08-27): cuando JFC entra a una tienda ajena como
       lord (código maestro), es maintenance/support: ve inventario y fotos
       para verificar integridad, pero NO precios/números ni datos de contacto
       de clientes. El CSS body.rol-soporte oculta esos selectores. */
    /* RETIRADO v350 (JFC 2026-09-22: JFC es el DUEÑO de la app, no "soporte"; lo de lord/soporte/invitado era de cuando el sync viejo fallaba). En los aparatos de JFC esto
       ocultaba precios, montos y contactos incluso en SU tienda. Ya no se
       aplica la clase; el CSS body.rol-soporte queda sin efecto. */
    document.body.classList.remove("rol-soporte");
    gate.style.display = "none";
    document.body.style.overflow = ""; // reabre el scroll del fondo
    // Primera impresion controlada: foco fuera de cualquier boton fantasma
    // del teclado y vista anclada al tope (el hero de HOY), no a una esquina.
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    window.scrollTo(0, 0);
    montarLogout();
    reiniciarInactividad();
    // Encargados y admins aterrizan en Hoy (vista operativa del turno).
    if (rol === "empleado" || rol === "admin") { const n = document.querySelector('nav button[data-vista="hoy"]'); if (n) n.click(); }

        // Ping: heartbeat on each login
        try {
          var ow3 = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
          /* AUTOCURACION PARA LOS YA INSTALADOS (JFC 2026-08-19). Un dispositivo
             activado ANTES del fix tiene syncCode pero no licenseCode. En vez
             de dejarlo sin licencia para siempre, adopta su propia sala como
             licencia: es el mismo valor que la app ya le mostro en pantalla al
             activarse, asi que el dueno reconoce el codigo y nada cambia para
             el. Si el Worker ya tiene otra licencia para esta instancia, la de
             el gana en la respuesta del heartbeat (ver enviarHeartbeat). */
          if (ow3.instanceId && !ow3.licenseCode && ow3.syncCode) {
            ow3.licenseCode = ow3.syncCode;
            try { localStorage.setItem("f123_owned", JSON.stringify(ow3)); } catch (_) {}
            /* Se genera en silencio, pero al dueno SI se le avisa: la proxima
               vez que entre ve su codigo en pantalla. Un rescate callado del
               todo es peor que el problema — el dueno tiene que poder anotarlo.
               Solo se muestra una vez: al segundo login ya hay licenseCode y
               esta rama no vuelve a correr. */
            try { setTimeout(function () { mostrarAvisoLicencia(ow3.licenseCode, true); }, 900); } catch (_) {}
          }
          heartbeatLogin(ow3);
        } catch (_) {}
            window.dispatchEvent(new CustomEvent("oc-login", { detail: { rol, demo: esDemo } }));
    // El rol contador aterriza directo en su vista propia (creada al vuelo
    // por avanzado-extra.js al escuchar este mismo evento oc-login).
    if (rol === "contador") {
      setTimeout(() => { const n = document.querySelector('nav button[data-vista="contable"]'); if (n) n.click(); }, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // TIMEOUT DE INACTIVIDAD (tronco 1, JFC 2026-06-30): 30 min sin ningún click
  // ni tecla en toda la página cierran la sesión solos. Crítico porque el POS
  // corre en una tablet compartida de percha — el encargado del turno
  // siguiente no debe encontrarse la sesión del dueño abierta con acceso a
  // liquidaciones y claves. Se reinicia con CUALQUIER click o keydown en el
  // documento (no solo dentro de la app), mientras haya alguien logueado.
  // ---------------------------------------------------------------------------
  const INACTIVIDAD_MS = 30 * 60 * 1000;
  let temporizadorInactividad = null;
  function reiniciarInactividad() {
    clearTimeout(temporizadorInactividad);
    if (!rol) return;
    temporizadorInactividad = setTimeout(() => cerrarSesion("Session closed due to inactivity."), INACTIVIDAD_MS);
  }
  document.addEventListener("click", reiniciarInactividad);
  document.addEventListener("keydown", reiniciarInactividad);

  // Punto único de logout (manual o por inactividad) para que ambos caminos
  // limpien exactamente el mismo estado — antes solo existía inline dentro
  // del botón Salir, y un logout automático por inactividad habría tenido
  // que duplicar esa lógica (con el riesgo de que se desincronizaran).
  /* EL DEGRADAR SURTE EFECTO AUNQUE LA SESION YA ESTE ABIERTA
     (JFC 2026-08-21). Sin esto quedaba un hueco feo: el dueño degrada a
     alguien desde su celular, el cambio llega por sync al dispositivo de esa
     persona... y ahi sigue con la pantalla de admin abierta hasta que se le
     ocurra salir. Degradar a alguien que esta usando la app en ese momento es
     precisamente cuando mas urge que surta efecto.
     Se cierra la sesion en vez de recalcular permisos en caliente: media
     pantalla ya pintada con permisos viejos es justo donde se cuelan los
     bugs. Volver a entrar con su PIN toma dos segundos y deja el estado
     limpio. */
  try {
    function revalidarSesionEquipo() {
      try {
        var yo = window.OCCurrentUser;
        if (!yo || !yo.id) return;                       // dueño/demo: no aplica
        if (rol !== "admin" && rol !== "empleado") return;
        fetch("/api/usuarios").then(function (r) { return r.json(); }).then(function (lista) {
          if (window.OCCurrentUser !== yo) return; // respuesta tardía de una sesión anterior
          if (!Array.isArray(lista)) return;
          var ahora = lista.find(function (x) { return x.id === yo.id; });
          if (!ahora) { cerrarSesion(window.t("team.sessionRemoved")); return; }
          var rolAhora = ahora.rol === "admin" ? "admin" : "empleado";
          if (ahora.activo === false) { cerrarSesion(window.t("team.sessionDeactivated")); return; }
          if (rolAhora !== rol ||
              (yo.rev && JSON.stringify(ahora.rev) !== JSON.stringify(yo.rev)) ||
              (!yo.rev && yo.actualizadoEn && ahora.actualizadoEn !== yo.actualizadoEn))
            cerrarSesion(window.t("team.sessionChanged"));
        }).catch(function () {});
      } catch (_) {}
    }
    window.addEventListener("oc-equipo-sync", revalidarSesionEquipo);
    window.addEventListener("oc-equipo-cambiado", revalidarSesionEquipo);
  } catch (_) {}

  function cerrarSesion(mensaje) {
    // El candado se creó antes de que llegara el nombre sincronizado. Al salir,
    // volver a leer el cuaderno activo: de otro modo reaparece su rótulo viejo.
    try { pintarNegocioGate(); } catch (_) {}
    clearTimeout(temporizadorInactividad);
    // 2026-08-19, aprobado JFC: al cerrar sesion del app owner tambien se
    // limpia la sesion del panel maestro. Antes, cerrar la app dejaba
    // panel.html abierto y logueado si estaba en otra pestana — riesgo si
    // alguien mas usa el dispositivo despues.
    try { sessionStorage.removeItem("panel_auth_f123"); } catch (_) {}
    try { sessionStorage.removeItem("f123_sesion"); } catch (_) {}
    rol = null;
    demoSesion = false;
    window.OCCurrentUser = null; // borrar sesion de encargado nombrado
    window.OCCurrentArtista = null; // benchmark #6
    window.__f123CentralTeamPrincipal = null; // C214: wipe central team principal on logout
    try { sessionStorage.removeItem("f123_sesion_artista"); } catch (_) {}
    document.body.classList.remove("rol-artista");
    document.body.classList.remove("rol-empleado", "rol-dueno", "rol-demo", "rol-contador", "rol-admin");
    nuevoTeclado();
    gate.style.display = "flex";
    document.body.style.overflow = "hidden"; // candado visible: el fondo no se mueve
    $("oc-msg").style.color = mensaje ? "var(--rojo,#a3392a)" : "";
    $("oc-msg").textContent = mensaje || "";
    const b = document.getElementById("oc-logout");
    if (b) b.remove();
    // Fix 2026-07-08: el chip con el nombre del encargado quedaba pegado tras
    // salir y en la sesión siguiente mostraba al operador equivocado. Se retira.
    const chipViejo = document.getElementById("oc-user-chip");
    if (chipViejo) chipViejo.remove();
    window.dispatchEvent(new CustomEvent("oc-logout"));
  }

  $("oc-borrar").addEventListener("click", () => {
    if ($("oc-pad").getAttribute("aria-busy") === "true") return;
    $("oc-msg").textContent = "";
    if (teclado) teclado.reset();
  });
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable]")) return;
    const sub = $("oc-pad2");
    const pad = sub && sub.getClientRects().length ? sub : $("oc-pad");
    const state = pad && pad._ocTeclado;
    if (!state || !pad.getClientRects().length || state.entrada().length >= 3 || pad.getAttribute("aria-busy") === "true") return;
    const panel = pad.closest("#oc-gate, #oc-sc-modal");
    if (!panel || (target !== document.body && !panel.contains(target))) return;
    if (/^[0-9]$/.test(e.key)) {
      const key = pad.querySelector(`button[data-d="${e.key}"]`);
      if (!key) return;
      e.preventDefault();
      key.click();
    } else if (e.key === "Backspace" && state.entrada().length) {
      e.preventDefault();
      state.borrarUltimo();
    } else if (e.key === "Escape" && pad.id === "oc-pad" && state.entrada().length) {
      e.preventDefault();
      $("oc-borrar").click();
    }
  });
  $("oc-recuperar").addEventListener("click", () => abrirFlujoReset());
  $("oc-unirse-equipo").addEventListener("click", () => abrirUnirseEquipo());
  nuevoTeclado();

  // Banner manual de "Actualizar app" QUITADO (JFC 2026-07-16): "no tiene el
  // menor sentido — YO mantengo la app actualizada (2 años de soporte), y si
  // es el cache del usuario, para eso estan los meta tags y otros metodos de
  // refresh ya puestos". Ademas tenia un bug real: APP_VERSION vivia
  // hardcodeada aqui y nunca se sincronizaba con version.json, asi que el
  // banner salia SIEMPRE, en cada visita, sin que hubiera update real.
  // version.json se deja intacto (lo usan el cache-busting / SW), pero nada
  // en esta pantalla lo lee ni lo muestra. NO reintroducir sin que JFC lo pida.

  // ---------------------------------------------------------------------------
  // "Olvide mi clave" (JFC, 2026-07-02): envia el PIN del dueno a su correo
  // registrado via EmailJS (email-recovery.js). El PIN se guarda ofuscado
  // (XOR+base64 en oc_secure.ownerPinR) -- legible para enviar, opaco en
  // localStorage. Sin correo o sin PIN recuperable, muestra instruccion clara.
  // Sin modales, sin pasos: solo el mensaje en pantalla.
  // ---------------------------------------------------------------------------
  // Unirme a mi equipo (homologado de AMIGABLE, 2026-07-23): flujo liviano
  // para dispositivos de encargados/admins — solo pide el codigo de sala del
  // negocio, no activa modo dueno ni toca f123_owned. Una vez, para siempre.
  /* =====================================================================
     BLINDAJE DE MODALES .oc-subgate  (homologado de AMIGABLE, 2026-07-28)
     Corrige 4 fallas que dejaban al usuario tirado:
       1. Sin guard anti-doble-apertura: dos taps (comun en movil, donde el
          primero a veces no da feedback) apilaban dos modales identicos y
          cerrar el de arriba dejaba un clon fantasma.
       2. setTimeout(cont.remove) diferidos seguian vivos tras cerrar y podian
          borrar un modal NUEVO abierto despues.
       3. Sin Escape: sin salida por teclado si el boton Cancelar quedaba
          fuera de viewport en pantallas cortas.
       4. Sin click-en-el-fondo, el primer gesto que prueba todo usuario.

     Uso obligatorio para CUALQUIER modal nuevo:
       var cont = _ocSubgate("id-unico");
       if (!cont) return;
       ... cont.innerHTML = ...; document.body.appendChild(cont);
       boton.addEventListener("click", function(){ cont.cerrar() });
       cont.luego(fn, ms);            // en vez de setTimeout
     NO usar cont.remove() directo: salta la limpieza de timers y listeners.

     opts.alCerrar: red de seguridad para modales que envuelven una Promise.
     Garantiza que la Promise SIEMPRE se salda, se cierre por donde se cierre.
     opts.obligatorio: desactiva Escape y click-afuera (candados a proposito).
     ===================================================================== */
  function _ocSubgate(id, opts) {
    opts = opts || {};
    if (id && document.getElementById(id)) return null;   // guard anti-doble
    var cont = document.createElement("div");
    cont.className = "oc-subgate";
    if (id) cont.id = id;
    var timers = [];
    var cerrado = false;
    function cerrar() {
      if (cerrado) return;                                 // idempotente
      cerrado = true;
      for (var i = 0; i < timers.length; i++) { try { clearTimeout(timers[i]); } catch (_) {} }
      timers.length = 0;
      try { document.removeEventListener("keydown", onKey, true); } catch (_) {}
      try { cont.remove(); } catch (_) {}
      if (typeof opts.alCerrar === "function") { try { opts.alCerrar(); } catch (_) {} }
    }
    function onKey(e) {
      if (e.key === "Escape" || e.key === "Esc") { try { e.stopPropagation(); } catch (_) {} cerrar(); }
    }
    if (!opts.obligatorio) {
      document.addEventListener("keydown", onKey, true);
      // Solo el fondo cierra; un click dentro de la .caja no debe descartar
      // lo que el usuario esta escribiendo.
      cont.addEventListener("click", function (e) { if (e.target === cont) cerrar(); });
    }
    cont.cerrar = cerrar;
    cont.luego = function (fn, ms) {
      var t = setTimeout(function () { if (!cerrado) { try { fn(); } catch (_) {} } }, ms);
      timers.push(t);
      return t;
    };
    return cont;
  }

  /* Ojito ver / no ver en inputs de password. Arranca SIEMPRE oculto: mirar
     por encima del hombro es el escenario real en un mostrador. Boton 44x44
     (minimo tactil) y tabindex=-1 para no estorbar el llenado con teclado.
     Los rotulos salen de i18n (EN por defecto), no hardcodeados. */
  function _ocPonerOjitos(cont) {
    try {
      var inputs = cont.querySelectorAll('input[type="password"]');
      for (var i = 0; i < inputs.length; i++) {
        (function (inp) {
          if (inp.dataset.ocOjito) return;
          inp.dataset.ocOjito = "1";
          var wrap = document.createElement("div");
          wrap.style.cssText = "position:relative;display:block;";
          inp.parentNode.insertBefore(wrap, inp);
          wrap.appendChild(inp);
          inp.style.paddingRight = "52px";
          var b = document.createElement("button");
          b.type = "button";
          b.tabIndex = -1;
          b.style.cssText = "position:absolute;right:2px;top:50%;transform:translateY(-50%);"
            + "margin-top:-5px;width:48px;height:44px;display:flex;align-items:center;"
            + "justify-content:center;background:none;border:none;cursor:pointer;padding:0;"
            + "font-size:13px;font-weight:700;color:#2c4a68 !important;"
            + "-webkit-text-fill-color:#2c4a68 !important;";
          function tt(k, fb) { try { return (window.t ? window.t(k) : fb) || fb; } catch (_) { return fb; } }
          function pintar() {
            var oculto = inp.type === "password";
            b.textContent = oculto ? tt("auth.pw.show", "SHOW") : tt("auth.pw.hide", "HIDE");
            b.setAttribute("aria-label", b.textContent);
          }
          b.addEventListener("click", function () {
            inp.type = (inp.type === "password") ? "text" : "password";
            pintar();
            try { inp.focus(); } catch (_) {}
          });
          pintar();
          wrap.appendChild(b);
        })(inputs[i]);
      }
    } catch (_) { /* si falla, el input sigue funcionando tal cual */ }
  }

  /* Mascara del codigo de sala. DIFERENCIA CON AMIGABLE: aqui el formato es
     F123-XXXX-XXXX (2 grupos de 4 = 8 significativos), no AMG-XXXX-XXXX-XXXX.
     Ver generarCodigoSync(). Importa porque este codigo ES la sala de sync y
     activar() solo exige una longitud minima: un codigo mal tecleado NO da
     error, mete al equipo en una sala vacia y la desincronizacion es silenciosa.
     El cursor va al final a proposito: es un campo que se llena de una pasada. */
  function _ocMascaraCodigo(inp) {
    if (!inp || inp.dataset.ocMask) return;
    inp.dataset.ocMask = "1";
    inp.setAttribute("autocapitalize", "characters");
    inp.setAttribute("autocorrect", "off");
    inp.setAttribute("spellcheck", "false");
    /* 25 = prefijo + 4 grupos + el simbolo de verificacion de Crockford, que
       puede ser * ~ $ = o U. Con 14 la mascara truncaba el codigo nuevo y el
       dueno no podia teclear su propia licencia. */
    inp.setAttribute("maxlength", "25");        // F123- + 4 + 1 + 4 = 14
    /* UN SOLO CODIGO: LA LICENCIA (JFC 2026-08-21). Antes el campo de equipo
       se pintaba "TEAM-" y el de licencia "F123-", como si fueran dos cosas
       distintas que hubiera que conseguir por separado. Nunca lo fueron: es el
       mismo valor. Se sigue ACEPTANDO al teclear quien tenga TEAM- anotado en
       un papel (ver formatear() abajo), pero ya no se pinta asi en ningun
       campo. */
    var PRE = inp.dataset.ocPrefijo || "F123";
    function formatear(raw) {
      /* Alfabeto EXACTO de la licencia: Crockford base32 (0-9 A-Z SIN I,L,O,U)
         + los simbolos de verificacion. Filtrar al alfabeto real (y no solo
         [A-Z0-9]) evita que texto que NO es licencia —"pizza con piña"— se
         disfrace de F123-... : las letras I,L,O,U jamas aparecen en una licencia
         de verdad, asi que quitarlas es 100% seguro para licencias legitimas y
         hace obvio que la basura no es un codigo. (JFC 2026-08-26, QA Paco) */
      /* Sustituciones Crockford ANTES de filtrar (JFC 2026-08-27, refuerzo P0).
         Antes se ELIMINABAN I/L/O/U del alfabeto: si el dueño pegaba una
         licencia con "I" o "O" ambiguas (muy común al copiar de un papel o de
         una captura), la máscara las borraba y la licencia salía rota. Crockford
         define I/L→1 y O→0: convertirlas (no borrarlas) hace que el mismo código
         tecleado de dos formas caiga en la MISMA sala. Consistente con
         _ocNormalizar() y con normalizarCodigo() en sync-realtime.js. */
      var v = String(raw || "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0").replace(/[^0-9A-Z*~$=]/g, "");
      /* Quita TODAS las repeticiones del prefijo al inicio, no solo una
         (JFC 2026-08-25). Al pegar "F123-..." en un campo que ya mostraba
         "F123-", quedaba "F123F123..." y con un solo strip sobrevivia un
         "F123" de mas -> el codigo salia con "F123-F123-...". Ahora se pela
         cuantas veces haga falta, y tambien "TEAM" (papeles viejos). */
      var cambio = true;
      while (cambio) {
        cambio = false;
        if (v.indexOf("TEAM") === 0) { v = v.slice(4); cambio = true; }
        else if (v.indexOf(PRE) === 0) { v = v.slice(PRE.length); cambio = true; }
      }
      // Preserve Crockford aliases and the issuer's checksum-only final symbols.
      v = v.slice(0, 16).replace(/[^0-9ABCDEFGHJKMNPQRSTVWXYZ]/g, "") +
        v.slice(16, 17).replace(/[^0-9ABCDEFGHJKMNPQRSTVWXYZ*~$=U]/g, "");
      /* Sin cuerpo, no se pinta un "F123-" solo colgando (JFC 2026-08-26): un
         campo vacío o con basura que quedó en nada se muestra vacío, no como si
         ya hubiera media licencia. El focus vuelve a poner el prefijo guía. */
      if (!v) return "";
      /* La forma tiene que ser la MISMA que genera generarCodigoSync():
         4-4-4-5, donde el ultimo grupo son 4 del cuerpo + el simbolo de
         verificacion de Crockford. Agrupar de 4 en 4 a secas dejaba el codigo
         completo como ...-P3W1-D, con una letra suelta al final, que no se
         parece a lo que el dueno tiene anotado. */
      var out = PRE, i = 0;
      while (i < v.length) {
        var corte = (i === 12) ? 5 : 4;          // el 4o grupo lleva 5
        out += "-" + v.slice(i, i + corte);
        i += corte;
      }
      return out;
    }
    function alEscribir() {
      var antes = inp.value;
      var despues = formatear(antes);
      if (antes !== despues) {
        inp.value = despues;
        try { inp.setSelectionRange(despues.length, despues.length); } catch (_) {}
      }
    }
    inp.addEventListener("input", alEscribir);
    /* PEGAR REEMPLAZA (best practice para campos de codigo/OTP, JFC 2026-08-25).
       Se toma el texto del portapapeles, se formatea SOLO ese texto y se pone
       como valor completo — sin importar lo que hubiera antes en el campo (por
       ej. el "F123-" que pinta el focus). Asi pegar tu licencia completa nunca
       duplica el prefijo ni los guiones. Con preventDefault evitamos que el
       navegador inserte el texto crudo antes de formatear. */
    inp.addEventListener("paste", function (e) {
      try {
        var cb = (e.clipboardData || window.clipboardData);
        if (!cb) { setTimeout(alEscribir, 0); return; }
        var pegado = cb.getData("text");
        // iOS may expose empty clipboardData even when native paste works.
        if (!pegado) { setTimeout(alEscribir, 0); return; }
        e.preventDefault();
        inp.value = formatear(pegado);
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
        try { inp.dispatchEvent(new Event("input", { bubbles: true })); } catch (_) {}
      } catch (_) { setTimeout(alEscribir, 0); }
    });
    // P0 v615 mobile: keep an empty input truly empty on focus. Injecting
    // "F123-" programmatically interferes with native long-press Paste/selection.
    // The existing input event still formats real text after typing or paste.
    inp.addEventListener("blur", function () {
      if (inp.value === PRE + "-" || inp.value === PRE) inp.value = "";
    });
  }

  // C219 (JFC 22 nov 2026: "NADA es amarillo en mi UI"; "hasta el borde de ese modal de Join ... es amarillo"):
  // borde #5294AC y boton oscuro #0F1923 con letra blanca, de la paleta. NO volver a amarillo sin orden de JFC.
  function abrirUnirseEquipo() {
    const cont = _ocSubgate("oc-ue-modal");
    if (!cont) return;
    cont.innerHTML = `<div class="caja" style="background:var(--blanco-calido,#F8F9FB);border:2px solid #5294AC;border-radius:8px;padding:26px 22px;max-width:420px;width:100%;text-align:center;">
      <h2 style="font-family:var(--font-display,sans-serif);color:var(--ink,#211c14);font-size:22px;margin:0 0 4px;">${window.t("auth.join.title")}</h2>
      <p style="font-size:14px;color:var(--ink-soft,#5d5340);margin:0 0 14px;">${window.t("auth.join.body")}</p>
      <input id="oc-ue-codigo" type="text" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="${window.t("auth.join.placeholder")}" style="width:100%;box-sizing:border-box;padding:14px 12px;min-height:52px;border:2px solid var(--azul-medio,#2c4a68);border-radius:8px;font-size:16px;font-family:var(--font-mono,monospace);text-align:left;text-transform:uppercase;user-select:text;-webkit-user-select:text;touch-action:manipulation;margin-bottom:10px;">
      <button id="oc-ue-confirmar" style="width:100%;min-height:48px;padding:14px;border-radius:9px;border:2px solid var(--azul-oscuro,#0F1923);background:#0F1923;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-size:16px;font-weight:700;cursor:pointer;">${window.t("auth.join.confirm")}</button>
      <button id="oc-ue-cancelar" style="width:100%;min-height:44px;margin-top:10px;padding:11px;border-radius:9px;border:2px solid var(--azul-medio,#2c4a68);background:transparent;color:var(--azul-medio,#2c4a68);font-size:15px;font-weight:700;cursor:pointer;">${window.t("auth.join.cancel")}</button>
      <p id="oc-ue-msg" style="min-height:20px;font-size:14px;font-weight:700;color:var(--rojo,#a3392a);margin-top:12px;"></p>
    </div>`;
    document.body.appendChild(cont);
    _ocMascaraCodigo(cont.querySelector("#oc-ue-codigo"));
    _ocBotonEscanear(cont); // PAIR-QR v656
    /* CONFIRMACIÓN DE A QUÉ EQUIPO TE UNES (JFC 2026-08-26): uno debe SABER a
       dónde se une. Mientras teclea, se confirma la cola de la licencia; tras
       unirte, el candado ya muestra el nombre de la tienda. Best practice. */
    (function () {
      const _cod = cont.querySelector("#oc-ue-codigo");
      const _hint = document.createElement("p");
      _hint.id = "oc-ue-hint";
      _hint.style.cssText = "min-height:16px;font-size:13px;font-weight:700;color:var(--azul-medio,#2c4a68);margin:0 0 6px;";
      _cod.insertAdjacentElement("afterend", _hint);
      _cod.addEventListener("input", function () {
        const cuerpo = String(_cod.value || "").toUpperCase().replace(/[^0-9ABCDEFGHJKMNPQRSTVWXYZ*~$=]/g, "").replace(/^F123/, "");
        _hint.textContent = (cuerpo.length >= 8) ? ("Joining team · …" + cuerpo.slice(-6)) : "";
      });
    })();
    const msgEl = cont.querySelector("#oc-ue-msg");
    cont.querySelector("#oc-ue-cancelar").addEventListener("click", () => cont.cerrar());
    cont.querySelector("#oc-ue-confirmar").addEventListener("click", (ev) => {
      const btn = ev.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true; setTimeout(() => { btn.disabled = false; }, 1200);
      const codigo = cont.querySelector("#oc-ue-codigo").value.trim();
      if (!window.OCSyncControl) { msgEl.textContent = window.t("auth.join.unavailable"); return; }
      const r = window.OCSyncControl.unirse(codigo);
      if (!r.ok) { msgEl.style.color = "var(--rojo,#a3392a)"; msgEl.textContent = r.error; return; }
      /* Caso "misma tienda": ok:true pero con mensaje de re-sync — se muestra en
         azul (informativo), no en verde de éxito, y se deja el diálogo abierto un
         poco más para que se lea. */
      if (r.mismo) { msgEl.style.color = "var(--azul-medio,#2c4a68)"; msgEl.textContent = r.error; cont.luego(() => cont.cerrar(), 2600); return; }
      msgEl.style.color = "var(--verde-suave,#2f7a4f)";
      msgEl.textContent = window.t("auth.join.success");
      cont.luego(() => cont.cerrar(), 1800);
    });
  }

  /* ===== PAIR-QR v656 (JFC 2026-11-03): "Vincular un aparato nuevo" =====
     Aparato de confianza (dueno/admin) -> QR de 10 min, un solo uso. El aparato nuevo
     lo abre con su camara normal (es un URL), se une con la licencia si hace falta y
     recibe el estado de PIN de la tienda cifrado (AES-GCM; la llave va solo en el
     #fragmento, jamas a un servidor). Asi no depende del PIN de fabrica 789 ni del sync.
     PARA APAGAR: borrar la llamada vincularAparatoNuevo() de abajo y el boton en
     avanzado-extra.js (#oc-pair-btn); las rutas /pair/* del Worker quedan inertes. */
  /* PAIR-HELPERS-BEGIN (extraido tal cual por test/pair-qr-v656.test.mjs) */
  (function () {
    function b64u(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
    function unb64u(str) { str = String(str).replace(/-/g, "+").replace(/_/g, "/"); while (str.length % 4) str += "="; var bin = atob(str), o = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
    /* cifrar(payload) -> {tokenId, blob, keyB64}. blob = base64url(iv12 || ciphertext). */
    async function cifrar(payload) {
      var c = globalThis.crypto;
      var key = await c.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
      var iv = c.getRandomValues(new Uint8Array(12));
      var ct = new Uint8Array(await c.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, new TextEncoder().encode(JSON.stringify(payload))));
      var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
      var raw = new Uint8Array(await c.subtle.exportKey("raw", key));
      var id = c.getRandomValues(new Uint8Array(16)), hex = "";
      for (var i = 0; i < id.length; i++) hex += ("0" + id[i].toString(16)).slice(-2);
      return { tokenId: hex, blob: b64u(out), keyB64: b64u(raw) };
    }
    async function descifrar(blob, keyB64) {
      var c = globalThis.crypto, all = unb64u(blob);
      var key = await c.subtle.importKey("raw", unb64u(keyB64), { name: "AES-GCM" }, false, ["decrypt"]);
      var pt = await c.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, key, all.slice(12));
      return JSON.parse(new TextDecoder().decode(pt));
    }
    window.OCPair = { cifrar: cifrar, descifrar: descifrar };
  })();
  /* PAIR-HELPERS-END */

  function vincularAparatoNuevo() {
    var K = "f123_vincular";
    function owned() { try { return JSON.parse(localStorage.getItem("f123_owned") || "null") || {}; } catch (_) { return {}; } }
    function licUp() { return String(owned().licenseCode || "").trim().toUpperCase(); }
    function msg(txt, ok) {
      var el = document.getElementById("oc-msg"); if (!el) return; // sin compuerta visible no hay donde mostrarlo
      el.style.color = ok ? "var(--verde-suave,#2f7a4f)" : "var(--rojo,#a3392a)";
      el.textContent = txt;
    }
    /* 1) Leer el fragmento #vincular=<tokenId>.<llave> y guardarlo en sessionStorage. */
    try {
      var m = /^#vincular=([a-f0-9]{32})\.([A-Za-z0-9_-]{20,64})$/.exec(location.hash || "");
      if (m) {
        var lic = (new URLSearchParams(location.search).get("join") || sessionStorage.getItem("f123_join_pendiente") || "").trim().toUpperCase();
        if (/^F123-/.test(lic)) sessionStorage.setItem(K, JSON.stringify({ lic: lic, tokenId: m[1], keyB64: m[2] }));
        history.replaceState(null, "", location.pathname + location.search); // la llave no se queda en la barra
      }
    } catch (_) {}
    var pend = null;
    try { pend = JSON.parse(sessionStorage.getItem(K) || "null"); } catch (_) {}
    if (!pend) return;
    /* 2) Sin licencia aun: abrir el dialogo de unirse con el codigo ya escrito. */
    function abrir() {
      if (licUp()) return;
      try {
        abrirUnirseEquipo();
        var inp = document.getElementById("oc-ue-codigo");
        if (inp) { inp.value = pend.lic; inp.dispatchEvent(new Event("input", { bubbles: true })); }
      } catch (_) {}
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", abrir); else setTimeout(abrir, 0);
    /* 3) Cuando la licencia del aparato coincide, canjear el blob (se reintenta
          cada 1.5 s hasta 3 min por si el usuario aun esta confirmando "Unirme"). */
    var intentos = 0, hecho = false;
    var iv = setInterval(async function () {
      if (hecho || ++intentos > 120) { clearInterval(iv); return; }
      if (licUp() !== pend.lic) return;
      hecho = true; clearInterval(iv);
      try { sessionStorage.removeItem(K); } catch (_) {} // un solo intento, pase lo que pase
      try {
        var r = await fetch(OC_WORKER_URL.replace(/\/+$/, "") + "/pair/take", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tokenId: pend.tokenId, licenseCode: pend.lic }) });
        // Cloudflare KV can take up to ~60 s to show a value written from another region: retry a 404 before giving up.
        for (var k = 0; r.status === 404 && k < 6; k++) {
          await new Promise(function (ok) { setTimeout(ok, 10000); });
          r = await fetch(OC_WORKER_URL.replace(/\/+$/, "") + "/pair/take", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tokenId: pend.tokenId, licenseCode: pend.lic }) });
        }
        if (r.status === 404) { msg(window.t("pair.expired"), false); return; }
        if (!r.ok) return;
        var d = await r.json();
        var p = await window.OCPair.descifrar(d.blob, pend.keyB64);
        var raw = String(owned().licenseCode || "").trim();
        if (String(p.owner) === "789") localStorage.setItem("f123_pin_tienda_789", raw);
        else if (p.owner && Number(p.ownerPinTs) > 0 && window.OCSecure && window.OCSecure.adoptarPinOwnerDeFoto) await window.OCSecure.adoptarPinOwnerDeFoto(String(p.owner), Number(p.ownerPinTs));
        localStorage.setItem("f123_aparato_unido", raw);
        msg(window.t("pair.ok"), true);
      } catch (e) { try { console.warn("pair: no se pudo canjear", e && e.name); } catch (_) {} } // nunca se registran PINs
    }, 1500);
  }
  vincularAparatoNuevo();

  /* Boton "Escanear codigo" del dialogo de unirse: solo si el navegador sabe leer QR. */
  function _ocBotonEscanear(cont) {
    if (!("BarcodeDetector" in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    var cancel = cont.querySelector("#oc-ue-cancelar"); if (!cancel) return;
    var b = document.createElement("button");
    b.id = "oc-ue-escanear"; b.type = "button"; b.textContent = window.t("pair.scan");
    b.style.cssText = "width:100%;min-height:44px;margin-top:10px;padding:11px;border-radius:9px;border:2px solid var(--azul-medio,#2c4a68);background:transparent;color:var(--azul-medio,#2c4a68);font-size:15px;font-weight:700;cursor:pointer;";
    cancel.parentNode.insertBefore(b, cancel);
    b.addEventListener("click", async function () {
      var stream = null, timer = null, ov = document.createElement("div");
      function cerrar() { if (timer) clearInterval(timer); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); ov.remove(); }
      ov.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:#000000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;";
      ov.innerHTML = '<video playsinline muted style="width:100%;max-width:420px;max-height:70vh;background:#000000;"></video>' +
        '<button type="button" style="min-height:48px;padding:12px 28px;border-radius:9px;border:2px solid #FFFFFF;background:#FFFFFF;color:#0F1923;font-size:16px;font-weight:700;cursor:pointer;">' + window.t("auth.join.cancel") + '</button>';
      document.body.appendChild(ov);
      ov.querySelector("button").addEventListener("click", cerrar);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        var v = ov.querySelector("video"); v.srcObject = stream; await v.play();
        var det = new window.BarcodeDetector({ formats: ["qr_code"] });
        timer = setInterval(async function () {
          try {
            var res = await det.detect(v);
            var val = res && res[0] && res[0].rawValue || "";
            if (val.indexOf("https://friendly123.com/app/") === 0 || val.indexOf("https://jfcarpiopuntocom.github.io/friendly-123/") === 0) { cerrar(); location.href = val; }
          } catch (_) {}
        }, 300);
      } catch (_) { cerrar(); }
    });
  }

  async function abrirFlujoReset() {
    await listo;
    const email = window.OCSecure.leerCorreo();
    const pin = window.OCSecure.recuperarPinDueno();
    const msgEl = $("oc-msg");

    if (!email) {
      msgEl.style.color = "var(--ink-soft,#5d5340)";
      msgEl.textContent = window.t("auth.gate.noEmailConfigured");
      return;
    }
    if (!pin) {
      msgEl.style.color = "var(--ink-soft,#5d5340)";
      msgEl.textContent = window.t("auth.gate.changePinToEnableRecovery");
      return;
    }

    msgEl.style.color = "var(--ink-soft,#5d5340)";
    msgEl.textContent = window.t("auth.gate.sending");
    // Bug fix (2026-07-21): pasar instanceId para que el Worker pueda validar
    // la instancia en KV (anti-abuso leve en /recover-pin).
    var _f123owned = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
    const resultado = window.OCEmailRecovery
      ? await window.OCEmailRecovery.enviarCodigo(email, pin, _f123owned.instanceId || "")
      : { enviado: false, codigo: pin };
    if (resultado.enviado) {
      msgEl.style.color = "var(--verde-suave,#2f7a4f)";
      msgEl.textContent = window.tf("auth.gate.pinSentTo", {email: enmascarar(email)});
    } else {
      // Respaldo: EmailJS no configurado o sin internet -- muestra el PIN en pantalla
      msgEl.style.color = "var(--ink,#211c14)";
      msgEl.textContent = window.tf("auth.gate.yourOwnerPin", {code: resultado.codigo});
    }
  }

  // ---------- Logout en el header ----------
  function montarLogout() {
    if (document.getElementById("oc-logout")) return;
    const header = document.querySelector("header");
    if (!header) return;
    // Defensa: retirar cualquier chip previo antes de decidir si va uno nuevo,
    // así nunca quedan dos ni uno con el nombre del operador anterior.
    const chipPrevio = document.getElementById("oc-user-chip");
    if (chipPrevio) chipPrevio.remove();
    const rolChipPrevio = document.getElementById("oc-rol-chip");
    if (rolChipPrevio) rolChipPrevio.remove();
    const b = document.createElement("button");
    b.id = "oc-logout"; b.textContent = window.t("auth.gate.logout");
    b.addEventListener("click", () => cerrarSesion());
    // Si hay un encargado nombrado activo, mostrar su nombre junto al boton Salir
    // para que siempre sea claro quien esta operando el sistema.
    if (window.OCCurrentUser && window.OCCurrentUser.nombre) {
      const chip = document.createElement("span");
      chip.id = "oc-user-chip";
      chip.textContent = window.OCCurrentUser.nombre;
      chip.style.cssText = "font-size:13px;font-weight:700;color:var(--ink,#211c14) !important;"
        + "-webkit-text-fill-color:var(--ink,#211c14) !important;margin-right:6px;"
        + "padding:4px 10px;background:var(--amarillo-claro,#fff3c4);border-radius:20px;";
      header.appendChild(chip);
    }
    // Chip naranja de rol (homologado de AMIGABLE, JFC 2026-07-29: "no tiene
    // el indicador naranja de si el usuario es owner o employee"). Se muestra
    // SIEMPRE, incluso en sesion demo (456) — el usuario pidió que la pill
    // naranja no desaparezca: con 456 debe decir "demo" (JFC 2026-08-27).
    const _rolChipKey = demoSesion
      ? "auth.roleChip.demo"
      : ({ dueno: "auth.roleChip.owner", admin: "auth.roleChip.admin", empleado: "auth.roleChip.employee", contador: "auth.roleChip.accountant" }[rol]);
    if (_rolChipKey) {
      const rc = document.createElement("span");
      rc.id = "oc-rol-chip";
      rc.textContent = window.t(_rolChipKey);
      rc.style.cssText = "font-size:13px;font-weight:700;color:#fff !important;-webkit-text-fill-color:#fff !important;"
        + "margin-right:6px;padding:4px 10px;background:var(--rust-boton,#C0472B);border-radius:20px;"; // 2026-09-26 Linus b5: blanco sobre #E86040 daba 3.4
      header.appendChild(rc);
    }
    header.appendChild(b);
  }

  // ---------- Utilidades ----------
  // Ofusca un correo: primera letra + puntos + dominio (j•••@gmail.com).
  function enmascarar(email) {
    const [u, dom] = String(email).split("@");
    if (!dom) return "•••";
    return `${u.slice(0, 1)}${"•".repeat(Math.max(2, u.length - 1))}@${dom}`;
  }

  // Expuesto para la vista Avanzado (capa contable).
  /* REVALIDAR LICENCIA CON LA APP ABIERTA (v347, auditoría Codex #5). El estado
     pagado ("full") solo llegaba en el heartbeat del login/activación: si JFC
     marcaba la licencia como pagada con la app abierta, la prueba vencida seguía
     rechazando escrituras hasta volver a entrar. Esto repite el MISMO heartbeat
     del login (solo actualiza f123_owned.licenseEstado; no toca datos del
     negocio). Como máximo una vez por minuto; sin red no hace nada. */
  let _revalidadoAt = 0;
  function revalidarLicencia() {
    try {
      if (Date.now() - _revalidadoAt < 60000) return Promise.resolve(null);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(null);
      const ow = JSON.parse(localStorage.getItem("f123_owned") || "null");
      if (!ow || !ow.instanceId) return Promise.resolve(null);
      _revalidadoAt = Date.now();
      return Promise.resolve(heartbeatLogin(ow)).catch(function () { return null; });
    } catch (_) { return Promise.resolve(null); }
  }

  window.OCAuth = {
    revalidarLicencia: revalidarLicencia,
    generarCodigo: generarCodigoSync,
    /* La caja que se formatea sola: mayusculas y guiones puestos al escribir o
       al pegar. JFC, 2026-08-19: "es penoso tener que poner las - manualmente o
       las mayusculas manualmente". Se exporta para que TODOS los campos de
       codigo de la app usen la MISMA, en vez de cada pantalla la suya. */
    mascaraCodigo: _ocMascaraCodigo,
    heartbeat: enviarHeartbeat,
    // 2026-09-25 (canarios F5): la franja del canario en Advanced lee el Sonar del Worker.
    workerUrl: function () { try { return ((localStorage.getItem("f123_cf_worker_url") || "").trim() || OC_WORKER_URL || "").replace(/\/+$/, ""); } catch (_) { return ""; } },
    rolActual: () => rol,
    salir: (m) => cerrarSesion(m), // benchmark #6: la vista del artista tapa el header y necesita su propio "Log out"
    /* JERARQUIA: dueño > admin > encargado (JFC 2026-08-21).
       El admin habia quedado como un encargado con otra insignia: no podia
       crear productos ni perchas, que es justo el trabajo del dia. Debe poder
       hacer TODO lo operativo, y quedarse afuera solo de lo que es del dueño:
       licencia y activacion, correo de recuperacion, promover/degradar, borrar
       miembros del equipo, los porcentajes de los tratos y borrar el negocio.
       Regla para el futuro: si lo que se decide es de OPERACION (inventario,
       ventas, clientes, perchas), va con puedeGestionar(). Si define QUIEN
       manda o cuanta plata se reparte, va con rolActual() === "dueno". */
    puedeGestionar: () => rol === "dueno" || rol === "admin",
    esDemo: () => demoSesion,
    enmascarar,
    listo: () => listo,
    abrirFlujoReset,
    // Expuesto para avanzado-extra.js (registro de WhatsApp, Mejora #5,
    // 2026-07-16): reusa la misma resolucion de URL que enviarHeartbeat
    // (override en localStorage si existe, si no el endpoint ofuscado por
    // defecto) — sin duplicar el string. NO usar esto para guardar datos del
    // negocio en el worker — ver nota "NO CLOUD" al inicio de worker.js.
    workerUrl: () => (localStorage.getItem("f123_cf_worker_url") || "").trim() || OC_WORKER_URL,
    // Pide la subclave contable con su propio teclado (emojis barajados, casillas enmascaradas).
    pedirSubclaveContable() {
      return new Promise((resolve) => {
        // alCerrar garantiza que la Promise se salda por cualquier via de cierre
        // (boton, Escape, click-afuera o guard). Sin esto, un cierre imprevisto
        // dejaba al llamador esperando para siempre y la pantalla muerta.
        const cont = _ocSubgate("oc-sc-modal", { alCerrar: () => resolve(false) });
        if (!cont) { resolve(false); return; }
        cont.innerHTML = `<div class="caja" style="background:var(--blanco-calido,#fbf5e8);border:2px solid var(--brass,#9c7a35);border-radius:8px;padding:26px 22px;max-width:420px;width:100%;text-align:center;">
          <h2 style="font-family:var(--font-display,sans-serif);color:var(--ink,#211c14);font-size:22px;margin:0 0 4px;">${window.t("auth.gate.accountingLayer")}</h2>
          <div class="sub" style="font-size:14px;color:var(--ink-soft,#5d5340);margin-bottom:18px;">${window.t("auth.gate.accountingSubtitle")}</div>
          <div class="oc-slots" id="oc-slots2"><div class="slot"></div><div class="slot"></div><div class="slot"></div></div>
          <div class="oc-pad" id="oc-pad2"></div>
          <div class="oc-acciones"><button id="sc-cancelar">${window.t("auth.gate.cancel")}</button><button id="sc-borrar">${window.t("auth.gate.clear")}</button></div>
          <div class="oc-msg" id="oc-msg2"></div></div>`;
        document.body.appendChild(cont);
        let tec;
        let scTimer = null;
        const pad2 = cont.querySelector("#oc-pad2");
        const slots2 = cont.querySelector("#oc-slots2");
        const msg2 = cont.querySelector("#oc-msg2");
        const btnBorrar2 = cont.querySelector("#sc-borrar");
        const limpiarScTimer = () => { if (scTimer) { clearInterval(scTimer); scTimer = null; } };
        const origCerrar = cont.cerrar;
        cont.cerrar = () => { limpiarScTimer(); origCerrar(); };
        function mostrarBloqueoSub() {
          limpiarScTimer();
          pad2.style.display = "none";
          btnBorrar2.disabled = true;
          const pintar = () => {
            const rem = msRestantesBloqueo();
            if (rem <= 0) {
              limpiarScTimer();
              pad2.style.display = "";
              btnBorrar2.disabled = false;
              msg2.textContent = "";
              tec = montarTeclado(pad2, slots2, alCompletar);
              return;
            }
            msg2.textContent = window.tf ? window.tf("auth.gate.tooManyAttempts", { s: Math.ceil(rem / 1000) }) : ("Too many attempts. Wait " + Math.ceil(rem / 1000) + "s.");
          };
          pintar();
          scTimer = setInterval(pintar, 1000);
        }
        async function alCompletar(code) {
          if (msRestantesBloqueo() > 0) { mostrarBloqueoSub(); return; }
          if (await window.OCSecure.verificarAcct(code)) { registrarExito(); resolve(true); cont.cerrar(); }
          else {
            registrarFallo();
            cont.classList.add("err"); setTimeout(() => cont.classList.remove("err"), 400);
            if (msRestantesBloqueo() > 0) { mostrarBloqueoSub(); return; }
            msg2.textContent = window.t("auth.gate.wrongSubPin");
            tec = montarTeclado(pad2, slots2, alCompletar); // re-baraja
          }
        }
        if (msRestantesBloqueo() > 0) {
          mostrarBloqueoSub();
        } else {
          tec = montarTeclado(pad2, slots2, alCompletar);
        }
        btnBorrar2.addEventListener("click", () => { if (tec && tec.reset) tec.reset(); });
        cont.querySelector("#sc-cancelar").addEventListener("click", () => cont.cerrar());
      });
    },
  };

  /* AUTO-LOGIN TRAS RELOAD (JFC 2026-08-28). Si había sesión activa guardada
     en sessionStorage (ver entrar/cerrarSesion), se restaura al arrancar para
     que el reload forzado de versión NO pase por el candado: se oculta el gate
     INMEDIATAMENTE (sin esperar la migración de claves) y luego se entra. Así
     el refresh forzado aterriza directo en la UI interna, sin flash del candado. */
  (async function () {
    try {
      let ses = null;
      try { ses = JSON.parse(sessionStorage.getItem("f123_sesion") || "null"); } catch (_) {}
      if (ses && ses.rol) {
        // A remembered demo session cannot reopen a real, licensed notebook.
        // Preserve the license and data; return to the PIN gate instead.
        if (ses.rol === "demo" && dispositivoApropiado()) {
          try { sessionStorage.removeItem("f123_sesion"); } catch (_) {}
          try { gate.style.display = "flex"; document.body.style.overflow = ""; } catch (_) {}
          return;
        }
        // Ocultar el candado YA, antes de esperar listo, para que no haya flash.
        try { gate.style.display = "none"; document.body.style.overflow = ""; } catch (_) {}
        await listo;
        if (ses.rol === "artista") {
          let a = null;
          try { a = JSON.parse(sessionStorage.getItem("f123_sesion_artista") || "null"); } catch (_) {}
          if (!a || !a.id) { try { sessionStorage.removeItem("f123_sesion"); } catch (_) {} gate.style.display = ""; return; }
          window.OCCurrentArtista = a;
        }
        entrar(ses.rol);
      }
    } catch (_) {}
  })();
})();
