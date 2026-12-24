/*!
 * plan-pagos-ui.js — friendly-123 · Interfaz de cuotas y abonos
 * ============================================================================
 * Fase B del plan (PLAN-cuotas-2026-08-13.md). El motor esta en plan-pagos.js
 * y este archivo NO calcula nada de dinero: solo pinta lo que el motor deriva.
 * Si algo de aca se borra, ningun saldo ni ninguna cuota se pierde.
 *
 * DONDE VIVE CADA COSA, Y POR QUE (decidido con las reglas de arquitectura de
 * informacion de NN/g, no por gusto):
 *
 *   LA ALERTA va en Hoy. Un contador de cuotas atrasadas en el tablero que el
 *   dueno abre cada manana. Responde el trabajo diario, "a quien llamo hoy",
 *   sin costar un boton de menu. Esconderlo seria "el split equivocado": un
 *   plan de pagos NO es una funcion poco usada.
 *
 *   LA GESTION va dentro de Clientes, con un filtro. No hay boton nuevo en el
 *   menu: cada enlace de navegacion que se agrega empeora las decisiones de
 *   todos los demas, y un plan de pagos ES una cuenta por cobrar con
 *   calendario, no una seccion aparte.
 *
 * COPY (research de cobranza, 2026-08-13): el aviso se encuadra como un olvido,
 * nunca como una falta. "No ha llegado la cuota", jamas "usted no pago". Y los
 * recordatorios se espacian; esta UI no repite nada a diario.
 *
 * NARANJA, NO ROJO: el rojo tiene significado en el semaforo Simon, es
 * emergencia de stock. Un cliente atrasado es "urgente, pronto", que en el
 * lenguaje de esta app es naranja. NO cambiar a rojo.
 * ============================================================================
 */
(function (global) {
  "use strict";

  var COLORES = {
    al_dia:      { bg: "#00C87A", txt: "on track", txtEs: "al día" },
    adelantado:  { bg: "#00C87A", txt: "ahead", txtEs: "adelantado" },
    atrasado:    { bg: "#E86040", txt: "behind", txtEs: "atrasado" },
    /* The plan is done: nothing is owed. No more payments get announced. */
    cumplido:    { bg: "#00C87A", txt: "paid off", txtEs: "pagado" },
    en_revision:   { bg: "#19354B", txt: "Verify balance", txtEs: "Verificar saldo", txtFecha: "Verify plan dates", txtFechaEs: "Verificar fechas" },
    error_lectura: { bg: "#19354B", txt: "Retry read", txtEs: "Reintentar lectura" }
  };

  var css = document.createElement("style");
  css.textContent = "" +
    "#pp-hoy{display:none;margin:0 0 14px;padding:14px 16px;border-radius:14px;background:#FFF1EC;border-left:5px solid #E86040;}" +
    "#pp-hoy.hay{display:block;}" +
    "#pp-hoy .t{font-size:17px;font-weight:800;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin:0 0 4px;}" +
    "#pp-hoy .s{font-size:15px;line-height:1.5;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;margin:0 0 10px;}" +
    "#pp-hoy button{min-height:44px;padding:10px 18px;border:none;border-radius:10px;background:#E86040;" +
      "color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-weight:800;font-size:15px;cursor:pointer;}" +
    ".pp-chip{display:inline-block;font-size:14px;font-weight:700;padding:6px 12px;border-radius:8px;" +
      "color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;}" +
    "#pp-ab-consumos .pp-chip{color:#19354B !important;-webkit-text-fill-color:#19354B !important;}" +
    "#pp-ab-consumos .pp-chip.pp-chip-on{background:#19354B !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;}" +
    ".pp-prox{display:block;font-size:14px;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;margin-top:6px;}" +
    "#pp-filtro{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px;}" +
    "#pp-filtro button,#pp-filtro-reset,#pp-ab-atajos button{min-height:44px;padding:10px 16px;border:2px solid #E2E8ED;border-radius:10px;background:#FFFFFF;" +
      "font-size:14px;font-weight:700;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;cursor:pointer;}" +
    "#pp-ab-atajos:not(:empty){display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;}" +
    "#pp-filtro button.on{background:#0F1923;border-color:#0F1923;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;}" +
    ".pp-modal{position:fixed;inset:0;z-index:9998;background:rgba(15,25,35,.82);display:flex;align-items:center;" +
      "justify-content:center;padding:20px;overflow-y:auto;}" +
    ".pp-modal,.pp-modal *{box-sizing:border-box;}" +
    ".pp-modal .pp-caja{min-width:0;overflow-wrap:anywhere;}" +
    ".pp-modal .pp-fg input,.pp-modal .pp-fg select{min-width:0;max-width:100%;}" +
    ".pp-modal .pp-btn:not(.gris){background:#AD3A20;}" +
    ".pp-modal :focus-visible{outline:3px solid #156B93;outline-offset:2px;}" +
    ".pp-modal .pp-btn:disabled{background:#536575;cursor:wait;}" +
    "#pp-ab-metodos{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;}" +
    "#pp-ab-metodos .pp-mp-chip{flex:1 0 auto;min-height:44px;padding:6px 8px;border:2px solid #19354B;border-radius:12px;" +
      "font-size:14px;font-weight:700;text-transform:none;letter-spacing:normal;cursor:pointer;box-shadow:none;transition:none !important;" +
      "color:#19354B !important;-webkit-text-fill-color:currentColor !important;background:#fff !important;}" +
    "#pp-ab-metodos .pp-mp-chip[aria-pressed=true]{color:#fff !important;background:#19354B !important;}" +
    "#pp-ab-metodos .pp-mp-chip:disabled{border-style:dashed;opacity:.82;cursor:not-allowed;}" +
    "#pp-resumen{white-space:pre-line;font-variant-numeric:tabular-nums;}" +
    "@media(max-width:480px){.pp-modal{padding:10px;}.pp-modal .pp-caja{padding:16px;}.pp-modal .pp-fg{margin-bottom:10px;}}" +
    ".pp-caja{background:#FFFFFF;border-radius:16px;padding:24px 20px;max-width:440px;width:100%;margin:auto;}" +
    ".pp-caja h3{font-size:20px;font-weight:800;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin:0 0 14px;}" +
    ".pp-fg{margin-bottom:14px;}" +
    ".pp-fg label{display:block;font-size:14px;font-weight:700;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;margin-bottom:6px;}" +
    ".pp-fg input,.pp-fg select{width:100%;min-height:44px;padding:10px 12px;border:2px solid #E2E8ED;border-radius:10px;" +
      "font-size:16px;background:#FFFFFF;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;}" +
    ".pp-check{display:flex;align-items:center;gap:10px;min-height:44px;font-size:16px;font-weight:700;" +
      "color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;cursor:pointer;}" +
    ".pp-check input{width:22px;height:22px;}" +
    ".pp-resumen{font-size:15px;line-height:1.5;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;" +
      "background:#F8F9FB;border-left:4px solid #00C87A;border-radius:0 8px 8px 0;padding:12px 14px;margin:0 0 14px;}" +
    ".pp-btn{width:100%;min-height:48px;padding:12px;border:none;border-radius:12px;background:#E86040;" +
      "color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-weight:800;font-size:16px;cursor:pointer;}" +
    ".pp-btn.gris{background:#FFFFFF;border:2px solid #E2E8ED;color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;margin-top:10px;}" +
    ".pp-msg{font-size:15px;font-weight:700;margin:10px 0 0;}" +
    ".pp-anular{display:block;margin-top:8px;min-height:44px;padding:8px 14px;border:2px solid #E2E8ED;" +
      "border-radius:10px;background:#FFFFFF;font-size:14px;font-weight:700;" +
      "color:#2C3E50 !important;-webkit-text-fill-color:#2C3E50 !important;cursor:pointer;}";
  document.head.appendChild(css);

  /* Formateador PLANO, a proposito. El fmtMoney() de index.html devuelve un
     <span> con markup, y este modulo pinta con textContent: usarlo mostraria
     la etiqueta cruda en pantalla. */
  // Pure EC (+593) / US (+1) / E.164 phone normalizer (<1 KB, 0 external deps)
  function normalizarTelefonoWA(raw) {
    var digits = String(raw == null ? "" : raw).replace(/[^\d]/g, "");
    if (!digits) return "";
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.length === 10 && digits.startsWith("09")) return "593" + digits.slice(1);
    if (digits.length === 9 && digits.startsWith("9")) return "593" + digits;
    if (digits.length === 10 && /^[2-9]/.test(digits)) return "1" + digits;
    if (digits.length >= 7 && digits.length <= 15) return digits;
    return "";
  }
  function enlaceWhatsAppRecibo(telefono, mensaje) {
    var num = normalizarTelefonoWA(telefono);
    if (!num) return "";
    return "https://wa.me/" + num + "?text=" + encodeURIComponent(String(mensaje || ""));
  }
  function mostrarReciboAbono(opts) {
    try {
      var prev = document.getElementById("pp-recibo-toast");
      if (prev) prev.remove();
      var es = global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es");
      var caja = document.createElement("div");
      caja.id = "pp-recibo-toast";
      caja.setAttribute("role", "group");
      caja.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:9999;background:#0F1923;color:#FFFFFF;padding:14px 16px;border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,.28);max-width:420px;width:calc(100% - 32px);font-size:14px;";
      var texto = (es ? "Abono de " + fmt(opts.monto) + " registrado" : "Payment of " + fmt(opts.monto) + " recorded") +
        (opts.saldoRestante != null ? (es ? " · Saldo restante: " + fmt(opts.saldoRestante) : " · Remaining: " + fmt(opts.saldoRestante)) : "");
      var p = document.createElement("p");
      p.style.cssText = "margin:0 0 10px;font-weight:700;color:#FFFFFF;";
      p.textContent = texto;
      caja.appendChild(p);
      var fila = document.createElement("div");
      fila.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
      var waUrl = enlaceWhatsAppRecibo(opts.telefono, texto + (opts.nombre ? " (" + opts.nombre + ")" : ""));
      if (waUrl) {
        var a = document.createElement("a");
        a.href = waUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "WhatsApp";
        a.style.cssText = "min-height:36px;padding:8px 14px;border-radius:10px;background:#00C87A;color:#0F1923;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;";
        fila.appendChild(a);
      }
      var cerrarBtn = document.createElement("button");
      cerrarBtn.type = "button";
      cerrarBtn.textContent = es ? "Cerrar" : "Close";
      cerrarBtn.style.cssText = "min-height:36px;padding:8px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#FFFFFF;font-weight:700;cursor:pointer;";
      cerrarBtn.addEventListener("click", function () { try { caja.remove(); } catch (_) {} });
      fila.appendChild(cerrarBtn);
      caja.appendChild(fila);
      document.body.appendChild(caja);
      anunciarRecibo(texto);
      setTimeout(function () { try { if (caja.parentNode) caja.remove(); } catch (_) {} }, 8000);
    } catch (_) {}
  }
  function fmt(n) {
    return "$" + (Number(n) || 0).toFixed(2);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  /* API es un const en el scope de index.html, invisible desde aca. Se replica
     la unica constante que hace falta en vez de exportarla y arriesgar que
     alguien la reasigne desde fuera. */
  var API = "/api";

  function esDueno() {
    try {
      var r = global.OCAuth && global.OCAuth.rolActual && global.OCAuth.rolActual();
      return r === "dueno" || r === "admin";
    } catch (_) { return false; }
  }

  // ---------------------------------------------------------------------------
  // B1 y B4 · el chip del cliente dice el estado, y la proxima cuota en palabras
  // ---------------------------------------------------------------------------
  /* Se engancha DESPUES de pintarSaldoCartera (index.html) en vez de
     reemplazarla: si este archivo no carga, el saldo se sigue viendo igual. */
  function adornar(clienteId, estadoPrometido, vigente) {
    var el = document.getElementById("cartera-" + clienteId);
    if (!el || !global.AMG || !global.AMG.PlanPagos) return;
    // La casilla de avisarme manda: si esta apagada, no se anuncia nada.
    var avisar = true;
    try { avisar = global.AMG.Cartera ? global.AMG.Cartera.alertaActiva(clienteId) : true; } catch (_) {}
    (estadoPrometido ? Promise.resolve(estadoPrometido) : global.AMG.PlanPagos.estadoDelPlan(clienteId)).then(function (e) {
      if ((vigente && !vigente()) || document.getElementById("cartera-" + clienteId) !== el || !e || (!e.hayPlan && e.estado !== "error_lectura")) return;
      if (document.getElementById("pp-chip-" + clienteId)) return;
      var c = COLORES[e.estado] || COLORES.en_revision;
      var esChip = global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es");
      var esAmbigua = e.estado === "en_revision" && (e.fechaAmbigua || e.razonProvisional === "fecha_ambigua");
      var etiqueta = esAmbigua ? (esChip ? c.txtFechaEs : c.txtFecha) : ((esChip && c.txtEs) ? c.txtEs : c.txt);
      var extra = (e.estado === "en_revision" || e.estado === "error_lectura") ? "" : (e.diferencia < 0 ? " " + fmt(-e.diferencia) : (e.diferencia > 0 ? " " + fmt(e.diferencia) : ""));
      var s = document.createElement("span");
      if (avisar || e.estado !== "atrasado") {
        s.id = "pp-chip-" + clienteId;
        s.className = "pp-chip";
        s.style.background = c.bg;
        s.style.marginLeft = "8px";
        s.textContent = etiqueta + extra;
        if (e.estado === "error_lectura") {
          s.style.cursor = "pointer";
          s.setAttribute("role", "button");
          s.addEventListener("click", function () { try { s.remove(); } catch (_) {} adornar(clienteId); });
        }
        el.appendChild(s);
      }
      if (avisar && (e.pendienteVencido > 0 || e.pendienteHoy > 0)) {
        var detalle = document.createElement("span");
        detalle.className = "pp-prox";
        detalle.textContent = [
          e.pendienteVencido > 0 ? (esChip ? "Vencido: " : "Overdue: ") + fmt(e.pendienteVencido) : "",
          e.pendienteHoy > 0 ? (esChip ? "Vence hoy: " : "Due today: ") + fmt(e.pendienteHoy) : ""
        ].filter(Boolean).join(" · ");
        el.appendChild(detalle);
      }
      if (e.proximoVencimiento) {
        var p = document.createElement("span");
        p.className = "pp-prox";
        p.textContent = (esChip ? "Próximo pago: " : "Next payment: ") + fmt(e.montoProximoVencimiento ?? e.montoCuota) + (esChip ? " el " : " on ") +
          global.AMG.PlanPagos.fechaEnPalabras(e.proximoVencimiento);
        el.appendChild(p);
      }
      /* Cancel the agreement. Owner only, same as recording credit: an employee
         does not renegotiate. The engine does NOT delete the old plan, it emits
         plan_pago_anulado, so the history shows there was a renegotiation
         instead of hiding it. And the balance is untouched: cancelling an
         agreement does not forgive a debt. */
      if (esDueno()) {
        var b = document.createElement("button");
        b.className = "pp-anular";
        b.type = "button";
        b.textContent = "Change the plan";
        b.addEventListener("click", function () { modalAnular(clienteId); });
        el.appendChild(b);
      }
    }).catch(function () {});
  }

  var original = global.pintarSaldoCartera;
  if (typeof original === "function") {
    global.pintarSaldoCartera = function (clienteId) {
      var el = document.getElementById("cartera-" + clienteId);
      var scope = function () { return JSON.stringify([global.OC_AUTH_SESSION_EPOCH || 0, global.OCAuth?.rolActual?.(), global.OCAuth?.usuarioActual?.()?.id, global.OCTienda?.cuadernoId?.(), global.OCTienda?.licenciaActual?.()]); };
      var contexto = scope(), estadoPrometido = arguments[2];
      var r = original.apply(this, arguments), lectura = el && el.__carteraLectura;
      var vigente = function () { return el && document.getElementById("cartera-" + clienteId) === el && el.__carteraLectura === lectura && contexto === scope(); };
      Promise.resolve(r).then(function (ok) { if (ok !== false && vigente()) adornar(clienteId, estadoPrometido, vigente); }).catch(function () {});
      return r;
    };
  }

  // ---------------------------------------------------------------------------
  // B2 · acordar el plan en el mismo momento en que se fia
  // ---------------------------------------------------------------------------
  // Mount the live region before a payment. Inserting an already-populated
  // status when the dialog closes can leave screen readers silent.
  function prepararAviso() {
    var aviso = document.getElementById("pp-aviso-recibo");
    if (!aviso) {
      aviso = document.createElement("div");
      aviso.id = "pp-aviso-recibo";
      aviso.setAttribute("role", "status");
      aviso.setAttribute("aria-atomic", "true");
      aviso.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);";
      document.body.appendChild(aviso);
    }
    aviso.textContent = "";
    return aviso;
  }

  function anunciarRecibo(texto) {
    var aviso = prepararAviso();
    var mensaje = document.createTextNode(texto);
    aviso.appendChild(mensaje);
    setTimeout(function () { mensaje.remove(); }, 8000);
  }

  // Keep keyboard navigation inside the active form. Recompute the ends on
  // each Tab because recovery, payment shortcuts and plan fields are dynamic.
  function focoFormulario(m) {
    var origen = document.activeElement;
    prepararAviso();
    var caja = m.querySelector(".pp-caja");
    caja.setAttribute("aria-modal", "true");
    caja.tabIndex = -1;
    // A control can be disabled while recovering a receipt or saving a charge.
    // Keep focus on a neutral target, never on a submit button.
    function conservarFoco() {
      if (m.isConnected && document.activeElement === document.body) caja.focus({preventScroll:true});
    }
    m.addEventListener("focusout", function (ev) {
      if (!ev.relatedTarget) Promise.resolve().then(conservarFoco);
    });
    m.addEventListener("keydown", function (ev) {
      if (ev.key !== "Tab" || ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      var controles = Array.prototype.filter.call(
        m.querySelectorAll("button,input,select,textarea,a[href],[tabindex]"),
        function (el) { return el.tabIndex >= 0 && !el.disabled && el.getClientRects().length; }
      );
      var primero = controles[0], ultimo = controles[controles.length - 1];
      if (primero && (document.activeElement === caja || document.activeElement === (ev.shiftKey ? primero : ultimo))) {
        ev.preventDefault();
        (ev.shiftKey ? ultimo : primero).focus();
      }
    });
    return function () {
      if (!m.isConnected) return;
      var devolver = m.contains(document.activeElement) || document.activeElement === document.body;
      m.remove();
      if (devolver && origen && origen.isConnected) origen.focus();
    };
  }

  /* Reemplaza el prompt() del fiado por un modal de verdad. El plan se acuerda
     cuando se fia, en la vida real: ponerlo en otra pantalla garantiza que
     nadie lo use. */
  function modalFiar(clienteId, nombre) {
    if (document.getElementById("pp-modal-fiar")) return;
    var es = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
    var m = document.createElement("div");
    m.className = "pp-modal";
    m.id = "pp-modal-fiar";
    m.innerHTML =
      '<div class="pp-caja" role="dialog" aria-labelledby="pp-titulo">' +
        '<h3 id="pp-titulo">' + (es ? 'Anotar fiado para ' : 'Record debt (fiado) for ') + esc(nombre) + '</h3>' +
        '<div class="pp-fg"><label for="pp-monto">' + (es ? "Monto del fiado" : "How much") + '</label>' +
          '<input id="pp-monto" type="number" inputmode="decimal" min="0.01" step="any"></div>' +
        '<div class="pp-fg"><label for="pp-motivo">' + (es ? "Motivo (opcional)" : "Reason (optional)") + '</label>' +
          '<input id="pp-motivo" type="text" maxlength="300" autocomplete="off"></div>' +
        '<label class="pp-check"><input type="checkbox" id="pp-conplan"> ' + (es ? "Acordar un plan de pagos" : "Set up a payment plan") + '</label>' +
        '<div id="pp-campos" style="display:none;margin-top:12px;">' +
          '<div class="pp-fg"><label for="pp-cuotas">' + (es ? "Número de cuotas" : "Number of payments") + '</label>' +
            '<input id="pp-cuotas" type="number" inputmode="numeric" min="1" max="120" step="1" value="3"></div>' +
          '<div class="pp-fg"><label for="pp-frec">' + (es ? "Frecuencia" : "How often") + '</label>' +
            '<select id="pp-frec"><option value="mensual">' + (es ? "Mensual" : "Monthly") + '</option>' +
            '<option value="quincenal">' + (es ? "Quincenal" : "Every two weeks") + '</option>' +
            '<option value="semanal">' + (es ? "Semanal" : "Weekly") + '</option></select></div>' +
          '<div class="pp-fg"><label for="pp-desde">' + (es ? "Primer vencimiento" : "First payment due") + '</label>' +
            '<input id="pp-desde" type="date"></div>' +
          '<div class="pp-fg"><label for="pp-gracia">' + (es ? "Días de atraso antes del aviso" : "Start warning after how many days late") + '</label>' +
            '<input id="pp-gracia" type="number" inputmode="numeric" min="0" step="1" value="0"></div>' +
          '<p class="pp-resumen" id="pp-resumen" role="status"></p>' +
        '</div>' +
        '<button type="button" class="pp-btn" id="pp-ok">' + (es ? "Guardar fiado" : "Record") + '</button>' +
        '<button type="button" class="pp-btn gris" id="pp-cancel">' + (es ? "Cancelar" : "Cancel") + '</button>' +
        '<p class="pp-msg" id="pp-msg" role="status"></p>' +
      '</div>';
    var retirarFormulario = focoFormulario(m);
    document.body.appendChild(m);

    var $ = function (id) { return m.querySelector("#" + id); };
    var hoy = new Date();
    $("pp-desde").value = new Date(hoy.getTime() - hoy.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    // Capture the session and durable generation before enabling a credit.
    var enCurso = false, apertura, aperturaError, recuperacionPlan;
    var claveFiar = {clientId: String(clienteId), kind: "credit", includePlan:true};
    $("pp-ok").disabled = true;
    _pagoIDB(true).then(async function (ctx) {
      if (!ctx || !ctx.store) throw new Error("Durable credit storage unavailable.");
      _pagoMismaSesion(ctx);
      var foto = await ctx.store.observe(claveFiar);
      _pagoMismaSesion(ctx);
      apertura = {ctx:ctx, generation:foto.generation, value:foto.value, plan:foto.plan};
      var guardado = foto.value || foto.plan;
      if (guardado) {
        var acuerdo = guardado.planAcordado;
        if ((!foto.value && !acuerdo) || (foto.plan && canonicalPaymentJSON(foto.plan) !== canonicalPaymentJSON(guardado)) ||
            !Number.isFinite(guardado.monto) || !Number.isSafeInteger(Math.round(guardado.monto * 100)) ||
            Math.round(guardado.monto * 100) < 1 || typeof guardado.motivo !== "string" ||
            !guardado.opId || guardado.firma !== JSON.stringify([String(clienteId), Math.round(guardado.monto * 100), guardado.motivo]))
          throw new Error("Invalid pending credit");
        $("pp-monto").value = guardado.monto;
        $("pp-motivo").value = guardado.motivo;
        if (acuerdo) {
          $("pp-cuotas").value = acuerdo.numCuotas;
          $("pp-frec").value = acuerdo.frecuencia;
          $("pp-desde").value = acuerdo.primerVencimiento;
          $("pp-gracia").value = acuerdo.avisarDesdeDias;
          if ((acuerdo.repartoCuotas !== undefined && acuerdo.repartoCuotas !== "resto-final-v1") ||
              !Number.isSafeInteger(acuerdo.numCuotas) || acuerdo.numCuotas < 1 ||
              !$("pp-frec").value || !$("pp-desde").value ||
              !Number.isFinite(acuerdo.avisarDesdeDias) || acuerdo.avisarDesdeDias < 0)
            throw new Error("Invalid pending terms");
          resumir();
        }
        $("pp-conplan").checked = !!acuerdo;
        $("pp-campos").style.display = acuerdo ? "block" : "none";
        congelar();
        if (!foto.value) {
          recuperacionPlan = guardado;
          $("pp-msg").textContent = es ? "Verifica el fiado y recupera el plan sin repetir el cargo." : "Verify the debt and restore the plan without another charge.";
          $("pp-ok").textContent = es ? "Recuperar plan" : "Restore plan";
        } else {
          $("pp-msg").textContent = es ? "Hay un fiado pendiente de confirmar. Revisa y confirma la misma referencia." : "A credit is pending confirmation. Review and confirm the same reference.";
          $("pp-ok").textContent = es ? "Confirmar pendiente" : "Confirm pending credit";
        }
      }
      $("pp-ok").disabled = false;
    }).catch(function (e) {
      aperturaError = e;
      try { console.error("[modalFiar:open]", e); } catch (_) {}
      $("pp-msg").textContent = es ? "No se puede guardar el fiado. Cierra y vuelve a abrir; no borres datos." : "Credit cannot be saved. Close and reopen; do not clear data.";
    });

    function cerrar() { if (enCurso) return; document.removeEventListener("keydown", onKey, true); retirarFormulario(); }
    function onKey(ev) {
      if (ev.key === "Escape" || ev.key === "Esc") { ev.stopPropagation(); cerrar(); }
      if (ev.key !== "Enter" || ev.isComposing ||
          (ev.target !== $("pp-monto") && ev.target !== $("pp-motivo"))) return;
      ev.preventDefault();
      if (!ev.repeat) $("pp-ok").click();
    }
    document.addEventListener("keydown", onKey, true);
    m.addEventListener("click", function (ev) { if (ev.target === m) cerrar(); });
    $("pp-cancel").addEventListener("click", cerrar);

    function congelar() {
      $("pp-monto").readOnly = $("pp-motivo").readOnly = true;
      ["pp-conplan", "pp-cuotas", "pp-frec", "pp-desde", "pp-gracia"].forEach(function (id) { $(id).disabled = true; });
    }
    function importeValido(monto) {
      // Older builds persisted the raw decimal. Only replay the exact stored
      // value, which is compared again with the durable snapshot before POST.
      var previo = apertura && (apertura.value || apertura.plan);
      if (previo && monto === previo.monto) return true;
      return monto > 0 && Number.isSafeInteger(Math.round(monto * 100)) && Math.round(monto * 100) / 100 === monto;
    }
    function politicaAnterior() {
      var intento = apertura && (apertura.value || apertura.plan);
      return !!(intento && intento.planAcordado && intento.planAcordado.repartoCuotas === undefined);
    }
    function errorCuotas(total, n) {
      if (politicaAnterior()) return "";
      if (n > 120) return es ? "El máximo es 120 cuotas." : "Enter up to 120 payments.";
      if (n > Math.round(total * 100)) return es ? "Cada cuota debe ser de al menos $0.01. Reduce el número de cuotas." :
        "Each payment must be at least $0.01. Choose fewer payments.";
      return "";
    }
    function resumir() {
      var total = Number($("pp-monto").value), n = Number($("pp-cuotas").value);
      var salida = $("pp-resumen");
      if (!importeValido(total)) { salida.textContent = es ? "Ingresa el monto con hasta dos decimales." : "Enter the amount with up to two decimals."; return; }
      if (!Number.isSafeInteger(n) || n < 1) { salida.textContent = es ? "Ingresa un número entero de cuotas." : "Enter a whole number of payments."; return; }
      var error = errorCuotas(total, n);
      if (error) { salida.textContent = error; return; }
      if (n === 1) { salida.textContent = (es ? "1 cuota de " : "1 payment of ") + fmt(total); return; }
      var cents = Math.round(total * 100), groups = [];
      function group(size, amount) {
        if (size) groups.push(size + " × " + fmt(amount / 100));
      }
      if (politicaAnterior()) {
        // An unconfirmed legacy receipt must resume with its original rounding.
        cents = Math.round(+total.toFixed(2) * 100);
        var regular = Math.round(+(total / n).toFixed(2) * 100);
        var count = regular ? Math.min(n - 1, Math.floor(cents / regular)) : n - 1;
        var rest = cents - count * regular;
        if (rest === regular) { count++; rest = 0; }
        group(count, regular);
        if (rest) group(1, rest);
        group(n - count - (rest ? 1 : 0), 0);
      } else {
        var base = Math.floor(cents / n), extras = cents % n;
        group(n - extras, base);
        group(extras, base + 1);
      }
      var labels = es ? {mensual:"cuotas mensuales",quincenal:"cuotas quincenales",semanal:"cuotas semanales"}
        : {mensual:"monthly payments",quincenal:"biweekly payments",semanal:"weekly payments"};
      salida.textContent = fmt(total) + " · " + n + " " + labels[$("pp-frec").value] + "\n" + groups.join(" + ");
    }
    ["pp-monto", "pp-cuotas", "pp-frec"].forEach(function (id) {
      $(id).addEventListener("input", resumir);
      $(id).addEventListener("change", resumir);
    });
    $("pp-conplan").addEventListener("change", function () {
      $("pp-campos").style.display = this.checked ? "block" : "none";
      if (this.checked) resumir();
    });

    $("pp-ok").addEventListener("click", function (ev) {
      var btn = ev.currentTarget;
      if (btn.disabled) return;
      var msg = $("pp-msg");
      var es = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
      if (recuperacionPlan) {
        var pendiente = recuperacionPlan, ctxRecuperacion = apertura.ctx;
        var datosRecuperados = pendiente.planAcordado;
        btn.disabled = true; enCurso = true;
        Promise.resolve().then(async function () {
          _pagoMismaSesion(ctxRecuperacion); _pagoAutorizarCobro();
          var actual = await ctxRecuperacion.store.observe(claveFiar);
          _pagoMismaSesion(ctxRecuperacion);
          if (actual.value || canonicalPaymentJSON(actual.plan) !== canonicalPaymentJSON(pendiente))
            throw new Error("Pending credit or recovery reference changed");
          await global.AMG.PlanPagos.crearPlan(clienteId, {montoTotal:pendiente.monto,
            recuperarPlanAnterior:datosRecuperados.repartoCuotas === undefined,
            numCuotas:datosRecuperados.numCuotas, frecuencia:datosRecuperados.frecuencia,
            primerVencimiento:new Date(datosRecuperados.primerVencimiento + "T00:00:00"),
            avisarDesdeDias:datosRecuperados.avisarDesdeDias, motivo:pendiente.motivo,
            referenciaFiado:pendiente.opId, soloSiSinPlan:true});
          _pagoMismaSesion(ctxRecuperacion);
          if (!await ctxRecuperacion.store.removeIfOp({clientId:claveFiar.clientId, kind:"credit-plan", expectedOpId:pendiente.opId}))
            throw new Error("Payment plan recovery reference changed");
        }).then(function () {
          enCurso = false; cerrar();
          anunciarRecibo(es ? "Plan de pagos recuperado." : "Payment plan restored.");
          if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
          refrescarHoy();
        }).catch(function (err) {
          enCurso = false; btn.disabled = false;
          try { console.error("[modalFiar:recuperarPlan]", err); } catch (_) {}
          msg.style.color = "#B0183E";
          var es409 = !!(err && err.status === 409);
          msg.textContent = es409
            ? (es ? "Ya existe un plan activo distinto para este cliente. Revisa el historial antes de reintentar." : "A different active plan already exists for this customer. Review history before retrying.")
            : (es ? "No se pudo recuperar el plan. Revisa si ya existe un plan para este cliente antes de reintentar." : "Could not restore the plan. Check for an existing plan before retrying.");
          var prevEsc = document.getElementById("pp-archivar-409");
          if (prevEsc) prevEsc.remove();
          if (es409 && ctxRecuperacion && ctxRecuperacion.store && typeof ctxRecuperacion.store.archiveConflictingPlan === "function") {
            var btnEsc = document.createElement("button");
            btnEsc.type = "button";
            btnEsc.id = "pp-archivar-409";
            btnEsc.style.cssText = "margin-top:8px;width:100%;min-height:40px;padding:8px 12px;border-radius:10px;border:1.5px solid #B0183E;background:#FFF7F8;color:#8A1432;font-weight:700;cursor:pointer;";
            btnEsc.textContent = es ? "Archivar aviso y desbloquear cliente" : "Archive notice & unlock customer";
            btnEsc.addEventListener("click", function () {
              if (btnEsc.disabled) return;
              var q = es
                ? "¿Confirmas que el cliente ya tiene un plan activo válido y deseas archivar este aviso pendiente para desbloquearlo?"
                : "Confirm this customer already has a valid active plan and archive this pending notice to unlock them?";
              var confirmar = typeof global.ocConfirm === "function" ? global.ocConfirm(q) : Promise.resolve(confirm(q));
              Promise.resolve(confirmar).then(function (ok) {
                if (!ok) return;
                btnEsc.disabled = true; enCurso = true;
                return Promise.resolve().then(async function () {
                  _pagoMismaSesion(ctxRecuperacion); _pagoAutorizarCobro();
                  await ctxRecuperacion.store.archiveConflictingPlan({
                    clientId: claveFiar.clientId,
                    expectedOpId: pendiente.opId,
                    reason: "active-plan-409"
                  });
                  try { if (global.F123Diag && global.F123Diag.log) global.F123Diag.log("PLAN_409_ARCHIVED", { kind: "credit-plan" }); } catch (_) {}
                }).then(function () {
                  enCurso = false; cerrar();
                  if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
                  refrescarHoy();
                }).catch(function (e2) {
                  enCurso = false; btnEsc.disabled = false;
                  try { console.error("[modalFiar:archivar409]", e2); } catch (_) {}
                  msg.textContent = es ? "No se pudo archivar el aviso. Revisa tu conexión o recarga." : "Could not archive the notice. Check your session or reload.";
                });
              });
            });
            if (msg.parentNode) msg.parentNode.insertBefore(btnEsc, msg.nextSibling);
          }
        });
        return;
      }
      var monto = Number($("pp-monto").value);
      if (!importeValido(monto)) {
        msg.style.color = "#B0183E";
        msg.textContent = es ? "Ingresa un monto positivo con hasta dos decimales." : "Enter a positive amount with up to two decimals.";
        $("pp-monto").focus();
        return;
      }
      var conPlan = $("pp-conplan").checked;
      var motivo = $("pp-motivo").value || "";

      /* HUECO LUIS (2026-08-13): validar el plan ANTES de tocar el dinero.
         Antes se cobraba primero y se validaba despues, asi que un campo vacio
         dejaba el cargo hecho, un error tecnico en pantalla, y cada reintento
         volvia a fiar. Aca no se toca un centavo hasta que el plan cierre. */
      var nCuotas = 0, fechaPlan = null;
      if (conPlan) {
        nCuotas = Number($("pp-cuotas").value);
        if (!Number.isSafeInteger(nCuotas) || nCuotas < 1) {
          msg.style.color = "#B0183E";
          msg.textContent = es ? "Ingresa al menos una cuota, sin decimales." : "Enter a whole number of payments, at least one.";
          $("pp-cuotas").focus();
          return;
        }
        var errorPlan = errorCuotas(monto, nCuotas);
        if (errorPlan) {
          msg.style.color = "#B0183E";
          msg.textContent = errorPlan;
          $("pp-cuotas").focus();
          return;
        }
        var gracia = Number($("pp-gracia").value), fechaElegida = $("pp-desde").value;
        var acuerdoPrevio = apertura && apertura.value && apertura.value.planAcordado;
        if ((!Number.isSafeInteger(gracia) || gracia < 0) && (!acuerdoPrevio || gracia !== acuerdoPrevio.avisarDesdeDias)) {
          msg.style.color = "#B0183E";
          msg.textContent = es ? "Ingresa días completos, desde cero." : "Enter zero or more whole days.";
          $("pp-gracia").focus();
          return;
        }
        fechaPlan = new Date(fechaElegida + "T00:00:00");
        if (isNaN(fechaPlan.getTime())) {
          msg.style.color = "#B0183E";
          msg.textContent = es ? "Elige el primer vencimiento." : "Pick the date of the first payment.";
          $("pp-desde").focus();
          return;
        }
      }

      /* El cargo va PRIMERO y el plan despues, a proposito: si el plan falla,
         la deuda igual quedo registrada. Al reves se perderia el dinero.
         Custodia opId write-ahead: cada intento reutiliza el mismo opId al reintentar. */
      var firmaFiar = JSON.stringify([String(clienteId), Math.round(monto * 100), String(motivo)]);
      var planDatos = conPlan ? {montoTotal:monto, numCuotas:nCuotas, frecuencia:$("pp-frec").value,
        primerVencimiento:fechaPlan, avisarDesdeDias:gracia, motivo:motivo} : null;
      btn.disabled = true;
      enCurso = true;
      btn.textContent = es ? "Guardando..." : "Saving...";
      congelar();
      var cargoConfirmado = false, enviado = false;
      var intentoActual;
      Promise.resolve().then(async function () {
        if (aperturaError || !apertura) throw aperturaError || new Error("Credit observation unavailable");
        var ctx = apertura.ctx;
        _pagoMismaSesion(ctx);
        _pagoAutorizarCobro();
        var actual = await ctx.store.observe(claveFiar);
        _pagoMismaSesion(ctx);
        if (actual.generation !== apertura.generation) throw new Error("Credit reference changed; close and reopen.");
        var previo = actual.value;
        var esperado = m._intentoFiar || apertura.value;
        if (previo) {
          if (!esperado || previo.opId !== esperado.opId || previo.firma !== firmaFiar ||
              previo.monto !== monto || previo.motivo !== motivo ||
              canonicalPaymentJSON(previo) !== canonicalPaymentJSON(esperado))
            throw new Error("Pending credit differs; review original reference.");
          intentoActual = previo;
        } else {
          if (esperado) throw new Error("Original credit reference disappeared; review history.");
          var opFiar = (global.crypto && typeof global.crypto.randomUUID === "function")
            ? ("customer-credit:" + global.crypto.randomUUID())
            : ("customer-credit:" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10));
          intentoActual = {opId:opFiar, firma:firmaFiar, monto:monto, motivo:motivo,
            planAcordado:planDatos ? {repartoCuotas:"resto-final-v1", numCuotas:nCuotas, frecuencia:planDatos.frecuencia,
              primerVencimiento:fechaElegida, avisarDesdeDias:planDatos.avisarDesdeDias} : null};
          m._intentoFiar = intentoActual;
          await ctx.store.putIfAbsent({clientId:claveFiar.clientId, kind:"credit", value:intentoActual, expectedGeneration:apertura.generation});
        }
        // Require exact durable readback, then revalidate the active identity.
        var comprobado = await ctx.store.observe(claveFiar);
        if (comprobado.generation !== apertura.generation ||
            canonicalPaymentJSON(comprobado.value) !== canonicalPaymentJSON(intentoActual))
          throw new Error("Credit durable readback mismatch.");
        m._intentoFiar = intentoActual;
        if (Object.prototype.hasOwnProperty.call(intentoActual, "planAcordado")) {
          var acordado = intentoActual.planAcordado;
          planDatos = acordado ? {montoTotal:intentoActual.monto, numCuotas:acordado.numCuotas,
            recuperarPlanAnterior:acordado.repartoCuotas === undefined,
            frecuencia:acordado.frecuencia, primerVencimiento:new Date(acordado.primerVencimiento + "T00:00:00"),
            avisarDesdeDias:acordado.avisarDesdeDias, motivo:intentoActual.motivo} : null;
        }
        $("pp-monto").readOnly = $("pp-motivo").readOnly = true;
        _pagoMismaSesion(ctx);
        _pagoAutorizarCobro();
        enviado = true;
        var res = await fetch(API + "/clientes/" + clienteId + "/fiar", {
          method:"POST", headers:{"X-F123-Receipt":"only", "Content-Type":"application/json"},
          body:JSON.stringify({monto:intentoActual.monto, motivo:intentoActual.motivo, opId:intentoActual.opId})
        });
        var r = await res.json();
        if (!res.ok || !r || r.error || r.opId !== intentoActual.opId ||
            typeof r.movimientoId !== "string" || !r.movimientoId.trim())
          throw new Error("Credit receipt unavailable or incompatible.");
        cargoConfirmado = true;
        _pagoMismaSesion(ctx);
        // Only the tab that removes this exact receipt may create the optional plan.
        var liberado = await ctx.store.removeIfOp({clientId:claveFiar.clientId, kind:"credit", expectedOpId:intentoActual.opId});
        _pagoMismaSesion(ctx);
        if (!liberado) throw new Error("Credit already confirmed elsewhere; review before creating a plan.");
        if (planDatos) {
          if (intentoActual.planAcordado) planDatos.referenciaFiado = intentoActual.opId;
          await global.AMG.PlanPagos.crearPlan(clienteId, planDatos);
          if (intentoActual.planAcordado) {
            _pagoMismaSesion(ctx);
            var planLiberado = await ctx.store.removeIfOp({clientId:claveFiar.clientId, kind:"credit-plan", expectedOpId:intentoActual.opId});
            if (!planLiberado) throw new Error("Payment plan recovery reference unavailable");
          }
        }
      }).then(function () {
        enCurso = false;
        cerrar();
        anunciarRecibo(es ? "Fiado de " + fmt(monto) + " registrado." : "Debt of " + fmt(monto) + " recorded.");
        if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
        refrescarHoy();
      }).catch(function (e) {
        enCurso = false;
        if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
        refrescarHoy();
        msg.style.color = "#B0183E";
        if (cargoConfirmado) {
          btn.disabled = true;
          msg.textContent = planDatos
            ? (es ? "Fiado confirmado. El acuerdo quedó respaldado; cierra y vuelve a abrir Anotar fiado para recuperar el plan sin duplicar la deuda."
                  : "Credit confirmed. The plan was backed up; close and reopen Record debt to restore the plan without duplicating the charge.")
            : (es ? "Fiado confirmado. Revisa el historial y el plan antes de registrar otro. No lo dupliques."
                  : "Credit confirmed. Review history and the plan before recording another. Do not duplicate it.");
        } else {
          btn.disabled = !enviado;
          btn.textContent = es ? "Reintentar" : "Try again";
          msg.textContent = enviado
            ? (es ? "Fiado por confirmar. Reintenta solo esta referencia o revisa el historial." : "Credit awaiting confirmation. Retry only this reference or review history.")
            : (es ? "No se envió el fiado. Cierra y vuelve a abrir para revisar la referencia. No borres datos." : "Credit not sent. Close and reopen to review the reference. Do not clear data.");
        }
      });
    });

    $("pp-monto").focus();
  }
  global.fiarCliente = modalFiar;

  /* Abonar tambien pasa a modal. Con prompt() no se puede mostrar cuanto debe
     ni cuanto falta para la cuota, que es justo lo que hace falta saber en el
     momento de recibir la plata. Y desentonaba con el modal de fiar. */
  // The payment write-ahead reference is mandatory: if browser storage is full,
  // never send money and never expose a raw QuotaExceededError to the customer.
  // A confirmed receipt is a DIFFERENT state: it must never claim "no payment".
  function guardarReferenciaPago(clave, dato, cobroConfirmado) {
    var txt = JSON.stringify(dato);
    try {
      localStorage.setItem(clave, txt);
      if (localStorage.getItem(clave) !== txt) throw new Error("write/readback mismatch");
    } catch (_) {
      var es = global.OCI18n && String(global.OCI18n.locale()).startsWith("es");
      var e = new Error(cobroConfirmado
        ? (es ? "Pago posiblemente registrado; falta guardar su asignación. No lo cobres de nuevo. Conserva el historial y avisa al responsable." : "Payment may be recorded; its allocation could not be saved. Do not charge again. Preserve the history and contact the owner.")
        : (es ? "No se envió este pago: el almacenamiento del navegador está lleno. No reintentes ni borres datos; avisa al responsable." : "This payment was not sent: browser storage is full. Do not retry or clear data; contact the owner."));
      e.codigo = "F123_REFERENCIA_PAGO_NO_GUARDADA";
      e.cobroConfirmado = !!cobroConfirmado;
      throw e;
    }
  }
  // P0 Belén / Safari QuotaExceeded: payment intents live in transactional IDB.
  // Never infer a customer account from a stale key in another notebook.
  // The store contains a hash of the active business+device identity, not PINs.
  function _pagoAutorizarCobro() {
    // Hermes P0: this guard must run even on the pre-v792 localStorage fallback.
    // Missing IndexedDB, WebCrypto or notebook metadata is NOT a role grant.
    var r = global.OCAuth && global.OCAuth.rolActual && global.OCAuth.rolActual();
    if (r !== "dueno" && r !== "admin" && r !== "empleado") {
      var es = global.OCI18n && String(global.OCI18n.locale()).startsWith("es");
      throw new Error(es
        ? "Tu rol no está autorizado para registrar fiados o abonos. Pide al dueño o administrador que lo realice."
        : "Your role is not authorized to record credit or payments. Ask the owner or an admin.");
    }
  }
  function _pagoIdentidad(permitirLocal) {
    var owned;
    try { owned = JSON.parse(localStorage.getItem("f123_owned") || "null"); } catch (_) { return null; }
    if (!owned || !owned.licenseCode || !owned.instanceId) {
      if (!permitirLocal || localStorage.getItem("f123_owned") !== null ||
          localStorage.getItem("f123_tienda_activa")) return null;
      var tiendaLocal = global.OCTienda;
      var rolLocal = global.OCAuth && global.OCAuth.rolActual && global.OCAuth.rolActual();
      if ((rolLocal !== "dueno" && rolLocal !== "admin") || !tiendaLocal ||
          typeof tiendaLocal.esUnida !== "function" || tiendaLocal.esUnida() !== false ||
          typeof tiendaLocal.licenciaActual !== "function" || tiendaLocal.licenciaActual() ||
          typeof tiendaLocal.cuadernoId !== "function") return null;
      var localId = String(tiendaLocal.cuadernoId() || "");
      if (!/^local-[A-Za-z0-9_-]{6,128}$/.test(localId) ||
          localStorage.getItem("f123_caja_cuaderno_local") !== localId ||
          localStorage.getItem("f123_owned") !== null ||
          localStorage.getItem("f123_tienda_activa")) return null;
      return {identidad:"local-credit" + "\u0000" + localId, rol:rolLocal, legacyAmbiguo:false, localOnly:true};
    }
    // The active notebook, not f123_owned, owns the money. A joined device may
    // retain a different commercial owner license in f123_owned.
    var licenciaPropia = String(owned.licenseCode).trim().toUpperCase().replace(/\s+/g, "");
    var tienda = global.OCTienda;
    var licencia = tienda && typeof tienda.licenciaActual === "function"
      ? String(tienda.licenciaActual() || "").trim().toUpperCase().replace(/\s+/g, "")
      : (localStorage.getItem("f123_tienda_activa") ? "" : licenciaPropia);
    var instancia = String(owned.instanceId);
    if (!licencia || !/^[A-Za-z0-9_-]{6,128}$/.test(instancia))
      throw new Error("Identidad del cuaderno activo no certificada; conserva el pago para revisar.");
    var rol = global.OCAuth && global.OCAuth.rolActual && global.OCAuth.rolActual();
    if (rol !== "dueno" && rol !== "admin" && rol !== "empleado")
      throw new Error("Sesión de tienda no autorizada; conserva el pago para revisar.");
    return { identidad: licencia + "\u0000" + instancia, rol: rol,
      // Legacy localStorage payment references were not scoped to a license;
      // an old reference cannot prove which shop owns it after a join/switch.
      legacyAmbiguo: licencia !== licenciaPropia };
  }
  var _pagoIDBCache = null;
  async function _pagoIDB(permitirLocal) {
    _pagoAutorizarCobro(); // authorize BEFORE falling back to localStorage or cache
    var activo = _pagoIdentidad(permitirLocal), generacion = generacionSesionPlanes;
    if (!activo) {
      if (localStorage.getItem("f123_tienda_activa")) throw new Error("Payment intent conflict: active notebook identity unavailable.");
      return null; // historical/local-only installs retain their old path
    }
    if (_pagoIDBCache && _pagoIDBCache.tienda === activo.identidad &&
        _pagoIDBCache.rol === activo.rol && _pagoIDBCache.generacion === generacion &&
        _pagoIDBCache.legacyAmbiguo === activo.legacyAmbiguo) {
      return _pagoIDBCache.promise;
    }
    var entrada = { tienda: activo.identidad, rol: activo.rol, generacion: generacion, legacyAmbiguo: activo.legacyAmbiguo, localOnly: activo.localOnly, promise: null };
    entrada.promise = (async function () {
      if (!global.indexedDB || !global.crypto || !global.crypto.subtle) {
        if (activo.legacyAmbiguo) throw new Error("Payment intent conflict: durable storage required for a joined notebook.");
        return { tienda: activo.identidad, rol: activo.rol, generacion: generacion, legacyAmbiguo: false, localOnly: activo.localOnly, store: null };
      }
      var bytes = new TextEncoder().encode("f123-credit-intent-v1:" + activo.identidad);
      var hash = new Uint8Array(await global.crypto.subtle.digest("SHA-256", bytes));
      var namespace = Array.from(hash, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      var modulo = await import("./pago-intento-idb.mjs");
      return { tienda: activo.identidad, rol: activo.rol, generacion: generacion,
        legacyAmbiguo: activo.legacyAmbiguo, localOnly: activo.localOnly,
        store: modulo.createPaymentIntentStore({indexedDB: global.indexedDB, namespace: namespace}) };
    })().catch(function (err) {
      if (_pagoIDBCache === entrada) _pagoIDBCache = null;
      throw err;
    });
    _pagoIDBCache = entrada;
    return entrada.promise;
  }
  function _pagoMismaSesion(ctx) {
    if (!ctx) return;
    var ahora = _pagoIdentidad(ctx.localOnly === true);
    if (!ahora || ahora.identidad !== ctx.tienda || ahora.rol !== ctx.rol || generacionSesionPlanes !== ctx.generacion)
      throw new Error("La sesión de esta tienda cambió; no reintentes el cobro con otra identidad.");
  }
function canonicalPaymentJSON(dato){
 return JSON.stringify(dato,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
  function _pagoSinRecibo(dato) {
    var copia = Object.assign({}, dato);
    delete copia.abonoId;
    return canonicalPaymentJSON(copia);
  }
  function _pagoCompatibles(a, b) {
    return a && b && a.opId === b.opId && _pagoSinRecibo(a) === _pagoSinRecibo(b) &&
      (!a.abonoId || !b.abonoId || a.abonoId === b.abonoId);
  }
  function _pagoAsignacionIncompatible(pago, asignacion) {
    if (!pago || !asignacion || asignacion.abonoId || pago.opId !== asignacion.paymentOpId) return false;
    var p = Math.round(Number(pago.monto) * 100), a = Math.round(Number(asignacion.monto) * 100);
    return Number.isSafeInteger(p) && p > 0 && Number.isSafeInteger(a) && a > 0 && p !== a;
  }
  async function leerReferenciaDurable(clienteId, tipo, observacion) {
    var legacy = tipo === "payment" ? abonoPendiente(clienteId) : leerAsignacion(clienteId);
    var ctx = await _pagoIDB();
    if (!ctx) return legacy;
    _pagoMismaSesion(ctx);
    if (!ctx.store) { if (observacion) observacion.ctx = ctx; return legacy; }
    var idb;
    if (observacion) {
      var foto = await ctx.store.observe({clientId: clienteId, kind: tipo});
      observacion.ctx = ctx;
      observacion.generation = foto.generation;
      idb = foto.value;
    } else idb = await ctx.store.get({clientId: clienteId, kind: tipo});
    _pagoMismaSesion(ctx);
    if (legacy && ctx.legacyAmbiguo)
      throw new Error("Payment intent conflict: referencia histórica sin licencia verificable.");
    if (legacy && idb && !_pagoCompatibles(legacy, idb))
      throw new Error("Payment intent conflict: una referencia anterior necesita revisión antes de cobrar.");
    return idb && idb.abonoId ? idb : (legacy || idb);
  }
  async function guardarReferenciaPagoDurable(clave, dato, cobroConfirmado, clienteId, tipo, observacion) {
    var ctx;
    try {
      if (observacion && observacion.ctx) _pagoMismaSesion(observacion.ctx);
      ctx = await _pagoIDB();
      if (observacion && observacion.ctx) _pagoMismaSesion(observacion.ctx);
      if (observacion && observacion.ctx && (!ctx || ctx.tienda !== observacion.ctx.tienda || ctx.rol !== observacion.ctx.rol))
        throw new Error("Payment intent conflict: notebook changed before durable write.");
      if (!ctx) { guardarReferenciaPago(clave, dato, cobroConfirmado); return null; }
      _pagoMismaSesion(ctx);
      var legacy = tipo === "payment" ? abonoPendiente(clienteId) : leerAsignacion(clienteId);
      if (legacy && ctx.legacyAmbiguo)
        throw new Error("Payment intent conflict: legacy reference belongs to an unknown notebook.");
      if (legacy && !_pagoCompatibles(legacy, dato))
        throw new Error("Payment intent conflict: referencia local diferente.");
      if (!ctx.store) {
        if (legacy && legacy.abonoId && legacy.abonoId !== dato.abonoId) throw new Error("Payment intent conflict: confirmed receipt cannot be replaced.");
        guardarReferenciaPago(clave, dato, cobroConfirmado); return ctx;
      }
      var existente = await ctx.store.get({clientId: clienteId, kind: tipo});
      _pagoMismaSesion(ctx);
      if (!existente) await ctx.store.putIfAbsent({clientId: clienteId, kind: tipo, value: dato,
        expectedGeneration: observacion && observacion.generation});
      else if (existente.opId !== dato.opId || !_pagoCompatibles(existente, dato))
        throw new Error("Payment intent conflict: original opId o recibo no coincide.");
      else if (canonicalPaymentJSON(existente) !== canonicalPaymentJSON(dato)) {
        if (existente.abonoId && !dato.abonoId && tipo === "allocation") dato.abonoId = existente.abonoId;
        else await ctx.store.replaceIfOp({clientId: clienteId, kind: tipo,
          expectedOpId: dato.opId, value: dato});
      }
      var comprobado = await ctx.store.get({clientId: clienteId, kind: tipo});
      if (tipo === "allocation" && comprobado && comprobado.abonoId && !dato.abonoId && _pagoCompatibles(comprobado,dato)) dato.abonoId = comprobado.abonoId;
      if (!comprobado || canonicalPaymentJSON(comprobado) !== canonicalPaymentJSON(dato))
        throw new Error("Payment intent conflict: no durable readback.");
      _pagoMismaSesion(ctx);
      return ctx;
    } catch (error) {
      if (error && error.codigo === "F123_REFERENCIA_PAGO_NO_GUARDADA") throw error;
      var es = global.OCI18n && String(global.OCI18n.locale()).startsWith("es");
      var msg = cobroConfirmado
        ? (es ? "Pago confirmado; su asignación sigue pendiente. No cobres de nuevo." :
          "Payment confirmed; allocation remains pending. Do not charge again.")
        : (es ? "No se envió el pago: su referencia no pudo guardarse. No borres datos." :
          "Payment not sent: durable reference unavailable. Do not clear data.");
      var e = new Error(msg + " (" + ((error && error.message) || "persistence") + ")");
      e.codigo = "F123_REFERENCIA_PAGO_NO_GUARDADA";
      e.cobroConfirmado = !!cobroConfirmado;
      throw e;
    }
  }
  async function _pagoLiberarReferencia(clave, clienteId, tipo, opId, ctx, opciones) {
    try {
      if (!ctx) ctx = await _pagoIDB();
      if (ctx) {
        _pagoMismaSesion(ctx);
        if (ctx.store) await ctx.store.removeIfOp(Object.assign({kind: tipo, clientId: clienteId, expectedOpId: opId}, opciones || {}));
      }
    } catch (_) { /* a confirmed receipt is still confirmed; preserve pending IDB */ return; }
    try {
      _pagoMismaSesion(ctx);
      var raw = localStorage.getItem(clave);
      if (raw && JSON.parse(raw).opId === opId) localStorage.removeItem(clave);
    } catch (_) { /* legacy cleanup best effort, never revoke receipt */ }
  }

  function claveAbono(clienteId) { return 'f123_customer_payment_intent_v1:' + clienteId; }
  function abonoPendiente(clienteId) {
    var txt = localStorage.getItem(claveAbono(clienteId));
    return txt ? JSON.parse(txt) : null;
  }
  // Save the intention before submitting. An uncertain response keeps this exact
  // key across reload; confirming it rereads the receipt rather than receiving
  // the same money twice. Payment and general/item credit share this boundary.
  global.ocEnviarAbono = async function (clienteId, monto, motivo, opciones) {
    _pagoAutorizarCobro();
    var es = global.OCI18n && String(global.OCI18n.locale()).startsWith('es');
    var payload = { monto: Number(Number(monto).toFixed(2)), motivo: String(motivo || '').slice(0,300) };
    if (!Number.isSafeInteger(Math.round(payload.monto * 100)) || !(payload.monto > 0)) throw new Error(es ? 'Ingresa un importe válido de al menos un centavo.' : 'Enter a valid amount of at least one cent.');
    var observacion = {}, alcance = opciones && opciones.contextoPago;
    _pagoMismaSesion(alcance);
    var key = claveAbono(clienteId), previo = await leerReferenciaDurable(clienteId, "payment", observacion);
    _pagoMismaSesion(alcance);
    var abierta = opciones && opciones.paymentObservation;
    if (abierta && abierta.ctx && abierta.ctx.store && (abierta.generation !== observacion.generation || !observacion.ctx || abierta.ctx.tienda !== observacion.ctx.tienda)) {
      var stale = new Error(es ? "Otro abono cambió este cliente. Cierra y vuelve a abrir para revisar el recibo." : "Another payment changed this customer. Close and reopen to review the receipt.");
      stale.codigo = "F123_REFERENCIA_PAGO_NO_GUARDADA";
      throw stale;
    }
    if (opciones && opciones.directResume && (!previo || previo.opId !== opciones.directResume))
      throw new Error(es ? "La referencia anterior cambió; revisa el historial antes de cobrar." : "The previous reference changed; review history before recording another payment.");
    // A different allocation is still awaiting confirmation for this customer.
    // Direct/unassigned payments must not silently overtake that receipt.
    if (!(opciones && opciones.opId) && await leerReferenciaDurable(clienteId, "allocation"))
      throw new Error(es ? "Existe una asignación anterior pendiente. Reanúdala antes de otro pago." :
        "A previous allocation is pending. Resume it before another payment.");
    var intencionId = opciones && opciones.opId ? String(opciones.opId) : "";
    if (intencionId && (intencionId.length > 160 || !intencionId.trim())) throw new Error("Invalid payment reference.");
    if (previo && (previo.monto !== payload.monto || previo.motivo !== payload.motivo ||
        (intencionId && previo.opId !== intencionId))) {
      throw new Error(es ? 'Hay un pago anterior por confirmar. Revisa y confirma ese mismo importe antes de registrar otro.' : 'An earlier payment needs confirmation. Review and confirm that same amount before recording another.');
    }
    if (!previo) {
      payload.opId = intencionId || ('customer-payment:' + (global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)));
      if (opciones && opciones.metodoPago) payload.metodoPago = String(opciones.metodoPago);
    } else payload = previo;
    // The intent MUST be readable from durable storage before a financial POST.
    var contextoPago = await guardarReferenciaPagoDurable(key, payload, false, clienteId, "payment", observacion);
    _pagoMismaSesion(contextoPago);
    _pagoAutorizarCobro(); // role may have changed while async IDB intent persisted
    var response = await fetch(API + '/clientes/' + clienteId + '/abonar', {method:'POST', headers:{"X-F123-Receipt":"only", 'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    var result = await response.json();
    if (!response.ok || result.error) { var e = new Error(result.error || 'Could not confirm the payment.'); e.status = response.status; throw e; }
    if (result.opId !== payload.opId || typeof result.movimientoId !== "string" || !result.movimientoId.trim()) throw new Error(es ? 'El pago no está confirmado. Conserva este importe para revisarlo.' : 'The payment is not confirmed. Keep this amount for review.');
    if (!(opciones && opciones.conservarIntencion)) {
      _pagoMismaSesion(contextoPago);
      await _pagoLiberarReferencia(key, clienteId, "payment", payload.opId, contextoPago, {confirmedReceipt:String(result.movimientoId)});
    }
    return result;
  };
  /* A confirmed payment must never be repeated to retry its allocation. */
  function claveAsignacion(clienteId) { return "f123_customer_allocation_intent_v1:" + clienteId; }
  function leerAsignacion(clienteId) {
    var txt = localStorage.getItem(claveAsignacion(clienteId));
    if (!txt) return null;
    var dato = JSON.parse(txt);
    if (!dato || (!dato.abonoId && !dato.paymentOpId) || !dato.opId ||
        !Number.isFinite(Number(dato.monto)) || !(Number(dato.monto) > 0) ||
        !Array.isArray(dato.partes) || !dato.partes.length) {
      throw new Error("Saved allocation requires review.");
    }
    return dato;
  }
  async function confirmarAsignacion(clienteId, dato, contextoPago) {
    _pagoMismaSesion(contextoPago);
    var res = await fetch(API + "/clientes/" + clienteId + "/aplicar", {
      method: "POST", headers: { "X-F123-Receipt": "only", "Content-Type": "application/json" },
      body: JSON.stringify({ abonoId: dato.abonoId, partes: dato.partes, opId: dato.opId })
    });
    var respuesta = await res.json().catch(function () { return {}; });
    if (!res.ok || respuesta.error || typeof respuesta.aplicacionId !== "string" || !respuesta.aplicacionId.trim() || respuesta.opId !== dato.opId) {
      var e = new Error(respuesta.error || "Payment saved; allocation pending confirmation."); e.status = res.status; throw e;
    }
    _pagoMismaSesion(contextoPago);
    // Only a verified business allocation receipt can retire the intent.
    await _pagoLiberarReferencia(claveAsignacion(clienteId), clienteId, "allocation", dato.opId, contextoPago);
    if (dato.paymentOpId)
      await _pagoLiberarReferencia(claveAbono(clienteId), clienteId, "payment", dato.paymentOpId, contextoPago);
    return respuesta;
  }
  async function reanudarAsignacion(clienteId, dato, observacion) {
    var contextoPago = await guardarReferenciaPagoDurable(
      claveAsignacion(clienteId), dato, !!dato.abonoId, clienteId, "allocation", observacion);
    _pagoMismaSesion(contextoPago);
    if (!dato.abonoId) {
      if (!dato.paymentOpId) throw new Error("Missing original payment reference. Review history; do not pay again.");
      var r;
      try {
        r = await global.ocEnviarAbono(clienteId, dato.monto, dato.motivo == null ? "Abono" : dato.motivo,
          { opId: dato.paymentOpId, metodoPago: dato.metodoPago, conservarIntencion: true, contextoPago: contextoPago,
            paymentObservation: dato.paymentGeneration === undefined ? null : {ctx:contextoPago,generation:dato.paymentGeneration} });
      } catch (error) {
        _pagoMismaSesion(contextoPago);
        var confirmado = contextoPago && contextoPago.store && await contextoPago.store.get({kind:"allocation",clientId:clienteId});
        _pagoMismaSesion(contextoPago);
        if (!confirmado || !confirmado.abonoId || !_pagoCompatibles(confirmado,dato)) throw error;
        r = {movimientoId:confirmado.abonoId};
      }
      if (!r || !r.movimientoId) throw new Error("Payment receipt not confirmed. Retry with the same reference.");
      dato.abonoId = String(r.movimientoId);
      // The asynchronous receipt belongs to the notebook that started this allocation.
      await guardarReferenciaPagoDurable(
        claveAsignacion(clienteId), dato, true, clienteId, "allocation", { ctx: contextoPago });
    }
    return confirmarAsignacion(clienteId, dato, contextoPago);
  }
  function modalAbonar(clienteId, nombre) {
    _pagoAutorizarCobro(); // no modal for accounting-only / artist roles
    if (document.getElementById("pp-modal-abono")) return;
    var m = document.createElement("div");
    m.className = "pp-modal";
    m.id = "pp-modal-abono";
    var es = global.OCI18n && String(global.OCI18n.locale()).startsWith('es');
    var tituloAbono = (es ? "Registrar abono" : "Record a payment") + (nombre ? " — " + esc(nombre) : "");
    var metodoPagoElegido = "efectivo";
    var repartoConfirmado = null;
    var clienteTelefono = "";
    m.innerHTML =
      '<div class="pp-caja" role="dialog" aria-labelledby="pp-ab-titulo">' +
        '<h3 id="pp-ab-titulo">' + tituloAbono + '</h3>' +
        '<div class="pp-resumen" id="pp-ab-ctx" role="status" aria-live="polite">' + (es ? "Cargando..." : "Loading...") + '</div>' +
        '<div id="pp-ab-atajos"></div>' +
        '<div class="pp-fg"><label for="pp-ab-monto">' + (es ? "Monto del abono" : "Payment amount") + '</label>' +
          '<input id="pp-ab-monto" type="number" inputmode="decimal" min="0.01" step="any">' +
          '<p id="pp-ab-partial-hint" role="status" style="font-size:13px;margin:6px 0 0;">' + (es ? "Puedes abonar una parte, por ejemplo $10 de $35." : "You can pay part of the amount owed, e.g. $10 of $35.") + '</p>' +
          '<button type="button" id="pp-ab-change" class="pp-anular" style="display:none;">' + (es ? "Cambiar monto antes de cobrar" : "Change amount before payment") + '</button></div>' +
        '<div class="pp-fg" id="pp-ab-metodo-wrap"><label id="pp-ab-metodo-lbl">' + (es ? "Medio de pago" : "Payment method") + '</label>' +
          '<div id="pp-ab-metodos" role="group" aria-labelledby="pp-ab-metodo-lbl">' +
            '<button type="button" class="pp-mp-chip pp-mp-on" data-mp="efectivo">' + (es ? "Efectivo" : "Cash") + '</button>' +
            '<button type="button" class="pp-mp-chip" data-mp="transferencia">' + (es ? "Transferencia" : "Transfer") + '</button>' +
            '<button type="button" class="pp-mp-chip" data-mp="tarjeta">' + (es ? "Tarjeta" : "Card") + '</button>' +
          '</div></div>' +
        '<div class="pp-fg"><label for="pp-ab-nota">' + (es ? "Nota (opcional)" : "Note (optional)") + '</label>' +
          '<input id="pp-ab-nota" type="text" autocomplete="off" maxlength="160" placeholder="' + (es ? "Ej. Transferencia Pichincha" : "e.g. Bank transfer") + '"></div>' +
        /* 2026-10-21 (fiados de Belen, decision JFC): quien cobra toca los consumos que se pagan.
           Sin seleccion, el pago queda «sin asignar» (nunca se reparte solo). */
        '<div class="pp-fg" id="pp-ab-consumos-wrap" style="display:none;"><label id="pp-ab-consumos-lbl"></label>' +
          '<div id="pp-ab-consumos" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;"></div></div>' +
        '<div id="pp-ab-exceso-acciones" style="display:none;margin:0 0 10px;gap:8px;flex-wrap:wrap;"></div>' +
        '<button type="button" class="pp-btn" id="pp-ab-ok">' + (es ? "Registrar abono" : "Record payment") + '</button>' +
        '<button type="button" class="pp-btn gris" id="pp-ab-cancel">' + (es ? "Cancelar" : "Cancel") + '</button>' +
        '<p class="pp-msg" id="pp-ab-msg" role="status"></p>' +
      '</div>';
    var retirarFormulario = focoFormulario(m);
    document.body.appendChild(m);
    var q = function (id) { return m.querySelector("#" + id); };
    var sugerenciaAbono = es ? "Puedes abonar una parte, por ejemplo $10 de $35." : "You can pay part of the balance, e.g. $10 of $35.";
    q("pp-ab-partial-hint").textContent = sugerenciaAbono;
    var montoEditadoPorOperador = false;
    function mostrarMedio(medio, bloqueado) {
      metodoPagoElegido = medio || "efectivo";
      Array.prototype.forEach.call(m.querySelectorAll("#pp-ab-metodos button"), function (x) {
        var on = x.getAttribute("data-mp") === metodoPagoElegido;
        x.disabled = bloqueado;
        x.setAttribute("aria-pressed", String(on));
        x.classList.toggle("pp-mp-on", on);
      });
      q("pp-ab-nota").readOnly = bloqueado;
    }
    mostrarMedio(metodoPagoElegido, false);
    Array.prototype.forEach.call(m.querySelectorAll("#pp-ab-metodos button"), function (b) {
      b.addEventListener("click", function () { if (b.disabled) return; mostrarMedio(b.getAttribute("data-mp"), false); });
    });
    function descartarReparto() {
      var acciones = q("pp-ab-exceso-acciones");
      if (!acciones || !acciones.firstChild) return;
      acciones.style.display = "none";
      acciones.textContent = "";
      var msgEl = q("pp-ab-msg");
      if (msgEl && msgEl.dataset.exceso === "1") { msgEl.textContent = ""; delete msgEl.dataset.exceso; }
    }
    q("pp-ab-monto").addEventListener("input", function (ev) {
      descartarReparto();
      montoEditadoPorOperador = ev.currentTarget.value !== "" || ev.currentTarget.validity.badInput;
      actualizarResumenAbono(centavosElegidos());
    });
    function onEnterAbono(ev) {
      if (ev.key !== "Enter" || ev.isComposing || ev.repeat) return;
      ev.preventDefault();
      if (!q("pp-ab-ok").disabled) q("pp-ab-ok").click();
    }
    q("pp-ab-monto").addEventListener("keydown", onEnterAbono);
    q("pp-ab-nota").addEventListener("keydown", onEnterAbono);
    var anterior = null, pendienteAsignacion = null, referenciaLocalValida = true;
    var consumosCargados = [];
    try { anterior = abonoPendiente(clienteId); } catch (_) { referenciaLocalValida = false; }
    try { pendienteAsignacion = leerAsignacion(clienteId); } catch (e) {
      referenciaLocalValida = false;
      q("pp-ab-msg").textContent = (e && e.message) || "Saved allocation requires review.";
      q("pp-ab-ok").disabled = true;
    }
    if (pendienteAsignacion) {
      q("pp-ab-monto").value = Number(pendienteAsignacion.monto).toFixed(2);
      q("pp-ab-monto").disabled = true;
      q("pp-ab-ok").textContent = es ? "Reanudar operación" : "Resume operation";
      q("pp-ab-msg").textContent = pendienteAsignacion.abonoId
        ? (es ? "Pago confirmado. Solo falta asignarlo; no se cobrará otra vez." : "Payment confirmed. Only allocation remains; no new payment.")
        : (es ? "Operación interrumpida. Se comprobará el pago con su referencia original; no se duplicará." : "Interrupted operation. Original payment reference will be reused, never duplicated.");
    } else if (anterior) {
      q('pp-ab-monto').value = Number(anterior.monto).toFixed(2);
      q('pp-ab-msg').textContent = es ? 'Pago anterior por confirmar. Confirma el mismo importe; no se registrará dos veces.' : 'An earlier payment needs confirmation. Confirm the same amount; it will not be recorded twice.';
    }

    // Async IDB hydration must finish before the user can attempt a payment.
    // A stale/foreign legacy reference and an IDB reference are never merged by guess.
    // Observe the allocation generation at modal open so a simultaneous second tab
    // cannot issue a new payment after another tab finishes payment + allocation.
    var observacionAsignacion = {}, observacionPago = {}, recuperacionOriginal = null;
    q("pp-ab-ok").disabled = true;
    var referenciasListas = Promise.all([leerReferenciaDurable(clienteId, "payment", observacionPago),
      leerReferenciaDurable(clienteId, "allocation", observacionAsignacion)]).then(function (refs) {
      if (!referenciaLocalValida) throw new Error("La referencia anterior requiere revisión.");
      anterior = refs[0]; pendienteAsignacion = refs[1];
      var previo = anterior || pendienteAsignacion;
      if (previo) {
        mostrarMedio(previo.metodoPago, true);
        q("pp-ab-nota").value = previo.motivo === "Abono" ? "" : (previo.motivo || "");
      }
      if (anterior && pendienteAsignacion && anterior.metodoPago && pendienteAsignacion.metodoPago &&
          anterior.metodoPago !== pendienteAsignacion.metodoPago) throw new Error(es ? "Revisa el medio de pago en el historial." : "Review the payment method in history.");
      if (anterior) montoEditadoPorOperador = true; // Pending amount is not a chip suggestion.
      // An allocation intent alone is safe to replace only if the mandatory
      // PAYMENT write-ahead reference was never persisted. Once a payment
      // intent exists, its old opId must be reconciled, never changed to $10.
      if (pendienteAsignacion && !anterior && !pendienteAsignacion.abonoId) {
        q("pp-ab-change").style.display = "";
        q("pp-ab-change").textContent = es ? "Cambiar importe antes del cobro" : "Change amount before payment";
      }
      if (pendienteAsignacion) {
        q("pp-ab-monto").value = Number(pendienteAsignacion.monto).toFixed(2);
        q("pp-ab-monto").disabled = true;
        q("pp-ab-ok").textContent = es ? "Reanudar operación" : "Resume operation";
        q("pp-ab-msg").textContent = pendienteAsignacion.abonoId
          ? (es ? "Pago confirmado; solo queda asignarlo." : "Payment confirmed; only allocation remains.")
          : (es ? "Operación anterior pendiente: mismo cobro y referencia." :
            "Pending operation: original payment reference will be reused.");
      } else if (anterior) {
        q("pp-ab-monto").value = Number(anterior.monto).toFixed(2);
        q("pp-ab-msg").textContent = es ? "Pago anterior por confirmar; se usará su referencia." :
          "An earlier payment will use its original reference.";
      }
      if (_pagoAsignacionIncompatible(anterior, pendienteAsignacion)) {
        var ctxRecuperacion = observacionAsignacion.ctx;
        var recuperable = ctxRecuperacion && ctxRecuperacion.store &&
          typeof ctxRecuperacion.store.archiveIncompatibleAllocation === "function" &&
          !localStorage.getItem(claveAbono(clienteId)) && !localStorage.getItem(claveAsignacion(clienteId));
        q("pp-ab-msg").textContent = es ? "Los importes de las referencias anteriores no coinciden. Conserva el abono original; no registres otro." :
          "Earlier reference amounts differ. Preserve the original payment; do not record another.";
        if (!recuperable) return false; // unscoped legacy data needs review
        q("pp-ab-change").style.display = "";
        q("pp-ab-change").textContent = es ? "Recuperar referencia original" : "Recover original reference";
      }
      q("pp-ab-ok").disabled = false;
      return true;
    }).catch(function (error) {
      q("pp-ab-msg").style.color = "#B0183E";
      q("pp-ab-msg").textContent = (error && error.message) || "Storage reference unavailable.";
      q("pp-ab-ok").disabled = true;
      return false;
    });
    var enCursoAbono = false;
    function cerrar() { if (enCursoAbono) return; document.removeEventListener("keydown", onKey, true); retirarFormulario(); }
    function onKey(ev) { if (ev.key === "Escape" || ev.key === "Esc") { ev.stopPropagation(); cerrar(); } }
    document.addEventListener("keydown", onKey, true);
    m.addEventListener("click", function (ev) { if (ev.target === m) cerrar(); });
    q("pp-ab-cancel").addEventListener("click", cerrar);
    q("pp-ab-change").addEventListener("click", async function () {
      var btn = q("pp-ab-change"), btnPago = q("pp-ab-ok");
      if (btn.disabled || btnPago.disabled) return;
      btn.disabled = true; btnPago.disabled = true;
      var recargaNecesaria = false;
      try {
        _pagoAutorizarCobro();
        if (_pagoAsignacionIncompatible(anterior, pendienteAsignacion)) {
          var contexto = observacionAsignacion.ctx;
          _pagoMismaSesion(contexto);
          if (!contexto || !contexto.store || localStorage.getItem(claveAbono(clienteId)) ||
              localStorage.getItem(claveAsignacion(clienteId)))
            throw new Error("Unscoped reference requires review; no payment changed.");
          recargaNecesaria = true;
          // In a single IDB transaction compare BOTH references and archive only
          // the incompatible, unconfirmed allocation. The payment is untouched.
          await contexto.store.archiveIncompatibleAllocation({clientId: clienteId,
            payment: anterior, allocation: pendienteAsignacion});
          _pagoMismaSesion(contexto);
          var nuevaObservacion = {};
          var refs = await Promise.all([leerReferenciaDurable(clienteId, "payment"),
            leerReferenciaDurable(clienteId, "allocation", nuevaObservacion)]);
          _pagoMismaSesion(contexto);
          if (refs[1] || canonicalPaymentJSON(refs[0]) !== canonicalPaymentJSON(anterior))
            throw new Error("References changed; reopen and review the original payment.");
          observacionAsignacion = nuevaObservacion;
          pendienteAsignacion = null;
          recuperacionOriginal = anterior.opId;
          elegidos.length = 0;
          q("pp-ab-consumos").textContent = "";
          q("pp-ab-consumos-wrap").style.display = "none";
          q("pp-ab-monto").disabled = false;
          q("pp-ab-monto").value = Number(anterior.monto).toFixed(2);
          montoEditadoPorOperador = true;
          q("pp-ab-ok").textContent = es ? "Reanudar abono original" : "Resume original payment";
          q("pp-ab-msg").textContent = es ? "Referencia incompatible archivada. Revisa el importe original antes de reanudar. No se registró otro pago." :
            "Incompatible reference archived. Review the original amount before resuming. No new payment recorded.";
          btn.style.display = "none";
          recargaNecesaria = false;
          return;
        }
        if (!pendienteAsignacion || pendienteAsignacion.abonoId ||
            await leerReferenciaDurable(clienteId, "payment"))
          throw new Error(es ? "El cobro anterior necesita revisión antes de cambiar su importe." :
            "The original payment requires review before changing its amount.");
        await _pagoLiberarReferencia(claveAsignacion(clienteId), clienteId, "allocation", pendienteAsignacion.opId, observacionAsignacion.ctx, {onlyUnsent:true});
        if (await leerReferenciaDurable(clienteId, "allocation"))
          throw new Error(es ? "No se pudo confirmar la cancelación de la intención anterior." :
            "Could not confirm removal of the unsent allocation intent.");
        observacionAsignacion = {};
        await leerReferenciaDurable(clienteId, "allocation", observacionAsignacion);
        pendienteAsignacion = null;
        mostrarMedio(metodoPagoElegido || "efectivo", false);
        q("pp-ab-monto").disabled = false;
        q("pp-ab-monto").value = "";
        montoEditadoPorOperador = false;
        q("pp-ab-ok").textContent = es ? "Registrar abono" : "Record payment";
        q("pp-ab-msg").textContent = es ? "Escribe el importe parcial y selecciona la compra." :
          "Enter the partial amount and select its purchase.";
        btn.style.display = "none";
        pintarConsumos(consumosCargados);
        q("pp-ab-monto").focus();
      } catch (e) {
        q("pp-ab-msg").style.color = "#B0183E";
        q("pp-ab-msg").textContent = (e && e.message) || "Payment reference needs review.";
      } finally { btn.disabled = false; btnPago.disabled = recargaNecesaria; }
    });

    // Orden en que quien cobra toco los consumos: ese orden (elegido, no automatico) decide
    // cual queda parcial si el pago no alcanza para todos.
    var elegidos = [];
    var pendientePorClave = new Map();
    function centavosElegidos() {
      var total = 0;
      for (var i = 0; i < elegidos.length; i++) {
        total += pendientePorClave.get(elegidos[i]) || 0;
      }
      return total;
    }
    function actualizarResumenAbono(total) {
      var hint = q("pp-ab-partial-hint"), valor = q("pp-ab-monto").value;
      var excede = elegidos.length && Math.round(Number(valor) * 100) > total;
      hint.style.color = excede ? "#B0183E" : "";
      if (!elegidos.length || pendienteAsignacion) { hint.textContent = sugerenciaAbono; return; }
      var seleccionado = fmt(total / 100) + (es ? " seleccionado" : " selected");
      hint.textContent = valor === "" ? seleccionado :
        seleccionado + " · " + fmt(Number(valor)) + (es ? " a pagar" : " to pay") +
        (excede ? (es ? ". El abono supera lo seleccionado." : ". Payment exceeds the selection.") : "");
    }
    function pintarConsumos(lista) {
      if (pendienteAsignacion || recuperacionOriginal) return; // Recover the original intent without a new allocation.
      lista = Array.isArray(lista) ? lista : [];
      pendientePorClave.clear();
      for (var pi = 0; pi < lista.length; pi++) {
        pendientePorClave.set(String(lista[pi].cargoKey), Math.round(Number(lista[pi].pendiente) * 100) || 0);
      }
      if (!lista.length) return;
      q("pp-ab-consumos-wrap").style.display = "";
      q("pp-ab-consumos-lbl").textContent = es ? "¿Qué consumos paga? Toca los que se pagan." : "Which purchases does this pay? Tap the ones being paid.";
      var box = q("pp-ab-consumos");
      // Presentation only. partesElegidas still allocates in the order the operator taps.
      box.innerHTML = lista.slice().sort(function (a, b) {
        return Number(b.estado === "parcial") - Number(a.estado === "parcial");
      }).map(function (c) {
        var fecha = c.fecha ? new Date(c.fecha).toLocaleDateString(es ? "es" : "en") : "";
        var falta = c.estado === "parcial" ? (es ? " · falta " : " · owes ") + fmt(c.pendiente) : "";
        return '<button type="button" class="pp-chip" data-k="' + esc(c.cargoKey) + '" data-p="' + Number(c.pendiente) +
          '" style="min-height:44px;padding:6px 10px;border:2px solid #19354B;border-radius:18px;background:#fff;color:#19354B;font-size:14px;">' +
          esc(c.motivo || (es ? "Consumo" : "Purchase")) + " · " + fmt(c.monto) + falta + (fecha ? " · " + esc(fecha) : "") + "</button>";
      }).join("");
      function pintarOrdenChips() {
        Array.prototype.forEach.call(box.querySelectorAll(".pp-chip"), function (chip) {
          var idx = elegidos.indexOf(chip.getAttribute("data-k"));
          var ord = chip.querySelector(".pp-ord");
          if (idx >= 0) {
            if (!ord) {
              ord = document.createElement("span");
              ord.className = "pp-ord";
              ord.style.cssText = "display:inline-block;margin-right:6px;padding:0 6px;border-radius:10px;background:rgba(255,255,255,.22);font-weight:800;";
              chip.insertBefore(ord, chip.firstChild);
            }
            ord.textContent = "#" + (idx + 1);
          } else if (ord) {
            ord.remove();
          }
        });
      }
      Array.prototype.forEach.call(box.querySelectorAll(".pp-chip"), function (b) {
        b.addEventListener("click", function () {
          descartarReparto();
          var k = b.getAttribute("data-k"), i = elegidos.indexOf(k);
          if (i === -1) { elegidos.push(k); b.classList.add("pp-chip-on"); }
          else { elegidos.splice(i, 1); b.classList.remove("pp-chip-on"); }
          pintarOrdenChips();
          var total = centavosElegidos();
          // A chosen purchase sets a SUGGESTION, never replaces the amount the cashier typed.
          if (elegidos.length && !montoEditadoPorOperador) q("pp-ab-monto").value = (total / 100).toFixed(2);
          actualizarResumenAbono(total);
        });
      });
    }
    function partesElegidas(monto) {
      var resto = Math.round(Number(monto) * 100), partes = [];
      var porClave = typeof pendientePorClave !== "undefined" ? pendientePorClave : null;
      if (!porClave) {
        porClave = new Map();
        var nodos = q("pp-ab-consumos").querySelectorAll(".pp-chip");
        for (var j = 0; j < nodos.length; j++) {
          var nk = nodos[j].getAttribute("data-k");
          if (nk) porClave.set(nk, Math.round(Number(nodos[j].getAttribute("data-p")) * 100) || 0);
        }
      }
      for (var i = 0; i < elegidos.length; i++) {
        if (resto <= 0) break;
        var k = elegidos[i];
        var p = Math.min(resto, porClave.get(k) || 0);
        if (p > 0) { partes.push({ cargoKey: k, monto: p / 100 }); resto -= p; }
      }
      return partes;
    }

    /* Contexto ANTES de escribir el monto: cuanto debe y, si hay plan, cuanto
       falta para ponerse al dia. Sugerir ese numero ahorra la cuenta mental. */
    function cargarContextoCartera() {
      q("pp-ab-ctx").textContent = es ? "Cargando..." : "Loading...";
      q("pp-ab-atajos").textContent = "";
      return fetch(API + "/clientes/" + clienteId + "/cartera", { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("Balance unavailable (" + r.status + ")");
        return r.json();
      })
      .then(function (info) {
        if (!info || info.error || (!info.saldoProvisional && !Number.isFinite(info.saldo)))
          throw new Error("Balance unavailable");
        if (info && info.consumosEnRevision) {
          q("pp-ab-msg").style.color = "#B0183E";
          q("pp-ab-msg").textContent = es
            ? "Algunos consumos pertenecen a otro cliente según las ventas. No pueden asignarse aquí; revisa el historial sin borrar nada."
            : "Some purchases are linked to another customer. They cannot be paid here; review the history without deleting anything.";
        }
        if (info && info.saldoProvisional) {
          q("pp-ab-msg").style.color = "#B0183E";
          q("pp-ab-msg").textContent = es ? "Saldo pendiente de verificación. Revisa el historial antes de asignar el pago." : "Balance pending verification. Review the history before allocating payment.";
          q("pp-ab-ctx").textContent = "";
          return;
        }
        consumosCargados = info.consumosPendientes || [];
        pintarConsumos(consumosCargados);
        var debe = info.saldo < 0 ? -info.saldo : 0;
        if (info && info.telefono) clienteTelefono = String(info.telefono);
        var estadoSeguro = Promise.resolve().then(function () {
          return global.AMG && global.AMG.PlanPagos && global.AMG.PlanPagos.estadoDelPlan
            ? global.AMG.PlanPagos.estadoDelPlan(clienteId)
            : { hayPlan: false, estado: "sin_plan" };
        }).catch(function () { return { hayPlan: false, estado: "sin_plan" }; });
        return Promise.all([estadoSeguro, referenciasListas]).then(function (resultados) {
          var e = resultados[0] || { hayPlan: false, estado: "sin_plan" };
          var t = debe > 0
            ? (es ? "Debe " + fmt(debe) + "." : "Owes " + fmt(debe) + ".")
            : (es ? "Sin deuda pendiente." : "No outstanding balance.");
          if (e.hayPlan && e.estado === "en_revision") {
            var porFecha = !!(e.fechaAmbigua || e.razonProvisional === "fecha_ambigua");
            t += porFecha
              ? (es ? " Revisa las fechas del historial antes de marcar el plan al día." : " Check payment dates in history before marking the plan current.")
              : (es ? " Verifica el saldo en el historial antes de marcar el plan al día." : " Verify balance in history before marking the plan current.");
          } else if (e.hayPlan && e.diferencia < 0) {
            var falta = -e.diferencia;
            t += es ? (" Con " + fmt(falta) + " se pone al día.") : (" " + fmt(falta) + " would bring them current.");
            if (!anterior && !pendienteAsignacion && !elegidos.length && !q("pp-ab-monto").value) q("pp-ab-monto").value = falta.toFixed(2);
          } else if (e.hayPlan) {
            t += es ? (e.diferencia > 0 ? " Está adelantado en su plan." : " Está al día con su plan.")
                    : (" They are " + (e.diferencia > 0 ? "ahead of" : "on track with") + " their plan.");
          }
          q("pp-ab-ctx").textContent = t;
          if (!resultados[1] || anterior || pendienteAsignacion || (info && info.consumosEnRevision) ||
              !Number.isFinite(debe) || debe <= 0) return;
          var sugeridos = [[es ? "Pagar todo" : "Pay full", debe]];
          var cuota = Number(e.montoProximoVencimiento ?? e.montoCuota);
          if (e.hayPlan && cuota > 0 && cuota < debe)
            sugeridos.push([es ? "1 cuota" : "1 installment", cuota]);
          sugeridos.forEach(function (atajo) {
            var boton = document.createElement("button");
            boton.type = "button";
            boton.textContent = atajo[0] + " (" + fmt(atajo[1]) + ")";
            boton.addEventListener("click", function () {
              var entrada = q("pp-ab-monto");
              if (anterior || pendienteAsignacion || entrada.disabled || q("pp-ab-ok").disabled) return;
              entrada.value = atajo[1].toFixed(2);
              entrada.dispatchEvent(new Event("input", { bubbles: true }));
            });
            q("pp-ab-atajos").appendChild(boton);
          });
        });
      }).catch(function (err) {
        try { console.warn("[modalAbonar:cartera]", err); } catch (_) {}
        var ctxBox = q("pp-ab-ctx");
        if (!ctxBox) return;
        ctxBox.textContent = (es ? "No se pudo leer el saldo. " : "Could not load balance. ");
        var rBtn = document.createElement("button");
        rBtn.type = "button";
        rBtn.className = "pp-anular";
        rBtn.style.marginTop = "6px";
        rBtn.textContent = es ? "Reintentar lectura" : "Retry read";
        rBtn.addEventListener("click", function () { cargarContextoCartera(); });
        ctxBox.appendChild(rBtn);
      });
    }
    cargarContextoCartera();

    q("pp-ab-ok").addEventListener("click", function (ev) {
      var btn = ev.currentTarget;
      if (btn.disabled) return;
      var textoBtnOriginal = btn.textContent;
      function iniciarGuardado() {
        enCursoAbono = true;
        btn.disabled = true;
        btn.textContent = es ? "Guardando..." : "Saving...";
        msg.textContent = "";
      }
      var bloqueoAlmacenamiento = false;
      var msg = q("pp-ab-msg"), monto = Number(q("pp-ab-monto").value);
      var errorAsignacion = function (e) {
        msg.style.color = "#B0183E";
        var confirmado = !!(pendienteAsignacion && pendienteAsignacion.abonoId) || !!(e && e.cobroConfirmado);
        var conflicto = !!(e && e.status === 409);
        var sinReferencia = !!(e && e.codigo === "F123_REFERENCIA_PAGO_NO_GUARDADA");
        var _detPago = "";
        if (e && (e.status || e.message || e.codigo)) {
          _detPago = " (" + (e.status ? "HTTP " + e.status + ": " : "") + String(e.message || e.codigo || "").slice(0, 160) + ")";
        }
        if (conflicto) msg.textContent = (confirmado
          ? (es ? "Pago confirmado; asignación en conflicto. Revisa el historial antes de continuar." : "Payment confirmed; allocation conflict. Review history before continuing.")
          : (es ? "Conflicto de pago; recibo sin confirmar. Revisa la referencia original." : "Payment conflict; receipt unconfirmed. Review the original reference.")) + _detPago;
        else if (confirmado) msg.textContent = (es
          ? "Pago confirmado; asignación pendiente. No cobres de nuevo." : "Payment confirmed; allocation pending. Do not charge again.") + _detPago;
        else if (sinReferencia) msg.textContent = (es
          ? "Referencia no guardada; verifica el estado del pago antes de reanudar." : "Reference not saved; verify payment status before resuming.") + _detPago;
        else msg.textContent = (es
          ? "Pago sin confirmar. Reanuda con la misma referencia." : "Payment unconfirmed. Resume with the same reference.") + _detPago;
      };
      async function finalizar() {
        // The opening balance may already include a replayed payment.
        // Receipt enrichment must never turn an acknowledged payment into a retry.
        var saldoRest = null, ctx = observacionPago.ctx || observacionAsignacion.ctx;
        var timeout;
        try {
          _pagoMismaSesion(ctx);
          var info = await Promise.race([
            fetch(API + "/clientes/" + clienteId + "/cartera", {cache:"no-store"})
              .then(function (r) { return r.ok ? r.json() : null; }),
            new Promise(function (resolve) { timeout = setTimeout(resolve, 2000); })
          ]);
          if (info && !info.error && !info.saldoProvisional && (!info.integridad || info.integridad.ok !== false) && Number.isFinite(info.saldo))
            saldoRest = Math.max(0, -info.saldo);
        } catch (_) { /* Show the confirmed amount alone when balance is unavailable. */ }
        finally { clearTimeout(timeout); }
        enCursoAbono = false;
        cerrar();
        try { _pagoMismaSesion(ctx); } catch (_) { return; }
        mostrarReciboAbono({ monto: monto, saldoRestante: saldoRest, telefono: clienteTelefono, nombre: nombre });
        if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
        refrescarHoy();
      }
      if (pendienteAsignacion) {
        iniciarGuardado();
        reanudarAsignacion(clienteId, pendienteAsignacion, observacionAsignacion).then(finalizar).catch(function (e) {
          if (e && e.codigo === "F123_REFERENCIA_PAGO_NO_GUARDADA") bloqueoAlmacenamiento = true;
          errorAsignacion(e);
        }).finally(function () {
          enCursoAbono = false;
          btn.disabled = bloqueoAlmacenamiento;
          btn.textContent = bloqueoAlmacenamiento
            ? (es ? "Bloqueado (revisar espacio)" : "Blocked (check storage)")
            : (es ? "Reanudar operación" : "Resume operation");
        });
        return;
      }
      var centavos = Math.round(monto * 100);
      if (!Number.isSafeInteger(centavos) || centavos <= 0 || Math.abs(centavos / 100 - monto) > 0.000001) {
        msg.style.color = "#B0183E";
        msg.textContent = es ? "Escribe un abono válido, con máximo dos decimales." : "Enter a valid payment amount, with at most two decimals.";
        return;
      }
      var partes = partesElegidas(monto);
      if (recuperacionOriginal && partes.length) return;
      var asignadoCentavos = partes.reduce(function (s, p) { return s + Math.round(p.monto * 100); }, 0);
      // Consent covers one amount and one ordered set of purchases.
      var reparto = JSON.stringify([centavos, partes]);
      if (elegidos.length && asignadoCentavos !== centavos && repartoConfirmado !== reparto) {
        msg.style.color = "#B0183E";
        msg.dataset.exceso = "1";
        var sobraCents = centavos - asignadoCentavos;
        msg.textContent = es
          ? "El abono supera los consumos elegidos (" + fmt(asignadoCentavos / 100) + "). Elige qué hacer:"
          : "Payment exceeds selected purchases (" + fmt(asignadoCentavos / 100) + "). Choose how to proceed:";
        var exBox = q("pp-ab-exceso-acciones");
        if (exBox && sobraCents > 0) {
          exBox.textContent = "";
          exBox.style.display = "flex";
          if (asignadoCentavos > 0) {
            var bAjustar = document.createElement("button");
            bAjustar.type = "button";
            bAjustar.className = "pp-anular";
            bAjustar.textContent = es ? ("Ajustar abono a " + fmt(asignadoCentavos / 100)) : ("Adjust payment to " + fmt(asignadoCentavos / 100));
            bAjustar.addEventListener("click", function () {
              if (!exBox.contains(bAjustar)) return;
              descartarReparto();
              q("pp-ab-monto").value = (asignadoCentavos / 100).toFixed(2);
              montoEditadoPorOperador = true;
              actualizarResumenAbono(centavosElegidos());
              q("pp-ab-ok").focus();
            });
            exBox.appendChild(bAjustar);
          }
          var bDejar = document.createElement("button");
          bDejar.type = "button";
          bDejar.className = "pp-anular";
          bDejar.textContent = asignadoCentavos > 0
            ? (es ? ("Aplicar " + fmt(asignadoCentavos / 100) + " y dejar " + fmt(sobraCents / 100) + " sin asignar")
                  : ("Apply " + fmt(asignadoCentavos / 100) + " and leave " + fmt(sobraCents / 100) + " unassigned"))
            : (es ? ("Dejar " + fmt(sobraCents / 100) + " sin asignar")
                  : ("Leave " + fmt(sobraCents / 100) + " unassigned"));
          bDejar.addEventListener("click", function () {
            if (!exBox.contains(bDejar)) return;
            descartarReparto();
            repartoConfirmado = reparto;
            try { q("pp-ab-ok").click(); }
            finally { repartoConfirmado = null; }
          });
          exBox.appendChild(bDejar);
        }
        return;
      }
      // A pending payment reference cannot be changed by editing the amount.
      // Validate before persisting an allocation against its immutable opId.
      if (anterior && Math.round(Number(anterior.monto) * 100) !== centavos) {
        msg.style.color = "#B0183E";
        msg.textContent = es ? "Hay un abono anterior por confirmar. Usa su importe original antes de registrar otro." : "An earlier payment needs confirmation. Use its original amount before recording another.";
        return;
      }
      iniciarGuardado();
      var notaUsuario = (q("pp-ab-nota") && q("pp-ab-nota").value || "").trim();
      mostrarMedio(metodoPagoElegido, true);
      var motivo = anterior ? anterior.motivo : (notaUsuario || "Abono");
      var tarea;
      if (partes.length) {
        // Persist the entire intention BEFORE touching money. After a reload,
        // the same paymentOpId is used for verification/retry; never a second payment.
        var pagoId = (anterior && anterior.opId) ||
          ("customer-payment:" + (global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2)));
        pendienteAsignacion = {
          paymentOpId: pagoId, opId: "customer-allocation:" + pagoId.slice("customer-payment:".length),
          abonoId: null, partes: partes, monto: monto, motivo: motivo
        };
        var medio = anterior ? anterior.metodoPago : metodoPagoElegido;
        if (medio) pendienteAsignacion.metodoPago = medio;
        if (observacionPago.ctx && observacionPago.ctx.store) pendienteAsignacion.paymentGeneration = observacionPago.generation;
        tarea = guardarReferenciaPagoDurable(
          claveAsignacion(clienteId), pendienteAsignacion, false, clienteId, "allocation", observacionAsignacion)
          .then(function (ctx) { return reanudarAsignacion(clienteId, pendienteAsignacion, { ctx: ctx }); })
          .catch(function (errorGuardar) {
            // Keep the exact pending reference if storage succeeded and the
            // network failed. Never create a new opId on an uncertain payment.
            throw errorGuardar;
          });
      } else {
        tarea = global.ocEnviarAbono(clienteId, monto, motivo, { contextoPago: observacionAsignacion.ctx, paymentObservation: observacionPago, directResume: (anterior && anterior.opId) || recuperacionOriginal, metodoPago: metodoPagoElegido });
      }
      Promise.resolve(tarea).then(finalizar).catch(function (e) {
        if (e && e.codigo === "F123_REFERENCIA_PAGO_NO_GUARDADA") bloqueoAlmacenamiento = true;
        if (pendienteAsignacion) {
          q("pp-ab-monto").disabled = true;
          q("pp-ab-ok").textContent = es ? "Reanudar operación" : "Resume operation";
          errorAsignacion(e);
        } else {
          msg.style.color = "#B0183E";
          var _stAb = e && e.status ? ("HTTP " + e.status + ": ") : "";
          msg.textContent = (e && e.message) ? (_stAb + e.message) : (es ? "No se pudo confirmar el abono." : "Could not confirm the payment.");
        }
      }).finally(function () {
        enCursoAbono = false;
        btn.disabled = bloqueoAlmacenamiento;
        if (bloqueoAlmacenamiento) btn.textContent = es ? "Bloqueado (revisar espacio)" : "Blocked (check storage)";
        else if (!pendienteAsignacion) btn.textContent = textoBtnOriginal;
      });
    });

    q("pp-ab-monto").focus();
    if (q("pp-ab-monto").disabled) m.querySelector(".pp-caja").focus();
  }
  global.abonarCliente = modalAbonar;

  /* Cancel the installment agreement. Nothing is deleted and the balance is
     untouched: it emits a plan_pago_anulado fact, and from then on the engine
     stops seeing an active plan. If a new one is agreed later, it is created
     fresh and the history shows both. */
  // Only a recorded payment can be reversed. Store credit has its own rules.
  function modalReverso(cid, nombre, pago, vigente, repintar) {
    if (!vigente() || document.getElementById("pp-reverso")) return;
    var es = String(global.OCI18n?.locale?.() || "").startsWith("es");
    var generacion = generacionSesionPlanes;
    var m = document.createElement("div");
    document.getElementById("pp-recibo-toast")?.remove();
    m.id = "pp-reverso";
    m.className = "pp-modal";
    var metodo = {efectivo:es?"Efectivo":"Cash", transferencia:es?"Transferencia":"Transfer", tarjeta:es?"Tarjeta":"Card"}[pago.metodoPago];
    var importe = fmt(pago.monto);
    var titulo = (es ? "Revertir abono de " : "Reverse payment of ") + importe;
    m.innerHTML = '<div class="pp-caja" role="dialog" aria-labelledby="pp-rev-titulo" aria-describedby="pp-rev-info">' +
      '<h3 id="pp-rev-titulo">' + esc(titulo) + '</h3><p id="pp-rev-info">' +
      esc([nombre, metodo, new Date(pago.fecha).toLocaleString(es?"es":"en")].join(" · ")) + '<br>' +
      (es ? "Se quitará este abono de la cuenta. La deuda aumentará o el crédito a favor disminuirá. No se enviará dinero al cliente." :
        "Removing this payment increases the amount owed or reduces available credit. This does not issue a refund.") + '</p>' +
      '<div class="pp-fg"><label for="pp-rev-motivo">' + (es?"Motivo obligatorio":"Reason required") +
      '</label><input id="pp-rev-motivo" required maxlength="300" autocomplete="off" aria-describedby="pp-rev-msg"></div>' +
      '<p class="pp-msg" role="alert" id="pp-rev-msg"></p>' +
      '<button type="button" class="pp-btn" id="pp-rev-ok">' + (es?"Confirmar reverso":"Confirm reversal") + '</button>' +
      '<button type="button" class="pp-btn gris" id="pp-rev-cancel">' + (es?"Cancelar":"Cancel") + '</button></div>';
    document.body.appendChild(m);
    var retirar = focoFormulario(m), ocupado = false;
    var motivo = m.querySelector("input"), ok = m.querySelector("#pp-rev-ok"), msg = m.querySelector("#pp-rev-msg");
    function cerrar() { if (!ocupado) retirar(); }
    m.querySelector("#pp-rev-cancel").onclick = cerrar;
    m.onkeydown = function(e) { if (e.key === "Escape") { e.stopPropagation(); cerrar(); } };
    motivo.focus();
    ok.onclick = async function() {
      if (ocupado || !m.isConnected) return;
      if (!vigente() || generacion !== generacionSesionPlanes) {
        ok.disabled = true;
        msg.textContent = es?"La cuenta cambió. Vuelve a abrir el historial.":"Account changed. Reopen the history.";
        return;
      }
      var razon = motivo.value.trim();
      if (!razon) {
        msg.textContent = es?"Escribe el motivo del reverso.":"Enter a reason for the reversal.";
        motivo.focus();
        return;
      }
      var clave = global.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2);
      ocupado = true;
      ok.disabled = motivo.disabled = true;
      m.querySelector("#pp-rev-cancel").disabled = true;
      m.querySelector(".pp-caja").focus();
      msg.textContent = es?"Guardando…":"Saving…";
      var url = "/api/clientes/" + encodeURIComponent(cid) + "/";
      var datos = {abonoId:pago.id, motivo:razon, opId:"reverso-abono:" + clave};
      var info, _errRev = "";
      try {
        var res = await fetch(url+"revertir-abono", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(datos)});
        if (res.ok) info = await res.json();
        else {
          var _jbRev = await res.json().catch(function () { return null; });
          _errRev = " (HTTP " + res.status + (_jbRev && _jbRev.error ? ": " + String(_jbRev.error).slice(0, 140) : "") + ")";
        }
      } catch (eRev) {
        _errRev = (eRev && eRev.message) ? " (" + String(eRev.message).slice(0, 140) + ")" : "";
      }
      // A lost response is ambiguous. Read the ledger instead of submitting again.
      if (!info && vigente()) {
        try {
          var lectura = await fetch(url+"cartera");
          if (lectura.ok) info = await lectura.json();
        } catch (_) {}
      }
      retirar();
      if (!vigente() || generacion !== generacionSesionPlanes) return;
      var confirmado = info && !info.saldoProvisional && info.integridad?.ok &&
        info.historial?.some(function(h) { return h.tipo==="reverso_abono" && h.abonoId===pago.id && h.monto===pago.monto; });
      var mensaje = confirmado ? (es?"Abono revertido · ":"Payment reversed · ") + importe :
        ((es?"No se pudo confirmar el reverso. Consulta el historial.":"Reversal unconfirmed. Check the history.") + _errRev);
      if (!await repintar(info, mensaje) || generacion !== generacionSesionPlanes) return;
      anunciarRecibo(mensaje);
      refrescarHoy();
    };
  }

  function modalAnular(clienteId) {
    if (document.getElementById("pp-modal-anular")) return;
    var es = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
    var m = document.createElement("div");
    m.className = "pp-modal";
    m.id = "pp-modal-anular";
    m.innerHTML =
      '<div class="pp-caja" role="dialog" aria-labelledby="pp-an-titulo">' +
        '<h3 id="pp-an-titulo">' + (es ? "Cambiar acuerdo de cuotas" : "Change the installment agreement") + '</h3>' +
        '<p class="pp-resumen">' + (es ? "La deuda NO se perdona: el saldo queda exactamente igual. Solo se anula el calendario acordado y podrás pactar uno nuevo después desde Anotar fiado." : "The debt is NOT forgiven: the balance stays the same. What gets cancelled is the agreed schedule. You can set up new installments later from Record credit.") + '</p>' +
        '<div class="pp-fg"><label for="pp-an-motivo">' + (es ? "Motivo del cambio (opcional)" : "Why it is changing (optional)") + '</label>' +
          '<input id="pp-an-motivo" type="text" autocomplete="off"></div>' +
        '<button type="button" class="pp-btn" id="pp-an-ok">' + (es ? "Anular acuerdo" : "Cancel the agreement") + '</button>' +
        '<button type="button" class="pp-btn gris" id="pp-an-cancel">' + (es ? "Dejarlo como está" : "Leave it as is") + '</button>' +
        '<p class="pp-msg" id="pp-an-msg" role="status"></p>' +
      '</div>';
    var retirarFormulario = typeof focoFormulario === "function" ? focoFormulario(m) : function () { try { m.remove(); } catch (_) {} };
    document.body.appendChild(m);
    var enCursoAbono = false;
    function cerrar() { if (enCursoAbono) return; document.removeEventListener("keydown", onKey, true); retirarFormulario(); }
    function onKey(ev) { if (ev.key === "Escape" || ev.key === "Esc") { ev.stopPropagation(); cerrar(); } }
    document.addEventListener("keydown", onKey, true);
    m.addEventListener("click", function (ev) { if (ev.target === m) cerrar(); });
    m.querySelector("#pp-an-cancel").addEventListener("click", cerrar);
    m.querySelector("#pp-an-ok").addEventListener("click", function (ev) {
      var btn = ev.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      global.AMG.PlanPagos.anularPlan(clienteId, m.querySelector("#pp-an-motivo").value || "")
        .then(function () {
          cerrar();
          var chip = document.getElementById("pp-chip-" + clienteId);
          if (chip) chip.remove();
          if (global.pintarSaldoCartera) global.pintarSaldoCartera(clienteId);
          refrescarHoy();
        })
        .catch(function (e) {
          btn.disabled = false;
          var msg = m.querySelector("#pp-an-msg");
          msg.style.color = "#B0183E";
          msg.textContent = (e && e.message) || "Could not cancel it.";
        });
    });
  }

  // ---------------------------------------------------------------------------
  // B3 · la alerta en Hoy, y el filtro en Clientes
  // ---------------------------------------------------------------------------
  function clientesConEstado() {
    if (!global.AMG || !global.AMG.PlanPagos) return Promise.resolve(null);
    return fetch(API + "/clientes").then(function (r) {
      if (!r.ok) throw new Error("Customer list unavailable");
      return r.json();
    }).then(function (d) {
      var lista = ((d && d.clientes) || d || []).filter(function (c) { return c && !c.borrado && !c.despedido; });
      var planes = global.AMG.PlanPagos;
      var estados = typeof planes.estadosDePlanes === "function"
        ? planes.estadosDePlanes(lista.map(function (c) { return c.id; }))
        : Promise.all(lista.map(function (c) { return planes.estadoDelPlan(c.id); }));
      return estados.then(function (resultados) {
        return lista.map(function (c, i) { return { id: c.id, nombre: c.nombre, estado: resultados[i] }; });
      });
    }).catch(function () { return null; });
  }

  var revisionResumenHoy = 0, generacionSesionPlanes = 0;

  function identidadPlanes() {
    try {
      var auth = global.OCAuth, tienda = global.OCTienda, persona = global.OCCurrentUser;
      return JSON.stringify([generacionSesionPlanes, global.OC_AUTH_SESSION_EPOCH || 0,
        auth && auth.rolActual(), tienda && tienda.licenciaActual && tienda.licenciaActual(), tienda && tienda.cuadernoId && tienda.cuadernoId(), persona && persona.id]);
    } catch (_) { return null; }
  }

  function limpiarResumenHoy() {
    var caja = document.getElementById("pp-hoy");
    if (caja) { caja.classList.remove("hay"); caja.innerHTML = ""; }
  }

  var resumenEnCurso = null;
  var _debounceHoyTimer = null;
  var _debounceHoyPendiente = null;
  function _ejecutarRefrescarHoyAhora(identidad) {
    if (identidad === null || !esDueno()) { revisionResumenHoy++; limpiarResumenHoy(); return Promise.resolve(); }
    if (resumenEnCurso && resumenEnCurso.identidad === identidad) {
      resumenEnCurso.trailing = true;
      revisionResumenHoy++;
      return resumenEnCurso.promise;
    }
    var trabajo = { identidad: identidad, trailing: false };
    resumenEnCurso = trabajo;
    trabajo.promise = Promise.resolve().then(function repetir() {
      if (resumenEnCurso !== trabajo || identidad !== identidadPlanes() || !esDueno()) return;
      trabajo.trailing = false;
      return Promise.resolve(ejecutarResumenHoy()).then(function () {
        if (trabajo.trailing) return repetir();
      });
    }).finally(function () {
      if (resumenEnCurso === trabajo) resumenEnCurso = null;
    });
    return trabajo.promise;
  }
  function refrescarHoy() {
    var identidad = identidadPlanes();
    if (identidad === null || !esDueno()) {
      if (_debounceHoyTimer) { clearTimeout(_debounceHoyTimer); _debounceHoyTimer = null; }
      if (_debounceHoyPendiente) { var r = _debounceHoyPendiente.resolve; _debounceHoyPendiente = null; r(); }
      revisionResumenHoy++;
      limpiarResumenHoy();
      return Promise.resolve();
    }
    if (_debounceHoyTimer) { clearTimeout(_debounceHoyTimer); _debounceHoyTimer = null; }
    if (!_debounceHoyPendiente || _debounceHoyPendiente.identidad !== identidad) {
      var resFn;
      var p = new Promise(function (resolve) { resFn = resolve; });
      _debounceHoyPendiente = { identidad: identidad, promise: p, resolve: resFn };
    }
    var actual = _debounceHoyPendiente;
    _debounceHoyTimer = setTimeout(function () {
      _debounceHoyTimer = null;
      if (_debounceHoyPendiente === actual) _debounceHoyPendiente = null;
      _ejecutarRefrescarHoyAhora(identidadPlanes()).then(actual.resolve, actual.resolve);
    }, 150);
    return actual.promise;
  }

  function ejecutarResumenHoy() {
    var caja = document.getElementById("pp-hoy");
    if (!caja) return;
    var revision = ++revisionResumenHoy, identidad = identidadPlanes();
    function sesionVigente() { return identidad !== null && esDueno() && identidad === identidadPlanes(); }
    if (!sesionVigente()) { limpiarResumenHoy(); return; }
    return clientesConEstado().then(function (todos) {
      if (revision !== revisionResumenHoy || !sesionVigente() || document.getElementById("pp-hoy") !== caja) return;
      var atrasados = (todos || []).filter(function (x) {
        if (!x.estado.hayPlan || x.estado.estado !== "atrasado") return false;
        // La casilla de avisarme manda tambien aca.
        try { return global.AMG.Cartera ? global.AMG.Cartera.alertaActiva(x.id) : true; } catch (_) { return true; }
      });
      if (!atrasados.length) { limpiarResumenHoy(); return; }
      var total = atrasados.reduce(function (a, x) { return a + Math.abs(x.estado.diferencia); }, 0);
      var n = atrasados.length;
      var es = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
      caja.innerHTML =
        '<p class="t">' + (es
          ? (n === 1 ? "1 cuota aún no ha llegado" : n + " cuotas aún no han llegado")
          : (n + (n === 1 ? " payment has not arrived" : " payments have not arrived"))) + '</p>' +
        '<p class="s">' + (es
          ? (fmt(total) + " en total, de " + (n === 1 ? "un cliente" : n + " clientes") + " con plan de pagos.")
          : (fmt(total) + " in total, from " + (n === 1 ? "one customer" : n + " customers") + " on a payment plan.")) + '</p>' +
        '<button type="button" id="pp-ver">' + (es ? "Ver quiénes son" : "See who they are") + '</button>';
      caja.classList.add("hay");
      caja.querySelector("#pp-ver").addEventListener("click", function () {
        if (!sesionVigente()) return;
        var b = document.querySelector('nav button[data-vista="clientes"]');
        if (b) b.click();
        setTimeout(function () { if (sesionVigente()) aplicarFiltro("atrasados"); }, 400);
      });
    });
  }

  var solicitudFiltro = 0;
  function aplicarFiltro(cual) {
    var solicitud = ++solicitudFiltro, identidad = identidadPlanes();
    var barra = document.getElementById("pp-filtro");
    if (barra) {
      barra.querySelectorAll("button").forEach(function (b) {
        b.classList.toggle("on", b.dataset.f === cual);
      });
    }
    var estado = document.getElementById("pp-filtro-vacio");
    if (estado) estado.hidden = true;
    return (cual === "todos" ? Promise.resolve([]) : clientesConEstado()).then(function (todos) {
      if (solicitud !== solicitudFiltro || !esDueno() || identidad === null || identidad !== identidadPlanes()) return;
      var mapa = Object.create(null);
      (todos || []).forEach(function (x) { mapa[x.id] = x.estado; });
      var visibles = 0;
      var tarjetas = document.querySelectorAll('#vista-clientes .cliente-card [id^="cartera-"]');
      tarjetas.forEach(function (el) {
        var id = el.id.replace("cartera-", "");
        var e = mapa[id] || { hayPlan: false };
        var mostrar = cual === "todos" || !todos ||
          (cual === "conplan" && e.hayPlan) ||
          (cual === "atrasados" && e.hayPlan && e.estado === "atrasado");
        // Se oculta la TARJETA entera, no solo el chip: filtrar a medias es peor
        // que no filtrar, porque deja al dueno contando tarjetas vacias.
        el.closest(".cliente-card").style.display = mostrar ? "" : "none";
        if (mostrar) visibles += 1;
      });
      if (!estado || cual === "todos" || (todos && (visibles || (!tarjetas.length && todos.length)))) return;
      var es = global.OCI18n && String(global.OCI18n.locale()).startsWith("es");
      estado.querySelector("[role=status]").textContent = !todos
        ? (es ? "No se pudo aplicar el filtro." : "Could not apply the filter.")
        : (es ? "Ningún cliente coincide con este filtro." : "No customers match this filter.");
      estado.querySelector("button").textContent = es ? "Ver todos" : "Show all";
      estado.hidden = false;
    });
  }

  function limpiarBannerIntentos() {
    var b = document.getElementById("f123-pending-intents-banner");
    if (b) b.remove();
  }

  async function verificarIntentosPendientes() {
    if (!esDueno()) { limpiarBannerIntentos(); return []; }
    var gen = generacionSesionPlanes;
    try {
      var ctx = await _pagoContextoNegocio();
      if (!ctx || !ctx.store || typeof ctx.store.listPending !== "function") return [];
      var lista = await ctx.store.listPending();
      if (gen !== generacionSesionPlanes || !esDueno()) { limpiarBannerIntentos(); return []; }
      if (!Array.isArray(lista) || !lista.length) { limpiarBannerIntentos(); return []; }
      try {
        if (global.F123Diag && global.F123Diag.log) {
          global.F123Diag.log("PENDING_INTENTS_FOUND", { n: lista.length, kinds: lista.map(function (x) { return x.kind; }).slice(0, 8) });
        }
      } catch (_) {}
      var hoy = document.getElementById("vista-hoy");
      if (!hoy) return lista;
      limpiarBannerIntentos();
      var es = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
      var banner = document.createElement("div");
      banner.id = "f123-pending-intents-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      banner.style.cssText = "margin:0 0 12px;padding:12px 14px;border-radius:12px;background:#FFF8E6;border:1.5px solid #D97706;color:#7C2D12;display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13.5px;line-height:1.4;";
      var txt = document.createElement("span");
      txt.textContent = es
        ? ("Hay " + lista.length + (lista.length === 1 ? " operación de cartera sin confirmar" : " operaciones de cartera sin confirmar") + " tras un corte. Abre la ficha del cliente para reanudar o revisar.")
        : ("There " + (lista.length === 1 ? "is 1 unconfirmed wallet operation" : "are " + lista.length + " unconfirmed wallet operations") + " after an interruption. Open the customer card to resume or review.");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.style.cssText = "padding:6px 10px;border-radius:8px;border:1px solid #D97706;background:#FFFFFF;color:#7C2D12;font-weight:700;cursor:pointer;flex-shrink:0;";
      btn.textContent = es ? "Entendido" : "Dismiss";
      btn.addEventListener("click", function () { banner.remove(); });
      banner.appendChild(txt);
      banner.appendChild(btn);
      hoy.insertBefore(banner, hoy.firstChild);
      return lista;
    } catch (_) {
      return [];
    }
  }

  function montar() {
    var hoy = document.getElementById("vista-hoy");
    if (hoy && !document.getElementById("pp-hoy")) {
      var d = document.createElement("div");
      d.id = "pp-hoy";
      hoy.insertBefore(d, hoy.firstChild);
    }
    var cli = document.getElementById("vista-clientes");
    if (cli && !document.getElementById("pp-filtro") && esDueno()) {
      var f = document.createElement("div");
      f.id = "pp-filtro";
      var esFilt = !!(global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es"));
      f.innerHTML =
        '<button type="button" data-f="todos" class="on">' + (esFilt ? "Todos" : "All") + '</button>' +
        '<button type="button" data-f="conplan">' + (esFilt ? "Con plan" : "On a plan") + '</button>' +
        '<button type="button" data-f="atrasados">' + (esFilt ? "Atrasados" : "Behind") + '</button>';
      var ancla = cli.querySelector("details");
      if (ancla && ancla.nextSibling) cli.insertBefore(f, ancla.nextSibling);
      else cli.appendChild(f);
      var estado = document.createElement("p");
      estado.id = "pp-filtro-vacio";
      estado.hidden = true;
      estado.innerHTML = '<span role="status"></span> <button type="button" id="pp-filtro-reset">Show all</button>';
      f.after(estado);
      estado.querySelector("button").addEventListener("click", function () {
        aplicarFiltro("todos").then(function () { f.querySelector('[data-f="todos"]').focus(); });
      });
      f.querySelectorAll("button").forEach(function (b) {
        b.addEventListener("click", function () { aplicarFiltro(b.dataset.f); });
      });
    }
    refrescarHoy();
    try { verificarIntentosPendientes(); } catch (_) {}
  }

  global.addEventListener("oc-login", function () {
    document.getElementById("pp-reverso")?.remove();
    generacionSesionPlanes += 1;
    limpiarResumenHoy();
    limpiarBannerIntentos();
    setTimeout(montar, 600);
  });
  global.addEventListener("oc-sync-merge", function () { try { refrescarHoy(); } catch (_) {} });
  global.addEventListener("oc-catalogo-cambiado", function () { try { refrescarHoy(); } catch (_) {} });
  try {
    if (global.AMG && global.AMG.EventBus && typeof global.AMG.EventBus.on === "function") {
      global.AMG.EventBus.on("oc:datos:clientes", function () { try { refrescarHoy(); } catch (_) {} });
    }
  } catch (_) {}
  /* Al cerrar sesion la alerta desaparece: un encargado no debe ver la lista
     global de quien debe, ni siquiera de refilon. */
  global.addEventListener("oc-logout", function () {
    solicitudFiltro += 1;
    var estado = document.getElementById("pp-filtro-vacio");
    if (estado) estado.hidden = true;
    document.getElementById("pp-reverso")?.remove();
    generacionSesionPlanes += 1;
    limpiarResumenHoy();
    limpiarBannerIntentos();
  });

  global.AMG = global.AMG || {};
  global.AMG.PlanPagosUI = { modalReverso: modalReverso, VERSION: "1.0.0", refrescarHoy: refrescarHoy, aplicarFiltro: aplicarFiltro, montar: montar, normalizarTelefonoWA: normalizarTelefonoWA, enlaceWhatsAppRecibo: enlaceWhatsAppRecibo, verificarIntentosPendientes: verificarIntentosPendientes };
})(typeof window !== "undefined" ? window : this);
