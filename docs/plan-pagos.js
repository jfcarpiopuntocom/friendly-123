/*!
 * plan-pagos.js — friendly-123 · Cuotas y abonos irregulares
 * ============================================================================
 * LA IDEA QUE ORDENA TODO ESTE ARCHIVO:
 *
 *   Un plan de pagos NO ES DINERO. ES UNA EXPECTATIVA.
 *
 * De ahi se sigue absolutamente todo lo demas, y por eso este modulo es corto:
 *
 *   - El plan NUNCA mueve el saldo. Crear un plan no hace aparecer deuda que
 *     nadie contrajo. La deuda se contrajo entera el dia del cartera_cargo.
 *   - El plan NO genera cargos automaticos al vencer una cuota. Si lo hiciera,
 *     el mismo dinero se contaria dos veces.
 *   - "al dia" / "atrasado" se DERIVA, igual que el saldo. No se guarda.
 *
 * Consecuencia practica: las cuotas fijas y los abonos irregulares no son dos
 * sistemas. Son el mismo sistema con y sin expectativa encima. Quien debe $50
 * al mes y en tres meses puso $30, $80 y $45 esta AL DIA: puso $155 contra
 * $150 esperados. Nunca abono el monto exacto de una cuota y no hace falta.
 *
 * ---------------------------------------------------------------------------
 * SIN PENALIDAD. Regla dura de JFC, igual que en cartera.js: este modulo no
 * tiene, y no debe tener nunca, ningun campo de interes, mora ni recargo. Un
 * plan vencido produce un AVISO, jamas un cargo. Si alguien va a agregar uno,
 * que hable con JFC primero.
 *
 * SIN DIAS DE GRACIA POR DEFECTO, PERO TODO EDITABLE (JFC, 2026-08-13): un dia
 * de atraso es un dia de atraso. avisarDesdeDias existe y arranca en 0; es el
 * unico lugar donde vive la idea de gracia y se ajusta cliente por cliente,
 * sin tocar codigo.
 *
 * PAGAR DE MAS ABONA A FAVOR (JFC, 2026-08-13): el calendario no se toca nunca.
 * Quedan las mismas cuotas en las mismas fechas y el excedente queda como saldo
 * a favor, que es lo que cartera.js ya sabe representar (saldo positivo).
 * Por eso proximoVencimiento() no mira ni un centavo de lo abonado.
 *
 * ---------------------------------------------------------------------------
 * FECHAS DE CALENDARIO, NO "CADA 30 DIAS" (research 2026-08-13):
 * sumar 30 dias produce deriva (5 ene -> 4 feb -> 6 mar) y la gente la lee como
 * un error, porque nadie acuerda "cada 30 dias": acuerda "el 5 de cada mes".
 * Se usa fecha de aniversario con clamp de fin de mes, igual que los sistemas
 * de facturacion serios: si el ancla es 31 y el mes tiene 30, vence el 30, y
 * al mes siguiente VUELVE al 31. El clamp no se queda pegado.
 *
 * POR QUE NO HAY LIBRERIA: rrule.js (RFC 5545) es la correcta si hiciera falta
 * "el tercer martes de cada mes". Para mensual con ancla y clamp son las 20
 * lineas de sumarPeriodos(), y rrule pesa mas que todo cartera.js junto. Estas
 * apps corren sin conexion, sin build y con todo embebido: no hay CDN. Una
 * libreria entra cuando resuelve algo que no sabemos resolver bien, no cuando
 * reemplaza veinte lineas que entendemos.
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
  function _dedupPorId(hs) {
    var vistos = Object.create(null), out = [];
    (hs || []).forEach(function (h) {
      if (!h) return;
      var k = h.id != null ? String(h.id) : "";
      if (k && vistos[k]) return;
      if (k) vistos[k] = true;
      out.push(h);
    });
    return out;
  }

  var TIPO_CREADO = "plan_pago_creado";
  var TIPO_ANULADO = "plan_pago_anulado";
  var FRECUENCIAS = { mensual: 1, quincenal: 15, semanal: 7 };

  function bus() {
    try { return global.AMG && global.AMG.EventBus; } catch (_) { return null; }
  }

  function quienSoy() {
    try {
      return (global.OCAuth && global.OCAuth.usuarioActual && global.OCAuth.usuarioActual().nombre) || "Sistema";
    } catch (_) { return "Sistema"; }
  }

  // ---------------------------------------------------------------------------
  // Fechas
  // ---------------------------------------------------------------------------

  function aDia(d) {
    // Normaliza a medianoche local sin deriva UTC en strings ISO YYYY-MM-DD
    // (new Date("2026-10-01") se interpreta en UTC y se corre al 30 sep en UTC-5).
    if (typeof d === "string") {
      var iso = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(d);
      if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 0, 0, 0, 0);
    }
    var x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function ultimoDiaDelMes(anio, mes) {
    return new Date(anio, mes + 1, 0).getDate();
  }

  /* Suma n periodos a la fecha base.
     Mensual: aniversario con clamp. El ancla es siempre el dia ORIGINAL, no el
     ultimo resultado, para que despues de febrero se vuelva al 31.
     Quincenal y semanal: dias corridos, que ahi si es lo que la gente acuerda. */
  function sumarPeriodos(base, frecuencia, n, diaAncla) {
    var b = aDia(base);
    if (frecuencia !== "mensual") {
      var dias = FRECUENCIAS[frecuencia] || 30;
      var r = new Date(b);
      r.setDate(r.getDate() + dias * n);
      return aDia(r);
    }
    var ancla = diaAncla || b.getDate();
    var mes = b.getMonth() + n;
    var anio = b.getFullYear() + Math.floor(mes / 12);
    mes = ((mes % 12) + 12) % 12;
    var dia = Math.min(ancla, ultimoDiaDelMes(anio, mes));
    return aDia(new Date(anio, mes, dia));
  }

  // ---------------------------------------------------------------------------
  // Lectura de hechos
  // ---------------------------------------------------------------------------

  function hechosDe(clienteId, contexto) {
    if (contexto) {
      var listaCtx = contexto.porCliente ? (contexto.porCliente.get(String(clienteId)) || []) : contexto.todos.filter(function (h) { return String(_d(h).clienteId || "") === String(clienteId); });
      return Promise.resolve(_dedupPorId(listaCtx));
    }
    if (!global.AMG || !global.AMG.Hechos || !global.AMG.Hechos.todos) {
      return Promise.resolve([]);
    }
    return global.AMG.Hechos.todos().then(function (todos) {
      return _dedupPorId((todos || []).filter(function (h) {
        return String(_d(h).clienteId || "") === String(clienteId);
      }));
    }).catch(function (e) {
      try { console.error("plan-pagos: no se pudieron leer los hechos", e); } catch (_) {}
      var err = e instanceof Error ? e : new Error(String(e || "No se pudo leer el historial"));
      err._planLecturaError = true;
      throw err;
    });
  }

  /* hechos.js sella con ts, no con fecha. Leer h.fecha daba 0 para TODOS los
     hechos, y el orden y el corte "abonos desde que existe el plan" quedaban
     al azar. Se deja h.fecha como respaldo por si algun hecho viejo lo trae. */
  function rangoFechaDe(h) {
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
  function fechaDe(h) {
    return rangoFechaDe(h)[0];
  }

  /* Devuelve el plan vigente, o null. Un plan_pago_anulado posterior lo mata.
     null es el caso NORMAL: la mayoria de los fiados no tienen plan y asi debe
     seguir siendo. No inventar un plan por defecto. */
  function planActivo(clienteId, contexto) {
    return hechosDe(clienteId, contexto).then(function (hs) {
      var creados = hs.filter(function (h) { return h.tipo === TIPO_CREADO; }).sort(function (a, b) { return fechaDe(a) - fechaDe(b); });
      if (!creados.length) return null;
      var ultimo = creados[creados.length - 1];
      var anuladoDespues = hs.some(function (h) {
        return h.tipo === TIPO_ANULADO && fechaDe(h) >= fechaDe(ultimo);
      });
      if (anuladoDespues) return null;
      var p = _d(ultimo);
      return {
        creadoEn: fechaDe(ultimo),
        inicioAbonos: Number(p.inicioAbonos) || fechaDe(ultimo),
        montoTotal: Number(p.montoTotal) || 0,
        numCuotas: Number(p.numCuotas) || 0,
        montoCuota: Number(p.montoCuota) || 0,
        repartoCuotas: p.repartoCuotas,
        primerVencimiento: p.primerVencimiento,
        frecuencia: p.frecuencia || "mensual",
        diaAncla: Number(p.diaAncla) || null,
        avisarDesdeDias: Number(p.avisarDesdeDias) || 0,
        motivo: p.motivo || ""
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Escritura
  // ---------------------------------------------------------------------------

  function _centavos(n) {
    var x = Number(n);
    if (!Number.isFinite(x)) return NaN;
    var mc = global.OCMoneyCore;
    if (mc && typeof mc.toCents === "function") {
      try { return mc.toCents(x); } catch (_) { return NaN; }
    }
    if (Math.abs(x) >= 1e21) return Math.round(x * 100);
    return Math.round(Number(x.toFixed(10) + "e2"));
  }

  function crearPlan(clienteId, datos) {
    if (!clienteId) return Promise.reject(new Error("plan-pagos: falta clienteId"));
    var total = Number(datos && datos.montoTotal);
    var n = Number(datos && datos.numCuotas);
    var anterior = !!(datos && datos.referenciaFiado && datos.recuperarPlanAnterior === true);
    var centavos = _centavos(total);
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(centavos) || (!anterior && centavos / 100 !== total))
      return Promise.reject(new Error("plan-pagos: usa cuotas enteras y un importe en centavos"));
    if (!anterior && n > centavos)
      return Promise.reject(new Error("plan-pagos: cada cuota debe tener al menos un centavo"));
    if (!(total > 0)) return Promise.reject(new Error("plan-pagos: el monto total debe ser mayor a cero"));
    if (!(n > 0)) return Promise.reject(new Error("plan-pagos: debe haber al menos una cuota"));
    if (n > 120 && !anterior) return Promise.reject(new Error("plan-pagos: maximo 120 cuotas"));
    var frecuencia = (datos && datos.frecuencia) || "mensual";
    if (!FRECUENCIAS[frecuencia]) return Promise.reject(new Error("plan-pagos: frecuencia no valida"));

    var primero = aDia(datos.primerVencimiento || Date.now());
    var payload = {
      clienteId: String(clienteId),
      montoTotal: +total.toFixed(2),
      numCuotas: n,
      // New schedules store the base installment. Read old plans exactly as agreed.
      montoCuota: anterior ? +(total / n).toFixed(2) : Math.floor(centavos / n) / 100,
      primerVencimiento: primero.toISOString(),
      frecuencia: frecuencia,
      diaAncla: frecuencia === "mensual" ? primero.getDate() : null,
      avisarDesdeDias: Math.max(0, Number(datos.avisarDesdeDias) || 0),
      motivo: String((datos && datos.motivo) || "").slice(0, 300),
      quien: quienSoy()
    };
    if (!anterior) payload.repartoCuotas = "resto-final-v1";
    var referencia = datos && datos.referenciaFiado;
    if (referencia) payload.referenciaFiado = String(referencia);
    function conflicto(mensaje) {
      var error = new Error("plan-pagos: " + mensaje);
      error.status = 409;
      throw error;
    }
    var registrarOpciones = referencia ? {propagarConflicto:true, repetido:function (lista) {
      // Validate in the same durable snapshot as the write, including retries.
      var cargos = lista.filter(function (h) { return h.tipo === "cartera_cargo" && _d(h).opId === referencia; });
      if (cargos.length !== 1) conflicto("cargo ausente o duplicado");
      var cargo = _d(cargos[0]);
      if (String(cargo.clienteId) !== payload.clienteId || _centavos(cargo.monto) !== centavos ||
          (cargo.motivo || "") !== payload.motivo || !fechaDe(cargos[0])) conflicto("cargo incompatible");
      // Recovery may happen after the first payment. Keep creation order independent.
      payload.inicioAbonos = fechaDe(cargos[0]);
      var coincidentes = lista.filter(function (h) { return h.tipo === TIPO_CREADO && _d(h).referenciaFiado === referencia; });
      if (coincidentes.length > 1) conflicto("referencia duplicada");
      if (coincidentes.length) {
        var original = _d(coincidentes[0]);
        var campos = ["clienteId", "montoTotal", "numCuotas", "montoCuota", "repartoCuotas", "primerVencimiento", "frecuencia", "diaAncla", "avisarDesdeDias", "motivo"];
        if (campos.some(function(k) { return original[k] !== payload[k]; })) conflicto("referencia incompatible");
        return coincidentes[0];
      }
      if (datos.soloSiSinPlan) {
        var hs = lista.filter(function(h) { return String(_d(h).clienteId) === String(clienteId); });
        var creados = hs.filter(function(h) { return h.tipo === TIPO_CREADO; }).sort(function(a,b) { return fechaDe(a)-fechaDe(b); });
        var ultimo = creados[creados.length-1];
        if (ultimo && !hs.some(function(h) { return h.tipo === TIPO_ANULADO && fechaDe(h) >= fechaDe(ultimo); })) conflicto("existe un plan previo; revisar");
      }
      return null;
    }} : undefined;

    /* UN SOLO CAMINO DE ESCRITURA (fix 2026-08-13). Antes esto emitia
       ":completado" ANTES de registrar, y hechos.js lo persistia por su cuenta:
       dos hechos por un solo movimiento. Ahora se registra primero, se espera a
       que quede en disco, y recien entonces se avisa. El sufijo es
       ":registrado" a proposito: hechos.js solo persiste ":completado", asi que
       este aviso no puede volver a duplicar nada. */
    if (global.AMG && global.AMG.Hechos && global.AMG.Hechos.registrar) {
      return global.AMG.Hechos.registrar(TIPO_CREADO, payload, registrarOpciones).then(function (r) {
        if (!r || !r.id) throw new Error("plan-pagos: no se pudo guardar el plan");
        var eb = bus();
        if (eb) eb.emit(TIPO_CREADO + ":registrado", { payload: payload });
        return r;
      });
    }
    return Promise.reject(new Error("plan-pagos: AMG.Hechos no disponible"));
  }

  /* Anular un acuerdo NO perdona una deuda: el saldo queda exactamente igual.
     Confundir las dos cosas seria un bug de dinero de los graves. */
  function anularPlan(clienteId, motivo) {
    if (!clienteId) return Promise.reject(new Error("plan-pagos: falta clienteId"));
    var payload = {
      clienteId: String(clienteId),
      motivo: String(motivo || "").slice(0, 300),
      quien: quienSoy()
    };
    /* UN SOLO CAMINO DE ESCRITURA (fix 2026-08-13). Antes esto emitia
       ":completado" ANTES de registrar, y hechos.js lo persistia por su cuenta:
       dos hechos por un solo movimiento. Ahora se registra primero, se espera a
       que quede en disco, y recien entonces se avisa. El sufijo es
       ":registrado" a proposito: hechos.js solo persiste ":completado", asi que
       este aviso no puede volver a duplicar nada. */
    if (global.AMG && global.AMG.Hechos && global.AMG.Hechos.registrar) {
      return global.AMG.Hechos.registrar(TIPO_ANULADO, payload).then(function (r) {
        if (!r || !r.id) throw new Error("plan-pagos: no se pudo guardar la anulacion del plan");
        var eb = bus();
        if (eb) eb.emit(TIPO_ANULADO + ":registrado", { payload: payload });
        return r;
      });
    }
    return Promise.reject(new Error("plan-pagos: AMG.Hechos no disponible"));
  }

  // ---------------------------------------------------------------------------
  // El corazon: el estado, todo derivado
  // ---------------------------------------------------------------------------

  function cuotasVencidasA(plan, hoy) {
    var n = 0;
    for (var i = 0; i < plan.numCuotas; i++) {
      var v = sumarPeriodos(plan.primerVencimiento, plan.frecuencia, i, plan.diaAncla);
      if (v.getTime() <= hoy.getTime()) n++; else break;
    }
    return n;
  }

  function proximoVencimiento(plan, hoy) {
    for (var i = 0; i < plan.numCuotas; i++) {
      var v = sumarPeriodos(plan.primerVencimiento, plan.frecuencia, i, plan.diaAncla);
      if (v.getTime() > hoy.getTime()) return v.toISOString();
    }
    return null; // todas vencidas
  }

  /* HUECO PACO (2026-08-13): un plan es una expectativa SOBRE UNA DEUDA. Si la
     deuda ya se salso, la expectativa se cumplio y no quedan cuotas que
     anunciar. Sin esto, alguien que pago todo seguia viendo "Proxima cuota".
     La consulta al saldo es blanda a proposito: si el modulo de saldos no esta
     cargado, el motor sigue funcionando como antes. */
  function saldoActual(duenoId, contexto) {
    try {
      if (global.AMG && global.AMG.Cartera && global.AMG.Cartera.saldoDeCliente) {
        var C = global.AMG.Cartera;
        return Promise.resolve(contexto && C.saldoDesdeHechos ? C.saldoDesdeHechos(contexto.todos, duenoId, contexto.ventas, contexto.verificar) : C.saldoDeCliente(duenoId)).catch(function () { return { saldo: null, saldoProvisional: false, integridad: { ok: false, razon: "balance unavailable" } }; });
      }
      /* SOLO Cartera. Ver el comentario gemelo en consultorio-123: cada app
         consulta su propio modulo de saldo, nunca el primero que exista. */
    } catch (_) {}
    return Promise.resolve(null);
  }

  function estadoDelPlan(clienteId, ahora, contexto) {
    var hoy = aDia(ahora || Date.now());
    var H = global.AMG && global.AMG.Hechos, C = global.AMG && global.AMG.Cartera;
    if (!contexto && H && H.todos && C && C.saldoDesdeHechos) {
      return H.todos().then(function(todos) {
        return estadoDelPlan(clienteId, hoy, {todos:todos});
      }).catch(function(e) { try { console.error('plan-pagos: no se pudieron leer los hechos',e); } catch (_) {} return {hayPlan:null,estado:'error_lectura',error:(e&&e.message)||'No se pudo leer el historial de pagos'}; });
    }
    return planActivo(clienteId, contexto).then(function (plan) {
      if (!plan) return { hayPlan: false, estado: "sin_plan" };
      return saldoActual(clienteId, contexto).then(function (cartera) {
        var saldo = cartera ? cartera.saldo : null;
        var saldoProvisional = !!(cartera && cartera.saldoProvisional);
        var integridadPendiente = !!(cartera && cartera.integridad && cartera.integridad.ok === false);
        var vencidas = cuotasVencidasA(plan, hoy);
        function programado(cuotas) {
          if (plan.repartoCuotas === "resto-final-v1") {
            var cents = _centavos(plan.montoTotal), n = plan.numCuotas;
            var simples = n - cents % n;
            return (Math.floor(cents / n) * cuotas + Math.max(0, cuotas - simples)) / 100;
          }
          return cuotas === plan.numCuotas ? plan.montoTotal :
            Math.min(plan.montoTotal, +(cuotas * plan.montoCuota).toFixed(2));
        }
        var esperado = programado(vencidas);
        var montoProximoVencimiento = vencidas < plan.numCuotas ? +(programado(vencidas + 1) - esperado).toFixed(2) : null;
        if (saldoProvisional || integridadPendiente) {
          return {
            hayPlan: true,
            montoCuota: plan.montoCuota,
            numCuotas: plan.numCuotas,
            montoTotal: plan.montoTotal,
            frecuencia: plan.frecuencia,
            cuotasVencidas: vencidas,
            esperadoAHoy: esperado,
            abonadoDesdeElPlan: null,
            diferencia: null,
            estado: "en_revision",
            provisional: true,
            saldoProvisional: saldoProvisional,
            integridadPendiente: integridadPendiente,
            fechaAmbigua: false,
            razonProvisional: saldoProvisional ? "saldo_provisional" : "integridad_pendiente",
            montoProximoVencimiento: montoProximoVencimiento,
            proximoVencimiento: proximoVencimiento(plan, hoy),
            avisarDesdeDias: plan.avisarDesdeDias
          };
        }
        /* saldo >= 0 (verified, non-provisional) means nothing is owed: plan is fulfilled.
           null = Cartera unavailable; continue with local facts. */
        if (saldo !== null && saldo >= 0) {
          return { hayPlan: true, estado: "cumplido", montoCuota: plan.montoCuota,
                   numCuotas: plan.numCuotas, montoTotal: plan.montoTotal,
                   frecuencia: plan.frecuencia, cuotasVencidas: plan.numCuotas,
                   esperadoAHoy: plan.montoTotal, abonadoDesdeElPlan: plan.montoTotal,
                   diferencia: 0, proximoVencimiento: null,
                   avisarDesdeDias: plan.avisarDesdeDias };
        }
        var fechaAmbigua = false, reversoSinCartera = false;
        var lecturaAbonos = cartera && Array.isArray(cartera.movimientos)
          ? Promise.resolve(cartera.movimientos.filter(function (m) {
              if (m.tipo !== "abono" || m.revertido === true) return false;
              if (Array.isArray(m.fechaRango)) {
                if (m.fechaRango[0] < plan.inicioAbonos && m.fechaRango[1] >= plan.inicioAbonos) {
                  fechaAmbigua = true;
                  return false;
                }
                return m.fechaRango[0] >= plan.inicioAbonos;
              }
              return Number(m.fecha) >= plan.inicioAbonos;
            }).reduce(function (a, m) { return a + _centavos(m.monto); }, 0) / 100)
          : hechosDe(clienteId, contexto).then(function (hs) {
              // Without the canonical Cartera projection, reversals cannot be verified.
              if (hs.some(function (h) { return h.tipo === "cartera_reverso_abono"; })) {
                reversoSinCartera = true;
                return 0;
              }
              return hs.filter(function (h) {
                if (h.tipo !== "cartera_abono") return false;
                var rg = rangoFechaDe(h);
                if (rg[0] !== rg[1] && rg[0] < plan.inicioAbonos && rg[1] >= plan.inicioAbonos) {
                  fechaAmbigua = true;
                  return false;
                }
                return rg[0] >= plan.inicioAbonos;
              }).reduce(function (a, h) { return a + (_centavos(_d(h).monto) || 0); }, 0) / 100;
            });
        return lecturaAbonos.then(function (abonado) {
        if (fechaAmbigua || reversoSinCartera) {
          return {
            hayPlan: true,
            montoCuota: plan.montoCuota,
            numCuotas: plan.numCuotas,
            montoTotal: plan.montoTotal,
            frecuencia: plan.frecuencia,
            cuotasVencidas: vencidas,
            esperadoAHoy: esperado,
            abonadoDesdeElPlan: null,
            diferencia: null,
            estado: "en_revision",
            provisional: true,
            saldoProvisional: false,
            integridadPendiente: reversoSinCartera,
            fechaAmbigua: fechaAmbigua,
            razonProvisional: reversoSinCartera ? "integridad_pendiente" : "fecha_ambigua",
            montoProximoVencimiento: montoProximoVencimiento,
            proximoVencimiento: proximoVencimiento(plan, hoy),
            avisarDesdeDias: plan.avisarDesdeDias
          };
        }

        var diferencia = +(abonado - esperado).toFixed(2);
        var venceHoy = vencidas > 0 && sumarPeriodos(plan.primerVencimiento, plan.frecuencia, vencidas - 1, plan.diaAncla).getTime() === hoy.getTime();
        var pendienteVencido = Math.max(0, +((venceHoy ? programado(vencidas - 1) : esperado) - abonado).toFixed(2));
        var pendienteHoy = Math.max(0, +(-diferencia - pendienteVencido).toFixed(2));

        // avisarDesdeDias corre desde el vencimiento de la cuota mas vieja
        // impaga. Con 0 (el default) el atraso empieza el mismo dia.
        var estado;
        if (diferencia >= 0) {
          estado = diferencia > 0 ? "adelantado" : "al_dia";
        } else if (plan.avisarDesdeDias > 0) {
          var primeraImpaga = Math.max(0, vencidas - 1);
          for (var j = 1; j <= vencidas; j++) {
            if (programado(j) > abonado + 1e-6) { primeraImpaga = j - 1; break; }
          }
          var venc = sumarPeriodos(plan.primerVencimiento, plan.frecuencia, primeraImpaga, plan.diaAncla);
          var diasCorridos = Math.floor((hoy - venc) / 86400000);
          estado = diasCorridos >= plan.avisarDesdeDias ? "atrasado" : "al_dia";
        } else {
          estado = "atrasado";
        }

        return {
          hayPlan: true,
          montoCuota: plan.montoCuota,
          numCuotas: plan.numCuotas,
          montoTotal: plan.montoTotal,
          frecuencia: plan.frecuencia,
          cuotasVencidas: vencidas,
          esperadoAHoy: esperado,
          abonadoDesdeElPlan: +abonado.toFixed(2),
          diferencia: diferencia,
          pendienteVencido: pendienteVencido,
          pendienteHoy: pendienteHoy,
          montoProximoVencimiento: montoProximoVencimiento,
          estado: estado,
          proximoVencimiento: proximoVencimiento(plan, hoy),
          avisarDesdeDias: plan.avisarDesdeDias
        };
        });
      });
    }).catch(function (e) {
      try { console.error("plan-pagos: no se pudo derivar el estado", e); } catch (_) {}
      return { hayPlan: null, estado: "error_lectura", error: (e && e.message) || "No se pudo leer el historial de pagos" };
    });
  }

  // One immutable-in-use snapshot per list projection. Keep chain verification;
  // memoize its promise only inside this call, never across revisions.
  function estadosDePlanes(ids, ahora) {
    var H = global.AMG && global.AMG.Hechos;
    if (!H || typeof H.todos !== "function") return Promise.reject(new Error("Plan ledger unavailable"));
    return H.todos().then(function (todos) {
      if (!Array.isArray(todos)) throw new Error("Plan ledger unavailable");
      var porCliente = new Map();
      for (var i = 0; i < todos.length; i++) {
        var h = todos[i], cid = String(_d(h).clienteId || "");
        if (!cid) continue;
        var arr = porCliente.get(cid);
        if (!arr) { arr = []; porCliente.set(cid, arr); }
        arr.push(h);
      }
      var C = global.AMG && global.AMG.Cartera;
      var ventasSnap = C && typeof C._ventasActuales === "function" ? C._ventasActuales() : undefined;
      var verificacion;
      var contexto = { todos: todos, porCliente: porCliente, ventas: ventasSnap, verificar: function () {
        if (!verificacion) verificacion = Promise.resolve().then(function () { return H.verificarCadenas(todos); });
        return verificacion;
      } };
      var corte = ahora || Date.now();
      return Promise.all(ids.map(function (id) { return estadoDelPlan(id, corte, contexto); }));
    });
  }

  /* Fecha en palabras localizada: "15 de septiembre" (ES) o "September 15" (EN). */
  var MESES_EN = ["January", "February", "March", "April", "May", "June",
                  "July", "August", "September", "October", "November", "December"];
  var MESES_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio",
                  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  function fechaEnPalabras(iso) {
    if (!iso) return "";
    var d = aDia(iso);
    if (isNaN(d)) return "";
    var es = global.OCI18n && global.OCI18n.locale && String(global.OCI18n.locale()).startsWith("es");
    return es ? (d.getDate() + " de " + MESES_ES[d.getMonth()]) : (MESES_EN[d.getMonth()] + " " + d.getDate());
  }

  global.AMG = global.AMG || {};
  global.AMG.PlanPagos = {
    VERSION: "1.0.0",
    crearPlan: crearPlan,
    anularPlan: anularPlan,
    planActivo: planActivo,
    estadoDelPlan: estadoDelPlan,
    estadosDePlanes: estadosDePlanes,
    fechaEnPalabras: fechaEnPalabras,
    // expuesta para poder probar el clamp de fin de mes sin montar la UI
    _sumarPeriodos: sumarPeriodos
  };
})(typeof window !== "undefined" ? window : this);
