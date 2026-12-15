/* invariantes.js — revision de coherencia de las ventas al arrancar (JFC 2026-09-30).

   NOTAS PARA QUIEN LO TOQUE DESPUES (no borrar):
   - Regla de JFC (2026-09-29): REPARAR SOLO LO DERIVABLE; AVISAR SIEMPRE EN LO QUE TOQUE DINERO.
     Por eso `revisar` no muta nada y `aplicar` solo ejecuta `reparaciones`, que hoy es UNA:
     llenar la percha (ubicacionId) de una venta que la trae vacia, tomandola del producto.
     Jamas sobrescribe un valor existente. Ningun monto se recalcula NUNCA: reescribir dinero
     historico esconde el bug en vez de mostrarlo. No agregar reparaciones de dinero.
   - No borra duplicados ni huerfanos: pueden ser el unico rastro de una venta real.
   - Las ventas anuladas no se revisan: su dinero ya no cuenta.
   - Todo es local: nada de aqui sale del aparato.
   - Los montos se comparan en CENTAVOS enteros (v425): tolerancia de 1 centavo por redondeo. */
(function (global) {
  "use strict";

  function ce(n) { return Math.round((Number(n) || 0) * 100); }
  function num(n) { return typeof n === "number" && isFinite(n); }

  function revisar(estado) {
    var ventas = (estado && estado.ventas) || [];
    var productos = (estado && estado.productos) || [];
    var avisos = [], reparaciones = [];
    var prodPorId = Object.create(null);
    Array.prototype.forEach.call(productos, function (p) { if (p && p.id != null) prodPorId[p.id] = p; });
    var vistos = Object.create(null);

    function avisar(codigo, v, detalle) { try { if (typeof window !== "undefined") { if (window.OCSalud && window.OCSalud.fallo) window.OCSalud.fallo("comisiones", "dinero-" + codigo); else (window.__ocFallos = window.__ocFallos || []).push(["comisiones", "dinero-" + codigo]); } } catch (_) {} avisos.push({ codigo: codigo, ventaId: v && v.id != null ? v.id : null, detalle: detalle }); }

    Array.prototype.forEach.call(ventas, function (v) {
      if (!v || v.anulada) return;

      if (v.id != null) {
        if (vistos[v.id]) avisar("id-duplicado", v, "Two sales share the same id.");
        vistos[v.id] = true;
      }

      if (!num(v.cantidad) || !num(v.precioUnit) || !num(v.costoUnit) || v.cantidad < 0 || v.precioUnit < 0 || v.costoUnit < 0) {
        avisar("numero-invalido", v, "A quantity, price or cost is missing, not a number, or negative.");
      }

      var p = v.productoId != null ? prodPorId[v.productoId] : null;
      if (v.productoId != null && !p) avisar("producto-huerfano", v, "The product of this sale no longer exists.");

      var s = v.split;
      if (s && typeof s === "object") {
        var bruto = ce(s.montoBruto), com = ce(s.montoComisionSocio), neto = ce(s.montoNetoDueno);
        if (Math.abs((com + neto) - bruto) > 1) avisar("dinero-partido", v, "Commission plus owner net does not add up to the sale amount.");
        if (com > bruto) avisar("comision-mayor-que-venta", v, "The commission is larger than the sale itself.");
        if (num(v.cantidad) && num(v.precioUnit) && Math.abs(bruto - ce(v.precioUnit * v.cantidad)) > 1) {
          avisar("bruto-distinto", v, "The recorded sale amount differs from price times quantity.");
        }
      }

      // Unica reparacion: derivable, sin dinero, y solo si esta VACIO.
      if (!v.ubicacionId && p && p.ubicacionId) {
        reparaciones.push({ codigo: "ubicacion-vacia", ventaId: v.id, ubicacionId: p.ubicacionId });
      }
    });

    return { avisos: avisos, reparaciones: reparaciones };
  }

  /* Ejecuta SOLO las reparaciones del informe sobre el arreglo vivo de ventas.
     Devuelve cuantas aplico. Vuelve a comprobar que el campo siga vacio. */
  function aplicar(informe, ventas) {
    var n = 0;
    var reparaciones = (informe && informe.reparaciones) || [];
    if (!reparaciones.length) return 0;
    var pendientes = new Map();
    Array.prototype.forEach.call(ventas || [], function (v) {
      if (!v || v.ubicacionId || v.id !== v.id) return;
      var grupo = pendientes.get(v.id);
      if (!grupo) { grupo = []; pendientes.set(v.id, grupo); }
      grupo.push(v);
    });
    reparaciones.forEach(function (r) {
      if (!r || r.codigo !== "ubicacion-vacia" || r.ventaId !== r.ventaId) return;
      var grupo = pendientes.get(r.ventaId);
      if (!grupo) return;
      grupo.forEach(function (v) {
        if (!v.ubicacionId) { v.ubicacionId = r.ubicacionId; n++; }
      });
      if (r.ubicacionId) pendientes.delete(r.ventaId);
    });
    return n;
  }

  // #25 Strict Backup Schema Validator (Ola I): validates structure before restoring.
  function _tieneClavePeligrosa(obj, depth) {
    if (!obj || typeof obj !== "object" || (depth || 0) > 12) return false;
    if (Array.isArray(obj)) {
      for (var i = 0; i < obj.length; i++) if (_tieneClavePeligrosa(obj[i], (depth || 0) + 1)) return true;
      return false;
    }
    var keys = Object.keys(obj);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (k === "__proto__" || k === "constructor" || k === "prototype") return true;
      if (_tieneClavePeligrosa(obj[k], (depth || 0) + 1)) return true;
    }
    return false;
  }
  function validarRespaldo(paquete) {
    var errores = [];
    if (!paquete || typeof paquete !== "object" || Array.isArray(paquete)) {
      return { ok: false, errores: ["Backup root must be a JSON object."] };
    }
    if (_tieneClavePeligrosa(paquete, 0)) {
      errores.push("Backup contains forbidden prototype keys.");
    }
    var datos = (paquete.datos && typeof paquete.datos === "object" && !Array.isArray(paquete.datos)) ? paquete.datos : paquete;
    if (paquete.schemaVersion != null && (!Number.isFinite(Number(paquete.schemaVersion)) || Number(paquete.schemaVersion) > 3)) {
      errores.push("Unsupported backup schemaVersion.");
    }
    var colecciones = ["productos", "ventas", "ubicaciones", "clientes", "gastos", "movimientos", "promotoras"];
    for (var i = 0; i < colecciones.length; i++) {
      var col = colecciones[i];
      if (datos[col] !== undefined && !Array.isArray(datos[col])) {
        errores.push("Collection '" + col + "' must be an array.");
      }
    }
    if (Array.isArray(datos.ventas)) {
      for (var vIdx = 0; vIdx < datos.ventas.length; vIdx++) {
        var v = datos.ventas[vIdx];
        if (!v || typeof v !== "object") { errores.push("Invalid sale entry at index " + vIdx + "."); break; }
        if (v.precioUnit != null && !Number.isFinite(Number(v.precioUnit))) { errores.push("Non-finite price in sale " + (v.id || vIdx) + "."); break; }
      }
    }
    return { ok: errores.length === 0, errores: errores };
  }

  // #7 Credit Limit & Aging Gate (Ola J): exact integer-cent credit check without mutating state.
  function evaluarCredito(opts) {
    opts = opts && typeof opts === "object" ? opts : {};
    var saldoActual = ce(opts.saldoActual || 0);
    var nuevoCargo = ce(opts.nuevoCargo || 0);
    var limite = opts.limite != null ? ce(opts.limite) : null;
    var diasMora = Math.max(0, Math.floor(Number(opts.diasMora) || 0));
    var maxDiasMora = opts.maxDiasMora != null ? Math.max(0, Math.floor(Number(opts.maxDiasMora))) : null;
    var tramoMora = diasMora === 0 ? "al-dia" : diasMora <= 30 ? "1-30" : diasMora <= 60 ? "31-60" : diasMora <= 90 ? "61-90" : "90+";
    var proyectado = saldoActual + nuevoCargo;
    var disponibleCentavos = limite != null ? (limite - saldoActual) : null;
    if (nuevoCargo <= 0) return { permitido: false, motivo: "monto-invalido", disponibleCentavos: disponibleCentavos, proyectadoCentavos: proyectado, tramoMora: tramoMora };
    if (maxDiasMora != null && diasMora > maxDiasMora) return { permitido: false, motivo: "mora-vencida", disponibleCentavos: disponibleCentavos, proyectadoCentavos: proyectado, tramoMora: tramoMora };
    if (limite != null && proyectado > limite) return { permitido: false, motivo: "limite-excedido", disponibleCentavos: disponibleCentavos, proyectadoCentavos: proyectado, tramoMora: tramoMora };
    return { permitido: true, motivo: "ok", disponibleCentavos: disponibleCentavos, proyectadoCentavos: proyectado, tramoMora: tramoMora };
  }
  global.OCCarteraGuard = { evaluarCredito: evaluarCredito };
  // #26 Pre-Migration Dry-Run Snapshot Guard (Ola K): ensures migrations never drop records or distort totals.
  function verificarMigracion(antes, despues) {
    var aV = Array.isArray(antes && antes.ventas) ? antes.ventas : [];
    var dV = Array.isArray(despues && despues.ventas) ? despues.ventas : [];
    var sumCents = function (arr) { var t = 0; for (var i = 0; i < arr.length; i++) { var v = arr[i]; if (v && !v.anulada) t += ce((Number(v.precioUnit) || 0) * (Number(v.cantidad) || 0)); } return t; };
    var beforeCents = sumCents(aV), afterCents = sumCents(dV);
    var dropped = Math.max(0, aV.length - dV.length);
    var deltaCents = afterCents - beforeCents;
    return { ok: dropped === 0 && deltaCents === 0, beforeCount: aV.length, afterCount: dV.length, dropped: dropped, beforeCents: beforeCents, afterCents: afterCents, deltaCents: deltaCents };
  }
  global.OCInvariantes = { revisar: revisar, aplicar: aplicar, validarRespaldo: validarRespaldo, evaluarCredito: evaluarCredito, verificarMigracion: verificarMigracion };
})(typeof window !== "undefined" ? window : globalThis);
