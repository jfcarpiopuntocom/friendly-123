/*!
 * cartera.js — friendly-123 · Roadmap Agosto 2026, Fase 0 + Fase 1
 * ============================================================================
 * Cartera de clientes (fiado / abono). Sigue al pie la regla dura del roadmap:
 * "ninguna feature nueva que toque dinero se construye como estado mutable.
 * Todas emiten hechos." Ver _private/ROADMAP-AGOSTO-2026.md.
 *
 * CHOKEPOINT (Fase 0): AMG.Cartera.registrarMovimiento() es el UNICO punto de
 * entrada para tocar el saldo de un cliente. Nadie — ni la UI, ni mock-backend
 * — escribe un campo "saldo" directo. El saldo SIEMPRE se deriva sumando los
 * hechos "cartera_cargo"/"cartera_abono" ya guardados por hechos.js. Mismo
 * espiritu que guardarConHistorial() en el Worker.
 *
 * Por que reusa hechos.js en vez de tener su propio storage: hechos.js ya
 * emite/escucha en AMG.EventBus cualquier evento que termine en ":completado"
 * y lo persiste con reloj vectorial + cadena de hash. Cartera solo necesita
 * emitir el evento correcto — cero storage nuevo, cero riesgo de reinventar
 * la sincronizacion que ya funciona para inventario.
 *
 * Concepto (tabla del roadmap, no confundir):
 *   cartera_cargo  -> fiado/deuda. Resta del saldo del cliente.
 *   cartera_abono  -> abono/credito (pago adelantado o credito por devolucion
 *                     via Fase 3, o seña de reserva via Fase 4). Suma al saldo.
 * Saldo negativo = el cliente debe. Saldo positivo = el cliente tiene credito.
 * ============================================================================
 */
(function (global) {
  "use strict";

  /* ---------------------------------------------------------------------------
     Normalizacion y dedupe. Ver el comentario del fix de doble escritura
     (2026-08-13). NO simplificar esto a h.datos: hay hechos reales guardados
     con las dos formas y ninguna se puede dejar de leer.
     --------------------------------------------------------------------------- */
  function _d(h) { return (h && h.datos && h.datos.payload) ? h.datos.payload : ((h && h.datos) || {}); }
  function _anidado(h) { return !!(h && h.datos && h.datos.payload); }
  function _rangoFechaHecho(h) {
    var raw = h && (h.ts != null && h.ts !== "" ? h.ts : h.fecha);
    if (raw == null || raw === "") return [0, 0];
    if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? [raw, raw] : [0, 0];
    if (typeof raw === "string") {
      var trimmed = raw.trim();
      if (!trimmed) return [0, 0];
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        var p = trimmed.split("-").map(Number);
        var ini = new Date(p[0], p[1] - 1, p[2], 0, 0, 0, 0).getTime();
        var fin = new Date(p[0], p[1] - 1, p[2], 23, 59, 59, 999).getTime();
        return Number.isFinite(ini) && Number.isFinite(fin) ? [ini, fin] : [0, 0];
      }
      var num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) return [num, num];
      var parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) && parsed > 0 ? [parsed, parsed] : [0, 0];
    }
    var n = Number(raw);
    return Number.isFinite(n) && n > 0 ? [n, n] : [0, 0];
  }
  function _fechaHecho(h) { return _rangoFechaHecho(h)[0]; }
  function _sinDuplicados(hs, campoDueno) {
    var grupos = {};
    hs.forEach(function (h) {
      var d = _d(h);
      var k = [h.tipo, d[campoDueno], d.monto, d.motivo || "", Math.floor(_fechaHecho(h) / 2000)].join("|");
      if (h.tipo === "cartera_abono" && d.opId) k = JSON.stringify(["identified-payment", String(d.opId), String(h.id)]);
      (grupos[k] = grupos[k] || []).push(h);
    });
    var out = [];
    Object.keys(grupos).forEach(function (k) {
      var g = grupos[k];
      var an = g.filter(_anidado);
      var pl = g.filter(function (h) { return !_anidado(h); });
      /* Un anidado + un plano en la misma ventana = el par que dejo el bug.
         Se cuenta una sola vez. Si son todos de la misma forma, son
         movimientos distintos de verdad y van todos. */
      if (an.length && pl.length) out = out.concat(an.length >= pl.length ? an : pl);
      else out = out.concat(g);
    });
    return out;
  }

  var TIPOS = { cargo: "cartera_cargo", abono: "cartera_abono" };
  /* Claude 2026-10-07: hecho ADITIVO "cartera_vinculo" = vinculo manual (dueno/admin) de un cargo
     antiguo a UNA venta fiada del mismo cliente. Payload { clienteId, cargoId, ventaId|null,
     accion: "vincular"|"desvincular", quien }. NO es cargo ni abono: el lector v459 filtra solo
     cartera_cargo/cartera_abono, asi que lo ignora (conserva su saldo viejo, sin crash ni doble
     descuento). Es append-only: deshacer = otro hecho "desvincular", jamas borrar. */
  var VINCULO = "cartera_vinculo";
  var cargosVentaEnCurso = Object.create(null);

  function bus() {
    try { return global.AMG && global.AMG.EventBus; } catch (_) { return null; }
  }
  function movimientoExistente(hechos, clienteId, tipo, monto, motivo, relacion) {
    var existente = null;
    var opId = String(relacion.opId);
    for (var i = 0; i < hechos.length; i++) {
      var recibo = hechos[i];
      if (_d(recibo).opId !== opId) continue;
      var d = _d(recibo);
      if (recibo.tipo !== TIPOS[tipo] || d.clienteId !== String(clienteId) ||
          Number(d.monto) !== Number(Number(monto).toFixed(2)) || d.motivo !== String(motivo || '').slice(0,300) ||
          // Legacy payments without a method can only replay without one.
          (tipo === 'abono' && String(d.metodoPago || '') !== String(relacion.metodoPago || '')) ||
          String(d.ventaId || '') !== String(relacion.ventaId || '')) {
        var conflicto = new Error('This payment reference already belongs to a different movement.');
        conflicto.status = 409; throw conflicto;
      }
      if (!existente) existente = recibo;
    }
    return existente;
  }

  // Unico punto de escritura. tipo: "cargo" | "abono". monto siempre positivo;
  // el signo lo decide el tipo, no quien llama — asi nadie puede "abonar
  // negativo" para simular un cargo sin dejar rastro correcto.
  function registrarMovimiento(clienteId, tipo, monto, motivo, relacion, reusarCargoVenta) {
    // One payment intention survives retries and reloads in the immutable receipt itself.
    // Older callers without opId still create independent, legitimate movements.
    if (relacion && relacion.opId) {
      var opId = String(relacion.opId);
      var cola = cargosVentaEnCurso['op:' + opId] || Promise.resolve();
      var intento = cola.catch(function () {}).then(function () {
        return global.AMG.Hechos.todos();
      }).then(function (hechos) {
        var existente = movimientoExistente(hechos, clienteId, tipo, monto, motivo, relacion);
        if (existente) return existente;
        return guardarMovimiento(clienteId, tipo, monto, motivo, relacion);
      });
      cargosVentaEnCurso['op:' + opId] = intento;
      var soltar = function () { if (cargosVentaEnCurso['op:' + opId] === intento) delete cargosVentaEnCurso['op:' + opId]; };
      intento.then(soltar, soltar);
      return intento;
    }
    if (tipo !== "cargo" || !relacion || !relacion.ventaId) {
      return guardarMovimiento(clienteId, tipo, monto, motivo, relacion);
    }
    // Codex 2026-10-07: repeated UI requests for one sale share a local queue and re-read disk.
    // Manual debts have no sale key and must remain independent movements.
    var clave = JSON.stringify([String(clienteId), String(relacion.ventaId)]);
    var previo = cargosVentaEnCurso[clave] || Promise.resolve();
    function cargoExistente(hechos) {
      var vinculos = reusarCargoVenta ? _vinculosManuales(hechos, clienteId) : {};
      // v490 (2026-10-13): one sale, one debtor. A receipt for this sale under
      // another customer (legacy customer change) blocks a second charge.
      if (hechos.some(function (h) {
        var d = _d(h);
        return h.tipo === TIPOS.cargo && String(d.ventaId || "") === String(relacion.ventaId) &&
          String(d.clienteId) !== String(clienteId);
      })) {
        throw new Error("this sale already has a credit receipt for another customer");
      }
      var existente = hechos.find(function (h) {
        var d = _d(h);
        return h.tipo === TIPOS.cargo && String(d.clienteId) === String(clienteId) &&
          String(d.ventaId || vinculos[String(h.id)] || "") === String(relacion.ventaId);
      });
      if (existente) {
        if (!reusarCargoVenta && Math.round(Number(_d(existente).monto) * 100) !== Math.round(Number(monto) * 100)) {
          throw new Error("cartera: la venta ya tiene un cargo; requiere una correccion, no otro cargo");
        }
        return existente;
      }
      return null;
    }
    var tarea = previo.catch(function () {}).then(function () {
      if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos) {
        throw new Error("cartera: AMG.Hechos no disponible");
      }
      return global.AMG.Hechos.todos();
    }).then(function (hechos) {
      return cargoExistente(hechos) || guardarMovimiento(clienteId, tipo, monto, motivo, relacion, cargoExistente);
    });
    cargosVentaEnCurso[clave] = tarea;
    var limpiar = function () { if (cargosVentaEnCurso[clave] === tarea) delete cargosVentaEnCurso[clave]; };
    tarea.then(limpiar, limpiar);
    return tarea;
  }

  function _errorHecho(base) {
    var ue = (global.AMG && global.AMG.Hechos && global.AMG.Hechos.ultimoError && global.AMG.Hechos.ultimoError()) || null;
    var det = ue ? " [" + (ue.name || "Error") + (ue.status ? " " + ue.status : "") + ": " + (ue.message || "") + "]" : "";
    return new Error(base + det);
  }

  function guardarMovimiento(clienteId, tipo, monto, motivo, relacion, cargoExistente) {
    if (tipo !== "cargo" && tipo !== "abono") {
      return Promise.reject(new Error("cartera: tipo debe ser 'cargo' o 'abono'"));
    }
    var m = Number(monto);
    var redondeado = Number(m.toFixed(2));
    if (!Number.isFinite(m) || !Number.isSafeInteger(Math.round(redondeado * 100)) || !(redondeado > 0)) {
      return Promise.reject(new Error("cartera: monto debe ser finito y de al menos un centavo"));
    }
    if (!clienteId) return Promise.reject(new Error("cartera: falta clienteId"));

    var payload = {
      clienteId: String(clienteId),
      monto: +m.toFixed(2),
      motivo: String(motivo || "").slice(0, 300),
      quien: (function () {
        try {
          return (global.OCAuth && global.OCAuth.usuarioActual && global.OCAuth.usuarioActual().nombre) || "Sistema";
        } catch (_) { return "Sistema"; }
      })()
    };
    // Codex 2026-10-07: new sale debts retain an exact, validated sale ID. Manual
    // and legacy debts keep their original shape; never infer links from names.
    if (tipo === "cargo" && relacion && relacion.ventaId) {
      payload.ventaId = String(relacion.ventaId);
    }
    if (relacion && relacion.opId) payload.opId = String(relacion.opId);
    if (tipo === "abono" && relacion && relacion.metodoPago && METODOS_PAGO[String(relacion.metodoPago)]) {
      payload.metodoPago = String(relacion.metodoPago);
    }

    /* UN SOLO CAMINO DE ESCRITURA (fix 2026-08-13). Antes esto emitia
       ":completado" ANTES de registrar, y hechos.js lo persistia por su cuenta:
       dos hechos por un solo movimiento. Ahora se registra primero, se espera a
       que quede en disco, y recien entonces se avisa. El sufijo es
       ":registrado" a proposito: hechos.js solo persiste ":completado", asi que
       este aviso no puede volver a duplicar nada. */
    if (global.AMG && global.AMG.Hechos && global.AMG.Hechos.registrar) {
      var opciones = relacion && relacion.opId ? { verificarRevision: tipo === 'abono', propagarConflicto: true, repetido: function (hechos) {
        return movimientoExistente(hechos, clienteId, tipo, monto, motivo, relacion);
      }} : null;
      // Check again on each IndexedDB revision retry, including a second tab.
      if (cargoExistente) opciones = { verificarRevision: true, repetido: cargoExistente };
      return global.AMG.Hechos.registrar(TIPOS[tipo], payload, opciones).then(function (r) {
        if (!r) throw _errorHecho("cartera: no se pudo guardar el hecho");
        var eb = bus();
        if (eb) eb.emit(TIPOS[tipo] + ":registrado", { payload: payload });
        return r;
      });
    }
    return Promise.reject(new Error("cartera: AMG.Hechos no disponible"));
  }

  /* ---------------------------------------------------------------------------
     Claude 2026-10-07 — LA DEUDA DE UNA VENTA FIADA SIGUE A LA VENTA.
     Un cargo ligado a una venta (por ventaId propio o por un hecho cartera_vinculo) NO aporta
     su monto guardado: aporta el valor ACTUAL de la venta (precioUnit x cantidad hoy).
     Corregir el precio en Sold no escribe NINGUN hecho: la venta ya tiene su propia version
     final (rev / sync), y la deuda la lee de ahi. Por eso dos correcciones concurrentes nunca
     se suman y repetir una correccion no cambia nada.
       valor actual = 0 si la venta esta anulada/devuelta (salvo que una restauracion activa la
                      reemplace: el undo de 30 s crea otra venta con restauracionDe) o si ya no
                      es fiado (info.formaPago !== "fiado").
       Si la venta no se encuentra, o ya es de OTRO cliente, se conserva el monto guardado
       (nunca se perdona deuda por no ver la venta).
     Pagos reales (cartera_abono) no se tocan: si superan el valor de la venta, el saldo queda
     POSITIVO = credito a favor del cliente (convencion existente: deuda negativa).
     --------------------------------------------------------------------------- */
  function _centavos(n) {
    var x = Number(n) || 0;
    if (!Number.isFinite(x)) return 0;
    var mc = global.OCMoneyCore;
    if (mc && typeof mc.toCents === "function") return mc.toCents(x);
    if (Math.abs(x) >= 1e21) return Math.round(x * 100);
    return Math.round(Number(x.toFixed(10) + "e2"));
  }
  function _ventasActuales(ventas) {
    if (Array.isArray(ventas)) return ventas;
    try { if (global.AMG && typeof global.AMG.ventasActuales === "function") return global.AMG.ventasActuales(); } catch (_) {}
    return null;
  }
  // Sigue la cadena anulada -> restaurada (undo) hasta la venta vigente.
  function _ventaEfectiva(v, restauradaDe, vistas) {
    if (!v || vistas[v.id]) return v;
    vistas[v.id] = true;
    if (v.anulada && restauradaDe[v.id]) return _ventaEfectiva(restauradaDe[v.id], restauradaDe, vistas);
    return v;
  }
  function _centavosVenta(v) {
    if (!v || v.anulada || v.devuelta) return 0;
    if (!v.info || v.info.formaPago !== "fiado") return 0;
    var mc = global.OCMoneyCore;
    if (mc && typeof mc.mulHalfUpCents === "function") {
      return mc.mulHalfUpCents(Number(v.precioUnit) || 0, Number(v.cantidad) || 0);
    }
    return _centavos((Number(v.precioUnit) || 0) * (Number(v.cantidad) || 0));
  }
  // cargoId -> ventaId vigente (ultimo hecho por ts, desempate por id) o null si se deshizo.
  function _vinculosManuales(todos, clienteId) {
    var mapa = {};
    todos.filter(function (h) { return h.tipo === VINCULO && String(_d(h).clienteId || "") === String(clienteId); })
      .sort(function (a, b) { return (Number(a.ts) || 0) - (Number(b.ts) || 0) || String(a.id).localeCompare(String(b.id)); })
      .forEach(function (h) {
        var d = _d(h);
        if (!d.cargoId) return;
        mapa[String(d.cargoId)] = (d.accion === "vincular" && d.ventaId) ? String(d.ventaId) : null;
      });
    return mapa;
  }
  /* Claude 2026-10-21 (reclamo de Belen; decision de JFC «elige quien cobra»): APLICACION de un
     abono a consumos fiados concretos. Hecho aditivo cartera_aplicacion
     { clienteId, abonoId, cargoKey, monto, accion: "aplicar"|"desaplicar", quien }.
     - NO cambia el saldo (sigue siendo cargos - abonos): solo etiqueta cada consumo como
       pagado / parcial / pendiente y cada abono con su parte «sin asignar».
     - Nunca hay reparto automatico (FIFO prohibido en las notas de JFC): los abonos viejos
       quedan «sin asignar» hasta que una persona los aplique.
     - cargoKey = "venta:<ventaId>" si el consumo tiene venta (estable entre aparatos),
       si no "cargo:<id del hecho>". Deshacer = otro hecho "desaplicar" con el mismo par.
     - Lectores viejos filtran solo cartera_cargo/cartera_abono: este hecho no les afecta. */
  var APLICACION = "cartera_aplicacion";
  var REVERSO_ABONO = "cartera_reverso_abono";
  var METODOS_PAGO = { efectivo: true, transferencia: true, tarjeta: true, saldo_a_favor: true };
  /* v557 fast-track: proyectar aplicaciones en un orden comun, no sumar a ciegas.
     Los hechos incompatibles se CONSERVAN como evidencia; no se acreditan dos
     veces ni pueden hacer negativa la capacidad de un cargo o un abono.
     Se aceptan los hechos unitarios anteriores y el nuevo lote atomico. */
  function _partesAplicacion(d) {
    return Array.isArray(d.partes) ? d.partes : [{ cargoKey: d.cargoKey, monto: d.monto }];
  }
  function _firmaPartesAplicacion(partes) {
    if (!Array.isArray(partes) || !partes.length) return null;
    var vistos = Object.create(null), items = [];
    for (var i = 0; i < partes.length; i++) {
      var p = partes[i];
      if (!p || typeof p !== "object" || Array.isArray(p)) return null;
      var keys = Object.keys(p);
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] !== "cargoKey" && keys[j] !== "monto") return null;
      }
      var ck = String(p.cargoKey || "");
      var n = Number(p.monto), cent = Math.round(n * 100);
      if (!ck || vistos[ck] || !Number.isFinite(n) || !Number.isSafeInteger(cent) || cent < 1 || Math.abs(cent / 100 - n) > 0.000001) return null;
      vistos[ck] = true;
      items.push(JSON.stringify([ck, cent]));
    }
    items.sort();
    return "[" + items.join(",") + "]";
  }
  /* Un reloj civil atrasado NO puede deshacer la causalidad. Hechos.js graba
     un reloj vectorial por operacion; su suma aumenta estrictamente cuando un
     evento conoce al anterior. Los eventos legacy sin reloj van primero y
     preservan su orden historico por timestamp + ID. */
  function _rangoLogico(h) {
    if (!h || !h.reloj || typeof h.reloj !== "object") return null;
    var keys = Object.keys(h.reloj), n = 0;
    if (!keys.length) return null;
    for (var i = 0; i < keys.length; i++) {
      var v = Number(h.reloj[keys[i]]);
      if (!Number.isSafeInteger(v) || v < 0 || !Number.isSafeInteger(n + v)) return null;
      n += v;
    }
    return n;
  }
  function _ordenAplicacion(a, b) {
    var x = _rangoLogico(a), y = _rangoLogico(b);
    if (x !== null && y !== null && x !== y) return x - y;
    if ((x === null) !== (y === null)) return x === null ? -1 : 1;
    return (Number(a.ts) || 0) - (Number(b.ts) || 0) || String(a.id).localeCompare(String(b.id));
  }
  function _aplicaciones(todos, clienteId, movimientos) {
    var limitesCargo = Object.create(null), limitesAbono = Object.create(null);
    (movimientos || []).forEach(function (m) {
      if (m.tipo === "cargo") limitesCargo[claveCargo(m)] = _centavos(m.monto);
      else limitesAbono[String(m.id)] = _centavos(m.monto);
    });
    var vigente = Object.create(null), porCargo = Object.create(null), porAbono = Object.create(null);
    var aplicacionesActivas = Object.create(null);
    var conflictos = 0, opIds = Object.create(null), aceptadas = [];
    todos.filter(function (h) {
      return h.tipo === APLICACION && String(_d(h).clienteId || "") === String(clienteId);
    }).sort(_ordenAplicacion).forEach(function (h) {
      var d = _d(h), ab = String(d.abonoId || "");
      if (!ab || !Object.prototype.hasOwnProperty.call(limitesAbono, ab)) { conflictos++; return; }
      if (d.accion === "desaplicar") {
        var ckUndo = String(d.cargoKey || "");
        if (!ckUndo) { conflictos++; return; }
        var opIdUndo = String(d.opId || "");
        var targetId = String(d.targetAplicacionId || "");
        var sigUndo = JSON.stringify(["desaplicar", ab, ckUndo, targetId]);
        if (opIdUndo && opIds[opIdUndo]) {
          if (opIds[opIdUndo] !== sigUndo) conflictos++;
          else aceptadas.push(String(h.id));
          return;
        }
        var undoKey = ab + "|" + ckUndo, previo = vigente[undoKey] || 0;
        var activas = aplicacionesActivas[undoKey] || [];
        var objetivoCoincide = !targetId || activas.indexOf(targetId) !== -1;
        if (previo > 0 && objetivoCoincide) {
          porCargo[ckUndo] -= previo;
          porAbono[ab] -= previo;
          delete vigente[undoKey];
          delete aplicacionesActivas[undoKey];
          if (opIdUndo) opIds[opIdUndo] = sigUndo;
        }
        aceptadas.push(String(h.id));
        return;
      }
      if (d.accion !== "aplicar") { conflictos++; return; }
      var opId = String(d.opId || "");
      if (opId && opIds[opId]) {
        var firmaRep = _firmaPartesAplicacion(_partesAplicacion(d));
        if (!firmaRep || opIds[opId] !== ab + "|" + firmaRep) conflictos++;
        else aceptadas.push(String(h.id)); // mismo comando remoto: un efecto, ambos ACK válidos
        return;
      }
      var partes = _partesAplicacion(d), pedidoAbono = 0, pedidoCargo = Object.create(null);
      var correcto = partes.length > 0;
      partes.forEach(function (p) {
        var ck = String(p && p.cargoKey || ""), n = Number(p && p.monto), cent = Math.round(n * 100);
        if (!ck || !Number.isFinite(n) || !Number.isSafeInteger(cent) || cent < 1 ||
            !Object.prototype.hasOwnProperty.call(limitesCargo, ck) ||
            Object.prototype.hasOwnProperty.call(pedidoCargo, ck)) { correcto = false; return; }
        pedidoCargo[ck] = cent;
        pedidoAbono += cent;
      });
      if (!correcto || !Number.isSafeInteger(pedidoAbono) ||
          (porAbono[ab] || 0) + pedidoAbono > limitesAbono[ab]) { conflictos++; return; }
      Object.keys(pedidoCargo).forEach(function (ck) {
        if ((porCargo[ck] || 0) + pedidoCargo[ck] > limitesCargo[ck]) correcto = false;
      });
      if (!correcto) { conflictos++; return; }
      Object.keys(pedidoCargo).forEach(function (ck) {
        var k = ab + "|" + ck, cent = pedidoCargo[ck];
        vigente[k] = (vigente[k] || 0) + cent;
        porCargo[ck] = (porCargo[ck] || 0) + cent;
        porAbono[ab] = (porAbono[ab] || 0) + cent;
        if (!aplicacionesActivas[k]) aplicacionesActivas[k] = [];
        aplicacionesActivas[k].push(String(h.id));
      });
      if (opId) opIds[opId] = ab + "|" + _firmaPartesAplicacion(partes);
      aceptadas.push(String(h.id));
    });
    return { vigente: vigente, conflictos: conflictos, aceptadas: aceptadas };
  }
  function claveCargo(mov) { return mov.ventaId ? "venta:" + String(mov.ventaId) : "cargo:" + String(mov.id); }
  function _marcarConsumos(movimientos, todos, clienteId) {
    var proyectado = _aplicaciones(todos, clienteId, movimientos);
    var apps = proyectado.vigente, porCargo = Object.create(null), porAbono = Object.create(null);
    Object.keys(apps).forEach(function (k) {
      var i = k.indexOf("|"), ab = k.slice(0, i), ck = k.slice(i + 1);
      porCargo[ck] = (porCargo[ck] || 0) + apps[k];
      porAbono[ab] = (porAbono[ab] || 0) + apps[k];
    });
    movimientos.forEach(function (m) {
      var monto = _centavos(m.monto);
      if (m.tipo === "cargo") {
        m.cargoKey = claveCargo(m);
        var ap = porCargo[m.cargoKey] || 0;
        m.aplicado = ap / 100;
        m.pendiente = (monto - ap) / 100;
        m.estado = monto <= 0 ? "sin-valor" : ap >= monto ? "pagado" : ap > 0 ? "parcial" : "pendiente";
      } else {
        var a = porAbono[String(m.id)] || 0;
        m.aplicado = a / 100;
        m.sinAsignar = (monto - a) / 100;
      }
    });
    movimientos.conflictosAplicacion = proyectado.conflictos;
    movimientos.aplicacionesAceptadas = proyectado.aceptadas;
    return movimientos;
  }
  /* Rechazo integral antes de tocar el ledger; se revalida dentro de la cola
     unica de Hechos.registrar para evitar dos escrituras locales sobre la
     misma foto del saldo. La concurrencia REMOTA converge por _aplicaciones. */
  function _validarPartesAplicacion(todos, clienteId, abonoId, partes, ventas) {
    var r = calcularSaldo(todos, clienteId, _ventasActuales(ventas));
    if (r.conflictosIdentidadExperimental) { var e = new Error('cartera: identidad de movimiento en conflicto'); e.status = 409; throw e; }
    var canon = r.aliasesAbonoExperimental.get(String(abonoId)) || String(abonoId);
    var abono = r.movimientos.find(function (m) {
      return m.tipo === "abono" && String(m.id) === canon;
    });
    if (!abono) throw new Error("cartera: el abono no pertenece a este cliente");
    var libre = _centavos(abono.sinAsignar), pedido = 0, vistos = Object.create(null), normal = [];
    partes.forEach(function (p) {
      var originalKey = String(p && p.cargoKey || ""), ck = r.aliasesCargoExperimental.get(originalKey) || originalKey;
      var n = Number(p && p.monto), cent = Math.round(n * 100);
      if (!ck || vistos[ck]) throw new Error("cartera: consumo repetido en la misma asignación");
      vistos[ck] = true;
      var cargo = r.movimientos.find(function (m) {
        return m.tipo === "cargo" && m.cargoKey === ck;
      });
      if (!cargo) throw new Error("cartera: consumo no encontrado");
      if (!Number.isFinite(n) || !Number.isSafeInteger(cent) || !(cent > 0) ||
          cent > _centavos(cargo.pendiente)) {
        throw new Error("cartera: el monto supera lo que falta pagar de ese consumo");
      }
      pedido += cent;
      normal.push({ cargoKey: originalKey, monto: cent / 100 });
    });
    if (!Number.isSafeInteger(pedido) || pedido > libre) {
      throw new Error("cartera: el monto supera lo que queda sin asignar de ese pago");
    }
    return normal;
  }
  function _mismaAplicacion(h, clienteId, abonoId, partes) {
    var d = _d(h);
    var fPrev = _firmaPartesAplicacion(_partesAplicacion(d));
    var fNue = _firmaPartesAplicacion(partes);
    return h.tipo === APLICACION && d.accion === "aplicar" &&
      String(d.clienteId) === String(clienteId) && String(d.abonoId) === String(abonoId) &&
      !!(fPrev && fPrev === fNue);
  }
  function aplicarAbono(clienteId, abonoId, partes, ventas, opId) {
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos ||
        !global.AMG.Hechos.registrar) return Promise.reject(new Error("cartera: AMG.Hechos no disponible"));
    if (!abonoId || !Array.isArray(partes) || !partes.length) return Promise.reject(new Error("cartera: falta el abono o los consumos elegidos"));
    if (opId !== undefined && (typeof opId !== "string" || !opId.trim() || opId.length > 160)) {
      return Promise.reject(new Error("cartera: referencia de asignación inválida"));
    }
    var clave = opId || "";
    return global.AMG.Hechos.todos().then(function (todos) {
      function buscarRepetido(lista) {
        if (!clave) return null;
        var anterior = lista.find(function (h) { return h.tipo === APLICACION && String(_d(h).opId || "") === clave; });
        if (!anterior) return null;
        var proy = calcularSaldo(lista, clienteId, _ventasActuales(ventas));
        if (proy.conflictosIdentidadExperimental) { var e = new Error('cartera: identidad de movimiento en conflicto'); e.status = 409; throw e; }
        var canon = function(id) { return proy.aliasesAbonoExperimental.get(String(id)) || String(id); };
        var dAnterior = _d(anterior);
        var remapParts = function(ps) { return ps.map(function(p){ var k=String(p.cargoKey); return Object.assign({},p,{cargoKey:proy.aliasesCargoExperimental.get(k)||k}); }); };
        var previoNormal = Object.assign({}, anterior, { datos: Object.assign({}, dAnterior, { abonoId: canon(dAnterior.abonoId), partes:remapParts(_partesAplicacion(dAnterior)) }) });
        if (!_mismaAplicacion(previoNormal, clienteId, canon(abonoId), remapParts(partes))) {
          var e = new Error("cartera: la referencia pertenece a otra asignación");
          e.status = 409; throw e;
        }
        return anterior;
      }
      var previo = buscarRepetido(todos);
      if (previo) return previo;
      var normal = _validarPartesAplicacion(todos, clienteId, abonoId, partes, ventas);
      var payload = {
        clienteId: String(clienteId), abonoId: String(abonoId),
        partes: normal, accion: "aplicar",
        quien: (function () { try { return (global.OCAuth && global.OCAuth.usuarioActual && global.OCAuth.usuarioActual().nombre) || "Sistema"; } catch (_) { return "Sistema"; } })()
      };
      if (clave) payload.opId = clave;
      return global.AMG.Hechos.registrar(APLICACION, payload, {
        propagarConflicto: true,
        repetido: function (lista) {
          var viejo = buscarRepetido(lista);
          if (viejo) return viejo;
          _validarPartesAplicacion(lista, clienteId, abonoId, partes, ventas);
          return null;
        }
      }).then(function (r) {
        if (!r) throw _errorHecho("cartera: no se pudo confirmar la asignación; el pago permanece guardado");
        var eb = bus();
        if (eb) eb.emit(APLICACION + ":registrado", { payload: payload });
        return r;
      });
    });
  }
  function desaplicarAbono(clienteId, abonoId, cargoKey, opciones) {
    var cid = String(clienteId || ""), ab = String(abonoId || ""), ck = String(cargoKey || "");
    if (!cid || !ab || !ck) return Promise.reject(new Error("cartera: faltan datos para desaplicar"));
    var opts = (opciones && typeof opciones === "object") ? opciones : {};
    var opId = opts.opId ? String(opts.opId).trim() : ("undo:" + ab + ":" + ck + ":" + Date.now() + ":" + Math.random().toString(36).slice(2, 8));
    var targetId = opts.targetAplicacionId ? String(opts.targetAplicacionId).trim() : "";
    var leerTodos = (global.AMG && global.AMG.Hechos && typeof global.AMG.Hechos.todos === "function")
      ? global.AMG.Hechos.todos()
      : Promise.resolve([]);
    return leerTodos.then(function (todos) {
      var previo = (todos || []).find(function (h) {
        var d = _d(h);
        return h.tipo === APLICACION && d.opId && String(d.opId) === opId;
      });
      if (previo) {
        var dp = _d(previo);
        var mismo = dp.accion === "desaplicar" &&
          String(dp.clienteId || "") === cid &&
          String(dp.abonoId || "") === ab &&
          String(dp.cargoKey || "") === ck &&
          String(dp.targetAplicacionId || "") === targetId;
        if (mismo) return previo;
        var err = new Error("cartera: la referencia de desaplicación pertenece a otro movimiento");
        err.status = 409;
        throw err;
      }
      var autor = "Sistema";
      try {
        var u = global.OCAuth && typeof global.OCAuth.usuarioActual === "function" ? global.OCAuth.usuarioActual() : null;
        if (u && u.nombre) autor = String(u.nombre);
      } catch (_) {}
      var payload = {
        clienteId: cid,
        abonoId: ab,
        cargoKey: ck,
        monto: 0,
        accion: "desaplicar",
        opId: opId,
        quien: autor
      };
      if (targetId) payload.targetAplicacionId = targetId;
      if (opts.motivo) payload.motivo = String(opts.motivo);
      return global.AMG.Hechos.registrar(APLICACION, payload).then(function (r) {
        var eb = bus();
        if (eb && typeof eb.emit === "function") eb.emit(APLICACION + ":registrado", { payload: payload });
        return r;
      });
    });
  }

  function revertirAbono(clienteId, abonoId, motivo, opciones) {
    var rol = "";
    try { rol = (global.OCAuth && typeof global.OCAuth.rolActual === "function") ? String(global.OCAuth.rolActual() || "") : ""; } catch (_) {}
    if (rol !== "dueno" && rol !== "admin") {
      var errRol = new Error("cartera: solo el dueño puede revertir un abono");
      errRol.status = 403;
      return Promise.reject(errRol);
    }
    var cid = String(clienteId || ""), ab = String(abonoId || ""), mot = String(motivo || "").trim();
    if (!cid || !ab) {
      var errDat = new Error("cartera: faltan clienteId o abonoId para revertir");
      errDat.status = 400;
      return Promise.reject(errDat);
    }
    if (!mot) {
      var errMot = new Error("cartera: el motivo es obligatorio para revertir un abono");
      errMot.status = 400;
      return Promise.reject(errMot);
    }
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos || !global.AMG.Hechos.registrar) {
      return Promise.reject(new Error("cartera: AMG.Hechos no disponible"));
    }
    var opts = (opciones && typeof opciones === "object") ? opciones : {};
    var opId = opts.opId ? String(opts.opId).trim() : ("reverso-abono:" + ab + ":" + Date.now() + ":" + Math.random().toString(36).slice(2, 8));
    function conflicto() {
      var error = new Error("cartera: el abono o la referencia de reverso requieren revisión");
      error.status = 409;
      throw error;
    }
    function contextoReverso() {
      return JSON.stringify([global.OC_AUTH_SESSION_EPOCH, global.OCAuth?.rolActual?.(),
        global.OCAuth?.usuarioActual?.()?.id, global.OCTienda?.cuadernoId?.(), global.OCTienda?.licenciaActual?.()]);
    }
    var contexto = contextoReverso();
    function verificar(todos) {
      if (contexto !== contextoReverso()) conflicto();
      var proy = calcularSaldo(todos, cid, _ventasActuales());
      var canonAb = proy.aliasesAbonoExperimental.get(ab) || ab;
      var movAb = proy.movimientos.find(function (m) { return m.tipo === "abono" && String(m.id) === String(canonAb); });
      var previo = null;
      for (var i = 0; i < todos.length; i++) {
        var h = todos[i], d = _d(h);
        if (!d.opId || String(d.opId) !== opId) continue;
        var destino = String(d.abonoId || "");
        if (h.tipo !== REVERSO_ABONO || String(d.clienteId) !== cid ||
            (proy.aliasesAbonoExperimental.get(destino) || destino) !== canonAb ||
            String(d.motivo || "") !== mot.slice(0, 300)) conflicto();
        if (!previo) previo = h;
      }
      if (!movAb) {
        var errNo = new Error("cartera: abono no encontrado para este cliente");
        errNo.status = 404;
        throw errNo;
      }
      if (!opId || proy.conflictosIdentidadExperimental || !!movAb.revertido !== !!previo) conflicto();
      return { previo: previo, movAb: movAb, canonAb: canonAb };
    }
    return global.AMG.Hechos.todos().then(function (todos) {
      var actual = verificar(todos);
      if (actual.previo) return actual.previo;
      var movAb = actual.movAb, canonAb = actual.canonAb;
      var autor = "Sistema";
      try {
        var u = global.OCAuth && typeof global.OCAuth.usuarioActual === "function" ? global.OCAuth.usuarioActual() : null;
        if (u && u.nombre) autor = String(u.nombre);
      } catch (_) {}
      var payload = {
        clienteId: cid,
        abonoId: String(canonAb),
        monto: Number(movAb.monto),
        motivo: mot.slice(0, 300),
        etiqueta: "DEV ABONO",
        opId: opId,
        quien: autor
      };
      if (movAb.metodoPago) payload.metodoPago = movAb.metodoPago;
      // Recheck at the ledger tail, including after a concurrent tab commits.
      var reutilizado = false;
      return global.AMG.Hechos.registrar(REVERSO_ABONO, payload, {
        propagarConflicto: true, verificarRevision: true,
        repetido: function (lista) {
          var vigente = verificar(lista);
          if (vigente.canonAb !== canonAb || vigente.movAb.monto !== payload.monto ||
              vigente.movAb.metodoPago !== payload.metodoPago) conflicto();
          reutilizado = !!vigente.previo;
          return vigente.previo;
        }
      }).then(function (r) {
        if (!r) throw _errorHecho("cartera: no se pudo guardar el reverso del abono");
        var eb = bus();
        if (!reutilizado && eb && typeof eb.emit === "function") eb.emit(REVERSO_ABONO + ":registrado", { payload: payload });
        return r;
      });
    });
  }

  /* LedgerSnapshotIndex: single-pass O(F log F + S) snapshot cache keyed by (todos, ventas)
     references + lengths so batch projections (e.g. 200 clients) sort todos ONCE and build the
     sales restoration DAG ONCE while preserving 100% cent-for-cent parity with single-client calls. */
  var _EMPTY_VENTAS_KEY = Object.freeze([]);
  var _snapshotCache = typeof WeakMap === "function" ? new WeakMap() : null;
  var _snapshotStats = { builds: 0, hits: 0, sorts: 0, dagBuilds: 0 };

  function _obtenerIndiceSnapshot(todos, ventas) {
    var vKey = Array.isArray(ventas) ? ventas : _EMPTY_VENTAS_KEY;
    var tLen = Array.isArray(todos) ? todos.length : 0;
    var vLen = Array.isArray(ventas) ? ventas.length : -1;
    var tLastId = tLen > 0 && todos[tLen - 1] ? String(todos[tLen - 1].id || "") : "";
    if (_snapshotCache && Array.isArray(todos)) {
      var byVentas = _snapshotCache.get(todos);
      if (byVentas) {
        var cached = byVentas.get(vKey);
        if (cached && cached.tLen === tLen && cached.vLen === vLen && cached.tLastId === tLastId) {
          _snapshotStats.hits++;
          return cached;
        }
      }
    }
    _snapshotStats.builds++;
    _snapshotStats.sorts++;
    var sorted = (todos || []).slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
    var opGroups = new Map();
    var opKeysByClient = new Map();
    var cargosYAbonosByClient = new Map();
    var aplicacionesByClient = new Map();
    var vinculosFactsByClient = new Map();
    var reversosByClient = new Map();
    var reversalClientsByOp = new Map();
    var recibidasGlobal = Object.create(null);

    for (var i = 0; i < sorted.length; i++) {
      var h = sorted[i];
      if (!h) continue;
      var d = _d(h);
      var cid = String(d.clienteId || "");
      if (h.tipo === TIPOS.abono || h.tipo === TIPOS.cargo) {
        if (cid) {
          var arr = cargosYAbonosByClient.get(cid);
          if (!arr) { arr = []; cargosYAbonosByClient.set(cid, arr); }
          arr.push(h);
        }
        if (d.opId) {
          var opk = String(d.opId);
          var g = opGroups.get(opk);
          if (!g) { g = []; opGroups.set(opk, g); }
          g.push(h);
          if (cid) {
            var ckSet = opKeysByClient.get(cid);
            if (!ckSet) { ckSet = new Set(); opKeysByClient.set(cid, ckSet); }
            ckSet.add(opk);
          }
        }
        if (h.tipo === TIPOS.cargo && d.ventaId) {
          recibidasGlobal[String(d.ventaId)] = true;
        }
      } else if (h.tipo === APLICACION) {
        if (cid) {
          var appArr = aplicacionesByClient.get(cid);
          if (!appArr) { appArr = []; aplicacionesByClient.set(cid, appArr); }
          appArr.push(h);
        }
      } else if (h.tipo === VINCULO) {
        if (cid) {
          var vArr = vinculosFactsByClient.get(cid);
          if (!vArr) { vArr = []; vinculosFactsByClient.set(cid, vArr); }
          vArr.push(h);
        }
      } else if (h.tipo === REVERSO_ABONO) {
        if (d.opId) {
          var owners = reversalClientsByOp.get(String(d.opId));
          if (!owners) { owners = new Set(); reversalClientsByOp.set(String(d.opId), owners); }
          owners.add(cid);
        }
        if (cid) {
          var rArr = reversosByClient.get(cid);
          if (!rArr) { rArr = []; reversosByClient.set(cid, rArr); }
          rArr.push(h);
        }
      }
    }

    _snapshotStats.dagBuilds++;
    var porId = Object.create(null), restauradaDe = Object.create(null), restorationBranches = new Map();
    var saleRows = new Map(), rejectedSaleIds = new Set();
    var ambiguousByClient = new Map();
    var ventasByClient = new Map();
    function _incAmb(c) { if (c) ambiguousByClient.set(c, (ambiguousByClient.get(c) || 0) + 1); }
    function owner(v) { return String(v && v.clienteId || ""); }
    function relevant(v) {
      return JSON.stringify([owner(v), String(v.restauracionDe || ""), !!v.anulada, !!v.devuelta,
        Number(v.precioUnit) || 0, Number(v.cantidad) || 0, v.info && v.info.formaPago || "", !!(v.info && v.info.fiadoAtomico === true),
        Number(new Date(v.fecha).getTime()) || 0]);
    }
    if (Array.isArray(ventas)) {
      for (var vi = 0; vi < ventas.length; vi++) {
        var v = ventas[vi];
        if (!v || !v.id) continue;
        var sid = String(v.id), sl = saleRows.get(sid);
        if (!sl) { sl = []; saleRows.set(sid, sl); }
        sl.push(v);
      }
      saleRows.forEach(function (list, id) {
        var baseRel = relevant(list[0]);
        if (list.some(function (v) { return relevant(v) !== baseRel; })) {
          rejectedSaleIds.add(id);
          var seenOwners = new Set();
          list.forEach(function (v) { var o = owner(v); if (o && !seenOwners.has(o)) { seenOwners.add(o); _incAmb(o); } });
          return;
        }
        porId[id] = list[0];
        var ow = owner(list[0]);
        if (ow) {
          var vc = ventasByClient.get(ow);
          if (!vc) { vc = []; ventasByClient.set(ow, vc); }
          vc.push(list[0]);
        }
      });
      var porIdKeys = Object.keys(porId);
      for (var pi = 0; pi < porIdKeys.length; pi++) {
        var id = porIdKeys[pi], vp = porId[id], parent = String(vp.restauracionDe || "");
        if (!parent) continue;
        var root = porId[parent];
        if (rejectedSaleIds.has(parent) || (root && owner(root) && owner(vp) && owner(root) !== owner(vp))) {
          var o1 = owner(vp), o2 = owner(root);
          if (o1) _incAmb(o1);
          if (o2 && o2 !== o1) _incAmb(o2);
          continue;
        }
        var bl = restorationBranches.get(parent);
        if (!bl) { bl = []; restorationBranches.set(parent, bl); }
        bl.push(vp);
      }
      var remaining = new Map(), liveCount = new Map(), parents = new Map(), ready = [];
      for (var ki = 0; ki < porIdKeys.length; ki++) {
        var kid = porIdKeys[ki];
        var deg = (restorationBranches.get(kid) || []).length;
        remaining.set(kid, deg);
        liveCount.set(kid, porId[kid].anulada ? 0 : 1);
        if (!deg) ready.push(kid);
      }
      restorationBranches.forEach(function (list, parent) {
        for (var li = 0; li < list.length; li++) parents.set(String(list[li].id), parent);
      });
      for (var ri = 0; ri < ready.length; ri++) {
        var child = ready[ri], par = parents.get(child);
        if (!remaining.has(par)) continue;
        liveCount.set(par, Math.min(2, liveCount.get(par) + liveCount.get(child)));
        var left = remaining.get(par) - 1;
        remaining.set(par, left);
        if (!left) ready.push(par);
      }
      restorationBranches.forEach(function (list, parent) {
        var unknown = list.some(function (v) { return remaining.get(String(v.id)) !== 0; });
        var viable = list.filter(function (v) { return liveCount.get(String(v.id)) > 0; });
        if (!unknown && viable.length === 1) { restauradaDe[parent] = viable[0]; return; }
        if (!unknown && !viable.length) { if (list.length === 1) restauradaDe[parent] = list[0]; return; }
        var root = porId[parent], seenO = new Set();
        if (owner(root)) { seenO.add(owner(root)); _incAmb(owner(root)); }
        list.forEach(function (v) { var o = owner(v); if (o && !seenO.has(o)) { seenO.add(o); _incAmb(o); } });
      });
      var done = new Set();
      for (var ci = 0; ci < porIdKeys.length; ci++) {
        var cid0 = porIdKeys[ci];
        var path = [], seen = new Map(), next = cid0;
        while (next && !done.has(next) && porId[next] && restauradaDe[next]) {
          if (seen.has(next)) {
            var cycle = path.slice(seen.get(next)), seenCO = new Set();
            cycle.forEach(function (k) {
              var o = owner(porId[k]);
              if (o && !seenCO.has(o)) { seenCO.add(o); _incAmb(o); }
              delete restauradaDe[k];
            });
            break;
          }
          seen.set(next, path.length); path.push(next); next = String(restauradaDe[next].id);
        }
        for (var xi = 0; xi < path.length; xi++) done.add(path[xi]);
      }
    }

    var recibidasEfectivasGlobal = Object.create(null);
    if (Array.isArray(ventas)) {
      var recKeys = Object.keys(recibidasGlobal);
      for (var rki = 0; rki < recKeys.length; rki++) {
        var rid = recKeys[rki], rv = porId[rid];
        var ref = rv ? _ventaEfectiva(rv, restauradaDe, {}) : null;
        recibidasEfectivasGlobal[String(ref && ref.id || rid)] = true;
      }
    }

    var index = {
      tLen: tLen, vLen: vLen, tLastId: tLastId,
      opGroups: opGroups, opKeysByClient: opKeysByClient,
      cargosYAbonosByClient: cargosYAbonosByClient,
      aplicacionesByClient: aplicacionesByClient,
      vinculosFactsByClient: vinculosFactsByClient,
      reversosByClient: reversosByClient,
      reversalClientsByOp: reversalClientsByOp,
      porId: porId, restauradaDe: restauradaDe,
      ambiguousByClient: ambiguousByClient,
      ventasByClient: ventasByClient,
      recibidasEfectivasGlobal: recibidasEfectivasGlobal
    };
    if (_snapshotCache && Array.isArray(todos)) {
      var mapV = _snapshotCache.get(todos);
      if (!mapV) { mapV = new WeakMap(); _snapshotCache.set(todos, mapV); }
      mapV.set(vKey, index);
    }
    return index;
  }

  /* Funcion PURA (sin storage): todos = hechos; ventas = ventas actuales o null (=> montos guardados). */
  function calcularSaldo(todos, clienteId, ventas) {
    var cidStr = String(clienteId);
    var idx = _obtenerIndiceSnapshot(todos, ventas);
    var aliases = new Map(), ambiguous = idx.ambiguousByClient.get(cidStr) || 0;
    var hasAliasFecha = typeof _rangoFechaHecho === "function";
    var aliasFechaRango = hasAliasFecha ? new Map() : null;
    var clientOpKeys = idx.opKeysByClient.get(cidStr);
    if (clientOpKeys) {
      clientOpKeys.forEach(function (opk) {
        var g = idx.opGroups.get(opk);
        if (!g || !g.length) return;
        function fingerprint(h) { var d = _d(h); return JSON.stringify([h.tipo, String(d.clienteId), Number(d.monto), d.motivo || "", String(d.ventaId || "")]); }
        var fp0 = fingerprint(g[0]);
        if (g.some(function (h) { return fingerprint(h) !== fp0; })) { ambiguous++; return; }
        if (g[0].tipo === TIPOS.abono) {
          // Keep one economic effect even when the tender needs review.
          var medio = String(_d(g[0]).metodoPago || '');
          if (g.some(function (h) { return String(_d(h).metodoPago || '') !== medio; })) ambiguous++;
          for (var gi = 1; gi < g.length; gi++) aliases.set(String(g[gi].id), String(g[0].id));
          if (hasAliasFecha && g.length > 1) {
            var minT = Infinity, maxT = -Infinity;
            for (var fi = 0; fi < g.length; fi++) {
              var rg = _rangoFechaHecho(g[fi]);
              if (rg[0] < minT) minT = rg[0];
              if (rg[1] > maxT) maxT = rg[1];
            }
            if (minT !== maxT) aliasFechaRango.set(String(g[0].id), [minT, maxT]);
          }
        }
      });
    }

    var rawClientFacts = idx.cargosYAbonosByClient.get(cidStr) || [];
    var mios = _sinDuplicados(
      aliases.size ? rawClientFacts.filter(function (h) { return !aliases.has(String(h.id)); }) : rawClientFacts,
      "clienteId"
    );
    var rawVinculos = idx.vinculosFactsByClient.get(cidStr) || [];
    var vinculos = rawVinculos.length ? _vinculosManuales(rawVinculos, clienteId) : Object.create(null);
    var porId = idx.porId, restauradaDe = idx.restauradaDe;

    var saleGroups = new Map(), saleAliases = new Map(), suppressed = new Set();
    for (var mi = 0; mi < mios.length; mi++) {
      var mh = mios[mi], md = _d(mh), mv = porId[String(md.ventaId || "")];
      if (mh.tipo !== TIPOS.cargo || !mv || String(mv.clienteId || "") !== cidStr) continue;
      var effective = _ventaEfectiva(mv, restauradaDe, {});
      if (!effective || effective.anulada || effective.devuelta || !effective.info || effective.info.formaPago !== "fiado" ||
          String(effective.clienteId || "") !== cidStr) continue;
      var skey = String(effective.id), sg = saleGroups.get(skey);
      if (!sg) { sg = []; saleGroups.set(skey, sg); }
      sg.push(mh);
    }
    var manualEffective = new Set();
    for (var mj = 0; mj < mios.length; mj++) {
      var mhj = mios[mj], mdj = _d(mhj), midj = vinculos[String(mhj.id)], mvj = porId[midj];
      if (mhj.tipo !== TIPOS.cargo || mdj.ventaId || !midj || !mvj || String(mvj.clienteId || "") !== cidStr) continue;
      var effj = _ventaEfectiva(mvj, restauradaDe, {});
      if (effj && !effj.anulada && !effj.devuelta && effj.info && effj.info.formaPago === "fiado" && String(effj.clienteId || "") === cidStr) {
        manualEffective.add(String(effj.id));
      }
    }
    saleGroups.forEach(function (g, key) {
      if (manualEffective.has(key)) { ambiguous++; return; }
      if (g.length < 2) return;
      var cents = _centavos(_d(g[0]).monto);
      if (cents <= 0 || g.some(function (h) { return _centavos(_d(h).monto) !== cents; })) { ambiguous++; return; }
      g.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
      var canonical = "venta:" + String(_d(g[0]).ventaId);
      g.forEach(function (h, i) { saleAliases.set("venta:" + String(_d(h).ventaId), canonical); if (i) suppressed.add(String(h.id)); });
    });
    if (suppressed.size) mios = mios.filter(function (h) { return !suppressed.has(String(h.id)); });

    var centavos = 0;
    var movimientos = mios.map(function (h) {
      var esCargo = h.tipo === TIPOS.cargo;
      var d = _d(h);
      var guardado = _centavos(d.monto);
      var aporta = guardado, ventaId = "", manual = false;
      if (esCargo) {
        var propio = d.ventaId ? String(d.ventaId) : "";
        var manualId = vinculos[String(h.id)] || "";
        ventaId = propio || manualId;
        manual = !propio && !!manualId;
        var v = ventas && ventaId ? porId[ventaId] : null;
        if (v && (String(v.clienteId || "") === cidStr || !v.clienteId)) {
          aporta = _centavosVenta(_ventaEfectiva(v, restauradaDe, {}));
        }
      }
      centavos += (esCargo ? -1 : 1) * aporta;
      var fechaMov = h.ts, rango = null;
      if (hasAliasFecha) {
        var rgFecha = _rangoFechaHecho(h);
        fechaMov = (h.ts != null && h.ts !== "") ? h.ts : (rgFecha[0] > 0 ? rgFecha[0] : h.ts);
        rango = aliasFechaRango.get(String(h.id)) || (rgFecha[0] !== rgFecha[1] ? rgFecha : null);
      }
      var mov = { id: h.id, tipo: esCargo ? "cargo" : "abono", monto: aporta / 100,
        motivo: d.motivo || "", quien: d.quien || "", fecha: fechaMov };
      if (!esCargo && d.metodoPago) mov.metodoPago = String(d.metodoPago);
      if (!esCargo && rango) mov.fechaRango = rango;
      if (esCargo) { mov.montoOriginal = guardado / 100; mov.ventaId = ventaId; mov.vinculoManual = manual; }
      return mov;
    });

    if (Array.isArray(ventas)) {
      var recibidasEfectivas = Object.assign(Object.create(null), idx.recibidasEfectivasGlobal);
      for (var mk = 0; mk < mios.length; mk++) {
        var mhk = mios[mk];
        if (mhk.tipo !== TIPOS.cargo) continue;
        var midk = vinculos[String(mhk.id)];
        if (midk) {
          var vk = porId[midk];
          var effk = vk ? _ventaEfectiva(vk, restauradaDe, {}) : null;
          recibidasEfectivas[String(effk && effk.id || midk)] = true;
        }
      }
      var vistasEfectivas = Object.create(null);
      var clientSales = idx.ventasByClient.get(cidStr) || [];
      for (var si = 0; si < clientSales.length; si++) {
        var sv = clientSales[si];
        if (!sv || !sv.info || sv.info.fiadoAtomico !== true || sv.info.formaPago !== "fiado") continue;
        var efectiva = _ventaEfectiva(sv, restauradaDe, {});
        if (!efectiva || !efectiva.id) continue;
        var vigenteId = String(efectiva.id);
        if (vistasEfectivas[vigenteId] || recibidasEfectivas[vigenteId]) continue;
        vistasEfectivas[vigenteId] = true;
        var importe = _centavosVenta(efectiva);
        if (importe <= 0) continue;
        centavos -= importe;
        movimientos.push({
          id: "fiado-venta-" + vigenteId, tipo: "cargo", monto: importe / 100,
          montoOriginal: importe / 100, motivo: "Venta fiada",
          quien: "", fecha: Number(new Date(efectiva.fecha).getTime()) || 0,
          ventaId: vigenteId, vinculoManual: false, fiadoAtomico: true
        });
      }
    }
    movimientos.sort(function (a, b) { return (Number(a.fecha) || 0) - (Number(b.fecha) || 0); });

    var effectiveClaims = new Map();
    for (var ei = 0; ei < movimientos.length; ei++) {
      var em = movimientos[ei];
      if (em.tipo !== "cargo" || !em.ventaId) continue;
      var ev = porId[String(em.ventaId)];
      if (!ev || String(ev.clienteId || "") !== cidStr) continue;
      var ee = _ventaEfectiva(ev, restauradaDe, {});
      if (!ee || ee.anulada || ee.devuelta || !ee.info || ee.info.formaPago !== "fiado" || String(ee.clienteId || "") !== cidStr) continue;
      var eid = String(ee.id), elist = effectiveClaims.get(eid);
      if (!elist) { elist = []; effectiveClaims.set(eid, elist); }
      elist.push(em);
    }
    var clientSales2 = idx.ventasByClient.get(cidStr) || [];
    for (var s2 = 0; s2 < clientSales2.length; s2++) {
      var sv2 = clientSales2[s2];
      var se2 = _ventaEfectiva(sv2, restauradaDe, {});
      var claims = se2 && effectiveClaims.get(String(se2.id));
      if (claims && claims.length === 1 && !claims[0].vinculoManual) saleAliases.set("venta:" + String(sv2.id), claveCargo(claims[0]));
    }

    var clientApps = idx.aplicacionesByClient.get(cidStr) || [];
    if (aliases.size || saleAliases.size) {
      clientApps = clientApps.map(function (h) {
        var d = _d(h);
        var copy = Object.assign({}, d);
        var changed = false;
        if (aliases.size) {
          var canon = aliases.get(String(d.abonoId));
          if (canon) { copy.abonoId = canon; changed = true; }
        }
        if (saleAliases.size) {
          if (Array.isArray(d.partes)) {
            copy.partes = d.partes.map(function (p) {
              var remapped = saleAliases.get(String(p.cargoKey));
              return remapped ? Object.assign({}, p, { cargoKey: remapped }) : p;
            });
            changed = true;
          }
          if (d.cargoKey && saleAliases.has(String(d.cargoKey))) {
            copy.cargoKey = saleAliases.get(String(d.cargoKey));
            changed = true;
          }
        }
        return changed ? Object.assign({}, h, { datos: _anidado(h) ? Object.assign({}, h.datos, { payload: copy }) : copy }) : h;
      });
    }
    var rawReversos = idx.reversosByClient.get(cidStr) || [];
    var abonosRevertidos = Object.create(null);
    if (rawReversos.length) {
      var abonosPorId = Object.create(null);
      for (var ai = 0; ai < movimientos.length; ai++) {
        if (movimientos[ai].tipo === "abono") abonosPorId[String(movimientos[ai].id)] = movimientos[ai];
      }
      // Validate the entire reversal group before applying any of it.
      var accepted = new Map(), badTargets = new Set(), ops = new Map();
      for (var rvi = 0; rvi < rawReversos.length; rvi++) {
        var rh = rawReversos[rvi], rd = _d(rh);
        var rop = String(rd.opId || "");
        var origAbId = String(rd.abonoId || "");
        var canonAbId = aliases.get(origAbId) || origAbId;
        var abOrig = abonosPorId[canonAbId];
        var revCent = _centavos(rd.monto);
        var ts = Number(rh.ts), origTs = abOrig ? Number(abOrig.fechaRango ? abOrig.fechaRango[0] : abOrig.fecha) : NaN;
        var owners = idx.reversalClientsByOp.get(rop);
        var valid = !!(rop && rh.id && abOrig && owners && owners.size === 1 &&
          !idx.opGroups.has(rop) && rd.monto != null && Number.isSafeInteger(revCent) &&
          revCent > 0 && revCent === _centavos(abOrig.monto) && Number(rd.monto) === revCent / 100 &&
          Number.isFinite(ts) && ts > 0 && Number.isFinite(origTs) && origTs > 0 && ts >= origTs &&
          (!rd.metodoPago || !abOrig.metodoPago || rd.metodoPago === abOrig.metodoPago));
        var sig = JSON.stringify([canonAbId, revCent, ts, String(rd.motivo || ""), String(rd.metodoPago || "")]);
        var prior = ops.get(rop);
        if (prior && prior.sig !== sig) { ambiguous++; badTargets.add(prior.target); badTargets.add(canonAbId); }
        if (!prior && rop) ops.set(rop, {sig:sig,target:canonAbId});
        if (!valid) { ambiguous++; badTargets.add(canonAbId); continue; }
        if (accepted.has(canonAbId) && accepted.get(canonAbId).op !== rop) { ambiguous++; badTargets.add(canonAbId); continue; }
        if (!accepted.has(canonAbId)) accepted.set(canonAbId,{h:rh,d:rd,op:rop,cents:revCent});
      }
      for (var pair of accepted) {
        var canonAbId = pair[0], record = pair[1];
        if (badTargets.has(canonAbId)) continue;
        var rh = record.h, rd = record.d, revCent = record.cents, abOrig = abonosPorId[canonAbId];
        abonosRevertidos[canonAbId] = true;
        centavos -= revCent;
        abOrig.revertido = true;
        var revFecha = (rh.ts != null && rh.ts !== "") ? rh.ts : (hasAliasFecha ? _rangoFechaHecho(rh)[0] : 0);
        movimientos.push({
          id: rh.id,
          tipo: "reverso_abono",
          monto: revCent / 100,
          motivo: "DEV ABONO" + (rd.motivo ? " · " + String(rd.motivo) : ""),
          quien: rd.quien || "",
          fecha: revFecha,
          abonoId: canonAbId,
          metodoPago: rd.metodoPago || abOrig.metodoPago || ""
        });
      }
      if (Object.keys(abonosRevertidos).length) {
        movimientos.sort(function (a, b) { return (Number(a.fecha) || 0) - (Number(b.fecha) || 0); });
        clientApps = clientApps.filter(function (h) {
          var d = _d(h), ab = aliases.get(String(d.abonoId || "")) || String(d.abonoId || "");
          return !abonosRevertidos[ab];
        });
      }
    }
    _marcarConsumos(movimientos, clientApps, clienteId);
    return { saldo: +(centavos / 100).toFixed(2), movimientos: movimientos,
      conflictosAplicacion: movimientos.conflictosAplicacion || 0,
      conflictosIdentidadExperimental: ambiguous,
      aliasesAbonoExperimental: aliases, aliasesCargoExperimental: saleAliases,
      aplicacionesAceptadas: movimientos.aplicacionesAceptadas || [] };
  }

  // Deriva el saldo y el historial de UN cliente reproduciendo todos los
  // hechos conocidos. Nunca lee ni escribe un campo "saldo" guardado.
  // Claude 2026-10-07: segundo argumento opcional = ventas actuales (si falta se pide a
  // AMG.ventasActuales(); si tampoco existe, los cargos se leen por su monto guardado).
  function saldoDeCliente(clienteId, ventas) {
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos) {
      return Promise.resolve({ saldo: 0, movimientos: [] });
    }
    return global.AMG.Hechos.todos().then(function (todos) {
      return saldoDesdeHechos(todos, clienteId, ventas);
    });
  }

  function saldoDesdeHechos(todos, clienteId, ventas, verificacion) {
      var r = calcularSaldo(todos, clienteId, _ventasActuales(ventas));
      return Promise.resolve(verificacion ? verificacion() : global.AMG.Hechos.verificarCadenas(todos)).then(function (integridad) {
        return { saldo: r.saldo, movimientos: r.movimientos, integridad: integridad, conflictosAplicacion: r.conflictosAplicacion, conflictosIdentidadExperimental: r.conflictosIdentidadExperimental || 0,
          saldoProvisional: Number(r.conflictosIdentidadExperimental || 0) > 0,
          aplicacionesAceptadas: r.aplicacionesAceptadas };
      });
  }

  /* Claude 2026-10-07 — VINCULO MANUAL de un cargo antiguo a su venta (solo dueno/admin; el
     permiso y la validacion de la venta —mismo cliente, fiado, activa, sin otro cargo— los hace
     mock-backend, que es quien ve las ventas). Nunca por heuristica de nombre/monto/fecha: el
     llamador pasa el cargoId y la ventaId elegidos por una persona. */
  function _cargoDe(todos, clienteId, cargoId) {
    return todos.find(function (h) {
      return h.tipo === TIPOS.cargo && String(h.id) === String(cargoId) &&
        String(_d(h).clienteId || "") === String(clienteId);
    });
  }
  function _registrarVinculo(clienteId, cargoId, ventaId, accion) {
    var payload = {
      clienteId: String(clienteId), cargoId: String(cargoId),
      ventaId: ventaId ? String(ventaId) : null, accion: accion,
      quien: (function () {
        try { return (global.OCAuth && global.OCAuth.usuarioActual && global.OCAuth.usuarioActual().nombre) || "Sistema"; } catch (_) { return "Sistema"; }
      })()
    };
    return global.AMG.Hechos.registrar(VINCULO, payload).then(function (r) {
      if (!r) throw _errorHecho("cartera: no se pudo guardar el hecho");
      var eb = bus();
      if (eb) eb.emit(VINCULO + ":registrado", { payload: payload });
      return r;
    });
  }
  function vincularCargo(clienteId, cargoId, ventaId) {
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos) return Promise.reject(new Error("cartera: AMG.Hechos no disponible"));
    return global.AMG.Hechos.todos().then(function (todos) {
      var cargo = _cargoDe(todos, clienteId, cargoId);
      if (!cargo) throw new Error("cartera: cargo no encontrado para este cliente");
      if (_d(cargo).ventaId) throw new Error("cartera: este cargo ya nacio ligado a su venta");
      if (_vinculosManuales(todos, clienteId)[String(cargoId)]) throw new Error("cartera: este cargo ya esta vinculado");
      return _registrarVinculo(clienteId, cargoId, ventaId, "vincular");
    });
  }
  function desvincularCargo(clienteId, cargoId) {
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos) return Promise.reject(new Error("cartera: AMG.Hechos no disponible"));
    return global.AMG.Hechos.todos().then(function (todos) {
      if (!_cargoDe(todos, clienteId, cargoId)) throw new Error("cartera: cargo no encontrado para este cliente");
      if (!_vinculosManuales(todos, clienteId)[String(cargoId)]) throw new Error("cartera: este cargo no tiene vinculo manual");
      return _registrarVinculo(clienteId, cargoId, null, "desvincular");
    });
  }
  /* Para la pantalla de vinculo: saldo antes/despues de ligar el cargo a cada venta candidata
     (mismo cliente, fiado, activa, que aun no tiene otro cargo). */
  function ventasVinculables(clienteId, ventas, base) {
    var ocupadas = {};
    base.movimientos.forEach(function (m) { if (m.ventaId) ocupadas[m.ventaId] = true; });
    return (ventas || []).filter(function (v) {
      return v && v.id && !ocupadas[v.id] && !v.anulada && !v.devuelta &&
        String(v.clienteId || "") === String(clienteId) && v.info && v.info.formaPago === "fiado";
    });
  }
  // Only the count is needed to render the customer card. Do not simulate
  // hypothetical ledger mutations until the owner opens the options dialog.
  function contarVinculos(clienteId, cargoIds, ventas, contexto) {
    return (contexto ? Promise.resolve(contexto.todos) : global.AMG.Hechos.todos()).then(function (todos) {
      var manuales = _vinculosManuales(todos, clienteId), cargos = new Map();
      todos.forEach(function(h) {
        if (h.tipo !== TIPOS.cargo || String(_d(h).clienteId || "") !== String(clienteId)) return;
        var id = String(h.id);
        if (!cargos.has(id)) cargos.set(id, h);
      });
      var validos = cargoIds.map(function(id) {
        var cargo = cargos.get(String(id));
        return !!(cargo && !_d(cargo).ventaId && !manuales[String(id)]);
      });
      var n = validos.some(Boolean) ? ventasVinculables(clienteId, ventas, contexto ? contexto.info : calcularSaldo(todos, clienteId, ventas)).length : 0;
      return validos.map(function(ok) { return ok ? n : 0; });
    });
  }
  function opcionesVinculo(clienteId, cargoId, ventas, opcionesLectura) {
    return global.AMG.Hechos.todos().then(function (todos) {
      var cargo = _cargoDe(todos, clienteId, cargoId);
      if (!cargo || _d(cargo).ventaId || _vinculosManuales(todos, clienteId)[String(cargoId)]) return null;
      var base = calcularSaldo(todos, clienteId, ventas);
      var elegibles = ventasVinculables(clienteId, ventas, base);
      var diferido = opcionesLectura && Object.prototype.hasOwnProperty.call(opcionesLectura, "previewId");
      var elegido = diferido ? String(opcionesLectura.previewId || (elegibles[0] && elegibles[0].id) || "") : "";
      var opciones = elegibles.map(function (v) {
        var item = { ventaId: v.id, valorActual: _centavosVenta(v) / 100, saldoAntes: base.saldo };
        if (!diferido || String(v.id) === elegido) {
          var hip = { id: "hipotesis", tipo: VINCULO, ts: Number.MAX_SAFE_INTEGER,
            datos: { clienteId: String(clienteId), cargoId: String(cargoId), ventaId: v.id, accion: "vincular" } };
          item.saldoDespues = calcularSaldo(todos.concat([hip]), clienteId, ventas).saldo;
        }
        return item;
      });
      return { cargo: { id: cargo.id, monto: Number(_d(cargo).monto) || 0, motivo: _d(cargo).motivo || "" }, opciones: opciones };
    });
  }

  // Capa de proyeccion por rol (pedido explicito de JFC, ver roadmap Fase 1
  // "Guard de privacidad"). Se llama en el UNICO lugar donde se renderiza
  // cartera, para que sea imposible que la UI de encargado reciba mas de lo
  // que debe — no depende de que cada pantalla nueva se acuerde de ocultarlo.
  function vistaCarteraSegunRol(saldoInfo, rol) {
    var esEmpleado = rol === "empleado";
    var identidadEnConflicto = Number(saldoInfo.conflictosIdentidadExperimental || 0) > 0;
    return {
      saldo: saldoInfo.saldo,
      saldoProvisional: identidadEnConflicto,
      conflictosIdentidadExperimental: saldoInfo.conflictosIdentidadExperimental || 0,
      integridad: saldoInfo.integridad,
      conflictosAplicacion: saldoInfo.conflictosAplicacion || 0,
      tienePendiente: saldoInfo.saldo < 0,
      // El encargado ve el saldo de ESTE cliente (case by case), pero nunca el
      // historial completo de movimientos ni la posibilidad de exportar.
      historial: esEmpleado ? [] : saldoInfo.movimientos,
      // 2026-10-21 (fiados de Belen): para COBRAR, todo rol necesita ver que consumos
      // siguen abiertos. Solo lo minimo (sin quien registro ni pagos ajenos).
      consumosPendientes: (identidadEnConflicto ? [] : (saldoInfo.movimientos || [])).filter(function (m) {
        return m.tipo === "cargo" && (m.estado === "pendiente" || m.estado === "parcial");
      }).map(function (m) {
        return { cargoKey: m.cargoKey, motivo: m.motivo, fecha: m.fecha, monto: m.monto, pendiente: m.pendiente, estado: m.estado };
      }),
      puedeExportar: !esEmpleado,
      puedeVerListaGlobal: !esEmpleado
    };
  }

  // ---------------------------------------------------------------------------
  // Alerta de saldo pendiente — activable/desactivable POR CLIENTE (JFC,
  // 2026-07-29): "registro sin penalidad pero con alerta activable o
  // desactivable por caso". Nunca interes ni recargo — la unica perilla es
  // si se avisa o no. Es preferencia de UI, no dinero: vive en localStorage,
  // no como hecho (no es algo que "paso", es una configuracion de vista).
  var ALERTA_KEY = "amg_cartera_alertas_v1";
  function leerAlertas() {
    try { return JSON.parse(localStorage.getItem(ALERTA_KEY) || "{}") || {}; } catch (_) { return {}; }
  }
  // Default true: la alerta esta ENCENDIDA salvo que el dueño la apague para
  // ese cliente puntual (ej. un cliente de confianza con saldo alto normal).
  function alertaActiva(clienteId) {
    var m = leerAlertas();
    return m[clienteId] !== false;
  }
  function fijarAlerta(clienteId, activa) {
    var m = leerAlertas();
    if (activa) delete m[clienteId]; else m[clienteId] = false;
    try { localStorage.setItem(ALERTA_KEY, JSON.stringify(m)); } catch (_) {}
    return alertaActiva(clienteId);
  }

  global.AMG = global.AMG || {};
  global.AMG.Cartera = {
    VERSION: "1.2.0-fiado-sigue-venta",
    registrarMovimiento: registrarMovimiento,
    // JFC-approved sale corrections keep the original receipt. Its current
    // amount comes from the durable sale projection, never a second charge.
    asegurarCargoVenta: function (clienteId, monto, motivo, ventaId) {
      if (!ventaId) return Promise.reject(new Error("cartera: falta ventaId"));
      if (!Number.isFinite(Number(monto)) || !Number.isSafeInteger(Math.round(Number(monto) * 100)) || Math.round(Number(monto) * 100) < 1) {
        return Promise.reject(new Error("cartera: monto debe ser finito y de al menos un centavo"));
      }
      return global.AMG.Cartera.registrarMovimiento(clienteId, "cargo", monto, motivo, { ventaId: ventaId }, true);
    },
    saldoDeCliente: saldoDeCliente,
    saldoDesdeHechos: saldoDesdeHechos,
    calcularSaldo: calcularSaldo,
    vincularCargo: vincularCargo,
    aplicarAbono: aplicarAbono,
    desaplicarAbono: desaplicarAbono,
    revertirAbono: revertirAbono,
    claveCargo: claveCargo,
    desvincularCargo: desvincularCargo,
    opcionesVinculo: opcionesVinculo,
    contarVinculos: contarVinculos,
    vistaCarteraSegunRol: vistaCarteraSegunRol,
    alertaActiva: alertaActiva,
    _ventasActuales: _ventasActuales,
    _snapshotStats: _snapshotStats,
    fijarAlerta: fijarAlerta
  };
})(typeof window !== "undefined" ? window : this);
