/*!
 * post-merge-alerts.js — Bandeja visual de excepciones (Lote 4, friendly123lab)
 *
 * Consume la salida pura de OCLedger.reconciliarPostMerge(rawFacts, options)
 * y la traduce a alertas claras y accionables en Avanzado.
 *
 * Regla de oro (igual que docs/reconciliacion.js): SOLO MIRA Y REPORTA.
 * Jamas modifica, borra ni corrige hechos automaticamente.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.F123PostMergeAlerts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function usd(centavos) {
    var n = Number(centavos);
    if (!Number.isFinite(n)) return "$0.00";
    var sign = n < 0 ? "-" : "";
    return sign + "$" + (Math.abs(n) / 100).toFixed(2);
  }

  var META = {
    EXTEMPORANEO_POST_CIERRE: {
      prioridad: 1,
      severidad: "alta",
      color: "#C0392B",
      fondo: "#FDEDEC",
      etiqueta: "Movimiento tardío tras cierre de mes"
    },
    OFFLINE_CREDIT_LIMIT_OVERDRAFT: {
      prioridad: 2,
      severidad: "alta",
      color: "#C0392B",
      fondo: "#FDEDEC",
      etiqueta: "Sobregiro de cupo offline"
    },
    SUSPICIOUS_HUMAN_DUPLICATE: {
      prioridad: 3,
      severidad: "media",
      color: "#9A6700",
      fondo: "#FFF8E1",
      etiqueta: "Posible abono duplicado entre equipos"
    },
    CONFLICT_409_OPID: {
      prioridad: 4,
      severidad: "media",
      color: "#9A6700",
      fondo: "#FFF8E1",
      etiqueta: "Conflicto de operación (mismo ID)"
    },
    REVERSAL_MISMATCH: {
      prioridad: 5,
      severidad: "alta",
      color: "#C0392B",
      fondo: "#FDEDEC",
      etiqueta: "Reverso no coincide con el abono"
    },
    ORPHAN_REVERSAL: {
      prioridad: 6,
      severidad: "media",
      color: "#9A6700",
      fondo: "#FFF8E1",
      etiqueta: "Reverso sin abono original"
    },
    IGNORED_DUPLICATE_REVERSAL: {
      prioridad: 7,
      severidad: "info",
      color: "#2E6278",
      fondo: "#EEF5F8",
      etiqueta: "Doble reverso ignorado"
    },
    INVALID_CENTS: {
      prioridad: 8,
      severidad: "alta",
      color: "#C0392B",
      fondo: "#FDEDEC",
      etiqueta: "Monto inválido"
    }
  };

  function describir(ex) {
    var code = ex && ex.code ? String(ex.code) : "UNKNOWN";
    switch (code) {
      case "EXTEMPORANEO_POST_CIERRE":
        return "Llegó un movimiento de " + esc(ex.originYm) + " por " + usd(ex.centavos) +
          " después del cierre. Se contabilizó en " + esc(ex.postedToYm) + " (ref: " + esc(ex.opId) + ").";
      case "OFFLINE_CREDIT_LIMIT_OVERDRAFT":
        return "Cliente " + esc(ex.clienteId) + " quedó en " + usd(ex.debtCents) +
          " sobre un cupo de " + usd(ex.limitCents) + " (ref: " + esc(ex.opId) + ").";
      case "SUSPICIOUS_HUMAN_DUPLICATE":
        return "Cliente " + esc(ex.clienteId) + ": dos abonos de " + usd(ex.centavos) +
          " en distintos teléfonos en menos de 5 min (" + esc(ex.opId) + " y " + esc(ex.otherOpId) + ").";
      case "CONFLICT_409_OPID":
        return "Dos equipos enviaron datos distintos con ID " + esc(ex.opId) +
          ". Se conservó " + esc(ex.winnerDevice) + ".";
      case "IGNORED_DUPLICATE_REVERSAL":
        return "Segundo reverso ignorado sobre " + esc(ex.reversesReceiptId) +
          ". Ganó " + esc(ex.winnerOpId) + ".";
      case "ORPHAN_REVERSAL":
        return "Reverso " + esc(ex.opId) + " apunta al abono inexistente " + esc(ex.reversesReceiptId) + ".";
      case "REVERSAL_MISMATCH":
        return "Reverso " + esc(ex.opId) + " no coincide con cliente/monto de " + esc(ex.reversesReceiptId) + ".";
      default:
        return "Excepción " + esc(code) + " (ref: " + esc(ex && ex.opId) + ").";
    }
  }

  function clasificar(report) {
    var r = report || {};
    var exceptions = Array.isArray(r.exceptions) ? r.exceptions : [];
    var items = exceptions.map(function (ex) {
      var code = ex && ex.code ? String(ex.code) : "UNKNOWN";
      var meta = META[code] || {
        prioridad: 9,
        severidad: "info",
        color: "#2E6278",
        fondo: "#EEF5F8",
        etiqueta: code
      };
      return {
        code: code,
        prioridad: meta.prioridad,
        severidad: meta.severidad,
        color: meta.color,
        fondo: meta.fondo,
        etiqueta: meta.etiqueta,
        mensaje: describir(ex),
        raw: ex
      };
    }).sort(function (a, b) { return a.prioridad - b.prioridad; });

    var counts = {
      total: items.length,
      EXTEMPORANEO_POST_CIERRE: 0,
      OFFLINE_CREDIT_LIMIT_OVERDRAFT: 0,
      SUSPICIOUS_HUMAN_DUPLICATE: 0,
      otros: 0
    };
    for (var i = 0; i < items.length; i++) {
      var c = items[i].code;
      if (Object.prototype.hasOwnProperty.call(counts, c)) counts[c] += 1;
      else counts.otros += 1;
    }

    return {
      ledgerBalanced: Boolean(r.ledgerBalanced !== false),
      counts: counts,
      items: items
    };
  }

  function renderHtml(report, options) {
    var opts = options || {};
    var resumen = clasificar(report);
    var soloCriticas = Boolean(opts.soloCriticas);
    var visibles = soloCriticas
      ? resumen.items.filter(function (x) { return x.severidad === "alta"; })
      : resumen.items;

    var badgeColor = resumen.ledgerBalanced ? "#0B6E4F" : "#C0392B";
    var badgeText = resumen.ledgerBalanced ? "Libro cuadrado al centavo" : "Revisar cuadre del libro";

    var body = "";
    if (!visibles.length) {
      body = '<p style="margin:8px 0 0;font-size:15px;color:#2C3E50;">Sin alertas pendientes tras la última conciliación.</p>';
    } else {
      body = '<ul style="list-style:none;padding:0;margin:10px 0 0;display:grid;gap:8px;">' +
        visibles.map(function (it) {
          return '<li data-code="' + esc(it.code) + '" data-severidad="' + esc(it.severidad) + '"' +
            ' style="border-left:4px solid ' + it.color + ';background:' + it.fondo + ';padding:10px 12px;border-radius:8px;">' +
            '<div style="font-size:14px;font-weight:700;color:' + it.color + ';">' + esc(it.etiqueta) + '</div>' +
            '<div style="font-size:14px;color:#1F2D3D;margin-top:2px;">' + it.mensaje + '</div>' +
            '</li>';
        }).join("") +
        '</ul>';
    }

    return '<section id="oc-post-merge-alerts" role="region" aria-label="Alertas de conciliación" aria-live="polite"' +
      ' style="margin-top:16px;padding:14px;border:1px solid #D5DEE6;border-radius:12px;background:#FFFFFF;text-align:left;">' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">' +
      '<h3 style="margin:0;font-size:16px;color:#1F2D3D;">Alertas de conciliación entre equipos</h3>' +
      '<span style="font-size:13px;font-weight:700;color:' + badgeColor + ';">' + esc(badgeText) + '</span>' +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;font-size:13px;color:#2C3E50;">' +
      '<span>Tardíos: <strong>' + resumen.counts.EXTEMPORANEO_POST_CIERRE + '</strong></span>' +
      '<span>Cupo: <strong>' + resumen.counts.OFFLINE_CREDIT_LIMIT_OVERDRAFT + '</strong></span>' +
      '<span>Duplicados: <strong>' + resumen.counts.SUSPICIOUS_HUMAN_DUPLICATE + '</strong></span>' +
      '<span>Otros: <strong>' + resumen.counts.otros + '</strong></span>' +
      '</div>' +
      (opts.onToggleFilter
        ? '<button type="button" class="oc-pma-toggle" style="margin-top:10px;min-height:44px;padding:8px 14px;border-radius:8px;border:1px solid #2E6278;background:#FFFFFF;color:#2E6278;font-weight:700;cursor:pointer;">' +
          (soloCriticas ? "Ver todas (" + resumen.counts.total + ")" : "Ver solo urgentes") +
          '</button>'
        : '') +
      body +
      '</section>';
  }

  function montar(container, rawFacts, options) {
    if (!container) return null;
    var ledger = (options && options.ledger) || (root && root.OCLedger);
    if (!ledger || typeof ledger.reconciliarPostMerge !== "function") {
      return null;
    }
    var report = ledger.reconciliarPostMerge(rawFacts, options);
    var soloCriticas = false;

    function pintar() {
      container.innerHTML = renderHtml(report, {
        soloCriticas: soloCriticas,
        onToggleFilter: true
      });
      var btn = container.querySelector(".oc-pma-toggle");
      if (btn && typeof btn.addEventListener === "function") {
        btn.addEventListener("click", function () {
          soloCriticas = !soloCriticas;
          pintar();
        });
      }
    }

    pintar();
    return clasificar(report);
  }

  return {
    esc: esc,
    usd: usd,
    clasificar: clasificar,
    renderHtml: renderHtml,
    montar: montar
  };
});
