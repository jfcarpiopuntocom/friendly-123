
const API = "/api";
// Zero-PII diagnostic ring buffer + global error boundary + persistent storage request.
(function initF123Diag() {
  if (typeof window === "undefined" || window.F123Diag) return;
  const MAX = 150, buf = [];
  function log(subsystem, code, err) {
    try {
      const msg = err && typeof err === "object" ? String(err.message || err.name || "") : String(err || "");
      buf.push({ ts: new Date().toISOString(), subsystem: String(subsystem || "app").slice(0, 40), code: String(code || "ERR").slice(0, 60), msg: msg.slice(0, 180) });
      if (buf.length > MAX) buf.splice(0, buf.length - MAX);
    } catch (_) {}
  }
  window.F123Diag = Object.freeze({ log, dump: () => buf.slice(), clear: () => { buf.length = 0; } });
  window.F123SafeStorage = Object.freeze({
    getJSON(key, fallback = null) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (err) {
        log("storage", "GET_JSON_ERR", err);
        return fallback;
      }
    },
    setJSON(key, value, opts) {
      try {
        const raw = JSON.stringify(value);
        localStorage.setItem(key, raw);
        if (opts && opts.verify && localStorage.getItem(key) !== raw) {
          throw new Error("readback mismatch");
        }
        return true;
      } catch (err) {
        log("storage", (err && err.name === "QuotaExceededError") ? "QUOTA_EXCEEDED" : "SET_JSON_ERR", err);
        if (err && (err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014)) {
          try { window.dispatchEvent(new CustomEvent("oc-memoria-llena", { detail: { key } })); } catch (_) {}
        }
        return false;
      }
    },
    remove(key) {
      try { localStorage.removeItem(key); return true; }
      catch (err) { log("storage", "REMOVE_ERR", err); return false; }
    },
  });
  window.addEventListener("error", (ev) => { log("window", "UNCAUGHT_ERROR", ev && (ev.error || ev.message)); });
  window.addEventListener("unhandledrejection", (ev) => { log("promise", "UNHANDLED_REJECTION", ev && ev.reason); });
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persisted().then((ok) => { if (!ok) return navigator.storage.persist(); }).catch(() => {});
    }
  } catch (_) {}
})();
// Belén, 2026-10-14: the wheel scrolls the form; it must not edit a price.
// Blur only the focused price field, preserving native page/modal scrolling.
document.addEventListener('wheel',function(e){
  const field = e.target;
  if (field && field.matches && field.matches('#np-precio,#np-precio-casa,#ed-precio,#ed-precio-casa,#vi-precio-override,.vs-precio') && document.activeElement === field) field.blur();
},{capture:true,passive:true});
let ubicaciones = [];
let ubicacionActual = "todas";
let filtroEstadoActual = "";

function fmtMoney(n){
  // v360 (Hugo/Paco/Luis #1): separador de miles ("$21,913.00", antes
  // "$21913.00"). Misma forma de siempre; solo agrega las comas.
  const v = Number(n);
  if (!isFinite(v)) return "$" + v;
  // v361: moneda del cuaderno (USD por defecto = lo de siempre).
  if (window.OCMoneda) return window.OCMoneda.formato(v);
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
/* v506 (auditoria 2026-10-14): monto DESCONOCIDO del resumen diario. Desde v506
   /api/dashboard devuelve entra/sale/gananciaHoy en null cuando falta un precio,
   un costo o la fecha de una devolucion (core/business-read-model.js daily).
   fmtMoney(null) daba "$0.00": un cero inventado. Este helper muestra "—" SOLO
   en los puntos del resumen diario; fmtMoney global no cambia (133 llamadas que
   no se revisaron una por una y no deben cambiar de aspecto). */
function fmtMoneyPend(n){ return (n === null || n === undefined || n === "") ? "—" : fmtMoney(n); }

async function cargarUbicaciones(){
  // Reforzado (JFC 2026-07-18): sin este try/catch, un fallo de red aqui
  // (offline, servidor caido) tiraba una excepcion no atrapada que dejaba el
  // selector de ubicaciones congelado en su ultimo estado SIN avisar nada.
  // Ahora, si falla, se deja el selector tal cual estaba (nunca se rompe) y
  // se registra el error para diagnostico — nunca un crash silencioso.
  let datos;
  const estado = document.getElementById("oc-ubicacion-estado");
  try {
    const res = await fetch(`${API}/ubicaciones`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    datos = await res.json();
    if (!Array.isArray(datos)) throw new Error("Incomplete location list");
  } catch (err) {
    console.error("[cargarUbicaciones] fallo de red, se conserva el selector anterior:", err);
    if (estado) estado.style.display = "block";
    return;
  }
  if (estado) estado.style.display = "none";
  ubicaciones = datos;
  const sel = document.getElementById("selectUbicacion");
  const valorPrevio = sel.value;
  // El selector se reconstruye tras cambios locales o recibidos por sync.
  // Debe nacer en el idioma activo; applyStatic solo traduce nodos existentes.
  sel.innerHTML = `<option value="todas" data-i18n="header.allLocations">${escHtml(t("header.allLocations"))}</option>` +
    ubicaciones.map(u => `<option value="${u.id}">${escHtml(u.nombre)}</option>`).join("");
  // Si la ubicación que estaba seleccionada ya no existe en la lista (ej. se
  // desactivó), vuelve a "todas" en vez de quedar en un valor fantasma.
  if ([...sel.options].some(o => o.value === valorPrevio)) sel.value = valorPrevio;
  ubicacionActual = sel.value;
  // cargarUbicaciones() ahora se llama repetidamente (tras crear/renombrar/
  // desactivar una ubicación desde Avanzado, no solo al cargar la página).
  // Antes esto agregaba un listener "change" nuevo cada vez que se llamaba
  // — el mismo bug de listeners acumulados que ya se corrigió en el
  // teclado de acceso. dataset.ocListo evita registrar el listener 2 veces.
  if (!sel.dataset.ocListo) {
    sel.dataset.ocListo = "1";
    sel.addEventListener("change", () => {
      ubicacionActual = sel.value;
      refrescarVistaActiva();
      // Microcirugia 6 (2026-07-07): si el cierre del dia esta abierto, su
      // lista era de la percha ANTERIOR — aplicar ahi seria cerrar la percha
      // equivocada. Se recarga con la nueva (lo tecleado se descarta: era de
      // otra percha) y se avisa.
      const cd = document.getElementById("cierreDia");
      if (cd && cd.open) {
        cargarCierreLista();
        const m = document.getElementById("cierreMsg");
        if (m) { m.textContent = t("sold.branchChanged"); m.style.color = "var(--sim-naranja-dk)"; }
      }
    });
  }
}

function vistaActivaId(){
  const activa = document.querySelector("nav button.activo");
  return activa ? activa.dataset.vista : "hoy";
}

// ============================================================================
// VENDER: CUADRICULA TACTIL + CIERRE DEL DIA (JFC 2026-07-07)
// Un toque = venderUno() (misma ruta que el buscador: cliente opcional del
// select, toast de deshacer 5s). Nada de carrito: esto registra salidas, no
// cobra. Estrellas primero, luego alfabetico; sin stock = apagado.
// ============================================================================
// ---- Modo "Fill a basket": carrito en memoria, nada persiste hasta cobrar ----
// Vive solo en esta pestaña (se pierde al recargar) — a proposito: es un
// borrador de trabajo, no un dato que deba sincronizarse entre dispositivos.
let _modoVenta = "quick";
let _carritoVenta = []; // { productoId, nombre, precio, cantidad, stockDisponible }

function fijarModoVenta(modo) {
  _modoVenta = modo;
  const bq = document.getElementById("btnModoQuick"), bc = document.getElementById("btnModoCarrito");
  const activo = "background:var(--azul-medio,#2c4a68);color:#fbf5e8 !important;-webkit-text-fill-color:#fbf5e8 !important;";
  const inactivo = "background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;";
  if (bq) bq.style.cssText += (modo === "quick" ? activo : inactivo);
  if (bc) bc.style.cssText += (modo === "carrito" ? activo : inactivo);
  const panel = document.getElementById("panelCarrito");
  if (panel) panel.style.display = (modo === "carrito" && _carritoVenta.length) ? "block" : "none";
}
document.getElementById("btnModoQuick") && document.getElementById("btnModoQuick").addEventListener("click", () => fijarModoVenta("quick"));
document.getElementById("btnModoCarrito") && document.getElementById("btnModoCarrito").addEventListener("click", () => fijarModoVenta("carrito"));
fijarModoVenta("quick");

function agregarAlCarrito(p) {
  if (p.precioReserva != null || p.precioWalkIn != null) {
    abrirPanelVentaInfo(p.id, p.tipoProducto === "ticket");
    return;
  }
  const linea = _carritoVenta.find(l => l.productoId === p.id);
  const enCarrito = linea ? linea.cantidad : 0;
  if (enCarrito + 1 > p.stockActual) { pintarCarrito(); return; } // silencioso: el tile ya se ve sin stock
  if (linea) linea.cantidad += 1;
  else _carritoVenta.push({ productoId: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1, stockDisponible: p.stockActual });
  pintarCarrito();
}

function pintarCarrito() {
  const count = document.getElementById("basketUnitCount");
  if (count) {
    const units = _carritoVenta.reduce((total, line) => total + line.cantidad, 0);
    count.textContent = units ? ` (${units})` : "";
  }
  const panel = document.getElementById("panelCarrito");
  const lista = document.getElementById("listaCarrito");
  const subtotalEl = document.getElementById("subtotalCarrito");
  if (!panel || !lista || !subtotalEl) return;
  if (!_carritoVenta.length) { panel.style.display = "none"; return; }
  panel.style.display = "block";
  let subtotalCents = 0;
  lista.innerHTML = _carritoVenta.map(l => {
    const lineCents = Math.round(Number(l.precio) * 100) * Number(l.cantidad);
    subtotalCents += lineCents;
    return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--linea,#D7E0E8);">
      <span style="flex:1;font-size:14px;color:#0F1923;">${escHtml(l.nombre)}</span>
      <button data-carrito-menos="${l.productoId}" style="width:28px;height:28px;border-radius:6px;border:2px solid var(--azul-medio,#2c4a68);background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;cursor:pointer;font-weight:700;">−</button>
      <span style="min-width:20px;text-align:center;font-weight:700;">${l.cantidad}</span>
      <button data-carrito-mas="${l.productoId}" ${l.cantidad >= l.stockDisponible ? "disabled" : ""} style="width:28px;height:28px;border-radius:6px;border:2px solid var(--azul-medio,#2c4a68);background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;cursor:pointer;font-weight:700;">+</button>
      <span style="min-width:70px;text-align:right;font-weight:700;">${fmtMoney(lineCents / 100)}</span>
    </div>`;
  }).join("");
  subtotalEl.textContent = fmtMoney(subtotalCents / 100);
}

document.getElementById("listaCarrito") && document.getElementById("listaCarrito").addEventListener("click", (e) => {
  const menos = e.target.closest("[data-carrito-menos]");
  const mas = e.target.closest("[data-carrito-mas]");
  const id = (menos && menos.dataset.carritoMenos) || (mas && mas.dataset.carritoMas);
  if (!id) return;
  const linea = _carritoVenta.find(l => l.productoId === id);
  if (!linea) return;
  if (menos) { linea.cantidad -= 1; if (linea.cantidad <= 0) _carritoVenta = _carritoVenta.filter(l => l.productoId !== id); }
  if (mas && linea.cantidad < linea.stockDisponible) linea.cantidad += 1;
  pintarCarrito();
});

document.getElementById("btnVaciarCarrito") && document.getElementById("btnVaciarCarrito").addEventListener("click", async () => {
  if (!_carritoVenta.length) return;
  if (!(await ocConfirm("Clear this sale in progress? Nothing has been recorded yet."))) return;
  _carritoVenta = [];
  pintarCarrito();
});

// Sellar: registra CADA linea con el endpoint de siempre (una llamada por
// producto, ya probado), amarradas al mismo cliente. Si una linea falla a
// mitad de camino (ej. alguien mas vendio el ultimo justo antes), se PARA y
// se informa exactamente que quedo hecho y que no — nunca un "listo" falso.
/* (JFC 2026-10-28) Anti doble toque en "sellar": el boton antes se deshabilitaba DESPUES de ocConfirm, asi que dos toques
   abrian dos confirmaciones y vendian dos veces (la ruta de venta no es idempotente por opId). Bandera + boton deshabilitado
   durante todo el flujo, restaurado en finally. Los otros dos llamadores (venderUno, confirmar venta) ya usan _ventasEnCurso. */
// P0 JFC: a single sale opId survives an ambiguous confirmation/reload.
 // The content fingerprint stays ONLY in local storage; it is never sent to JFC.
const _ocVentaIntentosRAM = new Map();
function _ocVentaOpPendiente(origen, productoId, datos) {
  const payload = JSON.stringify(datos);
  let huella = 2166136261;
  for (let i=0; i<payload.length; i++) {
    huella = Math.imul(huella ^ payload.charCodeAt(i), 16777619) >>> 0;
  }
  let tienda = "standalone";
  try { tienda = localStorage.getItem("f123_tienda_activa") ||
    localStorage.getItem("f123_owned") || tienda; } catch (_) {}
  let tiendaHash = 2166136261;
  for (let i=0; i<tienda.length; i++) {
    tiendaHash = Math.imul(tiendaHash ^ tienda.charCodeAt(i), 16777619) >>> 0;
  }
  const key = "f123_sale_intent_v1:" + tiendaHash.toString(36) + ":" + origen + ":" + productoId;
  const signature = huella.toString(36) + ":" + payload.length;
  let previous = null;
  try { previous = JSON.parse(localStorage.getItem(key) || "null"); }
  catch (_) { previous = _ocVentaIntentosRAM.get(key) || null; }
  if (previous && previous.signature === signature && /^sale-[a-zA-Z0-9-]{20,}$/.test(previous.opId || ""))
    return { opId:previous.opId, key };
  const opId = "sale-" + (globalThis.crypto && crypto.randomUUID
    ? crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
  const intent = { opId, signature };
  _ocVentaIntentosRAM.set(key, intent);
  try { localStorage.setItem(key, JSON.stringify(intent)); }
  catch (_) { /* A/B journal still decides whether the actual sale is saved. */ }
  return { opId, key };
}
function _ocVentaIntentoConfirmado(intent) {
  if (!intent) return;
  _ocVentaIntentosRAM.delete(intent.key);
  try {
    const current = JSON.parse(localStorage.getItem(intent.key) || "null");
    if (current && current.opId === intent.opId) localStorage.removeItem(intent.key);
  } catch (_) {}
}
// C146 P0: HTTP 200 alone is not evidence of a durable economic receipt.
// The backend returns both the SAME opId and a sale ID after strict commit.
// Keep the intent for an idempotent retry whenever either is missing.
function _ocVentaReciboVerificado(data,intento) {
  return !!(data && intento && data.opId === intento.opId &&
    typeof data.ventaId === "string" && data.ventaId.trim());
}
let _sellando = false;
async function sellarVenta() {
  if (_sellando) return;
  _sellando = true;
  const _b = document.getElementById("btnSellarVenta");
  if (_b) _b.disabled = true;
  try { return await _sellarVentaInterno(); }
  finally { _sellando = false; if (_b) _b.disabled = false; }
}
async function _sellarVentaInterno() {
  if (!_carritoVenta.length) return;
  const epochInicio = window.OC_AUTH_SESSION_EPOCH || 0;
  const sel = document.getElementById("ventaCliente");
  const nombreCliente = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "Counter sale";
  const subtotal = _carritoVenta.reduce((a, l) => a + Math.round(Number(l.precio || 0) * 100) * Number(l.cantidad || 0), 0) / 100;
  const resumen = _carritoVenta.map(l => `${l.cantidad}× ${l.nombre}`).join(", ");
  if (!(await ocConfirm(`Check out this basket — ${resumen}. Total ${fmtMoney(subtotal)} for ${nombreCliente}?`))) return;
  if ((window.OC_AUTH_SESSION_EPOCH || 0) !== epochInicio) return;
  const msg = document.getElementById("carritoMsg");
  const btn = document.getElementById("btnSellarVenta");
  btn.disabled = true;
  const hechas = [];
  for (const l of _carritoVenta) {
    if ((window.OC_AUTH_SESSION_EPOCH || 0) !== epochInicio) {
      const faltan = _carritoVenta.filter(x => !hechas.includes(x));
      _carritoVenta = faltan;
      pintarCarrito();
      btn.disabled = false;
      if (msg) { msg.style.color = "#C0392B"; msg.textContent = "Session changed mid-checkout. Everything before that was saved; pending items were kept in the basket."; }
      return;
    }
    try {
      const ventaDatos = { cantidad: l.cantidad, clienteId: (sel && sel.value) || undefined, info: infoEventoActivo() };
      const intento = _ocVentaOpPendiente("carrito", l.productoId, ventaDatos);
      const res = await fetch(`${API}/productos/${l.productoId}/venta`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...ventaDatos, opId: intento.opId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error((data && data.error) || "Unknown error");
      if (!_ocVentaReciboVerificado(data,intento))
        throw new Error("Sale receipt not verified. Check Sold before retrying this same operation.");
      _ocVentaIntentoConfirmado(intento);
      hechas.push(l);
    } catch (err) {
      // Corte honesto: lo que ya se sello queda sellado (no se revierte),
      // lo que falto se informa con nombre y numero exactos.
      const faltan = _carritoVenta.filter(x => !hechas.includes(x));
      _carritoVenta = faltan;
      pintarCarrito();
      btn.disabled = false;
      if (msg) { msg.style.color = "#C0392B"; msg.textContent = `Stopped at "${l.nombre}": ${err.message}. Everything before that IS checked out — only the rest is still pending.`; }
      cargarGridVender();
      return;
    }
  }
  _carritoVenta = [];
  pintarCarrito();
  btn.disabled = false;
  if (msg) { msg.style.color = "#006B3C"; msg.textContent = `✓ Checked out. ${resumen} — ${fmtMoney(subtotal)} for ${nombreCliente}.`; setTimeout(() => { if (msg) msg.textContent = ""; }, 6000); }
  cargarGridVender();
  if (document.getElementById("cierreDia").open) cargarCierreLista();
}
document.getElementById("btnSellarVenta") && document.getElementById("btnSellarVenta").addEventListener("click", sellarVenta);

async function cargarGridVender(){
  const grid = document.getElementById("gridVender");
  if (!grid) return;
  const revision = grid.__f123Read = (grid.__f123Read || 0) + 1;
  const contexto = () => JSON.stringify([ubicacionActual, window.OC_AUTH_SESSION_EPOCH || 0, window.OCTienda?.cuadernoId?.(), window.OCAuth?.rolActual?.(), window.OCAuth?.usuarioActual?.()?.id]);
  const inicio = contexto();
  const vigente = () => grid.__f123Read === revision && document.getElementById("gridVender") === grid && contexto() === inicio;
  if (grid.__f123Scope !== inicio) { grid.innerHTML = ""; window._productosVenderCache = []; grid.__f123Scope = inicio; }
  let productos;
  try { const res = await fetch(`${API}/productos?ubicacionId=${ubicacionActual}`); if (res.ok === false) return; productos = await res.json(); } catch (_) { return; }
  if (!vigente() || !Array.isArray(productos)) return;
  window._productosVenderCache = productos;
  productos.sort((a, b) => (b.estrella - a.estrella) || a.nombre.localeCompare(b.nombre));
  /* Las categorias del pulldown salen de los productos REALES del negocio, no
     de una lista fija: las suyas van primero porque son las que va a repetir. */
  try { if (window.OCCategorias) window.OCCategorias.refrescar(productos); } catch (_) {}
  grid.innerHTML = productos.map(p => {
    const stock = window.OCBusinessReadModel.stock(p);
    const sinStock = !stock.known || stock.units <= 0;
    const visual = p.foto
      ? `<img src="${p.foto}" alt="" style="width:100%;height:64px;object-fit:cover;border-radius:6px;">`
      : `<div style="width:100%;height:64px;border-radius:6px;background:var(--sim-${p.estado}-bg,#E8ECF2);display:flex;align-items:center;justify-content:center;font-family:var(--font-display);font-size:26px;font-weight:700;color:var(--sim-${p.estado}-dk,#2C3E50);">${escHtml(p.nombre.charAt(0).toUpperCase())}</div>`;
    return `<button data-vender-tile="${escHtml(p.id)}" ${sinStock ? "disabled" : ""} style="text-align:left;padding:8px;border:2px solid var(--sim-${p.estado},#C4CDD8);border-radius:10px;background:#FFFFFF;cursor:${sinStock ? "not-allowed" : "pointer"};touch-action:manipulation;">
      ${visual}
      <div style="font-size:15px;font-weight:700;color:#0F1923;margin-top:6px;line-height:1.25;">${p.estrella ? "⭐ " : ""}${escHtml(p.nombre)}</div>
      <div style="display:flex;flex-direction:column;gap:2px;margin-top:4px;">
        <span style="font-size:16px;font-weight:700;color:#0F1923;">${fmtMoney(p.precio)}</span>
        <span style="font-size:13px;color:${sinStock ? "#B0183E" : "#2C3E50"};font-weight:700;">${!stock.known ? escHtml(t('inv.stockPending')) : sinStock ? "SIN STOCK" : stock.units + " u."}</span>
      </div>
    </button>`;
  }).join("");
  // Delegacion: UN solo listener en el contenedor, marcado con dataset para
  // no re-atarlo en cada render. Estructuralmente imposible que un toque
  // dispare N ventas por listeners apilados (visto 1 caso en QA 2026-07-07).
  if (!grid.dataset.listenerListo) {
    grid.dataset.listenerListo = "1";
    grid.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-vender-tile]");
      if (!b || b.disabled) return;
      if (_modoVenta === "carrito") {
        // "Fill a basket": el toque solo agrega al carrito, NADA se descuenta
        // de stock todavia — eso pasa solo al cobrar. Misma cuadricula, otra ruta.
        const p = (window._productosVenderCache || []).find(x => x.id === b.dataset.venderTile);
        if (p) agregarAlCarrito(p);
        return;
      }
      /* Portado de amigable-123 (JFC 2026-08-26): en vez de vender directo, se abre
         la PANTALLA DE DATOS DE VENTA (captura cliente/pago; obligatoria en tickets).
         El modal hace el refresh (gridVender/cierre) al confirmar. */
      const _pv = (window._productosVenderCache || []).find(x => x.id === b.dataset.venderTile);
      abrirPanelVentaInfo(b.dataset.venderTile, !!(_pv && _pv.tipoProducto === "ticket"), document.getElementById("ventaCliente")?.value);
    });
  }
  montarBuscadorVender(productos);
}

// Buscador + chips de categoria para el grid tactil de Sold (JFC
// 2026-07-30). Filtra por display:none los botones ya renderizados -
// nunca vuelve a pedir datos ni toca el listener de venta.
let _venderCategoriaActiva = "";
function montarBuscadorVender(productos){
  const chips = document.getElementById("venderCategoriaChips");
  const input = document.getElementById("venderBuscarInput");
  if (!chips || !input) return;
  // Categorías: derivadas de productos + semilla + propias (JFC 2026-09-01).
  const categorias = (window.OCCategorias && window.OCCategorias.listar)
    ? window.OCCategorias.listar(productos)
    : Array.from(new Set(productos.map(p => (p.categoria || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  if (_venderCategoriaActiva && !categorias.includes(_venderCategoriaActiva)) _venderCategoriaActiva = "";
  const chipEstilo = (activo) => `font-size:13px;padding:6px 12px;border-radius:999px;border:2px solid var(--azul-medio,#2c4a68);cursor:pointer;background:${activo ? "var(--azul-medio,#2c4a68)" : "transparent"};color:${activo ? "#fff" : "var(--azul-medio,#2c4a68)"} !important;-webkit-text-fill-color:${activo ? "#fff" : "var(--azul-medio,#2c4a68)"} !important;`;
  // Lapicito de gestión de categorías: SOLO dueño/admin (JFC 2026-09-01) — pueden
  // AGREGAR o EDITAR (renombrar) categorías, no solo elegirlas para filtrar.
  const _rolCat = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : ""; const puedeGestionarCat = _rolCat === "dueno" || _rolCat === "admin" || _rolCat === "demo";
  const lapizCat = puedeGestionarCat
    ? `<button type="button" data-cat-manage="1" title="${window.t ? window.t("sold.catManage") : "Add or edit categories"}" aria-label="${window.t ? window.t("sold.catManage") : "Add or edit categories"}" style="font-size:15px;padding:5px 11px;border-radius:999px;border:2px dashed var(--azul-medio,#2c4a68);cursor:pointer;background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;">✎</button>`
    : "";
  chips.innerHTML = `<button type="button" data-chip-cat="" style="${chipEstilo(!_venderCategoriaActiva)}">${window.t("sold.chipAll")}</button>` +
    categorias.map(c => `<button type="button" data-chip-cat="${escHtml(c)}" style="${chipEstilo(_venderCategoriaActiva === c)}">${escHtml(c)}</button>`).join("") + lapizCat;
  // Indice de busqueda tolerante a errores de tipeo (JFC 2026-07-30, "world
  // standards"). MiniSearch esta vendorizado localmente. Se reconstruye
  // cada vez que llega una lista nueva de productos (evita indice viejo) y
  // SIEMPRE en try/catch: si falla, idx queda null y aplicarFiltro() cae
  // sola al filtro por substring de siempre - ver
  // feedback_aislar_fallos_ui_nunca_datos (JFC, "pecado mortal").
  let idx = null;
  try {
    if (typeof MiniSearch === "function") {
      idx = new MiniSearch({ fields: ["nombre", "categoria", "sku", "barcode"], idField: "id", searchOptions: { prefix: true, fuzzy: 0.2 } });
      idx.addAll(productos);
    }
  } catch (_) { idx = null; }
  // Each visible tile belongs to this rendered catalog. Index it once instead
  // of scanning the entire catalog again for every tile on every keystroke.
  const productosPorId = new Map(productos.map(p => [p.id, p]));
  function aplicarFiltro(){
    const q = (input.value || "").trim();
    let idsCoinciden = null;
    if (q && idx) {
      try { idsCoinciden = new Set(idx.search(q).map(r => r.id)); } catch (_) { idsCoinciden = null; }
    }
    const qNorm = typeof normalizarTexto === "function" ? normalizarTexto(q) : q.toLowerCase();
    let visibles = 0;
    const grid = document.getElementById("gridVender");
    document.querySelectorAll("#gridVender [data-vender-tile]").forEach(btn => {
      const p = productosPorId.get(btn.dataset.venderTile);
      if (!p) return;
      const hay = (s) => (typeof normalizarTexto === "function" ? normalizarTexto(s || "") : String(s || "").toLowerCase()).includes(qNorm);
      const matchTexto = !q
        ? true
        : (idsCoinciden && idsCoinciden.size > 0)
          ? (idsCoinciden.has(p.id) || hay(p.nombre) || hay(p.sku) || hay(p.barcode))
          : (hay(p.nombre) || hay(p.categoria) || hay(p.sku) || hay(p.barcode));
      const matchCategoria = !_venderCategoriaActiva || (window.OCCategorias ? window.OCCategorias.normalizar(p.categoria) : p.categoria) === _venderCategoriaActiva;
      const show = matchTexto && matchCategoria;
      btn.style.setProperty("display", show ? "" : "none", show ? "" : "important");
      if (show) visibles += 1;
    });
    if (grid) {
      let vacio = document.getElementById("venderVacioMsg");
      if (visibles === 0 && (q || _venderCategoriaActiva)) {
        if (!vacio) {
          vacio = document.createElement("p");
          vacio.id = "venderVacioMsg";
          vacio.setAttribute("role", "status");
          vacio.style.cssText = "grid-column:1/-1;margin:8px 0;padding:12px 14px;background:#FFFFFF;border:2px solid var(--linea,#CBD5E1);border-radius:10px;font-size:14px;color:#0F1923;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
          grid.appendChild(vacio);
        }
        const es = window.OCI18n && window.OCI18n.locale && window.OCI18n.locale().startsWith("es");
        vacio.innerHTML = `<span>${es ? "Sin productos para este filtro." : "No products match this filter."}</span><button type="button" id="venderLimpiarFiltros" style="min-height:44px;padding:6px 14px;border-radius:8px;border:2px solid var(--azul-medio,#2c4a68);background:#FFFFFF;color:#0F1923;font-weight:700;cursor:pointer;">${es ? "Limpiar filtros" : "Clear filters"}</button>`;
        const btnL = document.getElementById("venderLimpiarFiltros");
        if (btnL) btnL.onclick = () => { input.value = ""; _venderCategoriaActiva = ""; montarBuscadorVender(window._productosVenderCache || []); input.focus(); };
      } else if (vacio) {
        vacio.remove();
      }
    }
  }
  // A refresh replaces the search index too. The single input listener must
  // call the current filter, rather than retain the first catalog's index.
  input._ocAplicarFiltroVender = aplicarFiltro;
  if (!chips.dataset.listenerListo) {
    chips.dataset.listenerListo = "1";
    chips.addEventListener("click", (e) => {
      const gestor = e.target.closest("[data-cat-manage]");
      if (gestor) { abrirGestorCategorias(); return; }
      const b = e.target.closest("[data-chip-cat]");
      if (!b) return;
      _venderCategoriaActiva = b.dataset.chipCat;
      montarBuscadorVender(window._productosVenderCache || []);
    });
  }
  if (!input.dataset.listenerListo) {
    input.dataset.listenerListo = "1";
    input.addEventListener("input", () => input._ocAplicarFiltroVender());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && input.value) { e.preventDefault(); input.value = ""; input._ocAplicarFiltroVender(); }
    });
  }
  aplicarFiltro();
}

// Gestor de categorías (JFC 2026-09-01): dueño/admin agregan o renombran
// categorías desde Sold. Panel INLINE bajo los chips (no popup nuevo en la UI
// del cliente). Renombrar propaga a los productos vía OCCategorias.renombrar.
// Traslado breezy de un ítem entre perchas (JFC 2026-09-04): Desde → Ítem →
// Hacia → Mover. Cambia ubicacionId (PATCH). Se monta al fondo de Inventario y
// de Perchas. Solo dueño/admin (puedeGestionar). Aditivo.
async function ocMontarTraslado(hostId) {
  const host = document.getElementById(hostId);
  if (!host) return;
  const T = (k, f) => (window.t ? window.t(k, f) : f);
  const puede = !!(window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar());
  if (!puede) { host.innerHTML = ""; return; }
  let ubis = [], prods = [];
  try { [ubis, prods] = await Promise.all([
    fetch(`${API}/ubicaciones?todas=1`).then(r => r.json()),
    fetch(`${API}/productos?todas=1`).then(r => r.json()),
  ]); } catch (_) {}
  const activas = (ubis || []).filter(u => u.activa !== false);
  const opts = activas.map(u => `<option value="${u.id}">${escHtml(u.nombre)}</option>`).join("");
  host.innerHTML = `
    <div class="tag-card" style="text-align:left;padding:14px 16px;">
      <h3 class="seccion" style="margin-top:0;font-size:15px;">${T("move.title", "Move an item between shelves")}</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
        <label style="font-size:13px;">${T("move.from", "From shelf")}<br>
          <select data-move-from style="padding:8px;border:2px solid var(--azul-medio);border-radius:6px;min-width:150px;"><option value="">—</option>${opts}</select></label>
        <label style="font-size:13px;">${T("move.item", "Item")}<br>
          <select data-move-item style="padding:8px;border:2px solid var(--azul-medio);border-radius:6px;min-width:180px;"><option value="">—</option></select></label>
        <label style="font-size:13px;">${T("move.to", "To shelf")}<br>
          <select data-move-to style="padding:8px;border:2px solid var(--azul-medio);border-radius:6px;min-width:150px;"><option value="">—</option>${opts}</select></label>
        <button data-move-go class="ir" style="padding:9px 16px;">${T("move.go", "Move")}</button>
      </div>
      <p data-move-msg style="font-size:13px;font-weight:700;margin:8px 0 0;"></p>
    </div>`;
  const selFrom = host.querySelector("[data-move-from]");
  const selItem = host.querySelector("[data-move-item]");
  const selTo = host.querySelector("[data-move-to]");
  const msg = host.querySelector("[data-move-msg]");
  selFrom.addEventListener("change", () => {
    const items = (prods || []).filter(p => p.ubicacionId === selFrom.value);
    selItem.innerHTML = `<option value="">—</option>` + items.map(p => `<option value="${p.id}">${escHtml(p.nombre)} (${p.stockActual})</option>`).join("");
  });
  host.querySelector("[data-move-go]").addEventListener("click", async () => {
    const pid = selItem.value, to = selTo.value;
    if (!pid || !to) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = T("move.pick", "Pick an item and a destination shelf."); return; }
    if (to === selFrom.value) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = T("move.same", "That's the same shelf."); return; }
    try {
      const res = await fetch(`${API}/productos/${encodeURIComponent(pid)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ubicacionId: to }) });
      if (!res.ok) { const r = await res.json().catch(() => ({})); msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = r.error || T("move.fail", "Could not move it."); return; }
      msg.style.color = "var(--verde,#2f7a4f)"; msg.textContent = T("move.done", "Item moved.");
      try { if (typeof cargarInventario === "function") cargarInventario(); } catch (_) {}
      try { if (window.VPerchas && window.VPerchas.cargar) window.VPerchas.cargar(); } catch (_) {}
      setTimeout(() => ocMontarTraslado(hostId), 400);
    } catch (_) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = T("move.fail", "Could not move it."); }
  });
}
function abrirGestorCategorias() {
  const _rolCat = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : ""; const puede = _rolCat === "dueno" || _rolCat === "admin" || _rolCat === "demo";
  if (!puede || !window.OCCategorias) return;
  const chips = document.getElementById("venderCategoriaChips");
  if (!chips) return;
  let panel = document.getElementById("oc-cat-manager");
  if (panel) { panel.remove(); return; } // toggle: segundo click cierra
  panel = document.createElement("div");
  panel.id = "oc-cat-manager";
  panel.className = "tag-card";
  panel.style.cssText = "margin-top:10px;padding:12px 14px;text-align:left;";
  const T = (k, f) => (window.t ? window.t(k) : f);
  function pintar() {
    const cats = window.OCCategorias.listar(window._productosVenderCache || []);
    const avisoAnterior = panel.querySelector("#oc-cat-msg");
    const avisoTexto = avisoAnterior ? avisoAnterior.textContent : "";
    const avisoColor = avisoAnterior ? avisoAnterior.style.color : "";
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <strong data-i18n="sold.catTitle" style="font-size:14px;">${T("sold.catTitle", "Categories")}</strong>
        <button type="button" data-cat-cerrar data-i18n-attr="title:common.close,aria-label:common.close" title="${T("common.close", "Close")}" aria-label="${T("common.close", "Close")}" style="background:none;border:none;font-size:18px;line-height:1;cursor:pointer;color:var(--ink-soft);">✕</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <input id="oc-cat-nueva" type="text" data-i18n-attr="placeholder:sold.catAddPh" placeholder="${T("sold.catAddPh", "New category name")}" style="flex:1;min-width:160px;padding:9px;border:2px solid var(--azul-medio);border-radius:6px;font-size:14px;">
        <button type="button" data-cat-add data-i18n="sold.catAdd" class="ir" style="font-size:14px;padding:9px 16px;">${T("sold.catAdd", "+ Add")}</button>
      </div>
      <div id="oc-cat-list" style="display:flex;flex-direction:column;gap:6px;">
        ${cats.map(c => `
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="flex:1;min-width:120px;font-size:14px;">${escHtml(c)}</span>
            <button type="button" data-cat-rename="${escHtml(c)}" data-i18n-attr="title:sold.catRename,aria-label:sold.catRename" title="${T("sold.catRename", "Rename")}" aria-label="${T("sold.catRename", "Rename")}" style="font-size:14px;padding:4px 10px;border:2px solid var(--azul-medio);border-radius:6px;background:transparent;color:var(--azul-medio);cursor:pointer;">✎</button>
            <button type="button" data-cat-del="${escHtml(c)}" data-i18n-attr="title:sold.catDelete,aria-label:sold.catDelete" title="${T("sold.catDelete", "Delete")}" aria-label="${T("sold.catDelete", "Delete")}" style="font-size:14px;padding:4px 10px;border:2px solid var(--rojo,#E8365D);border-radius:6px;background:transparent;color:var(--rojo-ink,#E8365D);cursor:pointer;">🗑</button>
          </div>`).join("")}
      </div>
      <p id="oc-cat-msg" role="status" aria-live="polite" style="font-size:13px;font-weight:700;margin:8px 0 0;"></p>`;
    const msg = panel.querySelector("#oc-cat-msg");
    msg.textContent = avisoTexto;
    msg.style.color = avisoColor;
    panel.querySelector("[data-cat-cerrar]").addEventListener("click", () => panel.remove());
    panel.querySelector("[data-cat-add]").addEventListener("click", () => {
      const inp = panel.querySelector("#oc-cat-nueva");
      const v = (inp.value || "").trim();
      if (!v) return;
      const ok = window.OCCategorias.agregar(v);
      msg.style.color = ok ? "var(--verde,#2f7a4f)" : "var(--rojo-ink,#a3392a)";
      msg.textContent = ok ? T("sold.catAdded", "Category added.") : T("sold.catExists", "That category already exists.");
      if (ok) { inp.value = ""; try { window.OCReactivo && window.OCReactivo.emitir("categorias"); } catch (_) {} montarBuscadorVender(window._productosVenderCache || []); pintar(); }
    });
    panel.querySelectorAll("[data-cat-rename]").forEach(btn => btn.addEventListener("click", () => {
      const row = btn.parentElement;
      const viejo = btn.dataset.catRename;
      if (row.dataset.editando) return;
      row.dataset.editando = "1";
      row.innerHTML = `
        <input type="text" value="${escHtml(viejo)}" data-cat-rn-input style="flex:1;min-width:120px;padding:7px 10px;border:2px solid var(--azul-medio);border-radius:6px;font-size:14px;">
        <button type="button" data-cat-rn-save data-i18n="sold.catRenameSave" style="font-size:13px;padding:5px 12px;border:2px solid var(--azul-medio);border-radius:6px;background:var(--azul-medio);color:#fff;cursor:pointer;">${T("sold.catRenameSave", "Save")}</button>
        <button type="button" data-cat-rn-cancel data-i18n-attr="title:common.close,aria-label:common.close" title="${T("common.close", "Close")}" aria-label="${T("common.close", "Close")}" style="font-size:13px;padding:5px 10px;border:2px solid var(--ink-soft);border-radius:6px;background:transparent;color:var(--ink-soft);cursor:pointer;">✕</button>`;
      const input = row.querySelector("[data-cat-rn-input]");
      input.focus();
      row.querySelector("[data-cat-rn-cancel]").addEventListener("click", () => pintar());
      row.querySelector("[data-cat-rn-save]").addEventListener("click", async () => {
        const nuevo = (input.value || "").trim();
        if (!nuevo || nuevo === viejo) { pintar(); return; }
        row.querySelector("[data-cat-rn-save]").disabled = true;
        let n;
        try { n = await window.OCCategorias.renombrar(viejo, nuevo); }
        catch (e) {
          msg.style.color = "var(--rojo-ink,#a3392a)";
          msg.textContent = window.tf("sold.catUpdateFailed", { n: e && e.completados || 0 });
          row.querySelector("[data-cat-rn-save]").disabled = false;
          try { cargarGridVender(); } catch (_) {}
          return;
        }
        msg.style.color = "var(--verde,#2f7a4f)";
        msg.textContent = window.tf ? window.tf("sold.catRenamed", { n: n }) : (n + " product(s) updated.");
        try { if (typeof cargarGridVender === "function") cargarGridVender(); } catch (_) {}
        try { window.OCReactivo && window.OCReactivo.emitir("categorias"); } catch (_) {}
        montarBuscadorVender(window._productosVenderCache || []);
        pintar();
      });
    }));
    panel.querySelectorAll("[data-cat-del]").forEach(btn => btn.addEventListener("click", async () => {
      const cat = btn.dataset.catDel;
      const aviso = T("sold.catDeleteConfirm", "Delete this category? Its products are NOT deleted — they move to “Uncategorized”. Continue?");
      let ok = true;
      try { ok = window.ocConfirm ? await window.ocConfirm(aviso) : window.confirm(aviso); } catch (_) {}
      if (!ok) return;
      let n;
      try { n = await window.OCCategorias.borrar(cat); }
      catch (e) {
        msg.style.color = "var(--rojo-ink,#a3392a)";
        msg.textContent = window.tf("sold.catUpdateFailed", { n: e && e.completados || 0 });
        try { cargarGridVender(); } catch (_) {}
        return;
      }
      msg.style.color = "var(--verde,#2f7a4f)";
      msg.textContent = window.tf ? window.tf("sold.catDeleted", { n: n }) : (n + " product(s) moved to Uncategorized.");
      try { if (typeof cargarGridVender === "function") cargarGridVender(); } catch (_) {}
      try { window.OCReactivo && window.OCReactivo.emitir("categorias"); } catch (_) {}
      montarBuscadorVender(window._productosVenderCache || []);
      pintar();
    }));
  }
  pintar();
  chips.insertAdjacentElement("afterend", panel);
}

// ---- Cierre del dia ----
async function cargarCierreLista(){
  const cont = document.getElementById("cierreLista");
  if (!cont) return;
  // Preservar lo ya tecleado: si el dueño cierra/abre el panel o vende un
  // toque arriba (re-render), sus cantidades no se pierden.
  const previos = {};
  cont.querySelectorAll("[data-cierre-prod]").forEach(i => { if (Number(i.value) > 0) previos[i.dataset.cierreProd] = Number(i.value); });
  let productos, hoyMap = {};
  try {
    productos = await (await fetch(`${API}/productos?ubicacionId=${ubicacionActual}`)).json();
    hoyMap = await (await fetch(`${API}/ventas/hoy?ubicacionId=${ubicacionActual}`)).json();
  } catch (_) { return; }
  const conStock = productos.filter(p => p.stockActual > 0).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const totalHoy = Object.values(hoyMap).reduce((a, b) => a + b, 0);
  // "hoy: N" = lo YA registrado (toques de arriba o cierres previos). Lo que
  // se teclea aquí es ADICIONAL — por eso nunca se pre-carga en el input.
  cont.innerHTML = `<p style="font-size:15px;font-weight:700;color:var(--sim-verde-dk);margin:8px 0 4px;">${tf("sold.alreadyToday", {n: totalHoy})}</p>` + conStock.map(p => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--linea,#D7E0E8);">
      <span style="font-size:15px;color:#0F1923;flex:1;">${escHtml(p.nombre)} <span style="color:#2C3E50;">(${tf("sold.inStock", {n: p.stockActual})})</span>${hoyMap[p.id] ? ` <span style="font-size:14px;font-weight:700;color:var(--sim-verde-dk);">· ${tf("sold.todayCount", {n: hoyMap[p.id]})}</span>` : ""}</span>
      <input type="number" min="0" max="${p.stockActual}" value="${previos[p.id] || 0}" data-cierre-prod="${escHtml(p.id)}" inputmode="numeric" style="width:76px;padding:8px;border:2px solid var(--azul-medio);border-radius:6px;text-align:center;">
    </div>`).join("");
  // Anti-dummy: si teclean mas que el stock, se recorta al maximo al salir
  // del campo (el endpoint valida igual, pero mejor avisar aqui mismo).
  cont.querySelectorAll("[data-cierre-prod]").forEach(i => i.addEventListener("change", () => {
    const max = Number(i.max), v = Number(i.value) || 0;
    if (v > max) i.value = max;
    if (v < 0) i.value = 0;
  }));
}
// Null-guards (microcirugia 2, 2026-07-07): si un markup futuro cambia un id,
// el script principal completo NO debe morir por un addEventListener sobre null.
const elCierreDia = document.getElementById("cierreDia");
if (elCierreDia) elCierreDia.addEventListener("toggle", function(){ if (this.open) cargarCierreLista(); });
// JFC 2026-09-02: lista de ventas editable dentro de Sold — carga al expandir.
const elVentasSold = document.getElementById("ventasSold");
if (elVentasSold) elVentasSold.addEventListener("toggle", function(){ if (this.open) cargarVentasSold(); });
// "+ Nuevo cliente" en Vender: navega a la vista de Clientes para registrar uno.
// El operador crea el cliente, vuelve a Vender y lo elige en el selector.
// Mini-modal inline "Nuevo cliente" desde Vender.
// NO navega a la vista Clientes: crea el cliente en contexto, lo auto-selecciona
// en el selector, y cierra. Seamless — el vendedor no pierde el hilo.
(function () {
  const btn = document.getElementById("btnNuevoCliente");
  if (!btn) return;

  // Crear el modal una sola vez y adjuntarlo al body.
  // Ajuste minimo para que intl-tel-input (ver abajo) ocupe el ancho completo
  // del label y no rompa el box-sizing del formulario. Sin esto, la
  // libreria pone su .iti como inline-block y desborda a la derecha.
  if (!document.getElementById("oc-iti-fix")) {
    var s = document.createElement("style");
    s.id = "oc-iti-fix";
    s.textContent = "#oc-nuevo-cli-modal .iti{display:block;width:100%;} #oc-nuevo-cli-modal .iti input[type=tel]{width:100%;box-sizing:border-box;}";
    document.head.appendChild(s);
  }
  const overlay = document.createElement("div");
  overlay.id = "oc-nuevo-cli-modal";
  overlay.style.cssText = "position:fixed;inset:0;z-index:9995;background:rgba(21,40,64,.82);display:none;align-items:flex-end;justify-content:center;";
  overlay.innerHTML = `
    <div style="background:var(--blanco-calido,#fbf5e8);width:100%;max-width:480px;border-radius:16px 16px 0 0;padding:20px 18px 28px;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
        <strong id="oc-ncli-titulo" style="font-family:var(--font-display);font-size:17px;color:var(--ink);flex:1;">${t("newcust.title")}</strong>
        <button id="oc-ncli-cerrar" style="font-size:13px;padding:6px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;background:var(--azul-medio,#2c4a68);color:#fbf5e8;cursor:pointer;">${t("newcust.close")}</button>
      </div>
      <label style="display:block;font-size:14px;font-weight:700;color:var(--ink);margin-bottom:8px;"><span id="oc-ncli-lbl-nombre">${t("newcust.name")}</span>
        <input id="oc-ncli-nombre" type="text" maxlength="80" autocomplete="off"
          style="display:block;width:100%;margin-top:4px;padding:9px 10px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;font-size:15px;box-sizing:border-box;background:#fff;">
      </label>
      <label style="display:block;font-size:14px;font-weight:700;color:var(--ink);margin-bottom:14px;"><span id="oc-ncli-lbl-tel">${t("newcust.phone")}</span>
        <input id="oc-ncli-tel" type="tel" maxlength="24" autocomplete="tel" inputmode="tel"
          style="display:block;width:100%;margin-top:4px;padding:9px 10px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;font-size:15px;box-sizing:border-box;background:#fff;">
      </label>
      <!-- EMAIL EN ALTA RAPIDA (JFC 2026-08-29): el modal de "+ New customer" del
           panel de venta era el unico punto de alta de cliente que NO pedia email
           (si lo pedian vista-clientes y la edicion ex-post-facto). Este es el
           punto mas usado (durante el checkout), asi que era el hueco real. -->
      <label style="display:block;font-size:14px;font-weight:700;color:var(--ink);margin-bottom:14px;"><span id="oc-ncli-lbl-email">${t("newcust.email")}</span>
        <input id="oc-ncli-email" type="email" inputmode="email" autocomplete="off" maxlength="120"
          data-i18n-attr="placeholder:newcust.emailPlaceholder" placeholder="Email (optional)"
          style="display:block;width:100%;margin-top:4px;padding:9px 10px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;font-size:15px;box-sizing:border-box;background:#fff;">
      </label>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px;">
        <label style="font-size:14px;"><input id="oc-ncli-cuenca" type="checkbox"> <span data-i18n="cust.cuenca">${t("cust.cuenca")}</span></label>
        <select id="oc-ncli-genero" aria-label="${t("cust.gender")}" data-i18n-attr="aria-label:cust.gender" style="padding:8px;border:2px solid var(--azul-medio);border-radius:6px;"><option value="unknown" data-i18n="cust.genderUnknown">${t("cust.genderUnknown")}</option><option value="male" data-i18n="cust.genderMale">${t("cust.genderMale")}</option><option value="female" data-i18n="cust.genderFemale">${t("cust.genderFemale")}</option></select>
      </div>
      <button id="oc-ncli-crear" style="width:100%;padding:11px 18px;border:2px solid var(--azul-medio,#2c4a68);border-radius:8px;background:var(--azul-medio,#2c4a68);color:#fbf5e8 !important;-webkit-text-fill-color:#fbf5e8 !important;font-size:15px;font-weight:700;cursor:pointer;">
        ${t("newcust.save")}
      </button>
      <p id="oc-ncli-msg" style="font-size:13px;margin:8px 0 0;font-weight:700;"></p>
    </div>`;
  document.body.appendChild(overlay);

  // ────────────────────────────────────────────────────────────────
  // WhatsApp/telefono world-class (JFC 2026-08-19): intl-tel-input,
  // libreria estandar MIT (jackocnr) para que un cliente de cualquier
  // pais entre su numero con bandera, prefijo y validacion propios de
  // ese pais. Cargada bajo demanda desde jsDelivr; si no carga (offline),
  // el input queda como <input type="tel"> plano y todo sigue funcionando.
  // La app no depende de la libreria: la usa si existe, no se rompe si no.
  var _iti = null;
  var _itiCargado = false;
  function cargarITIUnaVez() {
    if (_itiCargado) return Promise.resolve(!!window.intlTelInput);
    _itiCargado = true;
    return new Promise(function (resolve) {
      try {
        var css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "https://cdn.jsdelivr.net/npm/intl-tel-input@23.0.7/build/css/intlTelInput.min.css";
        document.head.appendChild(css);
        var js = document.createElement("script");
        js.src = "https://cdn.jsdelivr.net/npm/intl-tel-input@23.0.7/build/js/intlTelInputWithUtils.min.js";
        js.async = true;
        js.onload = function () { resolve(!!window.intlTelInput); };
        js.onerror = function () { resolve(false); };
        document.head.appendChild(js);
      } catch (_) { resolve(false); }
    });
  }
  function abrir() {
    document.getElementById("oc-ncli-nombre").value = "";
    document.getElementById("oc-ncli-cuenca").checked = false;
    document.getElementById("oc-ncli-genero").value = "unknown";
    var telEl = document.getElementById("oc-ncli-tel");
    if (_iti && _iti.setNumber) _iti.setNumber(""); else telEl.value = "";
    { const _e = document.getElementById("oc-ncli-email"); if (_e) _e.value = ""; }
    document.getElementById("oc-ncli-msg").textContent = "";
    overlay.style.display = "flex";
    setTimeout(function () { document.getElementById("oc-ncli-nombre").focus(); }, 60);
    // Inicializar el picker al primer abrir. Si el CDN no responde en 3s,
    // continuamos sin el (el input queda como tel plano).
    if (!_iti) {
      cargarITIUnaVez().then(function (ok) {
        if (!ok || !window.intlTelInput || _iti) return;
        /* B12 (JFC 2026-08-19): intl-tel-input reconstruye el DOM alrededor
           del input al inicializarse. Si el CDN tardaba y el usuario ya habia
           empezado a teclear el telefono, el numero se le borraba en la cara.
           Se guarda lo tecleado y se devuelve despues de inicializar. */
        var _tecleado = telEl.value || "";
        try {
          _iti = window.intlTelInput(telEl, {
            initialCountry: "auto",
            geoIpLookup: function (cb) {
              // No pedimos IP externa: fallback silencioso a US (mercado
              // primario de friendly-123). La lista completa de paises esta
              // disponible en el dropdown, el usuario escoge el suyo.
              cb("us");
            },
            preferredCountries: ["us", "ec", "mx", "co", "pe", "cl", "ar", "es"],
            separateDialCode: true
            /* B13: antes iba utilsScript:"". El bundle intlTelInputWithUtils
               ya trae utils dentro, y pasarle una ruta vacia hace que la
               libreria intente cargar la pagina actual como si fuera el
               script de utilidades. Se omite la opcion, que es la forma
               documentada de usar ese bundle. */
          });
          if (_tecleado) { try { _iti.setNumber(_tecleado); } catch (_) { telEl.value = _tecleado; } }
        } catch (_) { _iti = null; telEl.value = _tecleado; }
      });
    }
  }
  function cerrar() { overlay.style.display = "none"; }

  // JFC 2026-08-27: exponer el modal para reutilizarlo desde el panel de venta
  // (selector "abajo"). El callback se invoca con el cliente recien creado.
  window.ocAbrirNuevoCliente = abrir;
  window.ocCerrarNuevoCliente = cerrar;
  window._ocNuevoClienteCb = null;

  btn.addEventListener("click", abrir);
  document.getElementById("oc-ncli-cerrar").addEventListener("click", cerrar);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) cerrar(); });

  // Enter en nombre → foco a teléfono; Enter en teléfono → crear
  document.getElementById("oc-ncli-nombre").addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("oc-ncli-tel").focus(); });
  document.getElementById("oc-ncli-tel").addEventListener("keydown", (e) => { if (e.key === "Enter") { const _e = document.getElementById("oc-ncli-email"); if (_e) _e.focus(); else document.getElementById("oc-ncli-crear").click(); } });
  { const _emailEl = document.getElementById("oc-ncli-email"); if (_emailEl) _emailEl.addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("oc-ncli-crear").click(); }); }

  document.getElementById("oc-ncli-crear").addEventListener("click", async () => {
    const nombre = (document.getElementById("oc-ncli-nombre").value || "").trim();
    // Con intl-tel-input activo, tomamos el numero en formato E.164 (+593999...).
    // Sin la libreria, cae al valor crudo del input. Ambos casos son validos.
    let telefono = "";
    try {
      if (_iti && _iti.getNumber) {
        const raw = (document.getElementById("oc-ncli-tel").value || "").trim();
        telefono = raw ? (_iti.getNumber() || raw) : "";
      } else {
        telefono = (document.getElementById("oc-ncli-tel").value || "").trim();
      }
    } catch (_) {
      telefono = (document.getElementById("oc-ncli-tel").value || "").trim();
    }
    const email = (document.getElementById("oc-ncli-email") || {}).value || "";
    const msg = document.getElementById("oc-ncli-msg");
    if (!nombre) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = t("newcust.nameRequired"); return; }
    const btn2 = document.getElementById("oc-ncli-crear");
    btn2.disabled = true;
    try {
      const res = await fetch(`${API}/clientes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre, telefono, email: (email || "").trim(), resideCuenca:document.getElementById("oc-ncli-cuenca").checked, genero:document.getElementById("oc-ncli-genero").value }) });
      const r = await res.json();
      if (!res.ok) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = r.error || t("newcust.createError"); btn2.disabled = false; return; }
      // Agregar al selector y seleccionarlo automáticamente
      const sel = document.getElementById("ventaCliente");
      if (sel) {
        const opt = document.createElement("option");
        opt.value = r.id;
        opt.textContent = escHtml(r.nombre) + " (" + escHtml(r.codigo) + ")";
        sel.appendChild(opt);
        sel.value = r.id;
      }
      // JFC 2026-08-27: si el modal se abrio desde el panel de venta (selector
      // "abajo"), agregar el cliente ahi tambien y seleccionarlo.
      const selAbajo = document.getElementById("vi-cliente");
      if (selAbajo) {
        const opt2 = document.createElement("option");
        opt2.value = r.id;
        opt2.textContent = escHtml(r.nombre) + " (" + escHtml(r.codigo) + ")";
        selAbajo.appendChild(opt2);
        selAbajo.value = r.id;
      }
      if (window._ocNuevoClienteCb) { try { window._ocNuevoClienteCb(r); } catch (_) {} window._ocNuevoClienteCb = null; }
      try { window.OCReactivo && window.OCReactivo.emitir("clientes"); } catch (_) {} // túnel: aparece enseguida en el select de venta
      cerrar();
    } catch (_) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = t("newcust.networkError"); btn2.disabled = false; }
  });

  // Ambos idiomas (JFC 2026-08-25): el modal se arma una vez, asi que si el
  // usuario cambia de idioma despues hay que repintar sus textos fijos.
  window.addEventListener("oc-lang-change", function () {
    try {
      var set = function (id, k) { var el = document.getElementById(id); if (el) el.textContent = t(k); };
      set("oc-ncli-titulo", "newcust.title");
      set("oc-ncli-cerrar", "newcust.close");
      set("oc-ncli-lbl-nombre", "newcust.name");
      set("oc-ncli-lbl-tel", "newcust.phone");
      set("oc-ncli-lbl-email", "newcust.email");
      set("oc-ncli-crear", "newcust.save");
    } catch (_) {}
  });
})();

// ============================================================================
// SHOW CUSTOMERS EN VENDER (JFC 2026-08-27, bloque 1e)
// El boton negro "Show customers" abre un modal con los clientes que SI han
// comprado (agregados desde /api/ventas/todas), ordenados por compra mas
// reciente: nombre, codigo, telefono, numero de compras, total gastado y
// fecha de la ultima compra. Tocar una fila la selecciona en el selector de
// cliente de arriba y cierra — el vendedor no pierde el hilo. Solo lectura.
// ============================================================================
(function () {
  const btn = document.getElementById("btnShowCustomers");
  const overlay = document.createElement("div");
  overlay.id = "oc-showcli-modal";
  overlay.style.cssText = "position:fixed;inset:0;z-index:9996;background:rgba(21,40,64,.82);display:none;align-items:center;justify-content:center;";
  overlay.innerHTML = `
    <div style="background:var(--blanco-calido,#fbf5e8);width:100%;max-width:560px;max-height:86vh;border-radius:16px 16px 0 0;padding:20px 18px 24px;display:flex;flex-direction:column;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <strong id="oc-showcli-titulo" style="font-family:var(--font-display);font-size:17px;color:var(--ink);flex:1;"></strong>
        <button id="oc-showcli-imprimir" title="Print" style="font-size:14px;padding:6px 12px;border:2px solid #0F1923;border-radius:7px;background:#0F1923;color:#fff !important;-webkit-text-fill-color:#fff !important;cursor:pointer;">🖨️ Print</button>
        <button id="oc-showcli-cerrar" title="Close" aria-label="Close" style="width:36px;height:36px;font-size:20px;line-height:1;cursor:pointer;color:#0F1923;background:#FFFFFF;border:2px solid #0F1923;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;flex:0 0 auto;">✕</button>
      </div>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
        <label id="oc-showcli-filtro-label" for="oc-showcli-filtro" style="font-size:12px;font-weight:700;color:var(--ink-soft);white-space:nowrap;"></label>
        <select id="oc-showcli-filtro" style="flex:1;font-size:13px;padding:7px 8px;border:1px solid var(--linea,#D7E0E8);border-radius:7px;background:#fff;color:var(--ink);"></select>
      </div>
      <div id="oc-showcli-lista" style="overflow:auto;flex:1;min-height:0;"></div>
      <p id="oc-showcli-msg" style="font-size:13px;margin:8px 0 0;font-weight:700;"></p>
    </div>`;
  document.body.appendChild(overlay);
  const lista = document.getElementById("oc-showcli-lista");
  const msg = document.getElementById("oc-showcli-msg");
  const filtro = document.getElementById("oc-showcli-filtro");
  const tituloEl = document.getElementById("oc-showcli-titulo");
  const imprimirBtn = document.getElementById("oc-showcli-imprimir");
  const cerrarBtn = document.getElementById("oc-showcli-cerrar");

  let _ventas = [], _clientes = [], _filas = [], _cliPorNombre = {};

  function cerrar() { overlay.style.display = "none"; }
  cerrarBtn.addEventListener("click", cerrar);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) cerrar(); });

  function opcionesFiltro() {
    const prods = new Map(), evts = new Map();
    for (const v of _ventas) {
      if (v.productoNombre) prods.set(v.productoId, v.productoNombre);
      if (v.eventoNombre) evts.set(v.eventoNombre, v.eventoNombre);
    }
    const opts = [{ k: "__all__", label: t("sold.showCustomersAll") }];
    for (const [k, n] of prods) opts.push({ k: "p:" + k, label: n });
    for (const [k, n] of evts) opts.push({ k: "e:" + k, label: n });
    return opts;
  }

  function render() {
    const sel = filtro.value;
    _cliPorNombre = {};
    for (const c of _clientes) _cliPorNombre[c.nombre] = c;
    const porNombre = {};
    for (const v of _ventas) {
      if (!v.clienteNombre) continue;
      if (sel !== "__all__") {
        if (sel.indexOf("p:") === 0 && v.productoId !== sel.slice(2)) continue;
        if (sel.indexOf("e:") === 0 && v.eventoNombre !== sel.slice(2)) continue;
      }
      const k = v.clienteNombre;
      if (!porNombre[k]) porNombre[k] = { nombre: k, compras: 0, total: 0, ultima: 0 };
      porNombre[k].compras += Number(v.cantidad) || 0;
      porNombre[k].total += (Number(v.precioUnit) || 0) * (Number(v.cantidad) || 0);
      const d = new Date(v.fecha).getTime();
      if (d > porNombre[k].ultima) porNombre[k].ultima = d;
    }
    _filas = Object.values(porNombre).sort((a, b) => b.ultima - a.ultima);
    if (!_filas.length) {
      lista.innerHTML = `<p style="font-size:15px;color:var(--ink-soft);padding:8px 0;">${escHtml(t("sold.showCustomersEmpty"))}</p>`;
      return;
    }
    const selCliente = document.getElementById("ventaCliente");
    const fila = (f) => {
      const cli = _cliPorNombre[f.nombre];
      const fecha = f.ultima ? new Date(f.ultima).toLocaleDateString() : "—";
      const tel = cli && cli.telefono ? escHtml(window.OCCustomerProfile.whatsapp(cli.telefono)) : "";
      const codigo = cli && cli.codigo ? escHtml(cli.codigo) : "";
      const selBtn = cli ? `<button type="button" data-sel="${escHtml(cli.id)}" style="font-size:12px;font-weight:700;padding:5px 10px;border:2px solid #0F1923;border-radius:6px;background:#0F1923;color:#fff !important;-webkit-text-fill-color:#fff !important;cursor:pointer;white-space:nowrap;">${escHtml(t("sold.showCustomersSelect"))}</button>` : "";
      return `<div style="display:flex;align-items:center;gap:10px;padding:10px 4px;border-bottom:1px solid var(--linea,#D7E0E8);">
        <div style="flex:1;min-width:0;">
          <div style="font-size:15px;font-weight:700;color:var(--ink);">${escHtml(f.nombre)} ${codigo ? `<span style="font-weight:400;color:var(--ink-soft);font-size:12px;">(${codigo})</span>` : ""}</div>
          <div style="font-size:12px;color:var(--ink-soft);">${tel ? tel + " · " : ""}${f.compras} ${escHtml(t("sold.showCustomersColPurchases"))} · ${fmtMoney(f.total)} · ${escHtml(t("sold.showCustomersColLast"))} ${fecha}</div>
        </div>
        ${selBtn}
      </div>`;
    };
    lista.innerHTML = _filas.map(fila).join("");
    lista.querySelectorAll("button[data-sel]").forEach((b) => {
      b.addEventListener("click", () => {
        const cid = b.getAttribute("data-sel");
        // Se preselecciona para la venta (por si vuelve a Sold) Y se lleva a la
        // tarjeta del cliente (JFC 2026-09-02): SELECT antes no llevaba a ningún
        // lado. Navega a My customers, hace scroll a la tarjeta y la resalta.
        if (selCliente) { selCliente.value = cid; }
        cerrar();
        irATarjetaCliente(cid);
      });
    });
  }

  function pintarTitulo() {
    const sel = filtro.value;
    if (sel === "__all__") tituloEl.textContent = t("sold.showCustomersTitle");
    else if (sel.indexOf("p:") === 0) {
      const pid = sel.slice(2);
      const v = _ventas.find((x) => x.productoId === pid);
      tituloEl.textContent = t("sold.showCustomersForProduct").replace("{name}", (v && v.productoNombre) || filtro.selectedOptions[0]?.textContent || pid);
    }
    else if (sel.indexOf("e:") === 0) tituloEl.textContent = t("sold.showCustomersForEvent").replace("{name}", sel.slice(2));
  }

  async function abrir(opts) {
    opts = opts || {};
    overlay.style.display = "flex";
    lista.innerHTML = `<p style="font-size:14px;color:var(--ink-soft);">${escHtml(t("sold.showCustomersEmpty"))}...</p>`;
    msg.textContent = "";
    try { _ventas = await (await fetch(`${API}/ventas/todas`)).json(); } catch (_) {}
    try { _clientes = await (await fetch(`${API}/clientes`)).json(); } catch (_) {}
    if (!Array.isArray(_ventas)) _ventas = [];
    if (!Array.isArray(_clientes)) _clientes = [];
    const optsF = opcionesFiltro();
    filtro.innerHTML = optsF.map((o) => `<option value="${escHtml(o.k)}">${escHtml(o.label)}</option>`).join("");
    let presel = "__all__";
    if (opts.productoId) presel = "p:" + opts.productoId;
    else if (opts.eventoNombre) presel = "e:" + opts.eventoNombre;
    if (presel !== "__all__" && !optsF.some((o) => o.k === presel)) {
      // Belén (2026-09-23): un producto sin coincidencia (p. ej. ventas aún
      // sin sincronizar) jamás debe caer silenciosamente a "todos" y mostrar
      // compradores ajenos. Conservar el filtro solicitado da una lista vacía.
      const fallback = document.createElement("option");
      fallback.value = presel;
      fallback.textContent = opts.productoNombre || presel.slice(2);
      filtro.appendChild(fallback);
    }
    filtro.value = presel;
    pintarTitulo();
    render();
  }

  filtro.addEventListener("change", () => { pintarTitulo(); render(); });

  imprimirBtn.addEventListener("click", () => {
    const w = window.open("", "_blank", "width=640,height=800");
    if (!w) {
      if (window.ocAlert) window.ocAlert(t("common.allowPopup") || "Allow pop-ups to print this list.");
      return;
    }
    w.opener = null;
    const filasHtml = _filas.map((f) => {
      const cli = _cliPorNombre[f.nombre];
      const fecha = f.ultima ? new Date(f.ultima).toLocaleDateString() : "—";
      const tel = cli && cli.telefono ? escHtml(window.OCCustomerProfile.whatsapp(cli.telefono)) : "";
      return `<tr><td>${escHtml(f.nombre)}${tel ? "<br><small>" + tel + "</small>" : ""}</td><td>${f.compras}</td><td>${fmtMoney(f.total)}</td><td>${escHtml(fecha)}</td></tr>`;
    }).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(tituloEl.textContent)}</title><style>body{font-family:system-ui,sans-serif;padding:24px;color:#111}h1{font-size:18px;margin:0 0 4px}p.sub{color:#666;margin:0 0 16px;font-size:13px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #ddd}th{background:#f4f4f4}</style></head><body><h1>${escHtml(tituloEl.textContent)}</h1><p class="sub">${escHtml(new Date().toLocaleString())}</p><table><thead><tr><th>${escHtml(t("sold.showCustomersColName"))}</th><th>${escHtml(t("sold.showCustomersColPurchases"))}</th><th>${escHtml(t("sold.showCustomersColSpent"))}</th><th>${escHtml(t("sold.showCustomersColLast"))}</th></tr></thead><tbody>${filasHtml}</tbody></table><script>window.onload=function(){window.print()}<\/script></body></html>`);
    w.document.close();
  });

  if (btn) btn.addEventListener("click", () => abrir({}));

  window.abrirCompradores = abrir;

  window.addEventListener("oc-lang-change", function () {
    try {
      cerrarBtn.title = t("sold.showCustomersClose");
      cerrarBtn.setAttribute("aria-label", t("sold.showCustomersClose"));
      imprimirBtn.title = t("sold.showCustomersPrint");
      document.getElementById("oc-showcli-filtro-label").textContent = t("sold.showCustomersFilter");
      pintarTitulo();
      render();
    } catch (_) {}
  });
})();

// ============================================================================
// EVENTO ACTIVO EN VENDER (JFC 2026-08-25)
// Un evento se ELIGE una vez (pulldown de eventos ya vistos, o "+ Nuevo evento"
// y se escribe una sola vez). Queda como evento activo y cada venta se le suma
// sola: nunca se vuelve a pedir el nombre. Al lado, ver invitados y exportar
// CSV. Todo aditivo — mismo patron que el selector de cliente, sin reordenar
// nada. El backend ya acepta body.info.{nombreEvento,fechaEvento}.
// ============================================================================
let _eventoActivo = null, _eventoLectura=0;
try { const raw=localStorage.getItem("f123_evento_activo"); if(raw) _eventoActivo=JSON.parse(raw); } catch(_){}
function _eventoCuaderno(){return String(window.OCTienda?.cuadernoId?.()||"")}
function _eventoContexto(){return JSON.stringify([window.OC_AUTH_SESSION_EPOCH||0,window.OCAuth?.rolActual?.(),window.OCAuth?.usuarioActual?.()?.id,_eventoCuaderno()])}
function _claveEventoFila(r){return window.OCBusinessReadModel.eventKey(r,localStorage.getItem("f123_timezone")||Intl.DateTimeFormat().resolvedOptions().timeZone)}
function _eventoNuevo(nombre,fecha){
 const eventoId=crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
 return {nombre,fecha,eventoId,clave:"id:"+eventoId,cuaderno:_eventoCuaderno()};
}
function infoEventoActivo(){
 const e=_eventoActivo;
 if(!e||!e.nombre||!e.clave||e.cuaderno!==_eventoCuaderno())return undefined;
 return {nombreEvento:e.nombre,fechaEvento:e.fecha||"",eventoFechaSeleccionada:e.fecha||"",...(e.eventoId?{eventoId:e.eventoId}:{eventoClave:e.clave})};
}
function _guardarEventoActivo(){
 try{if(_eventoActivo&&_eventoActivo.nombre)localStorage.setItem("f123_evento_activo",JSON.stringify(_eventoActivo));else localStorage.removeItem("f123_evento_activo")}catch(_){}
}
function _refrescarEventoUI(){
 const activo=!!infoEventoActivo();
 const inv=document.getElementById("btnEventoInvitados"),exp=document.getElementById("btnEventoExport"),hint=document.getElementById("oc-evento-hint");
 if(inv)inv.style.display=activo?"":"none";
 if(exp)exp.style.display=activo?"":"none";
 if(hint)hint.style.display=activo?"":"none";
}
async function poblarSelectEventos(){
 const sel=document.getElementById("ventaEvento");if(!sel)return;
 const lectura=++_eventoLectura,contexto=_eventoContexto(),previo=_eventoActivo;
 let rows;
 try{const res=await fetch(`${API}/ventas/todas?proyeccion=destinos`);if(!res.ok)return;rows=await res.json()}catch(_){return}
 if(!Array.isArray(rows)||lectura!==_eventoLectura||contexto!==_eventoContexto()||previo!==_eventoActivo||document.getElementById("ventaEvento")!==sel)return;
 const mapa=new Map();
 for(const r of rows){
  const nombre=String(r.eventoNombre||"").trim(),clave=_claveEventoFila(r);
  if(nombre&&clave&&!mapa.has(clave))mapa.set(clave,{nombre,fecha:r.eventoFecha||"",eventoId:r.eventoId||null,clave,cuaderno:_eventoCuaderno()});
 }
 if(_eventoActivo){
  if(_eventoActivo.cuaderno&&_eventoActivo.cuaderno!==_eventoCuaderno())_eventoActivo=null;
  else if(!_eventoActivo.clave){
   const matches=[...mapa.values()].filter(e=>e.nombre===_eventoActivo.nombre&&(!_eventoActivo.fecha||e.fecha===_eventoActivo.fecha));
   if(matches.length===1)_eventoActivo=matches[0];
   else if(![...mapa.values()].some(e=>e.nombre===_eventoActivo.nombre)){
    _eventoActivo=_eventoNuevo(_eventoActivo.nombre,_eventoActivo.fecha||"");mapa.set(_eventoActivo.clave,_eventoActivo);
   }else _eventoActivo=null;
  }else if(mapa.has(_eventoActivo.clave))_eventoActivo=mapa.get(_eventoActivo.clave);
  else if(_eventoActivo.eventoId&&_eventoActivo.cuaderno===_eventoCuaderno())mapa.set(_eventoActivo.clave,_eventoActivo);
  else _eventoActivo=null;
  _guardarEventoActivo();
 }
 const eventos=[...mapa.values()].sort((a,b)=>a.nombre.localeCompare(b.nombre)||String(a.fecha).localeCompare(String(b.fecha))||a.clave.localeCompare(b.clave));
 const etiquetas=new Map(),label=e=>e.nombre+(e.fecha?" · "+String(e.fecha).slice(0,10):"");
 eventos.forEach(e=>etiquetas.set(label(e),(etiquetas.get(label(e))||0)+1));
 sel.innerHTML=`<option value="">${escHtml(t("sold.noEvent"))}</option>`+eventos.map(e=>`<option value="${escHtml(e.clave)}" data-nombre="${escHtml(e.nombre)}" data-fecha="${escHtml(e.fecha)}" data-id="${escHtml(e.eventoId||"")}">${escHtml(label(e)+(etiquetas.get(label(e))>1?" · "+e.clave.slice(-8):""))}</option>`).join("");
 sel.value=_eventoActivo?_eventoActivo.clave:"";
 _refrescarEventoUI();
}
async function _ventasDelEventoActivo(){
 const activo=_eventoActivo,contexto=_eventoContexto();
 if(!infoEventoActivo())return null;
 try{
  const res=await fetch(`${API}/ventas/todas`);if(!res.ok)return null;
  const rows=await res.json();
  if(!Array.isArray(rows)||activo!==_eventoActivo||contexto!==_eventoContexto())return null;
  return rows.filter(r=>_claveEventoFila(r)===activo.clave);
 }catch(_){return null}
}
async function mostrarInvitados() {
  const activo=_eventoActivo,contexto=_eventoContexto(),vigente=()=>activo===_eventoActivo&&contexto===_eventoContexto();
  const rows = await _ventasDelEventoActivo();
  if(!rows||!vigente())return;
  const g = new Map();
  rows.forEach((r) => {
    const nombre = ((r.clienteNombre || r.pagador || "").trim()) || t("guests.counter");
    const cur = g.get(nombre) || { qty: 0, spent: 0 };
    cur.qty += Number(r.cantidad) || 0;
    cur.spent += (Number(r.precioUnit) || 0) * (Number(r.cantidad) || 0);
    g.set(nombre, cur);
  });
  const filas = Array.from(g.entries()).sort((a, b) => b[1].spent - a[1].spent);
  const totQty = filas.reduce((a, f) => a + f[1].qty, 0);
  const totSpent = filas.reduce((a, f) => a + f[1].spent, 0);
  const cuerpo = filas.length
    ? `<table style="width:100%;border-collapse:collapse;font-size:14px;">
         <thead><tr style="text-align:left;border-bottom:2px solid var(--azul-suave,#dde5ec);">
           <th style="padding:6px 4px;">${escHtml(t("guests.colName"))}</th>
           <th style="padding:6px 4px;text-align:right;">${escHtml(t("guests.colQty"))}</th>
           <th style="padding:6px 4px;text-align:right;">${escHtml(t("guests.colSpent"))}</th></tr></thead>
         <tbody>${filas.map((f) => `<tr style="border-bottom:1px solid var(--azul-suave,#eef2f6);"><td style="padding:6px 4px;">${escHtml(f[0])}</td><td style="padding:6px 4px;text-align:right;">${f[1].qty}</td><td style="padding:6px 4px;text-align:right;">${fmtMoney(f[1].spent)}</td></tr>`).join("")}</tbody>
         <tfoot><tr style="border-top:2px solid var(--azul-suave,#dde5ec);font-weight:700;"><td style="padding:6px 4px;">${escHtml(t("guests.total"))}</td><td style="padding:6px 4px;text-align:right;">${totQty}</td><td style="padding:6px 4px;text-align:right;">${fmtMoney(totSpent)}</td></tr></tfoot>
       </table>`
    : `<p style="font-size:14px;color:var(--ink-soft);">${escHtml(t("guests.none"))}</p>`;
  // JFC 2026-09-02: cancelar una reservación de evento — reservas individuales
  // con botón Cancel booking (world's best practice): libera el cupo (revierte
  // el ticket al stock) y resta lo pagado (reembolso), todo al log. Solo
  // dueño/admin; bloqueado si la venta ya fue liquidada a un socio.
  const _rolInv = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
  const _puedeCancelar = _rolInv === "dueno" || _rolInv === "admin";
  const bookings = rows.slice().sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  const cuerpoBookings = (_puedeCancelar && bookings.length)
    ? `<div style="margin-top:18px;">
        <strong style="font-size:14px;color:var(--ink);">${escHtml(t("guests.bookings"))}</strong>
        <div style="margin-top:8px;">${bookings.map((r) => {
          const quien = escHtml((r.clienteNombre || r.pagador || "").trim() || t("guests.counter"));
          const monto = (Number(r.precioUnit) || 0) * (Number(r.cantidad) || 0);
          return `<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--azul-suave,#eef2f6);">
            <div style="flex:1;min-width:0;">
              <div style="font-size:14px;font-weight:700;">${quien} <span style="font-weight:400;color:var(--ink-soft);">×${r.cantidad}</span></div>
              <div style="font-size:12px;color:var(--ink-soft);">${escHtml(r.productoNombre || "")} · ${fmtMoney(monto)}</div>
            </div>
            ${r.liquidada
              ? `<span style="font-size:12px;color:var(--sim-verde-dk,#1a6e3c);font-weight:700;">${escHtml(t("guests.settled"))}</span>`
              : `<button class="oc-book-name oc-edit-btn" data-id="${escHtml(r.id)}" data-nombre="${escHtml((r.pagador || "").trim())}" title="${escHtml(t("guests.editBuyer"))}" style="padding:4px 8px;">✎</button>
                 <button class="oc-book-cancel" data-id="${escHtml(r.id)}" data-monto="${monto.toFixed(2)}"
                  style="font-size:12px;font-weight:700;padding:5px 10px;border:2px solid var(--rojo,#E8365D);border-radius:6px;background:transparent;color:var(--rojo-ink,#E8365D);cursor:pointer;">${escHtml(t("guests.cancelBooking"))}</button>`}
          </div>`;
        }).join("")}</div>
      </div>`
    : "";
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;z-index:9996;background:rgba(21,40,64,.82);display:flex;align-items:flex-end;justify-content:center;";
  const titulo = `${t("guests.titlePrefix")} — ${activo.nombre}${activo.fecha?" · "+activo.fecha:""}`;
  overlay.innerHTML = `<div style="background:var(--blanco-calido,#fbf5e8);width:100%;max-width:520px;border-radius:16px 16px 0 0;padding:20px 18px 28px;max-height:80vh;overflow:auto;">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
      <strong style="font-family:var(--font-display);font-size:17px;color:var(--ink);flex:1;">${escHtml(titulo)}</strong>
      ${_puedeCancelar ? `<button id="oc-inv-editar" class="oc-edit-btn oc-edit-btn--warn" title="${escHtml(t("guests.editEvent"))}">✎</button>` : ""}
      <button id="oc-inv-cerrar" style="font-size:13px;padding:6px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;background:var(--azul-medio,#2c4a68);color:#fbf5e8;cursor:pointer;">${escHtml(t("newcust.close"))}</button>
    </div>${cuerpo}${cuerpoBookings}</div>`;
  document.body.appendChild(overlay);
  const cerrar = () => { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); };
  overlay.querySelector("#oc-inv-cerrar").addEventListener("click", cerrar);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) cerrar(); });
  // #10 (JFC 2026-09-02): dueño/admin renombra el evento y cambia su fecha.
  const btnEvEdit = overlay.querySelector("#oc-inv-editar");
  if (btnEvEdit) btnEvEdit.addEventListener("click", async () => {
    if(!vigente()){cerrar();return}
    const nuevo = await ocPrompt(t("guests.newEventName"), activo.nombre || "");
    if (nuevo == null) return;
    const nombreNuevo = String(nuevo).trim();
    if (!nombreNuevo) { await ocAlert(t("guests.needEventName")); return; }
    let fechaNueva = activo.fecha || "";
    try { const f = await ocPrompt(t("guests.newEventDate"), fechaNueva); if (f != null) fechaNueva = String(f).trim(); } catch (_) {}
    if(!vigente()){cerrar();return}
    try {
      const res = await fetch(`${API}/eventos`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombreAnterior: activo.nombre, eventoClave:activo.clave, nombreNuevo, fechaNueva }) });
      const data = await res.json();
      if(!vigente()){cerrar();return}
      if (!res.ok) { await ocAlert(data.error || "Could not edit the event."); return; }
      _eventoActivo = {...activo,nombre:nombreNuevo,fecha:fechaNueva};
      _guardarEventoActivo();
      cerrar();
      if (typeof poblarSelectEventos === "function") poblarSelectEventos();
      mostrarInvitados();
    } catch (_) { await ocAlert("Could not reach the server."); }
  });
  // #10: editar el nombre del comprador de una reserva (dueño/admin).
  overlay.querySelectorAll(".oc-book-name").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-id");
      const actual = btn.getAttribute("data-nombre") || "";
      if(!vigente()){cerrar();return}
      const nuevo = await ocPrompt(t("guests.editBuyer") + ":", actual);
      if (nuevo == null) return;
      if(!vigente()){cerrar();return}
      try {
        const res = await fetch(`${API}/ventas/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ info: { nombrePagador: String(nuevo).trim() } }) });
        const data = await res.json();
        if (!res.ok) { await ocAlert(data.error || "Could not save."); return; }
        cerrar();
        mostrarInvitados();
      } catch (_) { await ocAlert("Could not reach the server."); }
    });
  });
  // Cancelar reservación: revierte el ticket (stock) y resta lo pagado, con log.
  overlay.querySelectorAll(".oc-book-cancel").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-id");
      const monto = btn.getAttribute("data-monto");
      if (!(await ocConfirm(tf("guests.cancelConfirm", { amount: fmtMoney(Number(monto)) })))) return;
      let motivo = "";
      try { motivo = (await ocPrompt(t("guests.cancelReason"))) || ""; } catch (_) {}
      if(!vigente()){cerrar();return}
      try {
        const res = await fetch(`${API}/ventas/${id}/cancelar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo }) });
        const data = await res.json();
        if (!res.ok) { await ocAlert(data.error || "Could not cancel the booking."); return; }
        cerrar();
        if (document.getElementById("gridVender")) cargarGridVender();
        mostrarInvitados();
      } catch (_) { await ocAlert("Could not reach the server."); }
    });
  });
}
async function exportarEventoCSV() {
  const activo=_eventoActivo,contexto=_eventoContexto();
  const rows = await _ventasDelEventoActivo();
  if(!rows||activo!==_eventoActivo||contexto!==_eventoContexto())return;
  if (!rows.length) { await ocAlert(t("guests.export.nothing")); return; }
  const head = ["Date", "Product", "SKU", "Qty", "Unit", "Total", "Customer", "Event", "EventDate"];
  const q = (s) => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
  const lineas = [head.map(q).join(",")].concat(rows.map((r) => [
    (r.fecha || "").slice(0, 10), r.productoNombre, r.sku, r.cantidad, r.precioUnit,
    ((Number(r.precioUnit) || 0) * (Number(r.cantidad) || 0)).toFixed(2),
    (r.clienteNombre || r.pagador || ""), r.eventoNombre, (r.eventoFecha || ""),
  ].map(q).join(",")));
  const csv = "﻿" + lineas.join("\r\n"); // BOM: Excel abre UTF-8 bien
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "event-" + String(_eventoActivo.nombre).replace(/[^\w.-]+/g, "_").slice(0, 60) + ".csv";
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
(function () {
  const sel = document.getElementById("ventaEvento");
  const btnNuevo = document.getElementById("btnNuevoEvento");
  const wrapNuevo = document.getElementById("oc-evento-nuevo");
  const inpNombre = document.getElementById("oc-evento-nombre");
  const inpFecha = document.getElementById("oc-evento-fecha");
  const btnFijar = document.getElementById("oc-evento-fijar");
  const btnInv = document.getElementById("btnEventoInvitados");
  const btnExp = document.getElementById("btnEventoExport");
  if (sel) sel.addEventListener("change", () => {
    const o = sel.selectedOptions[0];
    _eventoActivo = sel.value&&o?{nombre:o.dataset.nombre,fecha:o.dataset.fecha||"",eventoId:o.dataset.id||null,clave:sel.value,cuaderno:_eventoCuaderno()}:null;
    _guardarEventoActivo(); _refrescarEventoUI();
    if (wrapNuevo) wrapNuevo.style.display = "none";
  });
  if (btnNuevo) btnNuevo.addEventListener("click", () => {
    if (!wrapNuevo) return;
    wrapNuevo.style.display = wrapNuevo.style.display === "none" ? "" : "none";
    if (wrapNuevo.style.display !== "none" && inpNombre) setTimeout(() => inpNombre.focus(), 40);
  });
  if (btnFijar) btnFijar.addEventListener("click", async () => {
    const nombre = (inpNombre.value || "").trim();
    if (!nombre) { if (inpNombre) inpNombre.focus(); await ocAlert(t("sold.eventNameRequired")); return; }
    _eventoActivo = _eventoNuevo(nombre,inpFecha.value||"");
    _guardarEventoActivo();
    inpNombre.value = ""; inpFecha.value = "";
    if (wrapNuevo) wrapNuevo.style.display = "none";
    await poblarSelectEventos();
  });
  if (btnInv) btnInv.addEventListener("click", mostrarInvitados);
  if (btnExp) btnExp.addEventListener("click", exportarEventoCSV);
})();

const elBtnCierre = document.getElementById("btnAplicarCierre");
if (elBtnCierre) elBtnCierre.addEventListener("click", async () => {
  const items = [...document.querySelectorAll("[data-cierre-prod]")]
    .map(i => ({ productoId: i.dataset.cierreProd, cantidad: Number(i.value) || 0 }))
    .filter(i => i.cantidad > 0);
  const msgEl = document.getElementById("cierreMsg");
  if (!items.length) { msgEl.textContent = t("sold.noQty"); msgEl.style.color = "var(--sim-rojo-dk)"; return; }
  const totalCierre = items.reduce((a, i) => a + i.cantidad, 0);
  if (!(await ocConfirm(tf("sold.closeConfirm", {n: totalCierre})))) return;
  const res = await fetch(`${API}/ventas/cierre`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
  const r = await res.json();
  if (!res.ok) { msgEl.textContent = r.error; msgEl.style.color = "var(--sim-rojo-dk)"; return; }
  msgEl.textContent = tf("sold.closeApplied", {n: r.aplicadas}) + (r.errores.length ? tf("sold.closeIssues", {errors: r.errores.join(" · ")}) : "");
  msgEl.style.color = r.errores.length ? "var(--sim-naranja-dk)" : "var(--sim-verde-dk)";
  cargarCierreLista();
  cargarGridVender();
});

// ============================================================================
// CLIENTES + MATRICES (JFC 2026-07-07)
// - Estaciones RFM: colores Simon reutilizados (verde/amarillo/naranja/azul).
// - Matriz de estaciones (clientes) y matriz BCG (inventario): SOLO dueno.
// ============================================================================
const ESTACIONES = {
  verano:    { icono: "", titulo: "Summer — peak harvest",  bg: "var(--sim-amarillo-bg)", borde: "var(--sim-amarillo)", tinta: "#B8860B", frase: "Buy often and big. Treat them like gold." },
  primavera: { icono: "", titulo: "Spring — growing",       bg: "var(--sim-verde-bg)",    borde: "var(--sim-verde)",    tinta: "#009A5A", frase: "Just sprouting. One touch of attention and they come back." },
  otono:     { icono: "", titulo: "Autumn — cooling down",         bg: "var(--sim-naranja-bg)",  borde: "var(--sim-naranja)",  tinta: "#C05000", frase: "Were your best clients and haven't shown up in a while. Reach out today." },
  invierno:  { icono: "", titulo: "Winter — dormant",         bg: "var(--sim-azul-bg)",     borde: "var(--sim-azul)",     tinta: "#2E6278", frase: "No signs of life. One message might wake them up." },
};
// Etiqueta de comportamiento según trato × confiabilidad.
// Badges de comportamiento como chips HTML — sin emojis, legibles y serios.
// Cada cuadrante tiene color semántico Simon: verde=saludable, rojo=emergencia, naranja=urgente, azul=contable.
// svgStarR/svgHeartR (JFC 2026-08-06, unico sistema de calificar en TODAS las
// apps, portado tal cual de amigable-123): estrella=confiabilidad,
// corazon=trato, escala 1-5, llena u con contorno gris segun este "on".
function svgStarR(on, size) {
  size = size || 22;
  return `<svg width="${size}" height="${size}" viewBox="0 0 14 14" fill="${on ? "#E8A020" : "none"}" stroke="${on ? "#B8760A" : "#B9C4CE"}" stroke-width="1.1"><polygon points="7,1 8.8,5.3 13.4,5.7 10.1,8.6 11.1,13.1 7,10.6 2.9,13.1 3.9,8.6 0.6,5.7 5.2,5.3"/></svg>`;
}
function svgHeartR(on, size) {
  size = size || 22;
  return `<svg width="${size}" height="${size}" viewBox="0 0 14 14" fill="${on ? "#E0245E" : "none"}" stroke="${on ? "#A81745" : "#B9C4CE"}" stroke-width="1.1"><path d="M7 12.5 C3 9.5 1 7.3 1 4.8 C1 3 2.4 1.6 4.1 1.6 C5.3 1.6 6.4 2.3 7 3.4 C7.6 2.3 8.7 1.6 9.9 1.6 C11.6 1.6 13 3 13 4.8 C13 7.3 11 9.5 7 12.5 Z"/></svg>`;
}
// nivelEv: normaliza escala 1-5 -> -1/0/+1 para los badges. 4-5=positivo, 1-2=negativo.
function nivelEv(v) { return v >= 4 ? 1 : (v > 0 && v <= 2) ? -1 : 0; }
function badgeComportamiento(ev) {
  if (!ev) return "";
  const t = nivelEv(ev.trato), cv = nivelEv(ev.confiabilidad);
  if (t === 0 && cv === 0) return "";
  const svgStar = `<svg width="14" height="14" viewBox="0 0 14 14" fill="#E8A020" style="vertical-align:middle;"><polygon points="7,1 8.8,5.3 13.4,5.7 10.1,8.6 11.1,13.1 7,10.6 2.9,13.1 3.9,8.6 0.6,5.7 5.2,5.3"/></svg>`;
  const svgFlag = `<svg width="13" height="14" viewBox="0 0 13 14" fill="#C0392B" style="vertical-align:middle;"><rect x="1" y="0" width="1.5" height="14"/><polygon points="2.5,0 12,3 2.5,7"/></svg>`;
  const svgEye = `<svg width="16" height="11" viewBox="0 0 16 11" fill="none" stroke="#E86040" stroke-width="1.4" style="vertical-align:middle;"><ellipse cx="8" cy="5.5" rx="7" ry="4.5"/><circle cx="8" cy="5.5" r="2" fill="#E86040" stroke="none"/></svg>`;
  const svgCase = `<svg width="14" height="13" viewBox="0 0 14 13" fill="none" stroke="#2E6278" stroke-width="1.4" style="vertical-align:middle;"><rect x="1" y="4" width="12" height="8" rx="2"/><path d="M5 4V2.5A1.5 1.5 0 0 1 9 2.5V4"/></svg>`;
  const chip = (icon, txt, bg, color) =>
    `<span title="${txt}" style="display:inline-flex;align-items:center;gap:4px;margin-left:6px;padding:2px 7px;border-radius:20px;font-size:13px;font-weight:700;background:${bg};color:${color} !important;-webkit-text-fill-color:${color} !important;">${icon}${txt}</span>`;
  if (t === 1 && cv === 1)   return chip(svgStar,  "VIP",      "#FEF6E0", "#8A5A00");
  if (t === -1 && cv === -1) return chip(svgFlag,  "Alert",   "#FDECEA", "#C0392B");
  if (t === 1 && cv === -1)  return chip(svgEye,   "Watch",   "#FFF3EE", "#E86040");
  if (t === -1 && cv === 1)  return chip(svgCase,  "Difficult",  "#EBF4F9", "#2E6278");
  if (t === 1)   return chip(svgHeartR(true, 14),  "Good manner",  "#EDFAF4", "#006B3C");
  if (t === -1)  return chip(svgHeartR(false, 14), "Difficult manner","#FDECEA","#C0392B");
  if (cv === 1)  return chip(svgStarR(true, 14),   "Reliable",   "#EDFAF4", "#006B3C");
  if (cv === -1) return chip(svgStarR(false, 14),  "Caution",  "#FEF6E0", "#8A5A00");
  return "";
}

/* Rangos de edad y países para My customers (JFC 2026-09-02): pulldowns en la
   misma línea. Neutrales (sin PII sensible: rango, no fecha exacta). */
const OC_RANGOS_EDAD = ["", "18-24", "25-34", "35-44", "45-54", "55-64", "65+"];
const OC_PAISES = ["", "Ecuador", "United States", "Argentina", "Bolivia", "Brazil", "Canada", "Chile", "Colombia", "Costa Rica", "Cuba", "Dominican Republic", "El Salvador", "France", "Germany", "Guatemala", "Honduras", "Italy", "Mexico", "Nicaragua", "Panama", "Paraguay", "Peru", "Portugal", "Spain", "United Kingdom", "Uruguay", "Venezuela", "Other"];
function opcionesEdad(sel){ return OC_RANGOS_EDAD.map((r) => `<option value="${r}"${(sel || "") === r ? " selected" : ""}>${r || "Age range"}</option>`).join(""); }
function opcionesPais(sel){ return OC_PAISES.map((p) => `<option value="${escHtml(p)}"${(sel || "") === p ? " selected" : ""}>${p || "Country"}</option>`).join(""); }
function opcionesGenero(sel){ return ["unknown","male","female"].map(g => `<option value="${g}"${window.OCCustomerProfile.gender(sel)===g?" selected":""}>${window.OCCustomerProfile.genderLabel(g,localStorage.getItem("f123_lang")==="es")}</option>`).join(""); }
// Formatting is presentation-only: no migration or contact rewrite on load.
document.addEventListener("focusout",function(e){
  if(e.target && /^(cliTelefono|oc-ncli-tel|vi-newcli-tel|oc-edit-tel-.+)$/.test(e.target.id)) e.target.value=window.OCCustomerProfile.whatsapp(e.target.value);
});

function tarjetaCliente(c, esDueno){
  const ev = c.evaluacion || { trato: 0, confiabilidad: 0, historial: [] };
  /* "Han comprado" (2026-08-27, portado de amigable-123): un chip claro que
     dice si el cliente ha comprado o no, en vez de solo el número de compras.
     Verde = ha comprado; gris = aún no. Visible a dueño/admin. */
  const haComprado = (Number(c.frecuencia) || 0) > 0;
  const chipCompra = esDueno
    ? `<span title="${haComprado ? "Has bought" : "No purchases yet"}" style="display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:2px 8px;border-radius:4px;font-size:13px;font-weight:700;${haComprado ? "background:#EDFAF4;color:#006B3C !important;-webkit-text-fill-color:#006B3C !important;" : "background:#F4F7FA;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;"}">${haComprado ? "✓ Has bought" : "○ No purchases yet"}</span>`
    : "";
  const dato = esDueno
    ? `<div style="font-size:15px;color:#2C3E50;margin-top:3px;">${c.frecuencia} purchase(s) in 90 days · ${fmtMoney(c.monto)}${c.recencia != null ? ` · last ${c.recencia} day(s) ago` : " · no purchases yet"}</div>`
    : "";
  // Contacto + notas (2026-08-27, portado de amigable-123): el shared digital
  // notebook deja ver y editar el contacto y las notas del cliente. Privacidad
  // por rol: solo dueño/admin ven telefono/email/notas completos.
  const contactoPartes = [];
  if (esDueno && c.telefono) contactoPartes.push(`WhatsApp ${escHtml(window.OCCustomerProfile.whatsapp(c.telefono))}`);
  if (esDueno && c.email) contactoPartes.push(`✉ ${escHtml(c.email)}`);
  if (esDueno && c.rangoEdad) contactoPartes.push(escHtml(c.rangoEdad));
  if (esDueno && c.pais) contactoPartes.push(escHtml(c.pais));
  if (esDueno) contactoPartes.push(escHtml(t("cust.cuenca"))+": "+window.OCCustomerProfile.residentLabel(c.resideCuenca,localStorage.getItem("f123_lang")==="es"));
  if (esDueno) contactoPartes.push(escHtml(t("cust.gender"))+": "+window.OCCustomerProfile.genderLabel(c.genero,localStorage.getItem("f123_lang")==="es"));
  const lineaContacto = contactoPartes.length
    ? `<div style="font-size:14px;color:var(--ink-soft);margin-top:2px;">${contactoPartes.join(" · ")}</div>` : "";
  const lineaNotas = (esDueno && c.notas)
    ? `<div style="font-size:14px;color:var(--ink-soft);margin-top:2px;font-style:italic;">"${escHtml(c.notas)}"</div>` : "";
  // Lapicito para editar contacto/notas (2026-08-27): panel colapsable.
  const editKey = "cliedit-" + c.id;
  const panelEditAbierto = window.OCClienteEditOpen && window.OCClienteEditOpen.has(editKey);
  const btnEditar = `<button onclick="toggleEditarContacto('${editKey}')" class="oc-edit-btn" style="margin-top:8px;">✎ Edit contact / notes</button>`;
  // Borrar cliente (JFC 2026-08-27): solo dueño/admin. Borrado REAL, pero
  // siempre queda constancia en el registro de auditoría (mov "cliente-borrado").
  const btnBorrar = esDueno
    ? `<button onclick="borrarCliente(${argHtml(c.id)},${argHtml(c.nombre)})" title="Delete this customer permanently (kept in the audit log)"
        style="margin-top:8px;font-size:13px;padding:4px 12px;background:#FDECEA;border:1.5px solid #C0392B;border-radius:6px;color:#C0392B !important;-webkit-text-fill-color:#C0392B !important;cursor:pointer;">🗑 Delete</button>`
    : "";
  const panelEditar = `<div id="oc-${editKey}" style="display:${panelEditAbierto ? "flex" : "none"};gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;padding:8px 10px;background:var(--blanco-calido,#fbf5e8);border-radius:6px;">
      <input id="oc-edit-nombre-${c.id}" type="text" value="${escHtml(c.nombre || "")}" placeholder="Name" style="flex:1;min-width:140px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">
      ${esDueno ? `<input id="oc-edit-tel-${c.id}" type="tel" value="${escHtml(window.OCCustomerProfile.whatsapp(c.telefono))}" data-original="${escHtml(c.telefono || "")}" placeholder="WhatsApp" aria-label="WhatsApp" style="flex:1;min-width:120px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">
      <input id="oc-edit-email-${c.id}" type="email" value="${escHtml(c.email || "")}" placeholder="Email" style="flex:1;min-width:140px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">
      <input id="oc-edit-notas-${c.id}" type="text" value="${escHtml(c.notas || "")}" placeholder="Notes" style="flex:2;min-width:140px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">
      <select id="oc-edit-edad-${c.id}" title="Age range" style="flex:1;min-width:110px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">${opcionesEdad(c.rangoEdad)}</select>
      <select id="oc-edit-pais-${c.id}" title="Country" style="flex:1;min-width:120px;padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">${opcionesPais(c.pais)}</select>
      <label style="font-size:14px;"><input id="oc-edit-cuenca-${c.id}" type="checkbox" ${c.resideCuenca===true?"checked":""} data-known="${typeof c.resideCuenca==='boolean'}" onchange="this.dataset.touched='true';this.parentElement.querySelector('small').textContent=''"> ${escHtml(t("cust.cuenca"))}<small style="display:block;">${typeof c.resideCuenca==='boolean'?"":escHtml(t("cust.residencyUnknown"))}</small></label>
      <label style="font-size:14px;">${escHtml(t("cust.gender"))} <select id="oc-edit-genero-${c.id}" data-original="${window.OCCustomerProfile.gender(c.genero)}" style="padding:7px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;">${opcionesGenero(c.genero)}</select></label>` : ""}
      <button onclick="guardarContactoCliente(${argHtml(c.id)})" class="ir" style="font-size:13px;padding:6px 12px;">Save</button>
    </div>`;
  // Controles de evaluación: visibles a dueño y encargados (no en demo si no hay sesión).
  const puedeEvaluar = window.OCAuth && window.OCAuth.rolActual && (window.OCAuth.rolActual() === "dueno" || window.OCAuth.rolActual() === "empleado");
  // CALIFICADOR 1-5 (JFC 2026-08-06, portado tal cual de amigable-123 — es el
  // UNICO sistema de calificar en todas las apps, fin de manitos/upvotes/tri-
  // estado). Tap acumulativo: tocar N enciende 1..N; tocar el mismo N otra vez
  // limpia a 0. confiabilidad=estrella, trato=corazon.
  const filaRate = (campo, valor, iconoFn, titulo) => {
    let btns = "";
    for (let n = 1; n <= 5; n++) {
      btns += `<button class="oc-rate-btn" title="${titulo} ${n} of 5"
        onclick="evaluarCliente(${argHtml(c.id)},'${campo}',${n},this)">${iconoFn(n <= valor, 20)}</button>`;
    }
    return `<span class="oc-rate-row" data-valor="${valor}">${btns}</span>`;
  };
  const promEje = (campo) => {
    const vals = (ev.historial || []).map(h => Number(h[campo]) || 0).filter(v => v >= 1 && v <= 5);
    if (vals.length) return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1);
    const actual = Number(ev[campo]) || 0;
    return actual >= 1 ? actual.toFixed(1) : null;
  };
  // Campo hora del incidente — auto-rellena con la hora actual; va en el historial
  // para que el encargado pueda conciliar con cámaras/audios si hay un alegato.
  const ahoraHora = new Date().toTimeString().slice(0,5);
  const hayNegativo = nivelEv(ev.trato) === -1 || nivelEv(ev.confiabilidad) === -1;
  const campoHora = puedeEvaluar ? `
    <div id="oc-inc-wrap-${c.id}" style="display:${hayNegativo ? "flex" : "none"};align-items:center;gap:8px;margin-top:6px;padding:6px 10px;background:#FFF8F8;border:1px solid #FDDBD8;border-radius:7px;flex-wrap:wrap;">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#C0392B" stroke-width="1.4" style="flex-shrink:0;"><circle cx="7" cy="7" r="6"/><path d="M7 4v3l2 1.5"/></svg>
      <label style="font-size:13px;font-weight:700;color:#C0392B !important;-webkit-text-fill-color:#C0392B !important;">Incident time:</label>
      <input type="time" id="oc-inc-${c.id}" value="${ahoraHora}"
        style="padding:3px 8px;border:1.5px solid #E0B0AD;border-radius:5px;font-size:13px;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;background:#fff;">
      <span style="font-size:13px;color:var(--ink-soft,#2C3E50) !important;-webkit-text-fill-color:var(--ink-soft,#2C3E50) !important;">(for cross-reference with cameras / audio)</span>
    </div>` : "";
  const controles = puedeEvaluar ? `
    <div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px;align-items:center;">
      <span style="display:inline-flex;align-items:center;white-space:nowrap;">
        <span style="font-size:13px;font-weight:700;color:#2E6278;margin-right:4px;">Reliability:</span>
        ${filaRate("confiabilidad", ev.confiabilidad, svgStarR, "Reliability")}
      </span>
      <span style="display:inline-flex;align-items:center;white-space:nowrap;">
        <span style="font-size:13px;font-weight:700;color:#2E6278;margin-right:4px;">Manner:</span>
        ${filaRate("trato", ev.trato, svgHeartR, "Manner")}
      </span>
    </div>${campoHora}` : "";
  /* LISTA NEGRA DIRECTA (JFC 2026-09-26): antes el boton solo salia con estrellas Y
     corazones en rojo; ahora dueno/admin lo tienen siempre en la tarjeta. El backend
     tambien exige dueno/admin. */
  const btnDespedir = esDueno
    ? `<button type="button" style="margin-top:10px;min-height:44px;display:inline-flex;align-items:center;font-size:13px;padding:8px 14px;background:#FDECEA;border:1.5px solid #C0392B;border-radius:6px;color:#C0392B !important;-webkit-text-fill-color:#C0392B !important;cursor:pointer;"
        data-despedir-id="${c.id}" data-despedir-nombre="${escHtml(c.nombre)}"
        onclick="despedirCliente(this.dataset.despedirId, this.dataset.despedirNombre)">Fire client 🚪</button>` : "";
  // Cartera (fiado/abono) — Fase 1 del roadmap. El saldo se pide async
  // despues de pintar la tarjeta (ver cargarClientes) para no bloquear el
  // render con una lectura a IndexedDB; el placeholder queda vacio hasta ahi.
  // Alerta de saldo pendiente: activable/desactivable POR CLIENTE (no hay
  // penalidad ni recargo nunca — solo si se avisa o no). Default encendida.
  const alertaOn = window.AMG && window.AMG.Cartera ? window.AMG.Cartera.alertaActiva(c.id) : true;
  const toggleAlerta = esDueno ? `
    <label style="display:flex;align-items:center;gap:5px;font-size:13px;color:#2C3E50;margin-top:6px;cursor:pointer;">
      <input type="checkbox" ${alertaOn ? "checked" : ""} onchange="toggleAlertaCliente('${c.id}', this.checked)">
      Alert me if this client owes money
    </label>` : "";
  const carteraHtml = `
    <div id="cartera-${c.id}" data-cliente-nombre="${escHtml(c.nombre)}" style="margin-top:8px;"></div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;">
      <button type="button" style="min-height:44px;display:inline-flex;align-items:center;font-size:13px;padding:8px 14px;background:#FDECEA;border:1.5px solid #E8365D;border-radius:6px;color:#B8123C !important;-webkit-text-fill-color:#B8123C !important;cursor:pointer;"
        onclick="fiarCliente(${argHtml(c.id)},${argHtml(c.nombre)})">Record debt (fiado)</button>
      <button type="button" style="min-height:44px;display:inline-flex;align-items:center;font-size:13px;padding:8px 14px;background:#EDFAF4;border:1.5px solid #00C87A;border-radius:6px;color:#00704A !important;-webkit-text-fill-color:#00704A !important;cursor:pointer;"
        onclick="ocRegistrarCredito(${argHtml(c.id)},${argHtml(c.nombre)})">${t("cust.recordCredit")}</button>
    </div>${toggleAlerta}`;
  /* #8 (JFC 2026-09-10, claridad de Belén): "fiaron una copa y la app dice 2
     purchases; no hay forma clara de ver qué es qué". El número suelto no basta:
     se despliega el DETALLE — cada compra con fecha, producto×cantidad, monto y un
     chip claro (fiado / pagado / cortesía). Carga on-demand al abrir (ver el
     listener global oc-cli-compras más abajo). */
  const comprasBlock = esDueno ? `<details class="oc-cli-compras" style="margin-top:6px;">
    <summary style="cursor:pointer;font-size:14px;font-weight:700;color:var(--azul-medio,#2c4a68);">See purchases — what's on account (fiado) and what's paid</summary>
    <div class="oc-cli-compras-cont" data-cli-nombre="${escHtml(c.nombre || "")}" data-cli-id="${escHtml(c.id || "")}" style="margin-top:6px;">
      <span style="font-size:13px;color:var(--ink-soft);">Loading…</span>
    </div>
  </details>` : "";
  return `<div class="cliente-card" data-cliente-id="${escHtml(c.id)}" style="background:#FFFFFF;border:2px solid var(--linea,#D7E0E8);border-radius:10px;padding:10px 12px;margin:6px 0;">
    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:4px;">
      <strong style="font-size:16px;color:#0F1923;">${escHtml(c.nombre)}</strong>
      <span style="font-family:var(--font-mono);font-size:14px;color:#2E6278;margin-left:6px;">${escHtml(c.codigo)}</span>
      ${chipCompra}
      ${(promEje("confiabilidad") || promEje("trato")) ? `<span title="Average rating" style="display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:2px 8px;border-radius:4px;font-size:13px;font-weight:700;background:#F4F7FA;color:#1E4258;">${promEje("confiabilidad") ? `${svgStarR(true, 13)}${promEje("confiabilidad")}` : ""}${promEje("trato") ? `${svgHeartR(true, 13)}${promEje("trato")}` : ""}</span>` : ""}
      ${esDueno ? badgeComportamiento(ev) : ""}
    </div>
    ${dato}${comprasBlock}${lineaContacto}${lineaNotas}${controles}${bloqueIncidentes(c, esDueno)}${btnDespedir}${carteraHtml}
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px;">${btnEditar}${btnBorrar}</div>
    ${panelEditar}
  </div>`;
}
/* LAPICITO DE INCIDENTES (JFC 2026-09-26). Incidente = entrada del historial con
   estrellas o corazones en 1-2 (lo que lleva a la lista negra). Decision de JFC:
   se corrige FECHA, HORA y NOTA; nada mas, y solo dueno/admin (el backend lo exige
   tambien). El indice es la posicion en evaluacion.historial: no reordenar ese
   arreglo nunca, el PATCH /incidentes/:idx depende de ella. Tinta oscura y 14-15px:
   nada gris ni chico (regla de legibilidad de JFC). */
window.OCIncEditOpen = window.OCIncEditOpen || new Set();
function bloqueIncidentes(c, esDueno) {
  if (!esDueno) return "";
  const hist = (c.evaluacion && Array.isArray(c.evaluacion.historial)) ? c.evaluacion.historial : [];
  const esInc = (h) => { const t = Number(h.trato) || 0, r = Number(h.confiabilidad) || 0; return (t >= 1 && t <= 2) || (r >= 1 && r <= 2); };
  const filas = [];
  hist.forEach((h, i) => {
    if (!esInc(h)) return;
    const fecha = h.fechaIncidente || String(h.fecha || "").slice(0, 10);
    const key = c.id + ":" + i;
    const abierto = window.OCIncEditOpen.has(key);
    const califs = `${Number(h.confiabilidad) ? svgStarR(true, 13) + h.confiabilidad : ""} ${Number(h.trato) ? svgHeartR(true, 13) + h.trato : ""}`;
    filas.push(`<div style="border-top:1px solid #FDDBD8;padding:6px 0;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:14px;color:#0F1923;">
        <strong>${escHtml(fecha)}${h.horaIncidente ? " · " + escHtml(h.horaIncidente) : ""}</strong>
        <span style="display:inline-flex;align-items:center;gap:2px;">${califs}</span>
        <span>by ${escHtml(h.quien || "")}</span>
        <button class="oc-edit-btn" data-inc-key="${escHtml(key)}" onclick="toggleEditarIncidente(this.dataset.incKey)" title="Edit date, time and note">✎</button>
      </div>
      ${h.nota ? `<div style="font-size:14px;color:#0F1923;margin-top:2px;">"${escHtml(h.nota)}"</div>` : ""}
      ${abierto ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px;">
        <input type="date" id="oc-incf-${escHtml(key)}" value="${escHtml(fecha)}" aria-label="Incident date" style="padding:6px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;color:#0F1923;">
        <input type="time" id="oc-inch-${escHtml(key)}" value="${escHtml(h.horaIncidente || "")}" aria-label="Incident time" style="padding:6px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;color:#0F1923;">
        <input type="text" id="oc-incn-${escHtml(key)}" value="${escHtml(h.nota || "")}" maxlength="300" placeholder="Note" aria-label="Incident note" style="flex:1;min-width:160px;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;font-size:15px;color:#0F1923;">
        <button class="ir" style="font-size:13px;padding:6px 12px;" data-inc-cli="${escHtml(c.id)}" data-inc-idx="${i}" onclick="guardarIncidente(this.dataset.incCli, Number(this.dataset.incIdx))">Save</button>
      </div>` : ""}
    </div>`);
  });
  if (!filas.length) return "";
  return `<details style="margin-top:8px;background:#FFF8F8;border:1px solid #FDDBD8;border-radius:7px;padding:6px 10px;"${[...window.OCIncEditOpen].some((k) => k.startsWith(c.id + ":")) ? " open" : ""}>
    <summary style="cursor:pointer;font-size:14px;font-weight:700;color:#C0392B;">Incidents (${filas.length})</summary>${filas.join("")}</details>`;
}
function toggleEditarIncidente(key) {
  if (window.OCIncEditOpen.has(key)) window.OCIncEditOpen.delete(key);
  else window.OCIncEditOpen.add(key);
  cargarClientes();
}
async function guardarIncidente(clienteId, idx) {
  const key = clienteId + ":" + idx;
  const val = (p) => { const el = document.getElementById(p + key); return el ? el.value : undefined; };
  const body = { fechaIncidente: val("oc-incf-"), horaIncidente: val("oc-inch-"), nota: val("oc-incn-"),
    quien: (window.OCAuth && window.OCAuth.usuarioActual && window.OCAuth.usuarioActual().nombre) || "Sistema" };
  // Hora vacia = no se toca (el backend rechaza una hora invalida, no la borra).
  if (!body.horaIncidente) delete body.horaIncidente;
  try {
    const res = await fetch(`${API}/clientes/${clienteId}/incidentes/${idx}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) { const r = await res.json().catch(() => ({})); await ocAlert(r.error || "Could not save the incident."); return; }
    window.OCIncEditOpen.delete(key);
    cargarClientes();
  } catch (e) { console.error("Error editando incidente:", e); }
}
// Editar contacto/notas del cliente (2026-08-27, portado de amigable-123).
window.OCClienteEditOpen = window.OCClienteEditOpen || new Set();
function toggleEditarContacto(key) {
  if (window.OCClienteEditOpen.has(key)) window.OCClienteEditOpen.delete(key);
  else window.OCClienteEditOpen.add(key);
  cargarClientes();
}
async function guardarContactoCliente(id) {
  // Solo se manda lo que exista en el DOM (privacidad por rol): un encargado
  // no tiene telefono/email/notas, así que no se pisan con "".
  const nombreEl = document.getElementById(`oc-edit-nombre-${id}`);
  const telEl = document.getElementById(`oc-edit-tel-${id}`);
  const emailEl = document.getElementById(`oc-edit-email-${id}`);
  const notasEl = document.getElementById(`oc-edit-notas-${id}`);
  const edadEl = document.getElementById(`oc-edit-edad-${id}`);
  const paisEl = document.getElementById(`oc-edit-pais-${id}`);
  const body = {};
  if (nombreEl) body.nombre = nombreEl.value;
  if (telEl && telEl.value !== window.OCCustomerProfile.whatsapp(telEl.dataset.original)) body.telefono = telEl.value;
  if (emailEl) body.email = emailEl.value;
  if (notasEl) body.notas = notasEl.value;
  if (edadEl) body.rangoEdad = edadEl.value;
  if (paisEl) body.pais = paisEl.value;
  const cuencaEl=document.getElementById(`oc-edit-cuenca-${id}`), generoEl=document.getElementById(`oc-edit-genero-${id}`);
  if(cuencaEl && cuencaEl.dataset.touched==='true') body.resideCuenca=cuencaEl.checked;
  if(generoEl && generoEl.value!==generoEl.dataset.original) body.genero=generoEl.value;
  const res = await fetch(`${API}/clientes/${id}/contacto`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) { const r = await res.json().catch(() => ({})); const _msgC = r.error || (document.documentElement.lang === "es" ? "No se pudo guardar el contacto." : "Could not save the contact."); if (typeof ocAlert === "function") await ocAlert(_msgC); else alert(_msgC); return; }
  cargarClientes();
}
// Pinta el saldo derivado (nunca un numero guardado) en el placeholder de la
// tarjeta. Formato: "Owes $40.00" / "Credit $10.00" / sin nada si esta en 0.
function pintarCarterasVisibles(visibles) {
  const rol = window.OCAuth?.rolActual?.();
  if (!window.OC_DEMO || window.OC_PB_CONNECTED || (rol !== "dueno" && rol !== "admin")) {
    visibles.forEach(c => pintarSaldoCartera(c.id)); return;
  }
  const ids = [...new Set(visibles.map(c => String(c.id)))];
  for (let i = 0; i < ids.length; i += 32) {
    const lote = ids.slice(i,i+32), q = new URLSearchParams();
    lote.forEach(id=>q.append("id",id));
    const datos = fetch(API + "/clientes/carteras?" + q.toString()).then(async res => {
      if (!res.ok) throw Error("Balance batch unavailable");
      const body = await res.json();
      if (!Array.isArray(body.resultados)) throw Error("Balance batch unavailable");
      return new Map(body.resultados.map(r=>[String(r.id),r.info]));
    }).catch(()=>new Map());
    // The plan projection has its own single-snapshot API from H04.
    const planes = window.AMG?.PlanPagos?.estadosDePlanes;
    const estados = planes ? Promise.resolve().then(()=>planes(lote)).catch(()=>null) : null;
    lote.forEach((id,j)=>pintarSaldoCartera(id,datos.then(m=>m.get(id)),estados && estados.then(r=>r && r[j])));
  }
}
const consultarEstadoCuentaFiado = (() => {
'use strict';

// Read-only projection from the existing role-filtered Cartera response.
function statement(view) {
  if (view.puedeExportar !== true) return { status: 'restricted', reasonCode: 'F123_STMT_RESTRICTED' };
  if (view.historialEnConflicto || view.consumosEnRevision) return { status: 'ownership-conflict', reasonCode: 'F123_STMT_OWNERSHIP_CONFLICT' };
  if (view.saldoProvisional || view.conflictosAplicacion ||
      view.integridad?.ok !== true || !Array.isArray(view.historial))
    return { status: 'pending', reasonCode: view.saldoProvisional ? 'F123_STMT_PROVISIONAL' : view.conflictosAplicacion ? 'F123_STMT_ALLOC_CONFLICT' : 'F123_STMT_INTEGRITY_PENDING' };

  function cents(value) {
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * 100);
    return Number.isSafeInteger(rounded) && Math.abs(rounded / 100 - value) < 1e-8
      ? rounded : null;
  }

  // A reversal can sort before its payment. Reconcile both before printing.
  const byId = new Map();
  const reversed = new Set();
  for (const movement of view.historial) {
    if (!movement?.id || byId.has(movement.id)) return { status: 'pending', reasonCode: 'F123_STMT_DUPLICATE_ID' };
    byId.set(movement.id, movement);
  }
  for (const reversal of view.historial) {
    if (reversal.tipo !== 'reverso_abono') continue;
    const payment = byId.get(reversal.abonoId);
    const amount = cents(reversal.monto);
    if (payment?.tipo !== 'abono' || payment.revertido !== true || reversed.has(payment.id) ||
        !(amount > 0) || amount !== cents(payment.monto) ||
        amount !== cents(payment.sinAsignar) || amount !== cents(reversal.sinAsignar))
      return { status: 'pending', reasonCode: 'F123_STMT_REVERSAL_MISMATCH' };
    reversed.add(payment.id);
  }

  const totals = { charges: 0, payments: 0, chargesOpen: 0, unapplied: 0 };
  const rows = [];
  for (const movement of view.historial) {
    const { id, tipo, fecha, motivo } = movement;
    if (tipo === 'reverso_abono' || reversed.has(id)) {
      rows.push({ id, tipo, fecha, motivo, original: cents(movement.monto), amount: 0, applied: 0, remainder: 0 });
      continue;
    }
    if (movement.revertido) return { status: 'pending', reasonCode: 'F123_STMT_ORPHAN_REVERSED' };
    const charge = tipo === 'cargo';
    if (!charge && tipo !== 'abono') return { status: 'pending', reasonCode: 'F123_STMT_UNKNOWN_TYPE' };
    const amount = cents(movement.monto);
    const remainder = cents(charge ? movement.pendiente : movement.sinAsignar);
    if (amount === null || remainder === null || remainder < 0 || remainder > amount)
      return { status: 'pending', reasonCode: 'F123_STMT_AMOUNT_INVALID' };

    totals[charge ? 'charges' : 'payments'] += amount;
    totals[charge ? 'chargesOpen' : 'unapplied'] += remainder;
    rows.push({ id, tipo, fecha, motivo, amount, applied: amount - remainder, remainder });
  }

  const balance = cents(view.saldo);
  if (!Object.values(totals).every(Number.isSafeInteger) ||
      balance === null || balance !== totals.payments - totals.charges ||
      balance !== totals.unapplied - totals.chargesOpen) return { status: 'pending', reasonCode: 'F123_STMT_BALANCE_MISMATCH' };
  return { status: 'ready', rows, ...totals, due: Math.max(0, -balance), credit: Math.max(0, balance) };
}


'use strict';



function renderStatement(view, { customer, locale = 'es-EC', currency = 'USD' } = {}) {
  const model = statement(view);
  if (model.status !== 'ready') return model;

  const es = locale.startsWith('es');
  const t = es ? {
    reversed: 'Abono revertido', reversal: 'Reverso de abono',
    title: 'Estado de cuenta', cut: 'Al corte de este dispositivo', due: 'Saldo por cobrar', credit: 'Crédito a favor',
    open: 'Consumos por aplicar', unapplied: 'Abonos sin asignar', date: 'Fecha',
    movement: 'Movimiento', amount: 'Importe vigente', applied: 'Aplicado',
    remainder: 'Sin aplicar', charge: 'Consumo', payment: 'Abono', empty: 'Sin movimientos',
  } : {
    reversed: 'Reversed payment', reversal: 'Payment reversal',
    title: 'Account statement', cut: 'As of this device’s latest available records', due: 'Balance due', credit: 'Customer credit',
    open: 'Unpaid purchases', unapplied: 'Unallocated payments', date: 'Date',
    movement: 'Transaction', amount: 'Current amount', applied: 'Applied',
    remainder: 'Unallocated', charge: 'Purchase', payment: 'Payment', empty: 'No transactions',
  };
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'America/Guayaquil' });
  const html = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
  const formatMoney = cents => html(money.format(cents / 100));
  const totals = [[t.due, model.due], [t.credit, model.credit], [t.open, model.chargesOpen],
    [t.unapplied, model.unapplied]].map(([label, cents]) =>
    '<div><dt>' + label + '</dt><dd>' + formatMoney(cents) + '</dd></div>').join('');
  const rows = model.rows.map(row => {
    const when = new Date(row.fecha);
    const description = row.original
      ? (row.tipo === 'abono' ? t.reversed : t.reversal) + ' (' + formatMoney(row.original) + ')'
      : row.tipo === 'cargo' ? t.charge : t.payment;
    return '<tr' + (row.original ? ' class="rev"' : '') + '><td>' + (row.fecha > 0 && Number.isFinite(when.getTime()) ? html(date.format(when)) : '—') +
      '</td><th scope="row">' + description + (row.motivo ? ' · ' + html(row.motivo) : '') +
      '</th><td>' + formatMoney(row.amount) + '</td><td>' + formatMoney(row.applied) +
      '</td><td>' + formatMoney(row.remainder) + '</td></tr>';
  }).join('');
  const printBtn = es ? 'Imprimir / Guardar PDF' : 'Print / Save PDF';
  return { status: 'ready', html: '<!doctype html><html lang="' + html(locale) +
    '"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + t.title + '</title><style>' +
    'body{font:1rem system-ui,sans-serif;color:#172634;background:white;margin:1rem auto;padding:0 1rem;max-width:52rem}' +
    'dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:.75rem}dd{margin:.25rem 0;font-weight:700}' +
    '.scroll{overflow:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.45rem;border-bottom:1px solid #bcc4cc}' +
    'td:nth-child(n+3){white-space:nowrap;font-variant-numeric:tabular-nums;text-align:right}' +
    'tr.rev{color:#536575}tr.rev th{font-weight:500}' +
    '.no-print{margin:0 0 1rem}.no-print button{min-height:44px;padding:.6rem 1.1rem;border:0;border-radius:8px;background:#19354B;color:#fff;font:700 .95rem system-ui,sans-serif;cursor:pointer}' +
    '@media print{body{margin:0;padding:0;max-width:none}.no-print{display:none}.scroll{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}}' +
    '</style><main><div class="no-print"><button type="button" onclick="window.print()">' + printBtn + '</button></div><h1>' + t.title + '</h1><p>' + html(customer) + '</p><p>' + t.cut + '</p><dl>' + totals +
    '</dl><div class="scroll"><table><thead><tr>' + [t.date,t.movement,t.amount,t.applied,t.remainder]
      .map(label => '<th scope="col">' + label + '</th>').join('') + '</tr></thead><tbody>' +
    (rows || '<tr><td colspan="5">' + t.empty + '</td></tr>') + '</tbody></table></div></main></html>' };
}
async function fetchStatement({ customerId, customer, locale, currentScope, fetch }) {
  const scope = currentScope();
  if (!scope?.key || !['dueno', 'admin'].includes(scope.role)) return { status: 'restricted', reasonCode: 'F123_STMT_ROLE' };
  const stillAuthorized = () => {
    const current = currentScope();
    return current?.key === scope.key && current.role === scope.role;
  };
  const id = String(customerId);
  try {
    const response = await fetch('/api/clientes/carteras?' + new URLSearchParams({ id }), { cache: 'no-store' });
    if (!stillAuthorized()) return { status: 'restricted', reasonCode: 'F123_STMT_SCOPE_CHANGED' };
    if (!response.ok) return { status: response.status === 403 ? 'restricted' : 'pending', reasonCode: 'F123_STMT_HTTP_' + response.status };
    const { resultados } = await response.json();
    if (!stillAuthorized()) return { status: 'restricted', reasonCode: 'F123_STMT_SCOPE_CHANGED' };
    const info = resultados?.find(row => row.id === id)?.info;
    return info ? renderStatement(info, { customer, locale }) : { status: 'pending', reasonCode: 'F123_STMT_MISSING_ROW' };
  } catch (err) {
    try { console.warn('[consultarEstadoCuentaFiado]', err); } catch (_) {}
    return { status: stillAuthorized() ? 'pending' : 'restricted', reasonCode: 'F123_STMT_FETCH_ERR' };
  }
}


return fetchStatement;
})();
async function pintarSaldoCartera(clienteId, datoPrometido) {
  const el = document.getElementById(`cartera-${clienteId}`);
  if (!el) return;
  const scope = () => JSON.stringify([window.OC_AUTH_SESSION_EPOCH || 0, window.OCAuth?.rolActual?.(), window.OCAuth?.usuarioActual?.()?.id, window.OCTienda?.cuadernoId?.(), window.OCTienda?.licenciaActual?.()]);
  const lectura = el.__carteraLectura = (el.__carteraLectura || 0) + 1, contexto = scope();
  const vigente = () => document.getElementById("cartera-" + clienteId) === el && el.__carteraLectura === lectura && contexto === scope();
  try {
    let dato;
    if (datoPrometido !== undefined) dato = await datoPrometido;
    else {
      const response = await fetch(`${API}/clientes/${clienteId}/cartera`);
      if (!response.ok) throw new Error("Balance request failed");
      dato = await response.json();
    }
    const valor = dato && dato.saldo;
    if ((typeof valor !== "number" && !(typeof valor === "string" && valor.trim())) ||
        !Number.isFinite(Number(valor))) throw new Error("Balance unavailable");
    const info = { ...dato, saldo: Number(valor) };
    if (!vigente()) return false; // a late read cannot undo a payment repaint
    const es = window.OCI18n && window.OCI18n.locale && String(window.OCI18n.locale()).startsWith("es");
    const saldoProvisional = !!(info && info.saldoProvisional);
    const integridadPendiente = saldoProvisional || !!(info && info.integridad && !info.integridad.ok);
    const avisoIntegridad = integridadPendiente
      ? '<span style="display:inline-block;margin-left:8px;font-size:12px;color:#19354B;font-weight:600;">' + (es ? 'Saldo pendiente de verificar — ' : 'Balance pending verification — ') +
        escHtml((info.integridad && info.integridad.razon) || (saldoProvisional ? (es ? "identidad de pago en conflicto" : "payment identity conflict") : "sync incomplete")) + '</span>'
      : "";
    // HOTFIX 2026-10-02: an integrity warning is diagnostic, not a reason to hide
    // a debt already computed by /cartera or the owner's existing payment action.
    if (!info || (!info.saldo && !(Array.isArray(info.historial) && info.historial.length))) {
      el.innerHTML = integridadPendiente ? avisoIntegridad : "";
      return;
    }
    // JFC 2026-09-02: credit/abono (saldo a favor) = VERDE; debt/fiado (debe) = ROJO.
    // Paleta semáforo exacta: verde #00C87A, rojo #E8365D.
    const debe = info.saldo < 0;
    const color = debe ? "#E8365D" : (integridadPendiente ? "#19354B" : "#00704A");
    // BUG FIX (JFC 2026-09-02): esta línea se borró por accidente en v1.7.79, así
    // que `texto` quedaba indefinido → ReferenceError → el saldo NO se pintaba
    // (ni crédito a favor ni deuda). Restaurada.
    const texto = info.saldo === 0
      ? (integridadPendiente ? `${es ? 'Saldo registrado' : 'Recorded balance'} ${fmtMoney(0)}` : `${es ? 'Cuenta saldada · Pagado' : 'Account settled · Paid'} · ${fmtMoney(0)}`)
      : debe ? `${es ? "Deuda" : "Debt"} ${fmtMoney(-info.saldo)}`
      : (integridadPendiente ? `${es ? 'Saldo registrado' : 'Recorded balance'} ${fmtMoney(info.saldo)}` : `${es ? "Pagado · Saldo a favor" : "Paid · Credit balance"} ${fmtMoney(info.saldo)}`);
    // #3 (JFC 2026-09-02): fecha coherente con el idioma activo en toda la app.
    const fmtFechaLoc = (ymd) => { try { const p = ymd.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString((window.OCI18n && window.OCI18n.locale()) || "en-US"); } catch (_) { return ymd; } };
    // Ítems y expiración del crédito (abono): "el credit solo se puede gastar en
    // el mismo item" + "debe tener fecha de expiracion" (JFC 2026-09-02). Se
    // extrae de los motivos [for:...][exp:YYYY-MM-DD]. #9: se avisa "expires soon"
    // (ámbar) a ≤3 días, y al vencer se muestra EXPIRED y el monto se TACHA (no se
    // borra el dato — nunca romper datos).
    let restringido = "", expiradoTodo = false;
    if (info.saldo > 0 && Array.isArray(info.historial)) {
      const hoy = new Date().toLocaleDateString("en-CA");
      const abonos = info.historial.filter((h) => h.tipo === "abono" && !h.revertido);
      const partes = abonos.map((h) => {
        const mi = /\[for:([^\]]+)\]/.exec(h.motivo || "");
        const me = /\[exp:(\d{4}-\d{2}-\d{2})\]/.exec(h.motivo || "");
        return { item: mi ? mi[1].trim() : "", exp: me ? me[1] : "" };
      }).filter((p) => p.item);
      const items = [...new Set(partes.map((p) => p.item))];
      const exps = partes.map((p) => p.exp).filter(Boolean).sort();
      // #12: si dueño/admin extendió/acortó la expiración, ese override manda.
      const proxExp = _credExpOverride(clienteId) || exps[0] || "";
      const expirado = proxExp && proxExp <= hoy;
      expiradoTodo = expirado;
      // Días hasta la expiración más próxima (para el aviso ámbar).
      let diasRest = null;
      if (proxExp && !expirado) { const pe = proxExp.split("-").map(Number); diasRest = Math.round((new Date(pe[0], pe[1] - 1, pe[2]) - new Date(hoy.split("-").map(Number)[0], hoy.split("-").map(Number)[1] - 1, hoy.split("-").map(Number)[2])) / 86400000); }
      if (items.length) {
        restringido = ` <span style="font-size:12px;color:var(--ink-soft);font-weight:400;">— ${es ? "solo para" : "only for"}: ${escHtml(items.join(", "))}</span>`;
        if (proxExp) {
          if (expirado) {
            restringido += ` <span style="font-size:12px;font-weight:700;color:#B8123C;">${es ? "VENCIDO" : "EXPIRED"} (${escHtml(fmtFechaLoc(proxExp))})</span>`;
          } else if (diasRest != null && diasRest <= 3) {
            restringido += ` <span style="font-size:12px;font-weight:700;color:#F97316;">${es ? "vence pronto" : "expires soon"} (${escHtml(fmtFechaLoc(proxExp))})</span>`;
          } else {
            restringido += ` <span style="font-size:12px;color:var(--ink-soft);font-weight:400;">— ${es ? "vence" : "expires"} ${escHtml(fmtFechaLoc(proxExp))}</span>`;
          }
          // #12: lapicito NARANJA de precaución para dueño/admin — cambia la expiración.
          const _rolC = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
          if (_rolC === "dueno" || _rolC === "admin") {
            restringido += ` <button type="button" class="oc-edit-btn oc-edit-btn--warn" title="Change expiration" onclick="editarExpiracionCredito(${argHtml(clienteId)})" style="padding:2px 7px;font-size:12px;">✎</button>`;
          }
        }
      }
    }
    const alertaOn = window.AMG && window.AMG.Cartera ? window.AMG.Cartera.alertaActiva(clienteId) : true;
    const badge = (debe && alertaOn)
      ? `<span style="margin-left:6px;font-size:13px;font-weight:700;background:#E8365D;color:#fff !important;-webkit-text-fill-color:#fff !important;padding:2px 8px;border-radius:20px;">${es ? "pendiente" : "pending"}</span>`
      : "";
    // JFC 2026-09-02: cuando el cliente DEBE, se ofrece "Record a payment" (el modal
    // de plan-pagos, que abona a la deuda). Así ese flujo sigue vivo aunque el botón
    // "Record credit (abono)" ahora abra el modal de crédito a favor (item+expiración).
    const btnPagar = debe
      ? ` <button type="button" onclick="ocPagarDeuda(${argHtml(clienteId)})" class="oc-edit-btn" style="padding:2px 9px;">${t("cust.recordPayment")}</button>`
      : "";
    // #9: crédito totalmente expirado → monto tachado (el dato NO se borra).
    const deco = expiradoTodo ? "text-decoration:line-through;opacity:.7;" : "";
    // Belén (2026-09-23): la suma de compras fiadas NO es el saldo. Cargos
    // manuales y pagos también cuentan; mostrar el libro que explica el neto,
    // sin alterar ni recalcular ningún hecho monetario guardado.
    const movimientos = Array.isArray(info.historial) ? info.historial : [];
    const cargos = movimientos.filter((m) => m.tipo === "cargo").reduce((n, m) => n + Math.round((Number(m.monto) || 0) * 100), 0) / 100;
    const abonos = movimientos.filter((m) => m.tipo === "abono" && !m.revertido).reduce((n, m) => n + Math.round((Number(m.monto) || 0) * 100), 0) / 100;
    const desglose = debe
      ? `${es ? "Cargos" : "Charges"} ${fmtMoney(cargos)} − ${es ? "pagos/créditos" : "payments/credits"} ${fmtMoney(abonos)} = ${es ? "deuda" : "amount owed"} ${fmtMoney(-info.saldo)}`
      : `${es ? "Pagos/créditos" : "Payments/credits"} ${fmtMoney(abonos)} − ${es ? "cargos" : "charges"} ${fmtMoney(cargos)} = ${info.saldo === 0 ? (es ? 'saldo' : 'balance') : (es ? "crédito" : "credit")} ${fmtMoney(info.saldo)}`;
    const detalle = movimientos.length ? `<details style="margin-top:6px;font-size:13px;color:#19354B;">
      <summary style="cursor:pointer;font-weight:700;">${es ? "Ver cargos y pagos que forman este saldo" : "See charges and payments behind this balance"}</summary>
      <div style="margin:5px 0;font-weight:700;">${desglose}</div>
      ${movimientos.map((m, indice) => {
        const esRev = m.tipo === "reverso_abono" || m.revertido === true;
        const etiquetaDef = m.tipo === "cargo" ? (es ? "Cargo" : "Charge") : m.tipo === "reverso_abono" ? (es ? "Reverso de abono" : "Payment reversal") : m.revertido ? (es ? "Abono revertido" : "Reversed payment") : (es ? "Pago/crédito" : "Payment/credit");
        const importeTxt = esRev ? `${fmtMoney(0)} (${fmtMoney(m.monto)})` : `${m.tipo === "cargo" ? "−" : "+"}${fmtMoney(m.monto)}`;
        const puedeRevertir = !integridadPendiente && info.integridad?.ok && !info.conflictosAplicacion &&
          m.tipo === "abono" && !m.revertido && m.id && m.monto > 0 && ["efectivo", "transferencia", "tarjeta"].includes(m.metodoPago) &&
          ["dueno","admin"].includes(window.OCAuth?.rolActual?.()) && window.AMG?.PlanPagosUI?.modalReverso;
        const accion = puedeRevertir ? `<br><button type="button" class="oc-edit-btn" style="min-height:44px" data-revertir-abono="${indice}">${es?"Revertir abono":"Reverse payment"}</button>` : "";
        return `<div style="display:flex;justify-content:space-between;gap:8px;border-top:1px solid #D7E0E8;padding:5px 0;${esRev ? 'color:#536575;' : ''}">
        <span style="overflow-wrap:anywhere;">${escHtml(m.motivo || etiquetaDef)}${esRev && m.motivo ? ' · ' + escHtml(etiquetaDef) : ''}${typeof _estadoConsumoCartera === "function" ? _estadoConsumoCartera(m, es) : ""}${_accionesVinculoCartera(m, clienteId)}${m.fecha ? `<br><span style="font-size:12px;color:#19354B;">${escHtml(new Date(m.fecha).toLocaleString(es ? 'es' : 'en'))}${m.quien ? ' · ' + escHtml(m.quien) : ''}</span>` : ''}${accion}</span>
        <strong style="white-space:nowrap;${esRev ? 'text-decoration:line-through;' : ''}">${importeTxt}</strong>
      </div>`;
      }).join("")}</details>` : "";
    const avisoAsignacion = Number(info.conflictosAplicacion) > 0
      ? ` <span role="alert" style="display:block;color:#B0183E;font-size:12px;font-weight:700;">${es ? "Hay asignaciones de pagos que requieren revisión entre aparatos; los pagos originales se conservan." : "Some purchase allocations need cross-device review; original payments are preserved."}</span>`
      : "";
    el.innerHTML = `<span style="font-size:14px;font-weight:700;color:${color} !important;-webkit-text-fill-color:${color} !important;${deco}">${texto}</span>${restringido}${badge}${btnPagar}${avisoIntegridad}${avisoAsignacion}${detalle}`;
    if (["dueno", "admin"].includes(window.OCAuth?.rolActual?.()) && movimientos.length) {
      if (el.querySelectorAll) el.querySelectorAll("[data-revertir-abono]").forEach(btn => {
        const pago = movimientos[Number(btn.dataset.revertirAbono)];
        btn.onclick = () => window.AMG.PlanPagosUI.modalReverso(clienteId, el.dataset.clienteNombre, pago, vigente, async (info, mensaje) => {
          await pintarSaldoCartera(clienteId, info);
          if (contexto !== scope() || !el.isConnected) return;
          const resultado = document.createElement("p");
          resultado.style.cssText = "color:#19354B;font-size:15px;font-weight:700;";
          resultado.textContent = mensaje;
          el.prepend(resultado);
          const detalle = el.querySelector("details");
          if (detalle) { detalle.open = true; detalle.querySelector("summary")?.focus(); }
          return true;
        });
      });
      const button = document.createElement("button");
      button.type = "button";
      button.className = "oc-edit-btn";
      const labelStmt = es ? "Estado de cuenta" : "Account statement";
      button.textContent = labelStmt;
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.style.cssText = "display:inline-block;margin-left:8px;font-size:12px;font-weight:700;color:#B0183E;";
      button.onclick = async () => {
        if (!vigente()) return;
        status.textContent = "";
        const popup = window.open("", "_blank");
        if (!popup) {
          status.textContent = es ? "Permite la ventana de impresión y vuelve a intentar." : "Allow the print window and try again.";
          return;
        }
        popup.opener = null;
        try {
          popup.document.open();
          popup.document.write('<!doctype html><meta charset="utf-8"><p style="font:1rem system-ui,sans-serif;padding:1.5rem;color:#19354B">' +
            (es ? 'Preparando estado de cuenta…' : 'Preparing account statement…') + '</p>');
          popup.document.close();
        } catch (_) {}
        let printed = false;
        button.disabled = true;
        button.textContent = es ? "Generando…" : "Preparing…";
        try {
          const result = await consultarEstadoCuentaFiado({
            customerId: clienteId,
            customer: el.dataset.clienteNombre || clienteId,
            locale: es ? "es-EC" : "en-US",
            currentScope: () => vigente() ? { key: scope(), role: window.OCAuth?.rolActual?.() } : null,
            fetch: (url, opts) => window.fetch(url, opts),
          });
          if (!vigente() || popup.closed) return;
          if (result.status !== "ready") {
            if (result.reasonCode) try { console.warn("[estadoCuenta]", result.reasonCode); } catch (_) {}
            status.textContent = result.status === "ownership-conflict"
              ? (es ? "Un consumo figura a nombre de otro cliente. Comprueba el cliente de la venta en Vendido antes de emitir el estado de cuenta."
                    : "A purchase is linked to another customer. Check the customer on the sale in Sold before issuing the statement.")
              : result.status === "restricted"
              ? (es ? "Solo dueño o administrador puede emitir estados de cuenta."
                    : "Only owner or admin can issue account statements.")
              : (es ? "No se pudo confirmar el saldo. Vuelve a intentar."
                    : "The balance could not be verified. Try again.");
            return;
          }
          popup.document.open();
          popup.document.write(result.html);
          popup.document.close();
          popup.focus();
          popup.print();
          printed = true;
          return;
        } finally {
          button.disabled = false;
          button.textContent = labelStmt;
          if (!printed && !popup.closed) popup.close();
        }
      };
      el.append(button, status);
    }
  } catch (e) {
    if (!vigente()) return false;
    console.error("[pintarSaldoCartera]", e);
    el.innerHTML = '<span role="status" style="color:#B0183E;font-weight:700;">' +
      (window.OCI18n && String(window.OCI18n.locale()).startsWith('es') ? 'No se pudo consultar el saldo. No vuelvas a registrar el pago sin revisar su historial.' : 'Could not check the balance. Review the payment history before recording it again.') + '</span>';
    return false;
  }
}
/* Claude 2026-10-07 — LA DEUDA DE UNA VENTA FIADA SIGUE A LA VENTA.
   Un cargo ligado a su venta muestra el valor ACTUAL de la venta (corregir el precio en Sold corrige la
   deuda). Un cargo antiguo sin venta puede ligarlo a mano SOLO dueno/admin (boton visible solo si hay
   ventas fiadas candidatas del mismo cliente). Todo texto nuevo usa claves cust.link* con valor
   "[TEXT PENDING JFC]" hasta que JFC dicte la redaccion: NO inventar textos aqui. */
function _accionesVinculoCartera(m, clienteId) {
  if (m.tipo !== "cargo") return "";
  const rol = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
  const dueno = rol === "dueno" || rol === "admin";
  let out = "";
  if (m.ventaId) {
    // Valor original tachado solo si cambio al seguir a su venta (dato, no texto nuevo).
    const cambio = Number(m.montoOriginal) !== Number(m.monto);
    out += ` <span style="font-size:12px;font-weight:700;color:#19354B;">${escHtml(t("cust.linkFollows"))}${cambio ? ` <s>${fmtMoney(m.montoOriginal)}</s>` : ""}</span>`;
    if (dueno && m.vinculoManual) {
      out += ` <button type="button" class="oc-edit-btn" data-ui="cartera.unlink" onclick="ocDesvincularCargo(${argHtml(clienteId)},${argHtml(String(m.id))})" style="padding:2px 9px;font-size:12px;">${escHtml(t("cust.unlinkSale"))}</button>`;
    }
  } else if (dueno && Number(m.vinculables) > 0) {
    out += ` <button type="button" class="oc-edit-btn" data-ui="cartera.link" onclick="ocVincularCargo(${argHtml(clienteId)},${argHtml(String(m.id))})" style="padding:2px 9px;font-size:12px;">${escHtml(t("cust.linkSale"))}</button>`;
  }
  return out;
}
function _textoSaldoCartera(saldo) {
  const es = window.OCI18n && window.OCI18n.locale && String(window.OCI18n.locale()).startsWith("es") /* v460: locale() da "es-US", no "es" (JFC aprobó arreglarlo en Clientes) */;
  if (saldo < 0) return `${es ? "Deuda" : "Debt"} ${fmtMoney(-saldo)}`;
  if (saldo > 0) return `${es ? "Crédito" : "Credit"} ${fmtMoney(saldo)}`;
  return fmtMoney(0);
}
function _refrescarTrasVinculo(clienteId, vista) {
  try { if (typeof _deudaDe === "function") _saldoDeuda[clienteId] = _deudaDe(vista); } catch (_) {}
  pintarSaldoCartera(clienteId);
}
async function ocVincularCargo(clienteId, cargoId) {
  const contexto = () => JSON.stringify([window.OC_AUTH_SESSION_EPOCH || 0, window.OCTienda?.cuadernoId?.(), window.OCAuth?.rolActual?.(), window.OCAuth?.usuarioActual?.()?.id]);
  const inicio = contexto(), url = `${API}/clientes/${clienteId}/cartera/${encodeURIComponent(cargoId)}/opciones?preview=`;
  let res, r;
  try { res = await fetch(url); r = await res.json(); }
  catch (_) { if (inicio === contexto()) await ocAlert(t("cust.linkNone")); return false; }
  if (inicio !== contexto()) return false;
  if (!res.ok || !r.opciones || !r.opciones.length) { await ocAlert(r.error || t("cust.linkNone")); return false; }
  return new Promise((resolve) => {
    if (_ocModalResolve) { _ocModalResolve(null); _ocModalResolve = null; }
    const resolverVinculo = () => resolve(false);
    _ocModalResolve = resolverVinculo;
    const overlay = document.getElementById("oc-modal-overlay");
    const msgEl = document.getElementById("oc-modal-msg");
    const botonesEl = document.getElementById("oc-modal-botones");
    const opts = r.opciones.map((o, i) => {
      const f = o.fecha ? new Date(o.fecha).toLocaleDateString((window.OCI18n && window.OCI18n.locale()) || "en-US") : "";
      return `<option value="${escHtml(o.ventaId)}">${escHtml((o.producto || "") + " · " + fmtMoney(o.valorActual) + (f ? " · " + f : ""))}</option>`;
    }).join("");
    msgEl.innerHTML = `<span style="font-weight:700;">${escHtml(t("cust.linkSale"))}</span>
      <div style="margin-top:8px;font-weight:700;">${escHtml(t("cust.linkOriginal"))}: ${fmtMoney(r.cargo.monto)}${r.cargo.motivo ? " — " + escHtml(r.cargo.motivo) : ""}</div>
      <select id="oc-vinc-sel" style="margin-top:8px;width:100%;padding:8px 10px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;font-size:15px;box-sizing:border-box;">${opts}</select>
      <div id="oc-vinc-prev" style="margin-top:8px;font-weight:700;"></div>`;
    const sel = document.getElementById("oc-vinc-sel");
    const prev = document.getElementById("oc-vinc-prev");
    let revisionPrev = 0, verificada = "";
    const vigente = () => _ocModalResolve === resolverVinculo && sel.isConnected && inicio === contexto();
    const pintarPrev = async (inicial) => {
      const revision = ++revisionPrev, elegido = sel.value;
      if (!vigente()) return;
      verificada = ""; ok.disabled = true;
      let o = inicial ? r.opciones.find(x => String(x.ventaId) === elegido) : null;
      if (!o || !Number.isFinite(o.saldoDespues)) {
        prev.textContent = "…";
        try {
          const rr = await fetch(url + encodeURIComponent(elegido));
          if (!rr.ok) throw new Error("Preview unavailable");
          const nuevo = await rr.json();
          o = (nuevo.opciones || []).find(x => String(x.ventaId) === elegido);
        } catch (_) { o = null; }
      }
      if (!vigente() || revision !== revisionPrev || sel.value !== elegido) return;
      if (!o || !Number.isFinite(o.saldoAntes) || !Number.isFinite(o.saldoDespues)) {
        prev.textContent = t("cust.linkNone"); return;
      }
      prev.textContent = `${t("cust.linkBefore")}: ${_textoSaldoCartera(o.saldoAntes)}  →  ${t("cust.linkAfter")}: ${_textoSaldoCartera(o.saldoDespues)}`;
      verificada = elegido; ok.disabled = false;
    };
    botonesEl.innerHTML = "";
    const cancel = document.createElement("button");
    cancel.textContent = t("common.cancel");
    cancel.addEventListener("click", () => { overlay.style.display = "none"; _ocModalResolve = null; resolve(false); });
    const ok = document.createElement("button");
    ok.textContent = t("common.accept");
    ok.setAttribute("data-ui", "cartera.link-accept");
    ok.addEventListener("click", async () => {
      if (!vigente() || ok.disabled || !verificada || sel.value !== verificada) return;
      const ventaId = sel.value;
      overlay.style.display = "none"; _ocModalResolve = null;
      const rr = await fetch(`${API}/clientes/${clienteId}/vincular`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cargoId, ventaId }) });
      const vista = await rr.json().catch(() => ({}));
      if (!rr.ok) { await ocAlert(vista.error || t("cust.linkNone")); resolve(false); return; }
      _refrescarTrasVinculo(clienteId, vista);
      resolve(true);
    });
    botonesEl.appendChild(cancel);
    botonesEl.appendChild(ok);
    overlay.style.display = "flex";
    sel.addEventListener("change", () => pintarPrev(false));
    pintarPrev(true);
  });
}
async function ocDesvincularCargo(clienteId, cargoId) {
  const rr = await fetch(`${API}/clientes/${clienteId}/desvincular`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cargoId }) });
  const vista = await rr.json().catch(() => ({}));
  if (!rr.ok) { await ocAlert(vista.error || t("cust.linkNone")); return false; }
  _refrescarTrasVinculo(clienteId, vista);
  return true;
}
/* Pagar una deuda (JFC 2026-09-02): abre el modal de plan-pagos ("Record a
   payment"), que sigue en window.abonarCliente. Busca el nombre en la tarjeta. */
/* 2026-10-21 (fiados de Belen): etiqueta por consumo y por pago. Colores solidos, texto blanco
   sobre fondo de color; no cambia ningun monto ni el saldo (solo lee cartera_aplicacion). */
function _estadoConsumoCartera(m, es) {
  const chip = (txt, bg) => ` <span style="display:inline-block;margin-left:6px;font-size:12px;font-weight:700;padding:1px 8px;border-radius:12px;background:${bg};color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;">${txt}</span>`;
  if (m.tipo === "cargo") {
    if (m.estado === "pagado") return chip(es ? "Pagado" : "Paid", "#1E7A4C");
    if (m.estado === "parcial") return chip((es ? "Abonado " : "Part paid ") + fmtMoney(m.aplicado) + (es ? " · falta " : " · owes ") + fmtMoney(m.pendiente), "#B5541B");
    if (m.estado === "pendiente") return chip(es ? "Pendiente" : "Pending", "#B0183E");
    return "";
  }
  if (m.tipo === "abono" && Number(m.sinAsignar) > 0) return chip((es ? "Sin asignar " : "Unassigned ") + fmtMoney(m.sinAsignar), "#19354B");
  return "";
}
function ocPagarDeuda(clienteId){
  let nombre = "";
  try { const card = document.querySelector(`.cliente-card[data-cliente-id="${clienteId}"] strong`); if (card) nombre = card.textContent.trim(); } catch (_) {}
  if (window.abonarCliente) window.abonarCliente(clienteId, nombre);
}
/* #12 (JFC 2026-09-02): dueño/admin puede extender/acortar la expiración de un
   crédito ya emitido ("toque dar otros pasos" cuando expira). El hecho original
   del abono es append-only y NO se toca; la nueva expiración efectiva se guarda
   como override local por cliente (mismo patrón que la alerta, que también es
   preferencia local, no un hecho). Limitación consciente: es local a este
   aparato hasta que se promueva a un hecho sincronizado (anotado en el diario). */
const _CRED_EXP_KEY = "f123_credito_exp_override_v1";
function _credExpMap() { try { return JSON.parse(localStorage.getItem(_CRED_EXP_KEY) || "{}") || {}; } catch (_) { return {}; } }
function _credExpOverride(clienteId) { return _credExpMap()[clienteId] || ""; }
async function editarExpiracionCredito(clienteId) {
  const actual = _credExpOverride(clienteId) || new Date().toLocaleDateString("en-CA");
  const val = await ocPrompt("New valid-through date (YYYY-MM-DD). The credit expires the next day:", actual);
  if (val == null) return;
  const v = String(val).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { await ocAlert("Use the format YYYY-MM-DD."); return; }
  // Se guarda la expiración = día siguiente a la fecha elegida (mismo criterio).
  const p = v.split("-").map(Number); const d = new Date(p[0], p[1] - 1, p[2]); d.setDate(d.getDate() + 1);
  const exp = d.toLocaleDateString("en-CA");
  const m = _credExpMap(); m[clienteId] = exp;
  try { localStorage.setItem(_CRED_EXP_KEY, JSON.stringify(m)); } catch (_) {}
  pintarSaldoCartera(clienteId);
}
function toggleAlertaCliente(clienteId, activa) {
  if (window.AMG && window.AMG.Cartera) window.AMG.Cartera.fijarAlerta(clienteId, activa);
  pintarSaldoCartera(clienteId);
}
async function fiarCliente(clienteId, nombre) {
  const monto = parseFloat((await ocPrompt(`Amount ${nombre} is taking on credit ($):`, "") || "").trim());
  if (!(monto > 0)) return;
  const motivo = (await ocPrompt("Reason (optional):", "") || "").trim();
  if (!(await ocConfirm(`Record ${fmtMoney(monto)} owed by ${nombre}?`))) return;
  try {
    await fetch(`${API}/clientes/${clienteId}/fiar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ monto, motivo }) });
    pintarSaldoCartera(clienteId);
  } catch (e) { console.error("Error registrando fiado:", e); }
}
/* Registrar crédito a favor (store credit) — JFC 2026-09-02: "el credit (abono)
   solo se puede gastar en el mismo item" + fecha de expiración. Al dar crédito se
   elige EL ÍTEM al que queda atado y la fecha hasta la que vale; se guarda en el
   motivo como [for:<ítem>][exp:YYYY-MM-DD]. Modal: monto + ítem + expiración + razón.
   NOMBRE ÚNICO (JFC 2026-09-02): antes se llamaba abonarCliente y plan-pagos-ui.js
   lo tapaba (global.abonarCliente = su modal de "Record a payment"), así que ESTE
   modal nunca corría. Ahora el botón "Record credit (abono)" llama a esta función
   directamente; el modal de plan-pagos queda para PAGAR una deuda (ver abajo). */
async function ocRegistrarCredito(clienteId, nombre) {
  let productos = [];
  try { productos = await (await fetch(`${API}/productos`)).json(); } catch (_) { productos = []; }
  if (!Array.isArray(productos)) productos = [];
  const prev = document.getElementById("oc-abono-overlay");
  if (prev) prev.remove();
  const ov = document.createElement("div");
  ov.id = "oc-abono-overlay";
  ov.style.cssText = "position:fixed;inset:0;background:rgba(10,10,15,.55);z-index:600;display:flex;align-items:center;justify-content:center;padding:16px;";
  ov.innerHTML = `<div class="tag-card" style="background:#fff;max-width:420px;width:100%;padding:18px 20px;border-radius:12px;">
    <h3 style="margin:0 0 4px;font-size:18px;">Record credit for ${escHtml(nombre)}</h3>
    <p style="font-size:13px;color:var(--ink-soft);margin:0 0 12px;">Store credit can be general, or tied to one item (then it can only be spent on that item).</p>
    <label style="display:block;font-size:14px;">Amount ($)<br><input id="oc-abono-monto" type="number" min="0" step="any" style="width:100%;padding:9px;border:2px solid var(--azul-medio);border-radius:6px;margin-top:4px;"></label>
    <label style="display:block;font-size:14px;margin-top:10px;">Item this credit is for<br>
      <select id="oc-abono-item" style="width:100%;padding:9px;border:2px solid var(--azul-medio);border-radius:6px;margin-top:4px;">
        <option value="">— Not tied to an item (general credit) —</option>
        ${productos.map((p) => `<option value="${escHtml(p.nombre)}">${escHtml(p.nombre)}</option>`).join("")}
      </select></label>
    <label style="display:block;font-size:14px;margin-top:10px;">Valid through <span style="color:var(--ink-soft);font-weight:400;">(the credit expires the next day)</span><br>
      <input id="oc-abono-exp" type="date" value="${new Date().toLocaleDateString("en-CA")}" style="width:100%;padding:9px;border:2px solid var(--azul-medio);border-radius:6px;margin-top:4px;"></label>
    <label style="display:block;font-size:14px;margin-top:10px;">Reason (optional)<br><input id="oc-abono-motivo" type="text" style="width:100%;padding:9px;border:2px solid var(--azul-medio);border-radius:6px;margin-top:4px;"></label>
    <p id="oc-abono-msg" style="font-size:13px;font-weight:700;margin:8px 0 0;color:var(--rojo-ink,#a3392a);"></p>
    <div style="display:flex;gap:10px;margin-top:14px;">
      <button id="oc-abono-ok" class="ir" style="flex:1;padding:9px;">Save credit</button>
      <button id="oc-abono-cancel" style="padding:9px 16px;border:2px solid var(--linea,#D7E0E8);border-radius:8px;background:transparent;cursor:pointer;">Cancel</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  const cerrar = () => ov.remove();
  ov.addEventListener("click", (e) => { if (e.target === ov) cerrar(); });
  ov.querySelector("#oc-abono-cancel").addEventListener("click", cerrar);
  ov.querySelector("#oc-abono-ok").addEventListener("click", async () => {
    const btn = ov.querySelector('#oc-abono-ok');
    if (btn.disabled) return;
    const monto = parseFloat((ov.querySelector("#oc-abono-monto").value || "").trim());
    const item = ov.querySelector("#oc-abono-item").value;
    const razon = (ov.querySelector("#oc-abono-motivo").value || "").trim();
    const validoHasta = ov.querySelector("#oc-abono-exp").value; // YYYY-MM-DD (día válido inclusive)
    const msg = ov.querySelector("#oc-abono-msg");
    if (!(monto > 0)) { msg.textContent = "Enter a valid amount."; return; }
    /* JFC 2026-09-08: el abono puede ser GENERAL (sin determinar) o atado a un
       ítem. Si es general (item === ""), no lleva [for:] y la expiración es
       OPCIONAL — es un simple saldo a favor gastable en lo que sea. Si se elige
       un ítem, se conserva el comportamiento de antes (ítem + expiración). */
    let motivo;
    if (!item) {
      motivo = razon || ""; // abono general, sin restricción de ítem ni fecha.
    } else {
      if (!validoHasta) { msg.textContent = "Pick the date the credit is valid through."; return; }
      // El crédito expira al DÍA SIGUIENTE de la fecha elegida (día en que ya NO vale).
      const expira = (() => {
        const parts = validoHasta.split("-").map(Number);
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        d.setDate(d.getDate() + 1);
        return d.toLocaleDateString("en-CA"); // YYYY-MM-DD local
      })();
      motivo = `[for:${item}][exp:${expira}]${razon ? " " + razon : ""}`;
    }
    try {
      btn.disabled = true;
      await window.ocEnviarAbono(clienteId, monto, motivo);
      cerrar();
      pintarSaldoCartera(clienteId);
    } catch (e) { msg.textContent = e && e.message || 'Could not confirm the credit. Review its history before recording it again.'; }
    finally { btn.disabled = false; }
  });
}
/* #8 (JFC 2026-09-10): detalle de compras del cliente, on-demand al abrir su
   <details class="oc-cli-compras">. UN solo listener (capture: 'toggle' no
   burbujea). Lista cada venta con fecha, producto×cantidad, monto y chip claro
   (fiado / pagado / cortesía), y arriba cuánto debe en fiado. */
if (!window.__ocCliComprasWired) {
  window.__ocCliComprasWired = true;
  document.addEventListener("toggle", function (e) {
    var det = e.target;
    if (!det || !det.classList || !det.classList.contains("oc-cli-compras") || !det.open) return;
    var cont = det.querySelector(".oc-cli-compras-cont");
    if (!cont || cont.dataset.cargado === "1") return;
    cont.dataset.cargado = "1";
    var nombre = cont.getAttribute("data-cli-nombre") || "";
    var cliId = cont.getAttribute("data-cli-id") || "";
    fetch(`${API}/ventas/todas?ubicacionId=todas`).then(function (r) { return r.json(); }).then(function (vs) {
      var mias = (vs || []).filter(function (v) {
        // #8 (fix 2026-09-11): por-venta. Si la venta trae clienteId, se exige que
        // cuadre con ESTE cliente (así dos clientes con el mismo nombre no mezclan
        // compras). Las ventas viejas sin clienteId caen al nombre (no hay otra).
        if (v.clienteId != null && cliId) return String(v.clienteId) === String(cliId);
        return nombre && v.clienteNombre === nombre;
      });
      if (!mias.length) { cont.innerHTML = '<span style="font-size:13px;color:var(--ink-soft);">No purchases recorded for this customer.</span>'; return; }
      mias.sort(function (a, b) { return (b.fecha || "").localeCompare(a.fecha || ""); });
      var fiadoTot = 0;
      var html = mias.map(function (v) {
        var total = (Number(v.precioUnit) || 0) * (Number(v.cantidad) || 1);
        var esFiado = v.formaPago === "fiado";
        if (esFiado) fiadoTot += total;
        var chip = esFiado
          ? '<span style="background:#FDE7EC;color:#B0183E;font-weight:700;font-size:12px;padding:1px 8px;border-radius:10px;">' + (window.OCI18n && String(window.OCI18n.locale()).startsWith('es') ? 'Compra hecha a fiado' : 'Bought on account (fiado)') + '</span>'
          : (v.cortesia
            ? '<span style="background:#EAF3FF;color:#1B4E86;font-weight:700;font-size:12px;padding:1px 8px;border-radius:10px;">Courtesy</span>'
            : '<span style="background:#EDFAF4;color:#006B3C;font-weight:700;font-size:12px;padding:1px 8px;border-radius:10px;">Paid</span>');
        var f = (function () { try { return new Date(v.fecha).toLocaleDateString((window.OCI18n && OCI18n.locale()) || "en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (_) { return v.fecha || ""; } })();
        return '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:5px 0;border-top:1px solid var(--linea,#D7E0E8);font-size:13px;">'
          + '<div style="min-width:0;"><b>' + escHtml(v.productoNombre || "—") + '</b> ×' + (v.cantidad || 1) + '<div style="color:var(--ink-soft);font-size:12px;">' + escHtml(f) + '</div></div>'
          + '<div style="text-align:right;white-space:nowrap;"><b>' + fmtMoney(total) + '</b><br>' + chip + '</div></div>';
      }).join("");
      // Es volumen BRUTO de ventas fiadas, no deuda pendiente: pagos y
      // cargos manuales se ven en el libro de saldo de la tarjeta.
      // JFC 2026-09-30 (v430): "Debt $X pending · Record a payment" va en la MISMA fila que
      // "On-account sales shown". Se MUEVE el nodo cartera-<id> (no se copia): el mismo id lo
      // sigue repintando pintarSaldoCartera, y no aparece dos veces la deuda en la tarjeta.
      if (fiadoTot > 0) html = '<div class="oc-fiado-fila" style="display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:flex-start;gap:6px 16px;margin-bottom:2px;">'
        + '<div style="font-size:13px;font-weight:700;color:#B0183E;">'
        + ((window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es") ? 'Ventas fiadas mostradas: ' : 'On-account sales shown: ')
        + fmtMoney(fiadoTot) + '</div><div class="oc-fiado-deuda"></div></div>' + html;
      cont.innerHTML = html;
      var _deuda = cliId && document.getElementById("cartera-" + cliId);
      var _hueco = cont.querySelector(".oc-fiado-deuda");
      if (_deuda && _hueco) { _deuda.style.marginTop = "0"; _hueco.appendChild(_deuda); }
    }).catch(function () { cont.innerHTML = '<span style="font-size:13px;color:var(--rojo-ink,#a3392a);">Could not load purchases.</span>'; });
  }, true);
}

/* FILTRO "PAGO PENDIENTE" (v346; v347 corrige 3 hallazgos de la auditoría de Codex).
   _saldoDeuda: id -> true (debe) | false (no debe) | null (NO SE PUDO VERIFICAR).
   #3: antes un saldo ilegible se contaba como "no debe" y la lista podía decir
       "ningún cliente con pago pendiente" sin saberlo. Ahora queda null y se
       avisa cuántos no se pudieron verificar.
   #7: antes cada toque lanzaba N lecturas a la vez, más N de las tarjetas.
       Ahora van de a 8 como máximo, y el saldo de cada tarjeta ya no se lee
       dos veces al cargar.
   #4: la búsqueda/orden/filtro sobreviven a recrear la lista (idioma, editar). */
const _saldoDeuda = {};
let _pendNoVerif = 0;
let _estadoListaClientes = null;
function _deudaDe(info) {
  const saldo = info && info.saldo;
  if ((typeof saldo !== "number" && !(typeof saldo === "string" && saldo.trim())) ||
      !Number.isFinite(Number(saldo))) return null;
  // A recorded debt stays discoverable while the notebook is under verification.
  if (Number(saldo) < 0) return true;
  if (info.saldoProvisional || (info.integridad && !info.integridad.ok)) return null;
  return false;
}
async function _prepararPendientes(lista) {
  const cola = lista.slice();
  async function trabajador() {
    while (cola.length) {
      const c = cola.shift();
      try {
        const r = await fetch(`${API}/clientes/${c.id}/cartera`);
        _saldoDeuda[c.id] = r.ok ? _deudaDe(await r.json()) : null;
      } catch (_) { _saldoDeuda[c.id] = null; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, cola.length) }, trabajador));
  _pendNoVerif = lista.filter((c) => _saldoDeuda[c.id] === null).length;
}
async function cargarClientes(){
  // dueño Y admin ven todo ("plenamente visibles", JFC 2026-07-29) — solo
  // encargado/contador quedan en modo restringido mas abajo.
  const rolAhora = window.OCAuth && window.OCAuth.rolActual ? window.OCAuth.rolActual() : "";
  const esDueno = rolAhora === "dueno" || rolAhora === "admin";
  let grupos;
  try { grupos = await (await fetch(`${API}/clientes/matriz`)).json(); } catch (_) { return; }
  const orden = ["verano", "primavera", "otono", "invierno"];
  const todos = orden.reduce((a, k) => a.concat(grupos[k] || []), []);

  // Lista dinámica (búsqueda + orden) — reemplaza el listado plano de antes.
  // Modo restringido para empleado: sin ver NADA hasta buscar, tope de
  // resultados, sin el badge de comportamiento (ver tarjetaCliente). No es
  // "seguridad dura" (esta app no tiene servidor que la imponga) — es
  // fricción deliberada y respetuosa, no un candado.
  if (window.AMG && window.AMG.ListaDinamica) {
    window.AMG.ListaDinamica.crear({
      contenedorId: "listaClientes",
      restringido: !esDueno,
      minCaracteres: 2,
      limite: 8,
      // v351 (code review #5): el marco de la lista también en EN/ES.
      placeholderBusqueda: (window.t && window.t("clientes.buscarPh")) || "Search by name or code...",
      mensajeRestringido: (window.t && window.t("clientes.buscarRestringido")) || "Type a name or code to look up a customer.",
      mensajeVacio: (window.t && window.t("clientes.vacio")) || "No clients yet. Add the first one above.",
      // "90-day spend" es dato financiero del cliente — mismo criterio que
      // el resto de la tarjeta (esDueno): ni siquiera se ofrece como opcion
      // de orden si no se va a mostrar el numero.
      columnas: [
        { key: "nombre", label: (window.t && window.t("clientes.colNombre")) || "Name", ordenable: true },
        { key: "codigo", label: (window.t && window.t("clientes.colCodigo")) || "Code", ordenable: true },
      ].concat(esDueno ? [{ key: "monto", label: (window.t && window.t("clientes.colGasto90")) || "90-day spend", ordenable: true, valor: (c) => c.monto || 0 }] : []),
      datos: () => todos,
      renderFila: (c) => tarjetaCliente(c, esDueno),
      /* PAGO PENDIENTE CON 1 TOQUE (pedido de Belén, JFC 2026-09-22). Solo
         dueño/admin: es dato financiero, mismo criterio que "90-day spend".
         Al encenderlo se consulta el saldo de TODOS los clientes, así el
         resultado no depende de cuáles tarjetas alcanzaron a pintarse. Debe =
         saldo negativo (la misma regla que pinta "Debt ... pending"). Un
         saldo con integridad no verificada NO se cuenta como deuda. */
      filtros: esDueno ? [{
        key: "pendiente",
        label: (window.t && window.t("clientes.filtroPendiente")) || "Pending payment",
        vacio: (window.t && window.t("clientes.filtroPendienteVacio")) || "No customers with a pending payment.",
        cargando: (window.t && window.t("clientes.filtroPendienteCargando")) || "Checking balances...",
        preparar: () => _prepararPendientes(todos),
        prueba: (c) => _saldoDeuda[c.id] === true,
        nota: () => _pendNoVerif
          ? ((window.t && window.t("clientes.filtroPendienteIncompleto")) || "Could not verify the balance of {n} customer(s); they are not listed.").replace("{n}", _pendNoVerif)
          : "",
      }] : [],
      estadoInicial: _estadoListaClientes,
      alCambiarEstado: (e) => { _estadoListaClientes = e; },
      // Tras cualquier repintado (búsqueda, orden, filtro) se vuelven a pintar
      // los saldos de las tarjetas visibles.
      alPintar: pintarCarterasVisibles,
    });
  } else {
    // Respaldo si el script no cargó: comportamiento anterior, sin romper la pantalla.
    document.getElementById("listaClientes").innerHTML = todos.map((c) => tarjetaCliente(c, esDueno)).join("") || '<p style="font-size:16px;">No clients yet. Add the first one above.</p>';
    // Saldo de cartera: se pinta DESPUES del render (lectura async a IndexedDB
    // via AMG.Hechos). Con ListaDinamica ya lo hace alPintar (v347, Codex #7:
    // antes se leía dos veces por tarjeta).
    pintarCarterasVisibles(todos);
  }
  // Matriz de estaciones 2x2 — solo dueno. Eje horizontal: qué tan reciente
  // compra. Eje vertical: cuánto valor deja. Es la lectura RFM en un vistazo.
  const mc = document.getElementById("matrizClientes");
  if (!esDueno) { mc.innerHTML = ""; }
  else {
    const celda = (k) => { const e = ESTACIONES[k], l = grupos[k] || []; return `<div style="background:${e.bg};border:2px solid ${e.borde};border-radius:10px;padding:12px;min-height:90px;">
      <div style="font-weight:700;font-size:15px;color:#0F1923;">${e.icono} ${e.titulo.split(" — ")[0]}</div>
      <div style="font-size:14px;color:#0F1923;margin-top:6px;">${l.length ? l.map((c) => escHtml(c.nombre.split(" ")[0])).join(", ") : "—"}</div></div>`; };
    /* Se arma pero NO se escribe todavia: va DEBAJO de comportamiento. */
    var htmlEstaciones = `<h3 class="seccion">Seasons</h3>
      <p style="font-size:15px;color:var(--ink-soft);margin-top:0;">Right: bought recently. Top: higher value. The autumn corner is where lost revenue is recovered.</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        ${celda("otono")}${celda("verano")}
        ${celda("invierno")}${celda("primavera")}
      </div>`;

    // Matriz de comportamiento — trato × confiabilidad (2026-07-08).
    // Cuatro cuadrantes: el negocio evalúa al cliente, no solo al revés.
    let comp;
    try { comp = await (await fetch(`${API}/clientes/comportamiento`)).json(); } catch(_) { comp = null; }
    if (comp) {
      const CUAD = [
        { key:"estrella",  emoji:"⭐", titulo:"Stars",          sub:"Pleasant and reliable. Treat them like gold.",      bg:"#FFFBEA", borde:"#E8A020", tinta:"#8A5A00" /* 2026-09-26 Linus b5: #B8760A daba 3.6 de contraste */ },
        { key:"ojo",       emoji:"👀", titulo:"Watch list",     sub:"Friendly but with a history of issues.",      bg:"#FFF4E8", borde:"#E86040", tinta:"#C04020" },
        { key:"tolerable", emoji:"💼", titulo:"Tolerable",      sub:"Difficult manner, but they follow through and pay.",   bg:"#EBF4FF", borde:"#2E6278", tinta:"#1E4258" },
        { key:"bandera",   emoji:"🚩", titulo:"Red flag",       sub:"Issues on both axes. Evaluate whether it's worth it.", bg:"#FDECEA", borde:"#C0392B", tinta:"#8B0000" },
      ];
      const celdaComp = (q) => {
        const lista = comp[q.key] || [];
        const chips = lista.slice(0,6).map(c => `<span style="display:inline-block;background:#FFFFFF;border:1.5px solid ${q.borde};border-radius:6px;padding:2px 8px;margin:2px;font-size:13px;color:#0F1923;">${escHtml(c.nombre.split(" ")[0])}</span>`).join("");
        const extra = lista.length > 6 ? `<span style="font-size:13px;color:${q.tinta};">+${lista.length-6} more</span>` : "";
        return `<div style="background:${q.bg};border:2px solid ${q.borde};border-radius:10px;padding:12px;min-height:80px;">
          <div style="font-weight:700;font-size:15px;color:#0F1923;">${q.emoji} ${q.titulo} (${lista.length})</div>
          <div style="font-size:13px;color:${q.tinta};margin:2px 0 6px;">${q.sub}</div>
          ${chips}${extra}</div>`;
      };
      const neutros = comp.neutro || [];
      const despedidos = comp.despedidos || [];
      var htmlComportamiento = `
        <h3 class="seccion" style="margin-top:24px;">Behavior matrix</h3>
        <p style="font-size:15px;color:var(--ink-soft);margin-top:0;">With friendly-123 you get to rate your customers too, and even build a blacklist. Tap Rate on any card and give stars for reliability and hearts for attitude, 1 to 5.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          ${celdaComp(CUAD[0])}${celdaComp(CUAD[1])}
          ${celdaComp(CUAD[2])}${celdaComp(CUAD[3])}
        </div>
        ${neutros.length ? `<p style="font-size:14px;color:var(--ink-soft);margin-top:10px;">Not evaluated yet: ${neutros.map(c=>escHtml(c.nombre.split(" ")[0])).join(", ")}.</p>` : ""}
        ${despedidos.length ? `
        <details style="margin-top:14px;">
          <summary style="font-size:14px;font-weight:700;cursor:pointer;color:#C0392B;">Clientes despedidos (${despedidos.length})</summary>
          <div style="margin-top:8px;">${despedidos.map(c => `
            <div style="background:#FDECEA;border:1.5px solid #C0392B;border-radius:8px;padding:8px 12px;margin:4px 0;display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:15px;color:#0F1923;">${escHtml(c.nombre)}</span>
              <button style="font-size:13px;padding:3px 10px;background:#E8F8F0;border:1.5px solid #009A5A;border-radius:6px;color:#009A5A !important;-webkit-text-fill-color:#009A5A !important;cursor:pointer;"
                data-reactivar-id="${c.id}" data-reactivar-nombre="${escHtml(c.nombre)}"
                onclick="reactivarCliente(this.dataset.reactivarId, this.dataset.reactivarNombre)">Reactivar</button>
            </div>`).join("")}
          </div>
        </details>` : ""}`;
      }
      /* EL ORDEN IMPORTA (JFC, 2026-08-13): comportamiento primero, estaciones
         despues. Con quien puedo contar pesa mas que en que epoca compra, y las
         estaciones son una lectura secundaria que no debe abrir la seccion. */
      mc.innerHTML = (typeof htmlComportamiento === "string" ? htmlComportamiento : "") + htmlEstaciones;
  }
  poblarSelectClientes(grupos);
  // Importar CSV: solo el dueno lo ve (regla JFC). El encargado se queda con el
  // alta manual de arriba.
  const importBloque = document.getElementById("cliImportarBloque");
  if (importBloque) {
    importBloque.style.display = esDueno ? "block" : "none";
    if (esDueno) inicializarImportCSV();
  }
  { const _ed = document.getElementById("cliEdad"), _pa = document.getElementById("cliPais"); if (_ed) _ed.innerHTML = opcionesEdad(""); if (_pa) _pa.innerHTML = opcionesPais(""); } // v557: mismos campos que el cliente nuevo dentro de la venta
  const btn = document.getElementById("btnAltaCliente");
  if (btn && !btn.dataset.listo) {
    btn.dataset.listo = "1";
    btn.addEventListener("click", async () => {
      // P0 #614: prevent a second Add while the same local durable write waits.
      if (btn.disabled) return;
      btn.disabled = true;
      window.__f123AltaClientePendiente = true;
      try {
      const nombre = document.getElementById("cliNombre").value;
      const telefono = document.getElementById("cliTelefono").value;
      const email = (document.getElementById("cliEmail") || {}).value || "";
      const res = await fetch(`${API}/clientes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre, telefono, email, resideCuenca:document.getElementById("cliCuenca").checked, genero:document.getElementById("cliGenero").value, rangoEdad:(document.getElementById("cliEdad")||{}).value||"", pais:(document.getElementById("cliPais")||{}).value||"" }) });
      const r = await res.json();
      const msgEl = document.getElementById("cliMsg");
      if (!res.ok) { msgEl.textContent = r.error; msgEl.style.color = "var(--sim-rojo-dk)"; return; }
      msgEl.textContent = `Client registered with code ${r.codigo}.`;
      msgEl.style.color = "var(--sim-verde-dk)";
      document.getElementById("cliNombre").value = ""; document.getElementById("cliTelefono").value = "";
      document.getElementById("cliCuenca").checked=false;document.getElementById("cliGenero").value="unknown";{ const _ed = document.getElementById("cliEdad"), _pa = document.getElementById("cliPais"); if (_ed) _ed.value = ""; if (_pa) _pa.value = ""; }
      { const _e = document.getElementById("cliEmail"); if (_e) _e.value = ""; }
      try { window.OCReactivo && window.OCReactivo.emitir("clientes"); } catch (_) {}
      cargarClientes();
      } catch (_) {
        // A transient local storage error must keep all form fields intact.
        const msgEl = document.getElementById("cliMsg");
        if (msgEl) { msgEl.textContent = "The customer could not be saved. Your form is intact; try again."; msgEl.style.color = "var(--sim-rojo-dk)"; }
      } finally {
        window.__f123AltaClientePendiente = false;
        btn.disabled = false;
      }
    });
  }
}
// Puebla un <select> de comisionistas (promotoras) con el valor actual opcional.
// JFC 2026-08-27: usado en alta (np-comisionista) y edición (ed-comisionista) de producto.
async function poblarSelectComisionistas(selectId, valorActual){
  const sel = document.getElementById(selectId);
  if (!sel) return;
  let lista = [];
  try { lista = await (await fetch(`${API}/promotoras`)).json(); } catch (_) {}
  if (!Array.isArray(lista)) lista = [];
  sel.innerHTML = `<option value="">— None —</option>` + lista.map(p => `<option value="${escHtml(p.id)}">${escHtml(p.nombre)}</option>`).join("");
  if (valorActual) sel.value = valorActual;
}
async function poblarSelectClientes(grupos){
  const sel = document.getElementById("ventaCliente");
  if (!sel) return;
  let lista = [];
  if (grupos && grupos.verano) lista = [].concat(grupos.verano, grupos.primavera, grupos.otono, grupos.invierno);
  else {
    // Microcirugia 9 (2026-07-08): antes el catch silencioso dejaba el select
    // con solo 'Mostrador' sin aviso — el operador asumia que no habia clientes.
    try { lista = await (await fetch(`${API}/clientes`)).json(); }
    catch (_) { if (sel) sel.title = 'Could not load the customer list. Reload this view.'; return; }
  }
  const actual = sel.value;
  sel.innerHTML = `<option value="">${escHtml(t("sold.counterSale"))}</option>` + lista.map((c) => `<option value="${c.id}">${escHtml(c.nombre)} (${escHtml(c.codigo)})</option>`).join("");
  if (actual) sel.value = actual;
}
async function poblarSelectClientesVentaAbierta() {
  const sel = document.getElementById("vi-cliente");
  if (!sel) return;
  try {
    const res = await fetch(`${API}/clientes`);
    if (!res.ok) return;
    const lista = await res.json();
    if (!Array.isArray(lista) || !sel.isConnected) return;
    // El evento de sync puede llegar mientras se teclea la venta. Agregar o
    // actualizar opciones en vivo, sin desmontar el panel ni borrar el cliente
    // elegido; una selección obsoleta se valida al confirmar la venta.
    const conocidas = new Map([...sel.options].map(o => [o.value, o]));
    lista.forEach(c => {
      if (!c || !c.id || c.borrado) return;
      let opt = conocidas.get(String(c.id));
      if (!opt) { opt = document.createElement("option"); opt.value = String(c.id); sel.appendChild(opt); }
      opt.textContent = `${c.nombre}${c.codigo ? " (" + c.codigo + ")" : ""}`;
    });
  } catch (_) { /* se conserva el selector de la venta ante fallo de red */ }
}
/* TÚNEL REACTIVO ENTRE PARTES DE LA UI (JFC 2026-09-04). Crear/editar una entidad
   debe refrescar AL INSTANTE los selects/paneles que dependen de ella, sin recargar
   la vista. Antes había lag: un comisionista recién creado no aparecía enseguida en
   el pulldown para elegirlo en el flujo de Vendido — eso puede arruinar el registro.
   Se apoya en el AMG.EventBus que ya existe. Puntos críticos cubiertos:
     - comisionistas  → selects de comisionista + grid de perchas + gestión
     - clientes       → select de cliente en Vendido
     - perchas        → paneles de traslado + selects de percha
     - categorias     → chips de categoría en Vendido
   Falla abierto: cualquier refresco va en try/catch y nunca rompe el flujo. */
window.OCReactivo = (function () {
  function bus() { try { return (window.AMG && window.AMG.EventBus) || null; } catch (_) { return null; } }
  /* v780 (JFC 13 nov 2026: «no sale lo real o la venta que acabo de hacer» en Summary by product). Every sync burst
     called cargarComisiones() again; each call bumps _ocComisionesSolicitud and the slow read already in flight was
     thrown away (`_run !== _ocComisionesSolicitud` in cargarComisiones). While a device keeps receiving changes no
     read was ever painted: the screen kept old numbers and heavy reads piled up (Safari memory).
     Now AUTOMATIC refreshes (sync, new sale, commissionist edit) never start a second read while one is running:
     they mark "pending" and ONE more pass runs when it ends, so each finished read is painted and the last one
     includes the newest sale. Clicks (month selector, payments) still call cargarComisiones() directly and win.
     Guard: after 90 s an automatic refresh may start again (a fetch that never settles still blocks that month,
     as before v780). No money, data or text changes.
     PARA REVERTIR: make refrescarComisionesAuto call cargarComisiones() directly when the view is active. */
  var _comAuto = { n: 0, desde: 0, pendiente: false };
  function refrescarComisionesAuto() {
    var vc = document.getElementById("vista-comisiones");
    if (!vc || !vc.classList.contains("activa") || typeof cargarComisiones !== "function") return;
    if (_comAuto.desde && Date.now() - _comAuto.desde < 90000) { _comAuto.pendiente = true; return; }
    var yo = ++_comAuto.n; _comAuto.desde = Date.now(); _comAuto.pendiente = false;
    Promise.resolve().then(function () { return cargarComisiones(); }).catch(function () {}).then(function () {
      if (yo !== _comAuto.n) return; // a newer pass (after a stuck one) owns the state now
      _comAuto.desde = 0;
      if (_comAuto.pendiente) { _comAuto.pendiente = false; refrescarComisionesAuto(); }
    });
  }
  function on(tipo, fn) {
    // Deferred app scripts can run while interactive, before the deferred bus.
    // DOMContentLoaded follows both scripts and keeps one subscription per topic.
    const registrar = () => { try { const b = bus(); if (b) b.on("oc:datos:" + tipo, fn); } catch (_) {} };
    if (document.readyState === "loading" || (!bus() && document.readyState === "interactive")) document.addEventListener("DOMContentLoaded", registrar, { once: true });
    else registrar();
  }
  on("comisionistas", function () {
    try { ["np-comisionista", "ed-comisionista"].forEach(function (id) { var s = document.getElementById(id); if (s) poblarSelectComisionistas(id, s.value || null); }); } catch (_) {}
    try { var vp = document.getElementById("vista-perchas"); if (vp && vp.classList.contains("activa") && window.VPerchas && window.VPerchas.cargar) window.VPerchas.cargar(); } catch (_) {}
    try { if (typeof renderGestionPromotoras === "function") renderGestionPromotoras(); } catch (_) {}
    // JFC 2026-09-06: si estás en Comisiones, refresca también ranking y tarjetas
    // por percha (un comisionista nuevo/editado debe reflejarse al instante ahí).
    try { refrescarComisionesAuto(); } catch (_) {} // v780: one read at a time, every finished read is painted
  });
  on("clientes", function () {
    try { poblarSelectClientes(); } catch (_) {}
    try { poblarSelectClientesVentaAbierta(); } catch (_) {}
  });
  on("perchas", function () { try { if (typeof ocMontarTraslado === "function") { ocMontarTraslado("oc-traslado-inv"); ocMontarTraslado("oc-traslado-perchas"); } } catch (_) {} });
  on("categorias", function () { try { if (typeof montarBuscadorVender === "function") montarBuscadorVender(window._productosVenderCache || []); } catch (_) {} });
  // JFC 2026-09-04: registrar una venta debe reflejarse AL INSTANTE en el ranking
  // de Promoters/commissionists (antes solo se recalculaba al re-entrar a la vista;
  // Belén ponía un Sold y la comisión del comisionista no aparecía). Solo refresca
  // si la vista está activa, para no pegarle al backend de balde.
  /* 2026-09-25 (JFC: "vendo en un aparato y Commissions del otro no se entera"): el evento
     "ventas" solo lo emitian las ventas LOCALES. Ahora tambien lo emite el sync al aplicar
     algo remoto (op de venta u otra fusion), con un pequeno retardo para agrupar rafagas. */
  (function () {
    var t = null; var pedir = function () { clearTimeout(t); t = setTimeout(function () { try { var b = bus(); if (b) b.emit("oc:datos:ventas", {}); } catch (_) {} }, 250); };
    window.addEventListener("oc-sync-op-remota", pedir);
    window.addEventListener("oc-sync-merge", function (ev) { var d = (ev && ev.detail) || {}; if (d.ventas || d.actualizados || d.promotoras || d.perchas) pedir(); });
  })();
  on("ventas", function () {
    // Keep Today stock and money tiles in sync with the same sale already committed to the store.
    // Refresh only when Today is active; never re-run a sale or alter business data.
    try { var vh = document.getElementById("vista-hoy"); if (vh && vh.classList.contains("activa") && typeof cargarHoy === "function") cargarHoy(); } catch (_) {}
    try { var vs = document.getElementById("ventasSold"); if (vs && vs.open && typeof cargarVentasSold === "function") cargarVentasSold(); } catch (_) {}
    try { refrescarComisionesAuto(); } catch (_) {} // v780: one read at a time, every finished read is painted
    try { var vp = document.getElementById("vista-perchas"); if (vp && vp.classList.contains("activa") && window.VPerchas && window.VPerchas.cargar) window.VPerchas.cargar(); } catch (_) {}
  });
  return { emitir: function (tipo) { try { var b = bus(); if (b) b.emit("oc:datos:" + tipo, {}); } catch (_) {} } };
})();

// Parser CSV minimo y robusto (sin librerias): respeta comillas dobles y
// comas dentro de campos entrecomillados. Devuelve filas de campos ya
// recortados. Tolera saltos de linea Windows/Unix.
function parsearCSV(texto){
  const filas = [];
  const lineas = String(texto || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  for (const linea of lineas){
    if (!linea.trim()) continue;
    const campos = [];
    let cur = "", enComillas = false;
    for (let i = 0; i < linea.length; i++){
      const ch = linea[i];
      if (ch === '"'){
        if (enComillas && linea[i + 1] === '"'){ cur += '"'; i++; }
        else enComillas = !enComillas;
      } else if (ch === "," && !enComillas){ campos.push(cur); cur = ""; }
      else cur += ch;
    }
    campos.push(cur);
    filas.push(campos.map((c) => c.trim()));
  }
  return filas;
}
// Importacion de clientes por CSV — SOLO dueno (el bloque ni se muestra al
// encargado). Toda la validacion pesada ocurre tambien en el mock; aqui se
// filtra lo obvio para dar feedback rapido y no mandar basura.
function inicializarImportCSV(){
  const inp = document.getElementById("cliCsvFile");
  if (!inp || inp.dataset.listo) return;
  inp.dataset.listo = "1";
  inp.addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    const msg = document.getElementById("cliCsvMsg");
    if (!f) return;
    if (f.size > 1024 * 1024){ msg.textContent = t("import.tooBig"); msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    let texto;
    try { texto = await f.text(); } catch (_){ msg.textContent = "Could not read the file."; msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    let filas = parsearCSV(texto);
    if (!filas.length){ msg.textContent = t("import.emptyFile"); msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    // Descartar una cabecera si la primera fila parece titulos.
    const c0 = (filas[0][0] || "").toLowerCase(), c1 = (filas[0][1] || "").toLowerCase();
    if (c0.includes("nombre") || c1.includes("tel")) filas = filas.slice(1);
    const nuevos = filas.map((r) => ({ nombre: r[0] || "", telefono: r[1] || "" })).filter((c) => c.nombre);
    if (!nuevos.length){ msg.textContent = "No valid names found. The first column must be the name."; msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    if (nuevos.length > 5000){ msg.textContent = "Too many clients at once (max 5,000)."; msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    msg.textContent = "Importando " + nuevos.length + "..."; msg.style.color = "var(--ink)";
    let r;
    try { r = await (await fetch(`${API}/clientes/importar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientes: nuevos }) })).json(); }
    catch (_){ msg.textContent = "Import failed (no connection to local server)."; msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    if (r.error){ msg.textContent = r.error; msg.style.color = "var(--sim-rojo-dk)"; inp.value = ""; return; }
    msg.textContent = `Listo: ${r.agregados} cliente(s) agregados` + (r.repetidos ? `, ${r.repetidos} repetido(s) saltados` : "") + (r.invalidos ? `, ${r.invalidos} sin nombre` : "") + ".";
    msg.style.color = "var(--sim-verde-dk)";
    inp.value = "";
    cargarClientes();
  });
}

// Matriz BCG del inventario — bien al fondo de la vista, solo dueno.
async function cargarBCG(){
  const cont = document.getElementById("matrizBCG");
  if (!cont) return;
  if (!window.OCAuth || !window.OCAuth.puedeGestionar()) { cont.innerHTML = ""; return; }
  let q;
  // Microcirugia 10 (2026-07-08): catch silencioso dejaba la matriz BCG en blanco.
  try { q = await (await fetch(`${API}/inventario/bcg?ubicacionId=${ubicacionActual}`)).json(); }
  catch (_) { cont.innerHTML = '<p style="font-size:14px;color:var(--ink-soft);">' + window.t("err.bcgLoad") + '</p>'; return; }
  const CUAD = {
    /* B4 (JFC 2026-08-19): "Estrellas" era el unico cuadrante de la matriz BCG
       en espanol — los otros tres ya estaban en ingles. En la app inglesa se
       leia una sola palabra suelta en castellano. */
    estrellas:    { icono: "⭐", titulo: "Stars",          sub: "Sell a lot and trending up. Protect their stock.",         bg: "var(--sim-verde-bg)",    borde: "var(--sim-verde)",    tinta: "#009A5A" },
    vacas:        { icono: "", titulo: "Cash cows", sub: "Sell a lot, stable. They fund everything else.",       bg: "var(--sim-amarillo-bg)", borde: "var(--sim-amarillo)", tinta: "#B8860B" },
    promesas:     { icono: "❓", titulo: "Rising stars",       sub: "Sell little but trending up. Give them shelf space.",          bg: "var(--sim-azul-bg)",     borde: "var(--sim-azul)",     tinta: "#2E6278" },
    pesosMuertos: { icono: "💤", titulo: "Dead weight",  sub: "No movement in 60 days. Free up that capital.",         bg: "var(--sim-plata-bg)",    borde: "var(--sim-plata-dk)", tinta: "#2C3E50" },
  };
  const celda = (k) => {
    const c = CUAD[k], l = q[k] || [];
    const chips = l.slice(0, 8).map((i) => `<span style="display:inline-block;background:#FFFFFF;border:1.5px solid ${c.borde};border-radius:6px;padding:3px 8px;margin:3px 3px 0 0;font-size:14px;color:#0F1923;">${escHtml(i.nombre)}${i.total > 0 ? ` · ${fmtMoney(i.total)}` : ""}</span>`).join("");
    const extra = l.length > 8 ? `<div style="font-size:14px;color:#0F1923;margin-top:4px;">and ${l.length - 8} more…</div>` : "";
    return `<div style="background:${c.bg};border:2px solid ${c.borde};border-radius:10px;padding:12px;">
      <div style="font-weight:700;font-size:15px;color:#0F1923;">${c.icono} ${c.titulo} (${l.length})</div>
      <div style="font-size:14px;color:#0F1923;margin:2px 0 6px;">${c.sub}</div>${chips}${extra}</div>`;
    /* 2026-09-26 (axe-core, jueces del Sonar): los fondos pasaron a tonos planos saturados y la
       tinta de cada cuadrante quedo del MISMO color que su fondo (verde sobre verde 1.13:1).
       Tinta de la app en los cuatro: 5.8 a 12:1. c.tinta queda para el borde de los chips. */
  };
  cont.innerHTML = `<h3 class="seccion">${t("bcg.heading")}</h3>
    <p style="font-size:15px;color:var(--ink-soft);margin-top:0;">${t("bcg.intro")}</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      ${celda("promesas")}${celda("estrellas")}
      ${celda("pesosMuertos")}${celda("vacas")}
    </div>`;
}

function refrescarVistaActiva(){
  const v = vistaActivaId();
  const cargadores = { hoy: cargarHoy, inventario: () => { cargarInventario(); cargarBCG(); }, etiquetas: cargarEtiquetas, avanzado: cargarAvanzado, comisiones: cargarComisiones, clientes: cargarClientes, gastos: cargarGastos, escanear: () => { poblarSelectClientes(); poblarSelectEventos(); cargarGridVender(); }, perchas: () => window.VPerchas && window.VPerchas.cargar() };
  const fn = cargadores[v];
  if (fn) Promise.resolve(fn()).catch(err => console.error(`Error cargando vista "${v}":`, err));
}

// --- Logo header: volver a Hoy ---
const elLogoHeader = document.getElementById("logoHeader");
if (elLogoHeader) elLogoHeader.addEventListener("click", () => {
  const b = document.querySelector('nav button[data-vista="hoy"]');
  if (b) b.click();
});

// --- Switch bilingüe EN/ES ---
// Marca el idioma activo, cambia con OCI18n, y al cambiar re-traduce los nodos
// estáticos (applyStatic ya corre dentro de setLang) y re-renderiza la vista
// dinámica activa para que su contenido salga en el nuevo idioma.
(function () {
  if (!window.OCI18n) return;
  const btns = document.querySelectorAll(".oc-lang-btn");
  const marcar = () => {
    const cur = window.OCI18n.getLang();
    btns.forEach((b) => b.classList.toggle("activo", b.dataset.lang === cur));
  };
  btns.forEach((b) => b.addEventListener("click", () => {
    window.OCI18n.setLang(b.dataset.lang);
  }));
  window.addEventListener("oc-lang-change", () => {
    marcar();
    try { refrescarVistaActiva(); } catch (_) {}
  });
  marcar();
})();

// --- Nombre editable del negocio (identidad de instancia, 2026-07-08) ---
// El dueño toca el lápiz junto al título y renombra su negocio; se guarda en la
// identidad de la instancia (viaja en respaldos/sync). FAIL-SAFE TOTAL: cada
// parte va en try/catch; si algo falla, el título por defecto se queda y NADA
// más se rompe. El lápiz NO se muestra en modo demo (no es una instancia real).
(function () {
  const span = document.getElementById("oc-negocio-nombre");
  const btn = document.getElementById("oc-negocio-editar");
  const estado = document.getElementById("oc-negocio-estado");
  if (!span || !btn) return;
  /* UN SOLO DUEÑO POR ELEMENTO (JFC 2026-09-22). BUG: "aprieto el botón de
     idiomas y el header vuelve a 'My store or shelf(s)'". El <span> llevaba
     data-i18n="header.bizNameDefault" FIJO, y i18n.applyStatic() reescribe el
     textContent de TODO [data-i18n] al cambiar de idioma — sin distinguir una
     etiqueta de un DATO DEL USUARIO. Dos sistemas se peleaban el mismo
     elemento y ganaba el último: el nombre real (a veces recién llegado por
     sync desde otro aparato) se borraba con un botón local.
     REGLA: con nombre real, el span NO lleva data-i18n (i18n no lo toca); sin
     nombre, SÍ lo lleva y i18n traduce el texto por defecto al idioma nuevo.
     Todo pintado del nombre pasa por ponerNombre(). No asignar
     span.textContent a mano en otro lado o el bug vuelve.
     El typeof es a propósito: test/business-header aísla ESTE bloque con un
     span simulado sin métodos de atributo, y eso es parte de su contrato. */
  function tituloDefecto() { return (window.t && window.t("header.bizNameDefault")) || "My store or shelf(s)"; }
  function ponerNombre(nom) {
    const real = String(nom || "").trim();
    if (real) {
      if (typeof span.removeAttribute === "function") span.removeAttribute("data-i18n");
      span.textContent = real;
    } else {
      if (typeof span.setAttribute === "function") span.setAttribute("data-i18n", "header.bizNameDefault");
      span.textContent = tituloDefecto(); // en el idioma ACTUAL, no el del arranque
    }
  }
  // "¿Está mostrando el texto por defecto?" se decide por el atributo, no
  // comparando texto: la comparación fallaba tras cambiar de idioma, porque el
  // texto por defecto de antes se capturaba una sola vez al cargar.
  function esDefecto() {
    if (typeof span.hasAttribute === "function") return span.hasAttribute("data-i18n");
    return span.textContent.trim() === tituloDefecto();
  }
  let lecturaNombre = 0;
  function pintarNombreActivo() {
    try {
      const actual = window.OCTienda && window.OCTienda.nombreActivo && window.OCTienda.nombreActivo();
      const unida = window.OCTienda && window.OCTienda.esUnida && window.OCTienda.esUnida();
      const owned = !unida && JSON.parse(localStorage.getItem("f123_owned") || "null");
      const conocido = owned && owned.nombreNegocio;
      if (actual || conocido) ponerNombre(actual || conocido);
    } catch (_) {}
  }
  async function cargarNombre() {
    const lectura = ++lecturaNombre;
    pintarNombreActivo();
    try {
      const inst = await (await fetch(`${API}/instancia`)).json();
      if (lectura !== lecturaNombre) return; // un login/sync más reciente ya pintó otro cuaderno
      if (inst) {
        const unida = window.OCTienda && window.OCTienda.esUnida && window.OCTienda.esUnida();
        const owned = !unida && JSON.parse(localStorage.getItem("f123_owned") || "null");
        /* /api/instancia ya pertenece al namespace ACTIVO. También es válido
           para una tienda unida; descartarlo aquí dejaba el header vacío hasta
           que OCTienda recibiera y aplicara otra actualización de Yjs. */
        const nom = (window.OCTienda && window.OCTienda.nombreActivo && window.OCTienda.nombreActivo()) ||
          inst.nombreNegocio || (!unida && owned && owned.nombreNegocio) || "";
        ponerNombre(nom);
        // El nombre vacio durante el arranque no es un rename oficial. No
        // borrar la ultima identidad conocida ni copiar nombres de tiendas unidas.
        try { if (!unida && nom) { const o = JSON.parse(localStorage.getItem("f123_owned") || "null"); if (o && (o.nombreNegocio || "") !== nom) {
          o.nombreNegocio = nom;
          localStorage.setItem("f123_owned", JSON.stringify(o));
          // El panel lee heartbeats, no Yjs: publicar el nombre ya confirmado
          // por el cuaderno también cuando fue recuperado al entrar, no solo
          // cuando el dueño pulsó el lápiz. El Worker guarda historial previo.
          if (o.instanceId && window.OCAuth && window.OCAuth.heartbeat) window.OCAuth.heartbeat({ instanceId:o.instanceId, licenseCode:o.licenseCode || "", email:o.email || "", whatsapp:o.whatsapp || "", nombre:o.nombre || "", nombreNegocio:nom, accion:"sync-nombre" });
          window.dispatchEvent(new CustomEvent("oc-negocio-actualizado", { detail:{ nombre:nom } }));
        } } } catch (_) {}
      }
    } catch (_) {}
  }
  function actualizarLapiz() {
    try {
      const esDueno = window.OCAuth && window.OCAuth.rolActual() === "dueno";
      const esDemo = window.OCAuth && window.OCAuth.esDemo && window.OCAuth.esDemo();
      btn.style.display = (esDueno && !esDemo) ? "inline-block" : "none";
    } catch (_) { btn.style.display = "none"; }
  }
  btn.addEventListener("click", async () => {
    try {
      if (estado) estado.style.display = "none";
      const actual = span.textContent.trim();
      const _bizVal = typeof ocPrompt === "function" ? await ocPrompt(window.t("header.bizNamePrompt"), esDefecto() ? "" : actual) : prompt(window.t("header.bizNamePrompt"), esDefecto() ? "" : actual);
      const nuevo = (_bizVal || "").trim();
      if (!nuevo) return;
      const res = await fetch(`${API}/instancia/nombre`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre: nuevo }) });
      const d = await res.json();
      if (!res.ok || !d || !d.ok) throw new Error("Business name save was not confirmed");
      if (d && d.ok) {
        ponerNombre(d.nombreNegocio || nuevo);
        try { const o = JSON.parse(localStorage.getItem("f123_owned") || "null"); if (o) { o.nombreNegocio = d.nombreNegocio || nuevo; localStorage.setItem("f123_owned", JSON.stringify(o)); } } catch (_) {}
        /* HEARTBEAT AL RENOMBRAR (JFC 2026-09-15). Antes el nombre nuevo solo
           llegaba al Worker (y al panel privado de licencias) en el PRÓXIMO login;
           por eso JFC editaba "Unificada 15 de sept" y no aparecía en su lista de
           licencias. Ahora se manda de inmediato un heartbeat con el nombre nuevo:
           el panel se actualiza al toque, sin depender del sync device-to-device
           (que es otro canal). */
        try {
          const o2 = JSON.parse(localStorage.getItem("f123_owned") || "null") || {};
          if (o2.instanceId && window.OCAuth && window.OCAuth.heartbeat) {
            window.OCAuth.heartbeat({ instanceId: o2.instanceId, licenseCode: o2.licenseCode || "", email: o2.email || "", whatsapp: o2.whatsapp || "", nombre: o2.nombre || "", nombreNegocio: o2.nombreNegocio || "", accion: "rename" });
          }
        } catch (_) {}
      }
    } catch (err) {
      if (estado) { estado.textContent = window.t("header.bizNameSaveError"); estado.style.display = "block"; }
      console.error("[business-name] Save failed:", err);
    }
  });
  cargarNombre();
  window.addEventListener("oc-login", () => { cargarNombre(); actualizarLapiz(); pintarApodoHeader(); });
  // FIX v302: cuando el sync adopta un nombre nuevo (aplicarCatalogo dispara
  // oc-negocio-actualizado), refrescar el nombre DENTRO del header, no solo en el
  // candado. Antes el header adentro se quedaba con el nombre viejo hasta recargar.
  window.addEventListener("oc-negocio-actualizado", (ev) => {
    try {
      // El merge ya trae el nombre confirmado: pintarlo en el mismo tick y
      // verificar después contra el namespace activo, sin exigir refresh.
      const nombre = ev && ev.detail && String(ev.detail.nombre || "").trim();
      if (nombre) ponerNombre(nombre); // nombre llegado por sync: i18n ya no puede pisarlo
      cargarNombre();
    } catch (_) {}
  });
  window.addEventListener("oc-logout", () => { btn.style.display = "none"; const w = document.getElementById("oc-header-apodo"); if (w) w.style.display = "none"; const d = document.getElementById("oc-advanced-device-edit"); if (d) d.style.display = "none"; });
  function pintarApodoHeader() {
    const wrap = document.getElementById("oc-header-apodo");
    const txt = document.getElementById("oc-header-apodo-txt");
    if (!wrap || !txt) return;
    let apodo = "";
    try { apodo = (window.OCMicelio && window.OCMicelio.miApodo) ? (window.OCMicelio.miApodo() || "") : ""; } catch (_) {}
    txt.textContent = apodo ? window.tf("device.current", { name: apodo }) : window.t("device.name");
    wrap.style.display = "block";
    const advancedEdit = document.getElementById("oc-advanced-device-edit");
    if (advancedEdit) advancedEdit.style.display = (window.OCAuth && window.OCAuth.rolActual && window.OCAuth.rolActual()) ? "block" : "none";
  }
  const apodoBtn = document.getElementById("oc-header-apodo-btn");
  if (apodoBtn) {
    apodoBtn.addEventListener("click", async () => {
      let actual = "";
      try { actual = (window.OCMicelio && window.OCMicelio.miApodo) ? (window.OCMicelio.miApodo() || "") : ""; } catch (_) {}
      const v = typeof ocPrompt === "function" ? await ocPrompt(window.t("device.namePrompt"), actual) : prompt(window.t("device.namePrompt"), actual);
      if (v === null) return;
      try { if (window.OCMicelio && window.OCMicelio.ponerApodo) window.OCMicelio.ponerApodo(v); } catch (_) {}
      pintarApodoHeader();
    });
  }
  try { window.addEventListener("oc-micelio-cambio", pintarApodoHeader); } catch (_) {}
  try { window.addEventListener("oc-lang-change", pintarApodoHeader); } catch (_) {}
  try { const _ses = JSON.parse(sessionStorage.getItem("f123_sesion") || "null"); if (_ses && _ses.rol) { pintarApodoHeader(); actualizarLapiz(); } } catch (_) {}
})();

// --- Navegación ---
document.querySelectorAll("nav button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("nav button").forEach(b => { b.classList.remove("activo"); b.removeAttribute("aria-current"); });
    btn.classList.add("activo");
    btn.setAttribute("aria-current", "page");
    document.querySelectorAll(".vista").forEach(v => v.classList.remove("activa"));
    document.getElementById(`vista-${btn.dataset.vista}`).classList.add("activa");
    refrescarVistaActiva();
  });
});

/* F5 CONSERVA LA POSICION (JFC 2026-09-25, regla dura: "dejemos de parecer UX
   amateur"). F5 ya conservaba la sesion (sessionStorage f123_sesion); ahora
   conserva tambien la seccion, la pestana de Commissions, los desplegables
   <details> abiertos y el scroll.
   - Se guarda en sessionStorage "f123_ui_pos": vive solo en ESTA pestana, como
     la sesion. Otra pestana u otro aparato arrancan en su sitio normal.
   - Solo se restaura si la sesion YA existia al cargar la pagina (camino F5 /
     recarga por version). Un login nuevo con PIN aterriza donde siempre.
   - Cerrar sesion (oc-logout) borra la posicion. Mismo rol obligatorio: si el
     rol no coincide, no se restaura nada.
   - Un deep link #editar=... manda sobre la posicion guardada.
   - Una seccion oculta para el rol (display:none en el nav) no se restaura.
   - El scroll se reintenta ~3 s mientras la vista termina de cargar datos, y
     se corta en cuanto la persona toca, rueda o teclea: nunca pelea con ella.
   - Desplegables: por id si lo tienen; si no, por el texto de su <summary>.
   Nada de esto toca datos del negocio. Para desactivarlo: no llamar
   restaurarPosicion() en el listener oc-login de abajo. */
(function () {
  var CLAVE = "f123_ui_pos";
  var MAX_EDAD_MS = 12 * 60 * 60 * 1000;
  var restaurando = false;
  var sesAlCargar = null;
  try { sesAlCargar = JSON.parse(sessionStorage.getItem("f123_sesion") || "null"); } catch (_) {}
  try { if ("scrollRestoration" in history) history.scrollRestoration = "manual"; } catch (_) {}

  function vistaActual() { var b = document.querySelector("nav button.activo"); return b && b.dataset ? b.dataset.vista : ""; }
  function llaveDetalle(d) {
    if (d.id) return "#" + d.id;
    var sm = d.querySelector("summary");
    var txt = sm ? String(sm.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80) : "";
    return txt ? "s:" + txt : "";
  }
  function buscarDetalle(cont, llave) {
    if (llave.charAt(0) === "#") { try { return cont.querySelector(llave); } catch (_) { return null; } }
    var ds = cont.querySelectorAll("details");
    for (var i = 0; i < ds.length; i++) if (llaveDetalle(ds[i]) === llave) return ds[i];
    return null;
  }
  function guardar() {
    if (restaurando) return;
    try {
      var ses = JSON.parse(sessionStorage.getItem("f123_sesion") || "null");
      if (!ses || !ses.rol) return;
      var v = vistaActual(); if (!v) return;
      var cont = document.getElementById("vista-" + v);
      var abiertos = [];
      if (cont) cont.querySelectorAll("details").forEach(function (d) { if (d.open) { var k = llaveDetalle(d); if (k) abiertos.push(k); } });
      sessionStorage.setItem(CLAVE, JSON.stringify({ v: v, y: Math.round(window.scrollY || 0), d: abiertos,
        c: window._ocVistaComisiones || "product", rol: ses.rol, t: Date.now() }));
    } catch (_) {}
  }
  var tGuardar = null;
  function guardarPronto() { clearTimeout(tGuardar); tGuardar = setTimeout(guardar, 300); }
  window.addEventListener("scroll", guardarPronto, { passive: true });
  document.addEventListener("toggle", guardarPronto, true); // <details> abre/cierra (toggle no burbujea: captura)
  document.addEventListener("click", function (ev) { if (ev.target && ev.target.closest && ev.target.closest("nav button, [data-commissions-view]")) guardarPronto(); }, true);
  window.addEventListener("pagehide", guardar);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") guardar(); });
  window.addEventListener("oc-logout", function () { try { sessionStorage.removeItem(CLAVE); } catch (_) {} });

  function restaurarPosicion() {
    var p = null;
    try { p = JSON.parse(sessionStorage.getItem(CLAVE) || "null"); } catch (_) {}
    if (!p || !p.v || !sesAlCargar || sesAlCargar.rol !== p.rol) return;
    if (Date.now() - (Number(p.t) || 0) > MAX_EDAD_MS) return;
    if (/#editar=/i.test(location.hash || "")) return;
    var btn = document.querySelector('nav button[data-vista="' + p.v + '"]');
    if (!btn || getComputedStyle(btn).display === "none") return;
    restaurando = true;
    if (!btn.classList.contains("activo")) btn.click();
    var cortar = false, intentos = 0, y = Math.max(0, Number(p.y) || 0);
    var parar = function () { cortar = true; };
    ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (e) { window.addEventListener(e, parar, { once: true, passive: true }); });
    (function paso() {
      if (!cortar) {
        var cont = document.getElementById("vista-" + p.v);
        if (cont) (p.d || []).forEach(function (k) { var d = buscarDetalle(cont, String(k)); if (d && !d.open) d.open = true; });
        if (p.v === "comisiones" && p.c === "rack" && window._ocVistaComisiones !== "rack"
            && typeof cambiarVistaComisiones === "function" && document.querySelector('[data-commissions-view="rack"]')) cambiarVistaComisiones("rack");
        window.scrollTo(0, y);
        intentos++;
        var llego = Math.abs((window.scrollY || 0) - y) <= 2;
        if (!(llego && intentos >= 4) && intentos < 25) { setTimeout(paso, 120); return; }
      }
      restaurando = false;
      guardar();
    })();
  }
  /* Tras entrar(): el login ya hizo su aterrizaje por rol (Hoy / contable con
     setTimeout 0); la posicion guardada va despues y gana. */
  window.addEventListener("oc-login", function () { setTimeout(restaurarPosicion, 80); });
})();

/* Escanear desde Labels (JFC 2026-09-22). Vive AQUI, junto a la navegacion,
   porque de eso se trata — y NO un bloque mas arriba: test/business-header
   aisla el tramo que termina en el marcador "Navegación" con un document
   simulado minimo, asi que codigo de navegacion puesto antes de ese marcador
   revienta ese test. Se ubica por tema, no por cercania al boton.
   Reusa el boton del nav en vez de re-implementar el cambio de vista: un solo
   camino, imposible que el resaltado del menu y la vista mostrada se
   desincronicen. Si el boton del nav no existiera (un rol sin acceso a
   escanear), simplemente no pasa nada. */
document.addEventListener("click", function (ev) {
  var b = ev.target && ev.target.closest ? ev.target.closest("#btnLabelsEscanear") : null;
  if (!b) return;
  var navBtn = document.querySelector('nav button[data-vista="escanear"]');
  if (navBtn) navBtn.click();
});

// --- Alto real del header -> --riel-top (JFC 2026-08-05) ---
// BUG "se tapa el HOY": el header es position:sticky y su alto REAL crece al
// envolver en pantallas angostas, pero el riel lateral (position:fixed) se
// desplazaba con --header-h fija (104px), asi que el header tapaba HOY. Se
// mide el header real y se sincroniza --riel-top (variable SEPARADA de
// --header-h, que tambien es el min-height del header — escribir ahi crea un
// bucle de realimentacion). offsetHeight = alto por contenido (estable).
(function sincronizarAltoHeader() {
  var header = document.querySelector("header");
  if (!header) return;
  function ajustar() {
    // FIX (JFC 2026-09-15): medir SOLO el alto propio del header (rect.height), no
    // offsetTop+offsetHeight. offsetTop sumaba lo que hubiera POR ENCIMA del header
    // en el flujo (un aviso/banner que aparece al cargar), inflando --riel-top y
    // dejando el menu principal "caido", con mucho espacio antes de los botones.
    // rect.height ya captura el crecimiento del header al envolver (bug viejo "se
    // tapa HOY"), asi que no regresa. Clamp de guarda contra runaway.
    var real = Math.ceil(header.getBoundingClientRect().height) + 16;
    if (real > 300) real = 300;
    if (!real) return;
    var actual = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--riel-top"), 10) || 0;
    if (Math.abs(real - actual) > 1) document.documentElement.style.setProperty("--riel-top", real + "px");
  }
  ajustar();
  // Re-medir cuando el layout REALMENTE se asienta (fuentes, primer paint, load):
  // evita el "se inicia caido" por medir antes de tiempo. Aditivo e idempotente.
  try { requestAnimationFrame(function () { ajustar(); requestAnimationFrame(ajustar); }); } catch (_) {}
  try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(ajustar); } catch (_) {}
  window.addEventListener("load", function () { ajustar(); setTimeout(ajustar, 250); setTimeout(ajustar, 900); });
  try { var _raf = 0; new ResizeObserver(function () { if (_raf) return; _raf = requestAnimationFrame(function () { _raf = 0; ajustar(); }); }).observe(header); } catch (_) { window.addEventListener("resize", ajustar); } /* rAF: medir fuera del callback evita el bucle "ResizeObserver loop completed" */
  window.addEventListener("orientationchange", function () { setTimeout(ajustar, 120); });
  window.addEventListener("oc-login", function () { setTimeout(ajustar, 60); setTimeout(ajustar, 300); });
})();

// JFC 2026-11-12: el guardia de doble pestaña (pantalla completa y OC_TAB_READONLY) se quitó por orden de JFC.
// La integridad entre pantallas la da el control de revisión de IndexedDB (guardarConRevision).

// Mood/flavor del día para el dueño (12, voz JFC). Estable por día.
const MOODS = [
  "What you already have counts double: protect your inventory before chasing the next sale.",
  "Fine-pricing day. Look at what moves slowly and give it a reason to leave.",
  "Start with the red. Restock the urgent and the rest falls into place.",
  "Balance the till early. A clear number in the morning is worth ten at night.",
  "Your shelves are talking. See which ones perform and which ones are sleeping.",
  "Today's star is your call. Pick one product, focus on it, and push it.",
  "Less discount, more story. Sell the why, not just the price.",
  "Every sale logged right is a better decision tomorrow. Record everything.",
  "What doesn't move, weighs you down. Spot the slow items and move them before they go cold.",
  "Your margin takes care of itself only if you take care of it. Review costs today.",
  "A tidy space sells more. Ten minutes of order, a full day of clarity.",
  "Trust your colors. The signal already told you where to start.",
];

// Reloj del hero (sin clima). Se actualiza al cargar y cada 20s.
function actualizarReloj(){
  const el = document.getElementById("heroReloj");
  if (!el) return;
  el.textContent = new Date().toLocaleString(OCI18n.getLang() === "en" ? "en-US" : "es", { weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" });
}

// --- VISTA HOY ---
async function cargarHoy(){
  // Microcirugia 3 (2026-07-08): guard contra respuesta 5xx o red cortada.
  // Sin esto, data.semaforoGeneral seria undefined => hero.className = '...undefined'.
  let res, data;
  try {
    res = await fetch(`${API}/dashboard?ubicacionId=${ubicacionActual}`);
    if (!res.ok) throw new Error('Dashboard: ' + res.status);
    data = await res.json();
  } catch (err) {
    const sub = document.getElementById("heroSubtitulo");
    if (sub) sub.textContent = t("hoy.err");
    const hero = document.getElementById("heroSemaforo");
    if (hero) hero.className = "hero-semaforo tag-card hoy-unavailable";
    const title = document.getElementById("heroTitulo");
    if (title) { title.setAttribute("data-i18n", "hoy.err"); title.textContent = t("hoy.err"); }
    for (const id of ["resEntra","resSale","resGanancia","resInventario","resVentasCount","resTicketProm"]) {
      const el = document.getElementById(id); if (el) el.textContent = "—";
    }
    const alerts = document.getElementById("listaAlertas");
    if (alerts) alerts.textContent = t("hoy.err");
    const alertsTitle = document.getElementById("ocAvisosHoyTitulo");
    if (alertsTitle) alertsTitle.textContent = t("hoy.alertsHeading") + " (—)";
    const alertsPanel = document.getElementById("ocAvisosHoy");
    if (alertsPanel) alertsPanel.style.borderLeftColor = "";
    const restock = document.getElementById("ocRestockHoy");
    if (restock) restock.style.display = "none";
    const boost = document.getElementById("estrellaHoy");
    if (boost) boost.textContent = "";

    try { console.error("[cargarHoy] /dashboard fallo:", err && err.message); } catch (_) {}
    return;
  }

  const hero = document.getElementById("heroSemaforo");
  hero.className = "hero-semaforo tag-card " + data.semaforoGeneral;
  const tKey = { verde: "hoy.titulo.verde", amarillo: "hoy.titulo.amarillo", rojo: "hoy.titulo.rojo" }[data.semaforoGeneral];
  /* JFC 2026-09-22: el data-i18n del héroe apunta a la clave VIGENTE. Antes
     era fijo en "hoy.titulo.default", así que al cambiar de idioma el héroe
     perdía el mensaje del estado del día y volvía al genérico. */
  { const _ht = document.getElementById("heroTitulo"), _k = tKey || "hoy.titulo.default";
    _ht.setAttribute("data-i18n", _k); _ht.textContent = t(_k); }
  // Plata del negocio (ganancia/entra/sale/inventario): SOLO dueño. El titular
  // tampoco le revela la ganancia al encargado — solo el conteo de ventas.
  const esDuenoHoy = (window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar());
  document.getElementById("heroSubtitulo").textContent = esDuenoHoy
    ? tf("hoy.subOwner", { monto: fmtMoneyPend(data.resumenDia.gananciaHoy), n: data.resumenDia.ventasCount ?? "—" })
    : tf("hoy.subStaff", { n: data.resumenDia.ventasCount ?? "—" });
  document.querySelectorAll(".fin-dueno").forEach(el => el.style.display = esDuenoHoy ? "" : "none");

  document.getElementById("resEntra").textContent = fmtMoneyPend(data.resumenDia.entra);
  document.getElementById("resSale").textContent = fmtMoneyPend(data.resumenDia.sale);
  document.getElementById("resGanancia").textContent = fmtMoneyPend(data.resumenDia.gananciaHoy);
  document.getElementById("resInventario").textContent = fmtMoneyPend(data.resumenDia.inventarioValorizado);
  document.getElementById("resVentasCount").textContent = data.resumenDia.ventasCount ?? "—";
  // v506: con "entra" desconocido (null) el promedio tambien es desconocido; antes null/n = 0 -> "$0.00".
  const ticketProm = data.resumenDia.entra === null || data.resumenDia.entra === undefined || data.resumenDia.ventasCount == null ? null : (data.resumenDia.ventasCount > 0 ? data.resumenDia.entra / data.resumenDia.ventasCount : 0);
  document.getElementById("resTicketProm").textContent = fmtMoneyPend(ticketProm);

  const puntito = (color) => `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:currentColor;margin-right:9px;flex-shrink:0;"></span>`;
  const lista = document.getElementById("listaAlertas");
  // Obras únicas/no perecederas agotadas: mostrar un contador plegable, no
  // docenas de tarjetas rojas permanentes. No se elimina ni se re-clasifica
  // ninguna alerta: el semáforo global permanece intacto. Los perecederos
  // y cualquier señal distinta de stock cero siguen visibles arriba.
  const restockPlegado = (data.alertas || []).filter(a => a.reposicionPlegable === true);
  const alertasVisibles = (data.alertas || []).filter(a => a.reposicionPlegable !== true);
  document.getElementById("ocAvisosHoyTitulo").textContent = t("hoy.alertsHeading") + " (" + alertasVisibles.length + ")";
  const colorAviso = ["negro", "rojo", "naranja", "amarillo"].find(color => alertasVisibles.some(a => a.estado === color)) || "verde";
  document.getElementById("ocAvisosHoy").style.borderLeftColor = colorAviso === "negro" ? "var(--sim-negro-bg)" : "var(--sim-" + colorAviso + ")";
  if (data.alertas.length === 0){
    lista.innerHTML = `<li class="verde" style="background:var(--sim-verde); color:#FFFFFF; -webkit-text-fill-color:#FFFFFF; border:2px solid var(--sim-verde-dk);">${puntito()}${t("hoy.noAlerts")}</li>`;
  } else if (alertasVisibles.length) {
    lista.innerHTML = alertasVisibles.map(a =>
      `<li class="${a.estado}">${puntito()}${escHtml(a.mensaje)}</li>`
    ).join("");
  } else {
    lista.innerHTML = `<li style="background:#FFFFFF;color:var(--ink);border:1px solid var(--linea,#D7E0E8);">${t("hoy.onlyRestock")}</li>`;
  }
  const restockPanel = document.getElementById("ocRestockHoy");
  const restockList = document.getElementById("listaReposicionHoy");
  const restockTitle = document.getElementById("ocRestockHoyTitulo");
  if (restockPanel && restockList && restockTitle) {
    restockPanel.style.display = restockPlegado.length ? "" : "none";
    restockTitle.textContent = t("hoy.restockFold") + " (" + restockPlegado.length + ")";
    restockList.innerHTML = restockPlegado.map(a =>
      `<li class="${a.estado}">${puntito()}${escHtml(a.mensaje)}</li>`
    ).join("");
  }
  /* Aviso previo de rebaja por antiguedad (benchmark #3): tinta sobre claro, no mueve el semaforo. */
  if (Array.isArray(data.avisosRebaja) && data.avisosRebaja.length) {
    const _esR = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
    lista.insertAdjacentHTML("beforeend", data.avisosRebaja.map(a =>
      `<li style="background:#FFF6D6;color:#3D2E00;-webkit-text-fill-color:#3D2E00;border:2px solid #C9A100;">${puntito()}${escHtml(a.nombre)}: ${_esR ? (a.enDias <= 0 ? "hoy" : a.enDias === 1 ? "mañana" : "en " + a.enDias + " días") + " baja " + a.pct + " % (" + fmtMoney(a.precioLista) + " → " + fmtMoney(a.precioNuevo) + ")" : (a.enDias <= 0 ? "today" : a.enDias === 1 ? "tomorrow" : "in " + a.enDias + " days") + " it drops " + a.pct + " % (" + fmtMoney(a.precioLista) + " → " + fmtMoney(a.precioNuevo) + ")"}</li>`).join(""));
  }
  /* AVISO DE MERGE POR SYNC (A2, JFC 2026-09-10). Va DENTRO de Today's alerts,
     arriba del todo, con estilo verde. Se guarda en window.__syncMergeAviso al
     recibir oc-sync-merge y se pinta aquí para que sobreviva a cada re-pintado.
     Se muestra hasta la próxima recarga (es una notificación, no un estado). */
  try {
    var _sm = window.__syncMergeAviso;
    // J (fix 2026-09-11): el aviso EXPIRA (antes se re-pintaba en cada cargarHoy
    // hasta recargar). Se muestra solo dentro de los ~3 min del merge; pasado eso,
    // se descarta solo. Es una notificación, no un estado permanente.
    if (_sm && _sm.texto && (!_sm.ts || (Date.now() - _sm.ts) < 180000)) {
      var _li = document.createElement("li");
      _li.className = "verde";
      _li.setAttribute("data-sync-merge", "1");
      _li.innerHTML = puntito() + escHtml(_sm.texto);
      lista.insertBefore(_li, lista.firstChild);
    } else if (_sm && _sm.ts && (Date.now() - _sm.ts) >= 180000) {
      window.__syncMergeAviso = null; // caducó: se limpia
    }
  } catch (_) {}

  // Para impulsar hoy: productos estrella de la percha actual (encargado los ve).
  try {
    const prods = await fetch(`${API}/productos?ubicacionId=${ubicacionActual}`).then(r => r.json());
    const estrellas = (Array.isArray(prods) ? prods : []).filter(p => p.estrella && p.stockActual > 0 && !(p.perecible && p.diasParaVencer < 0));
    const cont = document.getElementById("estrellaHoy");
    if (cont) {
      const sold = document.querySelector('nav button[data-vista="escanear"]');
      const canOpenSold = sold && !sold.disabled && sold.getClientRects().length;
      const action = window.OCI18n?.locale?.().startsWith("es") ? "Vender ›" : "Sell ›";
      cont.innerHTML = estrellas.length ? `
        <h3 class="seccion">${t("hoy.boostHeading")}</h3>
        <ul class="lista-alertas">${estrellas.map(p => {
          const label = `<span><span aria-hidden="true" style="margin-right:8px;">⭐</span>${escHtml(p.nombre)} · ${p.stockActual} ${t("hoy.inStock")} · ${fmtMoney(p.precio)}</span>`;
          const content = canOpenSold ? `<button type="button" data-boost-nombre="${escHtml(p.nombre)}" style="width:100%;min-height:44px;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;padding:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;">${label}<strong>${action}</strong></button>` : label;
          return `<li class="amarillo" style="background:#FFFFFF;color:#0F1923;border:2px solid var(--sim-amarillo);">${content}</li>`;
        }).join("")}</ul>` : "";
      if (!cont.dataset.boostWired) {
        cont.dataset.boostWired = "1";
        cont.addEventListener("click", e => {
          const button = e.target.closest("button[data-boost-nombre]");
          const nav = document.querySelector('nav button[data-vista="escanear"]');
          const search = document.getElementById("venderBuscarInput");
          if (!button || !nav || nav.disabled || !nav.getClientRects().length || !search) return;
          _venderCategoriaActiva = "";
          search.value = button.dataset.boostNombre;
          nav.click();
          search.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    }
  } catch (_) { /* sin estrellas: el bloque queda vacío */ }

  // Mood/flavor del día, SOLO dueño (moodHoy tiene clase fin-dueno, ya oculta al
  // encargado arriba). Estable por día del año.
  const mood = document.getElementById("moodHoy");
  if (mood && esDuenoHoy) {
    const ahora = new Date();
    const dia = Math.floor((ahora - new Date(ahora.getFullYear(), 0, 0)) / 86400000);
    mood.innerHTML = `<div class="tag-card" style="margin-top:16px;padding:16px;border-left:5px solid var(--sim-azul);">
      <div style="font-family:var(--font-mono);font-size:13px;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px;">${t("hoy.moodLabel")}</div>
      <div style="font-family:var(--font-display);font-size:17px;color:var(--ink);line-height:1.35;">${MOODS[dia % MOODS.length]}</div>
    </div>`;
  }

  actualizarReloj();
  return true; // the active Hoy view completed its awaited render
}
if (!window.__relojInterval) window.__relojInterval = setInterval(actualizarReloj, 20000);

// --- VISTA INVENTARIO ---
document.getElementById("filtrosEstado")?.addEventListener("click", (e) => {
  if (e.target.tagName !== "BUTTON") return;
  document.querySelectorAll("#filtrosEstado button").forEach(b => b.classList.remove("activo"));
  e.target.classList.add("activo");
  filtroEstadoActual = e.target.dataset.estado;
  cargarInventario();
});

// semaforo de colores: 3 grados DENTRO de cada color (nunca un color nuevo).
// Ojo dueno: esto es una heuristica con lo unico que el cliente ya recibe
// (stockActual, perecible, fechaCaducidad). Si el backend algun dia expone
// un campo real (p.ej. p.nivelBloom, o dias sin venta en el producto), esta
// funcion lo debe preferir sobre el estimado — dejo el gancho listo abajo.
function calcularNivelBloom(p){
  if (typeof p.nivelBloom === "number") return Math.min(3, Math.max(1, p.nivelBloom));
  const stock = Number(p.stockActual) || 0;
  let diasParaVencer = null;
  if (p.perecible && p.fechaCaducidad) {
    const dias = (new Date(p.fechaCaducidad) - new Date()) / 86400000;
    if (!isNaN(dias)) diasParaVencer = dias;
  }
  switch (p.estado) {
    case "verde":
      return stock >= 15 ? 3 : stock >= 7 ? 2 : 1;
    case "amarillo":
      return stock <= 2 ? 3 : stock <= 5 ? 2 : 1;
    case "naranja":
      if (diasParaVencer !== null) return diasParaVencer <= 2 ? 3 : diasParaVencer <= 5 ? 2 : 1;
      return stock <= 1 ? 3 : stock <= 3 ? 2 : 1;
    case "rojo":
      if (stock === 0) return 3;
      if (diasParaVencer !== null && diasParaVencer <= 0) return 3;
      return 2;
    // Azul = oportunidad: mide MARGEN (precio - costo), no stock. Confirmado
    // JFC 2026-07-04. El backend ya usa 0.5 de margen como umbral para
    // marcar "azul" — aquí solo graduamos QUÉ TAN bueno es ese margen.
    // Si p.costo aún no llega del backend, cae al nivel 2 fijo de antes
    // (no rompe nada mientras se completa esa parte en mock-backend.js).
    // Negro = producto dormido: mide DÍAS SIN VENTA de verdad, ya no un
    // gris fijo. Confirmado JFC 2026-07-04. p.diasSinVenta === null quiere
    // decir "nunca se ha vendido" — el estado más muerto que existe, más
    // que cualquier número de días, así que va directo a nivel 3.
    // Si el campo aún no llega del backend (undefined), cae a nivel 2.
    case "negro": {
      if (p.diasSinVenta === null) return 3;
      if (typeof p.diasSinVenta === "number") {
        return p.diasSinVenta >= 120 ? 3 : p.diasSinVenta >= 60 ? 2 : 1;
      }
      return 2;
    }
    default:
      return 2;
  }
}

// Frase corta y humana por nivel — la voz "Amigable" metida en el propio
// indicador. Por debajo cada color sigue midiendo algo distinto y honesto
// (Alternativa B: salud de stock, urgencia, margen, abandono...), pero
// nadie tiene que aprenderse 6 métricas — la frase ya dice qué pasa, con
// un vistazo (espíritu de la Alternativa C, sin sacrificar el rigor de B).
function captionBloom(estado, nivel){
  const FRASES = {
    verde:    ["Right on time, don't let up", "Healthy stock cushion", "Plenty to last a while"],
    amarillo: ["Start thinking about restocking", "Getting close to restock time", "Last unit — don't wait any longer"],
    naranja:  ["Keep an eye on it, still time", "Don't let it slip by", "Expiring soon — move it"],
    rojo:     ["Act today", "Act today", "Emergency: out of stock"],
    negro:    ["Cooling down", "Has been dormant for a while", "Nobody has touched it in months"],
  };
  const arr = FRASES[estado];
  if (!arr) return "";
  return arr[Math.min(3, Math.max(1, nivel)) - 1] || "";
}

// FEATURE — DORMANT (retirada por JFC 2026-07-07: "la escala es INTERNA, el
// encendido va EN la tarjeta"). NO BORRAR. Dibujaba 3 segmentos del mismo
// color como indicador visible dentro de cada tarjeta; hoy el nivel se
// aplica como clase n1/n2/n3 de .caja (ver CSS de encendidos). Para
// re-habilitar: volver a llamar renderBloom() en el template de tarjeta.
function renderBloom(estado, nivel){
  const estadosValidos = ["verde","amarillo","naranja","rojo","negro"];
  if (!estadosValidos.includes(estado)) return "";
  const stops = ["bg", "", "dk"];
  const caption = captionBloom(estado, nivel);
  const barras = stops.map((stop, i) => {
      const varName = stop ? `--sim-${estado}-${stop}` : `--sim-${estado}`;
      const lit = i < nivel;
      const h = 6 + i * 4;
      return `<span style="width:16px;height:${h}px;border-radius:2px;background:var(${varName});opacity:${lit ? 1 : 0.25};border:1px solid rgba(0,0,0,0.18);display:block;"></span>`;
    }).join("");
  return `<div class="bloom-sinclair" title="Intensidad ${nivel}/3" style="display:flex;flex-direction:column;gap:3px;margin:6px 0 2px;">
    <div style="display:flex;gap:3px;align-items:flex-end;">${barras}</div>
    ${caption ? `<span style="font-size:13px;color:#3A4048;line-height:1.25;">${escHtml(caption)}</span>` : ""}
  </div>`;
}

// Filtro por nombre/SKU/categoria (Microcirugia #11, alto ROI): reduce el
// scroll en tiendas con decenas/cientos de productos. Filtra en el DOM
// (data-buscar ya trae el texto normalizado), sin fetch adicional.
function filtrarBusquedaInventario(){
  const input = document.getElementById("inputBuscarInventario");
  if (!input) return;
  const q = input.value.trim().toLowerCase();
  document.querySelectorAll("#gridInventario [data-buscar]").forEach(card => {
    card.style.display = (!q || card.dataset.buscar.includes(q)) ? "" : "none";
  });
}
(function () {
  const input = document.getElementById("inputBuscarInventario");
  if (input && !input.dataset.ocListo) {
    input.dataset.ocListo = "1";
    input.addEventListener("input", filtrarBusquedaInventario);
  }
})();

// Ordenar por columna (2026-07-29) — complementa la busqueda que ya existia.
// Estado en memoria, se pierde al recargar (es una preferencia de sesion,
// no un dato que deba sincronizarse).
const COLUMNAS_INVENTARIO = [
  { key: "nombre", label: "Name" },
  { key: "stockActual", label: "Stock" },
  { key: "precio", label: "Price" },
  { key: "categoria", label: "Category" },
  { key: "fechaCaducidad", label: "Expiry date" },
];
let _ordenInv = { col: null, asc: true };
function ordenarInventario(lista) {
  if (!_ordenInv.col) return lista;
  const col = _ordenInv.col;
  return lista.slice().sort((a, b) => {
    if (col === 'fechaCaducidad') {
      const expiry = p => window.OCBusinessReadModel.expiry(p) || '';
      const da = expiry(a), db = expiry(b);
      if (!da || !db) return da ? -1 : db ? 1 : 0;
      return _ordenInv.asc ? da.localeCompare(db) : db.localeCompare(da);
    }
    const va = a[col], vb = b[col];
    let r;
    if (typeof va === "number" && typeof vb === "number") r = va - vb;
    else r = String(va == null ? "" : va).localeCompare(String(vb == null ? "" : vb), "en", { sensitivity: "base", numeric: true });
    return _ordenInv.asc ? r : -r;
  });
}
function pintarBotonesOrdenInventario() {
  const cont = document.getElementById("ordenInventario");
  if (!cont || cont.dataset.listo) { if (cont) actualizarBotonesOrdenInventario(cont); return; }
  cont.dataset.listo = "1";
  COLUMNAS_INVENTARIO.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.ordInvCol = c.key;
    b.textContent = etiquetaOrdenInv(c);
    b.style.cssText = "font-size:13px;padding:4px 10px;border-radius:6px;border:1.5px solid var(--azul-medio,#2c4a68);background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;cursor:pointer;";
    cont.appendChild(b);
  });
  cont.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ord-inv-col]");
    if (!b) return;
    const key = b.dataset.ordInvCol;
    if (_ordenInv.col === key) _ordenInv.asc = !_ordenInv.asc;
    else { _ordenInv.col = key; _ordenInv.asc = true; }
    cargarInventario();
  });
  actualizarBotonesOrdenInventario(cont);
}
/* i18n (JFC 2026-09-24, shell 376): etiqueta de la columna desde i18n.js; c.label
   (ingles) queda de respaldo si faltara la clave. */
function etiquetaOrdenInv(c) {
  try { var k = "inv.sort." + c.key, v = window.t(k); return v && v !== k ? v : c.label; } catch (_) { return c.label; }
}
function actualizarBotonesOrdenInventario(cont) {
  cont.querySelectorAll("[data-ord-inv-col]").forEach((b) => {
    const c = COLUMNAS_INVENTARIO.find((x) => x.key === b.dataset.ordInvCol);
    const activo = _ordenInv.col === b.dataset.ordInvCol;
    b.style.background = activo ? "var(--azul-medio,#2c4a68)" : "transparent";
    b.style.color = activo ? "#fbf5e8" : "var(--azul-medio,#2c4a68)";
    b.style.setProperty("-webkit-text-fill-color", activo ? "#fbf5e8" : "var(--azul-medio,#2c4a68)");
    b.textContent = etiquetaOrdenInv(c) + (activo ? (_ordenInv.asc ? " ↑" : " ↓") : "");
  });
}



/* Compatibilidad con variantes anteriores a v325: derivaban la familia del
   prefijo del SKU (ALM5-V2 -> ALM5). Las nuevas guardan familiaId dentro de
   cada producto, que es estable aunque luego se edite el SKU. */
function familiaDe(sku) {
  var s = String(sku || "").trim();
  var i = s.indexOf("-");
  return i > 0 ? s.slice(0, i).toUpperCase() : "";
}

/* Las variantes nuevas llevan familiaId explicita y estable. El prefijo del
   SKU queda como compatibilidad para las familias creadas antes de v325. */
function familiaDeProducto(p) {
  return String((p && p.familiaId) || familiaDe(p && p.sku) || "").trim().toUpperCase();
}

/* Eslabon 2 de la cadena de respaldo: la foto de otra variante de la misma
   familia. Solo mira el array que la cuadricula YA tiene cargado, no pide nada
   a la red ni a IndexedDB. Devuelve null si no hay, y ahi entra el eslabon 3. */
function fotoDeLaFamilia(p, todos) {
  var fam = familiaDeProducto(p);
  if (!fam || !Array.isArray(todos)) return null;
  for (var i = 0; i < todos.length; i++) {
    var o = todos[i];
    if (o && o.foto && o.id !== p.id && familiaDeProducto(o) === fam) return o.foto;
  }
  return null;
}

/* Iniciales para el eslabon 3. Dos letras cuando el nombre tiene dos palabras
   utiles, para que dos variantes no queden con la misma letra sola. */
function inicialesDe(nombre) {
  var partes = String(nombre || "?").trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return "?";
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return (partes[0][0] + partes[1][0]).toUpperCase();
}

/* Arma el bloque visual completo. Las iniciales van SIEMPRE debajo; la imagen
   encima, y si falla se borra a si misma con onerror. Sin estado, sin timers y
   sin ninguna rama que pueda dejar la tarjeta en blanco. */
function bloqueFoto(p, todos) {
  var propia = p && p.foto ? p.foto : null;
  var heredada = propia ? null : fotoDeLaFamilia(p, todos);
  var src = propia || heredada;
  var html = '<div class="fotowrap"><span class="iniciales">' + escHtml(inicialesDe(p && p.nombre)) + "</span>";
  if (src) {
    /* JFC 2026-10-01 (variante "Spray de la verdad - Bourgeois" quedo gris): si la
       foto PROPIA no abre, antes se borraba y quedaban solo las iniciales, sin aviso.
       Ahora cae a la foto de la familia con su marca; si tampoco hay, iniciales. */
    var respaldo = propia ? fotoDeLaFamilia(p, todos) : null;
    var onerr = respaldo
      ? "if(this.dataset.r){this.remove();}else{try{OCSalud.fallo('inventario','foto-no-abre')}catch(e){}this.dataset.r=1;this.src=this.dataset.fam;var m=document.createElement('span');m.className='heredada';m.textContent='foto de la familia';this.parentNode.appendChild(m);}"
      : "try{OCSalud.fallo('inventario','foto-no-abre')}catch(e){}this.remove()";
    html += '<img src="' + escHtml(src) + '"' + (respaldo ? ' data-fam="' + escHtml(respaldo) + '"' : '') + ' alt="" loading="lazy" decoding="async" onerror="' + onerr + '">';
    if (heredada) html += '<span class="heredada">foto de la familia</span>';
  }
  return html + "</div>";
}

/* ============================================================================
   M6 y M7 del plan de variantes (2026-08-14).

   M6, AGRUPAR SIN FUSIONAR. El total por familia es SIEMPRE derivado: se suma
   al pintar y no se guarda en ningun lado. Misma regla que rige saldos y planes
   de pago en esta app: un total guardado es un total que puede mentir.
   El agrupamiento es una PREFERENCIA DE VISTA y vive en localStorage, aparte
   del inventario. Si se corrompe, la lista vuelve a plana y no se pierde un
   solo dato de negocio.

   M7, ALTA DE VARIANTE. Duplica lo que se repite y deja en cero lo que no.
   Stock en cero es el valor seguro: si el duplicado sale mal, lo peor que pasa
   es que aparece un producto vacio que se borra. Nunca aparece stock que nadie
   compro.
   ============================================================================ */
var PP_AGRUPAR_KEY = "f123_inv_agrupar_familias";
try {
  if (localStorage.getItem(PP_AGRUPAR_KEY) === null) {
    const anterior = localStorage.getItem("amg_inv_agrupar_familias"); // VIEJA: retain the previous preference, never write the other app's key.
    if (anterior !== null) localStorage.setItem(PP_AGRUPAR_KEY, anterior);
  }
} catch (_) {}

function agruparFamiliasActivo() {
  try { return localStorage.getItem(PP_AGRUPAR_KEY) === "1"; } catch (_) { return false; }
}
function fijarAgruparFamilias(v) {
  try { localStorage.setItem(PP_AGRUPAR_KEY, v ? "1" : "0"); } catch (_) {}
}

/* Devuelve las familias con mas de un miembro y su total DERIVADO. Los
   productos sueltos no forman familia: agrupar de a uno solo agrega ruido. */
function resumenFamilias(productos) {
  var mapa = {};
  (productos || []).forEach(function (p) {
    var f = familiaDeProducto(p);
    if (!f) return;
    (mapa[f] = mapa[f] || []).push(p);
  });
  var out = [];
  Object.keys(mapa).sort().forEach(function (f) {
    if (mapa[f].length < 2) return;
    out.push({
      familia: f,
      variantes: mapa[f].length,
      unidades: window.OCBusinessReadModel.inventory(mapa[f]).units
    });
  });
  return out;
}

/* Encabezado con el resumen. Se pinta ARRIBA del grid y no lo altera: si esta
   funcion fallara, la cuadricula sigue exactamente igual. */
function pintarResumenFamilias(productos) {
  var cont = document.getElementById("invFamilias");
  if (!cont) return;
  if (!agruparFamiliasActivo()) { cont.innerHTML = ""; return; }
  _ultimosProductosFam = productos;
  var fams = resumenFamilias(productos);
  if (!fams.length) { cont.innerHTML = ""; return; }
  // i18n (shell 376): antes "variantes · u." fijo en espanol.
  cont.innerHTML = fams.map(function (f) {
    return '<button type="button" class="fam-chip" data-fam="' + escHtml(f.familia) + '">' +
      escHtml(f.familia) + " · " + escHtml(window.tf("inv.famChip", { n: f.variantes, u: f.unidades === null ? t('inv.stockPending') : f.unidades })) + "</button>";
  }).join("");
}
var _ultimosProductosFam = null;
/* Al cambiar de idioma: re-etiquetar botones de orden (se crean una sola vez) y chips de familia. */
window.addEventListener("oc-lang-change", function () {
  try {
    var ord = document.getElementById("ordenInventario");
    if (ord && ord.dataset.listo) actualizarBotonesOrdenInventario(ord);
    if (_ultimosProductosFam) pintarResumenFamilias(_ultimosProductosFam);
  } catch (_) {}
});

/* Alta robusta de variante (v325). Reutiliza el formulario probado de alta,
   pero explicita la dimension y el valor. Nunca copia stock, barcode, ventas
   ni foto. El backend vuelve a validar unicidad para cubrir doble toque y dos
   dispositivos creando a la vez. */
async function duplicarComoVariante(id) {
  try {
    var p = await (await fetch(API + "/productos/" + id)).json();
    if (!p || p.error) throw new Error((p && p.error) || "no se pudo leer el producto");
    await abrirAltaProducto();
    var scope = document.getElementById(fichaTargetActual) || document;
    var set = function (sel, v) { var e = scope.querySelector(sel); if (e) e.value = v; };
    var es = document.documentElement.lang === "es";
    var titulo = scope.querySelector(".ficha-producto .titulo");
    if (titulo) titulo.textContent = es ? "Crear variante" : "Create variant";
    var panel = document.createElement("div");
    panel.className = "tag-card";
    panel.style.cssText = "margin:10px 0;padding:12px;text-align:left;border:2px solid var(--azul-medio);";
    panel.innerHTML = '<strong>' + (es ? 'Producto base: ' : 'Base product: ') + escHtml(p.nombre || '') + '</strong>' +
      '<p style="margin:6px 0 10px;font-size:13px;">' + (es ? 'Copia precios y configuración. El código y el stock son propios de esta variante.' : 'Prices and settings are copied. This variant gets its own code and stock.') + '</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;">' +
        '<label style="flex:1;min-width:130px;font-size:14px;">' + (es ? 'Atributo' : 'Attribute') + '<br><select id="np-variante-atributo" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"><option value="color">Color</option><option value="size">' + (es ? 'Talla / tamaño' : 'Size') + '</option><option value="material">Material</option><option value="style">' + (es ? 'Estilo' : 'Style') + '</option><option value="flavor">' + (es ? 'Sabor' : 'Flavor') + '</option><option value="other">' + (es ? 'Otro' : 'Other') + '</option></select></label>' +
        '<label style="flex:1;min-width:150px;font-size:14px;">' + (es ? 'Valor de la variante' : 'Variant value') + '<br><input id="np-chip" maxlength="40" autocomplete="off" placeholder="' + (es ? 'Ej: azul, mediana' : 'E.g. blue, medium') + '" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>' +
      '</div><input id="np-familia-id" type="hidden"><input id="np-producto-base-id" type="hidden"><input id="np-sku" type="hidden">';
    var card = scope.querySelector(".ficha-producto");
    if (card && titulo) titulo.insertAdjacentElement("afterend", panel);
    var familia = familiaDeProducto(p) || String(p.sku || p.barcode || p.id).trim().toUpperCase();
    set("#np-familia-id", familia);
    set("#np-producto-base-id", p.id);
    set("#np-nombre", p.nombre || "");
    set("#np-categoria", p.categoria || "");
    set("#np-precio", p.precio != null ? p.precio : "");
    set("#np-costo", p.costo != null ? p.costo : "");
    set("#np-proveedor", p.proveedor || "");
    set("#np-precio-casa", p.precioCasa != null ? p.precioCasa : "");
    set("#np-precio-reserva", p.precioReserva ?? "");
    set("#np-precio-walkin", p.precioWalkIn ?? "");
    set("#np-ubicacion", p.ubicacionId || "todas");
    set("#np-tipo-proveedor", p.tipoProveedor || "compra");
    set("#np-comisionista", p.comisionistaId || "");
    set("#np-pct-asociado", p.pctAsociado != null ? p.pctAsociado : "");
    set("#np-tipo-producto", p.tipoProducto || "normal");
    set("#np-serving-ml", p.servingMl || 50);
    set("#np-botella-ml", p.botellaMl || 750);
    set("#np-fecha-evento", p.fechaEvento || "");
    var tipo = scope.querySelector("#np-tipo-producto");
    if (tipo) tipo.dispatchEvent(new Event("change"));
    var perecible = scope.querySelector("#np-perecible");
    if (perecible) { perecible.checked = !!p.perecible; perecible.dispatchEvent(new Event("change")); }
    var exento = scope.querySelector("#np-exento");
    if (exento) exento.checked = !!p.exentoImpuesto;
    var unica = scope.querySelector("#np-unica");
    if (unica) unica.checked = p.avisosPlegados !== false;
    set("#np-fecha", p.fechaCaducidad || "");
    set("#np-metodo", p.metodoCosteo || "FIFO");
    set("#np-stock", 0);              // el valor seguro, siempre
    set("#np-barcode", "");           // el codigo NO se duplica: es unico
    set("#np-chip", "");
    var chip = scope.querySelector("#np-chip");
    if (chip) {
      chip.addEventListener("input", function () {
        var valor = chip.value.trim();
        var slug = valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
        set("#np-nombre", valor ? (p.nombre + " — " + valor) : p.nombre);
        set("#np-sku", slug ? (familia + "-" + slug) : "");
      });
      chip.focus();
    }
  } catch (e) {
    try { console.error("duplicar variante:", e); } catch (_) {}
    const _msgVarFail = (typeof window.t === "function") ? window.t("inv.variantPrepFailed") : "Could not prepare the variant.";
    if (typeof ocAlert === "function") ocAlert(_msgVarFail);
    else alert(_msgVarFail);
  }
}

// Ver archivados (JFC/Belén 2026-09-08): alterna el grid entre inventario activo
// y la lista de productos/eventos archivados (para restaurarlos).
var _verArchivados = false;
function toggleVerArchivados(){ _verArchivados = !_verArchivados; cargarInventario(); }
/* v637: keep unchanged inventory cards mounted on remote sync.
   The original full rebuild detached 300+ cards and their lazy images on
   EVERY single-product update. Compare the exact rendered HTML instead:
   edits, role/language changes, inherited photos and sort order stay correct.
   No business data, storage or sync semantics are changed. */
var _inventarioHtmlPorNodo = new WeakMap();
function reconciliarGridInventario(grid, toggle, tarjetas) {
  var vistos = new Set(), anteriores = new Map();
  for (var item of tarjetas) {
    if (!item || !item.id || vistos.has(item.id)) {
      grid.innerHTML = toggle + tarjetas.map(function (t) { return t.html; }).join("");
      return;
    }
    vistos.add(item.id);
  }
  for (var viejo of grid.children) {
    var id = viejo.getAttribute("data-inv-id");
    if (id) anteriores.set(id, viejo);
  }
  // First paint remains a single HTML parse, as before.
  if (!anteriores.size) {
    grid.innerHTML = toggle + tarjetas.map(function (t) { return t.html; }).join("");
    if (grid.firstElementChild) _inventarioHtmlPorNodo.set(grid.firstElementChild, toggle);
    for (var j = 0; j < tarjetas.length; j++)
      if (grid.children[j + 1]) _inventarioHtmlPorNodo.set(grid.children[j + 1], tarjetas[j].html);
    return;
  }
  function crear(html) {
    var t = document.createElement("template");
    t.innerHTML = html;
    return t.content.firstElementChild;
  }
  var encabezado = grid.firstElementChild;
  if (!encabezado || _inventarioHtmlPorNodo.get(encabezado) !== toggle) {
    encabezado = crear(toggle);
    if (!encabezado) { grid.innerHTML = toggle + tarjetas.map(function (t) { return t.html; }).join(""); return; }
    _inventarioHtmlPorNodo.set(encabezado, toggle);
  }
  var siguientes = [encabezado];
  for (var tarjeta of tarjetas) {
    var existente = anteriores.get(tarjeta.id);
    if (existente && _inventarioHtmlPorNodo.get(existente) === tarjeta.html) {
      siguientes.push(existente);
    } else {
      var nuevo = crear(tarjeta.html);
      if (!nuevo || nuevo.getAttribute("data-inv-id") !== tarjeta.id) {
        grid.innerHTML = toggle + tarjetas.map(function (t) { return t.html; }).join("");
        return;
      }
      _inventarioHtmlPorNodo.set(nuevo, tarjeta.html);
      // Stock-only changes must not temporarily double the card or jump the iOS scroll anchor.
      // Replace the SAME keyed card in place; the ordering pass below still handles real reorders.
      if (existente) existente.replaceWith(nuevo);
      siguientes.push(nuevo);
    }
  }
  for (var i = 0; i < siguientes.length; i++)
    if (grid.children[i] !== siguientes[i]) grid.insertBefore(siguientes[i], grid.children[i] || null);
  while (grid.children.length > siguientes.length) grid.lastElementChild.remove();
}

var _invCargaRevision = 0;
async function cargarInventario(){
  const _miCargaInventario = ++_invCargaRevision;
  // El "+" de alta libre es del dueno; el encargado ni lo ve (dos capas).
  const btnAlta = document.getElementById("btnAltaProducto");
  if (btnAlta) btnAlta.style.display = (window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar()) ? "" : "none";
  try { ocMontarTraslado("oc-traslado-inv"); } catch (_) {} // panel de traslado al fondo
  let url = `${API}/productos?ubicacionId=${ubicacionActual}`;
  if (filtroEstadoActual) url += `&estado=${filtroEstadoActual}`;
  if (_verArchivados) url += `&soloArchivados=1`;
  const grid = document.getElementById("gridInventario");
  // Barra de alternancia archivados (alta legibilidad, tinta sobre naranja de precaución).
  const _toggleArch = `<div style="grid-column:1/-1;margin:0 0 10px;">
    <button type="button" onclick="toggleVerArchivados()" style="font-size:13px;font-weight:700;padding:7px 14px;border:2px solid var(--rust,#E86040);border-radius:6px;background:${_verArchivados ? "var(--rust,#E86040)" : "transparent"};color:${_verArchivados ? "#fff" : "var(--rust-ink,#A84300)"};cursor:pointer;">${_verArchivados ? "← Back to inventory" : "Show archived"}</button>
    ${_verArchivados ? '<span style="margin-left:10px;font-size:13px;font-weight:700;color:var(--ink,#211c14);">Archived products &amp; events — tap one, then “Unarchive” to restore.</span>' : ""}
  </div>`;
  let productos;
  try {
    const res = await fetch(url);
    productos = await res.json();
  } catch (_) {
    // An older failed fetch must not wipe a newer successfully rendered Inventory.
    if (_miCargaInventario !== _invCargaRevision) return;
    grid.innerHTML = _toggleArch + `<p>${t("inv.loadError")}</p>`;
    return;
  }
  // Latest started request owns the DOM; never show a late stale inventory snapshot.
  if (_miCargaInventario !== _invCargaRevision) return;
  if (!Array.isArray(productos)){
    grid.innerHTML = _toggleArch + `<p>${t("inv.readError")}</p>`;
    return;
  }
  if (productos.length === 0){
    grid.innerHTML = _toggleArch + `<p>${_verArchivados ? "No archived products or events." : t("inv.emptyFilter")}</p>`;
    return;
  }
  const esDuenoInv = (window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar());
  productos = ordenarInventario(productos);
  pintarBotonesOrdenInventario();
  const tarjetasInv = productos.map(p => ({ id: String(p.id), html: `
    <div class="caja tag-card ${p.estado} n${calcularNivelBloom(p)}" data-inv-id="${escHtml(p.id)}" data-buscar="${escHtml(`${p.nombre} ${p.sku} ${p.categoria}`.toLowerCase())}">
      ${p.estrella ? '<span class="estrella-badge">⭐</span>' : ''}
      <div onclick="abrirFichaDesdeInventario(${argHtml(p.id)})" style="cursor:pointer;">
        ${bloqueFoto(p, productos)}
        <div class="nombre">${escHtml(p.nombre)}${p.perecible ? ' 🕓' : ''}</div>
        <div class="detalle">${escHtml(p.categoria)} · ${escHtml(p.sku)}</div>
        ${p.chip ? `<span class="chip-var">${escHtml(p.chip)}</span>` : ""}
        <div class="stock">${window.OCBusinessReadModel.stock(p).known ? window.OCBusinessReadModel.stock(p).units : escHtml(t('inv.stockPending'))}</div>
        ${p.perecible ? `<div class="detalle" style="font-weight:700;">${escHtml(t('form.expiryDate'))}: ${escHtml(window.OCBusinessReadModel.expiry(p) || t('inv.expiryMissing'))}</div>` : ''}
        ${p.stockDeficit > 0 ? `<div class="oc-deficit" role="alert" style="margin:6px 0;padding:8px 10px;background:#FFFFFF;color:#7C1024;border:2px solid #C41E3A;border-radius:8px;font-size:15px;font-weight:700;line-height:1.35;">${escHtml(tf("inv.deficit", {n: p.stockDeficit}))}</div>` : ""}
        <div class="detalle">${escHtml(p.mensaje)}</div>
      </div>
      <!-- Ajuste rápido de stock sin escanear -->
      <div class="ajuste-rapido" onclick="event.stopPropagation()" style="margin-top:8px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <button data-ajuste-menos="${escHtml(p.id)}" title="${t('inv.removeOne')}" aria-label="${t('inv.removeOne')}" style="width:36px;height:36px;border-radius:50%;border:2px solid currentColor;background:transparent;color:inherit;font-size:18px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;">−</button>
        <button data-ajuste-mas="${escHtml(p.id)}" title="${t('inv.addOne')}" aria-label="${t('inv.addOne')}" style="width:36px;height:36px;border-radius:50%;border:2px solid currentColor;background:transparent;color:inherit;font-size:18px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;">+</button>
        ${esDuenoInv ? `<button data-estrella-toggle="${escHtml(p.id)}" title="${p.estrella ? t('inv.starRemove') : t('inv.starAdd')}" aria-label="${p.estrella ? t('inv.starRemove') : t('inv.starAdd')}" style="width:36px;height:36px;border-radius:50%;border:2px solid currentColor;background:transparent;color:inherit;font-size:16px;cursor:pointer;">${p.estrella ? '★' : '☆'}</button>` : ''}
        ${esDuenoInv ? `<button data-editar-directo="${escHtml(p.id)}" title="${t('inv.editTooltip')}" aria-label="${t('inv.editTooltip')}" style="width:36px;height:36px;border-radius:50%;border:2px solid currentColor;background:transparent;color:inherit;font-size:15px;cursor:pointer;">✏️</button>` : ''}
      </div>
    </div>
  ` }));
  reconciliarGridInventario(grid, _toggleArch, tarjetasInv);
  /* M6: el interruptor solo aparece si de verdad HAY familias que agrupar.
     Un negocio sin variantes no ve nada nuevo, que es la prueba M9. */
  try {
    var _wrap = document.getElementById("invAgruparWrap");
    var _chk = document.getElementById("invAgrupar");
    var _hayFam = resumenFamilias(productos).length > 0;
    if (_wrap) _wrap.style.display = _hayFam ? "flex" : "none";
    if (_chk && !_chk.dataset.listo) {
      _chk.dataset.listo = "1";
      _chk.checked = agruparFamiliasActivo();
      _chk.addEventListener("change", function () { fijarAgruparFamilias(_chk.checked); cargarInventario(); });
    }
    pintarResumenFamilias(productos);
  } catch (_) { /* el resumen es decoracion: nunca puede tumbar el grid */ }
  filtrarBusquedaInventario();
  grid.querySelectorAll("[data-editar-directo]").forEach(btn => {
    if (btn.__ocInvListener) return;
    btn.__ocInvListener = true;
    btn.addEventListener("click", (ev) => { ev.stopPropagation(); abrirEdicionDesdeInventario(btn.dataset.editarDirecto); });
  });

  /* M7: un solo listener delegado, marcado con dataset para no re-atarlo. */
  if (!grid.dataset.varianteListo) {
    grid.dataset.varianteListo = "1";
    grid.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-variante]");
      if (!b) return;
      ev.stopPropagation();
      duplicarComoVariante(b.dataset.variante);
    });
  }
  // Ajuste rápido +/- stock sin escanear. Pide motivo, deja log para el dueño.
  grid.querySelectorAll("[data-ajuste-menos],[data-ajuste-mas]").forEach(btn => {
    if (btn.__ocInvListener) return;
    btn.__ocInvListener = true;
    btn.addEventListener("click", async () => {
      const esMenos = btn.hasAttribute("data-ajuste-menos");
      const id = esMenos ? btn.dataset.ajusteMenos : btn.dataset.ajusteMas;
      const delta = esMenos ? -1 : 1;
      // JFC 2026-11-02: owner/admin + opens the quantity box (add N or set to this count); staff keep +1/-1.
      if (!esMenos && esDuenoInv) return ajustarConCajita(id);
      // Dropdown de motivos estandarizados (idea Omar 2026-07-12) en vez de prompt() libre.
      const motivo = await pedirMotivoAjuste(delta);
      if (!motivo) return;
      // C111: preserve one cryptographic id per click across browser retries.
      const _idAjusteRapido = typeof crypto !== "undefined" && crypto &&
        typeof crypto.randomUUID === "function" ? "adj-" + crypto.randomUUID() : "";
      // Microcirugia 8 (2026-07-08): red cortada dejaba el boton como si nada.
      let res8, r8;
      try {
        res8 = await fetch(`${API}/productos/${id}/ajustar`, {
          method:"POST", headers:{"Content-Type":"application/json"},
          body: JSON.stringify({ delta, motivo, ...(_idAjusteRapido ? { opId: _idAjusteRapido } : {}) })
        });
        r8 = await res8.json();
      } catch (_) { await ocAlert('Could not adjust stock. Try again.'); return; }
      if (!res8.ok){ await ocAlert(r8.error); return; }
      // Keep Today notices/starred stock in sync with the confirmed local adjustment.
      // These are read-only GETs: never replay a movement or financial event.
      await cargarInventario();
    });
  });

  // JFC 2026-11-01: owner/admin quantity box. "Add/remove N" is a normal movement (asks the reason);
  // "Set to N" is a physical count (new stock epoch; the latest count wins on every device).
  async function ajustarConCajita(id) {
      const elegido = await pedirCantidadStock();
      if (!elegido) return;
      let body;
      if (elegido.modo === "fijar") body = { stockFisico: elegido.n, motivo: t("inv.qtySetReason") };
      else {
        const motivo = await pedirMotivoAjuste(elegido.n);
        if (!motivo) return;
        body = { delta: elegido.n, motivo };
      }
      // C111: stable operation identity for this manual quantity/physical count.
      const _idAjusteCaja = typeof crypto !== "undefined" && crypto &&
        typeof crypto.randomUUID === "function" ? "adj-" + crypto.randomUUID() : "";
      if (_idAjusteCaja) body.opId = _idAjusteCaja;
      let res, r;
      try {
        res = await fetch(`${API}/productos/${id}/ajustar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        r = await res.json();
      } catch (_) { await ocAlert(t("inv.qtyNetwork")); return; }
      if (!res.ok) { await ocAlert(r.error); return; }
      await cargarInventario();
  }

  // Estrella: dueño marca/desmarca productos para que el encargado los promueva
  grid.querySelectorAll("[data-estrella-toggle]").forEach(btn => {
    if (btn.__ocInvListener) return;
    btn.__ocInvListener = true;
    btn.addEventListener("click", async () => {
      const id = btn.dataset.estrellaToggle;
      const res = await fetch(`${API}/productos/${id}/estrella`, {
        method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"
      });
      const r = await res.json();
      if (!res.ok){ await ocAlert(r.error); return; }
      cargarInventario();
    });
  });

  // Log de movimientos recientes: SOLO dueño — anti-descuadre de stock
  const secLog = document.getElementById("seccionLogAjustes");
  if (secLog) {
    secLog.style.display = esDuenoInv ? "" : "none";
    if (esDuenoInv) cargarLogAjustes();
  }
  // Perchas: 2da parte de Inventario, SOLO dueño
  const secPerchas = document.getElementById("seccionPerchas");
  if (secPerchas) {
    secPerchas.style.display = esDuenoInv ? "" : "none";
    if (esDuenoInv) cargarPerchas();
  }
}

// Escapa HTML — el log muestra "motivo" tecleado por el encargado (via prompt),
// nunca debe insertarse crudo en innerHTML (riesgo de XSS almacenado).
function escHtml(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function argHtml(s) {
  return escHtml(JSON.stringify(String(s)));
}

// ============================================================================
// MOTIVOS ESTANDARIZADOS DEL AJUSTE +/- (idea Omar 2026-07-12)
// Reemplaza el prompt() de open-text por un dropdown de opciones fijas: labels
// consistentes en el log del dueño en vez de texto libre que cada encargado
// teclea distinto. "Otro…" revela un campo de texto para el caso no previsto.
// Para cambiar/agregar opciones: editar MOTIVOS_AJUSTE. No borrar "Otro".
// ============================================================================
const MOTIVOS_AJUSTE = {
  get mas()   { return [t("motivo.newInv"), t("motivo.custReturn"), t("motivo.correction")]; },
  get menos() { return [t("motivo.damage"), t("motivo.consumed"), t("motivo.correction")]; },
};
// Devuelve Promise<string|null> con el motivo elegido (o null si se cancela).
function pedirCantidadStock(){
  return new Promise((resolve) => {
    let modal = document.getElementById("oc-cantidad-modal");
    if (!modal){
      modal = document.createElement("div");
      modal.id = "oc-cantidad-modal";
      modal.style.cssText = "position:fixed;inset:0;z-index:9998;background:rgba(21,40,64,.85);display:none;align-items:flex-end;justify-content:center;";
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div role="dialog" aria-modal="true" aria-labelledby="oc-cant-tit" style="background:#FFFFFF;color:#152840;width:100%;max-width:560px;max-height:100%;overflow-y:auto;box-sizing:border-box;border-radius:16px 16px 0 0;padding:20px 18px calc(28px + env(safe-area-inset-bottom));">
        <strong id="oc-cant-tit" style="display:block;font-size:18px;margin-bottom:12px;">${t("inv.qtyTitle")}</strong>
        <label style="display:block;font-size:15px;font-weight:700;margin-bottom:6px;" for="oc-cant-n">${t("inv.qtyLabel")}</label>
        <input id="oc-cant-n" type="number" inputmode="numeric" step="1" style="display:block;width:100%;padding:12px;border:2px solid #152840;border-radius:8px;font-size:18px;box-sizing:border-box;color:#152840;background:#FFFFFF;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          ${[1, 5, 10].map(n => `<button type="button" data-cant-atajo="${n}" style="min-height:44px;min-width:44px;border:2px solid #152840;border-radius:8px;background:#FFFFFF;color:#152840;font-weight:700;cursor:pointer;">+${n}</button>`).join("")}
        </div>
        <div data-cant-err role="alert" style="display:none;margin-top:8px;color:#7C1024;font-weight:700;font-size:14px;"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
          <button data-cant-sumar style="flex:1;min-height:44px;padding:10px 14px;border:2px solid #152840;border-radius:8px;background:#FFFFFF;color:#152840;font-size:15px;font-weight:700;cursor:pointer;">${t("inv.qtyAdd")}</button>
          <button data-cant-fijar style="flex:1;min-height:44px;padding:10px 14px;border:2px solid #152840;border-radius:8px;background:#152840;color:#FFFFFF;font-size:15px;font-weight:700;cursor:pointer;">${t("inv.qtySet")}</button>
        </div>
        <button data-cant-cancel style="margin-top:10px;min-height:44px;width:100%;border:none;background:transparent;color:#152840;font-size:15px;font-weight:700;text-decoration:underline;cursor:pointer;">${t("inv.qtyCancel")}</button>
      </div>`;
    modal.style.display = "flex";
    const input = modal.querySelector("#oc-cant-n"), err = modal.querySelector("[data-cant-err]");
    // The keyboard can shrink/pan the visible area without resizing the layout viewport (iOS).
    const viewport = window.visualViewport;
    const ajustarViewport = () => {
      modal.style.top = (viewport ? viewport.offsetTop : 0) + "px";
      modal.style.bottom = (viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0) + "px";
    };
    ajustarViewport();
    if (viewport) { viewport.addEventListener("resize", ajustarViewport); viewport.addEventListener("scroll", ajustarViewport); }
    setTimeout(() => { try { input.focus(); } catch (_) {} }, 0);
    const cerrar = (val) => {
      if (viewport) { viewport.removeEventListener("resize", ajustarViewport); viewport.removeEventListener("scroll", ajustarViewport); }
      modal.onkeydown = null;
      modal.onclick = null;
      modal.style.display = "none"; resolve(val);
    };
    const leer = (modo) => {
      const n = Number(input.value);
      const valido = input.value.trim() !== "" && Number.isInteger(n) && (modo === "fijar" ? n >= 0 : n !== 0);
      if (!valido) { err.textContent = modo === "fijar" ? t("inv.qtyInvalidSet") : t("inv.qtyInvalidAdd"); err.style.display = "block"; return; }
      cerrar({ modo, n });
    };
    modal.querySelectorAll("[data-cant-atajo]").forEach(b => {
      b.onclick = () => { input.value = b.dataset.cantAtajo; err.style.display = "none"; };
    });
    modal.onkeydown = ev => {
      if (ev.isComposing || ev.defaultPrevented) return;
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cerrar(null); }
      if (ev.key === "Enter" && !ev.repeat && ev.target === input) {
        ev.preventDefault();
        leer("sumar");
      }
    };
    modal.querySelector("[data-cant-sumar]").onclick = () => leer("sumar");
    modal.querySelector("[data-cant-fijar]").onclick = () => leer("fijar");
    modal.querySelector("[data-cant-cancel]").onclick = () => cerrar(null);
    modal.onclick = (e) => { if (e.target === modal) cerrar(null); };
  });
}
function pedirMotivoAjuste(delta){
  return new Promise((resolve) => {
    const esMas = delta > 0;
    const opciones = esMas ? MOTIVOS_AJUSTE.mas : MOTIVOS_AJUSTE.menos;
    let modal = document.getElementById("oc-motivo-modal");
    if (modal && modal.style.display === "flex") { resolve(null); return; }
    if (!modal){
      modal = document.createElement("div");
      modal.id = "oc-motivo-modal";
      modal.style.cssText = "position:fixed;inset:0;z-index:9998;background:rgba(21,40,64,.85);display:none;align-items:flex-end;justify-content:center;";
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div style="background:var(--blanco-calido,#fbf5e8);width:100%;max-width:560px;border-radius:16px 16px 0 0;padding:20px 18px 28px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
          <strong style="font-family:var(--font-display);font-size:18px;color:var(--ink);flex:1;">${esMas ? t("motivo.addTitle") : t("motivo.removeTitle")}</strong>
          <button data-mot-cancel style="font-size:14px;padding:6px 12px;border-radius:8px;border:2px solid var(--azul-medio,#2c4a68);background:var(--azul-medio,#2c4a68);color:#fbf5e8;cursor:pointer;">${t("motivo.cancel")}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${opciones.map(o => `<button data-mot="${escHtml(o)}" style="padding:12px 14px;border:2px solid var(--azul-medio,#2c4a68);border-radius:8px;background:#fff;color:var(--ink);font-size:15px;font-weight:700;cursor:pointer;text-align:left;">${escHtml(o)}</button>`).join("")}
          <button data-mot-otro style="padding:12px 14px;border:2px dashed var(--azul-medio,#2c4a68);border-radius:8px;background:transparent;color:var(--ink);font-size:15px;font-weight:700;cursor:pointer;text-align:left;">${t("motivo.other")}</button>
        </div>
        <div data-mot-otrowrap style="display:none;margin-top:10px;">
          <input data-mot-otrotxt type="text" maxlength="60" placeholder="${t('motivo.otherPlaceholder')}"
            style="display:block;width:100%;padding:10px;border:2px solid var(--azul-medio,#2c4a68);border-radius:7px;font-size:15px;box-sizing:border-box;background:#fff;color:var(--ink);">
          <button data-mot-otrook style="margin-top:8px;padding:10px 16px;border:2px solid var(--azul-medio,#2c4a68);border-radius:8px;background:var(--azul-medio,#2c4a68);color:#fbf5e8;font-size:14px;font-weight:700;cursor:pointer;width:100%;">${t("motivo.save")}</button>
        </div>
      </div>`;
    modal.style.display = "flex";
    const onMotKey = (ev) => { if (ev.key === "Escape" && !ev.isComposing) { ev.preventDefault(); cerrar(null); } };
    document.addEventListener("keydown", onMotKey, true);
    const cerrar = (val) => { document.removeEventListener("keydown", onMotKey, true); modal.onclick = null; modal.style.display = "none"; resolve(val); };
    modal.querySelectorAll("[data-mot]").forEach(b => b.addEventListener("click", () => cerrar(b.dataset.mot)));
    modal.querySelector("[data-mot-cancel]").addEventListener("click", () => cerrar(null));
    modal.onclick = (e) => { if (e.target === modal) cerrar(null); };
    const otroWrap = modal.querySelector("[data-mot-otrowrap]");
    const otroTxt = modal.querySelector("[data-mot-otrotxt]");
    if (otroTxt) otroTxt.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); modal.querySelector("[data-mot-otrook]").click(); }
    });
    modal.querySelector("[data-mot-otro]").addEventListener("click", () => {
      otroWrap.style.display = "block";
      if (otroTxt) otroTxt.focus();
    });
    modal.querySelector("[data-mot-otrook]").addEventListener("click", () => {
      const t = modal.querySelector("[data-mot-otrotxt]");
      const v = ((t && t.value) || "").trim();
      if (!v){ if (t) t.focus(); return; }
      cerrar(v);
    });
  });
}

// Log de movimientos recientes — el dueño vigila ajustes del encargado
async function cargarLogAjustes(){
  // Microcirugia 5 (2026-07-08): fetch sin guard dejaba el log de ajustes en
  // blanco sin ningun aviso si /actividad fallaba.
  const cont = document.getElementById('logAjustes');
  let movs;
  try {
    const res = await fetch(API + '/actividad');
    if (!res.ok) throw new Error(res.status);
    movs = await res.json();
  } catch (_) {
    if (cont) cont.innerHTML = `<p style="color:var(--ink-soft);font-size:13px;">${t("log.loadError")}</p>`;
    return;
  }
  if (!movs.length){ cont.innerHTML = `<p style="color:var(--ink-soft);">${t("log.empty")}</p>`; return; }
  cont.innerHTML = movs.slice(0, 20).map(m => {
    const fecha = new Date(m.fecha).toLocaleString(OCI18n.getLang() === "en" ? "en-US" : "es", { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
    const icono = m.tipo === 'ajuste' ? '📦' : m.tipo === 'venta' ? '💰' : m.tipo === 'estrella' ? '⭐' : m.tipo === 'anulacion' ? '🔄' : m.tipo === 'alta' ? '🆕' : m.tipo === 'cliente-borrado' ? '🗑' : '📋';
    const detalle = escHtml((m.detalle && m.detalle.producto) || (m.tipo === 'cliente-borrado' ? (m.detalle && m.detalle.cliente) || '' : ''));
    const extra = m.tipo === 'ajuste' ? ` (${m.detalle.delta > 0 ? '+' : ''}${m.detalle.delta}) — ${escHtml(m.detalle.motivo)}` : m.tipo === 'venta' ? ` × ${m.detalle.cantidad} = $${m.detalle.total}` : m.tipo === 'estrella' ? ` ${escHtml(m.detalle.accion)}` : m.tipo === 'cliente-borrado' ? ` — deleted` : '';
    // Atribución multi-usuario (2026-07-08): mostrar QUIÉN hizo el movimiento.
    // El dato ya viajaba en cada movimiento (mov() lo guarda); antes no se pintaba.
    // "Sistema" (dueño por PIN clásico, sin encargado nombrado) no se muestra.
    const quien = (m.usuarioNombre && m.usuarioNombre !== 'Sistema')
      ? ` <span style="font-size:13px;font-weight:700;color:var(--azul-medio,#2c4a68);">· ${escHtml(m.usuarioNombre)}</span>` : '';
    return `<div style="padding:6px 0;border-bottom:1px solid var(--linea,#e0d6c0);font-size:13px;color:var(--ink);"><span>${icono}</span> <strong>${detalle}</strong>${extra}${quien} <span style="color:var(--ink-soft);margin-left:8px;">${fecha}</span></div>`;
  }).join('');
}

// Perchas (ubicaciones): SOLO dueño — CRUD sobre tarjetas, 2da parte de Inventario.
// renderPerchaCard: tarjeta individual de percha con selector para mover de sucursal.
// JFC 2026-07-02: UI habla de percha; sucursal es el encabezado de grupo.
// Editor de comisión de percha (JFC 2026-08-27, portado de amigable-123):
// % asociado, meta mensual, tramos/escalas, contribución fija, mínimo
// garantizado, lectura preferida y switch "usar comisión propia". El backend
// ya aceptaba estos campos; faltaba la UI.
// ===== COMISIONES — editor con barra de tramos + modalidad (portado de AMIGABLE, Opción B, 2026-09-01) =====
// Mobile-first: tarjetas y flex, nada de tablas. Textos vía window.t (EN/ES).
function medallaOC(i){
  const c = ["#E8A020", "#B9C4CE", "#C05000"][i];
  if (!c) return `${i + 1}.`;
  return `<span style="display:inline-flex;width:22px;height:22px;align-items:center;justify-content:center;background:${c};border:2px solid #211C14;font-family:var(--font-display);font-weight:700;font-size:14px;color:#211C14;">${i + 1}</span>`;
}
function normalizarTexto(s){ return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
let _promotorasVivasCache = [];
function _comisionFilaHtml(hasta, comision, idx){
  const inp = 'style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;"';
  return `<div class="oc-com-fila" data-fila="${idx}" style="display:flex;gap:8px;align-items:center;margin-top:6px;">
    <label style="flex:1;font-size:14px;color:var(--ink-soft);">${window.t("comm.ed.uptoGoal")}<br><input type="number" min="1" step="1" class="oc-com-hasta" value="${hasta}" ${inp}></label>
    <label style="flex:1;font-size:14px;color:var(--ink-soft);">${window.t("comm.ed.pct")}<br><input type="number" min="0" max="100" step="1" class="oc-com-pct" value="${comision}" ${inp}></label>
    <button type="button" class="oc-com-quitar" style="margin-top:14px;border:none;background:transparent;color:var(--rojo-ink,#a3392a);font-size:18px;cursor:pointer;padding:4px 8px;" title="${window.t("comm.ed.removeTier")}" aria-label="${window.t("comm.ed.removeTier")}">✕</button>
  </div>`;
}
function _comisionBarraHtml(escalas){
  if (!escalas.length) return '';
  const colores = ['#4a7fa5', '#2f7a4f', '#B8760A', '#E86040', '#a3392a', '#6b4a9e'];
  return `<div style="display:flex;height:22px;border-radius:4px;overflow:hidden;margin-top:10px;border:1px solid var(--azul-medio);">
    ${escalas.map((e, i) => `<div style="flex:1;background:${colores[i % colores.length]};display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;font-weight:700;" title="${window.tf("comm.ed.tierTitle", {hasta: e.hasta, com: e.comision})}">${e.comision}%</div>`).join('')}
  </div>
  <div style="display:flex;font-size:14px;color:var(--ink-soft);margin-top:2px;">
    ${escalas.map(e => `<div style="flex:1;text-align:center;">≤${e.hasta}%</div>`).join('')}
  </div>`;
}
function _comisionTramosHtml(escalas, pad){
  return `${pad}<div style="margin-top:14px;font-size:14px;font-weight:700;">${window.t("comm.ed.tiers")}</div>
${pad}<div id="oc-com-barra">${_comisionBarraHtml(escalas)}</div>
${pad}<div id="oc-com-filas">${escalas.map((e, i) => _comisionFilaHtml(e.hasta, e.comision, i)).join('')}</div>
${pad}<button type="button" id="oc-com-agregar" style="margin-top:10px;font-size:14px;padding:6px 12px;">${window.t("comm.ed.addTier")}</button>`;
}
function _comisionFooterHtml(){
  return `      <div id="oc-com-msg" style="font-size:14px;margin-top:10px;font-weight:700;"></div>
      <div class="acciones-rapidas" style="margin-top:12px;">
        <button class="vender" id="oc-com-guardar">${window.t("comm.ed.save")}</button>
        <button type="button" onclick="cerrarEditorComision()">${window.t("comm.ed.cancel")}</button>
      </div>`;
}
function _comisionAtarAgregar(caja, contador){
  const agregarFila = () => {
    caja.querySelector('#oc-com-filas').insertAdjacentHTML('beforeend', _comisionFilaHtml(100, 0, contador++));
    _atarFilasComision(caja);
  };
  document.getElementById('oc-com-agregar').addEventListener('click', agregarFila);
}
function _comisionLeerFilas(caja){
  return [...caja.querySelectorAll('.oc-com-fila')].map(f => ({
    hasta: Number(f.querySelector('.oc-com-hasta').value) || 0,
    comision: Number(f.querySelector('.oc-com-pct').value) || 0
  }));
}
function _comisionRepintarBarra(caja){
  const barra = caja.querySelector('#oc-com-barra');
  if (barra) barra.innerHTML = _comisionBarraHtml(_comisionLeerFilas(caja).filter(e => e.hasta > 0));
}
let _ocLecturaPreferida = 'asociado';
// Editor de comisión de la PERCHA. Reemplaza al viejo abrirEditorComisionPercha
// (que guardaba {desde,pct}, inconsistente con el backend {hasta,comision}).
async function abrirEditorComisionPercha(id){
  let u;
  try { u = (await (await fetch(`${API}/ubicaciones?todas=1`)).json()).find((x) => x.id === id); } catch (_) {}
  abrirEditorComision(id, u);
}
async function abrirEditorComision(id, u){
  _ocLecturaPreferida = (u && u.lecturaPreferida === 'casa') ? 'casa' : 'asociado';
  if (!u) return;
  const overlay = document.getElementById('oc-comision-overlay');
  const caja = document.getElementById('oc-comision-caja');
  const escalas = Array.isArray(u.escalasComision) ? u.escalasComision : [];
  const inp = 'style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"';
  const prom = (u.promotoraId && Array.isArray(window.OCPromotorasCache)) ? window.OCPromotorasCache.find(x => x.id === u.promotoraId) : null;
  const nomProm = escHtml(prom ? prom.nombre : window.t("comm.ed.theirAgent"));
  const toggleHtml = u.promotoraId ? `
      <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:14px;background:#fff;padding:10px;border-radius:4px;border:2px solid var(--azul-medio);">
        <input type="checkbox" id="oc-com-propia" ${u.usarComisionPropia ? "checked" : ""} style="width:18px;height:18px;">
        ${window.tf("comm.ed.useOwnFor", {name: nomProm})}
      </label>
      <p id="oc-com-nota" style="font-size:14px;color:var(--ink-soft);margin:4px 0 0;">${u.usarComisionPropia ? "" : window.tf("comm.ed.usingDefault", {pct: Number(prom ? prom.comisionBase : 0) || 0, name: nomProm})}</p>` : '';
  caja.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;background:var(--blanco-calido,#fbf5e8);">
      <div class="titulo">${window.t("comm.ed.title")} — ${escHtml(u.nombre)}</div>
      <p style="font-size:14px;color:var(--ink-soft);">${window.t("comm.ed.blurb")}</p>
      ${toggleHtml}
      <div id="oc-com-camposPropios" style="${(u.promotoraId && !u.usarComisionPropia) ? "pointer-events:none;background:var(--azul-suave,#dde5ec);border-radius:4px;padding:8px;" : ""}">
        <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
          <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.ed.associateTakes")}<br><input id="oc-com-base" type="number" min="0" max="100" step="0.5" value="${Number(u.comisionSocio)||0}" ${inp}></label>
          <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.ed.houseKeeps")}<br><input id="oc-com-casa" type="number" min="0" max="100" step="0.5" value="${+(100-(Number(u.comisionSocio)||0)).toFixed(2)}" ${inp}></label>
          <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.ed.monthlyTarget")}<br><input id="oc-com-meta" type="number" min="0" step="1" value="${Number(u.metaMensual)||0}" ${inp}></label>
        </div>
        <label style="display:block;margin-top:10px;font-size:14px;">${window.t("comm.ed.fixedContrib")} <span style="font-weight:400;color:var(--ink-soft);">${window.t("comm.ed.fixedContribHint")}</span><br><input id="oc-com-fija" type="number" min="0" step="1" value="${Number(u.contribFija)||0}" ${inp}></label>
        <p style="font-size:13px;color:var(--ink-soft);margin:4px 0 0;">${window.t("comm.ed.fixedVsTiers")}</p>
        <label style="display:block;margin-top:10px;font-size:14px;">${window.t("comm.ed.minGuaranteed")} <span style="font-weight:400;color:var(--ink-soft);">${window.t("comm.ed.minGuaranteedHint")}</span><br><input id="oc-com-minimo" type="number" min="0" step="1" value="${Number(u.minimoGarantizado)||0}" ${inp}></label>
        <!-- Bloque 3 (JFC 2026-09-24): base de la comision. null = hereda de la
             persona; "bruto"/"margen" explicito manda. El motor (repartir) decide
             y deja baseComision + montoBaseComision en cada split. -->
        <label style="display:block;margin-top:10px;font-size:14px;">${window.t("comm.ed.base")}<br>
          <select id="oc-com-base-tipo" ${inp}>
            <option value="" ${!u.baseComision ? "selected" : ""}>${window.t("comm.ed.baseInherit")}</option>
            <option value="bruto" ${u.baseComision === "bruto" ? "selected" : ""}>${window.t("comm.ed.baseGross")}</option>
            <option value="margen" ${u.baseComision === "margen" ? "selected" : ""}>${window.t("comm.ed.baseMargin")}</option>
          </select></label>
        <p style="font-size:13px;color:var(--ink-soft);margin:4px 0 0;">${window.t("comm.ed.baseHint")}</p>
        ${(function () { /* REBAJA POR ANTIGUEDAD (benchmark #3, 2026-09-25): apagada por defecto. */
          const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
          const rb = u.rebajaEdad || {}; const ps = (rb.pasos && rb.pasos.length) ? rb.pasos : [{ dias: 30, pct: 10 }, { dias: 60, pct: 25 }];
          const fila = (i) => `<span style="display:inline-flex;gap:6px;align-items:center;margin:4px 12px 0 0;font-size:14px;">${es ? "a los" : "after"} <input id="oc-rb-d${i}" type="number" min="1" max="3650" value="${(ps[i] || {}).dias || ""}" style="width:70px;padding:6px;"> ${es ? "días" : "days"} −<input id="oc-rb-p${i}" type="number" min="1" max="90" value="${(ps[i] || {}).pct || ""}" style="width:60px;padding:6px;">%</span>`;
          return `<label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:14px;font-weight:700;"><input type="checkbox" id="oc-rb-activa" ${rb.activa ? "checked" : ""}> ${es ? "Rebajar por antigüedad en percha" : "Mark down by time on the shelf"}</label>
            <div style="margin-top:2px;">${fila(0)}${fila(1)}${fila(2)}</div>
            <p style="font-size:13px;color:var(--ink);margin:4px 0 0;">${es ? "El precio de lista no cambia: la rebaja se aplica al vender y cada venta guarda su precio. Today avisa 3 días antes." : "The list price never changes: the markdown applies at the sale and each sale keeps its price. Today warns 3 days before."}</p>`;
        })()}
        <div id="oc-com-modalidad" style="margin-top:12px;padding:10px;border-radius:6px;background:var(--paper-deep,#E2E8ED);font-size:14px;"></div>
${_comisionTramosHtml(escalas, '        ')}
      </div>
${_comisionFooterHtml()}
    </div>`;
  overlay.style.display = 'flex';
  _comisionAtarAgregar(caja, escalas.length);
  (function () {
    const inAso = document.getElementById('oc-com-base');
    const inCasa = document.getElementById('oc-com-casa');
    const cartel = document.getElementById('oc-com-modalidad');
    if (!inAso || !inCasa) return;
    let espejando = false;
    const limpio = (n) => Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
    function pintarModalidad() {
      if (!cartel) return;
      const pp = limpio(Number(inAso.value) || 0);
      const esArtista = pp >= 50;
      cartel.innerHTML = esArtista
        ? window.tf("comm.ed.modeArtist", {pct: pp, rest: +(100 - pp).toFixed(2)})
        : window.tf("comm.ed.modeSeller", {pct: pp, rest: +(100 - pp).toFixed(2)});
      cartel.style.borderLeft = '4px solid ' + (esArtista ? '#6b4a9e' : '#2f7a4f');
    }
    function espejo(origen, destino, lectura) {
      origen.addEventListener('input', () => {
        if (espejando) return;
        const n = Number(origen.value);
        if (!Number.isFinite(n)) return;
        espejando = true;
        destino.value = String(limpio(100 - limpio(n)));
        espejando = false;
        _ocLecturaPreferida = lectura;
        pintarModalidad();
      });
    }
    espejo(inAso, inCasa, 'asociado');
    espejo(inCasa, inAso, 'casa');
    pintarModalidad();
  })();
  const chkPropia = document.getElementById('oc-com-propia');
  if (chkPropia) chkPropia.addEventListener('change', () => {
    document.getElementById('oc-com-camposPropios').style.opacity = chkPropia.checked ? '1' : '.45';
    const nota = document.getElementById('oc-com-nota');
    if (nota) nota.textContent = chkPropia.checked ? '' : window.tf("comm.ed.usingDefaultShort", {name: (window.OCPromotorasCache||[]).find(x=>x.id===u.promotoraId)?.nombre || window.t("comm.ed.theirAgent")});
  });
  document.getElementById('oc-com-guardar').addEventListener('click', async () => {
    const msg = document.getElementById('oc-com-msg');
    const filas = _comisionLeerFilas(caja);
    if (filas.some(f => f.hasta <= 0)) { msg.style.color = 'var(--rojo,#a3392a)'; msg.textContent = window.t("comm.ed.tierNeedsGoal"); return; }
    const body = {
      comisionSocio: document.getElementById('oc-com-base').value,
      minimoGarantizado: (document.getElementById('oc-com-minimo') || {}).value || 0,
      lecturaPreferida: _ocLecturaPreferida,
      metaMensual: document.getElementById('oc-com-meta').value,
      contribFija: document.getElementById('oc-com-fija').value,
      baseComision: (document.getElementById('oc-com-base-tipo') || {}).value || null,
      rebajaEdad: { activa: !!(document.getElementById('oc-rb-activa') || {}).checked, pasos: [0, 1, 2].map(i => ({ dias: (document.getElementById('oc-rb-d' + i) || {}).value, pct: (document.getElementById('oc-rb-p' + i) || {}).value })).filter(x => x.dias && x.pct) },
      escalasComision: filas
    };
    if (chkPropia) body.usarComisionPropia = chkPropia.checked;
    const res = await fetch(`${API}/ubicaciones/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const r = await res.json();
    if (!res.ok) { msg.style.color = 'var(--rojo,#a3392a)'; msg.textContent = r.error; return; }
    cerrarEditorComision();
    if (typeof cargarPerchas === "function") cargarPerchas();
    if (typeof cargarComisiones === "function") cargarComisiones();
  });
  _atarFilasComision(caja);
}
function _atarFilasComision(caja){
  caja.querySelectorAll('.oc-com-fila').forEach(fila => {
    if (fila.dataset.ocListo) return;
    fila.dataset.ocListo = '1';
    fila.querySelector('.oc-com-quitar').addEventListener('click', () => { fila.remove(); _comisionRepintarBarra(caja); });
    fila.querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => _comisionRepintarBarra(caja)));
  });
}
function cerrarEditorComision(){
  document.getElementById('oc-comision-overlay').style.display = 'none';
  document.getElementById('oc-comision-caja').innerHTML = '';
}

function renderPerchaCard(u, sucursalesDisp, promotorasDisp) {
  const inactiva = u.activa === false;
  const tipo = u.tipo || 'propio';
  const tipoLabel = { propio:'Own', socio:'Partner', franquicia:'Franchise', consignacion:'Consignment' }[tipo] || tipo;
  const comLabel = (tipo !== 'propio') ? ` · ${Number(u.comisionSocio)||0}% commission` : '';
  const optsS = sucursalesDisp.map(s =>
    `<option value="${s.id}"${u.sucursalId === s.id ? ' selected' : ''}>${escHtml(s.nombre)}</option>`
  ).join('');
  return `<div class="tag-card" style="text-align:left;padding:14px;margin-bottom:8px;${inactiva ? 'background:#E7E9E5;border-color:#9DA29B;' : ''}">
    <strong style="font-size:16px;color:var(--ink);">${escHtml(u.nombre)}</strong>
    <div style="font-size:13px;color:var(--ink-soft);margin:4px 0 10px;">${tipoLabel}${comLabel}${u.esFeria ? ' · <strong style="color:var(--rust-ink,#E86040);">FERIA</strong>' : ''}${inactiva ? ' · DESACTIVADA' : ''}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
      <button data-percha-renombrar="${u.id}" style="font-size:13px;padding:6px 10px;border:2px solid var(--azul-medio);border-radius:5px;background:transparent;color:var(--azul-medio);cursor:pointer;">Rename</button>
      ${tipo !== 'propio' ? `<button data-percha-comision="${u.id}" style="font-size:13px;padding:6px 10px;border:2px solid #B8860B;border-radius:5px;background:transparent;color:#7a5510;cursor:pointer;">Commission</button>` : ""}
      <button data-percha-toggle="${u.id}" data-activa="${u.activa !== false}" data-feria="${u.esFeria ? '1' : ''}" style="font-size:13px;padding:6px 10px;border:2px solid var(--rust);border-radius:5px;background:transparent;color:var(--rust-ink);cursor:pointer;">${inactiva ? 'Reactivate' : (u.esFeria ? 'Close and settle' : 'Deactivate')}</button>
      <button data-percha-borrar="${u.id}" data-nombre="${escHtml(u.nombre)}" style="font-size:13px;padding:6px 10px;border:2px solid var(--rojo,#E8365D);border-radius:5px;background:transparent;color:var(--rojo-ink,#E8365D);cursor:pointer;">Delete</button>
      <label style="font-size:13px;color:var(--ink-soft);">Move to:
        <select data-percha-mover="${u.id}" style="font-size:13px;padding:4px 6px;border:1px solid var(--azul-medio);border-radius:4px;margin-left:4px;">
          <option value="">— Sin sucursal —</option>${optsS}
        </select></label>
      <label style="font-size:13px;color:var(--ink-soft);">Promoter:
        <select data-percha-promotor="${u.id}" style="font-size:13px;padding:4px 6px;border:1px solid var(--azul-medio);border-radius:4px;margin-left:4px;">
          <option value="">— Ninguno —</option>${(promotorasDisp||[]).map(pr => `<option value="${pr.id}"${u.promotoraId === pr.id ? ' selected' : ''}>${escHtml(pr.nombre)}</option>`).join('')}
        </select></label>
    </div>
  </div>`;
}

async function cargarPerchas(){
  // Microcirugia 4 (2026-07-08): 3 fetches en paralelo sin proteccion eran un
  // crash silencioso si cualquiera fallaba. Ahora la seccion muestra un aviso.
  let sucursalesDisp, perchas, promotorasDisp;
  try {
    const [resSuc, resUbic, resProm] = await Promise.all([
      fetch(API + '/sucursales'),
      fetch(API + '/ubicaciones?todas=1'),
      fetch(API + '/promotoras')
    ]);
    sucursalesDisp = await resSuc.json();
    perchas        = await resUbic.json();
    promotorasDisp = await resProm.json();
  } catch (_) {
    const g = document.getElementById('gridPerchas');
    if (g) g.innerHTML = '<p style="color:var(--rojo-ink,#a3392a);font-size:14px;">' + window.t("err.racksLoad") + '</p>';
    return;
  }
  const grid = document.getElementById('gridPerchas');
  if (!grid) return;

  // Poblar select sucursal del form "Agregar percha"
  const selSuc = document.getElementById('perchaSucursal');
  if (selSuc) {
    selSuc.innerHTML = '<option value="">' + window.t("err.noBranch") + '</option>' +
      sucursalesDisp.map(s => `<option value="${s.id}">${escHtml(s.nombre)}</option>`).join('');
  }

  // Agrupar perchas por sucursal
  const porSucursal = {};
  const sinSucursal = [];
  perchas.forEach(u => {
    if (u.sucursalId) { (porSucursal[u.sucursalId] = porSucursal[u.sucursalId] || []).push(u); }
    else sinSucursal.push(u);
  });

  let html = '';
  sucursalesDisp.forEach(s => {
    const ps = porSucursal[s.id] || [];
    const btnBorrarSuc = ps.length === 0
      ? `<button data-suc-borrar="${s.id}" data-nombre="${escHtml(s.nombre)}" style="font-size:13px;padding:3px 8px;border:1px solid var(--rojo,#E8365D);border-radius:4px;background:transparent;color:var(--rojo-ink,#E8365D);cursor:pointer;">Delete</button>`
      : '';
    html += `<div style="margin-bottom:20px;">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;border-bottom:1px solid var(--azul-medio,#4a7fa5);padding-bottom:4px;">
        <span style="font-size:13px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;">Sucursal: ${escHtml(s.nombre)}</span>
        <button data-suc-renombrar="${s.id}" style="font-size:13px;padding:3px 8px;border:1px solid var(--azul-medio);border-radius:4px;background:transparent;color:var(--azul-medio);cursor:pointer;">Rename</button>
        ${btnBorrarSuc}
      </div>
      ${ps.length ? ps.map(u => renderPerchaCard(u, sucursalesDisp, promotorasDisp)).join('') : '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 8px;">Ninguna percha asignada.</p>'}
    </div>`;
  });
  if (sinSucursal.length) {
    html += `<div style="margin-bottom:20px;">
      <div style="margin-bottom:8px;border-bottom:1px solid var(--azul-medio,#4a7fa5);padding-bottom:4px;">
        <span style="font-size:13px;font-weight:700;color:var(--ink-soft);text-transform:uppercase;letter-spacing:.06em;">Sin sucursal</span>
      </div>
      ${sinSucursal.map(u => renderPerchaCard(u, sucursalesDisp, promotorasDisp)).join('')}
    </div>`;
  }
  if (!perchas.length) html = '<p style="font-size:14px;color:var(--ink-soft);">No shelves registered.</p>';
  grid.innerHTML = html;

  // Eventos archivados: ferias cerradas (esFeria && activa===false). Aditivo,
  // solo lectura; el botón salta a la liquidación que ya existe en Comisiones.
  try {
    const cajaArch = document.getElementById('feriasArchivadas');
    if (cajaArch) {
      const cerradas = perchas.filter(u => u.esFeria && u.activa === false);
      // Fix (2026-09-03): el botón "Ver liquidación" solo tiene sentido si este
      // rol tiene acceso a la vista Comisiones; si no existe el nav, no se pinta
      // el botón (antes quedaba muerto sin aviso).
      const navComis = document.querySelector('nav button[data-vista="comisiones"]');
      if (!cerradas.length) {
        cajaArch.innerHTML = '';
      } else {
        cajaArch.innerHTML =
          `<h4 style="font-size:14px;margin:0 0 8px;color:var(--ink-soft);">${window.t("fair.archived")}</h4>` +
          cerradas.map(u => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid #9DA29B;border-radius:5px;background:#E7E9E5;margin-bottom:6px;">
            <span style="font-size:14px;color:var(--ink);">${escHtml(u.nombre)}</span>
            ${navComis ? `<button data-feria-liq="1" style="font-size:13px;padding:6px 10px;border:2px solid var(--rust,#E86040);border-radius:5px;background:transparent;color:var(--rust-ink,#E86040);cursor:pointer;">${window.t("fair.viewSettlement")}</button>` : ''}
          </div>`).join('');
        cajaArch.querySelectorAll('[data-feria-liq]').forEach(b => b.addEventListener('click', () => {
          if (navComis) navComis.click();
        }));
      }
    }
  } catch (_) {}

  // ---- Eventos sucursales ----
  grid.querySelectorAll('[data-suc-renombrar]').forEach(btn => btn.addEventListener('click', async () => {
    const nuevo = (await ocPrompt('Nuevo nombre de la sucursal:', '') || '').trim();
    if (!nuevo) return;
    const res = await fetch(`${API}/sucursales/${btn.dataset.sucRenombrar}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ nombre: nuevo }) });
    if (res.ok) cargarPerchas();
  }));
  grid.querySelectorAll('[data-suc-borrar]').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await ocConfirm(`Delete location "${btn.dataset.nombre}". Only possible if it has no assigned shelves.`, { danger: true }))) return;
    const res = await fetch(`${API}/sucursales/${btn.dataset.sucBorrar}`, { method:'DELETE' });
    const r = await res.json(); if (!res.ok) { await ocAlert(r.error); return; }
    cargarPerchas();
  }));

  // ---- Eventos perchas ----
  grid.querySelectorAll('[data-percha-renombrar]').forEach(btn => btn.addEventListener('click', async () => {
    const nuevo = (await ocPrompt(t('shelves.renamePrompt','New shelf name:'), '') || '').trim();
    if (!nuevo) return;
    const res = await fetch(`${API}/ubicaciones/${btn.dataset.perchaRenombrar}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ nombre: nuevo }) });
    const r = await res.json(); if (!res.ok){ await ocAlert(r.error); return; }
    cargarPerchas(); if (window.cargarUbicaciones) window.cargarUbicaciones();
  }));
  grid.querySelectorAll('[data-percha-comision]').forEach(btn => btn.addEventListener('click', () => abrirEditorComisionPercha(btn.dataset.perchaComision)));
  grid.querySelectorAll('[data-percha-toggle]').forEach(btn => btn.addEventListener('click', async () => {
    const activaAhora = btn.dataset.activa === 'true';
    const esFeria = btn.dataset.feria === '1';
    const aviso = esFeria
      ? 'This event will close: it stops receiving sales and you will see the settlement. History is preserved. Continue?'
      : 'This rack will stop receiving new sales. History is preserved. Continue?';
    if (activaAhora && !(await ocConfirm(aviso))) return;
    const accion = activaAhora ? 'desactivar' : 'activar';
    const res = await fetch(`${API}/ubicaciones/${btn.dataset.perchaToggle}/${accion}`, { method:'POST' });
    if (res.ok){
      cargarPerchas(); if (window.cargarUbicaciones) window.cargarUbicaciones();
      // Rec 10: cerrar feria -> mostrar su liquidación al instante.
      if (esFeria && activaAhora){ const nav = document.querySelector('nav button[data-vista="comisiones"]'); if (nav) nav.click(); }
    }
  }));
  grid.querySelectorAll('[data-percha-borrar]').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await ocConfirm(`Delete rack "${btn.dataset.nombre}" and ALL its products. This cannot be undone. Are you sure?`, { danger: true }))) return;
    const res = await fetch(`${API}/ubicaciones/${btn.dataset.perchaBorrar}`, { method:'DELETE' });
    const r = await res.json(); if (!res.ok){ await ocAlert(r.error); return; }
    cargarPerchas(); if (window.cargarUbicaciones) window.cargarUbicaciones(); cargarInventario();
  }));
  grid.querySelectorAll('[data-percha-mover]').forEach(sel => sel.addEventListener('change', async () => {
    const sucursalId = sel.value || null;
    const res = await fetch(`${API}/ubicaciones/${sel.dataset.perchaMover}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ sucursalId }) });
    if (res.ok) cargarPerchas();
  }));
  // Asignar asociado/a a la percha (alimenta el panel de fotos y comisiones)
  grid.querySelectorAll('[data-percha-promotor]').forEach(sel => sel.addEventListener('change', async () => {
    const promotoraId = sel.value || null;
    const res = await fetch(`${API}/ubicaciones/${sel.dataset.perchaPromotor}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ promotoraId }) });
    if (res.ok) cargarPerchas();
  }));
}

// Alta de percha y alta de sucursal (delegados: botones viven en HTML estático)
document.addEventListener('click', async (e) => {
  if (!e.target) return;
  if (e.target.id === 'sucursalCrear') {
    const nombre = document.getElementById('sucursalNombre').value.trim();
    const msg = document.getElementById('sucursalMsg');
    if (!nombre){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent='Name is required.'; return; }
    const res = await fetch(`${API}/sucursales`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ nombre }) });
    const r = await res.json(); if (!res.ok){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent=r.error; return; }
    document.getElementById('sucursalNombre').value='';
    msg.style.color='var(--verde,#2f7a4f)'; msg.textContent=`Sucursal "${r.nombre}" creada.`;
    cargarPerchas();
    return;
  }
  if (e.target.id === 'feriaAbrir') {
    const nombre = document.getElementById('feriaNombre').value.trim();
    const comisionSocio = document.getElementById('feriaComision').value;
    const msg = document.getElementById('feriaMsg');
    if (!nombre){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent='Event name is required.'; return; }
    const res = await fetch(`${API}/ubicaciones`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ nombre: 'Feria: ' + nombre, tipo:'consignacion', comisionSocio, esFeria:true }) });
    const r = await res.json(); if (!res.ok){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent=r.error; return; }
    document.getElementById('feriaNombre').value=''; document.getElementById('feriaComision').value='';
    msg.style.color='var(--verde,#2f7a4f)'; msg.textContent=`Event "${r.nombre}" opened. Assign products in Inventory and, when done, close it from its card.`;
    try { window.OCReactivo && window.OCReactivo.emitir("perchas"); } catch (_) {}
    cargarPerchas(); if (window.cargarUbicaciones) window.cargarUbicaciones();
    return;
  }
  if (e.target.id === 'perchaCrear') {
    const nombre = document.getElementById('perchaNombre').value.trim();
    const tipo = document.getElementById('perchaTipo').value;
    const comisionSocio = document.getElementById('perchaComision').value;
    const metaMensual = document.getElementById('perchaMeta').value;
    /* Vacio se manda como 0: el motor trata 0 como "no aplica" y el reparto
       queda identico al de siempre. Ver repartir() en mock-backend.js. */
    const minimoGarantizado = document.getElementById('perchaMinimo').value || 0;
    const contribFija = document.getElementById('perchaContrib').value || 0;
    const sucursalId = document.getElementById('perchaSucursal').value || null;
    const msg = document.getElementById('perchaMsg');
    if (!nombre){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent='Name is required.'; return; }
    const res = await fetch(`${API}/ubicaciones`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ nombre, tipo, comisionSocio, metaMensual, sucursalId, lecturaPreferida: _f123Lectura, minimoGarantizado, contribFija }) });
    const r = await res.json(); if (!res.ok){ msg.style.color='var(--rojo,#E8365D)'; msg.textContent=r.error; return; }
    document.getElementById('perchaNombre').value=''; document.getElementById('perchaComision').value=''; document.getElementById('perchaMeta').value=''; document.getElementById('perchaMinimo').value=''; document.getElementById('perchaContrib').value='';
    { const _c = document.getElementById('perchaCasa'); if (_c) _c.value=''; }
    msg.style.color='var(--verde,#2f7a4f)'; msg.textContent=`"${r.nombre}" creada.`;
    try { window.OCReactivo && window.OCReactivo.emitir("perchas"); } catch (_) {}
    cargarPerchas(); if (window.cargarUbicaciones) window.cargarUbicaciones();
  }
});

// FIX 2026-07-07 (JFC: "eso debe abrir su propio editar producto"): antes
// esta funcion saltaba a la vista Vender y la ficha quedaba enterrada bajo
// la cuadricula. Ahora abre el editor en un modal, sin salir de Inventario.
async function abrirFichaDesdeInventario(id){
  // Reforzado (JFC 2026-07-18): sin este catch, un fallo de red aqui tiraba
  // una excepcion no atrapada y tocar un producto del inventario no hacia
  // nada visible.
  let p;
  try {
    const res = await fetch(`${API}/productos/${id}`);
    p = await res.json();
  } catch (err) {
    console.error("[abrirFichaDesdeInventario]", err);
    await ocAlert("Could not reach the server. Check your connection and try again.");
    return;
  }
  fichaTargetActual = "fichaModalBody";
  pintarFicha(p);
  const modal = document.getElementById("modalFicha");
  if (modal) modal.classList.add("activo");
}

// Acceso directo #2 a la edicion (homologado de AMIGABLE, 2026-07-22,
// "todo lleva a todo"): el lapiz de la tarjeta abre el modal YA en modo
// edicion, sin pasar por la ficha. La ruta clasica (ficha -> Editar) sigue.
async function abrirEdicionDesdeInventario(id){
  fichaTargetActual = "fichaModalBody";
  const modal = document.getElementById("modalFicha");
  if (modal) modal.classList.add("activo");
  await mostrarFormEditarProducto(id);
}
(function () {
  const modal = document.getElementById("modalFicha");
  const cerrar = () => {
    if (!modal) return;
    modal.classList.remove("activo");
    fichaTargetActual = "fichaResultado"; // el buscador de Vender vuelve a ser el destino
    cargarInventario(); // reflejar ediciones/ventas hechas dentro del modal
    // TODO LLEVA A TODO (homologado de AMIGABLE, 2026-07-22): si el modal se
    // abrio desde Perchas, refrescar tambien esa vista.
    if (vistaActivaId && vistaActivaId() === "perchas" && window.VPerchas && window.VPerchas.cargar) window.VPerchas.cargar();
  };
  const btn = document.getElementById("cerrarModalFicha");
  if (btn) btn.addEventListener("click", cerrar);
  if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) cerrar(); });
})();

// --- VISTA ESCANEAR ---
async function ejecutarEscaneo(){
  fichaTargetActual = "fichaResultado"; // el buscador siempre pinta en su propio panel
  const campo = document.getElementById("inputEscaner");
  const codigo = campo.value.trim();
  const focoAlEscanear = document.activeElement;
  const contenedor = document.getElementById("fichaResultado");
  if (!codigo){
    contenedor.innerHTML = "";
    return;
  }
  // Reforzado (JFC 2026-07-18): esto corre en cada lectura del escaner — sin
  // try/catch, un fallo de red aqui (offline, servidor caido) tiraba una
  // excepcion no atrapada en cada intento de venta, sin avisar nada en
  // pantalla. Ahora se avisa claro en el mismo panel donde ya se muestran
  // los errores de "producto no encontrado".
  let res;
  try {
    res = await fetch(`${API}/escanear`, {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({codigo})
    });
  } catch (err) {
    console.error("[ejecutarEscaneo]", err);
    contenedor.innerHTML = `<p style="color:var(--rojo-ink); font-weight:bold;">${window.t("err.serverReach")}</p>`;
    return;
  }
  if (!res.ok){
    const err = await res.json();
    const puedeCrear = (window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar());
    contenedor.innerHTML = `<p style="color:var(--rojo-ink); font-weight:bold;">${err.error}</p>` +
      (puedeCrear ? `<button class="ir" style="margin-top:10px;" onclick="mostrarFormNuevoProducto('${escHtml(codigo).replace(/'/g, "\\'")}')">+ Dar de alta este producto</button>` : "");
    return;
  }
  const p = await res.json();
  pintarFicha(p);
  sonarBeepExito();
  if (document.activeElement === focoAlEscanear && campo.value.trim() === codigo && !modalEscaneoAbierto()) {
    campo.select();
  }
}

// --- Beep de confirmación (tronco de UX de escaneo) ---
// Un tono corto vía Web Audio API cuando el escaneo encuentra el producto —
// el cajero no necesita mirar la pantalla para saber que la lectura fue
// exitosa. Sin dependencias, sin archivo de audio (todo generado en código).
let audioCtxBeep = null;
function sonarBeepExito(){
  try {
    audioCtxBeep = audioCtxBeep || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtxBeep.createOscillator();
    const gain = audioCtxBeep.createGain();
    osc.type = "sine"; osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, audioCtxBeep.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtxBeep.currentTime + 0.12);
    osc.connect(gain); gain.connect(audioCtxBeep.destination);
    osc.start(); osc.stop(audioCtxBeep.currentTime + 0.12);
  } catch (e) { /* Audio API no disponible: silencioso, no rompe el escaneo */ }
}

// --- Autofocus persistente en el input de escaneo ---
// Si el operario toca fuera del campo (o el lector de código de barras le
// quita el foco un instante), el foco vuelve solo en 2s — así el flujo es
// "apuntar y escanear" sin tener que tocar la pantalla entre cada lectura.
// Se cancela si el usuario está escribiendo en otro input (ej. el formulario
// de "nuevo producto" que vive en esta misma vista) para no robarle el foco.
function modalEscaneoAbierto() {
  if (document.querySelector("dialog[open], #modalFicha.activo")) return true;
  return ["oc-ventainfo-overlay", "oc-nuevo-cli-modal", "oc-showcli-modal", "oc-cantidad-modal", "oc-motivo-modal"].some(id => {
    const modal = document.getElementById(id);
    return modal && modal.style.display && modal.style.display !== "none";
  });
}
let refocoTimer = null;
document.getElementById("inputEscaner").addEventListener("blur", () => {
  clearTimeout(refocoTimer);
  refocoTimer = setTimeout(() => {
    const vistaActiva = document.getElementById("vista-escanear");
    const activo = document.activeElement;
    const otroInputEnfocado = activo && activo !== document.body && activo.id !== "inputEscaner" && (activo.tagName === "INPUT" || activo.tagName === "SELECT" || activo.tagName === "TEXTAREA");
    if (vistaActiva && vistaActiva.classList.contains("activa") && !otroInputEnfocado && !modalEscaneoAbierto()) {
      document.getElementById("inputEscaner").focus();
    }
  }, 2000);
});

/* UN SOLO FORMULARIO np-* A LA VEZ (JFC 2026-08-19).
   El formulario de producto nuevo se pinta en DOS sitios: en #fichaResultado
   (cuando el buscador/escaner no encuentra el codigo) y en el cuerpo de
   #modalFicha (boton "+ producto"). Los dos usan los MISMOS ids: np-nombre,
   np-precio, np-costo, np-stock...

   Si los dos estaban montados a la vez —escanear un codigo desconocido y
   despues abrir el modal— document.getElementById("np-nombre") devolvia el
   PRIMERO, o sea el del panel de atras. El usuario escribia en el modal y la
   app guardaba lo que hubiera en el formulario escondido: precios, costos y
   stock de otro producto, sin ningun error a la vista.

   Se resuelve en el origen en vez de andar cambiando cada lectura: antes de
   pintar uno, se vacia el otro. Asi todo el codigo que ya lee por id sigue
   siendo correcto, porque solo hay un candidato. */
function preciosEntradaHtml(prefijo, producto = {}) {
  const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
  return `<div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;">
    <label style="flex:1;min-width:150px;font-size:14px;">${es ? "Precio con reserva (opcional)" : "Reservation price (optional)"}<br><input id="${prefijo}-precio-reserva" type="number" min="0" step="any" value="${producto.precioReserva == null ? "" : escHtml(producto.precioReserva)}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
    <label style="flex:1;min-width:150px;font-size:14px;">${es ? "Precio sin reserva (opcional)" : "Walk-in price (optional)"}<br><input id="${prefijo}-precio-walkin" type="number" min="0" step="any" value="${producto.precioWalkIn == null ? "" : escHtml(producto.precioWalkIn)}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
  </div>`;
}
function precioEntradaElegido(producto) {
  const modo = (document.getElementById("vi-modalidad") || {}).value;
  return modo === "reservation" ? producto.precioReserva : modo === "walk-in" ? producto.precioWalkIn : null;
}
function ocLimpiarOtroFormProducto(destino) {
  try {
    ["fichaResultado", "modalFichaBody"].forEach(function (id) {
      if (id === destino) return;
      var c = document.getElementById(id);
      if (c && c.querySelector("#np-nombre")) c.innerHTML = "";
    });
    var m = document.getElementById("modalFicha");
    if (destino !== "modalFichaBody" && m) {
      var b = m.querySelector(".cuerpo, .body, [data-modal-body]");
      if (b && b.querySelector("#np-nombre")) b.innerHTML = "";
    }
  } catch (_) {}
}

function activarTecladoProducto(contenedor, prefijo, guardarSelector){
  const ficha = contenedor.querySelector(".ficha-producto");
  if (!ficha) return;
  const codigo = prefijo === "np" && ficha.querySelector("#np-barcode");
  const campo = codigo && !codigo.value.trim() ? codigo : ficha.querySelector("#" + prefijo + "-nombre");
  const guardar = ficha.querySelector(guardarSelector);
  const cerrar = ficha.closest("#modalFicha")?.querySelector("#cerrarModalFicha");
  ficha.addEventListener("keydown", ev => {
    if (ev.isComposing || ev.defaultPrevented) return;
    if (ev.key === "Escape" && cerrar) {
      ev.preventDefault();
      ev.stopPropagation();
      cerrar.click();
    } else if (ev.key === "Enter" && !ev.repeat && guardar && !guardar.disabled &&
        ev.target.matches('input[type="text"],input[type="number"]')) {
      ev.preventDefault();
      ev.stopPropagation();
      guardar.click();
    }
  });
  campo?.focus({ preventScroll: true });
}

function ocAltaTipoPrecioHtml(){return `      <label style="display:block;margin-top:10px;font-size:14px;">Product type<br>
        <select id="np-tipo-producto" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;">
          <option value="normal">Normal</option>
          <option value="ticket">Ticket / Event</option>
          <option value="bar">Bar (count by serving)</option>
        </select></label>
      <!-- JFC 2026-09-30 (v430): la fecha del evento/clase se pone AL CREAR el ticket; en la venta ya no es obligatoria. -->
      <div id="np-ticket-wrap" style="display:none;margin-top:10px;">
        <label style="display:block;font-size:14px;"><span data-i18n="sale.lblEventDate">${escHtml(t("sale.lblEventDate"))}</span><br>
          <input id="np-fecha-evento" type="date" value="" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      </div>
      <div id="np-bar-wrap" style="display:none;margin-top:10px;">
        <div style="display:flex;gap:10px;">
          <label style="flex:1;font-size:14px;">Serving size (ml)<br><input id="np-serving-ml" type="number" min="1" step="1" value="50" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
          <label style="flex:1;font-size:14px;">Bottle size (ml)<br><input id="np-botella-ml" type="number" min="1" step="1" value="750" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
        </div>
        <p style="font-size:13px;color:var(--ink-soft);margin:6px 0 0;">Stock is counted in servings. 1 bottle (750 ml) ≈ 15 servings at 50 ml.</p>
      </div>
      <div style="display:flex;gap:10px;margin-top:10px;">
        <label style="flex:1;font-size:14px;">${t("form.salePrice")}<br>
          <input id="np-precio" type="number" min="0" step="any" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
        <label style="flex:1;font-size:14px;">${t("form.cost")}<br>
          <input id="np-costo" type="number" min="0" step="any" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      </div>
`;}

function ocAltaCaducidadHtml(){return `      <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:15px;font-weight:700;">
        <input id="np-perecible" type="checkbox" style="width:20px;height:20px;"> <span>${t("form.expiresQ")}</span></label>
      <!-- v361: producto exento de impuesto (comida, libros... según el país). -->
      <label style="display:flex;align-items:center;gap:8px;margin-top:10px;min-height:44px;font-size:15px;font-weight:700;">
        <input id="np-exento" type="checkbox" style="width:20px;height:20px;"> <span>${t("form.taxExempt")}</span></label>
      <!-- v557: "Pieza unica / no se repone". Marcada (por defecto) = sus avisos de reposicion van al panel plegable Avisos. Desmarcada = alertas normales. Perecederos: siempre logica normal. -->
      <label style="display:flex;align-items:center;gap:8px;margin-top:6px;min-height:44px;font-size:15px;font-weight:700;">
        <input id="np-unica" type="checkbox" checked style="width:20px;height:20px;"> <span>${t("form.piezaUnica")}</span></label>
      <div id="np-fecha-wrap" style="display:none;margin-top:8px;">
        <label style="display:block;font-size:14px;">${t("form.expiryDate")}<br>
          <input id="np-fecha" type="date" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
        <label style="display:block;margin-top:8px;font-size:14px;">${t("form.sellOrder")}<br>
          <select id="np-metodo" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;">
            <option value="FIFO">${t("form.fifo")}</option>
            <option value="LIFO">${t("form.lifo")}</option>
          </select></label>
      </div>
`;}

function mostrarFormNuevoProducto(codigoEscaneado){
  ocLimpiarOtroFormProducto("fichaResultado");
  const contenedor = document.getElementById("fichaResultado");
  contenedor.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;">
      <div class="titulo">${t("form.newProduct")}</div>
      ${codigoEscaneado
        ? `<div class="linea"><strong>Code:</strong> ${codigoEscaneado}</div>`
        : `<label style="display:block;margin-top:10px;font-size:14px;">${t("form.barcodeLabel")}<br>
            <input id="np-barcode" type="text" placeholder="${t('form.barcodePlaceholder')}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>`}
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="common.name">Name</span><br>
        <input id="np-nombre" type="text" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
${ocAltaTipoPrecioHtml()}      <!-- PRECIO DE CASA / ARTISTA (JFC/Belén 2026-09-15): segundo precio opcional
           y más bajo para la gente de la casa. En la venta aparece un botón que
           lo aplica de un toque. Vacío = no hay precio de casa. -->
      <label style="display:block;margin-top:10px;font-size:14px;">House / Artist price (optional)<br>
        <input id="np-precio-casa" type="number" min="0" step="any" placeholder="Lower price for house people — leave empty if none" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      ${preciosEntradaHtml("np")}
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.initialStock")}<br>
        <input id="np-stock" type="number" min="0" step="1" value="0" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.supplier")}<br>
        <input id="np-proveedor" type="text" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      <label style="display:block;margin-top:10px;font-size:14px;">Commission agent (comisionista)<br>
        <select id="np-comisionista" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;">
          <option value="">— None —</option>
        </select></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.assocPct")}<br>
        <input id="np-pct-asociado-q" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="${t("form.assocPctPh")}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      ${flechaComisionHtml("np-direccion", "casaPaga")}
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.photoAltaLabel")}<br>
        <input id="np-foto" type="file" accept="image/*" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
${ocAltaCaducidadHtml()}      <div id="np-msg" style="font-size:14px;margin-top:10px;font-weight:700;"></div>
      <button class="ir" style="margin-top:12px;" onclick="crearProductoNuevo('${escHtml(codigoEscaneado).replace(/'/g, "\\'")}')">${t("form.saveProduct")}</button>
    </div>
  `;
  document.getElementById("np-perecible").addEventListener("change", (e) => {
    document.getElementById("np-fecha-wrap").style.display = e.target.checked ? "block" : "none";
  });
  /* Tipo de producto: al elegir "Bar" se muestran los campos de serving/botella. */
  const _npTipo = document.getElementById("np-tipo-producto");
  if (_npTipo) _npTipo.addEventListener("change", (e) => {
    const w = document.getElementById("np-bar-wrap");
    if (w) w.style.display = e.target.value === "bar" ? "block" : "none";
    const wt = document.getElementById("np-ticket-wrap");
    if (wt) wt.style.display = e.target.value === "ticket" ? "block" : "none";
  });
  /* Comisionista (JFC 2026-08-27): poblar el dropdown con las promotoras. */
  poblarSelectComisionistas("np-comisionista", null);
  /* Categoria como combo mixto: se elige de la lista o se escribe otra. */
  try { if (window.OCCategorias) window.OCCategorias.enganchar(document.getElementById("np-categoria")); } catch (_) {}
  /* Nada tecleado se pierde: si se va la luz, se toca "atras" o el telefono
     manda la app al fondo, lo escrito sigue aqui al volver. Ver borradores.js. */
  try {
    if (window.OCBorradores) {
      const _c = document.getElementById("np-nombre");
      if (_c) window.OCBorradores.enganchar(_c.closest(".ficha-producto"), "alta-producto", { msgId: "np-msg" });
    }
  } catch (_) {}
  activarTecladoProducto(contenedor, "np", 'button[onclick^="crearProductoNuevo"]');
}

/* (JFC 2026-10-28) Anti doble toque: un solo alta a la vez y boton deshabilitado durante todo el flujo async
   (confirmacion de precio 0, lectura de foto, POST). Se restaura en finally. El servidor tambien da 409 por codigo repetido. */
let _npCreando = false;
async function crearProductoNuevo(codigoEscaneado){
  if (_npCreando) return;
  _npCreando = true;
  const _sc = document.getElementById(fichaTargetActual) || document;
  const _btns = Array.from(_sc.querySelectorAll('button[onclick^="crearProductoNuevo"]'));
  _btns.forEach((b) => { b.disabled = true; });
  try { return await _crearProductoNuevoInterno(codigoEscaneado); }
  finally { _npCreando = false; _btns.forEach((b) => { b.disabled = false; }); }
}
async function _crearProductoNuevoInterno(codigoEscaneado){
  // FIX (JFC 2026-08-20, caza microbugs): dos bugs reales, homologado del
  // mismo fix ya aplicado en AMIGABLE y consultorio-123.
  // 1) el("np-chip") llamaba a una funcion que NO existe en ningun archivo
  //    -- tiraba ReferenceError y crearProductoNuevo fallaba SIEMPRE.
  // 2) np-nombre/np-precio/etc. estan DUPLICADOS en el HTML (una copia por
  //    contenedor: fichaResultado y fichaModalBody). document.getElementById
  //    sin scope siempre agarra la PRIMERA copia -- si el usuario llenaba el
  //    modal, el guardado podia leer campos viejos/vacios del otro
  //    contenedor sin avisar.
  const scope = document.getElementById(fichaTargetActual) || document;
  const val = (id) => { const e = scope.querySelector("#" + id); return e ? e.value.trim() : ""; };
  const el = (id) => scope.querySelector("#" + id);
  const perecible = el("np-perecible").checked;
  const body = {
    nombre: val("np-nombre"), categoria: val("np-categoria"), barcode: codigoEscaneado || val("np-barcode"),
    chip: el("np-chip") ? val("np-chip").slice(0, 12) : "",
    precio: val("np-precio"), precioReserva: val("np-precio-reserva"), precioWalkIn: val("np-precio-walkin"), precioCasa: (el("np-precio-casa") ? val("np-precio-casa") : ""), costo: val("np-costo"), stockInicial: val("np-stock"), proveedor: val("np-proveedor"),
    ubicacionId: el("np-ubicacion") ? val("np-ubicacion") : (ubicacionActual === "todas" ? "todas" : ubicacionActual),
    tipoProveedor: el("np-tipo-proveedor") ? el("np-tipo-proveedor").value : "compra",
    comisionProveedorPct: el("np-tipo-proveedor") && el("np-tipo-proveedor").value === "consignacion" ? Number(val("np-comision-pct")) || 0 : 0,
    comisionistaId: el("np-comisionista") ? (el("np-comisionista").value || null) : null,
    direccionComision: leerFlechaComision("np-direccion"), // v521 flecha
    pctAsociado: el("np-pct-asociado") ? val("np-pct-asociado") : (el("np-pct-asociado-q") ? val("np-pct-asociado-q") : ""), // Belen 2026-09-29
    perecible, fechaCaducidad: perecible ? val("np-fecha") : null,
    exentoImpuesto: !!(el("np-exento") && el("np-exento").checked),
    ...(el("np-unica") && !el("np-unica").checked ? { piezaUnica: false } : {}), // v557: solo se manda si se desmarca; el valor por defecto es inferido
    metodoCosteo: perecible ? el("np-metodo").value : "FIFO",
    /* Tipo de producto + campos de bar (JFC 2026-08-27): "bar" cuenta stock en
       servings; servingMl/botellaMl definen la conversión (default 50/750 ml). */
    tipoProducto: el("np-tipo-producto") ? el("np-tipo-producto").value : "normal",
    servingMl: el("np-tipo-producto") && el("np-tipo-producto").value === "bar" ? Number(val("np-serving-ml")) || 50 : 50,
    botellaMl: el("np-tipo-producto") && el("np-tipo-producto").value === "bar" ? Number(val("np-botella-ml")) || 750 : 750,
    fechaEvento: el("np-tipo-producto") && el("np-tipo-producto").value === "ticket" ? val("np-fecha-evento") : "",
    familiaId: val("np-familia-id"), productoBaseId: val("np-producto-base-id"),
    varianteAtributo: val("np-variante-atributo"), varianteValor: el("np-chip") ? val("np-chip").slice(0, 40) : "",
    sku: val("np-sku"),
  };
  const msg = el("np-msg");
  if (!body.nombre){ msg.style.color = "var(--rojo-ink)"; msg.textContent = t("form.nameRequired"); return; }
  if (!body.barcode){ msg.style.color = "var(--rojo-ink)"; msg.textContent = t("form.codeRequired"); return; }
  if (body.familiaId && !body.varianteValor){ msg.style.color = "var(--rojo-ink)"; msg.textContent = document.documentElement.lang === "es" ? "Escribe el valor que distingue esta variante." : "Enter the value that distinguishes this variant."; return; }
  if (Number(body.precio) === 0){ if (!(await ocConfirm(t("form.zeroPriceConfirm")))) return; }
  // Foto por producto en alta (homologado de AMIGABLE, 2026-07-22)
  const fotoNp = el("np-foto");
  if (fotoNp) { const fotoNueva = await leerFotoRedimensionada(fotoNp); if (fotoNueva) body.foto = fotoNueva;
    else if (fotoNp.files && fotoNp.files[0]) { msg.style.color = "var(--rojo-ink)"; msg.textContent = document.documentElement.lang === "es" ? "No se pudo leer esa foto. Prueba con un JPG o PNG. No se guardo nada." : "That photo could not be read. Try a JPG or PNG. Nothing was saved."; return; } }
  let res, data;
  try {
    res = await fetch(`${API}/productos`, { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body) });
    data = await res.json();
  } catch (err) {
    console.error("[crearProductoNuevo]", err);
    msg.style.color = "var(--rojo-ink)"; msg.textContent = "Could not reach the server. Check your connection and try again.";
    return;
  }
  if (!res.ok){ msg.style.color = "var(--rojo-ink)"; msg.textContent = data.error; return; }
  // Guardado de verdad: el borrador ya cumplio y estorbaria en el proximo alta.
  try { if (window.OCBorradores) window.OCBorradores.limpiar("alta-producto"); } catch (_) {}
  pintarFicha(data);
}

// ============================================================================
// EDICION LIBRE DE LA FICHA (solo dueno). Todo editable: nombre, foto, precio,
// proveedor, categoria y el CODIGO INTERNO — que NO cambia al renombrar: solo
// cambia si el dueno lo digita de nuevo en su campo propio. El encargado NUNCA
// ve estos botones (dos capas de management).
// ============================================================================
async function mostrarFormEditarProducto(id){
  // Reforzado (JFC 2026-07-18): sin este catch, un fallo de red aqui tiraba
  // una excepcion no atrapada y "Editar" no hacia nada visible.
  let p, perchas = [];
  try {
    const res = await fetch(`${API}/productos/${id}`);
    p = await res.json();
    if (!res.ok || !p || !p.id) throw new Error(p && p.error ? p.error : "product not found");
  } catch (err) {
    console.error("[mostrarFormEditarProducto]", err);
    await ocAlert("Could not reach the server. Check your connection and try again.");
    return;
  }
  // Blindaje (2026-07-22, homologado de AMIGABLE): las perchas son OPCIONALES
  // para editar — si su fetch falla, el editor abre igual con "Sin percha".
  try {
    perchas = await (await fetch(`${API}/ubicaciones`)).json();
    if (!Array.isArray(perchas)) perchas = [];
  } catch (_) { perchas = []; }
  const contenedor = document.getElementById(fichaTargetActual) || document.getElementById("fichaResultado");
  const q = (s) => escHtml(s == null ? "" : s); // item 20: escape completo (<,>,&,comillas), no solo comillas
  const inp = 'style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"';
  // Multi-percha + tipo proveedor/artista (homologado de AMIGABLE, 2026-07-22)
  const optsPerchas = perchas.map(u =>
    `<option value="${escHtml(u.id)}"${u.id === p.ubicacionId ? " selected" : ""}>${escHtml(u.nombre)}</option>`
  ).join("");
  contenedor.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;">
      <div class="titulo">${t("form.editTitle")}</div>
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="common.name">Name</span><br>
        <input id="ed-nombre" type="text" value="${q(p.nombre)}" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.photoLabel")}<br>
        <input id="ed-foto" type="file" accept="image/*" ${inp}></label>
      ${p.foto ? `<img src="${p.foto}" alt="" style="width:72px;height:72px;object-fit:cover;border-radius:8px;margin-top:6px;">` : ""}
      <div style="display:flex;gap:10px;margin-top:10px;">
        <label style="flex:1;font-size:14px;">${t("form.salePrice")}<br><input id="ed-precio" type="number" min="0" step="any" value="${p.precio}" ${inp}></label>
        <label style="flex:1;font-size:14px;">${t("form.cost")}<br><input id="ed-costo" type="number" min="0" step="any" value="${p.costo || 0}" ${inp}></label>
      </div>
      <!-- PRECIO DE CASA / ARTISTA (JFC/Belén 2026-09-15): editable; vaciar el
           campo borra el precio de casa (vuelve a un solo precio). -->
      ${preciosEntradaHtml("ed", p)}
      <label style="display:block;margin-top:10px;font-size:14px;">House / Artist price (optional)<br><input id="ed-precio-casa" type="number" min="0" step="any" value="${p.precioCasa != null ? p.precioCasa : ""}" placeholder="Lower price for house people — leave empty if none" ${inp}></label>
      <div style="display:flex;gap:10px;margin-top:10px;">
        <label style="flex:1;font-size:14px;">${t("form.supplier")}<br><input id="ed-proveedor" type="text" value="${q(p.proveedor)}" ${inp}></label>
        <label style="flex:1;font-size:14px;">${t("form.relationType")}<br>
          <select id="ed-tipo-proveedor" ${inp}>
            <option value="compra"${p.tipoProveedor !== "consignacion" ? " selected" : ""}>${t("form.directPurchase")}</option>
            <option value="consignacion"${p.tipoProveedor === "consignacion" ? " selected" : ""}>${t("form.consignmentArtist")}</option>
          </select></label>
      </div>
      <div id="ed-comision-wrap" style="margin-top:8px;display:${p.tipoProveedor === "consignacion" ? "block" : "none"};">
        <label style="display:block;font-size:14px;">${t("form.artistCommissionPct")}<br>
          <input id="ed-comision-pct" type="number" min="0" max="100" step="1" value="${p.comisionProveedorPct || 0}" ${inp}></label>
      </div>
      <label style="display:block;margin-top:10px;font-size:14px;">Commission agent (comisionista)<br>
        <select id="ed-comisionista" ${inp}>
          <option value="">— None —</option>
        </select></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.assocPct")}<br>
        <input id="ed-pct-asociado" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="${t("form.assocPctPh")}" value="${p.pctAsociado != null ? p.pctAsociado : ""}" ${inp}></label>
      <div style="font-size:13px;margin-top:4px;">${t("form.assocPctHint")}</div>
      ${flechaComisionHtml("ed-direccion", p.direccionComision)}
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.shelfLabel")}<br>
        <select id="ed-ubicacion" ${inp}>
          <option value="todas"${!p.ubicacionId || p.ubicacionId === "todas" ? " selected" : ""}>${t("form.noShelf")}</option>
          ${optsPerchas}
        </select></label>
      <div style="display:flex;gap:10px;margin-top:10px;">
        <label style="flex:1;font-size:14px;">${t("form.redThreshold")}<br><input id="ed-umbral-rojo" type="number" min="0" step="1" value="${p.umbralRojo || 0}" ${inp}></label>
        <label style="flex:1;font-size:14px;">${t("form.yellowThreshold")}<br><input id="ed-umbral-amarillo" type="number" min="0" step="1" value="${p.umbralAmarillo || 0}" ${inp}></label>
      </div>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.category")}<br>
        <input id="ed-categoria" type="text" value="${q(p.categoria)}" ${inp}></label>
      <label style="display:flex;align-items:center;gap:8px;margin-top:10px;min-height:44px;font-size:15px;font-weight:700;">
        <input id="ed-exento" type="checkbox" ${p.exentoImpuesto ? "checked" : ""} style="width:20px;height:20px;"> <span>${t("form.taxExempt")}</span></label>
      <label style="display:flex;align-items:center;gap:8px;margin-top:6px;min-height:44px;font-size:15px;font-weight:700;">
        <input id="ed-unica" type="checkbox" data-original="${p.avisosPlegados === false ? "0" : "1"}" ${p.avisosPlegados === false ? "" : "checked"} style="width:20px;height:20px;"> <span>${t("form.piezaUnica")}</span></label>
      <label style="display:block;margin-top:10px;font-size:14px;">Product type<br>
        <select id="ed-tipo-producto" ${inp}>
          <option value="normal"${p.tipoProducto !== "ticket" && p.tipoProducto !== "bar" ? " selected" : ""}>Normal</option>
          <option value="ticket"${p.tipoProducto === "ticket" ? " selected" : ""}>Ticket / Event</option>
          <option value="bar"${p.tipoProducto === "bar" ? " selected" : ""}>Bar (count by serving)</option>
        </select></label>
      <div id="ed-ticket-wrap" style="display:${p.tipoProducto === "ticket" ? "block" : "none"};margin-top:10px;">
        <label style="display:block;font-size:14px;"><span data-i18n="sale.lblEventDate">${escHtml(t("sale.lblEventDate"))}</span><br>
          <input id="ed-fecha-evento" type="date" value="${q(p.fechaEvento || "")}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"></label>
      </div>
      <div id="ed-bar-wrap" style="margin-top:10px;display:${p.tipoProducto === "bar" ? "block" : "none"};">
        <div style="display:flex;gap:10px;">
          <label style="flex:1;font-size:14px;">Serving size (ml)<br><input id="ed-serving-ml" type="number" min="1" step="1" value="${p.servingMl || 50}" ${inp}></label>
          <label style="flex:1;font-size:14px;">Bottle size (ml)<br><input id="ed-botella-ml" type="number" min="1" step="1" value="${p.botellaMl || 750}" ${inp}></label>
        </div>
        <p style="font-size:13px;color:var(--ink-soft);margin:6px 0 0;">Stock is counted in servings. 1 bottle (750 ml) ≈ 15 servings at 50 ml.</p>
      </div>
      <label style="display:block;margin-top:14px;font-size:14px;color:var(--rust-ink,#E86040);font-weight:700;">${t("form.internalCode")}<br>
        <input id="ed-barcode" type="text" value="${q(p.barcode)}" ${inp}></label>
      <div id="ed-msg" style="font-size:14px;margin-top:10px;font-weight:700;"></div>
      <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;">
        <button class="ir" onclick="guardarEdicionProducto(${argHtml(p.id)})">${t("form.saveChanges")}</button>
        <button onclick="abrirFichaDesdeInventario(${argHtml(p.id)})">${t("motivo.cancel")}</button>
      </div>
    </div>`;
  const _edTipo = document.getElementById("ed-tipo-producto");
  if (_edTipo) _edTipo.addEventListener("change", (e) => {
    const w = document.getElementById("ed-bar-wrap");
    if (w) w.style.display = e.target.value === "bar" ? "block" : "none";
    const wt = document.getElementById("ed-ticket-wrap");
    if (wt) wt.style.display = e.target.value === "ticket" ? "block" : "none";
  });
  try { if (window.OCCategorias) window.OCCategorias.enganchar(document.getElementById("ed-categoria")); } catch (_) {}
  document.getElementById("ed-tipo-proveedor").addEventListener("change", (e) => {
    document.getElementById("ed-comision-wrap").style.display = e.target.value === "consignacion" ? "block" : "none";
  });
  /* Comisionista (JFC 2026-08-27): poblar el dropdown y preseleccionar el del producto. */
  poblarSelectComisionistas("ed-comisionista", p.comisionistaId || null);
  activarTecladoProducto(contenedor, "ed", 'button[onclick^="guardarEdicionProducto"]');
}

// Redimensiona la foto en el navegador (lado mayor 320px, JPEG 82%) a dataURL.
function leerFotoRedimensionada(fileInput){
  return new Promise(resolve => {
    const f=fileInput&&fileInput.files&&fileInput.files[0];
    if(!f)return resolve(null);
    let img,c,url,timer,terminado=false;
    const finish=valor=>{
      if(terminado)return;terminado=true;clearTimeout(timer);
      if(url)try{URL.revokeObjectURL(url)}catch(_){}
      if(c){c.width=0;c.height=0}
      if(img){img.onload=img.onerror=null;img.src=""}
      resolve(valor);
    };
    try {
      img=new Image();url=URL.createObjectURL(f);
      // No durable write has started. A decoder that never answers is retryable.
      timer=setTimeout(()=>finish(null),15000);
      img.onerror=()=>finish(null);
      img.onload=()=>{
        try{
          if(!img.width||!img.height)return finish(null);
          const MAX=320,esc=Math.min(1,MAX/Math.max(img.width,img.height));
          c=document.createElement("canvas");
          c.width=Math.max(1,Math.round(img.width*esc));c.height=Math.max(1,Math.round(img.height*esc));
          c.getContext("2d").drawImage(img,0,0,c.width,c.height);
          const d=c.toDataURL("image/jpeg",0.82);
          finish(d.indexOf("data:image/")===0&&d.length>200?d:null);
        }catch(_){finish(null)}
      };
      img.src=url;
    }catch(_){finish(null)}
  });
}

async function guardarEdicionProducto(id){
  // Blindaje (2026-07-22, homologado de AMIGABLE): lectura null-safe — si un
  // campo no existe en el DOM, se OMITE del PATCH en vez de reventar todo.
  const v = (x) => { const el = document.getElementById(x); return el ? el.value.trim() : undefined; };
  // OJO: el SKU no se toca aqui — solo el barcode si el dueno lo digito.
  const body = { direccionComision: leerFlechaComision("ed-direccion"), nombre: v("ed-nombre"), precio: v("ed-precio"), precioReserva: v("ed-precio-reserva"), precioWalkIn: v("ed-precio-walkin"), precioCasa: v("ed-precio-casa"), costo: v("ed-costo"), proveedor: v("ed-proveedor"), categoria: v("ed-categoria"), barcode: v("ed-barcode"), ubicacionId: v("ed-ubicacion"), umbralRojo: v("ed-umbral-rojo"), umbralAmarillo: v("ed-umbral-amarillo"), tipoProveedor: v("ed-tipo-proveedor"), comisionProveedorPct: v("ed-comision-pct"), tipoProducto: v("ed-tipo-producto"), servingMl: v("ed-serving-ml"), botellaMl: v("ed-botella-ml"), fechaEvento: v("ed-fecha-evento"), comisionistaId: (() => { const e = document.getElementById("ed-comisionista"); return e ? (e.value || null) : undefined; })(), pctAsociado: v("ed-pct-asociado") };
  Object.keys(body).forEach(k => { if (body[k] === undefined) delete body[k]; });
  { const ex = document.getElementById("ed-exento"); if (ex) body.exentoImpuesto = ex.checked; } // v361
  { const un = document.getElementById("ed-unica"); if (un && (un.checked ? "1" : "0") !== un.dataset.original) body.piezaUnica = un.checked; } // v557: solo si el usuario lo cambio
  const edFoto = document.getElementById("ed-foto");
  const foto = await leerFotoRedimensionada(edFoto);
  if (foto) body.foto = foto;
  const msg = document.getElementById("ed-msg");
  /* NO MENTIR (JFC 2026-10-01): eligio foto y no se pudo leer -> se dice y NO se guarda
     como si nada. Antes se guardaba el resto y la foto se perdia en silencio. */
  if (!foto && edFoto && edFoto.files && edFoto.files[0]){ msg.style.color = "var(--rojo-ink)"; msg.textContent = document.documentElement.lang === "es" ? "No se pudo leer esa foto. Prueba con un JPG o PNG. No se guardo nada." : "That photo could not be read. Try a JPG or PNG. Nothing was saved."; return; }
  if (!body.nombre){ msg.style.color = "var(--rojo-ink)"; msg.textContent = t("form.nameRequired"); return; }
  if (!body.barcode){ msg.style.color = "var(--rojo-ink)"; msg.textContent = t("form.codeCannotBeEmpty"); return; }
  let res, data;
  try {
    res = await fetch(`${API}/productos/${id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body) });
    data = await res.json();
  } catch (err) {
    console.error("[guardarEdicionProducto]", err);
    msg.style.color = "var(--rojo-ink)"; msg.textContent = "Could not reach the server. Check your connection and try again.";
    return;
  }
  if (!res.ok){ msg.style.color = "var(--rojo-ink)"; msg.textContent = data.error; return; }
  pintarFicha(data);
  cargarInventario();
}

// Borrado con RE-confirmacion: primer toque arma 4s; el segundo ejecuta.
/* ARCHIVAR/DESARCHIVAR un producto o evento (JFC/Belén 2026-09-08). Soft y
   reversible: sale del inventario activo pero NO se borra; se recupera desde la
   lista de archivados. Pedido de Belén: un evento fechado que ya pasó (ej. "club
   8 de septiembre") se da de baja sin perderlo, con la misma facilidad que una
   percha. */
async function archivarProductoUI(id, archivar, btn){
  if (btn) btn.disabled = true;
  let res, data;
  try {
    res = await fetch(`${API}/productos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archivado: !!archivar }) });
    data = await res.json();
  } catch (err) {
    console.error("[archivarProductoUI]", err);
    if (btn) btn.disabled = false;
    await ocAlert("Could not reach the server. Nothing was changed. Check your connection and try again.");
    return;
  }
  if (!res.ok){ if (btn) btn.disabled = false; await ocAlert(data.error || "Could not archive."); return; }
  const fr = document.getElementById("fichaResultado");
  if (fr) fr.innerHTML = `<p style="font-weight:700;">${archivar ? "Archived. Find it under “Show archived” in Inventory to restore it." : "Unarchived — back in your inventory."}</p>`;
  cargarInventario();
  try { window.OCReactivo && window.OCReactivo.emitir("inventario"); } catch (_) {}
}
async function eliminarProductoUI(id, btn){
  if (btn.dataset.armado !== "1"){
    btn.dataset.armado = "1";
    btn.textContent = t("delete.confirmAgain");
    setTimeout(() => { if (btn && btn.isConnected){ btn.dataset.armado = ""; btn.textContent = t("ficha.deleteBtn"); } }, 4000);
    return;
  }
  let res, data;
  try {
    res = await fetch(`${API}/productos/${id}`, { method: "DELETE" });
    data = await res.json();
  } catch (err) {
    console.error("[eliminarProductoUI]", err);
    btn.dataset.armado = ""; btn.textContent = t("ficha.deleteBtn");
    await ocAlert("Could not reach the server. The product was NOT deleted. Check your connection and try again.");
    return;
  }
  if (!res.ok){ await ocAlert(data.error); return; }
  document.getElementById("fichaResultado").innerHTML = `<p style="font-weight:700;">${t("delete.done")}</p>`;
  cargarInventario();
}

// "+" general del inventario: alta SIN escanear (el codigo se digita a mano).
async function abrirAltaProducto(){
  // FIX 2026-07-15: en vez de navegar a Escanear/Vender (donde cargarGridVender()
  // sobreescribía el form recién pintado), abrimos el modal de Inventario directamente.
  fichaTargetActual = "fichaModalBody";
  const body = document.getElementById("fichaModalBody");
  const modal = document.getElementById("modalFicha");
  if (!body || !modal) return;
  // Homologado de AMIGABLE (2026-07-22): fetch perchas para el selector de alta
  let perchasAlta = [];
  try { perchasAlta = await (await fetch(`${API}/ubicaciones`)).json(); if (!Array.isArray(perchasAlta)) perchasAlta = []; } catch(_){}
  // Reutilizar mostrarFormNuevoProducto pero apuntando al modal body
  const inp = 'style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:5px;"';
  /* Mismo motivo que en mostrarFormNuevoProducto: si el panel de atras dejo un
     formulario np-* montado, se vacia ANTES de pintar este. Sin esto los ids
     quedan duplicados y las lecturas por id agarran el formulario equivocado. */
  ocLimpiarOtroFormProducto("modalFichaBody");
  try { if (document.getElementById("fichaResultado") && document.getElementById("fichaResultado").querySelector("#np-nombre")) document.getElementById("fichaResultado").innerHTML = ""; } catch (_) {}
  body.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;">
      <div class="titulo">${t("form.newProduct")}</div>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.barcodeLabel")}<br>
        <input id="np-barcode" type="text" placeholder="${t('form.barcodePlaceholder')}" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="common.name">Name</span><br>
        <input id="np-nombre" type="text" ${inp}></label>
${ocAltaTipoPrecioHtml()}      <!-- PRECIO DE CASA / ARTISTA (JFC/Belén 2026-09-15): ver la otra copia del
           alta arriba. Los IDs np-* están duplicados a propósito (dos plantillas
           de alta); guardarNuevoProducto lee por scope.querySelector el activo. -->
      <label style="display:block;margin-top:10px;font-size:14px;">House / Artist price (optional)<br>
        <input id="np-precio-casa" type="number" min="0" step="any" placeholder="Lower price for house people — leave empty if none" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.initialStock")}<br>
        <input id="np-stock" type="number" min="0" step="1" value="0" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.supplier")}<br>
        <input id="np-proveedor" type="text" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.photoAltaLabel")}<br>
        <input id="np-foto" type="file" accept="image/*" ${inp}></label>
      <div style="display:flex;gap:10px;margin-top:10px;">
        <label style="flex:1;font-size:14px;">${t("form.relationType")}<br>
          <select id="np-tipo-proveedor" ${inp}>
            <option value="compra">${t("form.directPurchase")}</option>
            <option value="consignacion">${t("form.consignmentArtist")}</option>
          </select></label>
        <label style="flex:1;font-size:14px;">${t("form.shelfLabel")}<br>
          <select id="np-ubicacion" ${inp}>
            <option value="todas">${t("form.noShelf")}</option>
            ${perchasAlta.map(u => `<option value="${escHtml(u.id)}"${u.id === ubicacionActual ? " selected" : ""}>${escHtml(u.nombre)}</option>`).join("")}
          </select></label>
      </div>
      <label style="display:block;margin-top:10px;font-size:14px;">Commission agent (comisionista)<br>
        <select id="np-comisionista" ${inp}>
          <option value="">— None —</option>
        </select></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${t("form.assocPct")}<br>
        <input id="np-pct-asociado" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="${t("form.assocPctPh")}" value="" ${inp}></label>
      <div style="font-size:13px;margin-top:4px;">${t("form.assocPctHint")}</div>
      ${flechaComisionHtml("np-direccion", "casaPaga")}
${ocAltaCaducidadHtml()}      <div id="np-msg" style="font-size:14px;margin-top:10px;font-weight:700;"></div>
      <button class="ir" style="margin-top:12px;" onclick="crearProductoNuevo('')">${t("form.saveProduct")}</button>
    </div>`;
  document.getElementById("np-perecible").addEventListener("change", (e) => {
    document.getElementById("np-fecha-wrap").style.display = e.target.checked ? "block" : "none";
  });
  /* JFC 2026-09-06: el % de comisión del artista ya NO se pide aquí (se define
     por la percha / el trato del comisionista). En su lugar va el pulldown de
     comisionistas, poblado en vivo por el túnel reactivo. */
  try { poblarSelectComisionistas("np-comisionista", null); } catch (_) {}
  const _npTipo2 = document.getElementById("np-tipo-producto");
  if (_npTipo2) _npTipo2.addEventListener("change", (e) => {
    const w = document.getElementById("np-bar-wrap");
    if (w) w.style.display = e.target.value === "bar" ? "block" : "none";
    const wt = document.getElementById("np-ticket-wrap");
    if (wt) wt.style.display = e.target.value === "ticket" ? "block" : "none";
  });
  try { if (window.OCCategorias) window.OCCategorias.enganchar(document.getElementById("np-categoria")); } catch (_) {}
  /* Mismo borrador que el formulario de Escanear: son el MISMO alta con dos
     puertas de entrada, asi que comparten clave y lo empezado en una se
     recupera en la otra. */
  try {
    if (window.OCBorradores) {
      const _c = document.getElementById("np-nombre");
      if (_c) window.OCBorradores.enganchar(_c.closest(".ficha-producto"), "alta-producto", { msgId: "np-msg" });
    }
  } catch (_) {}
  modal.classList.add("activo");
  activarTecladoProducto(body, "np", 'button[onclick^="crearProductoNuevo"]');
}

document.getElementById("btnEscanear").addEventListener("click", ejecutarEscaneo);
document.getElementById("inputEscaner").addEventListener("keydown", (e) => {
  if (e.key === "Enter") ejecutarEscaneo();
});

// Destino de pintarFicha: "fichaResultado" (buscador de Vender) por defecto;
// "fichaModalBody" mientras el modal de Inventario esta abierto. Conmutado
// por abrirFichaDesdeInventario()/cerrar del modal y ejecutarEscaneo().
let fichaTargetActual = "fichaResultado";
function pintarFicha(p){
  // (2026-08-27) Se eliminó la caché _occoProductCache junto con la vista de
  // mostrador fullscreen; el botón 👁 ahora abre abrirCompradores(productoId).
  const contenedor = document.getElementById(fichaTargetActual) || document.getElementById("fichaResultado");
  contenedor.innerHTML = `
    <div class="ficha-producto tag-card">
      ${p.foto ? `<img src="${p.foto}" alt="" style="width:96px;height:96px;object-fit:cover;border-radius:8px;border:2px solid var(--sim-plata-dk,#8A9AAA);float:right;margin-left:10px;">` : ""}
      <div class="titulo">${escHtml(p.nombre)}</div>
      <div class="precio">${fmtMoney(p.precio)}</div>
      <div class="linea"><strong>SKU:</strong> ${escHtml(p.sku)}</div>
      <div class="linea"><strong>${t("ficha.code")}</strong> ${escHtml(p.barcode)}</div>
      ${p.varianteValor ? `<div class="linea"><strong>${document.documentElement.lang === "es" ? "Variante:" : "Variant:"}</strong> ${escHtml(p.varianteAtributo || "")} · ${escHtml(p.varianteValor)}</div>` : ""}
      <div class="linea"><strong>${t("ficha.supplier")}</strong> ${escHtml(p.proveedor)}</div>
      <div class="linea"><strong>${t("ficha.currentStock")}</strong> ${window.OCBusinessReadModel.stock(p).known ? window.OCBusinessReadModel.stock(p).units + ' ' + t("ficha.units") : escHtml(t('inv.stockPending'))}</div>
      ${p.stockDeficit > 0 ? `<div class="oc-deficit" role="alert" style="margin:6px 0;padding:8px 10px;background:#FFFFFF;color:#7C1024;border:2px solid #C41E3A;border-radius:8px;font-size:15px;font-weight:700;line-height:1.35;">${escHtml(tf("inv.deficit", {n: p.stockDeficit}))}</div>` : ""}
      ${p.tipoProducto === "bar" ? `<div class="linea" id="bar-servings-line"><strong>Servings per bottle:</strong> ≈ ${Math.max(1, Math.round((Number(p.botellaMl) || 750) / (Number(p.servingMl) || 50)))} (${escHtml(p.servingMl)} ml each)${(window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar()) ? `<button onclick="editarServings(${argHtml(p.id)})" title="Adjust servings per bottle" style="font-size:12px;padding:2px 8px;margin-left:6px;background:#FFF6E5;border:1.5px solid #B8860B;border-radius:6px;color:#7a5510 !important;-webkit-text-fill-color:#7a5510 !important;cursor:pointer;">✏️</button>` : ""}</div>` : ""}
      ${p.perecible ? `<div class="linea"><strong>${t("ficha.expires")}</strong> ${escHtml(p.fechaCaducidad || t("ficha.noDate"))}${p.metodoCosteo ? ` · ${escHtml(p.metodoCosteo)}` : ""}</div>` : ""}
      <span class="badge-estado ${escHtml(p.estado)}">${escHtml(p.mensaje)}</span>
      <div class="acciones-rapidas">
        <button class="vender" onclick="abrirPanelVentaInfo(${argHtml(p.id)}, ${p.tipoProducto === "ticket" ? "true" : "false"})" ${p.stockActual === 0 ? "disabled" : ""}>${p.tipoProducto === "ticket" ? "Sell ticket/event" : t("ficha.sellOne")}</button>
        <button onclick="ajustar(${argHtml(p.id)}, 1)">+1 stock</button>
        <button onclick="ajustar(${argHtml(p.id)}, -1)">-1 stock</button>
        <button class="etiqueta" onclick="abrirEtiqueta(${argHtml(p.id)})">${t("ficha.viewLabel")}</button>
      </div>
      <!-- "Compradores": visible para cualquier rol autenticado (encargado o dueño).
           Abre la lista de compradores de este producto (reemplaza a la antigua
           vista de mostrador fullscreen, JFC 2026-08-27). -->
      <div class="acciones-rapidas" style="margin-top:8px;">
        <button onclick="abrirCompradores({productoId:${argHtml(p.id)},productoNombre:${escHtml(JSON.stringify(p.nombre))}})" style="background:var(--azul-oscuro,#1c3049);color:#fff;border-color:var(--azul-oscuro,#1c3049);">${t("customer.showBtn")}</button>
      </div>
      ${(window.OCAuth && window.OCAuth.puedeGestionar && window.OCAuth.puedeGestionar()) ? `<div class="acciones-rapidas" style="margin-top:8px;">
        <button onclick="duplicarComoVariante(${argHtml(p.id)})">${document.documentElement.lang === "es" ? "Crear variante" : "Create variant"}</button>
        <button onclick="mostrarFormEditarProducto(${argHtml(p.id)})">${t("ficha.editBtn")}</button>
        <button style="border-color:var(--rust,#E86040);color:var(--rust-ink,#E86040);" onclick="archivarProductoUI(${argHtml(p.id)}, ${p.archivado ? "false" : "true"}, this)">${p.archivado ? "Unarchive" : "Archive"}</button>
        <button style="border-color:var(--rojo);color:var(--rojo-ink);" onclick="eliminarProductoUI(${argHtml(p.id)}, this)">${t("ficha.deleteBtn")}</button>
      </div>` : ""}
    </div>
    <div id="oc-transfer-banner"></div>
  `;
  if (p.estado === "rojo" || p.estado === "amarillo") cargarSugerenciaTransferencia(p.id);
}

// --- Inventario compartido (brote 2): "hay X unidades en [Local]" ---
// Pain point investigado: la queja más repetida en gestión multi-local es
// justo esta — un local se queda sin stock mientras el de al lado tiene de
// sobra, y nadie se entera hasta que el cliente ya se fue. Este banner
// cierra esa brecha en el momento exacto en que más importa: cuando el
// cajero ya está mirando el producto en rojo/amarillo.
async function cargarSugerenciaTransferencia(productoId){
  const cont = document.getElementById("oc-transfer-banner");
  if (!cont) return;
  // Reforzado (JFC 2026-07-18): esto es solo un aviso informativo — si la red
  // falla aqui, mejor que el banner desaparezca en silencio a que reviente
  // toda la ficha del producto.
  let sugerencias;
  try {
    sugerencias = await (await fetch(`${API}/productos/${productoId}/sugerencias-transferencia`)).json();
  } catch (err) {
    console.error("[cargarSugerenciaTransferencia]", err);
    cont.innerHTML = "";
    return;
  }
  if (!sugerencias.length) { cont.innerHTML = ""; return; }
  cont.innerHTML = sugerencias.map(s => `
    <div class="tag-card" style="margin-top:10px;background:var(--azul-oscuro,#1c3049);color:#fff;padding:12px 14px;text-align:left;">
      <div style="font-size:14px;">📦 ${tf("transfer.available", {n: `<strong>${s.stockOrigen}</strong>`, loc: `<strong>${escHtml(s.desdeNombre)}</strong>`})}</div>
      <button class="ir" style="margin-top:8px;background:#fff;color:var(--azul-oscuro,#1c3049);border-color:#fff;" onclick="solicitarTransferencia('${s.productoOrigenId}','${s.productoDestinoId}',${s.cantidadSugerida},this)">${tf("transfer.request", {n: s.cantidadSugerida})}</button>
    </div>
  `).join("");
}

async function solicitarTransferencia(origenId, destinoId, cantidad, btn){
  btn.disabled = true;
  let res, r;
  try {
    res = await fetch(`${API}/transferencias`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productoOrigenId: origenId, productoDestinoId: destinoId, cantidad }) });
    r = await res.json();
  } catch (err) {
    console.error("[solicitarTransferencia]", err);
    btn.disabled = false;
    await ocAlert("Could not reach the server. The transfer was NOT requested. Check your connection and try again.");
    return;
  }
  if (!res.ok){ await ocAlert(r.error); btn.disabled = false; return; }
  btn.parentElement.innerHTML = `<div style="font-size:14px;">${t("transfer.requested")}</div>`;
}

const _ventasEnCurso = new Set(); // guard: evita ventas duplicadas por doble-tap
async function venderUno(id){
  if (_ventasEnCurso.has(id)) return;
  _ventasEnCurso.add(id);
  try {
    const sel = document.getElementById("ventaCliente");
    let res, intento;
    try {
      const ventaDatos = {cantidad:1, clienteId: (sel && sel.value) || undefined, info: infoEventoActivo()};
      intento = _ocVentaOpPendiente("rapida", id, ventaDatos);
      res = await fetch(`${API}/productos/${id}/venta`, {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({...ventaDatos, opId:intento.opId})
      });
    } catch (err) {
      // Reforzado (JFC 2026-07-18): esta es LA accion de venta mas frecuente
      // de toda la app (tocar un producto). Sin este catch, un fallo de red
      // hacia que el toque no hiciera nada visible — el cajero no sabia si
      // vendio o no. El lock (_ventasEnCurso) ya se libera con el finally
      // exterior; aqui solo se avisa claro.
      console.error("[venderUno]", err);
      await ocAlert("Could not reach the server. The sale was NOT recorded. Check your connection and try again.");
      return;
    }
    const data = await res.json();
    if (!res.ok){ await ocAlert(data && data.error || "Sale could not be saved."); return; }
    if (!_ocVentaReciboVerificado(data,intento)) {
      await ocAlert("Sale receipt not verified. Check Sold before retrying this same operation.");
      return;
    }
    _ocVentaIntentoConfirmado(intento);
    pintarFicha(data.producto);
    if (data.ventaId) mostrarToastAnular(data.ventaId, id);
    // Túnel reactivo (JFC 2026-09-04): refresca en vivo ranking de comisionistas
    // y reparto de perchas si están a la vista.
    try { window.OCReactivo && window.OCReactivo.emitir("ventas"); } catch (_) {}
  } finally {
    _ventasEnCurso.delete(id);
  }
}

/* PANTALLA DE DATOS DE VENTA (portado de amigable-123, JFC 2026-08-26 —
   "homologa a lo mejor y más avanzado"). Al vender, se abre un modal que captura
   quién compró, cómo pagó y cuánto — opcional en productos normales, OBLIGATORIO
   en tipo ticket/evento (así cobra el negocio las reservaciones). El backend de
   friendly ya aceptaba `info`; solo faltaba esta captura en la UI. Injertado a
   mano (REGLA 1b), traducido a inglés (friendly es la app en inglés), reusando
   los helpers propios de friendly (pintarFicha/mostrarToastAnular/cargarGridVender). */
let _ventaInfoProductoCache = null;
async function abrirPanelVentaInfo(id, esTicket, clienteElegido = ""){
  let p, clientes = [];
  try { p = await (await fetch(`${API}/productos/${id}`)).json(); }
  catch (err) { console.error("[abrirPanelVentaInfo]", err); await ocAlert("Could not reach the server."); return; }
  try { clientes = await (await fetch(`${API}/clientes`)).json(); } catch (_) { clientes = []; }
  // Comisionista de la percha (JFC 2026-09-04): poder asignarlo AQUÍ, al vender,
  // para que la comisión quede atribuida y no haya vacío en Comisiones.
  let _promsVenta = [], _perchaVenta = null;
  try { _promsVenta = await (await fetch(`${API}/promotoras`)).json(); } catch (_) { _promsVenta = []; }
  try { const _ubis = await (await fetch(`${API}/ubicaciones?todas=1`)).json(); _perchaVenta = (_ubis || []).find(u => u.id === p.ubicacionId) || null; } catch (_) {}
  const _esComisionPercha = !!(_perchaVenta && _perchaVenta.tipo && _perchaVenta.tipo !== "propio");
  _ventaInfoProductoCache = p;
  const overlay = document.getElementById("oc-ventainfo-overlay");
  const caja = document.getElementById("oc-ventainfo-caja");
  const inp = 'style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"';
  const req = esTicket ? ' <span style="color:var(--rojo-ink,#a3392a);">*</span>' : '';
  const esBar = p.tipoProducto === "bar";
  const esAtajos = window.OCI18n?.locale()?.startsWith("es");
  const vencido = !!(p.perecible && p.diasParaVencer < 0);
  const _servPorBotella = esBar ? Math.max(1, Math.round((Number(p.botellaMl) || 750) / (Number(p.servingMl) || 50))) : 0;
  /* TÍTULO DEL PANEL DE VENTA TRADUCIBLE EN VIVO (JFC 2026-09-22, cierra el
     test de Codex "sale details translate in place"). Estaba en inglés duro:
     en español seguía diciendo "Sale details". Dos reglas aprendidas en
     v338/v340:
       - La ETIQUETA va en su propio <span data-i18n>: applyStatic la traduce
         al cambiar de idioma sin rehacer el panel, así las notas que el
         usuario está escribiendo no se pierden.
       - El NOMBRE DEL PRODUCTO queda FUERA de ese span. Es dato del usuario:
         si el data-i18n cubriera todo el título, el cambio de idioma lo
         borraría (exactamente el bug del nombre del negocio en v338).
     Español tomado de AMIGABLE ("Datos de la venta", "Vender ticket /
     evento" y los subtítulos). La variante de bar solo existe aquí y usa
     "copa", la palabra de JFC. */
  const _kTitVenta = esTicket ? "sale.titleTicket" : (esBar ? "sale.titleBar" : "sale.titleDetails");
  const _kSubVenta = esTicket ? "sale.subTicket" : (esBar ? "sale.subBar" : "sale.subDetails");
  caja.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;background:var(--blanco-calido,#fbf5e8);">
      <div class="titulo" style="font-family:var(--font-display);font-size:17px;font-weight:700;"><span data-i18n="${_kTitVenta}">${escHtml(t(_kTitVenta))}</span> — ${escHtml(p.nombre)}</div>
      ${vencido ? `<p role="alert" style="padding:12px;border:2px solid var(--sim-rojo);font-weight:700;color:var(--rojo-ink);">${escHtml(t("sale.expiredBlocked"))}</p>` : ""}
      <p style="font-size:14px;color:var(--ink-soft);" data-i18n="${_kSubVenta}">${escHtml(t(_kSubVenta))}</p>
      ${esBar ? `
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="sale.lblServings">${escHtml(t("sale.lblServings"))}</span><br><input id="vi-servings" type="number" min="1" step="1" value="1" ${inp}></label>
      <p id="vi-botellas" style="font-size:13px;color:var(--ink-soft);margin:6px 0 0;"></p>` : ""}
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="sale.lblCustomer">${escHtml(t("sale.lblCustomer"))}</span><br>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px;">
          <select id="vi-cliente" size="1" style="flex:1;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
            <option value="" data-i18n="sale.optCounter">${escHtml(t("sale.optCounter"))}</option>
            ${clientes.map(c => `<option value="${c.id}">${escHtml(c.nombre)} (${escHtml(c.codigo)})</option>`).join("")}
          </select>
          <button type="button" id="vi-nuevo-cliente" data-i18n-attr="title:sale.newCustTitle" title="${escHtml(t("sale.newCustTitle"))}"
            style="flex:0 0 auto;font-size:13px;font-weight:700;padding:8px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;background:var(--azul-medio,#2c4a68);color:#fbf5e8 !important;-webkit-text-fill-color:#fbf5e8 !important;cursor:pointer;"><span data-i18n="sale.btnNewCust">${escHtml(t("sale.btnNewCust"))}</span></button>
        </div>
      </label>
      <!-- JFC 2026-09-04: sin "Type to search" (o existe, o counter sale, o se
           crea). "+ New" abre este mini-form INLINE en la fila siguiente, sin
           modal posterior — seamless. Al guardar, el cliente se agrega al select
           y queda seleccionado. -->
      <div id="vi-newcli-inline" style="display:none;margin-top:8px;padding:10px 12px;border:2px dashed var(--azul-medio,#2c4a68);border-radius:6px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <input id="vi-newcli-nombre" type="text" data-i18n-attr="placeholder:sale.phCustName" placeholder="${escHtml(t("sale.phCustName"))}" style="flex:2;min-width:140px;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="vi-newcli-tel" type="tel" data-i18n-attr="placeholder:sale.phPhone" placeholder="${escHtml(t("sale.phPhone"))}" style="flex:1;min-width:120px;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="vi-newcli-email" type="email" autocomplete="email" maxlength="120" aria-label="${escHtml(t("newcust.email"))}" placeholder="${escHtml(t("newcust.emailPlaceholder"))}" style="flex:1;min-width:150px;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
          <button type="button" id="vi-newcli-save" style="flex:0 0 auto;font-size:13px;font-weight:700;padding:8px 14px;border:2px solid var(--sim-verde,#00C87A);border-radius:6px;background:var(--sim-verde,#00C87A);color:#fff;cursor:pointer;" data-i18n="sale.btnSaveCustomer">${escHtml(t("sale.btnSaveCustomer"))}</button>
          <button type="button" id="vi-newcli-cancel" data-i18n-attr="title:sale.btnCancel" title="${escHtml(t("sale.btnCancel"))}" style="flex:0 0 auto;font-size:13px;padding:8px 10px;border:2px solid var(--ink-soft);border-radius:6px;background:transparent;color:var(--ink-soft);cursor:pointer;">✕</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px;">
          <label style="flex:1;min-width:120px;font-size:13px;"><span data-i18n="cust.ageRange">${escHtml(t("cust.ageRange"))}</span>
            <select id="vi-newcli-edad" style="display:block;width:100%;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">${opcionesEdad("")}</select></label>
          <label style="flex:1;min-width:130px;font-size:13px;"><span data-i18n="cust.country">${escHtml(t("cust.country"))}</span>
            <select id="vi-newcli-pais" style="display:block;width:100%;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">${opcionesPais("")}</select></label>
          <label style="flex:1;min-width:125px;font-size:13px;"><span data-i18n="cust.cuenca">${escHtml(t("cust.cuenca"))}</span>
            <select id="vi-newcli-cuenca" style="display:block;width:100%;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
              <option value="" data-i18n="cust.residencyUnknown">${escHtml(t("cust.residencyUnknown"))}</option>
              <option value="true" data-i18n="cust.residenceYes">${escHtml(t("cust.residenceYes"))}</option>
              <option value="false" data-i18n="cust.residenceNo">${escHtml(t("cust.residenceNo"))}</option>
            </select></label>
          <label style="flex:1;min-width:125px;font-size:13px;"><span data-i18n="cust.gender">${escHtml(t("cust.gender"))}</span>
            <select id="vi-newcli-genero" style="display:block;width:100%;padding:8px;border:2px solid var(--azul-medio);border-radius:4px;">
              <option value="unknown" data-i18n="cust.genderUnknown">${escHtml(t("cust.genderUnknown"))}</option>
              <option value="male" data-i18n="cust.genderMale">${escHtml(t("cust.genderMale"))}</option>
              <option value="female" data-i18n="cust.genderFemale">${escHtml(t("cust.genderFemale"))}</option>
            </select></label>
        </div>
        <p id="vi-newcli-msg" style="font-size:13px;font-weight:700;margin:6px 0 0;"></p>
      </div>
      <p id="vi-credito-hint" style="font-size:13px;font-weight:700;color:#00704A;margin:4px 0 0;"></p>
      ${(function(){
        // La asignacion mas especifica es la de la pieza; la percha es el fallback.
        // El usuario siempre puede elegir Counter sale para dejar esta venta sin reparto.
        var _personaDefault = (_promsVenta || []).find(function(x){ return x.id === p.comisionistaId; })
          || (_promsVenta || []).find(function(x){ return _perchaVenta && x.id === _perchaVenta.promotoraId; });
        var _idDefault = _personaDefault ? _personaDefault.id : "";
        var actualNom = _personaDefault ? _personaDefault.nombre : "";
        // Compacto (JFC 2026-09-04): un ✎ que expande el selector inline, sin
        // ocupar una linea fija. Se muestra siempre en el modal de venta.
        return `<div style="margin-top:8px;">
          <button type="button" id="vi-com-toggle" style="background:none;border:none;padding:0;font-size:13px;color:var(--azul-medio,#2c4a68);cursor:pointer;text-decoration:underline;">✎ <span data-i18n="${actualNom ? "sale.comLabel" : "sale.comCounter"}">${escHtml(t(actualNom ? "sale.comLabel" : "sale.comCounter"))}</span>${actualNom ? " " + escHtml(actualNom) : ""}</button>
          <select id="vi-comisionista" style="display:none;width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;">
            <option value="__counter__"${!actualNom ? " selected" : ""} data-i18n="sale.comCounter">${escHtml(t("sale.comCounter"))}</option>
            ${(_promsVenta || []).map(function(pr){ return `<option value="${escHtml(pr.id)}"${_idDefault === pr.id ? " selected" : ""}>${escHtml(pr.nombre)}</option>`; }).join("")}
          </select>
          <!-- Bloque 4 (JFC 2026-09-24): asistente opcional POR VENTA. Parte la
               comision del asociado (no la de la casa) con otra persona; el motor
               (aplicarRepartoAsistente) garantiza suma exacta al centavo. Se
               ignora en COUNTER SALE. -->
          <div id="vi-asistente-wrap" style="display:none;margin-top:6px;">
            <label style="display:block;font-size:14px;"><span data-i18n="sale.assistant">${escHtml(t("sale.assistant"))}</span>
              <select id="vi-asistente" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;">
                <option value="" data-i18n="sale.assistantNone">${escHtml(t("sale.assistantNone"))}</option>
                ${(_promsVenta || []).map(function(pr){ return `<option value="${escHtml(pr.id)}">${escHtml(pr.nombre)}</option>`; }).join("")}
              </select></label>
            <label style="display:block;font-size:14px;margin-top:6px;"><span data-i18n="sale.assistantPct">${escHtml(t("sale.assistantPct"))}</span>
              <input id="vi-asistente-pct" type="number" min="0" max="100" step="1" value="50" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          </div>
        </div>`;
      })()}
      ${(p.comisionistaId || p.pctAsociado != null || (_perchaVenta && _perchaVenta.tipo && _perchaVenta.tipo !== "propio")) ? flechaComisionHtml("vi-direccion", p.direccionComision) : ""}
      ${esTicket ? `
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;">
        <label style="flex:1;min-width:150px;font-size:14px;"><span data-i18n="sale.lblEventDate">${escHtml(t("sale.lblEventDate"))}</span><br><input id="vi-fecha" type="date" value="${escHtml(p.fechaEvento || "")}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
        <label style="flex:1;min-width:150px;font-size:14px;"><span data-i18n="sale.lblPeople">${escHtml(t("sale.lblPeople"))}</span><br>
          <select id="vi-personas" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;">
            <option value="">—</option>
            ${Array.from({length:20},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join("")}
          </select></label>
      </div>` : ""}
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="sale.lblGroup">${escHtml(t("sale.lblGroup"))}</span>
        <button type="button" id="vi-toggle-pagador" data-i18n-attr="title:sale.groupTitle" title="${escHtml(t("sale.groupTitle"))}"
          style="margin-left:6px;font-size:13px;font-weight:700;padding:4px 9px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;background:transparent;color:var(--azul-medio,#2c4a68);cursor:pointer;">✎</button>
        <input id="vi-pagador" type="text" data-i18n-attr="placeholder:sale.phGroup" placeholder="${escHtml(t("sale.phGroup"))}" style="display:none;width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
      ${(!esBar && !esTicket) ? `
      <div id="vi-cant-wrap" style="margin-top:10px;font-size:14px;">
        <label for="vi-cantidad" data-i18n="sale.lblQty">${escHtml(t("sale.lblQty"))}</label>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" data-vi-step="-1" aria-label="${esAtajos ? "Disminuir cantidad" : "Decrease quantity"}" style="min-width:44px;min-height:44px;color:#152840;background:#FFFFFF;border:2px solid #152840;border-radius:8px;">−</button>
          <div style="flex:1;min-width:0;"><input id="vi-cantidad" type="number" inputmode="numeric" min="1" step="1" value="1" ${inp}></div>
          <button type="button" data-vi-step="1" aria-label="${esAtajos ? "Aumentar cantidad" : "Increase quantity"}" style="min-width:44px;min-height:44px;color:#152840;background:#FFFFFF;border:2px solid #152840;border-radius:8px;">+</button>
        </div>
      </div>` : ""}
      <!-- Compacto (JFC 2026-09-08): Payment method + Cortesía + Fiado en UNA
           línea, sin estirar el modal hacia abajo. -->
      <div style="margin-top:10px;display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;">
        <label style="font-size:14px;flex:1;min-width:150px;"><span data-i18n="sale.lblPayment">${escHtml(t("sale.lblPayment"))}</span><br>
          <select id="vi-forma-pago" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"><option value="">—</option><option value="cash" selected data-i18n="sale.payCash">${escHtml(t("sale.payCash"))}</option><option value="transfer" data-i18n="sale.payTransfer">${escHtml(t("sale.payTransfer"))}</option><option value="card" data-i18n="sale.payCard">${escHtml(t("sale.payCard"))}</option><option value="other" data-i18n="sale.payOther">${escHtml(t("sale.payOther"))}</option></select></label>
        <div style="flex:1;min-width:165px;display:flex;flex-direction:column;gap:5px;">
          <label style="display:flex;align-items:center;gap:7px;font-size:14px;cursor:pointer;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;">
            <input id="vi-cortesia" type="checkbox" style="width:auto;margin:0;"><span data-i18n="sale.lblCourtesy">${escHtml(t("sale.lblCourtesy"))}</span></label>
          <label style="display:flex;align-items:center;gap:7px;font-size:14px;cursor:pointer;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;">
            <input id="vi-fiado" type="checkbox" style="width:auto;margin:0;"><span data-i18n="sale.lblFiado">${escHtml(t("sale.lblFiado"))}</span></label>
        </div>
      </div>
      <p id="vi-cf-hint" style="font-size:13px;font-weight:700;margin:4px 0 0;color:var(--ink,#211c14) !important;-webkit-text-fill-color:var(--ink,#211c14) !important;"></p>
      <!-- DESCUENTO / PRECIO DE ESTA VENTA (JFC/Belén 2026-09-15). Un solo stock,
           precio variable por venta. "Adjust price" abre una cajita con el precio
           que se cobra en ESTA venta (descuento puntual). Si el producto tiene
           precio de casa, un botón lo llena de un toque (caso de Belén: cerveza
           $5 público / $3 artistas, sin partir el stock en dos productos). Vacío
           = se cobra el precio de lista. Cortesía manda: si está marcada, el
           precio es 0 y esto se ignora. -->
      ${p.rebajaPct ? `<p style="margin:10px 0 0;font-size:14px;font-weight:700;color:#3D2E00;background:#FFF6D6;border:2px solid #C9A100;border-radius:8px;padding:8px 10px;">${(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es") ? "Rebaja por antigüedad −" + p.rebajaPct + " %: se cobra " + fmtMoney(p.precioRebajado) + " (lista " + fmtMoney(p.precio) + ")" : "Aged markdown −" + p.rebajaPct + " %: charging " + fmtMoney(p.precioRebajado) + " (list " + fmtMoney(p.precio) + ")"}</p>` : ""}
      <p id="vi-lealtad" data-precio="${Number(p.precioRebajado || p.precio) || 0}" role="status" style="display:none;margin:10px 0 0;font-size:14px;font-weight:700;color:var(--ink,#211c14);"></p>
      ${(p.precioReserva != null || p.precioWalkIn != null) ? `<label style="display:block;margin-top:10px;font-size:14px;">${window.OCI18n && window.OCI18n.locale() === "es" ? "Modalidad de venta" : "Sale type"}<select id="vi-modalidad" required style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;">
        <option value="">${window.OCI18n && window.OCI18n.locale() === "es" ? "Elegir reserva o sin reserva" : "Choose reservation or walk-in"}</option>
        ${p.precioReserva != null ? `<option value="reservation">${window.OCI18n && window.OCI18n.locale() === "es" ? "Con reserva" : "Reservation"} · ${fmtMoney(p.precioReserva)}</option>` : ""}
        ${p.precioWalkIn != null ? `<option value="walk-in">${window.OCI18n && window.OCI18n.locale() === "es" ? "Sin reserva" : "Walk-in"} · ${fmtMoney(p.precioWalkIn)}</option>` : ""}
      </select></label>` : ""}
      <div id="vi-precio-wrap" style="margin-top:10px;">
        <button type="button" id="vi-precio-toggle" style="background:none;border:none;padding:0;font-size:14px;font-weight:700;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;cursor:pointer;text-decoration:underline;">✎ Adjust price / discount</button>
        <div id="vi-precio-box" style="display:none;margin-top:6px;">
          <label style="display:block;font-size:14px;">Price charged for this sale ($)<br>
            <input id="vi-precio-override" type="number" min="0" step="any" placeholder="${Number(p.precioRebajado || p.precio).toFixed(2)}" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
            ${p.precioCasa != null ? `<button type="button" id="vi-precio-casa-btn" style="font-size:13px;font-weight:700;padding:8px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;background:var(--azul-medio,#2c4a68);color:#fbf5e8 !important;-webkit-text-fill-color:#fbf5e8 !important;cursor:pointer;">House price (${fmtMoney(p.precioCasa)})</button>` : ""}
            <button type="button" id="vi-precio-lista-btn" style="font-size:13px;font-weight:700;padding:8px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;background:transparent;color:var(--azul-medio,#2c4a68) !important;-webkit-text-fill-color:var(--azul-medio,#2c4a68) !important;cursor:pointer;">List price (${fmtMoney(p.precio)})</button>
          </div>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:14px;cursor:pointer;">
        <input id="vi-add-factura" type="checkbox" style="width:auto;margin:0;"><span data-i18n="sale.lblAddInvoice">${escHtml(t("sale.lblAddInvoice"))}</span></label>
      <label id="vi-factura-wrap" style="display:none;margin-top:6px;font-size:14px;"><span data-i18n="sale.lblInvoiceNo">${escHtml(t("sale.lblInvoiceNo"))}</span><br>
        <input id="vi-factura" type="text" placeholder="e.g. 001-002-000012345" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;"><span data-i18n="sale.lblNotes">${escHtml(t("sale.lblNotes"))}</span><br><textarea id="vi-notas" rows="2" data-i18n-attr="placeholder:sale.phNotes" placeholder="${escHtml(t("sale.phNotes"))}" ${inp}></textarea></label>
      <!-- Historical booking: sale date is distinct from the event date and the actual record time. -->
      <label style="display:block;margin-top:10px;font-size:14px;">${window.OCI18n && window.OCI18n.locale && window.OCI18n.locale().startsWith("es") ? "Fecha de venta (opcional; para ventas pasadas)" : "Sale date (optional; for past sales)"}<br>
        <input id="vi-fecha-venta" type="date" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
      <p id="vi-impuesto" style="display:none;font-size:15px;font-weight:700;margin:10px 0 0;color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;"></p>
      <div id="vi-msg" role="status" aria-live="polite" style="font-size:14px;margin-top:10px;font-weight:700;"></div>
      <div class="acciones-rapidas" style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" id="vi-confirmar" class="vender" onclick="confirmarVentaConInfo(${argHtml(p.id)}, ${esTicket ? "true" : "false"})" ${vencido ? "disabled" : ""}><span data-i18n="sale.btnConfirm">${escHtml(t("sale.btnConfirm"))}</span><span id="vi-total"></span></button>
        <button onclick="cancelarPanelVentaInfo()" data-i18n="sale.btnCancel">${escHtml(t("sale.btnCancel"))}</button>
      </div>
    </div>`;
  overlay.style.display = "flex";
  const cantidad = caja.querySelector("#vi-cantidad");
  const confirmar = caja.querySelector("#vi-confirmar");
  caja.querySelectorAll("[data-vi-step]").forEach(b => {
    b.onclick = () => {
      if (Number(b.dataset.viStep) > 0) cantidad.stepUp();
      else cantidad.stepDown();
      cantidad.dispatchEvent(new Event("input", { bubbles: true }));
    };
  });
  caja.onkeydown = ev => {
    if (ev.isComposing || ev.defaultPrevented) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      cancelarPanelVentaInfo();
    } else if (ev.key === "Enter" && !ev.repeat && !confirmar.disabled &&
        ev.target.matches('input[type="text"],input[type="number"]') &&
        !ev.target.id.startsWith("vi-newcli-")) {
      ev.preventDefault();
      ev.stopPropagation();
      confirmar.click();
    }
  };
  caja.tabIndex = -1;
  caja.focus({ preventScroll: true });
  const selCli = document.getElementById("vi-cliente");
  // JFC 2026-09-04: "+ New" abre un mini-form INLINE en la fila siguiente (sin
  // modal posterior). Al guardar, se crea el cliente, se agrega al select y
  // queda seleccionado — seamless.
  const btnNuevo = document.getElementById("vi-nuevo-cliente");
  const inlineNew = document.getElementById("vi-newcli-inline");
  const inNom = document.getElementById("vi-newcli-nombre");
  const inTel = document.getElementById("vi-newcli-tel");
  const inEmail = document.getElementById("vi-newcli-email");
  const inEdad = document.getElementById("vi-newcli-edad"), inPais = document.getElementById("vi-newcli-pais"), inCuenca = document.getElementById("vi-newcli-cuenca");
  const inMsg = document.getElementById("vi-newcli-msg");
  function cerrarInline() { if (inlineNew) inlineNew.style.display = "none"; if (inNom) inNom.value = ""; if (inTel) inTel.value = ""; if (inEmail) inEmail.value = ""; if (inEdad) inEdad.value = ""; if (inPais) inPais.value = ""; if (inCuenca) inCuenca.value = ""; if (inMsg) inMsg.textContent = ""; }
  if (btnNuevo && inlineNew) {
    btnNuevo.addEventListener("click", () => {
      const abierto = inlineNew.style.display !== "none";
      inlineNew.style.display = abierto ? "none" : "block";
      if (!abierto && inNom) inNom.focus();
    });
  }
  const btnCancel = document.getElementById("vi-newcli-cancel");
  if (btnCancel) btnCancel.addEventListener("click", cerrarInline);
  const btnSaveNew = document.getElementById("vi-newcli-save");
  async function guardarInline() {
    const nombre = (inNom && inNom.value || "").trim();
    if (!nombre) { if (inMsg) { inMsg.style.color = "var(--rojo-ink,#a3392a)"; inMsg.textContent = "Enter a customer name."; } if (inNom) inNom.focus(); return; }
    if (inEmail && !inEmail.checkValidity()) { if (inMsg) { inMsg.style.color = "var(--rojo-ink,#a3392a)"; inMsg.textContent = t("newcust.emailInvalid"); } inEmail.focus(); return; }
    if (btnSaveNew) btnSaveNew.disabled = true;
    try {
      const inGenero = document.getElementById("vi-newcli-genero"); // mismo campo que el formulario de Clientes
      const perfilNuevo = { rangoEdad: (inEdad && inEdad.value || "").trim(), pais: (inPais && inPais.value || "").trim() };
      if (inGenero && inGenero.value && inGenero.value !== "unknown") perfilNuevo.genero = inGenero.value;
      if (inCuenca && inCuenca.value !== "") perfilNuevo.resideCuenca = inCuenca.value === "true";
      const res = await fetch(`${API}/clientes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre: nombre, telefono: (inTel && inTel.value || "").trim(), email: (inEmail && inEmail.value || "").trim(), ...perfilNuevo }) });
      const r = await res.json();
      if (!res.ok) { if (inMsg) { inMsg.style.color = "var(--rojo-ink,#a3392a)"; inMsg.textContent = r.error || "Could not create the customer."; } if (btnSaveNew) btnSaveNew.disabled = false; return; }
      const opt = document.createElement("option");
      opt.value = r.id; opt.textContent = `${r.nombre}${r.codigo ? " (" + r.codigo + ")" : ""}`;
      selCli.appendChild(opt); selCli.value = r.id;
      try { selCli.dispatchEvent(new Event("change")); } catch (_) {}
      try { if (typeof poblarSelectClientes === "function") poblarSelectClientes(); } catch (_) {}
      try { window.OCReactivo && window.OCReactivo.emitir("clientes"); } catch (_) {}
      cerrarInline();
    } catch (_) { if (inMsg) { inMsg.style.color = "var(--rojo-ink,#a3392a)"; inMsg.textContent = "Network error — try again."; } if (btnSaveNew) btnSaveNew.disabled = false; }
  }
  if (btnSaveNew) btnSaveNew.addEventListener("click", guardarInline);
  if (inTel) inTel.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); guardarInline(); } });
  if (inNom) inNom.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); guardarInline(); } });
  // JFC 2026-08-27: "Payer's name" → lapicito opcional para +1/grupos. El ✎
  // muestra/oculta el campo de grupo; es opcional, nunca obligatorio.
  const btnPag = document.getElementById("vi-toggle-pagador");
  const inpPag = document.getElementById("vi-pagador");
  if (btnPag && inpPag) {
    btnPag.addEventListener("click", () => {
      inpPag.style.display = inpPag.style.display === "none" ? "block" : "none";
      if (inpPag.style.display !== "none") inpPag.focus();
    });
  }
  // ✎ Comisionista: expande el selector inline sin ocupar una línea fija.
  { const _cT = document.getElementById("vi-com-toggle"); const _cS = document.getElementById("vi-comisionista");
    if (_cT && _cS) _cT.addEventListener("click", () => { _cS.style.display = _cS.style.display === "none" ? "block" : "none"; const _aw = document.getElementById("vi-asistente-wrap"); if (_aw) _aw.style.display = _cS.style.display; if (_cS.style.display !== "none") _cS.focus(); }); }
  // JFC 2026-09-02: checkbox "Add invoice" (default off) → muestra la caja
  // opcional de número de factura. Nunca obligatorio.
  const chkFac = document.getElementById("vi-add-factura");
  const wrapFac = document.getElementById("vi-factura-wrap");
  if (chkFac && wrapFac) {
    chkFac.addEventListener("change", () => {
      wrapFac.style.display = chkFac.checked ? "block" : "none";
      if (chkFac.checked) { const f = document.getElementById("vi-factura"); if (f) f.focus(); }
    });
  }
  // DESCUENTO / PRECIO POR VENTA (JFC/Belén 2026-09-15). "Adjust price" revela la
  // cajita y la pre-llena con el precio de lista para editar hacia abajo. Los
  // botones llenan de un toque el precio de casa o el de lista. confirmarVenta
  // lee vi-precio-override: si tiene valor, es el precio cobrado en esta venta.
  {
    const _pt = document.getElementById("vi-precio-toggle");
    const _pb = document.getElementById("vi-precio-box");
    const _pi = document.getElementById("vi-precio-override");
    if (_pt && _pb && _pi) {
      _pt.addEventListener("click", () => {
        const abrir = _pb.style.display === "none";
        _pb.style.display = abrir ? "block" : "none";
        if (abrir) { if (!_pi.value) { _pi.value = Number(precioEntradaElegido(p) ?? p.precio).toFixed(2); _pi.dispatchEvent(new Event("input", { bubbles: true })); } _pi.focus(); _pi.select(); }
      });
      const _casaBtn = document.getElementById("vi-precio-casa-btn");
      if (_casaBtn) _casaBtn.addEventListener("click", () => { _pi.value = Number(p.precioCasa).toFixed(2); _pi.dispatchEvent(new Event("input", { bubbles: true })); _pi.focus(); });
      const _listaBtn = document.getElementById("vi-precio-lista-btn");
      if (_listaBtn) _listaBtn.addEventListener("click", () => { _pi.value = Number(p.precio).toFixed(2); _pi.dispatchEvent(new Event("input", { bubbles: true })); _pi.focus(); });
    }
  }
  // CORTESÍA / FIADO (JFC 2026-09-08). Cortesía = sin precio (el costo sí cuenta);
  // Fiado = va a la deuda del cliente. Son excluyentes (una cortesía no genera
  // deuda). Fiado necesita un cliente elegido: se avisa en el hint. El registro
  // real de la deuda lo hace confirmarVentaConInfo tras la venta.
  const chkCort = document.getElementById("vi-cortesia");
  const chkFia = document.getElementById("vi-fiado");
  const cfHint = document.getElementById("vi-cf-hint");
  const syncCortFia = () => {
    if (!cfHint) return;
    let txt = "";
    if (chkCort && chkCort.checked) {
      if (chkFia) chkFia.checked = false;
      txt = t("sale.hintCourtesy");
    } else if (chkFia && chkFia.checked) {
      const cid = (document.getElementById("vi-cliente") || {}).value || "";
      txt = cid ? t("sale.hintFiado") : t("sale.hintFiadoNoCust");
    }
    cfHint.textContent = txt;
  };
  if (chkCort) chkCort.addEventListener("change", () => { if (chkCort.checked && chkFia) chkFia.checked = false; syncCortFia(); });
  if (chkFia) chkFia.addEventListener("change", () => { if (chkFia.checked && chkCort) chkCort.checked = false; syncCortFia(); });
  { const _sc = document.getElementById("vi-cliente"); if (_sc) _sc.addEventListener("change", syncCortFia); }
  // HOTFIX Belén 2026-10-12: cantidad visible con o sin cliente.
  // Seleccionar cliente nunca borra ni fuerza la cantidad.
  const cantWrap = document.getElementById("vi-cant-wrap");
  if (cantWrap) cantWrap.style.display = "block";
  // #5 (JFC 2026-09-02): crédito ↔ ítem ↔ venta. Al elegir un cliente, si tiene
  // crédito vigente (no expirado) atado a ESTE ítem, se avisa — a consola (no
  // banner) y con un hint discreto dentro del mismo modal. Cierra el lazo "el
  // crédito solo se gasta en el mismo item".
  const avisarCredito = async () => {
    const hintEl = document.getElementById("vi-credito-hint");
    if (hintEl) hintEl.textContent = "";
    const cid = selCli.value;
    if (!cid) return;
    try {
      const info = await (await fetch(`${API}/clientes/${cid}/cartera`)).json();
      if (!info || info.saldo <= 0 || !Array.isArray(info.historial)) return;
      const hoy = new Date().toLocaleDateString("en-CA");
      const match = info.historial.some((h) => {
        if (h.tipo !== "abono") return false;
        const mi = /\[for:([^\]]+)\]/.exec(h.motivo || "");
        const me = /\[exp:(\d{4}-\d{2}-\d{2})\]/.exec(h.motivo || "");
        return mi && mi[1].trim() === p.nombre && (!me || me[1] > hoy);
      });
      if (match) {
        console.info(`[crédito] Este cliente tiene crédito vigente para "${p.nombre}" (saldo ${fmtMoney(info.saldo)}).`);
        if (hintEl) hintEl.textContent = t("sale.hintCredit").replace("{item}", p.nombre).replace("{monto}", fmtMoney(info.saldo));
      }
    } catch (_) {}
  };
  selCli.addEventListener("change", avisarCredito);
  if (clienteElegido && Array.from(selCli.options).some(o => o.value === clienteElegido)) {
    selCli.value = clienteElegido;
    selCli.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    avisarCredito();
  }
  /* v361: impuesto de ESTA venta, con la configuración del cuaderno. Solo
     informa; el cálculo que se guarda lo hace el backend al confirmar. */
  let _viCfgImp = null;
  const pintarImpuestoVenta = () => {
    const el2 = document.getElementById("vi-impuesto");
    if (!el2) return;
    const c = _viCfgImp;
    const g = (id) => caja.querySelector("#" + id);
    const cant = Math.max(1, Number((g("vi-servings") || cantidad || g("vi-personas") || {}).value) || 1); // v430: ticket = personas
    const ov = g("vi-precio-override");
    const cortesia = !!g("vi-cortesia")?.checked;
    const manual = ov && ov.value !== "" ? Number(ov.value) : null;
    const precio = manual ?? Number(precioEntradaElegido(p) ?? (cantidad ? p.precioRebajado : null) ?? p.precio);
    const precioCentavos = precio >= 0 && Number.isFinite(precio) ? Math.round(precio + "e2") : NaN;
    const baseC = cortesia ? 0 : cantidad ? precioCentavos * cant : Math.round(precio * cant * 100);
    const gravado = c && c.activo && c.tasa > 0 && !p.exentoImpuesto;
    const montoC = !gravado ? 0 : c.modo === "agregado" ? Math.round(baseC * c.tasa / 100) : baseC - Math.round(baseC / (1 + c.tasa / 100));
    const total = g("vi-total");
    const totalCentavos = baseC + (gravado && c.modo === "agregado" ? montoC : 0);
    if (total && cantidad) {
      const entradasValidas = cantidad.value !== "" && cantidad.checkValidity() &&
        (cortesia || !ov || ov.checkValidity());
      total.textContent = !caja.querySelector("#vi-confirmar")?.disabled && entradasValidas && Number.isSafeInteger(totalCentavos) && (c || cortesia || p.exentoImpuesto)
        ? " · " + fmtMoney(totalCentavos / 100) : "";
    }
    if (!gravado || !(baseC > 0)) { el2.style.display = "none"; return; }
    el2.textContent = c.modo === "agregado"
      ? t("sale.taxAdded").replace("{name}", c.nombre).replace("{rate}", c.tasa).replace("{tax}", fmtMoney(montoC / 100)).replace("{total}", fmtMoney((baseC + montoC) / 100))
      : t("sale.taxIncluded").replace("{name}", c.nombre).replace("{rate}", c.tasa).replace("{tax}", fmtMoney(montoC / 100));
    el2.style.display = "block";
  };
  fetch(`${API}/config/impuesto`).then(r => r.ok ? r.json() : null).then(c => {
    if (!c || !caja.contains(confirmar)) return;
    _viCfgImp = c;
    pintarImpuestoVenta();
  }).catch(() => {});
  ["vi-cantidad", "vi-servings", "vi-precio-override", "vi-personas", "vi-modalidad"].forEach((id) => { const e3 = document.getElementById(id); if (e3) { e3.addEventListener("input", pintarImpuestoVenta); e3.addEventListener("change", pintarImpuestoVenta); } });
  const modalidad = document.getElementById("vi-modalidad");
  if (modalidad) modalidad.addEventListener("change", () => {
    const precio = precioEntradaElegido(p);
    const lealtad = document.getElementById("vi-lealtad");
    if (lealtad) lealtad.dataset.precio = precio ?? p.precio;
    if (selCli) selCli.dispatchEvent(new Event("change", { bubbles: true }));
  });
  { const cc = document.getElementById("vi-cortesia"); if (cc) cc.addEventListener("change", pintarImpuestoVenta); if (chkFia) chkFia.addEventListener("change", pintarImpuestoVenta); }
  _viPintarImpuesto = pintarImpuestoVenta;
  pintarImpuestoVenta();
  if (esBar) {
    const sInp = document.getElementById("vi-servings");
    const bEl = document.getElementById("vi-botellas");
    const actualizar = () => {
      const n = Math.max(1, Number(sInp.value) || 1);
      bEl.textContent = t("sale.hintBottles").replace("{n}", n).replace("{b}", (n / _servPorBotella).toFixed(2)).replace("{x}", _servPorBotella);
    };
    sInp.addEventListener("input", actualizar);
    actualizar();
    _viBarActualizar = actualizar;
  }
  // Cambio de idioma con el panel abierto (auditoría Codex #6): los textos
  // estáticos los traduce applyStatic; estos tres se calculan, así que se
  // recalculan aquí. No toca ningún valor elegido ni escrito.
  window._viRefrescarTextos = () => {
    try { syncCortFia(); } catch (_) {}
    try { avisarCredito(); } catch (_) {}
    try { if (_viPintarImpuesto) _viPintarImpuesto(); } catch (_) {}
    try { if (_viBarActualizar) _viBarActualizar(); } catch (_) {}
  };
}
let _viBarActualizar = null;
let _viPintarImpuesto = null;
window.addEventListener("oc-lang-change", () => { if (window._viRefrescarTextos) window._viRefrescarTextos(); });
function cancelarPanelVentaInfo(){
  const overlay = document.getElementById("oc-ventainfo-overlay");
  if (overlay) overlay.style.display = "none";
  const caja = document.getElementById("oc-ventainfo-caja");
  if (caja) { caja.onkeydown = null; caja.innerHTML = ""; }
  _ventaInfoProductoCache = null;
  window._viRefrescarTextos = null; _viBarActualizar = null;
}
async function confirmarVentaConInfo(id, esTicket){
  if (_ventasEnCurso.has(id)) return;
  const g = (x) => { const el = document.getElementById(x); return el ? el.value.trim() : ""; };
  /* Bar (JFC 2026-08-27): se vende por servings; cantidad = servings y se
     registra el equivalente en botellas en info. Stock se cuenta en servings. */
  const _pBar = _ventaInfoProductoCache;
  const _esBar = _pBar && _pBar.tipoProducto === "bar";
  const _servPorBotella = _esBar ? Math.max(1, Math.round((Number(_pBar.botellaMl) || 750) / (Number(_pBar.servingMl) || 50))) : 0;
  const _servings = _esBar ? Math.max(1, Number(g("vi-servings")) || 1) : 1;
  const clienteId = document.getElementById("vi-cliente").value || undefined;
  // JFC 2026-09-02: cantidad de mostrador (varios de golpe) solo sin cliente y
  // en productos normales (no bar/ticket). Con cliente o bar/ticket = 1.
  // FIX idiomARTE (JFC 2026-09-30, v430): en un ticket "People in the reservation: 2" registraba
  // UNA sola unidad (cantidad fija en 1): se cobraba y descontaba una plaza por reserva de dos.
  // Ahora en tickets la cantidad = personas de la reserva (vacio = 1).
  const _cantMostrador = esTicket
    ? Math.max(1, Math.floor(Number(g("vi-personas")) || 1))
    : (_esBar ? 1 : Number(g("vi-cantidad")));
  const _facturaOn = (() => { const c = document.getElementById("vi-add-factura"); return !!(c && c.checked); })();
  // CORTESÍA / FIADO (JFC 2026-09-08). Excluyentes: una cortesía (precio 0) no
  // genera deuda. Fiado necesita un cliente para colgarle la deuda.
  const _cortesiaOn = (() => { const c = document.getElementById("vi-cortesia"); return !!(c && c.checked); })();
  let _fiadoOn = (() => { const c = document.getElementById("vi-fiado"); return !!(c && c.checked); })();
  if (_cortesiaOn) _fiadoOn = false;
  /* PRECIO POR VENTA (JFC/Belén 2026-09-15). Si el cajero puso un monto en
     "Adjust price", ese es el precio cobrado en esta venta (descuento / precio
     de casa). Vacío o inválido => sin override (precio de lista). Cortesía manda
     (precio 0), así que si está marcada, se ignora el override. */
  const _ovEl = document.getElementById("vi-precio-override");
  const _ovRaw = g("vi-precio-override");
  const _ovNum = _ovRaw === "" ? NaN : Number(_ovRaw);
  // Un precio escrito pero inválido NUNCA se convierte silenciosamente en el
  // precio de lista: esa sustitución cobraría un monto distinto del elegido.
  const _ovInvalido = !_cortesiaOn && _ovEl &&
    (_ovEl.validity.badInput || (_ovRaw !== "" &&
      (!Number.isFinite(_ovNum) || _ovNum < 0 || !_ovEl.checkValidity())));
  const _tieneOverride = !_cortesiaOn && Number.isFinite(_ovNum) && _ovNum >= 0;
  const eventoVenta=infoEventoActivo();
  const info = {
    ...eventoVenta,
    ...(esTicket ? {fechaEventoTicket:g("vi-fecha")} : {}),
    fechaVenta: g("vi-fecha-venta"), fechaEvento: g("vi-fecha") || (!esTicket && eventoVenta ? eventoVenta.fechaEvento : ""), numPersonas: g("vi-personas"), nombrePagador: g("vi-pagador"),
    formaPago: _fiadoOn ? "fiado" : g("vi-forma-pago"),
    /* A durable fiado sale includes its debt obligation in the same sale. */
    ...(_fiadoOn && clienteId ? { fiadoAtomico: true } : {}),
    notas: g("vi-notas"),
    ...(_cortesiaOn ? { cortesia: true } : {}),
    ...(_tieneOverride ? { precioOverride: _ovNum } : {}),
    ...(_facturaOn ? { factura: g("vi-factura") || "(sin número)" } : {}),
    ...(_esBar ? { servings: _servings, botellas: +(_servings / _servPorBotella).toFixed(2) } : {})
  };
  const msg = document.getElementById("vi-msg");
  if (document.getElementById("vi-modalidad") && !g("vi-modalidad")) {
    msg.textContent = window.OCI18n && window.OCI18n.locale() === "es" ? "Elige con reserva o sin reserva." : "Choose reservation or walk-in.";
    document.getElementById("vi-modalidad").focus();
    return;
  }
  if (!esTicket && !_esBar && (!Number.isSafeInteger(_cantMostrador) || _cantMostrador < 1)) {
    msg.style.color = "var(--rojo-ink,#a3392a)";
    msg.textContent = (window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es")
      ? "La cantidad debe ser un entero mayor que cero."
      : "Quantity must be a whole number greater than zero.";
    document.getElementById("vi-cantidad").focus();
    return;
  }
  if (_ovInvalido) {
    msg.style.color = "var(--rojo-ink,#a3392a)";
    msg.textContent = t("sold.invalidSalePrice");
    _ovEl.focus();
    return;
  }
  // JFC 2026-09-30 (v430): la fecha del evento/clase ya NO es obligatoria al vender; se pone al
  // crear el ticket y viene precargada. Vacia = el motor usa la del ticket.
  if (_fiadoOn && !clienteId){
    msg.style.color = "var(--rojo-ink,#a3392a)";
    msg.textContent = "On credit needs a customer — pick one above (or use New).";
    return;
  }
  const _nombreFiado = (_ventaInfoProductoCache && _ventaInfoProductoCache.nombre) || "";
  // REGLA DURA JFC 2026-09-30 (shell v429): COUNTER NO ES LA CASA. COUNTER SALE = venta
  // de mostrador/puerta y se comisiona con el trato de la pieza o de la percha (el motor
  // lo aplica). Reemplaza el diseño del 2026-09-22 ("venta pura de la casa"), que chocaba
  // con la comision puesta en la pieza. Sigue sin exigir elegir persona y NO borra ni
  // modifica el acuerdo permanente de la percha. Solo si el usuario elige una persona se
  // guarda esa asignación antes de vender para calcular el reparto correcto.
  // FIX (JFC 2026-09-22): este PUT tragaba cualquier fallo (catch vacío) y la
  // venta seguía de todos modos, así que el split podía calcularse con el
  // acuerdo/comisionista VIEJO si la asignación no llegó a guardarse (offline,
  // conflicto de red, etc.) — causa real de "Commissions no coincide entre
  // dispositivos". Ahora, si el selector pide un comisionista y el PUT falla o
  // el servidor no confirma, la venta se BLOQUEA con aviso claro en vez de
  // registrarse con un reparto potencialmente equivocado.
  let _modoComisionVenta = "counter";
  {
    const _selCom = document.getElementById("vi-comisionista");
    const _p2 = _ventaInfoProductoCache;
    const _comisionistaElegido = _selCom && _selCom.value !== "__counter__" ? _selCom.value : "";
    /* 2026-09-25: ya NO se reasigna la percha antes de vender. La persona viaja con la
       venta (promotoraId) y el servidor aplica su trato. Ese PUT previo era un paso extra
       que podia fallar y bloquear la venta ("no deja registrar un instante"), y ademas
       cambiaba en silencio el asociado FIJO de la percha en cada venta. */
    if (_comisionistaElegido && _p2) _modoComisionVenta = "associate";
  }
  _ventasEnCurso.add(id);
  try {
    let res, data;
    try {
      const ventaDatos = { cantidad: _esBar ? _servings : _cantMostrador, clienteId, info, modalidadVenta: g("vi-modalidad") || undefined, modoComision: _modoComisionVenta,
        promotoraId: (_modoComisionVenta === "associate" && document.getElementById("vi-comisionista")) ? (document.getElementById("vi-comisionista").value || null) : null,
        asistenteId: (_modoComisionVenta === "associate" && document.getElementById("vi-asistente")) ? (document.getElementById("vi-asistente").value || null) : null,
        asistentePct: (document.getElementById("vi-asistente-pct") || {}).value,
        direccionComision: leerFlechaComision("vi-direccion") };
      const intento = _ocVentaOpPendiente("confirm", id, ventaDatos);
      res = await fetch(`${API}/productos/${id}/venta`, {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ ...ventaDatos, opId: intento.opId })
      });
      data = await res.json();
      if (res.ok && !_ocVentaReciboVerificado(data,intento)) {
        msg.style.color = "var(--rojo-ink,#a3392a)";
        msg.textContent = "Sale receipt not verified. Check Sold before retrying this same operation.";
        return;
      }
      if (res.ok) _ocVentaIntentoConfirmado(intento);
    } catch (err) {
      console.error("[confirmarVentaConInfo]", err);
      msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = "Could not reach the server. The sale was NOT recorded.";
      return;
    }
    if (!res.ok){ msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = data.error; return; }
    cancelarPanelVentaInfo();
    if (document.getElementById(fichaTargetActual)) pintarFicha(data.producto);
    if (document.getElementById("gridVender")) cargarGridVender();
    if (document.getElementById("cierreDia") && document.getElementById("cierreDia").open) cargarCierreLista();
    if (document.getElementById("ventasSold") && document.getElementById("ventasSold").open) cargarVentasSold();
    if (data.ventaId) mostrarToastAnular(data.ventaId, id);
    if (data.ventaId) ofrecerAvisoComisionista(data.ventaId, data.producto && data.producto.ubicacionId, data.avisoComisionista);
    // FIADO → deuda en Clientes (JFC 2026-09-08). La venta ya quedó asentada
    // (es ingreso, aunque impago); aquí se cuelga la deuda al cliente con el
    // endpoint que ya existe. Si falla, la venta NO se pierde: se avisa a consola.
    if (_fiadoOn && clienteId) {
      // Use the committed sale total, including its actual markdown and quantity.
      const _montoFiado = data.montoVenta;
      if (_montoFiado !== 0) {
        let conflictoFiado = false;
        try {
          if (!Number.isFinite(_montoFiado) || _montoFiado < 0) throw new Error("Missing committed sale amount");
          // Codex 2026-10-07: retain the returned sale ID; never infer a debt link from its label.
          // One idempotent retry on transient network/5xx failure before surfacing exact error detail.
          const _postFiar = () => fetch(`${API}/clientes/${clienteId}/fiar`, {
            method: "POST", headers: { "Content-Type": "application/json", "X-F123-Receipt": "only" },
            body: JSON.stringify({ monto: _montoFiado, motivo: `Sale on credit: ${_nombreFiado}`, ventaId: data.ventaId })
          });
          let deudaRes;
          try {
            deudaRes = await _postFiar();
            if (deudaRes.status >= 500) deudaRes = await _postFiar();
          } catch (_) {
            deudaRes = await _postFiar();
          }
          conflictoFiado = deudaRes.status === 409;
          let _det = "";
          if (!deudaRes.ok) {
            try {
              const _jb = await deudaRes.json();
              if (_jb && _jb.error) _det = ": " + String(_jb.error).slice(0, 140);
            } catch (_) {}
          }
          if (!deudaRes.ok) throw new Error(`Debt posting failed (${deudaRes.status}${_det})`);
          const deuda = await deudaRes.json();
          if (!deuda || deuda.error || typeof deuda.movimientoId !== "string" || !deuda.movimientoId.trim()) {
            throw new Error("Missing credit sale receipt.");
          }
          try { window.OCReactivo && window.OCReactivo.emitir("clientes"); } catch (_) {}
        } catch (e) {
          // The committed sale can itself carry the obligation if the secondary write fails.
          // Only an exact, payable match for this customer can confirm it.
          let verificado = false;
          try {
            const r = await fetch(`${API}/clientes/${clienteId}/cartera`, { cache: "no-store" });
            const vista = r.ok ? await r.json() : null;
            const cargos = vista && !vista.error && vista.saldoProvisional === false &&
              Array.isArray(vista.consumosPendientes) ?
              vista.consumosPendientes.filter(c => c.cargoKey === "venta:" + data.ventaId) : [];
            const centavos = Math.round(_montoFiado * 100);
            verificado = !conflictoFiado && Number.isFinite(_montoFiado) && Number.isSafeInteger(centavos) && centavos > 0 &&
              cargos.length === 1 && Number.isFinite(cargos[0].monto) &&
              Number.isFinite(cargos[0].pendiente) && cargos[0].pendiente > 0 && cargos[0].pendiente <= cargos[0].monto &&
              Math.round(cargos[0].monto * 100) === centavos;
          } catch (_) {}
          if (verificado) {
            try { window.OCReactivo && window.OCReactivo.emitir("clientes"); } catch (_) {}
          } else {
            console.error("[fiado] no se pudo confirmar la deuda:", e);
            const es = window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es";
            // v736 (JFC 2026-11-11): este aviso ya NO es un alert nativo bloqueante; el MISMO texto
            // se muestra como línea dentro de la ficha del producto (o en el contenedor del toast de venta).
            // Para volver al cuadro bloqueante: reemplazar este bloque por un alert nativo con _txtFiado. Texto sin cambios.
            const _causaFiado = (e && e.message) ? ` (${String(e.message).slice(0, 180)})` : "";
            const _txtFiado = (es
              ? "La venta quedó registrada, pero no se pudo confirmar el fiado. Revisa primero el saldo del cliente; no repitas la venta."
              : "The sale was recorded, but the debt could not be confirmed. Check the customer's balance first; do not repeat the sale.") + _causaFiado;
            const _hostFiado = document.getElementById(fichaTargetActual) || document.getElementById("oc-toast-venta");
            if (_hostFiado) {
              let _lin = document.getElementById("oc-fiado-aviso");
              if (!_lin) { _lin = document.createElement("div"); _lin.id = "oc-fiado-aviso"; _lin.className = "linea"; _lin.setAttribute("role", "alert"); _hostFiado.appendChild(_lin); }
              _lin.style.cssText = "font-size:14px;font-weight:700;margin-top:10px;color:var(--rojo-ink,#a3392a);";
              _lin.textContent = _txtFiado;
            }
          }
        }
      }
    }
    // Túnel reactivo (JFC 2026-09-04): recalcular en vivo el ranking de
    // Promoters/commissionists y el reparto de perchas si están a la vista.
    try { window.OCReactivo && window.OCReactivo.emitir("ventas"); } catch (_) {}
  } finally {
    _ventasEnCurso.delete(id);
  }
}

/* LISTA DE VENTAS EDITABLE (JFC 2026-09-02). Expandible dentro de Sold. Muestra
   lo ya vendido (más reciente primero), agrupado por día, y deja editar con
   lapicito o cancelar ex-post. Mobile-first: tarjetas, sin <table>. */
async function cargarVentasSold(){
  const cont = document.getElementById("ventasSoldLista");
  if (!cont) return;
  cont._ocEditarVenta = null;
  const audit = document.getElementById("ventasSoldAudit");
  if (audit) audit.innerHTML = ""; // A failed reload must not leave yesterday's totals visible.
  cont.innerHTML = '<p style="color:var(--ink-soft);font-size:14px;">Loading…</p>';
  let rows = [];
  try { rows = await (await fetch(`${API}/ventas/todas?ubicacionId=${ubicacionActual}`)).json(); }
  catch (_) { cont.innerHTML = '<p style="color:var(--rojo-ink,#a3392a);font-size:14px;">Could not load sales.</p>'; return; }
  if (!Array.isArray(rows) || !rows.length) {
    if (window.OCSalesAuditUI) window.OCSalesAuditUI.mount(audit, [], {lang:window.OCI18n && window.OCI18n.getLang()});
    cont.innerHTML = '<p style="color:var(--ink-soft);font-size:14px;">No sales recorded yet.</p>'; return;
  }
  rows.sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  /* v506 (Belen 2026-10-14): la busqueda de arriba filtraba solo el resumen; las
     ventas con lapiz seguian todas en orden de fecha y habia que bajar mucho.
     Ahora la lista editable muestra SOLO lo que coincide con la busqueda, y cada
     resultado de arriba trae "Corregir" que abre el editor de esa venta. */
  const _filtroVS = { ids: null };
  /* C239: Sold mounts the first 120 sales (Gemini C237, Safari memory). Search and "Corregir" must still reach
     older sales, so they mount the missing rows on demand through _montarVS (assigned after the rows are drawn). */
  let _montarVS = null;
  const _aplicarFiltroVS = () => {
    if (_filtroVS.ids && _montarVS) _montarVS(_filtroVS.ids);
    cont.querySelectorAll('.oc-vs-row').forEach((row) => { row.style.display = (!_filtroVS.ids || _filtroVS.ids.has(String(row.getAttribute('data-id')))) ? '' : 'none'; });
  };
  const _opcionesAudit = {
    lang: window.OCI18n && window.OCI18n.getLang(),
    onFilter: (ids, activo) => { _filtroVS.ids = activo ? new Set(ids) : null; _aplicarFiltroVS(); },
    onEdit: (id, fromLink) => {
      const _buscarFila = () => Array.prototype.find.call(cont.querySelectorAll('.oc-vs-row'), (r) => String(r.getAttribute('data-id')) === String(id));
      let row = _buscarFila();
      if (!row && _montarVS) { _montarVS(new Set([String(id)])); row = _buscarFila(); } // C239
      if (!row) return false;
      row.style.display = '';
      const editor = row.querySelector('.oc-vs-editor');
      _llenarClientesVS(row, id); // C237
      const edit = row.querySelector('.oc-vs-edit');
      if (edit && editor) editor.style.display = 'block';
      const focus = edit && editor ? editor.querySelector('input:not(:disabled),select:not(:disabled)') : null;
      if (focus) focus.focus({preventScroll:true});
      if (!edit && fromLink) void ocAlert(_tx('You can view this sale here. Your current access does not allow editing.', 'Puedes consultar esta venta aquí. Tu acceso actual no permite editarla.'));
      try { row.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) { row.scrollIntoView(); }
      return true;
    }
  };
  if (window.OCSalesAuditUI) window.OCSalesAuditUI.mount(document.getElementById("ventasSoldAudit"), rows, _opcionesAudit);
  // #8 (JFC 2026-09-02): editar/cancelar una venta asentada es solo dueño/admin
  // (el backend también lo exige). El encargado ve el registro, no lo altera.
  const _rolVS = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
  const _puedeGestionarVenta = _rolVS === "dueno" || _rolVS === "admin" || _rolVS === "empleado";
  const money = (v) => { try { return new Intl.NumberFormat((window.OCI18n && window.OCI18n.locale()) || "en-US", { style: "currency", currency: "USD" }).format(v || 0); } catch (_) { return "$" + Number(v || 0).toFixed(2); } };
  const fmtFecha = (iso) => { try { return new Date(iso).toLocaleString((window.OCI18n && window.OCI18n.locale()) || "en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (_) { return iso; } };
  // v489 (Belen 2026-10-12): the editor needs the customer list. A walk-in sale
  // recorded by mistake (the old rule hid Quantity when a customer was chosen)
  // could not become "on account": v488 asked for a customer with no place to
  // choose one. The backend already accepts clienteId and refuses to move an
  // existing credit receipt or a settled commission (409/400).
  let _clientesVS = [];
  try { const _r = await (await fetch(`${API}/clientes`)).json(); if (Array.isArray(_r)) _clientesVS = _r; } catch (_) {}
  /* C237 (JFC 23 nov 2026: «se crashea sola la app ... SAFARI»): Sold pintaba en CADA venta la lista completa de clientes
     (ventas x clientes opciones ocultas; miles de ventas y cientos de clientes = cientos de miles de nodos y iOS mata la
     pestana). Ahora cada venta nace solo con su propio cliente y la lista completa se llena al abrir su editor (lapiz).
     Lo que se guarda no cambia: el valor elegido es el mismo. PARA REVERTIR: llamar siempre _opcionesCliente(v, true). */
  const _opcionesCliente = (v, completa) => {
    const lista = completa ? _clientesVS.slice() : [];
    // Keep the sale's own customer even if it no longer shows in operative lists.
    if (v.clienteId && !lista.some(c => c.id === v.clienteId)) lista.push({ id: v.clienteId, nombre: v.clienteNombre || v.clienteId });
    return `<option value=""${v.clienteId ? "" : " selected"}>${escHtml(t("sold.noCustomer"))}</option>` +
      lista.map(c => `<option value="${escHtml(c.id)}"${c.id === v.clienteId ? " selected" : ""}>${escHtml(c.nombre || "")}</option>`).join("");
  };
  // C237: the full customer list is built only when a sale's editor opens (pencil or "Corregir").
  const _llenarClientesVS = (row, id) => {
    const _sel = row && row.querySelector(".vs-cliente");
    if (!_sel || _sel.dataset.completa) return;
    const _v = rows.find(x => String(x.id) === String(id)) || {}, _val = _sel.value;
    _sel.innerHTML = _opcionesCliente(_v, true); _sel.value = _val; _sel.dataset.completa = "1";
  };
  // v491 (2026-10-13): the Sold editor was English-only even with the app in Spanish.
  const _esVS = !!(window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
  const _tx = (en, es) => _esVS ? es : en;
  const _opcionCliInicial = (v) => v.clienteId
    ? `<option value="${escHtml(v.clienteId)}" selected>${escHtml(v.clienteNombre || v.clienteId)}</option>`
    : `<option value="" selected>${escHtml(t("sold.noCustomer"))}</option>`;
  const _renderFilaVS = (v) => {
    const total = (v.precioUnit || 0) * (v.cantidad || 1);
    /* Corrida Hugo/Paco/Luis (2026-09-24). "Settled" solo tiene sentido si la venta
       pago comision (netoCasa != null): una COUNTER SALE no se le paga a nadie (B5).
       Antes toda venta SIN cliente decia "Counter sale", aunque pagara comision:
       la pantalla llamaba "de la casa" a ventas de una comisionista y la COUNTER
       SALE real no tenia marca. Ahora: sin cliente = "No customer"; la counter
       lleva su chip; y si hubo comision, cuanto y a quien (dato que ya existia). */
    const _tieneComision = v.netoCasa !== null && v.netoCasa !== undefined;
    const bloqueada = !!v.liquidada && _tieneComision;
    const cli = v.clienteNombre ? escHtml(v.clienteNombre) : t("sold.noCustomer");
    const chips = [];
    if (v.modoComision === "counter") chips.push("<em>" + t("sold.chipCounter") + "</em>");
    else if (Number(v.comisionAsociado) > 0) chips.push(v.asociadoNombre ? window.tf("sold.chipCommission", { monto: money(v.comisionAsociado), nombre: escHtml(v.asociadoNombre) }) : window.tf("sold.chipCommissionNoName", { monto: money(v.comisionAsociado) }));
    if (v.cortesia) chips.push("Courtesy");                          // JFC 2026-09-08
    if (v.formaPago === "fiado") chips.push("On account (fiado)");   // JFC 2026-09-08
    else if (v.formaPago) chips.push(escHtml(v.formaPago));
    if (v.factura) chips.push("Invoice " + escHtml(v.factura));
    if (v.eventoNombre) chips.push(escHtml(v.eventoNombre));
    return `<div class="tag-card oc-vs-row" data-id="${v.id}" style="padding:10px 12px;margin-bottom:8px;background:var(--blanco-calido,#fbf5e8);">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:15px;"><a href="#" class="oc-vs-goto" data-nombre="${escHtml(v.productoNombre)}" title="Find this product above" style="color:var(--azul-medio,#2c4a68);text-decoration:none;">${escHtml(v.productoNombre)}</a> <span style="color:var(--ink-soft);font-weight:400;">×${v.cantidad}</span></div>
          <div style="font-size:13px;color:var(--ink-soft);">${fmtFecha(v.fecha)} · ${cli}${chips.length ? " · " + chips.join(" · ") : ""}</div>
          ${v.notas ? `<div style="font-size:13px;color:var(--ink-soft);font-style:italic;">“${escHtml(v.notas)}”</div>` : ""}
          ${bloqueada ? `<div style="font-size:13px;color:var(--sim-verde-dk,#1a6e3c);font-weight:700;margin-top:2px;">Settled — locked${v.devuelta ? " · Returned (deducted from the next payment)" : ""}</div>` : ""}
          ${(v.reparto && v.asistenteNombre) ? `<div style="font-size:13px;color:var(--ink-soft);">Split with ${escHtml(v.asistenteNombre)} (${v.reparto[1].pct}% of the commission)</div>` : ""}
        </div>
        <div style="text-align:right;flex:0 0 auto;">
          <div style="font-weight:700;font-size:15px;">${money(total)}</div>
          ${!_puedeGestionarVenta ? "" : `<button type="button" class="oc-vs-edit oc-edit-btn oc-edit-btn--warn" title="Edit (changes a recorded sale)"
            style="margin-top:6px;">✎</button>`}
          ${(bloqueada || !_puedeGestionarVenta) ? "" : `<button type="button" class="oc-vs-cancel" title="Undo sale" aria-label="Undo sale"
            style="margin-top:6px;margin-left:4px;font-size:18px;font-weight:700;padding:2px 8px;border:2px solid var(--rojo,#E8365D);border-radius:6px;background:transparent;color:var(--rojo-ink,#E8365D);cursor:pointer;">↶</button>`}
          ${(bloqueada && !v.devuelta && _puedeGestionarVenta) ? `<button type="button" class="oc-vs-return" title="Return (the commission is deducted from the next payment)"
            style="margin-top:6px;font-size:14px;font-weight:700;padding:4px 10px;border:2px solid var(--rust,#E86040);border-radius:6px;background:transparent;color:var(--rust-ink,#E86040);cursor:pointer;">Return</button>` : ""}
        </div>
      </div>
      <div class="oc-vs-editor" style="display:none;margin-top:10px;padding-top:10px;border-top:1px solid var(--linea,#D7E0E8);">
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <label style="font-size:13px;flex:1;min-width:90px;">${_tx("Quantity","Cantidad")}<br><input class="vs-cant" type="number" min="1" step="1" value="${escHtml(v.cantidad ?? "")}" ${bloqueada ? "disabled" : ""} style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          <label style="font-size:13px;flex:1;min-width:110px;">${_tx("Unit price ($)","Precio unitario ($)")}<br><input class="vs-precio" type="number" min="0" step="any" value="${escHtml(v.precioUnit ?? "")}" ${bloqueada ? "disabled" : ""} title="Correct the amount if it was entered wrong" style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          <label style="font-size:13px;flex:1 1 100%;min-width:120px;">${_tx("Customer","Cliente")}<br>
            <select class="vs-cliente" ${bloqueada && !v.clienteId && v.formaPago !== 'fiado' ? 'data-first-debtor="true"' : ''} ${(bloqueada || v.formaPago === "fiado") ? "disabled" : ""} style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;">${_opcionCliInicial(v)}</select></label>
          <label style="font-size:13px;flex:1;min-width:120px;">${_tx("Payment method","Forma de pago")}<br>
            <select class="vs-pago" style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;">
              <option value=""${v.formaPago ? "" : " selected"}>—</option>
              <option value="cash"${v.formaPago === "cash" ? " selected" : ""}>${_tx("Cash","Efectivo")}</option>
              <option value="fiado"${v.formaPago === "fiado" ? " selected" : ""}>${_tx("On account (fiado)","Fiado")}</option>
              <option value="transfer"${v.formaPago === "transfer" ? " selected" : ""}>${_tx("Transfer","Transferencia")}</option>
              <option value="card"${v.formaPago === "card" ? " selected" : ""}>${_tx("Card","Tarjeta")}</option>
              <option value="other"${v.formaPago === "other" ? " selected" : ""}>${_tx("Other","Otro")}</option>
            </select></label>
        </div>
        <label style="display:block;font-size:13px;margin-top:8px;">${_tx("Invoice number (optional)","Número de factura (opcional)")}<br><input class="vs-factura" type="text" value="${escHtml(v.factura || "")}" style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
        <label style="display:block;font-size:13px;margin-top:8px;">${_tx("Notes","Notas")}<br><input class="vs-notas" type="text" value="${escHtml(v.notas || "")}" style="width:100%;padding:6px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button type="button" class="ir oc-vs-save" style="padding:7px 14px;">${_tx("Save changes","Guardar cambios")}</button>
          <button type="button" class="oc-vs-cancel-edit" style="padding:7px 14px;border:2px solid var(--linea,#D7E0E8);border-radius:8px;background:transparent;cursor:pointer;">${_tx("Cancel","Cancelar")}</button>
        </div>
        <p class="vs-msg" style="font-size:13px;font-weight:700;margin:6px 0 0;"></p>
      </div>
    </div>`;
  };
  const _vsLimitInicial = 120;
  let _vsMontadas = Math.min(rows.length, _vsLimitInicial);
  cont.innerHTML = rows.slice(0, _vsMontadas).map(_renderFilaVS).join("") +
    (rows.length > _vsMontadas ? `<div id="oc-vs-more-wrap" style="margin:8px 0 12px;"><button type="button" id="oc-vs-show-more" class="tecla" style="min-height:44px;">${_tx("Show more sales","Mostrar más ventas")} (${rows.length - _vsMontadas})</button></div>` : "");
  // JFC 2026-09-23: "abajo de Sold puede todas las ventas" -> resumen por producto
  // de las mismas filas del log (se repinta con cada edicion o deshacer).
  const _vsProd = agruparVentasPorProducto(rows, false);
  if (_vsProd.length) cont.insertAdjacentHTML("beforeend", `<h3 class="seccion" style="font-size:15px;margin:18px 0 8px;">${t("sold.byProductHeading")}</h3>` + _vsProd.map((d) => `
    <div class="tag-card" style="display:flex;justify-content:space-between;gap:10px;padding:10px 12px;margin-bottom:6px;">
      <div style="min-width:0;"><strong style="font-size:15px;">${escHtml(d.producto)}</strong>
        <div style="font-size:13px;color:var(--ink-soft);">${d.totalUnid}u${d.cortesias ? ` · ${d.cortesias} courtesy` : ""} · ${escHtml([...d.perchas].join(", "))}</div></div>
      <strong style="font-size:15px;flex:0 0 auto;">${money(d.total)}</strong>
    </div>`).join(""));
  // #4 (JFC 2026-09-02): tocar el nombre de un producto vendido lo busca arriba
  // en el grid de Sold (interconexión actividad → registro).
  cont.querySelectorAll(".oc-vs-goto").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const nombre = a.getAttribute("data-nombre") || "";
    const inp = document.getElementById("venderBuscarInput");
    if (inp) { inp.value = nombre; inp.dispatchEvent(new Event("input", { bubbles: true })); }
    const grid = document.getElementById("gridVender");
    if (grid) grid.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  function _wireSoldRow(row) {
    if (!row || row.dataset.ocRowWired === "1") return;
    row.dataset.ocRowWired = "1";
    const id = row.getAttribute("data-id");
    const editor = row.querySelector(".oc-vs-editor");
    const debtor = row.querySelector('.vs-cliente[data-first-debtor="true"]');
    const payment = row.querySelector('.vs-pago');
    if (debtor && payment) payment.addEventListener('change',()=>{debtor.disabled = payment.value !== 'fiado';});
    const btnEdit = row.querySelector(".oc-vs-edit");
    if (btnEdit) btnEdit.addEventListener("click", () => {
      _llenarClientesVS(row, id); // C237
      editor.style.display = editor.style.display === "none" ? "block" : "none";
    });
    const btnCancelEdit = row.querySelector(".oc-vs-cancel-edit");
    if (btnCancelEdit) btnCancelEdit.addEventListener("click", () => { editor.style.display = "none"; });
    const btnSave = row.querySelector(".oc-vs-save");
    if (btnSave) btnSave.addEventListener("click", async () => {
      const msg = row.querySelector(".vs-msg");
      const payload = {
        cantidad: row.querySelector(".vs-cant").value,
        precioUnit: row.querySelector(".vs-precio").value,
        info: {
          formaPago: row.querySelector(".vs-pago").value,
          factura: row.querySelector(".vs-factura").value.trim(),
          notas: row.querySelector(".vs-notas").value.trim(),
        }
      };
      // v489: send the customer only when it changed, so an untouched editor
      // never trips the backend's receipt/settlement guards.
      if (!row.querySelector(".vs-precio").disabled && (!payload.cantidad || !payload.precioUnit)) {
        msg.style.color = "var(--rojo-ink,#a3392a)";
        msg.textContent = _tx("Enter the quantity and price from the original receipt.", "Ingresa la cantidad y el precio del recibo original.");
        return;
      }
      const _ventaVS = rows.find(v => v.id === id) || {};
      const _selCli = row.querySelector(".vs-cliente");
      const _cliElegido = _selCli ? _selCli.value : (_ventaVS.clienteId || "");
      if (_selCli && !_selCli.disabled && _cliElegido !== (_ventaVS.clienteId || "")) payload.clienteId = _cliElegido || null;
      // Backend creates a single sale-linked debt on cash -> fiado;
      // the UI must never create a second ledger entry.
      if (payload.info.formaPago === "fiado" && !_cliElegido) {
        msg.style.color = "var(--rojo-ink,#a3392a)";
        msg.textContent = _tx("Choose a registered customer before changing this sale to on account.", "Elige un cliente registrado antes de pasar esta venta a fiado.");
        return;
      }
      if (btnSave.disabled) return;
      btnSave.disabled = true;
      try {
        const res = await fetch(`${API}/ventas/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        const data = await res.json();
        if (!res.ok) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = data.error || "Could not save."; return; }
        cargarVentasSold();
        if (document.getElementById("gridVender")) cargarGridVender();
      } catch (_) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = "Could not reach the server."; }
      finally { btnSave.disabled = false; }
    });
    const btnCancel = row.querySelector(".oc-vs-cancel");
    if (btnCancel) btnCancel.addEventListener("click", async () => {
      const ok = await ocConfirm("Undo this sale? Stock will be returned and the change recorded in the log.");
      if (!ok) return;
      let motivo = "";
      try { motivo = (await ocPrompt("Reason (optional):")) || ""; } catch (_) {}
      try {
        const res = await fetch(`${API}/ventas/${id}/cancelar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo }) });
        const data = await res.json();
        if (!res.ok) { await ocAlert(data.error || "Could not cancel the sale."); return; }
        cargarVentasSold();
        if (document.getElementById("gridVender")) cargarGridVender();
        // v418: el backend restaura el asiento exacto y conserva la anulación
        // histórica. No llamar /venta: un producto puede vencer después de venderse.
        mostrarToastDeshacerCancelacion(id);
      } catch (_) { await ocAlert("Could not reach the server."); }
    });
    /* Bloque 4 (JFC 2026-09-24): devolver una venta YA PAGADA. No se edita ni
       se anula: el motor agrega un ajuste negativo al mes en curso. */
    const btnReturn = row.querySelector(".oc-vs-return");
    if (btnReturn) btnReturn.addEventListener("click", async () => {
      const ok = await ocConfirm("Return this sale? The goods go back to stock and the commission already paid is deducted from the next payment. Nothing already paid is edited.");
      if (!ok) return;
      let motivo = "";
      try { motivo = (await ocPrompt("Reason (optional):")) || ""; } catch (_) {}
      const quien = (window.OCCurrentUser && window.OCCurrentUser.nombre) || "";
      try {
        const res = await fetch(`${API}/ventas/${id}/devolucion`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo, quien }) });
        const data = await res.json();
        if (!res.ok) { await ocAlert(data.error || "Could not record the return."); return; }
        cargarVentasSold();
        if (document.getElementById("gridVender")) cargarGridVender();
        if (typeof cargarComisiones === "function") cargarComisiones();
      } catch (_) { await ocAlert("Could not reach the server."); }
    });
  }
  _aplicarFiltroVS();
  cont.querySelectorAll(".oc-vs-row").forEach(_wireSoldRow);
  // C239: rows mounted on demand (search / Corregir) for sales beyond the first page.
  function _filaMontadaVS(v) { return !!cont.querySelector('.oc-vs-row[data-id="' + CSS.escape(String(v.id)) + '"]'); }
  _montarVS = (ids) => {
    const faltan = rows.filter((v) => ids.has(String(v.id)) && !_filaMontadaVS(v)).slice(0, 200);
    if (!faltan.length) return;
    const html = faltan.map(_renderFilaVS).join(""), wrap = cont.querySelector("#oc-vs-more-wrap");
    if (wrap) wrap.insertAdjacentHTML("beforebegin", html); else cont.insertAdjacentHTML("beforeend", html);
    cont.querySelectorAll(".oc-vs-row").forEach(_wireSoldRow);
  };
  cont._ocEditarVenta = _opcionesAudit.onEdit;
  const btnMoreVS = cont.querySelector("#oc-vs-show-more");
  if (btnMoreVS) {
    btnMoreVS.addEventListener("click", () => {
      const next = rows.slice(_vsMontadas, _vsMontadas + 80).filter((v) => !_filaMontadaVS(v)); // C239: never twice
      _vsMontadas = Math.min(rows.length, _vsMontadas + 80);
      if (!next.length) { if (_vsMontadas >= rows.length) { const w = cont.querySelector("#oc-vs-more-wrap"); if (w) w.remove(); } return; }
      const wrap = cont.querySelector("#oc-vs-more-wrap");
      if (wrap) wrap.insertAdjacentHTML("beforebegin", next.map(_renderFilaVS).join(""));
      cont.querySelectorAll(".oc-vs-row").forEach(_wireSoldRow);
      _aplicarFiltroVS();
      if (_vsMontadas >= rows.length && wrap) wrap.remove();
      else btnMoreVS.textContent = _tx("Show more sales","Mostrar más ventas") + " (" + (rows.length - _vsMontadas) + ")";
    });
  }
}

/* Toast de 5s para restaurar una cancelación ex-post sin registrar otra venta. */
let _toastDeshacerInterval = null;
function mostrarToastDeshacerCancelacion(ventaId){
  const cont = document.getElementById("oc-toast-venta");
  if (!cont || !ventaId) return;
  clearInterval(_toastDeshacerInterval);
  cont.innerHTML = `<div class="tag-card" style="position:fixed;left:16px;right:16px;bottom:calc(var(--nav-h,78px) + 16px);z-index:400;
    background:var(--azul-oscuro,#1c3049);color:var(--blanco-calido,#F8F9FB);padding:14px 16px;border-radius:8px;
    display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;" id="oc-toast-deshacer">
    <span>Sale cancelled. Tap to undo (5s)</span>
    <strong id="oc-toast-deshacer-n">5s</strong>
  </div>`;
  let restante = 5;
  const el = document.getElementById("oc-toast-deshacer");
  const n = document.getElementById("oc-toast-deshacer-n");
  _toastDeshacerInterval = setInterval(() => {
    restante -= 1;
    if (n) n.textContent = restante + "s";
    if (restante <= 0) { clearInterval(_toastDeshacerInterval); _toastDeshacerInterval = null; cont.innerHTML = ""; }
  }, 1000);
  if (el) el.addEventListener("click", async () => {
    clearInterval(_toastDeshacerInterval); _toastDeshacerInterval = null; cont.innerHTML = "";
    try {
      const res = await fetch(`${API}/ventas/${ventaId}/deshacer-cancelacion`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) { await ocAlert(data.error || "Could not undo the cancellation."); return; }
      if (document.getElementById("ventasSold") && document.getElementById("ventasSold").open) cargarVentasSold();
      if (document.getElementById("gridVender")) cargarGridVender();
    } catch (_) { await ocAlert("Could not reach the server."); }
  });
}

// Guarda el interval activo del toast para poder cancelarlo si llega un segundo
// toast antes de que expire el primero (evita que el interval huérfano borre el
// toast nuevo cuando llega a 0). Fix del bug detectado en code-review 2026-07-03.
let toastVentaIntervalo = null;
/* AVISO AL COMISIONISTA POR WHATSAPP (JFC 2026-09-24, benchmark #2: Ricochet y
   ConsignCloud avisan al consignador cuando se vende su pieza).
   - Solo en el aparato que HIZO la venta: se llama desde el flujo de venta, nunca
     desde el merge del sync, asi que otro aparato jamas lo repite.
   - Nunca envia solo: muestra una tarjeta en linea (no modal) con un boton que
     abre WhatsApp con el mensaje listo; la persona decide tocar "enviar".
   - Solo lectura: usa /api/ventas/todas y /api/promotoras; no escribe nada.
   - Sin telefono, sin comision o COUNTER SALE: no aparece nada.
   - La tarjeta se va sola a los 20 s o al tocarla. */
async function ofrecerAvisoComisionista(ventaId, ubicacionId, aviso){
  try {
    /* v777 (JFC 13 nov 2026: «me deja vender siempre y cuando no asigne comisionista»): this used to fetch
       /api/ventas/todas (the commission ledger of the WHOLE history) after every sale with an associate; on a big store
       Safari hung and crashed. It now uses only the figures of THIS sale, returned by the sale itself, plus the small
       associates list. Without them (older backend) it shows nothing: never the heavy query again. */
    if (!ventaId || !aviso || !(Number(aviso.comision) > 0) || !aviso.promotoraId) return;
    const proms = await fetch(`${API}/promotoras`).then(r => r.ok ? r.json() : []);
    const v = { cantidad: aviso.cantidad, precioUnit: aviso.precioUnit, comisionAsociado: aviso.comision,
      productoNombre: aviso.productoNombre, ubicacionNombre: aviso.ubicacionNombre };
    const pr = (Array.isArray(proms) ? proms : []).find(x => x.id === aviso.promotoraId) || null;
    const tel = String((pr && pr.telefono) || "").replace(/\D/g, "");
    if (!pr || tel.length < 7) return;
    const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
    const _neg = document.getElementById("oc-negocio-nombre"); const negocio = (_neg && !_neg.hasAttribute("data-i18n")) ? (_neg.textContent || "") : "";
    const total = fmtMoney((Number(v.precioUnit) || 0) * (Number(v.cantidad) || 0));
    const comision = fmtMoney(v.comisionAsociado);
    const primer = String(pr.nombre || "").trim().split(/\s+/)[0] || "";
    const msg = es
      ? `Hola ${primer}, se vendió ${v.cantidad} × ${v.productoNombre} en ${v.ubicacionNombre || ""} por ${total}. Tu comisión: ${comision}.${negocio ? " — " + negocio.trim() : ""}`
      : `Hi ${primer}, ${v.cantidad} × ${v.productoNombre} just sold at ${v.ubicacionNombre || ""} for ${total}. Your commission: ${comision}.${negocio ? " — " + negocio.trim() : ""}`;
    const url = "https://wa.me/" + tel + "?text=" + encodeURIComponent(msg);
    let caja = document.getElementById("oc-aviso-comisionista");
    if (caja) caja.remove();
    caja = document.createElement("div");
    caja.id = "oc-aviso-comisionista";
    caja.setAttribute("role", "status");
    caja.style.cssText = "position:fixed;left:16px;right:16px;bottom:calc(var(--nav-h,78px) + 84px);z-index:401;background:#FFFFFF;color:var(--ink,#1a1a1a);border:2px solid #0F7A6C;border-radius:10px;padding:12px 14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;font-size:15px;font-weight:700;";
    const txt = document.createElement("span");
    txt.textContent = es ? `¿Avisar a ${primer} que se vendió su pieza?` : `Tell ${primer} their piece sold?`;
    const a = document.createElement("a");
    a.href = url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = es ? "Avisar por WhatsApp" : "Tell on WhatsApp";
    a.style.cssText = "background:#0F7A6C;color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;border-radius:8px;padding:10px 14px;text-decoration:none;font-size:15px;font-weight:700;";
    const cerrar = document.createElement("button");
    cerrar.type = "button"; cerrar.textContent = es ? "Ahora no" : "Not now";
    cerrar.style.cssText = "background:transparent;border:2px solid var(--ink,#1a1a1a);color:var(--ink,#1a1a1a);border-radius:8px;padding:8px 12px;font-size:14px;font-weight:700;cursor:pointer;";
    const quitar = () => { try { caja.remove(); } catch (_) {} };
    a.addEventListener("click", () => setTimeout(quitar, 300));
    cerrar.addEventListener("click", quitar);
    const botones = document.createElement("span");
    botones.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
    botones.appendChild(a); botones.appendChild(cerrar);
    caja.appendChild(txt); caja.appendChild(botones);
    document.body.appendChild(caja);
    setTimeout(quitar, 20000);
  } catch (e) { console.warn("[aviso comisionista]", e && e.message); }
}

function mostrarToastAnular(ventaId, productoId){
  const cont = document.getElementById("oc-toast-venta");
  if (!cont) return;
  clearInterval(toastVentaIntervalo); // cancela el interval anterior si existía
  cont.innerHTML = `<div class="tag-card" style="position:fixed;left:16px;right:16px;bottom:calc(var(--nav-h,78px) + 16px);z-index:400;
    background:var(--azul-oscuro,#1c3049);color:var(--blanco-calido,#F8F9FB);padding:14px 16px;border-radius:8px;
    display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;" id="oc-toast-anular">
    <span>✓ Sold. Tap here to undo (disappears in 5s)</span>
    <strong id="oc-toast-cuenta">5s</strong>
  </div>`;
  let restante = 5;
  const el = document.getElementById("oc-toast-anular");
  const cuenta = document.getElementById("oc-toast-cuenta");
  toastVentaIntervalo = setInterval(() => {
    restante -= 1;
    if (cuenta) cuenta.textContent = restante + "s";
    if (restante <= 0) { clearInterval(toastVentaIntervalo); toastVentaIntervalo = null; cont.innerHTML = ""; }
  }, 1000);
  const intervalo = toastVentaIntervalo; // alias local para el click handler
  el.addEventListener("click", async () => {
    clearInterval(intervalo);
    cont.innerHTML = "";
    const res = await fetch(`${API}/ventas/${ventaId}/anular`, { method: "POST" });
    const data = await res.json();
    if (!res.ok){ await ocAlert(data.error); return; }
    pintarFicha(data.producto);
  });
}

async function ajustar(id, delta){
  let res, data;
  try {
    res = await fetch(`${API}/productos/${id}/ajustar`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({delta, motivo:"Ajuste manual desde panel"})
    });
    data = await res.json();
  } catch (err) {
    console.error("[ajustar]", err);
    await ocAlert("Could not reach the server. The adjustment was NOT recorded. Check your connection and try again.");
    return;
  }
  if (!res.ok){ await ocAlert(data.error); return; }
  pintarFicha(data);
}

// --- VISTA ETIQUETAS ---
async function cargarEtiquetas(){
  const grid = document.getElementById("gridEtiquetas");
  if (!grid) return;
  const revision = grid.__f123Read = (grid.__f123Read || 0) + 1;
  const contexto = () => JSON.stringify([ubicacionActual, window.OC_AUTH_SESSION_EPOCH || 0, window.OCTienda?.cuadernoId?.(), window.OCAuth?.rolActual?.(), window.OCAuth?.usuarioActual?.()?.id]);
  const inicio = contexto();
  const vigente = () => grid.__f123Read === revision && document.getElementById("gridEtiquetas") === grid && contexto() === inicio;
  if (grid.__f123Scope !== inicio) { grid.innerHTML = ""; grid.__f123Scope = inicio; }
  let productos;
  try {
    const res = await fetch(`${API}/productos?ubicacionId=${ubicacionActual}`);
    if (res.ok === false) throw new Error("Labels unavailable");
    productos = await res.json();
  } catch (_) {
    if (vigente()) grid.innerHTML = `<p>${window.t("err.labelsLoad")}</p>`;
    return;
  }
  if (!vigente()) return;
  if (!Array.isArray(productos)){
    grid.innerHTML = `<p>${window.t("err.labelsRead")}</p>`;
    return;
  }
  // Mismo patrón escHtml que el resto del archivo (pintarFicha, el log,
  // el escáner, la grilla de inventario) — esta era la última vista que
  // insertaba nombre/SKU crudos en innerHTML. XSS almacenado cerrado aquí.
  const tarjetas = lista => lista.map(p => `
    <div class="etiqueta-card tag-card" onclick="abrirEtiqueta(${argHtml(p.id)})">
      <div class="nombre-prod">${escHtml(p.nombre)}</div>
      <div class="precio-prod">${fmtMoney(p.precio)}</div>
      <div class="sku-prod">${escHtml(p.sku)}</div>
      ${p.perecible ? `<div style="font-size:13px;font-weight:700;color:var(--rust-ink);margin-top:4px;">🕓 Perecible</div>` : ""}
    </div>
  `).join("");
  // H18: preserve the existing small-list UI. For large lists keep only a
  // bounded page in the DOM, but search the entire verified snapshot.
  const LIMITE = 60;
  if (productos.length <= LIMITE) { grid.innerHTML = tarjetas(productos); return; }
  const es = document.documentElement.lang === "es";
  grid.innerHTML = `<div style="grid-column:1/-1">
    <input type="search" id="oc-label-query" aria-label="${es ? "Buscar etiquetas" : "Search labels"}" placeholder="${es ? "Nombre, SKU o código" : "Name, SKU or barcode"}">
    <button type="button" id="oc-label-prev" class="ir">${es ? "Anterior" : "Previous"}</button>
    <button type="button" id="oc-label-next" class="ir">${es ? "Siguiente" : "Next"}</button>
    <span id="oc-label-count" role="status" aria-live="polite"></span>
  </div><div id="oc-label-page" style="display:contents"></div>`;
  const buscar = grid.querySelector("#oc-label-query"), anterior = grid.querySelector("#oc-label-prev"),
    siguiente = grid.querySelector("#oc-label-next"), contador = grid.querySelector("#oc-label-count"),
    pagina = grid.querySelector("#oc-label-page");
  const normalizar = v => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const indice = productos.map(p => [p, normalizar([p.nombre, p.sku, p.barcode].join(" "))]);
  let offset = 0, lista = productos;
  function pintarPagina() {
    if (!vigente()) return;
    pagina.innerHTML = tarjetas(lista.slice(offset, offset + LIMITE));
    pagina.querySelectorAll('.etiqueta-card').forEach(card => {
      card.tabIndex = 0; card.setAttribute('role','button');
      card.addEventListener('keydown', ev => {
        if (!vigente() || ev.repeat || ev.isComposing || (ev.key !== 'Enter' && ev.key !== ' ')) return;
        ev.preventDefault(); card.click();
      });
    });
    anterior.disabled = offset === 0;
    siguiente.disabled = offset + LIMITE >= lista.length;
    contador.textContent = (lista.length ? offset + 1 : 0) + "–" + Math.min(offset + LIMITE, lista.length) + " / " + lista.length;
  }
  pagina.addEventListener('click', ev => { if (!vigente()) { ev.preventDefault(); ev.stopImmediatePropagation(); } }, true);
  buscar.addEventListener("input", () => {
    if (!vigente()) return;
    const q = normalizar(buscar.value.trim());
    lista = q ? indice.filter(x => x[1].includes(q)).map(x => x[0]) : productos;
    offset = 0; pintarPagina();
  });
  anterior.addEventListener("click", () => { if (offset >= LIMITE) { offset -= LIMITE; pintarPagina(); } });
  siguiente.addEventListener("click", () => { if (offset + LIMITE < lista.length) { offset += LIMITE; pintarPagina(); } });
  pintarPagina();
}

async function abrirEtiqueta(id){
  // Reforzado (JFC 2026-07-18): sin este catch, un fallo de red aqui tiraba
  // una excepcion no atrapada y tocar "Ver etiqueta" no hacia nada visible.
  let res, data;
  try {
    res = await fetch(`${API}/productos/${id}/etiqueta`);
    if (!res.ok) throw new Error("Label unavailable");
    data = await res.json();
    if (!data || !data.producto || typeof data.producto.nombre !== "string") throw new Error("Invalid label");
  } catch (err) {
    console.error("[abrirEtiqueta]", err);
    await ocAlert("Could not reach the server. Check your connection and try again.");
    return;
  }
  const p = data.producto;
  // Guardamos la etiqueta activa para imprimirla en un iframe aislado (v2.0):
  // imprimir el documento completo con window.print() sacaba botones, la X y el
  // nav en el papel. Ahora el print se arma limpio, solo la etiqueta.
  window._etiquetaActual = { data, p };
  // Contenido imprimible — solo lo que aparece en papel (sin botón "Imprimir")
  document.getElementById("contenidoEtiqueta").innerHTML = `
    <button class="cerrar" id="cerrarModal2">✕</button>
    <h4>${escHtml(p.nombre)}</h4>
    <div class="precio-grande">${fmtMoney(p.precio)}</div>
    ${p.perecible && p.fechaCaducidad ? `<div style="font-size:13px;font-weight:700;color:var(--rust-ink);">Vence: ${p.fechaCaducidad}</div>` : ""}
    <div class="codigo">${escHtml(p.barcode || "")}</div>
    <div class="barras" id="barrasClicable" style="cursor:pointer;position:relative;" title="Tap to print or save just the barcode">${data.barcodeSvg || ""}</div>
    <div style="font-size:13px;color:var(--azul-medio,#2c4a68);margin-top:-6px;">👆 Tap the barcode to print or save it alone</div>
    ${data.qrDataUrl ? `<img src="${data.qrDataUrl}" width="160" height="160" alt="Product QR code">
    <div style="font-size:13px; color:var(--azul-medio);">${document.documentElement.lang === "es" ? "Escanea el código del producto" : "Scan the product code"}</div>` : ""}
  `;
  // Botón de impresión fuera de la etiqueta — no viaja al papel ni aparece en el preview
  const accionesEl = document.getElementById("oc-etiqueta-acciones");
  if (accionesEl) accionesEl.innerHTML = `<button class="imprimir" id="oc-print-completa">🖨️ Print full label</button>`;
  document.getElementById("modalEtiqueta").classList.add("activo");
  document.getElementById("cerrarModal2").addEventListener("click", cerrarModalEtiqueta);
  document.getElementById("barrasClicable").addEventListener("click", (e) => mostrarMenuBarcode(e, data.barcodeSvg, p));
  document.getElementById("oc-print-completa").addEventListener("click", () => imprimirEtiquetaCompleta());
}

// Impresión directa: mantiene el gesto requerido por Safari/iOS. El @media print
// de arriba deja visible solamente el modal activo y oculta controles/nav.
function imprimirEtiquetaCompleta(){
  const cur = window._etiquetaActual;
  if (!cur || !cur.p) return;
  document.body.classList.remove("oc-print-barcode-only");
  window.print();
}

function mostrarMenuBarcode(e, svgBarcode, producto){
  document.getElementById("oc-menu-barcode")?.remove();
  const menu = document.createElement("div");
  menu.id = "oc-menu-barcode";
  menu.style.cssText = "position:fixed;z-index:10000;background:var(--blanco-calido,#F8F9FB);border:2px solid var(--sim-plata-dk,#8A9AAA);border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.35);padding:8px;display:flex;flex-direction:column;gap:4px;min-width:220px;";
  const rect = e.target.closest("#barrasClicable").getBoundingClientRect();
  menu.style.left = Math.max(8, rect.left) + "px";
  menu.style.top = (rect.bottom + 8) + "px";
  menu.innerHTML = `
    <button id="oc-mb-imprimir" style="text-align:left;padding:10px;border:none;background:transparent;border-radius:5px;cursor:pointer;font-size:14px;color:var(--ink,#211c14);">🖨️ Print barcode only</button>
    <button id="oc-mb-guardar" style="text-align:left;padding:10px;border:none;background:transparent;border-radius:5px;cursor:pointer;font-size:14px;color:var(--ink,#211c14);">💾 Save as image</button>
  `;
  document.body.appendChild(menu);
  const cerrar = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener("click", cerrar, true); } };
  setTimeout(() => document.addEventListener("click", cerrar, true), 0);

  document.getElementById("oc-mb-imprimir").addEventListener("click", () => {
    menu.remove();
    imprimirSoloBarcode(svgBarcode, producto);
  });
  document.getElementById("oc-mb-guardar").addEventListener("click", () => {
    menu.remove();
    guardarBarcodeComoImagen(svgBarcode, producto);
  });
}

function imprimirSoloBarcode(svgBarcode, producto){
  if (!svgBarcode || !producto) return;
  document.body.classList.add("oc-print-barcode-only");
  let timer;
  const limpiar=()=>{
    clearTimeout(timer);
    window.removeEventListener("afterprint",limpiar);
    document.body.classList.remove("oc-print-barcode-only");
  };
  window.addEventListener("afterprint",limpiar,{once:true});
  timer=setTimeout(limpiar,1500); // Safari puede omitir afterprint al cancelar.
  try{window.print()}catch(e){limpiar();throw e}
}

function guardarBarcodeComoImagen(svgBarcode, producto){
  return new Promise(resolve=>{
    let img,canvas,url,timer,terminado=false;
    const finish=ok=>{
      if(terminado)return;terminado=true;clearTimeout(timer);
      if(url)try{URL.revokeObjectURL(url)}catch(_){}
      if(canvas){canvas.width=0;canvas.height=0}
      if(img){img.onload=img.onerror=null;img.src=""}
      resolve(ok);
    };
    try{
      const svgBlob=new Blob([svgBarcode],{type:"image/svg+xml;charset=utf-8"});
      url=URL.createObjectURL(svgBlob);img=new Image();
      timer=setTimeout(()=>finish(false),15000);
      img.onerror=()=>finish(false);
      img.onload=()=>{
        try{
          if(!img.width||!img.height)return finish(false);
          canvas=document.createElement("canvas");canvas.width=img.width*3;canvas.height=img.height*3;
          const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(img,0,0,canvas.width,canvas.height);
          canvas.toBlob(blob=>{
            if(terminado)return;
            if(!blob)return finish(false);
            let pngUrl,ok=false;
            try{
              pngUrl=URL.createObjectURL(blob);
              const a=document.createElement("a");a.href=pngUrl;a.download=`barcode-${producto.sku||producto.barcode}.png`;a.click();ok=true;
            }catch(_){}finally{
              if(pngUrl)setTimeout(()=>URL.revokeObjectURL(pngUrl),1500);
              finish(ok);
            }
          },"image/png");
        }catch(_){finish(false)}
      };
      img.src=url;
    }catch(_){finish(false)}
  });
}

function cerrarModalEtiqueta(){
  document.getElementById("modalEtiqueta").classList.remove("activo");
}
document.getElementById("cerrarModal").addEventListener("click", cerrarModalEtiqueta);
document.getElementById("modalEtiqueta").addEventListener("click", (e) => {
  if (e.target.id === "modalEtiqueta") cerrarModalEtiqueta();
});

// --- VISTA ACTIVIDAD ---
async function cargarActividad(){
  // Microcirugia 12 (2026-07-08): fetch sin guard dejaba listaActividad en blanco.
  const cont = document.getElementById("listaActividad");
  let items;
  try {
    const res = await fetch(`${API}/actividad`);
    if (!res.ok) throw new Error(res.status);
    items = await res.json();
  } catch (_) {
    if (cont) cont.innerHTML = '<p style="font-size:14px;color:var(--ink-soft);">' + window.t("err.activityLoad") + '</p>';
    return;
  }
  if (items.length === 0){
    cont.innerHTML = `<p>No activity recorded yet in this session.</p>`;
    return;
  }
  // Fix 2026-07-08: antes se inyectaba JSON.stringify(it.detalle) SIN escapar —
  // XSS almacenado (un producto llamado "<img onerror=...>" ejecutaba al ver el
  // log). Ahora todo pasa por escHtml y el detalle se resume legible, no en JSON
  // crudo. Se agrega también quién hizo el movimiento (atribución multi-usuario).
  const resumenDetalle = (d) => {
    if (!d || typeof d !== 'object') return '';
    if (d.producto) return escHtml(d.producto);
    if (d.nombre) return escHtml(d.nombre);
    return escHtml(Object.values(d).filter(v => typeof v !== 'object').join(' · '));
  };
  cont.innerHTML = items.map(it => {
    const quien = (it.usuarioNombre && it.usuarioNombre !== 'Sistema')
      ? `<div style="font-size:13px;font-weight:700;color:var(--azul-medio,#2c4a68);">${escHtml(it.usuarioNombre)}</div>` : '';
    return `
    <div class="actividad-item">
      <div class="tipo">${escHtml(it.tipo)}</div>
      <div>${resumenDetalle(it.detalle)}</div>
      ${quien}
      <div style="color:var(--azul-medio);">${escHtml(new Date(it.fecha).toLocaleString())}</div>
    </div>`;
  }).join("");
}

// --- VISTA COMISIONES (reparto de comisiones a asociados/as) ---
// GESTION DE COMISIONISTAS / ASOCIADOS (portado y simplificado de amigable-123,
// JFC 2026-08-25). friendly NO tenia forma de AGREGAR comisionistas ni de ver su
// lista — solo mostraba el ranking y las liquidaciones. Sale para dueno Y admin
// (puedeGestionar). Es aditivo y autocontenido: no toca el reparto ni las
// liquidaciones existentes.
let _comisionistasCache = [];
// ===== Gestión de comisionistas (portado de AMIGABLE, Opción B, 2026-09-01) =====
// Lista viva con buscador + alta con datos de contacto/pago + archivar. Mobile-first.
function tarjetaPromotora(pr){
  const datos = [
    pr.telefono ? `<a href="tel:${escHtml(String(pr.telefono).replace(/[^+0-9]/g,""))}">${escHtml(pr.telefono)}</a>` : "",
    pr.cedula ? escHtml(pr.cedula) : "",
    (pr.banco || pr.cuenta) ? `${escHtml(pr.banco || "")}${pr.banco && pr.cuenta ? " · " : ""}${escHtml(pr.cuenta || "")}` : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");
  /* 2026-09-26 (JFC: nombres de personas en mayusculas lucen amateur): el boton del nombre anula
     la regla global de mayusculas; tamano 16px dentro de la escala 13/14/16 de Commissions. */
  const tramos = (pr.escalasComision && pr.escalasComision.length) ? ` · ${window.tf("comm.g.tierCount", {n: pr.escalasComision.length})}` : "";
  return `
    <div class="tag-card comm-agent-row">
      <button type="button" class="comm-agent-open" data-abrir-promotora="${escHtml(pr.id)}" style="text-align:left;background:transparent;border:none;padding:0;cursor:pointer;text-transform:none;letter-spacing:normal;font-family:inherit;">
        <strong style="font-size:16px;color:var(--ink,#0F1923);text-transform:none;letter-spacing:normal;">${escHtml(pr.nombre)}</strong>
        <div style="font-size:14px;color:var(--ink);">${window.tf("comm.g.pctCommission", {pct: Number(pr.comisionBase)||0})}${tramos} — ${window.t("comm.g.tapToEdit")}</div>
      </button>
      <button type="button" data-archivar-promotora="${escHtml(pr.id)}" data-nombre-promotora="${escHtml(pr.nombre)}" style="font-size:13px;padding:7px 11px;border:1.5px solid var(--rojo,#a3392a);border-radius:4px;background:transparent;color:var(--rojo-ink,#a3392a);box-shadow:none;align-self:start;cursor:pointer;">${window.t("comm.g.archive")}</button>
      ${datos ? `<div class="comm-agent-contact">${datos}</div>` : ""}
      ${pr.direccion ? `<div class="comm-agent-contact">${escHtml(pr.direccion)}</div>` : ""}
      ${pr.notas ? `<div class="comm-agent-contact">${escHtml(pr.notas)}</div>` : ""}
    </div>`;
}
function renderListaPromotorasViva(query){
  const cont = document.getElementById("listaPromotoras");
  const conteo = document.getElementById("promBuscarConteo");
  if (!cont) return;
  const q = normalizarTexto(query || "");
  const filtrados = !q ? _promotorasVivasCache : _promotorasVivasCache.filter(pr => {
    const campos = [pr.nombre, pr.telefono, pr.cedula, pr.banco, pr.cuenta, pr.direccion];
    return campos.some(v => v && normalizarTexto(v).includes(q));
  });
  cont.innerHTML = filtrados.length
    ? filtrados.map(pr => tarjetaPromotora(pr)).join("")
    : (_promotorasVivasCache.length
        ? `<p style="font-size:14px;color:var(--ink-soft);">${window.tf("comm.g.noneMatch", {q: escHtml(query)})}</p>`
        : `<p style="font-size:14px;color:var(--ink-soft);">${window.t("comm.g.noneYet")}</p>`);
  if (conteo) {
    conteo.textContent = _promotorasVivasCache.length
      ? (q ? window.tf("comm.g.showingOf", {shown: filtrados.length, total: _promotorasVivasCache.length}) : window.tf("comm.g.totalCount", {total: _promotorasVivasCache.length}))
      : "";
  }
  cont.querySelectorAll("[data-archivar-promotora]").forEach(btn => btn.addEventListener("click", async () => {
    const nombre = btn.dataset.nombrePromotora;
    if (!(await ocConfirm(window.tf("comm.g.archiveConfirm", {name: nombre})))) return;
    try { await fetch(`${API}/promotoras/${btn.dataset.archivarPromotora}`, { method: "DELETE" }); }
    catch (_) { await ocAlert(window.t("comm.g.archiveFail")); return; }
    try { window.OCReactivo && window.OCReactivo.emitir("comisionistas"); } catch (_) {}
    renderGestionPromotoras();
  }));
  cont.querySelectorAll("[data-abrir-promotora]").forEach(btn => btn.addEventListener("click", () => {
    abrirEditorComisionista(btn.dataset.abrirPromotora, _promotorasVivasCache.find(x => x.id === btn.dataset.abrirPromotora));
  }));
}
async function renderGestionPromotoras(){
  const box = document.getElementById("gestionPromotoras");
  if (!box) return;
  let lista, encargados = [], proveedoresConsig = [];
  try {
    lista = await (await fetch(`${API}/promotoras`)).json();
  } catch (_) {
    box.innerHTML = `<p style="font-size:14px;color:var(--rojo-ink,#a3392a);">${window.t("comm.g.loadFail")}</p>`;
    return;
  }
  try { encargados = await (await fetch(`${API}/usuarios`)).json(); } catch (_) { encargados = []; }
  try {
    const prods = await (await fetch(`${API}/productos?todas=1`)).json();
    const nombres = new Set();
    (prods||[]).forEach(p => { if (p.tipoProveedor === "consignacion" && p.proveedor) nombres.add(p.proveedor); });
    proveedoresConsig = [...nombres].sort((a,b) => a.localeCompare(b));
  } catch (_) { proveedoresConsig = []; }
  const anterior = box.querySelector("[data-comm-directory-fold]");
  const abierto = !anterior || anterior.open;
  const buscarAnterior = box.querySelector("#promBuscar");
  const queryAnterior = buscarAnterior ? buscarAnterior.value : "";
  box.innerHTML = `
    <h3 class="seccion" style="font-size:16px;margin-top:0;">${window.t("comm.g.heading")}</h3>
    <div class="tag-card" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <label style="display:flex;align-items:center;gap:5px;font-size:14px;font-weight:600;cursor:pointer;"><input type="radio" name="promOrigen" value="libre" checked> ${window.t("comm.g.originFree")}</label>
        <label style="display:flex;align-items:center;gap:5px;font-size:14px;font-weight:600;cursor:pointer;"><input type="radio" name="promOrigen" value="empleado"> ${window.t("comm.g.originStaff")}</label>
        <label style="display:flex;align-items:center;gap:5px;font-size:14px;font-weight:600;cursor:pointer;"><input type="radio" name="promOrigen" value="proveedor"> ${window.t("comm.g.originSupplier")}</label>
      </div>
      <!-- JFC 2026-09-08: pulldown Y cajita en la MISMA línea (aprovechar el
           ancho, no estirar hacia abajo). Cada origen (Promoter/staff/supplier)
           llena el pulldown con SU lista; se elige de ahí O se escribe un nombre
           nuevo en la cajita — 2 formas de lograr lo mismo. Al guardar gana el
           texto escrito; si no, el del pulldown. -->
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <select id="promNombreSelect" aria-label="Sales associate or promoter" style="flex:2;min-width:150px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;"></select>
        <input id="promNombre" type="text" placeholder="${window.t("comm.g.namePh")}" style="flex:2;min-width:150px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
        <input id="promComision" type="number" min="0" max="100" placeholder="${window.t("comm.g.pctPh")}" style="flex:1;min-width:110px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
      </div>
      <details style="margin-top:2px;">
        <summary style="cursor:pointer;font-size:14px;font-family:var(--font-mono);color:var(--azul-medio,#2c4a68);font-weight:700;list-style:none;">${window.t("comm.g.contactToggle")}</summary>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:8px;">
          <input id="promTelefono" type="text" placeholder="${window.t("comm.g.phone")}" style="flex:1;min-width:130px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="promCedula" type="text" placeholder="${window.t("comm.g.id")}" style="flex:1;min-width:130px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="promBanco" type="text" placeholder="${window.t("comm.g.bank")}" style="flex:1;min-width:130px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="promCuenta" type="text" placeholder="${window.t("comm.g.account")}" style="flex:1;min-width:130px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
          <input id="promDireccion" type="text" placeholder="${window.t("comm.g.address")}" style="flex:2;min-width:160px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;">
          <textarea id="promNotas" placeholder="${window.t("comm.g.notes")}" style="flex:2;min-width:200px;padding:10px;border:2px solid var(--azul-medio);border-radius:4px;min-height:40px;font-family:inherit;"></textarea>
        </div>
      </details>
      <div style="margin-top:10px;"><button class="ir" id="btnAltaPromotora" style="font-size:14px;padding:10px 18px;">${window.t("comm.g.addBtn")}</button></div>
      <p style="font-size:14px;color:var(--ink-soft);margin:0;">${window.t("comm.g.dualRoleNote")}</p>
    </div>
    <p id="promMsg" style="font-size:14px;font-weight:700;margin:8px 0 0;"></p>
    <details data-belen-fold data-comm-directory-fold${abierto ? " open" : ""} style="margin-top:22px;"><summary style="cursor:pointer;min-height:44px;color:var(--ink);"><h3 class="seccion" style="font-size:16px;margin:0;">${window.t("comm.g.listHeading")}</h3></summary>
    <div class="tag-card" style="padding:10px 14px;display:flex;align-items:center;gap:12px;margin-top:12px;">
      <svg width="26" height="26" viewBox="0 0 16 16" aria-hidden="true" style="flex-shrink:0;">
        <circle cx="6.6" cy="6.6" r="4.8" fill="none" stroke="var(--azul-medio,#2E6278)" stroke-width="2.2"/>
        <path d="M10.2 10.2L15 15" stroke="var(--azul-medio,#2E6278)" stroke-width="2.6" stroke-linecap="round"/>
      </svg>
      <input id="promBuscar" type="search" inputmode="search" autocomplete="off" placeholder="${window.t("comm.g.searchPh")}"
        style="flex:1;min-width:0;padding:10px 12px;font-size:16px;border:2px solid var(--azul-medio);border-radius:4px;">
    </div>
    <p id="promBuscarConteo" style="font-size:14px;color:var(--ink-soft);margin:6px 2px 0;"></p>
    <div id="listaPromotoras" style="margin-top:10px;"></div></details>`;
  _promotorasVivasCache = lista.slice().sort((a, b) => a.nombre.localeCompare(b.nombre));
  window.OCPromotorasCache = _promotorasVivasCache;
  const buscarPromEl = document.getElementById("promBuscar");
  if (buscarPromEl) buscarPromEl.value = queryAnterior;
  const directorio = box.querySelector("[data-comm-directory-fold]");
  let pintado = false;
  const pintar = () => {
    renderListaPromotorasViva(buscarPromEl ? buscarPromEl.value : "");
    pintado = true;
  };
  if (!directorio || directorio.open || queryAnterior) pintar();
  if (directorio && typeof directorio.addEventListener === "function") {
    directorio.addEventListener("toggle", () => {
      if (directorio.open && !pintado && (directorio.isConnected ?? true)) pintar();
    });
  }
  if (buscarPromEl && !buscarPromEl.dataset.listo) {
    buscarPromEl.dataset.listo = "1";
    buscarPromEl.addEventListener("input", () => {
      if (directorio && !directorio.open) directorio.open = true;
      pintar();
    });
  }
  const inputTexto = document.getElementById("promNombre");
  const selectNombre = document.getElementById("promNombreSelect");
  function poblarSelect(opciones, placeholder){
    selectNombre.innerHTML = `<option value="">${placeholder}</option>` + opciones.map(n => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join("");
  }
  // JFC 2026-09-08: pulldown y cajita SIEMPRE visibles; el radio solo cambia qué
  // lista el pulldown. Promoter → agentes ya existentes; staff → encargados;
  // supplier → proveedores/artistas. La cajita permite escribir uno nuevo.
  function poblarPorOrigen(v){
    if (v === "empleado"){
      poblarSelect(encargados.map(u => u.nombre), encargados.length ? window.t("comm.g.pickStaff") : window.t("comm.g.noStaff"));
    } else if (v === "proveedor"){
      poblarSelect(proveedoresConsig, proveedoresConsig.length ? window.t("comm.g.pickSupplier") : window.t("comm.g.noSupplier"));
    } else {
      const nombresProm = (_promotorasVivasCache || []).map(p => p.nombre);
      poblarSelect(nombresProm, nombresProm.length ? window.t("comm.g.pickExisting") : window.t("comm.g.pickExistingNone"));
    }
  }
  document.querySelectorAll('input[name="promOrigen"]').forEach(r => r.addEventListener("change", (e) => poblarPorOrigen(e.target.value)));
  poblarPorOrigen("libre"); // población inicial (origen por defecto)
  document.getElementById("btnAltaPromotora").addEventListener("click", async () => {
    const origen = document.querySelector('input[name="promOrigen"]:checked').value;
    // JFC 2026-09-08: gana lo que se ESCRIBIÓ en la cajita; si está vacía, lo
    // elegido en el pulldown. Así funcionan las 2 formas en la misma línea.
    const nombre = ((inputTexto.value || "").trim() || (selectNombre.value || "")).trim();
    const comision = document.getElementById("promComision").value;
    const msgEl = document.getElementById("promMsg");
    if (!nombre){ msgEl.textContent = window.t("comm.g.needName"); msgEl.style.color = "var(--rojo-ink,#a3392a)"; return; }
    const body = {
      nombre, comision,
      telefono: document.getElementById("promTelefono").value.trim(),
      cedula: document.getElementById("promCedula").value.trim(),
      banco: document.getElementById("promBanco").value.trim(),
      cuenta: document.getElementById("promCuenta").value.trim(),
      direccion: document.getElementById("promDireccion").value.trim(),
      notas: document.getElementById("promNotas").value.trim(),
    };
    const btn = document.getElementById("btnAltaPromotora");
    btn.disabled = true;
    let res, r;
    try {
      res = await fetch(`${API}/promotoras`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body) });
      r = await res.json();
    } catch (_) {
      msgEl.textContent = window.t("comm.g.addFail"); msgEl.style.color = "var(--rojo-ink,#a3392a)"; btn.disabled = false; return;
    }
    btn.disabled = false;
    if (!res.ok){ msgEl.textContent = r.error || window.t("comm.g.addFailShort"); msgEl.style.color = "var(--rojo-ink,#a3392a)"; return; }
    msgEl.textContent = window.t("comm.g.added"); msgEl.style.color = "var(--verde)";
    try { window.OCReactivo && window.OCReactivo.emitir("comisionistas"); } catch (_) {} // túnel: aparece enseguida en los pulldowns
    renderGestionPromotoras();
  });
}
function rankingComisionistasPlegable(ranking, es, titulo, tarjeta) {
  if (!Array.isArray(ranking) || !ranking.length) return "";
  const cont = document.getElementById("rankingComisiones");
  const anterior = cont && cont.querySelector("[data-comm-ranking-fold]");
  const sinAnterior = cont && cont.querySelector("[data-comm-ranking-zero]");
  const con = [], sin = [];
  ranking.forEach((r, i) => (r.comision === 0 ? sin : con).push(tarjeta(r, i)));
  return '<details data-belen-fold data-comm-ranking-fold'+(!anterior || anterior.open ? ' open' : '')+' style="margin-bottom:20px;"><summary style="cursor:pointer;min-height:44px;color:var(--ink);"><h3 class="seccion" style="font-size:16px;margin-top:0;">'+titulo+'</h3></summary>'
    +con.join("")+(sin.length?'<details data-comm-ranking-zero'+(sinAnterior && sinAnterior.open?' open':'')+'><summary style="cursor:pointer;min-height:44px;color:var(--ink);font-weight:700;">'+(es?"Sin comisiones":"No commissions")+' ('+sin.length+')</summary>'+sin.join("")+'</details>':"")+'</details>';
}
async function abrirEditorComisionista(id, pr){
  if (!pr) {
    try { const lista = await (await fetch(`${API}/promotoras`)).json(); pr = lista.find(x => x.id === id); } catch (_) { pr = null; }
  }
  if (!pr) return;
  const overlay = document.getElementById('oc-comision-overlay');
  const caja = document.getElementById('oc-comision-caja');
  const escalas = Array.isArray(pr.escalasComision) ? pr.escalasComision : [];
  const inp = 'style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"';
  caja.innerHTML = `
    <div class="ficha-producto tag-card" style="text-align:left;background:var(--blanco-calido,#fbf5e8);">
      <div class="titulo">${window.t("comm.ed.title")} — ${escHtml(pr.nombre)}</div>
      <p style="font-size:14px;color:var(--ink-soft);">${window.t("comm.ci.blurb")}</p>
      <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.ci.basepct")}<br><input id="oc-com-base" type="number" min="0" max="100" step="1" value="${Number(pr.comisionBase)||0}" ${inp}></label>
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.ed.monthlyTarget")}<br><input id="oc-com-meta" type="number" min="0" step="1" value="${Number(pr.metaMensual)||0}" ${inp}></label>
      </div>
      <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.g.phone")}<br><input id="oc-com-tel" type="text" value="${escHtml(pr.telefono||'')}" ${inp}></label>
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.g.id")}<br><input id="oc-com-cedula" type="text" value="${escHtml(pr.cedula||'')}" ${inp}></label>
      </div>
      <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.g.bank")}<br><input id="oc-com-banco" type="text" value="${escHtml(pr.banco||'')}" ${inp}></label>
        <label style="flex:1;min-width:120px;font-size:14px;">${window.t("comm.g.account")}<br><input id="oc-com-cuenta" type="text" value="${escHtml(pr.cuenta||'')}" ${inp}></label>
      </div>
      <label style="display:block;margin-top:10px;font-size:14px;">${window.t("comm.g.address")}<br><input id="oc-com-direccion" type="text" value="${escHtml(pr.direccion||'')}" ${inp}></label>
      <label style="display:block;margin-top:10px;font-size:14px;">${window.t("comm.g.notesLabel")}<br><textarea id="oc-com-notas" style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;min-height:50px;font-family:inherit;">${escHtml(pr.notas||'')}</textarea></label>
${_comisionTramosHtml(escalas, '      ')}
${_comisionFooterHtml()}
    </div>`;
  overlay.style.display = 'flex';
  _comisionAtarAgregar(caja, escalas.length);
  document.getElementById('oc-com-guardar').addEventListener('click', async () => {
    const msg = document.getElementById('oc-com-msg');
    const filas = _comisionLeerFilas(caja);
    if (filas.some(f => f.hasta <= 0)) { msg.style.color = 'var(--rojo,#a3392a)'; msg.textContent = window.t("comm.ed.tierNeedsGoal"); return; }
    const body = {
      comisionBase: document.getElementById('oc-com-base').value,
      metaMensual: document.getElementById('oc-com-meta').value,
      escalasComision: filas,
      telefono: document.getElementById('oc-com-tel').value.trim(),
      cedula: document.getElementById('oc-com-cedula').value.trim(),
      banco: document.getElementById('oc-com-banco').value.trim(),
      cuenta: document.getElementById('oc-com-cuenta').value.trim(),
      direccion: document.getElementById('oc-com-direccion').value.trim(),
      notas: document.getElementById('oc-com-notas').value.trim(),
    };
    const btnGuardar = document.getElementById('oc-com-guardar');
    btnGuardar.disabled = true;
    let res, r;
    try {
      res = await fetch(`${API}/promotoras/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      r = await res.json();
    } catch (_) {
      msg.style.color = 'var(--rojo,#a3392a)'; msg.textContent = window.t("comm.g.addFail"); btnGuardar.disabled = false; return;
    }
    btnGuardar.disabled = false;
    if (!res.ok) { msg.style.color = 'var(--rojo,#a3392a)'; msg.textContent = r.error; return; }
    cerrarEditorComision();
    try { window.OCReactivo && window.OCReactivo.emitir("comisionistas"); } catch (_) {}
    renderGestionPromotoras();
    if (typeof cargarComisiones === "function") cargarComisiones();
  });
  _atarFilasComision(caja);
  // Acceso de artista (benchmark #6): solo dueno/admin; bloque y guardado propios en artista.js.
  try { if (window.OCArtista && window.OCAuth && window.OCAuth.puedeGestionar()) window.OCArtista.pintarAccesoEnEditor(caja, pr); } catch (_) {}
}

/* Ir a la tarjeta de un cliente y resaltarla (JFC 2026-09-02). Navega a My
   customers, espera a que rendericen las tarjetas y hace scroll + flash a la
   del cliente pedido. Emil: feedback claro + continuidad espacial. */
function irATarjetaCliente(clienteId){
  try {
    const nav = document.querySelector('nav button[data-vista="clientes"]');
    if (nav) nav.click();
  } catch (_) {}
  let intentos = 0;
  const buscar = () => {
    const card = document.querySelector(`.cliente-card[data-cliente-id="${clienteId}"]`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.classList.remove("oc-card-flash");
      void card.offsetWidth; // reinicia la animación si se repite
      card.classList.add("oc-card-flash");
      setTimeout(() => card.classList.remove("oc-card-flash"), 1700);
      return;
    }
    if (intentos++ < 30) setTimeout(buscar, 100); // hasta ~3s a que rendericen
  };
  setTimeout(buscar, 120);
}
let _gastoCatFiltro = ""; // #6: filtro activo de categoría de gasto (o "" = todas)
async function cargarGastos(){
  const cont = document.getElementById("listaGastos");
  const resumen = document.getElementById("gastosResumen");
  const fechaEl = document.getElementById("gastoFecha");
  const revision = window._f123GastosRead = (window._f123GastosRead || 0) + 1;
  const contexto = () => JSON.stringify([window.OC_AUTH_SESSION_EPOCH || 0, window.OCTienda?.cuadernoId?.(), window.OCAuth?.rolActual?.(), window.OCAuth?.usuarioActual?.()?.id, localStorage.getItem('f123_timezone'), localStorage.getItem('f123_lang')]);
  const inicio = contexto();
  const vigente = () => revision === window._f123GastosRead && inicio === contexto() && cont === document.getElementById("listaGastos") && resumen === document.getElementById("gastosResumen");
  if (fechaEl && !fechaEl.value) fechaEl.value = window.OCBusinessReadModel.day(new Date().toISOString(),localStorage.getItem('f123_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone);
  let corteFinanciero = null;
  const rolCorte = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
  const verDinero = ["dueno","admin","contador"].includes(rolCorte);
  if (verDinero) {
    try { const r = await fetch(`${API}/reporting/corte`); if(r.ok){const c=await r.json();if(c&&c.schema===1&&Array.isArray(c.ventas)&&Array.isArray(c.gastos)&&Array.isArray(c.ajustesComision))corteFinanciero=c;} } catch (_) {}
  }
  let data;
  try { const response = corteFinanciero ? {ok:true,json:async()=>({gastos:corteFinanciero.gastos})} : await fetch(`${API}/gastos`); if (!response.ok) throw new Error('expenses unavailable'); data = await response.json(); if (!data || !Array.isArray(data.gastos)) throw new Error('invalid expenses'); }
  catch (_) { if (!vigente()) return; if (resumen) resumen.textContent='Expense totals unavailable.'; if (cont) cont.innerHTML = '<p style="font-size:14px;color:var(--rojo-ink,#a3392a);">Could not load expenses. Reload the view.</p>'; return; }
  const gastos = (data && data.gastos) || [];
  const zone = localStorage.getItem('f123_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const _mesActual = window.OCSalesAudit.dayOf({fecha:new Date().toISOString()},zone).slice(0,7);
  // Ingresos del mes (ventas) para el neto.
  let ventasMes = null, margenTrasGastos = null, resultadoCasa = null;
  let ventasParaGastos = null;
  /* v521 flecha de comision: comisiones del mes por direccion. Casa paga = gasto; asociado paga = ingreso
     (la parte de la casa). Monto desconocido -> null -> "—", nunca 0 inventado. Mismas ventas, cero red extra. */
  let comPaga = null, comRecibe = null;
  if (verDinero || window.OCExpenseReceipt) try {
    // 2026-10-13: /dashboard has no resumenMes. Use canonical sales
    // across the business just like /gastos; failed reads never invent zero.
    const response = corteFinanciero ? {ok:true,json:async()=>corteFinanciero.ventas} : await fetch(`${API}/ventas/todas${verDinero ? "" : "?proyeccion=destinos"}`);
    if (!response.ok) throw new Error('sales unavailable');
    const sales = await response.json();
    if (!Array.isArray(sales)) throw new Error('invalid sales');
    ventasParaGastos = sales;
    if (verDinero) {
    const month = _mesActual;
    const last = new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate();
    const projection=window.OCBusinessReadModel.monthly(sales,gastos,month,zone);
    const houseReport=window.OCBusinessReadModel.businessResult({sales,expenses:gastos,adjustments:corteFinanciero?corteFinanciero.ajustesComision:[],month,zone,coverage:{adjustments:!!corteFinanciero,coherent:!!corteFinanciero}});
    resultadoCasa=houseReport.houseAfterExpensesCents===null?null:houseReport.houseAfterExpensesCents/100;
    ventasMes = projection.netCents === null ? null : projection.netCents / 100;
    /* Truthful before-commission margin. Inventory expenditure cannot also
       be deducted as COGS without reconciliation; core read-model marks it unknown. */
    margenTrasGastos = projection.marginLessExpensesCents === null ? null : projection.marginLessExpensesCents / 100;
    comPaga = houseReport.commissionPayableCents === null ? null : houseReport.commissionPayableCents / 100;
    comRecibe = houseReport.commissionReceivableCents === null ? null : houseReport.commissionReceivableCents / 100;
    }
  } catch (_) {}
  const totalGastos = window.OCBusinessReadModel.sum(gastos.filter(g=>!g.borrado).map(g=>window.OCBusinessReadModel.number(g.monto)));
  /* Enriquecimiento (JFC 2026-08-28): separar "este mes" de "todo el tiempo" y
     que el neto compare el MISMO periodo (ventas del mes − gastos del mes).
     Antes el neto mezclaba gastos de todo el tiempo con ventas del mes, un
     número engañoso. */
  const expenseProjection = window.OCBusinessReadModel.monthly([],gastos,_mesActual,zone);
  const gastosMes = expenseProjection.expensesCents===null?null:expenseProjection.expensesCents/100;
  /* v526: preserve the existing useful subtotal, clearly BEFORE product
     costs/commissions; the separate cost-aware margin follows below. */
  const neto = ventasMes === null || gastosMes === null ? null
    : Math.round((ventasMes - gastosMes) * 100) / 100;
  /* 2026-10-21 (Belen, item 11; acordado con Codex: conservar AMBAS magnitudes). Las ventas
     netas no son el dinero que entro. Dinero recibido del mes = ventas cobradas en el acto
     (ni fiado ni cortesia, no anuladas/devueltas) + abonos de fiados del mes. Los creditos a
     favor (motivo con [for:] o [exp:]) NO son dinero recibido. Si algo no se puede leer: "—". */
  let recibidoMes = null;
  if (verDinero) try {
    const hechos = window.AMG && window.AMG.Hechos;
    if (!Array.isArray(ventasParaGastos) || !hechos || typeof hechos.todos !== "function") throw new Error("Incomplete cash coverage");
    let centsVentas = 0;
    for (const v of ventasParaGastos) {
      if (!v || v.borrado || v.anulada || v.devuelta) continue;
      const fp = v.formaPago || (v.info && v.info.formaPago) || "";
      if (fp === "fiado" || fp === "cortesia" || v.cortesia || (v.info && v.info.cortesia)) continue;
      const dia = window.OCSalesAudit.dayOf(v, zone);
      if (!dia) throw new Error("Unknown sale date");
      if (dia.slice(0, 7) !== _mesActual) continue;
      const precio = window.OCBusinessReadModel.number(v.precioUnit);
      const cantidad = window.OCBusinessReadModel.number(v.cantidad);
      const cents = precio === null || cantidad === null ? NaN : Math.round(precio * cantidad * 100);
      if (!Number.isSafeInteger(cents)) throw new Error("Unknown sale amount");
      centsVentas += cents;
    }
    const hs = await window.AMG.Hechos.todos("cartera_abono");
    if (!Array.isArray(hs)) throw new Error("Missing payment coverage");
    const vistos = new Map();
    let centsAbonos = 0;
    for (const h of hs) {
      if (!h || h.tipo !== "cartera_abono") continue;
      const d = (h.datos && h.datos.payload) ? h.datos.payload : (h.datos || {});
      const motivo = String(d.motivo || "");
      const importe = window.OCBusinessReadModel.number(d.monto);
      const ts = window.OCBusinessReadModel.number(h.ts);
      const mes = ts === null ? "" : window.OCBusinessReadModel.day(new Date(ts).toISOString(), zone).slice(0, 7);
      const cash = !/\[(for|exp):/.test(motivo);
      const cents = importe === null ? NaN : Math.round(importe * 100);
      const key = d.opId ? "op:" + String(d.opId) : h.id ? "fact:" + String(h.id) : "";
      if (key) {
        const firma = JSON.stringify([d.clienteId || "", importe, motivo, mes]);
        const anterior = vistos.get(key);
        if (anterior) {
          if (anterior.firma !== firma && (!anterior.mes || !mes || anterior.mes === _mesActual || mes === _mesActual)) throw new Error("Conflicting payment operation");
          continue;
        }
        vistos.set(key, { firma, mes });
      }
      if (!cash) continue;
      if (!mes) throw new Error("Unknown payment date");
      if (mes !== _mesActual) continue;
      if (!Number.isSafeInteger(cents)) throw new Error("Unknown payment amount");
      centsAbonos += cents;
    }
    const total = centsVentas + centsAbonos;
    if (Number.isSafeInteger(total)) recibidoMes = total / 100;
  } catch (_) { recibidoMes = null; }
  let perchasParaGastos = [];
  if (window.OCExpenseReceipt) {
    try {
      const response = await fetch(`${API}/ubicaciones`);
      if (response.ok) {
        const shelves = await response.json();
        if (Array.isArray(shelves)) perchasParaGastos = shelves;
      }
    } catch (_) {}
  }
  if (!vigente()) return;
  const tarjeta = (label, valor, color) => `<div style="flex:1;min-width:120px;background:#FFFFFF;border:2px solid var(--linea,#D7E0E8);border-radius:10px;padding:12px 14px;">
    <div style="font-size:13px;color:var(--ink-soft);">${label}</div>
    <div style="font-size:20px;font-weight:700;color:${color};">${valor === null ? '—' : fmtMoney(valor)}</div></div>`;
  /* Gating por rol (JFC 2026-08-27): dueño/admin/contador ven ingresos y neto;
     el encargado/clerk ve SOLO gastos, para no exponer la ganancia del negocio. */
  const _rolG = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
  const _verIngresos = _rolG === "dueno" || _rolG === "admin" || _rolG === "contador";
  if (resumen) resumen.innerHTML =
    tarjeta("Expenses this month", gastosMes, "var(--rojo-ink)") +
    tarjeta("Expenses (all time)", totalGastos, "var(--rojo-ink)") +
    (_verIngresos
      ? tarjeta("Sales this month", ventasMes, "var(--dinero-verde-dk)") +
        tarjeta(localStorage.getItem('f123_lang') === 'es' ? "Dinero recibido este mes (ventas cobradas + abonos)" : "Money received this month (paid sales + payments on account)", recibidoMes, "var(--dinero-verde-dk)") +
        tarjeta("Sales less expenses (before costs and commissions)", neto,
          neto !== null && neto >= 0 ? "var(--dinero-verde-dk)" : "var(--rojo-ink)") +
        tarjeta(localStorage.getItem('f123_lang') === 'es'
          ? "Margen tras costo de productos y gastos registrados (antes de comisiones y gastos sin atribuir)"
          : "Margin after product costs and recorded expenses (before commissions and unallocated expenses)",
          margenTrasGastos, margenTrasGastos !== null && margenTrasGastos >= 0 ? "var(--dinero-verde-dk)" : "var(--rojo-ink)") +
        tarjeta(localStorage.getItem('f123_lang') === 'es' ? "Casa después de costos, reparto y gastos registrados" : "House after costs, split and recorded expenses", resultadoCasa, resultadoCasa!==null&&resultadoCasa>=0?"var(--dinero-verde-dk)":"var(--rojo-ink)") +
        tarjeta(window.t ? window.t("flecha.gastoMes") : "Accrued commissions this month · house pays (before payments)", comPaga, "var(--rojo-ink)") +
        tarjeta(window.t ? window.t("flecha.ingresoMes") : "Accrued house share this month · associate pays (before payments)", comRecibe, "var(--dinero-verde-dk)")
      : "");
  if(resumen && _verIngresos) resumen.innerHTML += '<p style="width:100%;color:var(--ink);font-size:14px;font-weight:700;">'+(localStorage.getItem('f123_lang')==='es'?'El resultado de la Casa descuenta el reparto una sola vez. No es dinero disponible; un guion indica datos pendientes de conciliar.':'The house result deducts the split once. This is not available cash; a dash means data is pending reconciliation.')+'</p>';
  // JFC 2026-09-02: resumen de gastos del mes por categoría (best-practice).
  if(resumen && gastosMes===null)resumen.innerHTML += '<p style="width:100%;color:var(--ink);font-size:14px;font-weight:700;">'+(localStorage.getItem('f123_lang')==='es'?'Gastos mensuales pendientes: hay registros sin fecha o importe válido.':'Monthly expenses pending: some records have no valid date or amount.')+'</p>';
  const catDelMes = {};
  gastos.filter((g) => !g.borrado && window.OCBusinessReadModel.day(g.fecha,zone).slice(0, 7) === _mesActual)
    .forEach((g) => {
      const k = g.categoria || "other";
      const importe = window.OCBusinessReadModel.number(g.monto);
      catDelMes[k] = window.OCBusinessReadModel.sum([
        Object.prototype.hasOwnProperty.call(catDelMes,k) ? catDelMes[k] : 0,
        importe
      ]);
    });
  function pintarFiltroGastos() {
  if (!vigente()) return;
  const catCont = document.getElementById("gastosPorCategoria");
  if (catCont) {
    const orden = Object.entries(catDelMes).sort((a,b) => (b[1]===null?-Infinity:b[1]) - (a[1]===null?-Infinity:a[1]));
    // #6 (JFC 2026-09-02): los chips filtran la lista. Tocar uno filtra a esa
    // categoría; tocarlo de nuevo (o "All") limpia el filtro. El activo se resalta.
    catCont.innerHTML = orden.length
      ? `<div style="font-size:13px;color:var(--ink-soft);margin:0 0 6px;">${(window.t && window.t("exp.byCategory")) || "This month by category"}</div>
         <div style="display:flex;gap:6px;flex-wrap:wrap;">
           ${_gastoCatFiltro ? `<button type="button" data-cat="" class="oc-gasto-chip" style="font-size:13px;padding:4px 10px;border-radius:999px;background:var(--azul-medio,#2c4a68);border:1px solid var(--azul-medio,#2c4a68);color:#fff !important;-webkit-text-fill-color:#fff !important;cursor:pointer;">✕ All</button>` : ""}
           ${orden.map(([k, v]) => {
             const on = _gastoCatFiltro === k;
             return `<button type="button" data-cat="${k}" class="oc-gasto-chip" style="font-size:13px;padding:4px 10px;border-radius:999px;cursor:pointer;background:${on ? "#E8365D" : "#FDECEA"};border:1px solid #E8365D;color:${on ? "#fff" : "#8f2036"} !important;-webkit-text-fill-color:${on ? "#fff" : "#8f2036"} !important;">${escHtml(gastoCatLabel(k))} · ${v===null?"—":fmtMoney(v)}</button>`;
           }).join("")}</div>`
      : "";
    catCont.querySelectorAll(".oc-gasto-chip").forEach((b) => b.addEventListener("click", () => {
      const c = b.getAttribute("data-cat");
      if (!vigente()) return;
      _gastoCatFiltro = (c && c === _gastoCatFiltro) ? "" : c;
      pintarFiltroGastos();
    }));
  }
  if (!gastos.length) { if (cont) cont.innerHTML = '<p style="font-size:14px;color:var(--ink-soft);">No expenses recorded yet. Add the first one above.</p>'; return; }
  _gastosCache = gastos;
  const _puedeEditarGasto = _rolG === "dueno" || _rolG === "admin" || _rolG === "contador";
  const listaGastos = _gastoCatFiltro ? gastos.filter((g) => (g.categoria || "other") === _gastoCatFiltro) : gastos;
  if (cont && !listaGastos.length) { cont.innerHTML = `<p style="font-size:14px;color:var(--ink-soft);">No expenses in ${escHtml(gastoCatLabel(_gastoCatFiltro))}.</p>`; return; }
  if (cont) cont.innerHTML = listaGastos.map((g) => `
    <div class="tag-card" id="gasto-fila-${g.id}" style="display:flex;align-items:center;gap:10px;padding:10px 14px;margin-bottom:8px;">
      <div style="flex:1;">
        <strong style="font-size:15px;">${escHtml(g.concepto)}</strong>
        <div style="font-size:13px;color:var(--ink-soft);"><span style="display:inline-block;padding:1px 8px;border-radius:999px;background:var(--blanco-calido,#fbf5e8);border:1px solid var(--linea,#D7E0E8);font-size:12px;">${escHtml(gastoCatLabel(g.categoria))}</span> · ${fechaGastoVisible(g.fecha)}${g.factura ? " · Invoice " + escHtml(g.factura) : ""}${g.metodoPago ? " · " + escHtml(window.t ? window.t("exp." + g.metodoPago) : g.metodoPago) : ""}${/^[a-f0-9]{64}$/.test(g.facturaFotoHash || "") ? ` · <button type="button" onclick="OCExpenseReceipt.open('${escHtml(g.facturaFotoHash)}')">${window.t ? window.t("exp.viewReceipt") : "Receipt photo"}</button>` : ""}${g.usuarioNombre ? " · " + escHtml(g.usuarioNombre) : ""}</div>
      </div>
      <strong style="color:var(--rojo-ink);font-size:16px;">-${fmtMoney(g.monto)}</strong>
      ${_puedeEditarGasto ? `<button onclick="editarGasto(${argHtml(g.id)})" title="Edit this expense" class="oc-edit-btn oc-edit-btn--warn">✎</button>` : ""}
      ${_puedeEditarGasto ? `<button onclick="anularGasto(${argHtml(g.id)})" title="Delete this expense" style="font-size:13px;padding:3px 8px;background:#FDECEA;border:1.5px solid #C0392B;border-radius:6px;color:#C0392B !important;-webkit-text-fill-color:#C0392B !important;cursor:pointer;">✕</button>` : ""}
    </div>`).join("");
  }
  if (window.OCExpenseReceipt) window.OCExpenseReceipt.destinations(ventasParaGastos || [], zone, perchasParaGastos);
  pintarFiltroGastos();
}
async function registrarGasto(){
  if (registrarGasto.enCurso) return;
  const conceptoEl = document.getElementById("gastoConcepto");
  const montoEl = document.getElementById("gastoMonto");
  const fechaEl = document.getElementById("gastoFecha");
  const msg = document.getElementById("gastoMsg");
  const concepto = (conceptoEl.value || "").trim();
  const monto = Number(montoEl.value);
  if (!concepto) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = "Enter a description for the expense."; conceptoEl.focus(); return; }
  if (!Number.isFinite(monto) || monto <= 0) { msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = "Enter a valid amount."; montoEl.focus(); return; }
  const catEl = document.getElementById("gastoCategoria");
  const categoria = catEl ? catEl.value : "other";
  const facturaEl = document.getElementById("gastoFactura");
  const factura = facturaEl ? (facturaEl.value || "").trim() : "";
  registrarGasto.enCurso = true;
  try {
  const methodEl = document.getElementById("gastoMetodoPago");
  const metodoPago = methodEl ? methodEl.value : undefined;
  let facturaFotoHash;
  let allocation = {};
  let res;
  try {
    if (window.OCExpenseReceipt) {
      facturaFotoHash = await window.OCExpenseReceipt.capture(document.getElementById("gastoFoto"));
      allocation = window.OCExpenseReceipt.allocation();
    }
    res = await fetch(`${API}/gastos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ concepto, monto, categoria, metodoPago, facturaFotoHash, factura: factura || undefined, fecha: fechaEl.value || undefined, ubicacionId: "todas", ...allocation }) }); }
  catch (error) { msg.style.color='var(--rojo-ink,#a3392a)'; msg.textContent=error.message || 'The expense was not saved.'; return; }
  if (!res.ok) { const r = await res.json().catch(() => ({})); msg.style.color = "var(--rojo-ink,#a3392a)"; msg.textContent = r.error || "Could not save the expense."; return; }
  conceptoEl.value = ""; montoEl.value = ""; if (facturaEl) facturaEl.value = "";
  const fotoEl = document.getElementById("gastoFoto"); if (fotoEl) fotoEl.value = "";
  msg.style.color = "var(--sim-verde-dk,#1a6e3c)"; msg.textContent = "Expense recorded.";
  if (document.getElementById("vista-gastos")?.contains(document.activeElement)) conceptoEl.focus();
  clearTimeout(registrarGasto.aviso);
  registrarGasto.aviso = setTimeout(() => {
    if (msg.textContent === "Expense recorded.") msg.textContent = "";
  }, 4000);
  cargarGastos();
  } finally { registrarGasto.enCurso = false; }
}
document.getElementById("gastoConcepto")?.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.repeat || event.isComposing) return;
  event.preventDefault();
  document.getElementById("gastoMonto")?.focus();
});
document.getElementById("gastoMonto")?.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.repeat || event.isComposing) return;
  event.preventDefault();
  registrarGasto();
});

function fechaGastoVisible(fecha){
 const zone=localStorage.getItem('f123_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone;
 const day=window.OCBusinessReadModel.day(fecha,zone);
 return day ? new Date(day+'T12:00:00').toLocaleDateString() : '—';
}
async function anularGasto(id){
  if (!(await ocConfirm("Delete this expense? It stays in the activity log."))) return;
  try {
    const response = await fetch(`${API}/gastos/${id}`, { method: "DELETE" });
    if (!response.ok) { const result=await response.json().catch(()=>({})); await ocAlert(result.error || 'The expense was not deleted.'); return; }
    cargarGastos();
  } catch (_) { await ocAlert('The expense was not deleted. Connection unavailable.'); }
}
/* Etiqueta visible de la categoría de gasto (JFC 2026-09-02). Claves canónicas
   neutrales, texto traducible por i18n; fallback a inglés si no hay clave. */
function gastoCatLabel(k){
  const key = "exp.cat." + (k || "other");
  const v = (window.t && window.t(key)) || "";
  if (v && v !== key) return v;
  const EN = { rent: "Rent", utilities: "Utilities", inventory: "Inventory / supplies", payroll: "Payroll / staff", services: "Professional services", marketing: "Marketing", transport: "Transport / delivery", taxes: "Taxes / fees", maintenance: "Maintenance / repairs", other: "Other" };
  return EN[k || "other"] || EN.other;
}
/* Edición inline de servings por botella (JFC 2026-08-27): cada negocio define
   su propia medida de trago. El lapicito de la ficha de un producto bar convierte
   la línea en inputs de servingMl/botellaMl con Guardar/Cancelar. Solo dueño/admin
   (el encargado no ve el botón: el gating de rol está en el render de la ficha). */
async function editarServings(id){
  const fila = document.getElementById("bar-servings-line");
  if (!fila) return;
  let p;
  try { p = await (await fetch(`${API}/productos/${id}`)).json(); } catch (_) {}
  if (!p || !p.id) return;
  const serv = Number(p.servingMl) || 50, bot = Number(p.botellaMl) || 750;
  fila.innerHTML = `
    <strong>Servings per bottle:</strong>
    <span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input id="bs-serving" type="number" min="1" step="1" value="${serv}" title="Serving size (ml)" style="width:70px;font-size:13px;padding:4px 6px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
      <span style="font-size:12px;color:var(--ink-soft);">ml each</span>
      <input id="bs-botella" type="number" min="1" step="1" value="${bot}" title="Bottle size (ml)" style="width:70px;font-size:13px;padding:4px 6px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
      <span style="font-size:12px;color:var(--ink-soft);">ml bottle</span>
      <button id="bs-guardar" style="font-size:12px;font-weight:700;padding:4px 10px;background:#006B3C;border:1.5px solid #006B3C;border-radius:6px;color:#fff !important;-webkit-text-fill-color:#fff !important;cursor:pointer;">Save</button>
      <button id="bs-cancelar" style="font-size:12px;padding:4px 10px;background:#fff;border:1.5px solid var(--linea,#D7E0E8);border-radius:6px;color:var(--ink) !important;-webkit-text-fill-color:var(--ink) !important;cursor:pointer;">Cancel</button>
    <span id="bs-msg" role="status" style="width:100%;font-size:13px;font-weight:700;color:var(--rojo-ink,#a3392a);"></span>
    </span>`;
  document.getElementById("bs-cancelar").addEventListener("click", () => pintarFicha(p));
  document.getElementById("bs-guardar").addEventListener("click", async () => {
    const servingMl = Math.max(1, Number(document.getElementById("bs-serving").value) || 50);
    const botellaMl = Math.max(1, Number(document.getElementById("bs-botella").value) || 750);
    try {
      const res = await fetch(`${API}/productos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ servingMl, botellaMl }) });
      const data = await res.json();
      // v736 (JFC 2026-11-11): errores dentro de la fila (#bs-msg), sin alert nativo bloqueante; mismos textos.
      const bsMsg = document.getElementById("bs-msg");
      if (!res.ok) { if (bsMsg) bsMsg.textContent = data.error || "Could not save."; return; }
      pintarFicha(data);
    } catch (_) { const bsMsg = document.getElementById("bs-msg"); if (bsMsg) bsMsg.textContent = "Could not reach the server. Check your connection and try again."; }
  });
}
/* Edición inline de un gasto (JFC 2026-08-27): el lapicito convierte la fila en
   inputs de concepto/monto/fecha con Guardar/Cancelar. Solo dueño/admin/contador
   (el encargado no ve el botón: el gating de rol está en el render). */
async function editarGasto(id){
  const g = (_gastosCache || []).find((x) => x.id === id);
  const fila = document.getElementById("gasto-fila-" + id);
  if (!g || !fila) return;
  const fecha = window.OCBusinessReadModel.day(g.fecha,localStorage.getItem('f123_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone);
  fila.innerHTML = `
    <div style="flex:1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
      <input id="ge-concepto" value="${escHtml(g.concepto)}" placeholder="Concept" style="flex:1;min-width:140px;font-size:13px;padding:6px 8px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
      <select id="ge-categoria" style="font-size:13px;padding:6px 8px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
        ${["rent","utilities","inventory","payroll","services","marketing","transport","taxes","maintenance","other"].map((k) => `<option value="${k}"${(g.categoria || "other") === k ? " selected" : ""}>${escHtml(gastoCatLabel(k))}</option>`).join("")}
      </select>
      <input id="ge-monto" type="number" min="0" step="any" value="${Number(g.monto) || 0}" style="width:110px;font-size:13px;padding:6px 8px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
      <input id="ge-fecha" type="date" value="${escHtml(fecha)}" style="font-size:13px;padding:6px 8px;border:1px solid var(--linea,#D7E0E8);border-radius:6px;">
    </div>
    <button id="ge-guardar" style="font-size:13px;font-weight:700;padding:6px 12px;background:#006B3C;border:1.5px solid #006B3C;border-radius:6px;color:#fff !important;-webkit-text-fill-color:#fff !important;cursor:pointer;">Save</button>
    <button id="ge-cancelar" style="font-size:13px;padding:6px 12px;background:#fff;border:1.5px solid var(--linea,#D7E0E8);border-radius:6px;color:var(--ink) !important;-webkit-text-fill-color:var(--ink) !important;cursor:pointer;">Cancel</button>`;
  document.getElementById("ge-cancelar").addEventListener("click", () => cargarGastos());
  document.getElementById("ge-guardar").addEventListener("click", async () => {
    const concepto = document.getElementById("ge-concepto").value.trim();
    const monto = Number(document.getElementById("ge-monto").value);
    const fechaVal = document.getElementById("ge-fecha").value;
    if (!concepto || !Number.isFinite(monto) || monto <= 0) return;
    const categoria = (document.getElementById("ge-categoria") || {}).value || "other";
    const save=document.getElementById('ge-guardar'); save.disabled=true;
    try {
      const response=await fetch(`${API}/gastos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ concepto, monto, categoria, fecha: fechaVal || undefined }) });
      if (!response.ok) { const result=await response.json().catch(()=>({})); await ocAlert(result.error || 'The expense edit was not saved.'); return; }
      cargarGastos();
    } catch (_) { await ocAlert('The expense edit was not saved. Connection unavailable.'); }
    finally { save.disabled=false; }
  });
}

// Matriz RFM de comisionistas (JFC 2026-08-27, portado de amigable-123).
// Clasifica a cada asociado en 4 cuadrantes según valor (ventas brutas del mes)
// y recencia (días sin vender). Segunda lectura del mismo ranking ya cargado.
function matrizComisionistasHtml(ranking){
  if (!Array.isArray(ranking) || !ranking.length) return "";
  const mediana = ranking.map(r => r.ventasBrutas || 0).sort((a,b) => a-b)[Math.floor(ranking.length/2)] || 0;
  const cuadrante = (r) => {
    const altoValor = (r.ventasBrutas || 0) >= mediana;
    const activo = (r.diasSinVenta == null || r.diasSinVenta < 7);
    if (altoValor && activo) return { k: "campeon", t: "Champions", c: "#006B3C", d: "High value, active. Protect and reward." };
    if (altoValor && !activo) return { k: "riesgo", t: "At risk", c: "#A84300", d: "High value but dormant. Re-engage now." };
    if (!altoValor && activo) return { k: "promesa", t: "Promising", c: "#2E6278", d: "Active but low value. Nurture to grow." };
    return { k: "dormido", t: "Dormant", c: "#2C3E50", d: "Low value and inactive. Consider re-activating or releasing." };
  };
  const grupos = { campeon: [], riesgo: [], promesa: [], dormido: [] };
  ranking.forEach(r => grupos[cuadrante(r).k].push(r));
  const orden = [["campeon","Champions","#006B3C","High value, active. Protect and reward."],["riesgo","At risk","#A84300","High value but dormant. Re-engage now."],["promesa","Promising","#2E6278","Active but low value. Nurture to grow."],["dormido","Dormant","#2C3E50","Low value and inactive. Consider re-activating or releasing."]];
  return `
    <h3 class="seccion" style="font-size:16px;margin-top:26px;">${t("comm.rfmHeading")}</h3>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
      ${orden.map(([k, titulo, color, desc]) => {
        const lista = grupos[k];
        return `<div style="border:2px solid ${color};border-radius:10px;padding:12px;background:#fff;">
          <div style="font-size:14px;font-weight:700;color:${color};">${titulo} <span style="font-weight:400;font-size:13px;">(${lista.length})</span></div>
          <div style="font-size:13px;color:var(--ink-soft);margin:2px 0 8px;">${desc}</div>
          ${lista.length ? lista.map(r => `<div style="font-size:13px;padding:3px 0;border-top:1px solid var(--linea,#E8E0D4);">${escHtml(r.nombre)} <span style="color:var(--ink-soft);">· ${fmtMoney(r.ventasBrutas)}${r.diasSinVenta != null ? ` · ${r.diasSinVenta}d` : ""}</span></div>`).join("") : `<div style="font-size:13px;color:var(--ink-soft);">—</div>`}
        </div>`;
      }).join("")}
    </div>`;
}

/* RESUMEN POR PRODUCTO (JFC 2026-09-23): "no debe ser por rack sino por producto,
   pero bien enchufado; por shelf pueden ir al fondo". Sale de /api/ventas/todas
   (una fila por venta, ya con su reparto), NO de /api/liquidaciones: esa solo mira
   perchas que HOY comparten comision, y una venta comisionada cuya percha luego
   paso a propia o se borro desaparecia del resumen. Aqui cuenta cada venta.
   soloComision=true (Commissions): ventas del mes con reparto + COUNTER SALE de
   perchas que comparten comision (la casa vendio sin comision; JFC la quiere ver).
   soloComision=false (Sold): todas las ventas que muestra el log. */
/* Belén 21-nov-2026 P0: Commissions starts with ALL dates, never a forced month.
   _ocMesComisiones null = read-only global sales report from real /ventas/todas.
   YYYY-MM = original settlement UI, exact-period ledger, payouts and receipts.
   Keep the two modes separate: global rows never authorize a monthly payment. */
let _ocMesComisiones = null;
function _ocMesEtiqueta(mes){
  const p = String(mes || "").split("-").map(Number);
  if (p.length !== 2 || !p[0] || !p[1]) return String(mes || "");
  try { return new Date(p[0], p[1] - 1, 15).toLocaleDateString(document.documentElement.lang === "es" ? "es" : "en", { month: "long", year: "numeric" }); }
  catch (_) { return String(mes); }
}
function cambiarMesComisiones(mes){
  window._ocMesAuto = null;
  window._ocMesAutoHecho = true;
  window._ocComHistoryGroup = "mes";
  _ocMesComisiones = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || "")) ? String(mes) : null;
  cargarComisiones();
}
function cambiarRangoComisionesGlobal(tipo, valor){
  if(tipo!=="grupo")return;
  /* C226 (JFC 23 nov 2026: "los 4 botones son click on/off y si se dejan todos off, sale todo RAW como siempre he pedido"):
     tapping the pressed button turns it off; with every button off the view is "total" (RAW overall list). Choosing a
     group also releases By artist / associate. */
  const veniaDePersona=window._ocVistaComisiones==="person";
  if(veniaDePersona&&typeof cambiarVistaComisiones==="function")cambiarVistaComisiones("product");
  const actual=["producto","percha","cliente","comisionista","mes","total"].includes(window._ocComHistoryGroup)?window._ocComHistoryGroup:"producto";
  // Coming from By artist the group buttons looked released, so the tapped one turns ON (never off).
  const next=valor==="total"||(valor===actual&&!veniaDePersona)?"total":["producto","percha","cliente","comisionista","mes"].includes(valor)?valor:"producto";
  window._ocComHistoryGroup=next;
  // All five tabs always show all available dates. A settlement month is explicitly opened.
  window._ocComHistoryFrom="";window._ocComHistoryTo="";
  if(_ocMesComisiones){
    _ocMesComisiones=null;
    cargarComisiones();
    return;
  }
  const sales=window._ocComHistorySales,cont=document.getElementById("listaComisiones");
  if(Array.isArray(sales)&&cont){
    const actions='<button type="button" class="tecla" onclick="exportarComisionesTotalCSV()" style="min-height:44px;">⤓ CSV</button>';
    cont.innerHTML=barraComisionesHtml([],actions)+resumenComisionesGlobalHtml(sales);
  }else cargarComisiones();
}
function selectorRangoComisionesGlobalHtml(){
  const es=document.documentElement.lang==="es";
  // C226: "total" = every button off (RAW); none is pressed then.
  const group=["producto","percha","cliente","comisionista","mes","total"].includes(window._ocComHistoryGroup)?window._ocComHistoryGroup:"producto";
  const opciones=[["producto",es?"Producto":"Product"],["percha",es?"Percha / evento":"Rack / event"],
    ["cliente",es?"Cliente":"Customer"],["comisionista",es?"Comisionista":"Associate"],["mes",es?"Período":"Period"]];
  return '<div role="tablist" aria-label="'+(es?"Ver comisiones por":"View commissions by")+
    '" style="display:flex;gap:6px;overflow-x:auto;max-width:100%;padding:2px 0 6px;">'
    +opciones.map(function(v){
      const active=group===v[0];
      return '<button type="button" role="tab" data-commissions-view-global="'+v[0]+'" aria-selected="'+active+
        '" onclick="cambiarRangoComisionesGlobal(\'grupo\',\''+v[0]+'\')" class="tecla'+(active?" hundida":"")+
        '" style="flex:0 0 auto;min-height:44px;margin:0;padding:6px 10px;font-size:14px;white-space:nowrap;">'+v[1]+'</button>';
    }).join("")+'</div>';
}
function selectorMesComisionesHtml(meses){
  const lista = Array.isArray(meses) ? meses : [];
  const actual = (lista.find((x) => x.actual) || {}).mes || "";
  const elegido = _ocMesComisiones || "";
  const es=typeof document!=="undefined" && document.documentElement && document.documentElement.lang==="es";
  const opciones = '<option value=""'+(elegido===""?" selected":"")+'>'+(es?"Todo el historial":"All dates")+'</option>'+
    lista.map((x) => `<option value="${escHtml(x.mes)}"${x.mes === elegido ? " selected" : ""}>${escHtml(_ocMesEtiqueta(x.mes))}${x.actual ? " " + t("comm.periodCurrent") : ""}${x.pendiente > 0 ? " · " + fmtMoney(x.pendiente) + " " + t("comm.periodUnpaid") : ""}</option>`).join("");
  // Meses anteriores con plata sin pagar: aviso en rojo con acceso directo, para que nunca se olviden.
  const atrasados = lista.filter((x) => !x.actual && x.pendiente > 0);
  /* Bloque 6 (JFC 2026-09-24): el aviso de meses sin pagar es UNA linea dentro de la
     barra, no una tarjeta aparte. Mismo rojo, mismos botones de salto. */
  /* JFC 2026-09-24: sin linea propia. Cada mes sin pagar es una tecla ROJA en la
     misma fila del selector (mes · monto); la frase completa queda como tooltip y
     para lectores de pantalla. Rojo = sin pagar, igual que siempre. */
  const aviso = atrasados.length ? `<span data-commissions-unpaid style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
      ${atrasados.map((x) => `<button type="button" class="ir" data-commissions-jump="${escHtml(x.mes)}" onclick="cambiarMesComisiones('${escHtml(x.mes)}')" title="${escHtml(t("comm.periodPastUnpaid"))}" aria-label="${escHtml(t("comm.periodPastUnpaid"))} ${escHtml(_ocMesEtiqueta(x.mes))} ${fmtMoney(x.pendiente)}" style="font-size:14px;min-height:40px;padding:4px 10px;margin:0;background:#FFFFFF;color:#B0183E;border:2px solid #B0183E;">${escHtml(_ocMesEtiqueta(x.mes))} · ${fmtMoney(x.pendiente)}</button>`).join("")}</span>` : "";
  const nota = (_ocMesComisiones && _ocMesComisiones !== actual) ? `<p style="font-size:14px;color:var(--ink);margin:0;">${t("comm.periodPastNote")}</p>` : "";
  const control = opciones ? `<label style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0;flex:1 1 260px;min-width:0;font-size:14px;font-weight:700;color:var(--ink);">${t("comm.periodLabel")}
      <select data-commissions-month onchange="cambiarMesComisiones(this.value)" style="flex:1 1 200px;min-width:0;max-width:100%;box-sizing:border-box;font-size:14px;min-height:40px;padding:4px 10px;border:2px solid #2C3E50;border-radius:6px;background:#FFFFFF;color:#0F1923;font-weight:700;">${opciones}</select>
    </label>` : "";
  return { control, aviso, nota };
}
/* Bloque 6 (JFC 2026-09-24): UNA barra de control para Commissions: mes + vista +
   acciones en una fila que envuelve en movil; debajo, solo si hace falta, la linea
   de meses sin pagar. Antes cada cosa ocupaba su propia linea y la UI estorbaba. */
function barraComisionesHtml(meses, acciones){
  // The same original tab strip stays visible in every mode, with no imposed month.
  const tabs=selectorRangoComisionesGlobalHtml();
  if(!_ocMesComisiones)return '<div data-commissions-toolbar style="margin:0 0 12px;">'+tabs+
    '<div class="acciones" style="margin-top:6px;display:flex;justify-content:flex-end;">'+acciones+'</div></div>';
  const sel=selectorMesComisionesHtml(meses);
  const filas=[sel.nota].filter(Boolean).map(x=>'<div style="margin-top:8px;">'+x+'</div>').join("");
  return '<div class="tag-card" data-commissions-toolbar style="text-align:left;padding:10px 14px;margin:0 0 14px;">'
    +tabs+'<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">'+sel.control+sel.aviso+
    selectorVistaComisionesHtml()+'<div class="acciones">'+acciones+'</div></div>'+filas+'</div>';
}
function agruparVentasPorProducto(rows, soloComision, mes, incluirPropias = false){
  const map = new Map();
  (Array.isArray(rows) ? rows : []).forEach((v) => {
    /* v457 (LEY JFC 2026-10-07: "TODO debe generar comision", manda el % del producto): una venta de un producto
       que tiene su propio % se cuenta CON comision, no como "casa" ni como percha propia. Las ventas viejas
       guardadas sin reparto no se reescriben: entran con $0 al asociado y siguen corrigiendose con las
       herramientas de correccion de siempre. */
    const _pctProd = v.pctAsociadoProducto != null && v.pctAsociadoProducto !== "" && Number.isFinite(Number(v.pctAsociadoProducto));
    const conReparto = v.comisionPct != null || _pctProd;
    const compartida = !!v.ubicacionTipo && v.ubicacionTipo !== "propio";
    if (soloComision) {
      // Shell 371: con mes elegido se filtra por el mes local de la venta; sin mes, el mes en curso de siempre.
      if (mes ? v.mes !== mes : !v.delMesActual) return;
      if (!conReparto && !compartida && !incluirPropias) return;
    }
    const k = v.productoId || v.productoNombre;
    const d = map.get(k) || { productoId: v.productoId, producto: v.productoNombre, sku: v.sku || "", candidatas: [], perchas: new Set(), ubicacionIds: new Set(), asociados: new Set(),
      direccion: "casaPaga", casaEnAsociado: 0, revisarDir: 0, unid: 0, bruto: 0, socio: 0, casa: 0, pendSocio: 0, counterUnid: 0, counterMonto: 0, propiasUnid: 0, propiasMonto: 0, totalUnid: 0, total: 0, cortesias: 0 };
    const cant = Number(v.cantidad) || 1;
    const monto = (Number(v.precioUnit) || 0) * cant;
    if (v.ubicacionNombre) d.perchas.add(v.ubicacionNombre);
    if (v.ubicacionId) d.ubicacionIds.add(v.ubicacionId); // golden16: pago desde By product (ver _tarjetaProd)
    d.totalUnid += cant; d.total += monto;
    if (v.direccionProducto === "asociadoPaga") d.direccion = "asociadoPaga"; // v521 flecha: la del producto
    if (v.cortesia) d.cortesias += cant;
    if (conReparto) {
      const socio = Number(v.comisionAsociado) || 0, casa = v.netoCasa != null ? (Number(v.netoCasa) || 0) : (v.comisionPct == null ? monto : 0);
      d.unid += cant; d.bruto += socio + casa; d.socio += socio; d.casa += casa;
      /* v521 flecha: el asociado cobro; la parte de la casa quedo en sus manos. Una venta ya pagada en la otra direccion se marca para revisar. */
      if (v.direccionComision === "asociadoPaga") { d.casaEnAsociado += casa; if (v.liquidada || v.comisionPagada) d.revisarDir++; }
      /* v457 (b): lo pendiente sale del ledger (comisionPendiente) cuando viene; una venta vieja recalculada y ya liquidada tiene nuevo Still due. */
      if (v.comisionPendiente != null && Number.isFinite(Number(v.comisionPendiente))) d.pendSocio += Number(v.comisionPendiente);
      else if (!v.liquidada) d.pendSocio += socio;
      if (v.asociadoNombre) d.asociados.add(v.asociadoNombre);
    } else if (compartida) { d.counterUnid += cant; d.counterMonto += monto; }
    else { d.propiasUnid += cant; d.propiasMonto += monto; }
    if (!conReparto && !v.devuelta && !v.liquidada && v.comisionistaIdProducto && v.modoComision === "counter") d.candidatas.push(v);
    map.set(k, d);
  });
  return [...map.values()].sort((a, b) => b.total - a.total);
}
function selectorVistaComisionesHtml(){
  const boton = (vista, texto, activo) => `<button type="button" role="tab" id="comm-tab-${vista}"
    data-commissions-view="${vista}" aria-controls="comm-panel-${vista}" aria-selected="${activo ? "true" : "false"}"
    tabindex="${activo ? "0" : "-1"}" onclick="cambiarVistaComisiones('${vista}')"
    class="tecla${activo ? " hundida" : ""}">${texto}</button>`;
  return `<div role="tablist" aria-label="Commissions summary view" style="display:flex;gap:6px;flex-wrap:wrap;margin:0;">
    ${boton("product", t("comm.viewProduct"), true)}${boton("rack", t("comm.viewRack"), false)}
  </div>`;
}
function cambiarVistaComisiones(vista){
  const elegida = vista === "rack" ? "rack" : "product";
  window._ocVistaComisiones = elegida; // 2026-09-25: recordada para repintados y para F5
  document.querySelectorAll("[data-commissions-section]").forEach((panel) => {
    panel.hidden = panel.dataset.commissionsSection !== (elegida === "rack" ? "by-rack-event" : "by-product");
  });
  document.querySelectorAll("[data-commissions-view]").forEach((boton) => {
    const activo = boton.dataset.commissionsView === elegida;
    boton.setAttribute("aria-selected", activo ? "true" : "false");
    boton.tabIndex = activo ? 0 : -1;
    boton.classList.toggle("hundida", activo);
  });
}
/* CUADRE DEL MES (JFC 2026-09-24: "todo debe cuadrar, nada debe quedar fuera
   de vista"). Todas las ventas del mes, en cubos que suman el mismo total que
   Sold: con comision + COUNTER SALES de la casa + perchas propias (+ sin trato).
   Debajo: devoluciones de ventas ya pagadas, neto, y el aporte fijo que de
   verdad se desconto. Numeros de /api/comisiones/cuadre, sin cuentas aqui. */
function cuadreMesHtml(c){
  if (!c || c.totalVentas == null) return "";
  const fila = (label, monto, n, fuerte) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid #D7E0E8;${fuerte ? "font-weight:700;" : ""}">
      <span style="font-size:16px;color:var(--ink);">${label}${n != null ? ` <span style="font-size:13px;">(${window.tf("comm.q.nSales", { n })})</span>` : ""}</span>
      <span style="font-size:16px;color:var(--ink);white-space:nowrap;">${fmtMoney(monto)}</span></div>`;
  return `<section class="tag-card" data-commissions-cuadre style="text-align:left;padding:14px 16px;margin:0 0 16px;">
    <h3 class="seccion" style="font-size:16px;margin:0 0 6px;">${t("comm.q.heading")}</h3>
    ${fila(t("comm.q.withCommission"), c.conComision.monto, c.conComision.ventas)}
    ${fila("<em>" + t("comm.q.houseShared") + "</em>", c.casaCompartida.monto, c.casaCompartida.ventas)}
    ${fila(t("comm.q.ownRacks"), c.perchasPropias.monto, c.perchasPropias.ventas)}
    ${c.sinTrato.ventas ? fila(t("comm.q.noDeal"), c.sinTrato.monto, c.sinTrato.ventas) : ""}
    ${fila(t("comm.q.allSales"), c.totalVentas, c.ventas, true)}
    ${c.devoluciones.cantidad ? fila(t("comm.q.returns"), c.devoluciones.monto, null) + fila(t("comm.q.net"), c.netoDelMes, null, true) : ""}
    ${c.contribFijaDescontada > 0 ? fila(t("comm.q.fixedContrib"), -c.contribFijaDescontada, null) : ""}
  </section>`;
}
/* v521 FLECHA DE COMISION (JFC 2026-10-14, pedido de Belen/idiomARTE). Quien le paga a quien:
   "casaPaga" (default, todo lo viejo) = la casa cobro y le paga al asociado -> gasto de la casa.
   "asociadoPaga" = el asociado cobro y le paga a la casa su parte -> ingreso de la casa.
   El boton va ENTRE "Associate takes" y "House keeps" y gira la direccion (orden textual de JFC).
   - En formularios (producto, venta): solo cambia el valor; se guarda con el formulario.
   - En Summary by Product (data-flecha-producto): pide confirmacion y corrige el producto y TODAS sus
     ventas, tambien pasadas (JFC: "Todas! Necesitan arreglar las del pasado"). Los montos no cambian.
     Ruta: PATCH /api/productos/:id/direccion-comision (mock-backend.js). Todo local: cero Cloudflare. */
function flechaComisionTexto(asoc){ return asoc ? t("flecha.asociadoPaga") + " \u2192" : "\u2190 " + t("flecha.casaPaga"); }
function flechaComisionHtml(id, dir, productoId, productoNombre){
  const asoc = dir === "asociadoPaga";
  return `<div class="oc-flecha" style="display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;margin-top:10px;font-size:14px;color:#19354B;">
    <span style="font-weight:700;color:#19354B;">${t("shelves.split.associateTakes")}</span>
    <button type="button"${id ? ` id="${id}"` : ""} data-flecha-dir="${asoc ? "asociadoPaga" : "casaPaga"}"${productoId ? ` data-flecha-producto="${escHtml(productoId)}" data-flecha-nombre="${escHtml(productoNombre || "")}"` : ""} onclick="event.stopPropagation();girarFlechaComision(this)" aria-label="${escHtml(t("flecha.girar"))}" title="${escHtml(t("flecha.girar"))}" style="min-height:44px;margin:0;padding:6px 12px;font-size:16px;font-weight:700;border:2px solid #19354B;border-radius:8px;background:${asoc ? "#E6F4EC" : "#FFFFFF"};color:#19354B;cursor:pointer;">${escHtml(flechaComisionTexto(asoc))}</button>
    <span style="font-weight:700;color:#19354B;">${t("shelves.split.houseKeeps")}</span></div>`;
}
function leerFlechaComision(id){ const b = document.getElementById(id); return b ? (b.getAttribute("data-flecha-dir") || undefined) : undefined; }
async function girarFlechaComision(btn){
  const nueva = btn.getAttribute("data-flecha-dir") === "asociadoPaga" ? "casaPaga" : "asociadoPaga";
  const pid = btn.getAttribute("data-flecha-producto");
  const pinta = (d) => { btn.setAttribute("data-flecha-dir", d); btn.textContent = flechaComisionTexto(d === "asociadoPaga"); btn.style.background = d === "asociadoPaga" ? "#E6F4EC" : "#FFFFFF"; };
  if (!pid) { pinta(nueva); return; }
  const _confirmMsg = window.tf("flecha.confirmar", { prod: btn.getAttribute("data-flecha-nombre") || "" });
  const _okDir = typeof ocConfirm === "function" ? await ocConfirm(_confirmMsg) : confirm(_confirmMsg);
  if (!_okDir) return;
  btn.disabled = true;
  try {
    const quien = (window.OCAuth && window.OCAuth.nombreActual && window.OCAuth.nombreActual()) || (window.OCAuth && window.OCAuth.rolActual && window.OCAuth.rolActual()) || "";
    const res = await fetch(`${API}/productos/${encodeURIComponent(pid)}/direccion-comision`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ direccion: nueva, quien }) });
    const r = await res.json();
    if (!res.ok || !r || !r.ok) throw new Error((r && r.error) || "direction");
    pinta(nueva);
    const _hechoMsg = window.tf("flecha.hecho", { n: r.cambiadas, dir: t(nueva === "asociadoPaga" ? "flecha.asociadoPaga" : "flecha.casaPaga") }) + (r.pagadasARevisar ? "\n" + window.tf("flecha.revisar", { n: r.pagadasARevisar }) : "");
    if (typeof ocAlert === "function") await ocAlert(_hechoMsg); else alert(_hechoMsg);
    try { window.OCReactivo && window.OCReactivo.emitir("ventas"); } catch (_) {}
    if (typeof cargarComisiones === "function") cargarComisiones();
    if (typeof cargarGastos === "function") cargarGastos();
  } catch (_) { if (typeof ocAlert === "function") await ocAlert(t("flecha.fallo")); else alert(t("flecha.fallo")); }
  finally { btn.disabled = false; }
}
function resumenComisionPorProductoHtml(prods, cuadre, zeroOnly){
  // JFC 2026-09-24: esta seccion no desaparece si el mes aun no tiene filas.
  // Asi Commissions conserva siempre el orden mental: producto primero, pago por percha despues.
  /* JFC 2026-09-30 (v431): el resumen del mes ("This month" + "Everything sold") va ARRIBA de
     "Summary by product", y ahi empieza la lista. Los productos SIN comision van al final, plegados
     ("mejor aun"), para que la lista muestre primero lo que hay que pagar. */
  const _secc = `<section id="comm-panel-product" role="tabpanel" data-commissions-section="by-product" aria-labelledby="comm-tab-product comm-by-product-heading">`;
  const apertura = `
    <h3 id="comm-by-product-heading" class="seccion" style="font-size:16px;margin:0 0 6px;">${t("comm.byProductHeading")}</h3>
    <details style="margin:0 0 10px;font-size:14px;"><summary style="cursor:pointer;font-size:13px;font-family:var(--font-mono);color:var(--azul-medio,#2c4a68);font-weight:700;list-style:none;">${t("how.toggle")}</summary>
      <p style="font-size:14px;color:var(--ink);margin:6px 0 0;">${t("comm.byProductIntro")}</p></details>
    <input id="comm-product-search" type="search" aria-label="${t("comm.searchProduct")}" placeholder="${t("comm.searchProduct")}" autocomplete="off" style="width:100%;max-width:460px;min-height:44px;margin:0 0 8px;padding:8px 12px;border:1px solid #9BAEBF;border-radius:8px;background:var(--paper,#fff);color:var(--ink);font:inherit;">
    <div id="comm-product-count" role="status" aria-live="polite" style="font-size:13px;color:var(--ink-soft);margin-bottom:10px;"></div>`;
  /* JFC 2026-10-01 EMERGENCIA: el 1 de octubre la duena vio "No product sales in this month yet" y
     creyo que se habian borrado las ventas de ayer. No se borro nada: cambio el mes y la vista arranca
     en el mes en curso. Ahora el aviso NOMBRA el mes y trae un boton al mes anterior. */
  if (!prods.length) {
    const _hoy = new Date();
    const _mesVisto = _ocMesComisiones || `${_hoy.getFullYear()}-${String(_hoy.getMonth() + 1).padStart(2, "0")}`;
    const [_a, _m] = _mesVisto.split("-").map(Number);
    const _ant = _m === 1 ? `${_a - 1}-12` : `${_a}-${String(_m - 1).padStart(2, "0")}`;
    return _secc + cuadreMesHtml(cuadre) + apertura + `<div class="tag-card" data-commissions-empty style="text-align:left;padding:14px 16px;font-size:16px;color:var(--ink);">${escHtml(window.tf("comm.byProductEmptyMonth", { mes: _ocMesEtiqueta(_mesVisto) }))}
      <div style="margin-top:10px;"><button type="button" class="tecla" data-commissions-prev="${_ant}" onclick="cambiarMesComisiones('${_ant}')" style="font-size:16px;min-height:44px;">${escHtml(window.tf("comm.byProductSeeMonth", { mes: _ocMesEtiqueta(_ant) }))}</button></div></div></section>`;
  }
  // JFC 2026-09-23: totales del mes arriba, sumados de las mismas tarjetas por producto.
  const tot = prods.reduce((a, d) => ({ bruto: a.bruto + d.bruto, socio: a.socio + d.socio, casa: a.casa + d.casa, pend: a.pend + d.pendSocio }), { bruto: 0, socio: 0, casa: 0, pend: 0 });
  _ocComMonthDetail = { mes:cuadre && cuadre.mes || _ocMesComisiones, products:prods, totals:{sales:tot.bruto, people:tot.socio, house:tot.casa, due:cuadre && cuadre.porPagar != null ? cuadre.porPagar : tot.pend} };
  const keys = ["sales","people","house","due"]; let tileIndex = 0;
  const esTotals = !!(typeof window !== "undefined" && window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
  const tile = (label, val, color) => `<button type="button" data-comm-total="${keys[tileIndex]}" onclick="abrirDesgloseMesComisiones('${keys[tileIndex++]}')" class="tag-card ventana-estado" style="padding:10px 12px;margin:0;text-align:left;width:100%;font-family:inherit;box-shadow:none;cursor:pointer;">
      <div class="rotulo">${label}</div>
      <div class="cifra" style="color:${color};">${fmtMoney(val)}</div></button>`;
  const _conCom = (d) => d.unid > 0 || d.socio > 0 || d.pendSocio > 0 || (d.candidatas || []).length > 0;
  const visibles = zeroOnly ? prods.filter(d=>!zeroOnly.has(String(d.productoId||d.producto))||d.socio!==0||d.pendSocio!==0||d.casaEnAsociado||d.revisarDir||(d.candidatas||[]).length||(d.moneyReview||[]).length) : prods;
  const _con = visibles.filter(_conCom), _sin = visibles.filter((d) => !_conCom(d));
  return _secc + `<h4 class="seccion" style="font-size:14px;margin:0 0 8px;">${_ocMesComisiones ? escHtml(_ocMesEtiqueta(_ocMesComisiones)) : t("comm.totalsHeading")}</h4>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:18px;">
      ${tile(t("comm.q.withCommission"), tot.bruto, "var(--ink)")}${tile(esTotals ? t("shelves.split.associateTakes") : "Associates take", tot.socio, "var(--ink)")}
      ${tile(t("shelves.split.houseKeeps"), tot.casa, "#006B3C")}${(() => { /* Por pagar incluye devoluciones pendientes de descontar (mismo numero que las tarjetas). */ const pp = cuadre && cuadre.porPagar != null ? cuadre.porPagar : tot.pend; return tile(esTotals ? "Por pagar" : "Still to pay", pp, pp > 0 ? "#C0392B" : "#006B3C"); })()}
    </div>` + cuadreMesHtml(cuadre) + apertura + _con.map(_tarjetaProd).join("")
    + (_sin.length ? `<details id="comm-sin-comision" style="margin-top:14px;"><summary style="cursor:pointer;min-height:44px;display:flex;align-items:center;font-size:16px;font-weight:700;color:var(--ink);">${t("comm.noCommissionGroup").replace("{n}", _sin.length)}</summary>
      ${_sin.map(_tarjetaProd).join("")}</details>` : "") + `</section>`;
  function _tarjetaProd(d) { return `
    <div class="tag-card" data-comm-product-card role="button" tabindex="0" data-ui="commissions.product-card" data-product-id="${escHtml(d.productoId || "")}" aria-label="${escHtml(d.producto)}" data-search="${escHtml([d.producto,d.sku,...d.perchas,...d.asociados].join(" "))}" style="text-align:left;margin-bottom:10px;padding:14px 16px;cursor:pointer;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:16px;">${escHtml(d.producto)}${d.sku ? ` <span style="font-weight:400;font-size:13px;color:var(--ink-soft);">${escHtml(d.sku)}</span>` : ""}</strong>
        ${d.socio > 0 || d.casaEnAsociado > 0 ? `<span class="badge-estado ${d.moneyReview && d.moneyReview.length ? "rojo" : d.pendSocio > 0 ? "rojo" : d.casaEnAsociado > 0 ? "amarillo" : "verde"}">${d.moneyReview && d.moneyReview.length ? (window.OCI18n && window.OCI18n.getLang()==='es' ? 'revisar pagos' : 'review payments') : d.casaEnAsociado > 0 ? (window.OCI18n && window.OCI18n.getLang()==='es' ? 'parte de la casa sin conciliar' : 'house share unverified') : d.pendSocio > 0 ? "pending" : "paid"}</span>` : ""}
      </div>
      <div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">Rack: ${escHtml([...d.perchas].join(", ") || "-")}${d.asociados.size ? ` · Associate: <strong>${escHtml([...d.asociados].join(", "))}</strong>` : ""}</div>
      <div class="stats">
        <div><div class="rotulo">${t("comm.productTotal")}</div><div class="cifra">${fmtMoney(d.total)} <small>${d.totalUnid}u</small></div></div>
        ${d.unid ? `<div><div class="rotulo">Sold with commission</div><div class="cifra">${fmtMoney(d.bruto)} <small>${d.unid}u</small></div></div>
        <div><div class="rotulo">Associate takes</div><div class="cifra">${fmtMoney(d.socio)}</div></div>
        <div><div class="rotulo">House keeps</div><div class="cifra">${fmtMoney(d.casa)}</div></div>` : ""}
        ${d.casaEnAsociado > 0 ? `<div><div class="rotulo" style="color:#006B3C;">${t("flecha.casaEnAsociado")}</div><div class="cifra" style="color:#006B3C;">${fmtMoney(d.casaEnAsociado)}</div></div>` : ""}
        ${d.pendSocio > 0 ? `<div><div class="rotulo" style="color:var(--rust-deep,#C05000);">Still to pay</div><div class="cifra" style="color:var(--rust-deep,#C05000);">${fmtMoney(d.pendSocio)}</div></div>` : ""}
        ${d.counterUnid ? `<div><div class="rotulo"><em>${t("comm.productHouse")}</em></div><div class="cifra">${fmtMoney(d.counterMonto)} <small>${d.counterUnid}u</small></div></div>` : ""}
        ${d.propiasUnid ? `<div><div class="rotulo">${t("comm.productOwn")}</div><div class="cifra">${fmtMoney(d.propiasMonto)} <small>${d.propiasUnid}u</small></div></div>` : ""}
      </div>
      ${/* JFC 2026-10-09: product payment must stay scoped to this product.
         The existing sheet chooses person/rack and sends exact sale sourceIds. */
        (d.pendSocio > 0 && !(d.moneyReview && d.moneyReview.length) && d.productoId) ? `<div style="margin-top:10px;"><button type="button" class="ir"
          data-comm-pay-from-product="${escHtml([...d.ubicacionIds][0] || '')}" data-comm-pay-product="${escHtml(d.productoId)}"
          style="min-height:44px;font-size:16px;font-weight:700;margin:0;background:var(--rust-deep,#C05000);border-color:var(--rust-deep,#C05000);color:#fff;">${t("comm.recordPartial")}</button></div>` : ""}
      ${(d.unid > 0 && d.productoId) ? `<div data-comm-flecha style="margin-top:6px;">${flechaComisionHtml("", d.direccion, d.productoId, d.producto)}</div>` : ""}
      ${d.revisarDir ? `<div data-flecha-revisar style="margin-top:8px;border:2px solid #B0183E;padding:8px 10px;font-size:14px;font-weight:700;color:#B0183E;">${escHtml(t("flecha.ventaRevisar"))}: ${d.revisarDir}</div>` : ""}
      ${(d.moneyReview || []).map(f=>`<div data-product-money-review style="margin-top:10px;border:2px solid #B0183E;padding:10px;font-size:14px;color:#19354B;">${escHtml(f.ubicacion)}: ${(f.payoutBalances || []).filter(p=>Number(p.overpaid)>0).map(p=>`${window.OCI18n && window.OCI18n.getLang()==='es' ? 'Exceso pagado' : 'Overpaid'}: ${fmtMoney(p.overpaid)} · ${window.OCI18n && window.OCI18n.getLang()==='es' ? 'Pagado registrado' : 'Recorded paid'}: ${fmtMoney(p.paid)}`).join(' · ')}${(f.paymentConflicts || []).map(c=>`<div>${c.records.map(p=>fmtMoney(Number(p.amountCents)/100)).join(' / ')}</div>`).join('')}</div>`).join('')}
      ${(d.candidatas || []).length ? `<details style="margin-top:8px;"><summary style="cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--azul-medio,#2c4a68);font-size:14px;">${window.tf("comm.reviewSales",{n:d.candidatas.length})}</summary>
        <p style="font-size:13px;color:var(--ink-soft);">${t("comm.reviewNote")}</p>
        ${(d.candidatas || []).map(v => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid #D7E0E8;font-size:14px;">
          <span>${escHtml(String(v.fecha).slice(0,10))} · ${v.cantidad} × ${fmtMoney(v.precioUnit)} · ${escHtml(v.comisionistaNombreProducto || "")}</span>
          <button type="button" class="tecla" style="margin:0;min-height:40px;" data-review-commission="${escHtml(v.id)}" data-person="${escHtml(v.comisionistaIdProducto)}">${t("comm.reviewOne")}</button></div>`).join("")}</details>` : ""}
    </div>`; }
}

/* FICHA DE PRODUCTO (v454): toca una tarjeta de "By product / SKU" y ves quien vendio ese producto y cuanto
   gano cada persona en el mes que se esta viendo. Los numeros salen del libro de doble entrada
   (GET /api/ledger/producto/:id -> OCLedger.productSheet); aqui NO se suma dinero, solo se pinta.
   Reusa el overlay de editores (#oc-comision-overlay) y los flujos existentes: el pago es marcarComisionPagada
   (el mismo de la tarjeta de percha), el nombre abre abrirEditorComisionista, "Enviar estado" es
   enviarEstadoComisionista. Textos: SOLO claves/diccionario que ya existen (_ocMoneyDict, common.close, ...).
   OJO: el modal de pago (z-index 10000) queda DEBAJO de este overlay (10001): por eso se cierra la ficha antes de pagar. */
/* Read-only month breakdowns reuse the amounts already displayed by product
   and the canonical payout balances. They introduce no new deal or payment
   calculator; every row leads to the existing product/person/payment flow. */
let _ocComMonthDetail = null;
async function abrirDesgloseMesComisiones(kind) {
  const snap = _ocComMonthDetail;
  if (!snap || !["sales","people","house","due"].includes(kind)) return;
  const mx = _ocMoneyDict();
  const esDetail = !!(window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
  const labels = {sales:t("comm.q.withCommission"),people:esDetail ? t("shelves.split.associateTakes") : "Associates take",house:t("shelves.split.houseKeeps"),due:esDetail ? "Por pagar" : "Still to pay"};
  const overlay = document.getElementById("oc-comision-overlay"), caja = document.getElementById("oc-comision-caja");
  let rows = "";
  if (kind === "due" || kind === "people") {
    let racks;
    try { const r = await fetch(`${API}/liquidaciones?mes=${encodeURIComponent(snap.mes || "")}`); if (!r.ok) throw new Error(); racks = await r.json(); }
    catch (_) { await ocAlert(t("comm.reviewError")); return; }
    rows = racks.flatMap(f => (f.payoutBalances || []).filter(p => kind === "due" ? p.dueCents !== 0 : p.earned !== 0 || p.paid !== 0 || p.due !== 0).map(p => `<div data-comm-month-row style="padding:10px 0;border-bottom:1px solid var(--ink);">
      <button type="button" data-month-person="${escHtml(p.payeeId || "")}" style="font:inherit;font-size:14px;font-weight:700;text-transform:none;letter-spacing:normal;box-shadow:none;background:transparent;border:0;padding:0;text-align:left;">${escHtml(p.nombre)}</button>
      <div style="font-size:13px;color:var(--ink);margin:4px 0;">${escHtml(f.ubicacion)} · ${mx.earned} ${fmtMoney(p.earned)} · ${mx.paid} ${fmtMoney(p.paid)} · ${mx.due} ${fmtMoney(p.due)}</div>
      ${p.dueCents > 0 && p.payeeId && !f.needsReview ? `<button type="button" class="tecla" data-month-pay="${escHtml(p.payeeId)}" data-rack="${escHtml(f.ubicacionId)}" data-name="${escHtml(p.nombre)}" data-due="${p.due}" style="font-size:14px;margin:4px 0;">${mx.pay(fmtMoney(p.due))}</button>` : ""}
    </div>`)).join("");
  } else {
    const field = {sales:"bruto",people:"socio",house:"casa"}[kind];
    rows = snap.products.filter(d => d.unid > 0 || Number(d[field]) !== 0 || d.pendSocio > 0).map(d => `<button type="button" data-comm-month-row data-month-product="${escHtml(d.productoId || "")}" style="display:block;width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--ink);border-radius:0;box-shadow:none;padding:10px 0;font:inherit;text-transform:none;letter-spacing:normal;">
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:14px;font-weight:700;"><span>${escHtml(d.producto)}${d.sku ? " · " + escHtml(d.sku) : ""}</span><span>${fmtMoney(d[field])}</span></div>
      <div style="font-size:13px;color:var(--ink);margin-top:4px;">${d.unid}u · ${escHtml([...d.perchas].join(", "))}${kind === "people" ? " · " + escHtml([...d.asociados].join(", ")) : ""}</div>
    </button>`).join("");
  }
  caja.innerHTML = `<div class="tag-card" role="dialog" aria-modal="true" data-ui="commissions.month-sheet" aria-label="${labels[kind]}" style="padding:14px 16px;background:var(--blanco-calido);color:var(--ink);text-align:left;">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:start;"><div><strong style="font-size:16px;">${labels[kind]} · ${fmtMoney(snap.totals[kind])}</strong><div style="font-size:13px;margin-top:4px;">${escHtml(_ocMesEtiqueta(snap.mes || new Date().toISOString().slice(0,7)))}</div></div>
    <button type="button" class="tecla" data-comm-month-close aria-label="${t("common.close")}" style="font-size:14px;margin:0;">✕</button></div>
    ${rows || `<p style="font-size:14px;margin:10px 0;">${mx.noPayments}</p>`}
    <button type="button" class="tecla" data-comm-month-close style="font-size:14px;margin:12px 0 0;">${t("common.close")}</button></div>`;
  overlay.style.display = "flex"; _ocFichaRegistrar();
  caja.querySelectorAll("[data-comm-month-close]").forEach(b => b.addEventListener("click",cerrarFichaProducto));
  caja.querySelectorAll("[data-month-product]").forEach(b => b.addEventListener("click",() => abrirFichaProducto(b.dataset.monthProduct)));
  caja.querySelectorAll("[data-month-person]").forEach(b => b.addEventListener("click",() => { if (b.dataset.monthPerson) abrirEditorComisionista(b.dataset.monthPerson); }));
  caja.querySelectorAll("[data-month-pay]").forEach(b => b.addEventListener("click",() => { cerrarFichaProducto(); marcarComisionPagada(b.dataset.rack,b.dataset.name,Number(b.dataset.due),b.dataset.monthPay,{mes:snap.mes}); }));
  caja.querySelector("[data-comm-month-close]").focus();
}
function _ocFichaCentavos(c){ return fmtMoney((Number(c) || 0) / 100); }
function cerrarFichaProducto(){ cerrarEditorComision(); }
/* C242 (JFC 23 nov 2026, eligio «Pagar tambien en todas las fechas (Recomendado)»): Record payment vuelve a cada producto y
   percha en la vista de todas las fechas. Un solo camino de pago (el mismo boton de la ficha, mismos sourceIds); el pago se
   registra en el mes en curso, como en la ficha de siempre. Meses anteriores: «Settle this month» en la vista por periodo. */
/* C243: oldest month first (standard for commissions/payables): the month of the OLDEST unpaid sale of this product or
   rack, from the same full-history read the view already holds; null = current month (the ficha's usual default). */
function _ocMesesConVentasSinLiquidar(campo, id){
  const ventas = Array.isArray(window._ocComHistorySales) ? window._ocComHistorySales : [], meses = new Set();
  ventas.forEach(v => {
    if (!v || v.anulada || v.cancelled || v.borrado || v.direccionComision === "asociadoPaga") return;
    if (String(v[campo]) !== String(id) || v.liquidada || !(Number(v.comisionAsociado) > 0)) return;
    const m = String(v.mes || String(v.fecha || "").slice(0, 7));
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) meses.add(m);
  });
  return [...meses].sort().slice(0, 12); // oldest first; shortcut: at most 12 months probed per tap
}
var _ocPayProbeSeq = 0;
/* C243 (JFC 23 nov 2026: «El boton elige el mes mas antiguo en que la ficha si tiene algo para pagar. Si ese mes no tiene,
   prueba el siguiente»). Each candidate month is opened with the SAME ficha; the first one with a pay button wins.
   No month with a pay button -> the ficha of the current month stays open (its usual default). */
async function pagarComisionDesdeProducto(productoId){
  const seq = ++_ocPayProbeSeq;
  const meses = _ocMesComisiones ? [null] : _ocMesesConVentasSinLiquidar("productoId", productoId).concat([null]);
  let pagos = [];
  for (const m of meses) {
    if (seq !== _ocPayProbeSeq) return;
    await abrirFichaProducto(productoId, m);
    if (seq !== _ocPayProbeSeq) return;
    const caja = document.getElementById("oc-comision-caja");
    pagos = caja ? [...caja.querySelectorAll("[data-ficha-pay]")] : [];
    if (pagos.length) break;
  }
  if (seq !== _ocPayProbeSeq) return;
  if (pagos.length === 1) pagos[0].click();
  else if (pagos[0]) { pagos[0].scrollIntoView({ block: "center" }); pagos[0].focus(); }
}
/* C243: rack/event Record payment in All dates: first month (oldest first) whose By rack view has a pay button for THIS
   rack; it is pressed directly when there is exactly one. Otherwise the current month opens on By rack. */
async function pagarComisionPorPercha(rackId){
  const seq = ++_ocPayProbeSeq;
  const id = String(rackId || "");
  const meses = id && id.indexOf("__") !== 0 ? _ocMesesConVentasSinLiquidar("ubicacionId", id) : [];
  const abrirMes = async (m) => { window._ocMesAuto = null; window._ocMesAutoHecho = true; window._ocComHistoryGroup = "mes"; _ocMesComisiones = m; window._ocVistaComisiones = "rack"; await cargarComisiones(); try { cambiarVistaComisiones("rack"); } catch (_) {} };
  for (const m of meses) {
    if (seq !== _ocPayProbeSeq) return;
    await abrirMes(m);
    if (seq !== _ocPayProbeSeq) return;
    const botones = [...document.querySelectorAll('[data-comm-pay-person]')].filter(b => String(b.dataset.payRack) === id);
    if (botones.length === 1) { botones[0].click(); return; }
    if (botones.length) { botones[0].scrollIntoView({ block: "center" }); botones[0].focus(); return; }
  }
  if (seq !== _ocPayProbeSeq) return;
  let mes = "";
  try { const l = await (await fetch(`${API}/liquidaciones/meses`)).json(); const a = Array.isArray(l) && l.find(x => x && x.actual); if (a) mes = String(a.mes || ""); } catch (_) {}
  if (seq !== _ocPayProbeSeq) return;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) { const d = new Date(); mes = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
  await abrirMes(mes);
}
async function abrirFichaProducto(productoId, mesPago){
  if (!productoId) return;
  const overlay = document.getElementById("oc-comision-overlay");
  const caja = document.getElementById("oc-comision-caja");
  let h;
  try {
    const r = await fetch(`${API}/ledger/producto/${encodeURIComponent(productoId)}?mes=${encodeURIComponent(mesPago || _ocMesComisiones || "")}`);
    h = await r.json();
    if (!r.ok) throw new Error(h && h.error);
  } catch (_) { await ocAlert(t("comm.reviewError")); return; }
  const mx = _ocMoneyDict();
  _ocFichaRegistrar();
  const mesTxt = _ocMesEtiqueta(h.mes);
  const racks = (h.locationNames || []).map(x => x.nombre).join(", ");
  /* Mismas clases y colores que la tarjeta de persona de By rack: .stats (rejilla) + .rotulo + .cifra. */
  const cols = (e, p, d) => `<div class="stats" style="margin-top:10px;">
      <div><div class="rotulo">${mx.earned}</div><div class="cifra">${_ocFichaCentavos(e)}</div></div>
      <div><div class="rotulo">${mx.paid}</div><div class="cifra">${_ocFichaCentavos(p)}</div></div>
      <div><div class="rotulo">${mx.due}</div><div class="cifra" style="color:${d > 0 ? "var(--rust-deep,#C05000)" : "var(--dinero-verde-dk,#008a54)"};">${_ocFichaCentavos(d)}</div></div></div>`;
  const filas = (h.people || []).map(p => {
    const name = p.name || p.personId;
    /* Pago SOLO de este producto: se agrupan las ventas de la persona por percha; cada percha con saldo > 0 trae su boton.
       El monto es la suma del Still due de esas ventas y se manda la lista de ventas (sourceIds) al pago existente. */
    const porRack = new Map();
    (p.bySale || []).forEach(x => { const g = porRack.get(x.locationId) || { due: 0, ids: [] }; g.due += x.dueCents; if (x.dueCents > 0) g.ids.push(x.saleId); porRack.set(x.locationId, g); });
    const pagos = h.needsReview ? [] : [...porRack.entries()].filter(([, g]) => g.due > 0 && g.ids.length);
    return `<div data-ficha-person="${escHtml(p.personId)}" style="padding:14px 0;border-top:1px solid #D7E0E8;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div style="min-width:0;"><strong style="font-family:var(--font-display);font-size:16px;">${escHtml(name)}</strong> <small style="font-size:13px;font-weight:400;">${p.units}u</small></div>
        <button type="button" class="tecla" data-ficha-edit="${escHtml(p.personId)}" style="min-height:44px;font-size:14px;margin:0;">${mx.edit}</button>
      </div>
      ${cols(p.earnedCents, p.paidCents, p.dueCents)}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:stretch;margin-top:10px;">
        ${pagos.map(([rid, g]) => `<button type="button" class="ir" data-ficha-pay="${escHtml(p.personId)}" data-pay-rack="${escHtml(rid)}" data-pay-name="${escHtml(name)}" data-pay-due="${g.due / 100}" data-pay-sales="${escHtml(g.ids.join(","))}"
          style="min-height:44px;font-size:16px;font-weight:700;margin:0;background:var(--rust-deep,#C05000);border-color:var(--rust-deep,#C05000);color:#fff;">${mx.pay(fmtMoney(g.due / 100))}${pagos.length > 1 ? " · " + escHtml(((h.locationNames || []).find(x => x.id === rid) || {}).nombre || "") : ""}</button>`).join("")}
        <button type="button" class="tecla" data-ficha-statement="${escHtml(p.personId)}" data-est-u="${escHtml((h.locations || [])[0] || "")}" style="min-height:44px;font-size:14px;margin:0;">${mx.statement}</button>
      </div></div>`;
  }).join("");
  caja.innerHTML = `<div class="tag-card" data-ui="commissions.product-sheet" role="dialog" aria-modal="true" aria-label="${escHtml(h.nombre)}" style="text-align:left;background:var(--blanco-calido,#fbf5e8);padding:14px 16px;">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
      <div style="min-width:0;"><strong style="font-size:16px;">${escHtml(h.nombre)}${h.sku ? ` <span style="font-weight:400;font-size:13px;color:var(--ink-soft);">${escHtml(h.sku)}</span>` : ""}</strong>
        <div data-ficha-period style="font-size:13px;color:var(--ink-soft);margin-top:4px;">${escHtml(mesTxt)}</div></div>
      <button type="button" class="tecla" data-ficha-close aria-label="${t("common.close")}" style="min-height:44px;min-width:44px;margin:0;font-size:14px;">✕</button>
    </div>
    <div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">${t("comm.productTotal")}: <strong style="font-variant-numeric:tabular-nums;">${_ocFichaCentavos(h.grossCents)}</strong> <small style="font-size:13px;">${h.units}u</small></div>
    ${h.returnsCents > 0 ? `<div data-ficha-returns style="font-size:13px;color:var(--ink-soft);">${t("comm.productReturns")}: <strong style="font-variant-numeric:tabular-nums;">${_ocFichaCentavos(h.returnsCents)}</strong></div>` : ""}
    <div style="font-size:13px;color:#19354B;margin-bottom:6px;">${t("artist.rack")}: ${escHtml(racks || "-")}</div>
    ${h.needsReview ? `<div data-ficha-money-review style="color:#19354B;border:2px solid #B0183E;padding:10px;margin:10px 0;border-radius:8px;font-size:16px;"><strong>${window.OCI18n && window.OCI18n.getLang()==='es' ? 'Revisar pagos registrados antes de volver a pagar.' : 'Review recorded payments before making another payment.'}</strong>${(h.paymentConflicts || []).map(c=>`<div>${c.records.map(p=>_ocFichaCentavos(p.amountCents)).join(' / ')}</div>`).join('')}</div>` : ''}
    ${filas ? filas + `<div data-ficha-totals style="padding:14px 0;border-top:2px solid var(--ink);margin-top:2px;"><div style="font-family:var(--font-display);font-size:16px;font-weight:700;margin-bottom:4px;">${t("guests.total")}</div>${cols(h.totals.earnedCents, h.totals.paidCents, h.totals.dueCents)}</div>`
      : `<p data-ficha-empty style="font-size:16px;color:var(--ink);">${escHtml(window.tf("comm.byProductEmptyMonth", { mes: mesTxt }))}</p>`}
    <button type="button" class="tecla" data-ficha-close style="min-height:44px;margin:12px 0 0;font-size:14px;">${t("common.close")}</button>
  </div>`;
  overlay.style.display = "flex";
  caja.querySelectorAll("[data-ficha-close]").forEach(b => b.addEventListener("click", cerrarFichaProducto));
  caja.querySelectorAll("[data-ficha-edit]").forEach(b => b.addEventListener("click", () => abrirEditorComisionista(b.dataset.fichaEdit)));
  caja.querySelectorAll("[data-ficha-statement]").forEach(b => b.addEventListener("click", () => enviarEstadoComisionista(b.dataset.estU, b.dataset.fichaStatement)));
  caja.querySelectorAll("[data-ficha-pay]").forEach(b => b.addEventListener("click", () => {
    cerrarFichaProducto();
    marcarComisionPagada(b.dataset.payRack, b.dataset.payName, Number(b.dataset.payDue), b.dataset.fichaPay, { sourceIds: b.dataset.paySales.split(","), producto: h.nombre, mes: h.mes || undefined }); // C243: pay in the sheet's own month
  }));
  const x = caja.querySelector("[data-ficha-close]"); if (x) x.focus();
}
/* Escape y toque fuera cierran la ficha (se registra una sola vez; solo actua si la ficha esta abierta). */
function _ocFichaRegistrar() {
  if (window._ocFichaListeners) return;
  window._ocFichaListeners = true;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.querySelector('[data-ui="commissions.product-sheet"], [data-ui="commissions.month-sheet"]')) cerrarFichaProducto();
  });
  document.addEventListener("click", (e) => {
    if (e.target && e.target.id === "oc-comision-overlay" && document.querySelector('[data-ui="commissions.product-sheet"], [data-ui="commissions.month-sheet"]')) cerrarFichaProducto();
  });
}

async function revisarComisionVenta(ventaId, promotoraId){
  try {
    const endpoint = `${API}/ventas/${encodeURIComponent(ventaId)}/asignar-comision`;
    const previewRes = await fetch(endpoint, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({promotoraId,preview:true}) });
    const preview = await previewRes.json();
    if (!previewRes.ok) { await ocAlert(preview.error || t("comm.reviewError")); return; }
    const split = preview.split;
    const confirmar = await ocConfirm(window.tf("comm.reviewConfirm", { name:preview.nombre, amount:fmtMoney(split.montoComisionSocio), house:fmtMoney(split.montoNetoDueno) }));
    if (!confirmar) return;
    const motivo = (await ocPrompt(t("comm.reviewReason"), "") || "").trim();
    if (!motivo) return;
    const res = await fetch(endpoint, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({promotoraId,motivo,quien:window._usuarioActual?.nombre || "owner"}) });
    const body = await res.json();
    if (!res.ok) { await ocAlert(body.error || t("comm.reviewError")); return; }
    await cargarComisiones();
  } catch (_) { await ocAlert(t("comm.reviewError")); }
}
// One accepted view per request generation: older October responses may not
// repaint a newer November selection or erase it with a stale network error.
// UI-only ordering guard: never changes any sale, payment or shared data.
let _ocComisionesSolicitud = 0;
// C182: old Commissions card vocabulary, all-history data, no mandatory period.
// The existing verified economic projector remains the ONLY arithmetic source.
/* C247: cumulative filters of the all-dates view (same module and rules as the dashboard). Checkbox lists, several at once. */
function _ocComFiltroOpcionesHtml(k,fac,sel){
  return (fac[k]||[]).map(o=>'<label style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:14px;color:#0F1923;"><input type="checkbox" value="'+escHtml(o.id)+'"'+(sel.indexOf(o.id)>=0?' checked':'')
    +' onchange="ocComFiltroCambiar(\''+k+'\',this.value,this.checked)"> '+escHtml(o.name)+'</label>').join("");
}
function ocComFiltroToggle(k,el){
  (window._ocComFiltrosAbiertos=window._ocComFiltrosAbiertos||{})[k]=!!(el&&el.open);
  if(!el||!el.open)return;
  const body=el.querySelector('[data-com-filtro-body]');
  if(!body||body.dataset.rendered==='1')return;
  const ctx=window._ocComFiltrosCtx,H=window.OCCommissionHistory;
  if(!ctx||!H||!H.facets)return;
  if(!ctx.fac)ctx.fac=H.facets({sales:ctx.ventas,from:ctx.from,to:ctx.to,lang:ctx.lang});
  const sel=(ctx.filtros&&ctx.filtros[k])||[];
  body.innerHTML=_ocComFiltroOpcionesHtml(k,ctx.fac,sel);
  body.dataset.rendered='1';
}
function filtrosComisionesHtml(ventas,f){
  const es=document.documentElement.lang==="es",H=window.OCCommissionHistory;
  if(!H||!H.facets)return "";
  const nombres={comisionista:es?"Comisionista":"Associate",producto:es?"Producto":"Product",percha:es?"Percha / evento":"Rack / event",cliente:es?"Cliente":"Customer"};
  const abiertos=window._ocComFiltrosAbiertos||{};let hay=!!(f.from||f.to);
  const algunoAbierto=Object.keys(nombres).some(k=>!!abiertos[k]);
  const fac=algunoAbierto?H.facets({sales:ventas,from:f.from,to:f.to,lang:es?"es":"en"}):null;
  window._ocComFiltrosCtx={ventas,from:f.from,to:f.to,lang:es?"es":"en",filtros:f.filtros||{},fac};
  const listas=Object.keys(nombres).map(k=>{
    const sel=(f.filtros&&f.filtros[k])||[];if(sel.length)hay=true;
    const abierto=!!abiertos[k];
    return '<details data-com-filtro-lista="'+k+'"'+(abierto?' open':'')+' ontoggle="ocComFiltroToggle(\''+k+'\',this)" style="min-width:150px;">'
      +'<summary style="min-height:44px;cursor:pointer;font-size:14px;font-weight:700;color:#0F1923;">'+nombres[k]+(sel.length?' ('+sel.length+')':'')+'</summary>'
      +'<div data-com-filtro-body="'+k+'"'+(abierto?' data-rendered="1"':'')+' style="max-height:220px;overflow:auto;padding:4px 0;">'
      +(abierto?_ocComFiltroOpcionesHtml(k,fac,sel):"")
      +'</div></details>';}).join("");
  const inp='min-height:44px;padding:7px;border:1px solid #19354B;border-radius:6px;background:#fff;color:#0F1923;font:inherit;';
  return '<div class="tag-card" data-com-filtros style="text-align:left;padding:10px 14px;margin:0 0 12px;">'
    +'<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:6px;">'
    +'<label style="font-size:14px;">'+(es?"Desde":"From")+'<br><input type="date" value="'+escHtml(f.from)+'" onchange="ocComFechaCambiar(\'desde\',this.value)" style="'+inp+'"></label>'
    +'<label style="font-size:14px;">'+(es?"Hasta":"To")+'<br><input type="date" value="'+escHtml(f.to)+'" onchange="ocComFechaCambiar(\'hasta\',this.value)" style="'+inp+'"></label>'
    +(hay?'<button type="button" class="tecla" onclick="ocComFiltrosLimpiar()" style="min-height:44px;margin:0;">'+(es?"Quitar filtros":"Clear filters")+'</button>':"")
    +'</div><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-start;">'+listas+'</div></div>';
}
function _ocComRepintarFiltros(){
  const sales=window._ocComHistorySales,cont=document.getElementById("listaComisiones");
  if(_ocMesComisiones||!Array.isArray(sales)||!cont)return;
  const esPerson=window._ocVistaComisiones==="person"&&window.F123CommissionsByPerson&&typeof window.F123CommissionsByPerson.refresh==="function";
  const actions='<button type="button" class="tecla" onclick="exportarComisionesTotalCSV()" style="min-height:44px;">⤓ CSV</button>';
  cont.innerHTML=barraComisionesHtml([],actions)+resumenComisionesGlobalHtml(sales);
  if(esPerson)window.F123CommissionsByPerson.refresh();
}
function ocComFiltroCambiar(k,v,on){
  const f=window._ocComFiltros=window._ocComFiltros||{comisionista:[],producto:[],percha:[],cliente:[]},a=f[k]||(f[k]=[]),i=a.indexOf(v);
  if(on&&i<0)a.push(v);else if(!on&&i>=0)a.splice(i,1);
  _ocComRepintarFiltros();
}
function ocComFechaCambiar(cual,v){
  if(cual==="desde")window._ocComDesde=/^\d{4}-\d{2}-\d{2}$/.test(v)?v:"";else window._ocComHasta=/^\d{4}-\d{2}-\d{2}$/.test(v)?v:"";
  _ocComRepintarFiltros();
}
function ocComFiltrosLimpiar(){window._ocComFiltros={comisionista:[],producto:[],percha:[],cliente:[]};window._ocComDesde="";window._ocComHasta="";_ocComRepintarFiltros();}
function resumenComisionesGlobalHtml(sales){
  // Same Commissions visual components as before: tag-card, stats, rotulo, cifra.
  // Only the view changes; the source spans every sale, with no implicit month.
  const es=document.documentElement.lang==="es";
  const group=["total","producto","percha","cliente","comisionista","mes"].includes(window._ocComHistoryGroup)
    ?window._ocComHistoryGroup:"producto";
  /* C247 (JFC 23 nov 2026, Belen: «los filtros deben poder sumarse», en ambos lugares): date range + associate + product + rack + customer
     narrow the SAME sales (AND between filters, OR inside one). The list is filtered once and feeds tiles, groups and meta. */
  const _fil=window._ocComFiltros||{},_ftxt={from:window._ocComDesde||"",to:window._ocComHasta||"",filtros:_fil};
  const _ventasTodas=sales;
  const _yaFiltrado=window._ocComVentasFiltradas===sales;
  sales=_yaFiltrado?sales:window.OCCommissionHistory.filterSales({sales:_ventasTodas,..._ftxt});
  const _filtrosCard=(!window._ocComOmitirFiltros&&typeof filtrosComisionesHtml==="function")?filtrosComisionesHtml(_ventasTodas,_ftxt):""; // typeof: tests load this function alone
  const projected=window.OCCommissionHistory.project({sales:sales,group:group,lang:es?"es":"en"});
  const view={...projected,groups:window.OCCommissionHistory.visibleCommissionGroups(projected,sales)};
  const totals=view.totals;
  const note=detail=>'<small style="display:block;font:500 13px/1.4 system-ui;color:var(--ink-soft);">'+detail+'</small>';
  const money=(v,unknown,count)=>window.OCCommissionHistory.amountText(v,unknown,count,es,fmtMoney,note);
  const tile=(name,value)=>'<div class="tag-card ventana-estado" style="padding:10px 12px;margin:0;text-align:left;box-shadow:none;">'
    +'<div class="rotulo">'+name+'</div>'
    +'<div class="cifra">'+value+'</div></div>';
  const titles={total:es?"Detalle de comisiones":"Commission details",
    producto:es?"Por producto":"By product",percha:es?"Por percha / evento":"By rack / event",
    cliente:es?"Por cliente":"By customer",comisionista:es?"Por comisionista":"By associate",
    mes:es?"Por período":"By period"};
  const warnings=window.OCCommissionHistory.reviewHtml(view,["dueno","admin"].includes(window.OCAuth?.rolActual?.()));
  const rich10=typeof flechaComisionHtml==="function";
  const metaByGroup=new Map(),saleById=new Map(),rankByPerson=new Map();
  if(rich10&&Array.isArray(sales)){
    sales.forEach(function(v){
      if(!v||typeof v!=="object"||v.anulada||v.cancelled||v.borrado)return;
      if(v.id!=null)saleById.set(String(v.id),v);
      let gid="";
      if(group==="total")gid="total";
      else if(group==="producto")gid=String(v.productoId||v.productoNombre||"");
      else if(group==="percha")gid=String(v.ubicacionId||v.ubicacionNombre||"");
      else if(group==="cliente")gid=String(v.clienteId||v.clienteNombre||"");
      else if(group==="comisionista")gid=String(v.promotoraId||v.asociadoNombre||"");
      else gid=String(v.fechaLocal||v.fecha||"").slice(0,7);
      if(gid){
        let m=metaByGroup.get(gid);
        if(!m){
          m={productoId:"",ubicacionId:"",promotoraId:"",sku:"",direccion:"casaPaga",
            perchas:new Set(),asociados:new Set(),clientes:new Set(),
            units:0,casaEnAsociadoCents:0,revisarDir:0,pendCents:0};
          metaByGroup.set(gid,m);
        }
        if(v.productoId&&!m.productoId)m.productoId=String(v.productoId);
        if(v.ubicacionId&&!m.ubicacionId)m.ubicacionId=String(v.ubicacionId);
        if(v.promotoraId&&!m.promotoraId)m.promotoraId=String(v.promotoraId);
        if(v.sku&&!m.sku)m.sku=String(v.sku);
        if(v.direccionProducto==="asociadoPaga"||v.direccionComision==="asociadoPaga")m.direccion="asociadoPaga";
        if(v.ubicacionNombre)m.perchas.add(String(v.ubicacionNombre));
        if(v.asociadoNombre)m.asociados.add(String(v.asociadoNombre));
        if(v.clienteNombre)m.clientes.add(String(v.clienteNombre));
        const cant=Number(v.cantidad)||1;
        m.units+=cant;
        const casa=v.netoCasa!=null&&Number.isFinite(Number(v.netoCasa))?Math.round(Number(v.netoCasa)*100):0;
        if(v.direccionComision==="asociadoPaga"){
          m.casaEnAsociadoCents+=casa;
          if(v.liquidada||v.comisionPagada)m.revisarDir++;
        }
        if(v.comisionPendiente!=null&&Number.isFinite(Number(v.comisionPendiente))){
          m.pendCents+=Math.round(Number(v.comisionPendiente)*100);
        }else if(!v.liquidada&&v.comisionAsociado!=null&&Number.isFinite(Number(v.comisionAsociado))){
          m.pendCents+=Math.round(Number(v.comisionAsociado)*100);
        }
      }
      const pid=v.promotoraId||v.asociadoNombre||"",pnom=v.asociadoNombre||"",com=Number(v.comisionAsociado)||0;
      if(pid&&pnom&&com>0){
        let r=rankByPerson.get(pid);
        if(!r){r={id:String(v.promotoraId||pid),nombre:String(pnom),ventasBrutas:0,ventasCount:0,comision:0,ultima:"",porSku:{}};rankByPerson.set(pid,r);}
        const cant=Number(v.cantidad)||1,bruto=(Number(v.precioUnit)||0)*cant;
        r.ventasBrutas+=bruto;r.comision+=com;r.ventasCount+=cant;
        const f=String(v.fecha||v.fechaLocal||"");
        if(f>r.ultima)r.ultima=f;
        const sk=String(v.sku||v.productoNombre||v.productoId||"");
        if(sk)r.porSku[sk]=(r.porSku[sk]||0)+cant;
      }
    });
  }
  window._ocComHistorySaleById=saleById;
  const byGroup=new Map();
  window.OCCommissionHistory.visibleCommissionRows(view,sales).forEach(function(v){
    let entries=byGroup.get(v.group);
    if(!entries){entries=[];byGroup.set(v.group,entries);}
    entries.push(v);
  });
  window._ocComHistoryRowsPorGrupo=byGroup;
  window._ocComGroupState=window._ocComGroupState||{};
  const currentBatchSize=60;
  const currentMounted=Math.min(view.groups.length,currentBatchSize);
  function _renderCardsSlice(sliceGroups){
    return sliceGroups.map(function(g){
      const associated=group==="comisionista";
      const isRaw=group==="total";
      // Conflicting receipt copies are excluded from groups, but still affect the overall subtotal.
      const amounts=isRaw?totals:g;
      const receiptCount=amounts.count+(amounts.conflicts||0);
      const m=rich10?metaByGroup.get(g.id):null;
      const searchAttr=m?' data-search="'+escHtml([g.label,m.sku,...m.perchas,...m.asociados,...m.clientes].join(" "))+'"':"";
      const skuHtml=(m&&m.sku&&group==="producto")?' <span style="font-weight:400;font-size:13px;color:var(--ink-soft);">'+escHtml(m.sku)+'</span>':"";
      const badgeHtml=(m&&group==="producto"&&!g.unknownCommission&&(g.commission>0||m.casaEnAsociadoCents>0))
        ?'<span class="badge-estado '+(m.pendCents>0?"rojo":m.casaEnAsociadoCents>0?"amarillo":"verde")+'" style="margin-top:0;">'
          +(m.casaEnAsociadoCents>0?(es?"parte de la casa sin conciliar":"house share unverified"):m.pendCents>0?"pending":"paid")+'</span>':"";
      const editRackBtn=(m&&group==="percha"&&m.ubicacionId&&typeof abrirEditorComisionPercha==="function")
        ?'<button type="button" class="tecla" data-comm-edit-rack="'+escHtml(m.ubicacionId)+'" onclick="event.preventDefault();event.stopPropagation();abrirEditorComisionPercha(this.dataset.commEditRack)" style="min-height:40px;font-size:13px;margin:0;">'+(es?"✎ Editar trato de percha":"✎ Adjust shelf deal")+'</button>':"";
      const editAssocBtn=(m&&group==="comisionista"&&m.promotoraId&&typeof abrirEditorComisionista==="function")
        ?'<button type="button" class="tecla" data-abrir-promotora="'+escHtml(m.promotoraId)+'" onclick="event.preventDefault();event.stopPropagation();abrirEditorComisionista(this.dataset.abrirPromotora)" style="min-height:40px;font-size:13px;margin:0;">'+(es?"✎ Editar trato":"✎ Edit deal")+'</button>':"";
      const subHtml=m?(group==="producto"
        ?'<div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">Rack: '+escHtml([...m.perchas].join(", ")||"-")+(m.asociados.size?' · Associate: <strong>'+escHtml([...m.asociados].join(", "))+'</strong>':"")+'</div>'
        :group==="percha"&&m.asociados.size?'<div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">Associate: <strong>'+escHtml([...m.asociados].join(", "))+'</strong></div>'
        :group==="comisionista"&&m.perchas.size?'<div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">Rack: '+escHtml([...m.perchas].join(", "))+'</div>':""):"";
      const houseKeepsHtml=(rich10&&!associated&&!amounts.unknownGross&&!amounts.unknownCommission&&Number.isFinite(g.gross)&&Number.isFinite(g.commission)&&g.gross>0)
        ?'<div><div class="rotulo">'+(es?"La casa retiene":"House keeps")+'</div><div class="cifra">'+fmtMoney(Math.max(0,+(g.gross-g.commission).toFixed(2)))+'</div></div>':"";
      const heldHtml=(m&&m.casaEnAsociadoCents>0)
        ?'<div><div class="rotulo" style="color:#006B3C;">'+(typeof t==="function"?t("flecha.casaEnAsociado"):(es?"Parte de la casa en manos del asociado":"House share held by associate"))+'</div><div class="cifra" style="color:#006B3C;">'+fmtMoney(m.casaEnAsociadoCents/100)+'</div></div>':"";
      const pendHtml=(m&&m.pendCents>0)
        ?'<div><div class="rotulo" style="color:var(--rust-deep,#C05000);">'+(es?"Por pagar":"Still to pay")+'</div><div class="cifra" style="color:var(--rust-deep,#C05000);">'+fmtMoney(m.pendCents/100)+'</div></div>':"";
      const flechaHtml=(rich10&&group==="producto"&&m&&m.productoId)
        ?'<div data-comm-flecha style="margin-top:6px;" onclick="event.preventDefault();event.stopPropagation()">'+flechaComisionHtml("",m.direccion,m.productoId,g.label)+'</div>'
          +(m.revisarDir?'<div data-flecha-revisar style="margin-top:8px;border:2px solid #B0183E;padding:8px 10px;font-size:14px;font-weight:700;color:#B0183E;">'+escHtml(typeof t==="function"?t("flecha.ventaRevisar"):"Paid sales to review")+': '+m.revisarDir+'</div>':""):"";
      const sheetBtn=(rich10&&group==="producto"&&m&&m.productoId&&typeof abrirFichaProducto==="function")
        ? (m.pendCents > 0
          ? '<div style="margin-top:8px;" onclick="event.preventDefault();event.stopPropagation()"><button type="button" class="ir" data-comm-open-sheet="'+escHtml(m.productoId)+'" data-comm-pay-from-product="" data-comm-pay-product="'+escHtml(m.productoId)+'" onclick="event.preventDefault();event.stopPropagation();pagarComisionDesdeProducto(this.dataset.commPayProduct)" style="min-height:44px;font-size:14px;margin:0;">'+(es?"Registrar pago":"Record payment")+'</button></div>'
          : '<div style="margin-top:8px;" onclick="event.preventDefault();event.stopPropagation()"><button type="button" class="tecla" data-comm-open-sheet="'+escHtml(m.productoId)+'" onclick="event.preventDefault();event.stopPropagation();abrirFichaProducto(this.dataset.commOpenSheet)" style="min-height:44px;font-size:14px;margin:0;">'+(es?"Ver ficha de pagos":"See payment sheet")+'</button></div>')
        : "";
      // C242: racks/events also get Record payment in all dates when balance is due (opens the oldest unpaid month on By rack).
      const rackPayBtn=(group==="percha"&&m&&m.pendCents>0&&typeof cambiarMesComisiones==="function")
        ?'<div style="margin-top:8px;" onclick="event.preventDefault();event.stopPropagation()"><button type="button" class="ir" data-comm-pay-rack-history="'+escHtml(g.id)+'" onclick="event.preventDefault();event.stopPropagation();pagarComisionPorPercha(this.dataset.commPayRackHistory)" style="min-height:44px;font-size:14px;margin:0;">'+(es?"Registrar pago":"Record payment")+'</button></div>':"";
      const period=group==="mes"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(String(g.id))?
        '<button type="button" data-commissions-open-month="'+escHtml(g.id)+'" onclick="cambiarMesComisiones(this.dataset.commissionsOpenMonth)"'
          +' class="tecla" style="min-height:44px;padding:6px 10px;margin-top:6px;">'
          +(es?"Liquidar este mes":"Settle this month")+'</button>':"";
      const headHtml=(badgeHtml||editRackBtn||editAssocBtn)
        ?'<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;"><strong style="display:block;font-size:16px;color:var(--ink);">'+escHtml(g.label)+skuHtml+'</strong>'+badgeHtml+editRackBtn+editAssocBtn+'</div>'
        :'<strong style="display:block;font-size:16px;color:var(--ink);">'+escHtml(g.label)+skuHtml+'</strong>';
      const rawRows=isRaw?(byGroup.get(g.id)||[]):[];
      const rawBatch=isRaw?rawRows.slice(0,80):[];
      const rawHtml=isRaw?rawBatch.map(function(rv){return _ocFilaVentaRawHtml(rv,es,fmtMoney);}).join(""):"";
      const rawMoreHidden=!isRaw||rawBatch.length>=rawRows.length;
      return '<details data-comm-history-group data-comm-group="'+escHtml(g.id)+'"'+searchAttr+(isRaw?" open":"")+' ontoggle="if(this.open)mostrarDetalleComisiones(this,false)" class="tag-card" style="text-align:left;padding:12px 16px;margin:0 0 10px;">'
        +'<summary style="cursor:pointer;min-height:44px;">'
        +headHtml+subHtml
        +'<div class="stats" style="margin-top:8px;">'
        +(associated?'':'<div><div class="rotulo">'+(es?"Ventas brutas":"Gross sales")
          +'</div><div class="cifra">'+money(amounts.gross,amounts.unknownGross,receiptCount)+(m&&m.units?' <small>'+m.units+'u</small>':"")+'</div></div>')
        +'<div><div class="rotulo">'+(es?"Comisiones":"Commissions")+'</div><div class="cifra">'
          +money(amounts.commission,amounts.unknownCommission,receiptCount)+'</div></div>'+houseKeepsHtml+heldHtml+pendHtml+'</div>'
        +flechaHtml+sheetBtn+rackPayBtn
        +'<span style="display:inline-block;margin-top:6px;font-size:13px;color:var(--ink-soft);">'+g.count+' '+(es?"ventas":"sales")+'</span>'
        +'</summary><div data-comm-details data-loaded="'+(isRaw?rawBatch.length:0)+'" style="padding-top:8px;">'+rawHtml+'</div>'
        +'<button type="button" data-comm-history-more'+(rawMoreHidden?" hidden":"")+' onclick="event.stopPropagation();mostrarDetalleComisiones(this.closest(\'details\'),true)" class="tecla" style="min-height:44px;margin-top:8px;">'
        +(es?"Mostrar más ventas":"Show more sales")+'</button>'+period+'</details>';
    }).join("");
  }
  window._ocComGroupState[group]={
    view:view,
    metaByGroup:metaByGroup,
    total:view.groups.length,
    mounted:currentMounted,
    rowsByGroup:byGroup,
    renderSlice:_renderCardsSlice
  };
  window._ocComHistoryView=view;
  window._ocComHistoryMetaByGroup=metaByGroup;
  window._ocComGroupsTotal=view.groups.length;
  window._ocComBatchSize=currentBatchSize;
  window._ocComGroupsMounted=currentMounted;
  window._ocRenderCardsSlice=_renderCardsSlice;
  const cards=_renderCardsSlice(view.groups.slice(0,currentMounted));
  if(rich10&&typeof matrizComisionistasHtml==="function"&&typeof document.getElementById==="function"){
    const rankCont=document.getElementById("rankingComisiones"),listCont=document.getElementById("listaComisiones");
    if(rankCont&&rankCont!==listCont){
      const arr=[...rankByPerson.values()].map(function(r){
        const top=Object.entries(r.porSku).sort(function(a,b){return b[1]-a[1];})[0];
        const ts=Date.parse(r.ultima);
        return {id:r.id,nombre:r.nombre,ventasBrutas:+r.ventasBrutas.toFixed(2),ventasCount:r.ventasCount,
          comision:+r.comision.toFixed(2),diasSinVenta:Number.isFinite(ts)?Math.max(0,Math.floor((Date.now()-ts)/86400000)):null,
          topSku:top?{sku:top[0],unidades:top[1]}:null};
      }).sort(function(a,b){return b.ventasBrutas-a.ventasBrutas;});
      const rankHtml=rankingComisionistasPlegable(arr,es,(typeof t==="function"?t("comm.rankingHeading"):(es?"Ranking de comisionistas":"Associate ranking")),function(r,i){
        const dormido=(r.diasSinVenta!=null&&r.diasSinVenta>=7)?'<span class="badge-estado rojo" style="margin-left:8px;font-size:13px;">dormant '+r.diasSinVenta+'d</span>':"";
        const top=r.topSku?' · top SKU: '+escHtml(r.topSku.sku)+' ('+r.topSku.unidades+'u)':"";
        return '<div class="tag-card" style="display:flex;align-items:center;gap:12px;padding:12px 14px;margin-bottom:8px;"><span style="font-size:16px;font-weight:700;line-height:1;min-width:22px;">'+(i+1)+'.</span><div style="flex:1;"><strong>'+escHtml(r.nombre)+'</strong>'+dormido+'<div style="font-size:13px;color:var(--ink-soft);">'+r.ventasCount+' sold · gross '+fmtMoney(r.ventasBrutas)+top+'</div></div><strong style="color:#0B7A4B;font-size:16px;">'+fmtMoney(r.comision)+'</strong></div>';
      });
      rankCont.innerHTML=rankHtml+matrizComisionistasHtml(arr);
    }
  }
  const houseTotalTile=(rich10&&!totals.unknownGross&&!totals.unknownCommission&&Number.isFinite(totals.gross)&&Number.isFinite(totals.commission)&&totals.gross>0)
    ?tile(es?"La casa retiene":"House keeps",fmtMoney(Math.max(0,+(totals.gross-totals.commission).toFixed(2)))):"";
  const searchBar=rich10?'<input id="comm-product-search" type="search" aria-label="'+(es?"Buscar producto, SKU, percha o comisionista":"Search product, SKU, rack or associate")+'" placeholder="'+(es?"Buscar producto, SKU, percha o comisionista…":"Search product, SKU, rack or associate…")+'" autocomplete="off" oninput="if(typeof filtrarComisionesGlobal===\'function\')filtrarComisionesGlobal(this.value)" style="width:100%;max-width:460px;min-height:44px;margin:0 0 8px;padding:8px 12px;border:1px solid #9BAEBF;border-radius:8px;background:var(--paper,#fff);color:var(--ink);font:inherit;"><div id="comm-product-count" role="status" aria-live="polite" style="font-size:13px;color:var(--ink-soft);margin-bottom:10px;"></div>':"";
  const moreRemaining=view.groups.length-currentMounted;
  const moreBtn=moreRemaining>0?('<div id="comm-groups-more-wrap" data-comm-more-wrap style="text-align:center;margin:12px 0;">'
    +'<button type="button" id="btn-comm-more-groups" onclick="mostrarMasGruposComisiones(this,\''+group+'\')" class="tecla" style="min-height:44px;padding:8px 16px;font-size:14px;">'
    +(es?("Mostrar más ("+moreRemaining+" restantes)"):("Show more ("+moreRemaining+" remaining)"))+'</button></div>'):"";
  return '<section data-commissions-summary="all" data-commissions-current-view="'+group+'">'
    +_filtrosCard+warnings+'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 16px;">'
    +tile(es?"Total de comisiones":"Total commissions",money(totals.commission,totals.unknownCommission,totals.count+totals.conflicts))
    +tile(es?"Ventas brutas":"Gross sales",money(totals.gross,totals.unknownGross,totals.count+totals.conflicts))
    +houseTotalTile
    +tile(es?"Ventas":"Sales",String(totals.count))+'</div>'
    +'<h3 class="seccion" style="font-size:16px;margin:0 0 10px;">'+titles[group]+'</h3>'
    +searchBar
    +'<div id="comm-groups-container" data-comm-groups-container>'+(cards||'<p style="font-size:14px;">'+(projected.groups.length?(es?"No hay grupos con comisiones para mostrar.":"No commission groups to display."):totals.conflicts?(es?"No hay grupos verificados para mostrar.":"No verified groups to display."):(es?"No hay ventas registradas en esta vista.":"No recorded sales in this view."))+'</p>')+'</div>'
    +moreBtn
    +'</section>';
}
function _ocFilaVentaRawHtml(v,es,money){
  const reason=v.splitMismatch?(es?"Reparto inconsistente":"Split mismatch"):(es?"Sin importe registrado":"No amount recorded");
  const commission=Number.isFinite(v.commission)?money(v.commission):
    '<span role="img" aria-label="'+reason+'" title="'+reason+'">'+(v.splitMismatch?(es?"No cuadra":"Mismatch"):"—")+'</span>';
  const s=window._ocComHistorySaleById&&window._ocComHistorySaleById.get(String(v.id||""));
  if(!s)return '<div style="padding:6px 0;border-top:1px solid var(--hairline,#E8ECF2);font-size:13px;display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;">'
    +'<span>'+escHtml(v.day||v.id||"")+'</span>'
    +'<span>'+commission+'</span></div>';
  const cant=Number(s.cantidad)||1;
  const prod=s.productoNombre?cant+"× "+s.productoNombre+(s.sku?" ("+s.sku+")":""):"";
  const meta=[s.ubicacionNombre?(es?"Percha: ":"Rack: ")+s.ubicacionNombre:"",
    s.asociadoNombre?(es?"Comisionista: ":"Associate: ")+s.asociadoNombre:"",
    s.clienteNombre?(es?"Cliente: ":"Customer: ")+s.clienteNombre:"",
    (s.direccionComision==="asociadoPaga"||s.direccionProducto==="asociadoPaga")
      ?(es?"Asociado paga →":"Associate pays →"):(es?"← Casa paga":"← House pays")].filter(Boolean).join(" · ");
  const search=escHtml([v.day,s.productoNombre,s.sku,s.ubicacionNombre,s.asociadoNombre,s.clienteNombre].join(" "));
  return '<div style="padding:6px 0;border-top:1px solid var(--hairline,#E8ECF2);font-size:13px;display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;" data-comm-raw-row data-search="'+search+'">'
    +'<div style="min-width:0;"><strong>'+escHtml(v.day||v.id||"")+'</strong>'
    +(prod?' · <span>'+escHtml(prod)+'</span>':"")
    +(meta?'<div style="font-size:13px;color:var(--ink-soft);">'+escHtml(meta)+'</div>':"")
    +'</div>'
    +'<div style="text-align:right;white-space:normal;">'
    +(v.gross!=null?'<span style="color:var(--ink-soft);margin-right:8px;">'+(es?"Bruto: ":"Gross: ")+money(v.gross)+'</span>':"")
    +'<strong>'+(es?"Comisión: ":"Commission: ")+commission+'</strong></div></div>';
}
function filtrarComisionesGlobal(valor){
  window._ocBuscaComisionProducto=String(valor||"");
  const cont=typeof document!=="undefined"&&typeof document.getElementById==="function"?document.getElementById("listaComisiones"):null;
  if(!cont)return;
  // Always clean up previously injected search cards across all containers at the start of every search stroke
  cont.querySelectorAll('[data-comm-search-injected]').forEach(function(el){el.remove();});
  const norm=typeof normalizarTexto==="function"?normalizarTexto:function(s){return String(s||"").toLowerCase();};
  const needle=norm(window._ocBuscaComisionProducto.trim());
  if(window._ocComHistoryGroup==="total"){
    const rows=cont.querySelectorAll("[data-comm-raw-row]");
    let shown=0;
    rows.forEach(function(r){
      const hay=!needle||norm(r.getAttribute("data-search")||r.textContent||"").includes(needle);
      r.hidden=!hay;
      if(hay)shown++;
    });
    const cnt=cont.querySelector("#comm-product-count");
    if(cnt){const es=document.documentElement.lang==="es";cnt.textContent=needle?(es?("Mostrando "+shown+" de "+rows.length):("Showing "+shown+" of "+rows.length)):"";}
    return;
  }
  const groupCont=document.getElementById("comm-groups-container")||cont;
  if(needle){
    const activeGroup=window._ocComHistoryGroup||"producto";
    const st=(window._ocComGroupState&&window._ocComGroupState[activeGroup])||{
      view:window._ocComHistoryView,
      metaByGroup:window._ocComHistoryMetaByGroup,
      total:window._ocComGroupsTotal||0,
      mounted:window._ocComGroupsMounted||0,
      renderSlice:window._ocRenderCardsSlice
    };
    if(st.view&&st.mounted<st.total){
      const remaining=st.view.groups.slice(st.mounted);
      const metaByGroup=st.metaByGroup;
      const missing=remaining.filter(function(g){
        const m=metaByGroup?metaByGroup.get(g.id):null;
        const text=norm([g.label,m&&m.sku,...(m&&m.perchas||[]),...(m&&m.asociados||[]),...(m&&m.clientes||[])].join(" "));
        return text.includes(needle);
      }).slice(0,60);
      if(missing.length&&typeof st.renderSlice==="function"){
        const html=st.renderSlice(missing).replace(/data-comm-history-group/g,'data-comm-history-group data-comm-search-injected="true"');
        groupCont.insertAdjacentHTML("beforeend",html);
      }
    }
  }
  const cards=groupCont.querySelectorAll("[data-comm-history-group]");
  let shown=0;
  cards.forEach(function(card){
    const hay=!needle||norm(card.getAttribute("data-search")||card.textContent||"").includes(needle);
    card.hidden=!hay;
    if(hay)shown++;
  });
  const cnt=cont.querySelector("#comm-product-count");
  if(cnt){
    const es=document.documentElement.lang==="es";
    cnt.textContent=needle?(es?("Mostrando "+shown+" de "+(window._ocComGroupsTotal||cards.length)):("Showing "+shown+" of "+(window._ocComGroupsTotal||cards.length))):"";
  }
}
function mostrarMasGruposComisiones(btn,groupParam){
  const sec=btn&&btn.closest?btn.closest("section[data-commissions-current-view]"):null;
  const targetGroup=groupParam||(sec?sec.dataset.commissionsCurrentView:(window._ocComHistoryGroup||"producto"));
  const cont=sec?(sec.querySelector("[data-comm-groups-container]")||sec.querySelector("#comm-groups-container"))
    :(typeof document!=="undefined"&&typeof document.getElementById==="function"?document.getElementById("comm-groups-container"):null);
  const wrap=sec?(sec.querySelector("[data-comm-more-wrap]")||sec.querySelector("#comm-groups-more-wrap"))
    :(typeof document!=="undefined"&&typeof document.getElementById==="function"?document.getElementById("comm-groups-more-wrap"):null);
  const st=(window._ocComGroupState&&window._ocComGroupState[targetGroup])||(targetGroup===window._ocComHistoryGroup?{
    view:window._ocComHistoryView,
    mounted:window._ocComGroupsMounted||0,
    renderSlice:window._ocRenderCardsSlice
  }:null);
  if(!cont||!st||!st.view)return;
  const view=st.view;
  const current=st.mounted||0;
  const batchSize=window._ocComBatchSize||60;
  const nextSlice=view.groups.slice(current,current+batchSize);
  if(!nextSlice.length){
    if(wrap)wrap.style.display="none";
    return;
  }
  st.mounted=current+nextSlice.length;
  if(targetGroup===window._ocComHistoryGroup){
    window._ocComGroupsMounted=st.mounted;
  }
  if(typeof st.renderSlice==="function"){
    const isMulti=window._ocComHistoryGroups&&window._ocComHistoryGroups.length>1;
    let html=st.renderSlice(nextSlice);
    if(isMulti&&window._ocComHistoryRowsPorGrupo){
      nextSlice.forEach(function(g){
        const encodedKey=JSON.stringify([targetGroup,g.id]);
        if(st.rowsByGroup&&st.rowsByGroup.has(g.id)){
          window._ocComHistoryRowsPorGrupo.set(encodedKey,st.rowsByGroup.get(g.id));
          window._ocComHistoryRowsPorGrupo.set(g.id,st.rowsByGroup.get(g.id));
        }
        html=html.replace('data-comm-group="'+g.id+'"','data-comm-group="'+escHtml(encodedKey)+'"');
      });
    }
    cont.insertAdjacentHTML("beforeend",html);
  }
  const remaining=view.groups.length-st.mounted;
  if(remaining<=0&&wrap){
    wrap.style.display="none";
  }else if(btn){
    const es=document.documentElement.lang==="es";
    btn.textContent=es?("Mostrar más ("+remaining+" restantes)"):("Show more ("+remaining+" remaining)");
  }
}
window.mostrarMasGruposComisiones=mostrarMasGruposComisiones;
// Retain the original receipt breakdown, but mount at most 80 rows per gesture.
// No date filters, truncated reports or changes to sales/settlements.
function mostrarDetalleComisiones(panel,more){
  if(!panel||!panel.open||!panel.isConnected)return;
  const target=panel.querySelector("[data-comm-details]");
  if(!target)return;
  const loaded=Number(target.dataset.loaded)||0;
  if(loaded&&!more)return;
  const rawKey=panel.dataset.commGroup;
  let rows=window._ocComHistoryRowsPorGrupo&&window._ocComHistoryRowsPorGrupo.get(rawKey);
  if(!rows&&rawKey){
    const sec=panel.closest("section[data-commissions-current-view]");
    const viewGroup=sec?sec.dataset.commissionsCurrentView:(window._ocComHistoryGroup||"");
    if(viewGroup&&window._ocComHistoryRowsPorGrupo){
      rows=window._ocComHistoryRowsPorGrupo.get(JSON.stringify([viewGroup,rawKey]));
    }
  }
  if(!rows)rows=[];
  const next=rows.slice(loaded,loaded+80);
  if(next.length){
    const es=document.documentElement.lang==="es";
    target.insertAdjacentHTML("beforeend",next.map(function(v){
      return _ocFilaVentaRawHtml(v,es,fmtMoney);
    }).join(""));
    target.dataset.loaded=String(loaded+next.length);
  }
  const button=panel.querySelector("[data-comm-history-more]");
  if(button)button.hidden=loaded+next.length>=rows.length;
}
async function cargarComisiones(){
  const _run = ++_ocComisionesSolicitud, _mesSolicitud = _ocMesComisiones;
  // Microcirugia 11 (2026-07-08): Promise.all sin guard dejaba Comisiones en blanco.
  const cont = document.getElementById("listaComisiones");
  // Belén 1AAA: whole-history reporting is a pure read of current sales.
  // Monthly payout, receipts, correction and commission ledger stay untouched.
  if (!_ocMesComisiones) {
    try {
      // One real full-history read. The old parallel month-list request also
      // recomputed payout obligations for every month on Safari; that doubled
      // heavy work exactly when Commissions opened. Open a month only on demand.
      const sales=await fetch(`${API}/ventas/todas?ubicacionId=todas`)
        .then(r=>{if(!r.ok)throw Error("ventas-http");return r.json();});
      const months=[]; // Global summary is read-only; monthly payouts load after choice.
      if (_run !== _ocComisionesSolicitud || _ocMesComisiones) return;
      if (!window.OCCommissionHistory || !Array.isArray(sales)) throw Error("commission-history-not-loaded");
      // Keep the existing people-management form live in BOTH period modes.
      // This is unrelated to all-history reporting and still edits the same business.
      try { renderGestionPromotoras(); } catch (_) {}
      // Keep only a RAM reference for instant view changes; live sales events still refetch.
      window._ocComHistorySales=sales;
      const report=resumenComisionesGlobalHtml(sales);
      const actions=(typeof enviarResumenWhatsApp==="function"&&typeof escHtml==="function"&&typeof t==="function"
        ?'<button type="button" class="ir" style="font-size:14px;min-height:44px;padding:6px 12px;margin:0;background:#25D366;color:#0F1923;border-color:#1da851;" aria-label="'+escHtml(t("comm.sendWhatsappDaily"))+'" title="'+escHtml(t("comm.sendWhatsappDaily"))+'" onclick="enviarResumenWhatsApp()">'+t("comm.sendWhatsappDailyShort")+'</button> ':"")
        +'<button type="button" class="tecla" onclick="exportarComisionesTotalCSV()" style="min-height:44px;">⤓ CSV</button>';
      if(cont)cont.innerHTML=barraComisionesHtml(months,actions)+report;
      return;
    } catch(e) {
      if (_run !== _ocComisionesSolicitud || _ocMesComisiones) return;
      if(cont)cont.innerHTML='<div role="alert" class="tag-card" style="padding:14px;">'
        +(document.documentElement.lang==="es"?"No se pudo cargar el historial completo.":"Could not load full history.")
        +' <button type="button" onclick="cargarComisiones()" style="min-height:44px;">'+t("comm.retryLoad")+'</button></div>';
      return;
    }
  }
  let filas, ranking, ventasTodas, meses, cuadreMes;
  try {
    // P0 1AAA: serialize historical reads by period, coalescing every burst
    // into at most one trailing fresh pass. No cached money or lost final refresh.
    const _clave = String(_mesSolicitud || ""), _lecturas = window._ocComisionesLecturas || (window._ocComisionesLecturas = new Map());
    let _slot = _lecturas.get(_clave);
    if (!_slot) _lecturas.set(_clave, _slot = { activo: false, cola: [] });
    // P0 #611: one physical device must not flood its own historical reads
    // when the operator switches across many different months. Two live batches
    // maximum; tokens transfer FIFO. Stale queued months do zero network work.
    const _leer = async () => {
      const _limite = window._ocComisionesLimite || (window._ocComisionesLimite = { activos: 0, espera: [] });
      if (_limite.activos >= 2) await new Promise(resolve => _limite.espera.push(resolve));
      else _limite.activos++;
      try {
        if (_mesSolicitud !== _ocMesComisiones) return [[], [], [], [], null];
        const respuestas = await Promise.allSettled([
      fetch(`${API}/liquidaciones?mes=${encodeURIComponent(_mesSolicitud || "")}`).then(r => { if (!r.ok) throw Error("liquidaciones-http"); return r.json(); }),
      fetch(`${API}/promotores/desempeno`).then(r => r.json()).catch(() => []),
      fetch(`${API}/ventas/todas?ubicacionId=todas`).then(r => { if (!r.ok) throw Error("ventas-http"); return r.json(); }),
      fetch(`${API}/liquidaciones/meses`).then(r => { if (!r.ok) throw Error("meses-http"); return r.json(); }),
      // Cuadre del mes (JFC 2026-09-24): una sola fuente para "nada fuera de vista". Si falla, la vista sigue sin el bloque.
      fetch(`${API}/comisiones/cuadre?mes=${encodeURIComponent(_mesSolicitud || "")}`).then(r => r.ok ? r.json() : null).catch(() => null),
        ]);
        // Keep the concurrency token until ALL five underlying requests settle.
        // A fast liquidaciones failure must not admit a third batch while four
        // slower requests are still active on this same physical device.
        if (respuestas[0].status === "rejected") throw respuestas[0].reason;
        if (respuestas[2].status === "rejected") throw respuestas[2].reason;
        if (respuestas[3].status === "rejected") throw respuestas[3].reason;
        return respuestas.map(r => r.status === "fulfilled" ? r.value : null);
      } finally {
        const siguiente = _limite.espera.shift();
        if (siguiente) siguiente();
        else _limite.activos--;
      }
    };
    [filas, ranking, ventasTodas, meses, cuadreMes] = await new Promise((resolve, reject) => {
      _slot.cola.push({ resolve, reject });
      if (_slot.activo) return;
      const drenar = () => {
        const lote = _slot.cola.splice(0);
        _slot.activo = true;
        let lectura;
        try { lectura = _leer(); } catch (e) { lectura = Promise.reject(e); }
        Promise.resolve(lectura).then(d => lote.forEach(p => p.resolve(d)), e => lote.forEach(p => p.reject(e))).finally(() => {
          _slot.activo = false;
          if (_slot.cola.length) drenar();
          else if (_lecturas.get(_clave) === _slot) _lecturas.delete(_clave);
        });
      };
      drenar();
    });
  } catch (_) {
    if (_run !== _ocComisionesSolicitud || _mesSolicitud !== _ocMesComisiones) return;
    if (cont) {
      const previo = cont.querySelector("[data-commissions-month]");
      const entrada = previo ? previo.outerHTML : `<input type="month" data-commissions-month onchange="cambiarMesComisiones(this.value)" value="${escHtml(_mesSolicitud || "")}" style="min-height:40px;max-width:180px;">`;
      cont.innerHTML = `<div role="alert" style="padding:12px;border:1px solid var(--rojo-ink,#a3392a);"><p style="font-size:14px;color:var(--rojo-ink,#a3392a);">${t("comm.loadError")}</p><button type="button" data-commissions-retry onclick="cargarComisiones()">${t("comm.retryLoad")}</button></div><label style="display:flex;gap:8px;align-items:center;">${t("comm.periodLabel")} ${entrada}</label>`;
      const control = cont.querySelector("[data-commissions-month]");
      if (control) control.value = _mesSolicitud || "";
    }
    return;
  }
  if (_run !== _ocComisionesSolicitud || _mesSolicitud !== _ocMesComisiones) return;
  try { renderGestionPromotoras(); } catch (_) {}
  // Rec 03: botón que arma el resumen del día y lo abre en WhatsApp listo.
  const btnWA = `<button class="ir" style="font-size:14px;min-height:44px;padding:6px 12px;margin:0;background:#25D366;color:#0F1923;border-color:#1da851;" aria-label="${escHtml(t("comm.sendWhatsappDaily"))}" title="${escHtml(t("comm.sendWhatsappDaily"))}" onclick="enviarResumenWhatsApp()">${t("comm.sendWhatsappDailyShort")}</button>`; // JFC 2026-10-07: texto corto
  // Exportar comisiones a CSV (2026-08-27, portado de amigable-123): descarga
  // un CSV con el desglose por percha del mes. El dueño lo puede abrir en
  // Excel/Sheets o mandarlo al contador.
  const btnExport = `<button class="tecla" style="margin:0;min-height:44px;" aria-label="Export CSV" title="Export CSV" onclick="exportarComisionesCSV()">⤓ CSV</button>`; // JFC 2026-10-07: textos cortos, caben en una linea

  const porProducto = agruparVentasPorProducto(ventasTodas, true, _ocMesComisiones, true);
  const monthSales=(Array.isArray(ventasTodas)?ventasTodas:[]).filter(v=>v&&v.mes===_ocMesComisiones);
  const zeroProduct=window.OCCommissionHistory.zeroOnlyCommissionGroups(monthSales,'producto');
  const zeroRack=window.OCCommissionHistory.zeroOnlyCommissionGroups(monthSales,'percha');
  // Product summaries carry the same review guard as the rack that pays them.
  porProducto.forEach(d=>{d.moneyReview=filas.filter(f=>f.needsReview && d.ubicacionIds.has(f.ubicacionId));});
  // v681: The automatic previous-month jump is only a temporary empty-current
  // fallback. Once a newly recorded sale belongs to the current month, return
  // to it; otherwise the October PAID card can masquerade as a November sale.
  // An explicitly selected historical month remains under the operator's control.
  const _mesVigenteConVentas = (Array.isArray(meses) ? meses : []).find(x => x.actual);
  if (window._ocMesAuto && _ocMesComisiones === window._ocMesAuto &&
      _mesVigenteConVentas && (Array.isArray(ventasTodas) ? ventasTodas : []).some(v => v.mes === _mesVigenteConVentas.mes)) {
    window._ocMesAuto = null;
    _ocMesComisiones = null;
    return cargarComisiones();
  }
  /* v442 (JFC 2026-10-02, "no queremos panicos asi, algo FRIENDLY"): el 1 de octubre la vista abrio
     en octubre vacio y parecio que se borraron las ventas. Si el mes en curso aun no tiene ventas y el
     mes anterior si, se abre en el mes anterior (el que se liquida ahora), UNA vez por sesion, con
     aviso claro arriba. Volver al mes en curso con el selector sigue funcionando (no se re-salta). */
  if (!_ocMesComisiones && !porProducto.length && !window._ocMesAutoHecho) {
    window._ocMesAutoHecho = true;
    const _h = new Date(), _a = _h.getFullYear(), _m = _h.getMonth() + 1;
    const _ant = _m === 1 ? `${_a - 1}-12` : `${_a}-${String(_m - 1).padStart(2, "0")}`;
    if ((Array.isArray(ventasTodas) ? ventasTodas : []).some((v) => v.mes === _ant)) {
      window._ocMesAuto = _ant;
      _ocMesComisiones = _ant;
      return cargarComisiones();
    }
  }
  // Rec 04 + 09: ranking de asociados/as con su mejor SKU y alerta de dormido.
  const rankHtml = rankingComisionistasPlegable(ranking, document.documentElement.lang === "es", t("comm.rankingHeading"), (r, i) => {
      const med = `${i + 1}.`; // JFC 2026-09-23: sin medallas emoji (regla sin-emojis en la UI)
      const dormido = (r.diasSinVenta != null && r.diasSinVenta >= 7)
        ? `<span class="badge-estado rojo" style="margin-left:8px;font-size:13px;">dormant ${r.diasSinVenta}d</span>` : "";
      const top = r.topSku ? ` · top SKU: ${escHtml(r.topSku.sku)} (${r.topSku.unidades}u)` : "";
      return `<div class="tag-card" style="display:flex;align-items:center;gap:12px;padding:12px 14px;margin-bottom:8px;">
        <span style="font-size:16px;font-weight:700;line-height:1;min-width:22px;">${med}</span>
        <div style="flex:1;"><strong>${escHtml(r.nombre)}</strong>${dormido}
          <div style="font-size:13px;color:var(--ink-soft);">${r.ventasCount} sold · gross ${fmtMoney(r.ventasBrutas)}${top}</div></div>
        <strong style="color:#0B7A4B;font-size:16px;">${fmtMoney(r.comision)}</strong>
      </div>`;
    });

  // MEJORA 1 — Termómetro de meta animado.
  // Genera HTML de barra + etiqueta de color según el % alcanzado.
  // Se llama dentro de cada card; la animación de relleno se dispara con
  // requestAnimationFrame una vez que el HTML está en el DOM.
  function termometroMeta(pct, meta) {
    if (pct == null || !meta) return "";
    const p = Math.min(pct, 150); // cap visual en 150%
    const color = pct >= 100 ? "#E8A020"   // dorado: meta alcanzada
                : pct >= 60  ? "#00C87A"   // verde: bien encaminada
                : pct >= 30  ? "#E86040"   // naranja: en riesgo
                :              "#C0392B";  // rojo: muy atrasada
    const etiqueta = pct >= 100 ? "Target reached!" : `${pct}% of target`;
    return `
      <div style="margin-top:10px;">
        <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;color:${color};margin-bottom:4px;">
          <span>Monthly target: ${fmtMoney(meta)}</span><span>${etiqueta}</span>
        </div>
        <div style="background:#e8e0d4;border-radius:6px;height:10px;overflow:hidden;">
          <div class="oc-thermo-fill" data-pct="${p}" style="height:100%;width:0%;background:${color};border-radius:6px;transition:width 0.7s cubic-bezier(.4,0,.2,1);"></div>
        </div>
      </div>`;
  }

  // MEJORA 2 — Simulador "¿qué pasa si?" por percha.
  // Slider de ventas proyectadas → recalcula comisión y neto en tiempo real.
  // El % de comisión base viene de comisionSocio/ventasBrutas (real); si no hay
  // ventas usa el porcentaje configurado en la percha (campo pctBase).
  function simuladorHtml(f) {
    const pctReal = f.ventasBrutas > 0
      ? (f.comisionSocio / f.ventasBrutas)
      : (f.pctBase || 0) / 100;
    const max = Math.max(f.metaMensual || 500, f.ventasBrutas * 2, 500);
    const uid = f.ubicacionId.replace(/[^a-z0-9]/gi, "");
    return `
      <details style="margin-top:10px;">
        <summary style="font-size:14px;font-weight:700;cursor:pointer;color:var(--azul-medio,#2c4a68);">What if I sell more? →</summary>
        <div style="padding:10px 0 4px;">
          <label style="font-size:13px;">Projected sales: <strong id="sim-lbl-${uid}">${fmtMoney(f.ventasBrutas)}</strong></label><br>
          <input type="range" id="sim-rng-${uid}"
            min="0" max="${Math.round(max)}" step="5" value="${Math.round(f.ventasBrutas)}"
            style="width:100%;margin:6px 0 4px;accent-color:#E8A020;"
            oninput="(function(v){
              var com=(v*${pctReal.toFixed(4)});
              var neto=v-com;
              document.getElementById('sim-lbl-${uid}').textContent=fmtMoney(v);
              document.getElementById('sim-com-${uid}').textContent=fmtMoney(com);
              document.getElementById('sim-net-${uid}').textContent=fmtMoney(neto);
            })(+this.value)">
          <div style="display:flex;gap:16px;font-size:14px;margin-top:4px;">
            <span>Commissionist/artist/promoter commission: <strong id="sim-com-${uid}" style="color:#C0392B;">${fmtMoney(f.comisionSocio)}</strong></span>
            <span>Your net: <strong id="sim-net-${uid}" style="color:#009A5A;">${fmtMoney(f.netoDueno)}</strong></span>
          </div>
        </div>
      </details>`;
  }

  // #19: cacheamos el desglose pendiente por ubicacion para que, al marcar pagado,
  // el recibo de WhatsApp liste DE QUE ventas exactas es el pago (no un total suelto).
  window._ocLiqDet = {};
  filas.forEach(f => { window._ocLiqDet[f.ubicacionId] = f.detallePendientes || []; });

  /* CORREGIR EL PORCENTAJE EN RETROSPECTIVA (P1: portado de amigable-123).
     El % se congelaba al vender; corregirlo obligaba a anular ventas reales,
     o sea ensuciar el historial para arreglar un dato. Ahora se recalcula el
     reparto del mes y queda constancia: una correccion SE SUMA, no reemplaza.
     Los dos campos se espejan; imposible dejar un reparto que no suma 100. */
  function editorComisionHtml(f){
    if (!f.ventasBrutas) return "";
    const uid = f.ubicacionId.replace(/[^a-z0-9]/gi, "");
    const actual = f.pctEfectivo != null ? f.pctEfectivo : (f.pctBase || 0);
    return `
      <details style="margin-top:10px;">
        <summary style="font-size:14px;font-weight:700;cursor:pointer;color:var(--rust-ink,#E86040);">Was the percentage wrong? Fix it →</summary>
        <div style="padding:10px 0 4px;">
          <p style="font-size:13px;color:var(--ink-soft);margin:0 0 8px;">Recalculates the split for this month's sales on this shelf. The sale, the product and the stock stay the same — only the split changes. There's a record of what it said before.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
            <label style="font-size:13px;flex:1;min-width:120px;">Associate takes (%)<br>
              <input type="number" id="cor-aso-${uid}" min="0" max="100" step="0.5" value="${actual}" data-no-borrador="1"
                style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
            <label style="font-size:13px;flex:1;min-width:120px;">House keeps (%)<br>
              <input type="number" id="cor-casa-${uid}" min="0" max="100" step="0.5" value="${(100 - actual).toFixed(2).replace(/\.?0+$/, "")}" data-no-borrador="1"
                style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          </div>
          <label style="display:block;font-size:13px;margin-top:8px;">Why the correction (saved for the record)<br>
            <input type="text" id="cor-mot-${uid}" maxlength="200" placeholder="e.g. deal was 85/15, typed backwards" data-no-borrador="1"
              style="width:100%;padding:8px;margin-top:4px;border:2px solid var(--azul-medio);border-radius:4px;"></label>
          <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;">
            <input type="checkbox" id="cor-todas-${uid}" style="width:18px;height:18px;">
            Also fix the ones I already marked as paid this month</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button type="button" data-corregir="${escHtml(f.ubicacionId)}" data-uid="${uid}" data-nombre="${escHtml(f.ubicacion)}"
              style="font-size:14px;padding:8px 14px;border-color:var(--rust,#E86040);color:var(--rust-ink,#E86040);">Apply fix</button>
          </div>
          <p id="cor-msg-${uid}" style="font-size:13px;font-weight:700;margin:8px 0 0;"></p>
        </div>
      </details>`;
  }
  /* v448 GOLDEN Money UX (2026-10-05): el ledger es por PERSONA, por eso la
     accion de pagar tambien. Esta capa solo proyecta payoutBalances/payoutHistory:
     no suma dinero por su cuenta ni reescribe hechos historicos. */
  function personaMoneyHtml(f) {
    const balances = (f.payoutBalances || []).filter(p =>
      Math.abs(Number(p.earned) || 0) > 0.00001 ||
      Math.abs(Number(p.paid) || 0) > 0.00001 ||
      Math.abs(Number(p.due) || 0) > 0.00001 ||
      (f.payoutHistory || []).some(h => String(h.payeeId || "") === String(p.payeeId || ""))
    );
    if (!balances.length) return "";
    const esMoney = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
    const mx = _ocMoneyDict();

    const conflictos = f.paymentConflicts || [];
    const cuarentena = f.paymentQuarantine || [];
    const revisar = conflictos.length || Number(f.overpaid)>0 || cuarentena.length;
    const revisionHtml = revisar ? `<div data-comm-money-review style="padding:12px;border:2px solid #B0183E;border-radius:8px;margin:10px 0;color:#19354B;font-size:14px;">
      <strong>${esMoney ? 'Revisar comprobantes de pago' : 'Review payment receipts'}</strong>
      ${Number(f.overpaid)>0 ? `<p style="margin:6px 0;font-weight:700;">${esMoney ? 'Pagado de más' : 'Overpaid'}: ${fmtMoney(f.overpaid)}. ${esMoney ? 'El historial conserva todos los desembolsos.' : 'The history keeps every recorded disbursement.'}</p>` : ''}
      ${conflictos.map(c=>`<p style="margin:6px 0;">${esMoney ? 'Una misma referencia contiene importes distintos. No se ha elegido un pago válido.' : 'One reference has different payment receipts. No receipt has been selected as valid.'}</p><ul>${c.records.map(p=>`<li>${fmtMoney(Number(p.amountCents)/100)} · ${escHtml(p.paidAt || p.createdAt || '')} · ${escHtml(p.reference || p.opId)}</li>`).join('')}</ul>`).join('')}
      ${cuarentena.length ? `<p style="margin:6px 0;">${esMoney ? 'Hay comprobantes recibidos que no pasaron la validación. Se conservan separados y no se suman como pagos.' : 'Some received receipts failed validation. They are kept separately and do not count as payments.'}</p><details><summary>${esMoney ? 'Ver comprobantes separados' : 'See separated receipts'}</summary>${cuarentena.map(q=>`<p>${fmtMoney(Number(q.record.amountCents)/100)} · ${escHtml(q.reason)}</p>`).join('')}</details>` : ''}
    </div>` : '';
    return `${revisionHtml}<section data-comm-people-money style="margin-top:12px;">
      <div style="font-family:var(--font-display);font-size:16px;font-weight:700;margin:0 0 8px;">${mx.people}</div>
      ${balances.map(p => {
        const due = Number(p.due) || 0;
        const paid = Number(p.paid) || 0;
        const earned = Number(p.earned) || 0;
        /* RETENCION (2026-10-07): lo retenido todavia no se puede pagar y NUNCA se muestra como pagado. */
        const held = Number(p.held) || 0;
        const heldTxt = held > 0.00001 ? (esMoney ? "Retenido" : "On hold") : "";
        const heldFecha = p.heldUntil ? new Date(p.heldUntil).toLocaleDateString(esMoney ? "es" : "en", { day:"numeric", month:"short" }) : "";
        const personReview = Number(p.overpaid)>0 || conflictos.some(c=>c.records.some(r=>String(r.payeeId || '')===String(p.payeeId || '')));
        const statusKey = personReview ? 'review' : Math.abs(due) <= 0.00001 ? (held > 0.00001 ? "held" : "paid") : (paid > 0 ? "partial" : "due");
        const status = statusKey === 'review' ? (esMoney ? 'revisar pagos' : 'review payments') : statusKey === "held" ? heldTxt : statusKey === "paid" ? mx.paidState : (statusKey === "partial" ? mx.partial : mx.dueState);
        const statusClass = statusKey === "paid" ? "verde" : ((statusKey === "partial" || statusKey === "held") ? "amarillo" : "rojo");
        const hist = (f.payoutHistory || []).filter(h => String(h.payeeId || "") === String(p.payeeId || ""));
        const det = (f.detallePendientes || []).filter(d => String(d.payeeId || "") === String(p.payeeId || ""));
        const name = p.nombre || "Associate";
        return `<article data-comm-person-card data-payee-id="${escHtml(p.payeeId || "")}"
          style="text-align:left;padding:14px 16px;margin:0 0 10px;border:2px solid var(--hairline,#E8ECF2);border-radius:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="min-width:0;">
              <strong style="font-family:var(--font-display);font-size:16px;">${escHtml(name)}</strong>
              <span class="badge-estado ${statusClass}" style="margin-left:8px;font-size:13px;">${status}</span>
            </div>
            ${p.payeeId ? `<button type="button" class="tecla" data-comm-edit-person="${escHtml(p.payeeId)}"
              data-abrir-promotora="${escHtml(p.payeeId)}" aria-label="Edit ${escHtml(name)} commission deal"
              title="Edit this person's commission deal"
              style="min-height:44px;font-size:14px;margin:0;">${mx.edit}</button>` : ""}
          </div>
          <div class="stats" style="margin-top:10px;">
            <div><div class="rotulo">${mx.earned}</div><div class="cifra">${fmtMoney(earned)}</div></div>
            <div><div class="rotulo">${personReview && conflictos.length ? (esMoney ? 'Pagado confirmado' : 'Confirmed paid') : mx.paid}</div><div class="cifra">${fmtMoney(paid)}</div></div>
            <div><div class="rotulo">${mx.due}</div><div class="cifra" style="color:${due > 0 ? 'var(--rust-deep,#C05000)' : 'var(--dinero-verde-dk,#008a54)'};">${fmtMoney(due)}</div></div>
          </div>
          ${held > 0.00001 ? `<p data-comm-held style="font-size:14px;font-weight:700;color:var(--ink,#1a1a1a);margin:8px 0 0;">${esMoney
            ? `${heldTxt}: ${fmtMoney(held)}. Se puede pagar desde el ${escHtml(heldFecha)}.`
            : `${heldTxt}: ${fmtMoney(held)}. It can be paid from ${escHtml(heldFecha)}.`}</p>` : ""}
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:stretch;margin-top:10px;">
            ${due > 0.00001 && !personReview ? `<button type="button" class="ir" data-comm-pay-person="${escHtml(p.payeeId || "")}"
              data-pay-rack="${escHtml(f.ubicacionId || "")}" data-pay-name="${escHtml(name)}" data-pay-due="${due}"
              style="min-height:44px;font-size:16px;font-weight:700;margin:0;background:var(--rust-deep,#C05000);border-color:var(--rust-deep,#C05000);color:#fff;">${mx.pay(fmtMoney(due))}</button>` : ""}
            ${p.payeeId ? `<button type="button" class="tecla" data-comm-send-person data-est-u="${escHtml(f.ubicacionId)}" data-est-p="${escHtml(p.payeeId)}"
              style="min-height:44px;font-size:14px;margin:0;">${mx.statement}</button>` : ""}
          </div>
          <details data-comm-history-person style="margin-top:10px;">
            <summary style="min-height:44px;display:flex;align-items:center;cursor:pointer;font-size:14px;font-weight:700;color:var(--brass-dk,#2E6278);">
              ${mx.history}${hist.length ? " (" + hist.length + ")" : " · " + mx.none} →
            </summary>
            <div style="padding-top:4px;">
              ${hist.length ? hist.map(h => `<div style="padding:8px 0;border-top:1px solid var(--hairline,#E8ECF2);font-size:13px;">
                <strong>${h.conflicted ? (esMoney ? 'COMPROBANTE EN CONFLICTO' : 'CONFLICTING RECEIPT') : h.type === "reversal" ? "REVERSAL" : "PAID"} · ${fmtMoney(h.amount)}</strong>
                <div style="color:var(--ink-soft);">${h.paidAt ? escHtml(new Date(h.paidAt).toLocaleString()) : ""}${h.method ? " · " + escHtml(({efectivo:"cash",transferencia:"transfer",cheque:"check","credito-tienda":"store credit",otro:"other"})[h.method] || h.method) : ""}${h.reference ? " · ref " + escHtml(h.reference) : ""}</div>
                ${h.note ? `<div style="color:var(--ink-soft);margin-top:2px;">${escHtml(h.note)}</div>` : ""}
              </div>`).join("") : `<p style="font-size:14px;margin:4px 0;color:var(--ink);">${mx.noPayments}</p>`}
            </div>
          </details>
          ${det.length ? `<details style="margin-top:4px;">
            <summary style="min-height:44px;display:flex;align-items:center;cursor:pointer;font-size:14px;font-weight:700;color:var(--brass-dk,#2E6278);">${mx.balance} →</summary>
            <table style="width:100%;font-size:14px;"><tbody>${det.map(d => `<tr><td>${d.cantidad}× ${escHtml(d.producto)}</td><td style="text-align:right;font-family:var(--font-mono);">${fmtMoney(d.comisionSocio)}</td></tr>`).join("")}</tbody></table>
          </details>` : ""}
        </article>`;
      }).join("")}
    </section>`;
  }

  /* TIENDA REAL DE BELEN (JFC 2026-09-24): las perchas SIN ventas en el mes se
     pintaban como tarjetas completas en $0 (meta, %, simulador) y parecian relleno.
     Ahora: las que vendieron van arriba; las demas, plegadas en un solo bloque.
     Nada se borra ni se oculta del todo: dentro del bloque siguen sus tarjetas
     para ver o corregir su trato. */
  // 2026-09-24: una percha que solo vendio de la casa (COUNTER SALES) SI tuvo ventas: no va a "sin ventas".
  const _tuvoVentas = (f) => f.estado !== "sin ventas" || (f.ventasCasa && f.ventasCasa.ventas > 0);
  const filasVisibles=filas.filter(f=>!zeroRack.has(String(f.ubicacionId||f.ubicacion))||window.OCCommissionHistory.hasCommissionLedgerEvidence(f));
  const conVentas = filasVisibles.filter(_tuvoVentas);
  const sinVentas = filasVisibles.filter(f => !_tuvoVentas(f));
  const tarjetaPercha = f => {
    const _payRows = f.needsReview ? [] : (f.payoutBalances || []).filter(p => Number(p.due) > 0.00001);
    const _paymentStatus = f.paymentStatus || (f.estado === "pagado" ? "paid" : f.estado === "sin ventas" ? "no-sales" : "due");
    const _paymentClass = _paymentStatus === "paid" ? "verde" : _paymentStatus === "no-sales" || _paymentStatus === "house-unverified" ? "amarillo" : _paymentStatus === "partially-paid" ? "amarillo" : "rojo";
    const _paymentText = _paymentStatus === "house-unverified" ? (window.OCI18n && window.OCI18n.getLang()==="es" ? "parte de la casa sin conciliar" : "house share unverified") : _paymentStatus === 'review' ? (window.OCI18n && window.OCI18n.getLang()==='es' ? 'revisar pagos' : 'review payments') : _paymentStatus === "paid" ? "paid" : _paymentStatus === "no-sales" ? "no sales" : _paymentStatus === "partially-paid" ? "partially paid" : "pending";
    const dormida = (f.diasSinVenta != null && f.diasSinVenta >= 7)
      ? `<span class="badge-estado rojo" style="font-size:13px;">dormant ${f.diasSinVenta}d</span>` : "";
    return `
    <div class="tag-card" data-liq-ubic="${escHtml(f.ubicacionId || "")}" style="text-align:left;margin-bottom:12px;padding:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:16px;">${escHtml(f.ubicacion)}</strong>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="tecla" data-comm-edit-rack="${escHtml(f.ubicacionId || "")}"
            aria-label="Adjust commission deal for ${escHtml(f.ubicacion)}" title="Adjust this shelf's commission deal"
            style="min-height:44px;font-size:14px;margin:0;">${(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es") ? "✎ Editar trato de percha" : "✎ Adjust shelf deal"}</button>
          ${dormida}<span class="badge-estado ${_paymentClass}">${((_paymentStatus === "no-sales" && f.ventasCasa && f.ventasCasa.ventas) ? t("comm.card.houseOnly") : _paymentText)}${_paymentStatus === "paid" && f.medioPago ? " · " + ({ efectivo: "cash", transferencia: "transfer", cheque: "check", "credito-tienda": "store credit", otro: "other" })[f.medioPago] : ""}</span>
        </div>
      </div>
      ${f.promotorNombre ? `<div style="font-size:13px;color:var(--ink-soft);margin-top:4px;">Commissionist/artist/promoter: <strong>${f.promotoraId ? `<a href="javascript:void(0)" data-abrir-promotora="${escHtml(f.promotoraId)}" style="color:var(--azul-medio,#2c4a68);text-decoration:underline;cursor:pointer;">${escHtml(f.promotorNombre)}</a>` : escHtml(f.promotorNombre)}</strong></div>` : ""}
      ${f.origenComision === "comisionista" ? `<div style="font-size:13px;color:var(--ink-soft);margin-top:2px;">Using the commission agent's own deal (${f.pctBase}%).</div>` : (f.promotorNombre ? `<div style="font-size:13px;color:var(--ink-soft);margin-top:2px;">Using this shelf's standard commission.</div>` : "")}
      <div class="stats">
        <div><div class="rotulo">${t("comm.q.withCommission")}</div><div class="cifra">${fmtMoney(f.ventasBrutas)}</div></div>
        ${(f.ventasCasa && f.ventasCasa.ventas) ? `<div><div class="rotulo"><em>${t("comm.card.house")}</em></div><div class="cifra">${fmtMoney(f.ventasCasa.monto)} <small>${window.tf("comm.q.nSales", { n: f.ventasCasa.ventas })}</small></div></div>
        <div><div class="rotulo">${t("comm.card.rackTotal")}</div><div class="cifra">${fmtMoney(f.totalPercha)}</div></div>` : ""}
        ${(f.contribFijaMes != null ? f.contribFijaMes : f.contribFija) ? `<div><div class="rotulo">${t("comm.card.fixedContrib")}</div><div class="cifra">-${fmtMoney(f.contribFijaMes != null ? f.contribFijaMes : f.contribFija)}</div></div>` : ""}
        <div><div class="rotulo">Associate takes <small style="text-transform:none;letter-spacing:0;font-family:var(--font-body);font-weight:400;">(${f.pctEfectivo != null ? f.pctEfectivo : (f.pctBase || 0)}%)</small></div><div class="cifra">${fmtMoney(f.comisionSocio)}</div></div>
        <div><div class="rotulo">House keeps <small style="text-transform:none;letter-spacing:0;font-family:var(--font-body);font-weight:400;">(${f.pctEfectivo != null ? (100 - f.pctEfectivo).toFixed(2).replace(/\.00$/,"") : (f.pctQuedaEnCasa || 0)}%)</small></div><div class="cifra">${fmtMoney(f.netoDueno)}</div></div>
      </div>
      ${personaMoneyHtml(f)}
      ${(f.avisosTrato && f.avisosTrato.length) ? f.avisosTrato.map(a => `<p style="font-size:13px;color:var(--rust-ink,#E86040);margin:6px 0 0;">${escHtml(a)}</p>`).join("") : ""}
      ${f.ventasCorregidas ? `<p style="font-size:13px;color:var(--rust-ink,#E86040);font-weight:700;margin:6px 0 0;">${f.ventasCorregidas} sale(s) this month have the percentage manually corrected.</p>` : ""}
      ${(f.ajustes && f.ajustes.length) ? `<p style="font-size:13px;color:var(--rust-ink,#E86040);font-weight:700;margin:6px 0 0;">${f.ajustes.length} return(s) of already-paid sales this month: ${fmtMoney(f.ajustes.reduce((a, x) => a + x.montoComisionSocio, 0))} deducted${f.ajustes.some(x => !x.liquidada) ? " from the next payment" : ""}.</p>
      <details style="margin-top:4px;"><summary style="font-size:13px;cursor:pointer;color:var(--azul-medio,#2c4a68);">Who returned what →</summary>
        <table style="width:100%;margin-top:4px;font-size:13px;">${f.ajustes.map(x => `<tr><td>${(() => { try { return new Date(x.fecha).toLocaleDateString((window.OCI18n && window.OCI18n.locale()) || undefined); } catch (_) { return String(x.fecha).slice(0, 10); } })()} · ${escHtml(x.quien || "")}${x.motivo ? " · " + escHtml(x.motivo) : ""}</td><td style="text-align:right;">${fmtMoney(x.montoComisionSocio)}${x.liquidada ? " (deducted)" : ""}</td></tr>`).join("")}</table></details>` : ""}
      ${f.esMesActual === false ? "" : editorComisionHtml(f)}
      ${(f.detallePendientes && f.detallePendientes.length) ? `
      <details style="margin-top:8px;">
        <summary style="font-size:14px;font-weight:700;cursor:pointer;color:var(--azul-medio,#2c4a68);">Which sales does this payment cover? →</summary>
        <table style="width:100%;margin-top:6px;font-size:14px;">
          ${f.detallePendientes.map(d => `<tr><td>${d.cantidad}× ${escHtml(d.producto)}</td><td style="text-align:right;">${fmtMoney(d.comisionSocio)}</td></tr>`).join("")}
        </table>
      </details>` : ""}
      ${f.esMesActual === false ? "" : termometroMeta(f.cumplimientoMeta, f.metaMensual)}
      ${f.esMesActual === false ? "" : simuladorHtml(f)}
      ${f.promotoraId && f.estado !== "sin ventas" ? `<button type="button" class="tecla" style="font-size:14px;margin-top:12px;margin-left:8px;" onclick="enviarEstadoComisionista('${f.ubicacionId}')">Send statement</button>` : ""}
    </div>`;
  };

  const cardsHtml = conVentas.map(tarjetaPercha).join("") + (sinVentas.length ? `
    <details data-commissions-idle class="tag-card" style="text-align:left;margin:0 0 12px;padding:14px 16px;">
      <summary style="cursor:pointer;font-size:16px;font-weight:700;color:var(--ink);min-height:44px;display:flex;align-items:center;">${window.tf("comm.idleRacks", { n: sinVentas.length })}: ${sinVentas.map(f => escHtml(f.ubicacion)).join(", ")}</summary>
      <p style="font-size:14px;color:var(--ink);margin:8px 0 12px;">${t("comm.idleRacksNote")}</p>
      ${sinVentas.map(tarjetaPercha).join("")}
    </details>` : "");

  // JFC 2026-09-06: subsección con título propio para las tarjetas de resultado
  // por percha/evento (antes iban sueltas sin encabezado). Solo si hay filas.
  const cardsSection = `<section id="comm-panel-rack" role="tabpanel" data-commissions-section="by-rack-event" aria-labelledby="comm-tab-rack comm-by-rack-heading" hidden>
    <h3 id="comm-by-rack-heading" class="seccion" style="font-size:16px;margin:22px 0 10px;">${t("comm.cardsHeading")}</h3>
    ${cardsHtml || `<div class="tag-card" style="text-align:left;padding:14px 16px;font-size:14px;">${t("comm.rackEmpty")}</div>`}
  </section>`;
  // JFC 2026-09-23: primero por producto; las tarjetas por percha (pagar, corregir %) al fondo.
  cont.innerHTML = barraComisionesHtml(meses, btnWA + btnExport) + resumenComisionPorProductoHtml(porProducto, cuadreMes, zeroProduct) + cardsSection;
  if (window._ocMesAuto && _ocMesComisiones === window._ocMesAuto) { // v442: aviso del salto automatico
    const _hoyMes = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
    cont.insertAdjacentHTML("afterbegin", `<div class="tag-card" data-commissions-auto-month role="status" style="text-align:left;padding:12px 16px;margin:0 0 14px;font-size:16px;color:var(--ink);border:2px solid #1F7A55;">${escHtml(window.tf("comm.autoPrevMonth", { nuevo: _ocMesEtiqueta(_hoyMes), anterior: _ocMesEtiqueta(window._ocMesAuto) }))}</div>`);
  }
  /* 2026-09-25: antes forzaba "product" en CADA repintado (una venta de otro
     aparato te sacaba de "by rack"). Ahora respeta la pestana elegida. */
  cambiarVistaComisiones(window._ocVistaComisiones || "product");
  const buscadorProducto = cont.querySelector("#comm-product-search");
  if (buscadorProducto) {
    buscadorProducto.value = window._ocBuscaComisionProducto || "";
    const filtrar = () => {
      window._ocBuscaComisionProducto = buscadorProducto.value;
      const cards = [...cont.querySelectorAll("[data-comm-product-card]")];
      const needle = normalizarTexto(buscadorProducto.value.trim());
      let shown = 0;
      cards.forEach(card => { card.hidden = !normalizarTexto(card.dataset.search).includes(needle); if (!card.hidden) shown++; });
      // v431: si la busqueda encuentra algo dentro del grupo plegado "sin comision", se abre.
      const _sinC = cont.querySelector("#comm-sin-comision");
      if (_sinC && needle) _sinC.open = cards.some(c => !c.hidden && _sinC.contains(c));
      cont.querySelector("#comm-product-count").textContent = window.tf("comm.searchCount", { shown, total: cards.length });
    };
    buscadorProducto.addEventListener("input", filtrar);
    filtrar();
  }
  // v454: la tarjeta entera abre la ficha de producto; los controles internos (pagar, revisar, plegables) siguen con lo suyo.
  cont.querySelectorAll("[data-comm-product-card]").forEach(card => {
    const abrir = () => abrirFichaProducto(card.dataset.productId);
    card.addEventListener("click", (e) => { if (e.target.closest("button,a,summary,input,details")) return; abrir(); });
    card.addEventListener("keydown", (e) => { if (e.target === card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrir(); } });
  });
  cont.querySelectorAll("[data-review-commission]").forEach(btn => btn.addEventListener("click", () => revisarComisionVenta(btn.dataset.reviewCommission, btn.dataset.person)));
  // JFC 2026-10-09: reuse the product sheet, never expand payment to its rack.
  /* v491 (JFC 2026-10-13, "tuve que aplastar 3 veces este boton"): the card button
     says "Record payment" but only opened the product sheet, where a second
     "Record payment" was needed. With exactly one person/rack to pay it now goes
     straight to the payment choices through the SAME sheet button (same scoped
     sourceIds). With several people the sheet stays open to choose who. */
  cont.querySelectorAll("[data-comm-pay-from-product]").forEach(btn => btn.addEventListener("click", () => pagarComisionDesdeProducto(btn.dataset.commPayProduct))); // C242: shared path
  cont.querySelectorAll("[data-comm-pay-person]").forEach(btn => btn.addEventListener("click", () => {
    marcarComisionPagada(btn.dataset.payRack, btn.dataset.payName, Number(btn.dataset.payDue), btn.dataset.commPayPerson);
  }));
  cont.querySelectorAll("[data-comm-send-person]").forEach(btn => btn.addEventListener("click", () => {
    enviarEstadoComisionista(btn.dataset.estU, btn.dataset.estP);
  }));
  cont.querySelectorAll("[data-comm-edit-rack]").forEach(btn => btn.addEventListener("click", () => {
    abrirEditorComisionPercha(btn.dataset.commEditRack);
  }));

  // Ranking y RFM van en su propio contenedor, debajo del alta de comisionistas (no llevan listeners).
  const rankCont = document.getElementById("rankingComisiones");
  if (rankCont) rankCont.innerHTML = rankHtml + matrizComisionistasHtml(ranking);

  /* Los dos campos son el mismo numero visto al reves. Se espejan mientras se
     escribe: imposible dejar un reparto que no suma 100. */
  /* Clic en el nombre del promotor → abre el editor de comisionista (JFC 2026-08-27). */
  cont.querySelectorAll("[data-abrir-promotora]").forEach(a => {
    a.addEventListener("click", () => abrirEditorComisionista(a.dataset.abrirPromotora));
  });

  cont.querySelectorAll("[data-corregir]").forEach(btn => {
    const uid = btn.dataset.uid;
    const inAso = document.getElementById(`cor-aso-${uid}`);
    const inCasa = document.getElementById(`cor-casa-${uid}`);
    const msg = document.getElementById(`cor-msg-${uid}`);
    const limpio = (n) => Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
    if (inAso && inCasa) {
      let espejando = false;
      const espejo = (origen, destino) => origen.addEventListener("input", () => {
        if (espejando) return;
        const n = Number(origen.value);
        if (!Number.isFinite(n)) return;
        espejando = true;
        destino.value = String(limpio(100 - limpio(n)));
        espejando = false;
      });
      espejo(inAso, inCasa);
      espejo(inCasa, inAso);
    }
    btn.addEventListener("click", async () => {
      const pct = Number(inAso ? inAso.value : NaN);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        msg.style.color = "var(--rojo-ink)"; msg.textContent = "The percentage must be between 0 and 100.";
        return;
      }
      const motivo = (document.getElementById(`cor-mot-${uid}`) || {}).value || "";
      const incluirPagadas = !!(document.getElementById(`cor-todas-${uid}`) || {}).checked;
      if (!(await ocConfirm(
        `This month's sales at "${btn.dataset.nombre}" will be split ` +
        `${pct}% for the associate and ${(100 - pct).toFixed(2).replace(/\.?0+$/, "")}% for the house.` +
        (incluirPagadas ? "\n\nIncluding the ones you already marked as paid." : "\n\nOnly the unpaid ones.") +
        "\n\nThere's a record of what they said before."))) return;
      btn.disabled = true;
      msg.style.color = "var(--ink-soft)"; msg.textContent = "Applying…";
      let res, data;
      try {
        res = await fetch(`${API}/ubicaciones/${btn.dataset.corregir}/comisiones-del-mes`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ comisionPct: pct, motivo: motivo,
            quien: (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "",
            soloPendientes: !incluirPagadas }),
        });
        data = await res.json();
      } catch (err) {
        console.error("[corregirComision]", err);
        btn.disabled = false;
        msg.style.color = "var(--rojo-ink)"; msg.textContent = "Could not reach the server. NOTHING was changed.";
        return;
      }
      if (!res.ok) {
        btn.disabled = false;
        msg.style.color = "var(--rojo-ink)"; msg.textContent = data.error || "Could not apply the fix.";
        return;
      }
      msg.style.color = "var(--verde,#2f7a4f)";
      msg.textContent = `Done: ${data.corregidas} sale(s) fixed.`;
      setTimeout(() => cargarComisiones(), 900);
    });
  });

  // Animar termómetros después de que el HTML esté en el DOM.
  requestAnimationFrame(() => {
    document.querySelectorAll(".oc-thermo-fill").forEach(el => {
      el.style.width = (el.dataset.pct || 0) + "%";
    });
  });
}

async function exportarComisionesTotalCSV(){
  if (_ocMesComisiones) return exportarComisionesCSV();
  const from=window._ocComHistoryFrom||"",to=window._ocComHistoryTo||"";
  if(from&&to&&from>to){
    const _rangeMsg = document.documentElement.lang==="es"
      ?"Rango de fechas inválido: «Desde» debe ser anterior o igual a «Hasta»."
      :"Invalid date range: From must be on or before To.";
    if (typeof ocAlert === "function") await ocAlert(_rangeMsg); else alert(_rangeMsg);
    return; // Never download an apparently empty or zero-value financial CSV.
  }
  try {
    const res=await fetch(`${API}/ventas/todas?ubicacionId=todas`);
    if(!res.ok)throw Error("ventas-http");
    let sales=await res.json();
    if(!Array.isArray(sales)||!window.OCCommissionHistory)throw Error("ventas-invalid");
    // C247: the export honours the same cumulative filters as the screen.
    sales=window.OCCommissionHistory.filterSales({sales,from:window._ocComDesde||"",to:window._ocComHasta||"",filtros:window._ocComFiltros||{}});
    const report=window.OCCommissionHistory.project({sales,from,
      to,group:window._ocComHistoryGroup||"total",
      lang:document.documentElement.lang==="es"?"es":"en"});
    if(report.invalidRange)throw Error("commissions-invalid-date-range");
    const csvValue=(v,i)=>{
      let t=String(v==null?"":v);
      // C176 OWASP ASVS V1.2.10: text columns cannot become spreadsheet formulas.
      // The two right-hand monetary columns retain their legitimate numeric signs.
      if(i<3&&/^(?:[\s\u200B\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|[\t\r\n])/u.test(t))t="\t"+t;
      return /[",\n\r\t]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;
    };
    const rows=[["Fecha","Venta ID","Grupo","Ventas brutas","Comision registrada"]];
    report.rows.forEach(v=>{const g=report.groups.find(x=>x.id===v.group);rows.push([v.day,v.id,g?g.label:"",
      v.gross===null?"":v.gross.toFixed(2),v.commission===null?"":v.commission.toFixed(2)]);});
    const blob=new Blob(["\uFEFF"+rows.map(r=>r.map(csvValue).join(",")).join("\n")],{type:"text/csv;charset=utf-8;"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="comisiones-todas-fechas.csv";
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch(_) { const _expErr = document.documentElement.lang==="es"?"No se pudo exportar el historial.":"Could not export full history."; if (typeof ocAlert === "function") await ocAlert(_expErr); else alert(_expErr); }
}
// Rec 03: arma el resumen del día y lo abre en WhatsApp (wa.me, sin servidor).
// Ventas de hoy + comisiones pendientes + stock crítico. El dueño solo elige
// a quién enviarlo. La app le habla; no tiene que abrir nada más.
// Exportar comisiones a CSV (2026-08-27, portado de amigable-123). Descarga
// un archivo CSV con el desglose por percha del mes: percha, promotor, ventas,
// % asociado, comisión, % casa, neto, estado. Se abre en Excel/Sheets.
async function exportarComisionesCSV(){
  let filas, ventasTodas;
  try {
    [filas, ventasTodas] = await Promise.all([
      fetch(`${API}/liquidaciones?mes=${encodeURIComponent(_ocMesComisiones || "")}`).then(r => r.json()),
      fetch(`${API}/ventas/todas?ubicacionId=todas`).then(r => r.json()).catch(() => []),
    ]);
  }
  catch (_) { const _loadErr = document.documentElement.lang==="es"?"No se pudieron cargar las comisiones para exportar.":"Could not load commissions to export."; if (typeof ocAlert === "function") await ocAlert(_loadErr); else alert(_loadErr); return; }
  // Shell 371: el CSV exporta el MISMO mes que se esta viendo.
  const porProducto = agruparVentasPorProducto(ventasTodas, true, _ocMesComisiones, true);
  if ((!Array.isArray(filas) || !filas.length) && !porProducto.length) { const _emptyErr = document.documentElement.lang==="es"?"Aún no hay comisiones para exportar.":"No commissions to export yet."; if (typeof ocAlert === "function") await ocAlert(_emptyErr); else alert(_emptyErr); return; }
  const esc = (s) => {
    s=String(s==null?"":s);
    // Monthly CSV also contains externally named products, racks and payees.
    if(/^(?:[\s\u200B\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|[\t\r\n])/u.test(s))s="\t"+s;
    return /[",\n\r\t]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  };
  const cab = ["Rack","Commissionist/Artist/Promoter","Monthly sales","Associate %","Associate takes","House %","House keeps","Status"];
  const filasCSV = filas.map(f => [
    esc(f.ubicacion), esc(f.promotorNombre || ""),
    (f.ventasBrutas || 0).toFixed(2),
    (f.pctEfectivo != null ? f.pctEfectivo : (f.pctBase || 0)),
    (f.comisionSocio || 0).toFixed(2),
    (f.pctEfectivo != null ? (100 - f.pctEfectivo).toFixed(2) : (f.pctQuedaEnCasa || 0)),
    (f.netoDueno || 0).toFixed(2),
    esc(({ "sin ventas": "no sales", "pagado": "paid", "pendiente": "pending" })[f.estado] || f.estado)
  ].join(","));
  // JFC 2026-09-23: el CSV abre por producto; el bloque por percha va debajo.
  const cabP = ["Product","SKU","Rack","Associate","All units","All sales","Units with commission","Commission sales","Associate takes","House keeps","Still to pay","Shared rack house units","Shared rack house sales","Own rack units","Own rack sales"];
  const filasP = porProducto.map(d => [esc(d.producto), esc(d.sku), esc([...d.perchas].join(" / ")), esc([...d.asociados].join(" / ")),
    d.totalUnid, d.total.toFixed(2), d.unid, d.bruto.toFixed(2), d.socio.toFixed(2), d.casa.toFixed(2), d.pendSocio.toFixed(2), d.counterUnid, d.counterMonto.toFixed(2), d.propiasUnid, d.propiasMonto.toFixed(2)].join(","));
  const csv = "\uFEFF" + cabP.join(",") + "\n" + filasP.join("\n") + "\n\n" + cab.join(",") + "\n" + filasCSV.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "comisiones-" + ((filas && filas[0] && filas[0].mes) || _ocMesComisiones || new Date().toISOString().slice(0, 7)) + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function enviarResumenWhatsApp(){
  const [dash, liq, ventasTodas] = await Promise.all([
    fetch(`${API}/dashboard?ubicacionId=${ubicacionActual}`).then(r => r.json()).catch(() => ({})),
    fetch(`${API}/liquidaciones`).then(r => r.json()).catch(() => []),
    fetch(`${API}/ventas/todas?ubicacionId=todas`).then(r => r.json()).catch(() => []),
  ]);
  const rd = dash.resumenDia || {};
  const pend = (Array.isArray(liq) ? liq : []).filter(f => f.estado === "pendiente");
  const totalPend = pend.reduce((a, f) => a + (f.comisionSocio || 0), 0);
  const criticos = (dash.alertas || []).filter(a => a.estado === "rojo").slice(0, 3).map(a => a.mensaje);
  const L = ["*Daily summary — friendly-123*"];
  // v506: el mensaje que el dueno manda por WhatsApp no puede decir $0 si el monto es desconocido.
  L.push(rd.entra === null || rd.entra === undefined
    ? `Today's sales: amount pending, it could not be confirmed in ${rd.ventasCount ?? "—"} sale(s).`
    : `Today's sales: ${fmtMoney(rd.entra)} in ${rd.ventasCount ?? "—"} sale(s).`);
  // JFC 2026-09-23: los pendientes se detallan por producto (antes solo "N rack(s)").
  if (totalPend > 0) {
    L.push(`Pending commissions: ${fmtMoney(totalPend)}.`);
    agruparVentasPorProducto(ventasTodas, true).filter(d => d.pendSocio > 0).slice(0, 8)
      .forEach(d => L.push(`• ${d.producto}: ${fmtMoney(d.pendSocio)}`));
  }
  if (criticos.length){ L.push("Critical stock:"); criticos.forEach(c => L.push("• " + c)); }
  else L.push("No critical stock. Everything is fine.");
  window.open("https://wa.me/?text=" + encodeURIComponent(L.join("\n")), "_blank", "noopener,noreferrer");
}

// Mejora #5 (JFC 2026-07-16): resumen SEMANAL por WhatsApp, ofrecido solo (no
// enviado en automático — no existe forma de mandar WhatsApp sin que el
// dueno lo confirme, wa.me siempre abre la app para que el humano toque
// enviar). Se ofrece como maximo una vez cada 7 dias, con un toast chico y
// descartable — nunca bloquea el flujo ni se repite el mismo dia.
async function enviarResumenSemanalWhatsApp(){
  const [dash, liq] = await Promise.all([
    fetch(`${API}/dashboard?ubicacionId=${ubicacionActual}`).then(r => r.json()).catch(() => ({})),
    fetch(`${API}/liquidaciones`).then(r => r.json()).catch(() => []),
  ]);
  const rs = dash.resumenSemana || {};
  const pend = (Array.isArray(liq) ? liq : []).filter(f => f.estado === "pendiente");
  const totalPend = pend.reduce((a, f) => a + (f.comisionSocio || 0), 0);
  const criticos = (dash.alertas || []).filter(a => a.estado === "rojo").slice(0, 5).map(a => a.mensaje);
  const L = [t("weekly.msgTitle")];
  L.push(tf("weekly.msgSales", { amount: fmtMoney(rs.entra || 0), count: rs.ventasCount || 0 }));
  if (totalPend > 0) L.push(tf("weekly.msgPending", { amount: fmtMoney(totalPend), count: pend.length }));
  if (criticos.length){ L.push(t("weekly.msgCritical")); criticos.forEach(c => L.push("• " + c)); }
  else L.push(t("weekly.msgNoCritical"));
  const mensaje = L.join("\n");
  if (navigator.share) { try { await navigator.share({ text: mensaje }); return; } catch (_) {} }
  // (2026-07-17) el resumen semanal es "para ti": si el dueno registro su
  // WhatsApp en Avanzado, se abre directo a su propio numero — cero pasos extra.
  const numPropio = (window.OCSecure && window.OCSecure.leerWhatsapp && String(window.OCSecure.leerWhatsapp() || "").replace(/\D/g, "")) || "";
  // Guard: sin numero registrado, wa.me abre picker de contactos — el resumen
  // podria acabar en el chat equivocado. Mejor avisar y abrir picker consciente.
  window.open("https://wa.me/" + (numPropio || "") + "?text=" + encodeURIComponent(numPropio ? mensaje : mensaje + "\n\n(" + t("weekly.noWhatsappHint") + ")"), "_blank", "noopener,noreferrer");
}

function ofrecerResumenSemanalSiToca(){
  if (!window.OCAuth || window.OCAuth.rolActual() !== "dueno") return;
  if (window.OCAuth.esDemo && window.OCAuth.esDemo()) return;
  let ultimo = 0;
  try { ultimo = Number(localStorage.getItem("f123_resumen_semanal_ofrecido") || 0); } catch (_) {}
  if (Date.now() - ultimo < 7 * 86400000) return;
  // (2026-07-17) el sello de 'ya ofrecido' se guarda al RESPONDER, no al pintar —
  // si el toast falla, la oferta no se quema por 7 dias.
  const toast = document.createElement("div");
  /* 2026-09-26 (revision Linus, Bloque 4): antes bottom:16px con z-index 9500 TAPABA la barra
     de navegacion inferior del telefono; no se podia salir de Advanced sin contestar. Ahora en
     telefono va encima de la barra (--nav-h) y en tablet/PC a la derecha del riel lateral. */
  const _conRiel = window.matchMedia && window.matchMedia("(min-width:768px)").matches;
  toast.style.cssText = "position:fixed;" + (_conRiel ? "bottom:16px;left:calc(var(--sidebar-w, 220px) + 16px);" : "bottom:calc(var(--nav-h, 78px) + 12px);left:16px;") + "right:16px;max-width:420px;margin:0 auto;background:#0F1923;border:2px solid #25D366;border-radius:10px;padding:14px 16px;z-index:9500;box-shadow:0 8px 30px #060d14;";
  toast.innerHTML = `<p style="color:#F8F9FB !important;-webkit-text-fill-color:#F8F9FB !important;font-size:14px;margin:0 0 10px;font-weight:700;">${t("weekly.nudgeTitle")}</p>
    <div style="display:flex;gap:8px;">
      <button id="oc-resumen-sem-si" style="flex:1;min-height:44px;border:none;border-radius:7px;background:#25D366;color:#04210f !important;-webkit-text-fill-color:#04210f !important;font-weight:700;cursor:pointer;">${t("weekly.nudgeSend")}</button>
      <button id="oc-resumen-sem-no" style="min-height:44px;padding:0 14px;border:2px solid #5294AC;border-radius:7px;background:transparent;color:#F8F9FB !important;-webkit-text-fill-color:#F8F9FB !important;cursor:pointer;">${t("weekly.nudgeNotNow")}</button>
    </div>`;
  document.body.appendChild(toast);
  toast.querySelector("#oc-resumen-sem-si").addEventListener("click", () => { try { localStorage.setItem("f123_resumen_semanal_ofrecido", String(Date.now())); } catch (_) {} enviarResumenSemanalWhatsApp(); toast.remove(); });
  toast.querySelector("#oc-resumen-sem-no").addEventListener("click", () => { try { localStorage.setItem("f123_resumen_semanal_ofrecido", String(Date.now())); } catch (_) {} toast.remove(); });
}
/* DORMANT (JFC 2026-09-24): la oferta semanal ya no salta al hacer login. Se ofrece
   al entrar a Advanced (avisosRutinariosDeAvanzado). NO volver a colgarla del login:
   test/modales-advanced.test.js lo vigila. Lo que habia: un listener del evento de
   login que llamaba a ofrecerResumenSemanalSiToca con 1,2 s de retardo. */

/* AVISOS RUTINARIOS SOLO EN ADVANCED — REGLA DURA JFC 2026-09-24 (DECISIONES-JFC.md
   "Modales y avisos rutinarios"). Recordatorio/confirmacion de respaldo y oferta de
   resumen semanal se ofrecen SOLO cuando el usuario entra a Advanced (pidio mas
   profundidad) y su rol tiene clearance (dueno o admin/encargado nombrado). Cada
   aviso ademas se calla si Advanced ya no esta en pantalla. Agregar aqui cualquier
   aviso rutinario nuevo; nunca en oc-login ni al arrancar. */
function avisosRutinariosDeAvanzado(){
  try {
    const rol = window.OCAuth && window.OCAuth.rolActual && window.OCAuth.rolActual();
    if (rol !== "dueno" && rol !== "admin") return;
    // Una vez por sesion: cargarAvanzado tambien corre al repintar (idioma, sync) y no debe re-ofrecer.
    if (window._ocAvisosAvanzadoHechos) return;
    window._ocAvisosAvanzadoHechos = true;
    try { if (window.OCBackupScheduler && window.OCBackupScheduler.chequearAlArrancar) window.OCBackupScheduler.chequearAlArrancar(); } catch (_) {}
    setTimeout(() => {
      const v = document.getElementById("vista-avanzado");
      if (v && v.classList.contains("activa")) ofrecerResumenSemanalSiToca();
    }, 1200);
  } catch (_) {}
}

// MEJORA 3 — Recibo instantáneo al pagar comisión.
// Después de marcar como pagado, la app arma un mini-recibo en WhatsApp listo
// para enviarle a la asociada/socio. Un toque cierra el ciclo sin salir de la app.
// ============================================================================
// EVALUACIÓN DE CLIENTES (2026-07-08)
// El negocio evalúa en 2 ejes: Trato y Confiabilidad (-1/0/+1).
// Dueño y encargados pueden evaluar; la atribución va en el historial.
// ============================================================================
// EVALUACIÓN DE CLIENTES (JFC 2026-08-06, portado de amigable-123) — escala
// 1-5: estrella=confiabilidad, corazon=trato. Tap acumulativo: tocar el mismo
// valor N ya encendido -> limpia (0 = sin calificar). Actualizacion optimista
// del icono en pantalla; cargarClientes() refresca a los 300ms.
async function evaluarCliente(clienteId, campo, valor, btn) {
  if (btn) btn.disabled = true;
  const _lockKey = clienteId + ":" + campo;
  evaluarCliente._locks = evaluarCliente._locks || new Set;
  if (evaluarCliente._locks.has(_lockKey)) { if (btn) btn.disabled = false; return; }
  evaluarCliente._locks.add(_lockKey);
  let _row = null, _valorAnterior = 0;
  try {
    if (btn && btn.parentElement) {
      const row = btn.closest(".oc-rate-row") || btn.parentElement;
      _row = row;
      const currentVal = parseInt(row.dataset.valor || "0", 10);
      _valorAnterior = currentVal;
      if (currentVal === valor) valor = 0;
      row.dataset.valor = String(valor);
      try {
        const iconoFn = campo === "trato" ? svgHeartR : svgStarR;
        row.querySelectorAll(".oc-rate-btn").forEach((b, i) => { b.innerHTML = iconoFn(i + 1 <= valor, 20); });
      } catch(_) {}
    }
    const quien = (window.OCAuth && window.OCAuth.usuarioActual && window.OCAuth.usuarioActual().nombre) || "Sistema";
    const horaInput = document.getElementById(`oc-inc-${clienteId}`);
    const horaIncidente = (valor >= 1 && valor <= 2 && horaInput) ? horaInput.value || null : null;
    const body = { quien, horaIncidente };
    body[campo] = valor;
    const res = await fetch(`${API}/clientes/${clienteId}/evaluacion`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    if (res.ok) {
      const wrap = document.getElementById(`oc-inc-wrap-${clienteId}`);
      if (wrap) wrap.style.display = (valor >= 1 && valor <= 2) ? "flex" : "none";
      setTimeout(cargarClientes, 300);
    } else {
      console.warn("[evaluarCliente] PATCH no-ok:", res.status, clienteId, campo, valor);
      if (_row) {
        _row.dataset.valor = String(_valorAnterior);
        try {
          const iconoFn = campo === "trato" ? svgHeartR : svgStarR;
          _row.querySelectorAll(".oc-rate-btn").forEach((b, i) => { b.innerHTML = iconoFn(i + 1 <= _valorAnterior, 20); });
        } catch(_) {}
      }
      setTimeout(cargarClientes, 50);
    }
  } catch(e) {
    console.error("Error evaluando cliente:", e);
    if (_row) {
      _row.dataset.valor = String(_valorAnterior);
      try {
        const iconoFn = campo === "trato" ? svgHeartR : svgStarR;
        _row.querySelectorAll(".oc-rate-btn").forEach((b, i) => { b.innerHTML = iconoFn(i + 1 <= _valorAnterior, 20); });
      } catch(_) {}
    }
    setTimeout(cargarClientes, 400);
  } finally {
    evaluarCliente._locks.delete(_lockKey);
    if (btn) btn.disabled = false;
  }
}

async function despedirCliente(clienteId, nombre) {
  if (!(await ocConfirm(`Fire ${nombre}? They will no longer appear in the sales selector.\nYou can reactivate them later from this section.`))) return;
  try {
    const quien = (window.OCAuth && window.OCAuth.usuarioActual && window.OCAuth.usuarioActual().nombre) || "Sistema";
    await fetch(`${API}/clientes/${clienteId}/despedir`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quien }) });
    cargarClientes();
  } catch(e) { console.error("Error despidiendo cliente:", e); }
}

// Borrar cliente por completo (JFC 2026-08-27). Solo dueño/admin. El borrado
// queda SIEMPRE en el registro de auditoría (mov "cliente-borrado").
async function borrarCliente(clienteId, nombre) {
  if (!(await ocConfirm(`Delete ${nombre} permanently?\n\nThis removes them from the customer list and the sales selector. The deletion is recorded in the audit log (who, whom, when).`))) return;
  try {
    const quien = (window.OCAuth && window.OCAuth.usuarioActual && window.OCAuth.usuarioActual().nombre) || "Sistema";
    const res = await fetch(`${API}/clientes/${clienteId}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quien }) });
    if (!res.ok) { const r = await res.json().catch(() => ({})); await ocAlert(r.error || "Could not delete the customer."); return; }
    cargarClientes();
  } catch(e) { console.error("Error borrando cliente:", e); }
}

async function reactivarCliente(clienteId, nombre) {
  try {
    const quien = (window.OCAuth && window.OCAuth.usuarioActual && window.OCAuth.usuarioActual().nombre) || "Sistema";
    await fetch(`${API}/clientes/${clienteId}/reactivar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quien }) });
    cargarClientes();
  } catch(e) { console.error("Error reactivando cliente:", e); }
}

/* ESTADO DE CUENTA DEL COMISIONISTA, paso 2 (JFC 2026-09-24, benchmark #1).
   Ver PLAN-ESTADO-DE-CUENTA-COMISIONISTA-2026-09-24.md y docs/estado-cifrado.js.
   - Solo dueno/admin. Arma el mes que se esta viendo, SOLO de esa percha/persona.
   - Lista blanca en OCEstado.armar: nunca clientes, costos, PIN ni licencia.
   - Vencimiento a eleccion en cada envio (7 o 30 dias): sin disyuntiva fija.
   - Abre WhatsApp con el enlace listo; la persona toca enviar. Sin telefono,
     abre WhatsApp para elegir el contacto. Si el navegador bloquea la ventana,
     copia el enlace y lo dice. Nada viaja a un servidor. */
/* 2026-09-26 (auditoria de Commissions): el estado de cuenta es POR PERSONA. Antes sumaba
   todas las ventas con comision de la percha a nombre de la persona fija: si en la percha
   de Ana se eligio a Beto en una venta, Ana recibia los 20 de Beto y Beto no tenia estado
   de cuenta. promotoraId opcional = la persona del reparto; sin el, la persona fija. */
async function enviarEstadoComisionista(ubicacionId, promotoraId){
  const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
  try {
    const rol = (window.OCAuth && window.OCAuth.rolActual) ? window.OCAuth.rolActual() : "";
    if (rol !== "dueno" && rol !== "admin") { await ocAlert(es ? "Solo el dueño o un admin puede enviar estados de cuenta." : "Only the owner or an admin can send statements."); return; }
    if (!window.OCEstado) { await ocAlert(es ? "Este navegador no puede generar el estado de cuenta." : "This browser cannot build the statement."); return; }
    const mesQ = _ocMesComisiones ? "?mes=" + encodeURIComponent(_ocMesComisiones) : "";
    const [liqs, ventas, proms] = await Promise.all([
      fetch(`${API}/liquidaciones${mesQ}`).then(r => r.ok ? r.json() : []),
      fetch(`${API}/ventas/todas?ubicacionId=${encodeURIComponent(ubicacionId)}`).then(r => r.ok ? r.json() : []),
      fetch(`${API}/promotoras`).then(r => r.ok ? r.json() : [])
    ]);
    const f = (Array.isArray(liqs) ? liqs : []).find(x => x.ubicacionId === ubicacionId);
    const _personaId = promotoraId || (f && f.promotoraId) || null;
    const pr = f && _personaId ? (Array.isArray(proms) ? proms : []).find(x => x.id === _personaId) : null;
    if (!f || !pr) { await ocAlert(es ? "Esta percha no tiene comisionista asignado." : "This shelf has no commissionist assigned."); return; }
    const _todas = Array.isArray(ventas) ? ventas : [];
    const _deLaPersona = (v) => !!v && (v.promotoraId || f.promotoraId || null) === _personaId;
    const vs = _todas.filter(v => v.mes === f.mes && Number(v.comisionAsociado) > 0 && v.modoComision !== "counter" && _deLaPersona(v));
    const nombreProd = {}; vs.forEach(v => { nombreProd[v.id] = v.productoNombre; });
    let lineas = vs.map(v => ({ fecha: String(v.fecha || "").slice(0, 10), producto: v.productoNombre, cantidad: v.cantidad, comision: v.comisionAsociado, pagada: !!v.liquidada, medio: v.medioPagoComision || null }));
    let ajustes = (f.ajustes || []).filter(a => _deLaPersona(_todas.find(v => v.id === a.ventaId))).map(a => ({ fecha: String(a.fecha || "").slice(0, 10), producto: nombreProd[a.ventaId] || (es ? "Devolución" : "Return"), comision: a.montoComisionSocio, pagada: !!a.liquidada }));
    const r2 = (n) => Math.round(n * 100) / 100;
    let sumaCom = vs.reduce((s, v) => s + (Number(v.comisionAsociado) || 0), 0) + ajustes.reduce((s, a) => s + (Number(a.comision) || 0), 0);
    let pendiente = vs.filter(v => !v.liquidada).reduce((s, v) => s + (Number(v.comisionAsociado) || 0), 0) + ajustes.filter(a => !a.pagada).reduce((s, a) => s + (Number(a.comision) || 0), 0);
    let totalVendido = vs.reduce((s, v) => s + (Number(v.precioUnit) || 0) * (Number(v.cantidad) || 0), 0);
    /* 2026-10-06: external statements must reconcile with the money card,
       including partial payments, assistants and retroactive adjustments. The
       older projection remains readable for a mixed-shell/offline transition. */
    if (Array.isArray(f.payoutStatementLines)) {
      const own = f.payoutStatementLines.filter(o => o.payeeId === _personaId);
      const project = o => ({ fecha:String(o.fecha || "").slice(0,10), producto:o.producto,
        cantidad:o.cantidad, comision:o.earnedCents / 100, pagado:o.paidCents / 100,
        pendiente:o.dueCents / 100, pagada:o.dueCents === 0 && !o.heldCents, medio:o.medio }); // retenido no es pagado (2026-10-07)
      lineas = own.filter(o => o.kind === "sale").map(project);
      ajustes = own.filter(o => o.kind === "adjustment" || o.kind === "void").map(project); // void = venta anulada despues de pagarse
      sumaCom = own.reduce((s,o) => s + o.earnedCents, 0) / 100;
      pendiente = own.reduce((s,o) => s + o.dueCents, 0) / 100;
      totalVendido = [...new Map(own.filter(o => o.kind === "sale").map(o => [o.sourceId,o.brutoCents])).values()].reduce((s,c) => s + c, 0) / 100;
    }
    const dias = await _ocModalMostrar(
      es ? `Estado de cuenta de ${pr.nombre} (${_ocMesEtiqueta(f.mes)}). ¿Cuánto tiempo funciona el enlace?` : `Statement for ${pr.nombre} (${_ocMesEtiqueta(f.mes)}). How long should the link work?`,
      [{ label: t("common.cancel"), value: false }, { label: es ? "7 días" : "7 days", value: 7 }, { label: es ? "30 días" : "30 days", value: 30 }]);
    if (!dias) return;
    const _neg = document.getElementById("oc-negocio-nombre");
    const negocio = (_neg && !_neg.hasAttribute("data-i18n")) ? _neg.textContent.trim() : "";
    const frag = await window.OCEstado.cifrar({
      nombre: String(pr.nombre || "").trim().split(/\s+/)[0], negocio, mes: f.mes, lineas, ajustes,
      totalVendido: r2(totalVendido),
      totalComision: r2(sumaCom), totalPendiente: r2(pendiente), totalPagado: r2(sumaCom - pendiente), venceDias: dias
    });
    const link = new URL("estado.html", location.href).href.split("#")[0] + "#" + frag;
    const primer = String(pr.nombre || "").trim().split(/\s+/)[0] || "";
    const msg = es ? `Hola ${primer}, tu estado de cuenta de ${_ocMesEtiqueta(f.mes)}: ${link} (el enlace vence en ${dias} días)`
                   : `Hi ${primer}, your statement for ${_ocMesEtiqueta(f.mes)}: ${link} (the link expires in ${dias} days)`;
    const tel = String(pr.telefono || "").replace(/\D/g, "");
    const w = window.open("https://wa.me/" + (tel.length >= 7 ? tel : "") + "?text=" + encodeURIComponent(msg), "_blank", "noopener");
    if (!w) {
      await navigator.clipboard.writeText(link);
      await ocAlert(es ? "El navegador bloqueó WhatsApp. Copié el enlace: pégalo en el chat de " + primer + "." : "The browser blocked WhatsApp. The link is copied: paste it in your chat with " + primer + ".");
    }
  } catch (e) {
    console.warn("[estado de cuenta]", e && e.message);
    await ocAlert(es ? "No se pudo generar el estado de cuenta. No se envió nada." : "Could not build the statement. Nothing was sent.");
  }
}

/* Diccionario de textos de dinero de Commissions (Generado/Pagado/Por pagar, Registrar pago...). Una sola fuente
   para las tarjetas de persona (personaMoneyHtml) y la ficha de producto: no depende de que By rack se haya pintado.
   Para cambiar un rotulo se cambia aqui y cambia en los dos lugares. */
function _ocMoneyDict(){
  const esMoney = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
  return esMoney ? {people:"Personas por liquidar · Reparto entre personas este mes", earned:"Generado", paid:"Pagado", due:"Por pagar", edit:"✎ Editar trato", statement:"Enviar estado", pay:() => t("comm.recordPartial"), history:"Historial de pagos", none:"ninguno todavía", noPayments:"No hay pagos registrados para esta persona en este período.", balance:"¿Qué compone este saldo?", partial:"pago parcial", dueState:"pendiente", paidState:"pagado"} : {people:"People to settle · Split between people this month", earned:"Earned", paid:"Paid", due:"Still due", edit:"✎ Edit deal", statement:"Send statement", pay:() => t("comm.recordPartial"), history:"Payment history", none:"none yet", noPayments:"No payments recorded for this person in this period.", balance:"What makes up this balance?", partial:"partially paid", dueState:"due", paidState:"paid"};
}
/* UN PAGO A LA VEZ (auditoria 2026-10-07, punto 1). Mientras un pago de la misma percha y
   persona esta abierto o en vuelo, otro clic se ignora: el doble toque ya no abre un segundo
   pago. La clave idempotente (opId) se guarda por INTENCION (percha, mes, persona, ventas,
   saldo mostrado, monto y medio) y se reutiliza hasta recibir respuesta del backend; si la red
   falla, el reintento manda la MISMA clave y el backend devuelve el pago ya hecho en vez de
   duplicarlo. Tras una respuesta la clave se descarta: un pago identico posterior es nuevo. */
const _ocPagosEnCurso = new Set();
const _ocPagoClaves = new Map();
async function marcarComisionPagada(ubicacionId, promotorNombre, monto, payeeId, alcance){
  const _cerrojo = [ubicacionId, payeeId || "_", (alcance && alcance.sourceIds || []).join(",")].join("|");
  if (_ocPagosEnCurso.has(_cerrojo)) return;
  _ocPagosEnCurso.add(_cerrojo);
  try { return await _marcarComisionPagadaUnaVez(ubicacionId, promotorNombre, monto, payeeId, alcance); }
  finally { _ocPagosEnCurso.delete(_cerrojo); }
}
async function _marcarComisionPagadaUnaVez(ubicacionId, promotorNombre, monto, payeeId, alcance){
  /* v454: `alcance` = { sourceIds, producto } paga SOLO esas ventas (ficha de producto). El nombre del producto va en los
     textos de confirmacion; el backend (planPayout.sourceIds) limita el pago a esas ventas. Sin `alcance` todo igual que antes. */
  if (alcance && alcance.producto) promotorNombre = (promotorNombre || "") + " · " + alcance.producto;
  // Shell 371: se paga el mes que se esta viendo; el mismo mes va al backend y al recibo.
  const _mesPago = (alcance && alcance.mes) || _ocMesComisiones || "";
  const _mesPagoTxt = _mesPago ? _ocMesEtiqueta(_mesPago) : "this month";
  /* MEDIO DE PAGO (JFC 2026-09-24, benchmark #4): la misma confirmacion de siempre,
     pero pregunta COMO se pago. Cancelar sigue sin sellar nada. */
  const _esP = !!(window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === "es");
  const medioPago = await _ocModalMostrar(
    `${t("comm.paymentChoice")} ${promotorNombre || (_esP ? "persona" : "them")} · ${_mesPagoTxt}.`,
    [
      { label: t("common.cancel"), value: false },
      { label: _esP ? "Efectivo" : "Cash", value: "efectivo" },
      { label: _esP ? "Transferencia" : "Transfer", value: "transferencia" },
      { label: _esP ? "Cheque" : "Check", value: "cheque" },
      { label: _esP ? "Otro" : "Other", value: "otro" },
      { label: t("comm.leavePending"), value: "dejar-pendiente" }
    ], { wrap: true });
  if (!medioPago) return;
  /* JFC 2026-10-08: leaving money owed is not a payout or credit issuance.
     Preserve the debt and historical credito-tienda facts; purchase redemption
     belongs to the separately approved shared-validation work. */
  if (medioPago === "dejar-pendiente") {
    await ocAlert(tf("comm.leavePendingInfo", { amount: fmtMoney(Number(monto) || 0), name: promotorNombre || (_esP ? "la persona" : "them") }));
    return;
  }

  /* Payout Ledger v1: el efectivo realmente entregado es un dato financiero,
     no se infiere del saldo visible. Permitimos pago parcial, pero jamás cero,
     centavos fraccionarios ni sobrepago. El backend vuelve a validar todo. */
  const _montoDebido = Number(monto) || 0;
  const _montoTexto = await ocPrompt(
    _esP
      ? `${t("comm.amountChoice")} Monto del pago a ${promotorNombre || "la persona"}. Saldo pendiente: ${fmtMoney(_montoDebido)}. Pagar saldo completo: ${fmtMoney(_montoDebido)}`
      : `${t("comm.amountChoice")} Payment amount for ${promotorNombre || "them"}. Amount due: ${fmtMoney(_montoDebido)}. Pay full balance: ${fmtMoney(_montoDebido)}`,
    _montoDebido.toFixed(2)
  );
  if (_montoTexto == null) return;
  const _montoNumero = Number(String(_montoTexto).trim().replace(",", "."));
  const amountCents = Math.round(_montoNumero * 100);
  const _debidoCents = Math.round(_montoDebido * 100);
  if (!Number.isFinite(_montoNumero) || amountCents <= 0 || Math.abs(_montoNumero * 100 - amountCents) > 0.000001) {
    await ocAlert(_esP ? "Escribe un monto válido con máximo dos decimales." : "Enter a valid amount with no more than two decimal places.");
    return;
  }
  if (amountCents > _debidoCents) {
    await ocAlert(_esP ? "El pago no puede ser mayor que el saldo pendiente." : "Payment cannot exceed the amount due.");
    return;
  }

  // #19: capturamos el desglose ANTES de sellar para rotular los items exactos del payout.
  const detalle = (window._ocLiqDet && window._ocLiqDet[ubicacionId]) || [];
  /* Una acción humana = una clave idempotente. Sin esto dos pagos parciales
     sucesivos podían parecer el mismo retry al backend porque cubren las mismas
     ventas. El backend además vuelve a comprobar el saldo antes de escribir. */
  const _intencion = [ubicacionId, _mesPago, payeeId || "_", (alcance && alcance.sourceIds || []).join(","), _debidoCents, amountCents, medioPago].join("|");
  let opId = _ocPagoClaves.get(_intencion);
  if (!opId) {
    opId = (window.crypto && typeof window.crypto.randomUUID === "function")
      ? window.crypto.randomUUID()
      : ("ui-pay-" + Date.now() + "-" + Math.random().toString(36).slice(2));
    _ocPagoClaves.set(_intencion, opId);
  }
  let res, r;
  try {
    res = await fetch(`${API}/liquidaciones/${ubicacionId}/marcar-pagado`, {
      method: "POST",
      body: JSON.stringify({ mes: _mesPago, medioPago, payeeId: payeeId || null, amountCents, opId, paidAt: new Date().toISOString(), sourceIds: alcance && alcance.sourceIds ? alcance.sourceIds : undefined }), // sourceIds solo con ficha de producto (undefined no viaja en JSON)
      headers: { "Content-Type": "application/json" }
    });
    r = await res.json();
    _ocPagoClaves.delete(_intencion); // hubo respuesta: la clave cumplio su trabajo
  } catch (err) {
    console.error("[marcarComisionPagada]", err);
    await ocAlert("Could not reach the server. The payment was NOT recorded. Check your connection and try again.");
    return;
  }
  if (!res.ok) { await ocAlert(r.error || "Could not mark the payment."); return; }
  cargarComisiones();
  const _montoRegistrado = Number(r && r.amount != null ? r.amount : monto) || 0;
  const _nombreRegistrado = String((r && r.payeeName) || promotorNombre || "");
  const _saldoRestante = Math.max(0, _montoDebido - _montoRegistrado);
  const _saldoAFavor = _saldoRestante > 0 ? tf("comm.remainingBalance", { amount: fmtMoney(_saldoRestante) }) : "";
  // Recibo: usa lo que el ledger ACABA de registrar, no un total viejo de la tarjeta.
  if (_nombreRegistrado && _montoRegistrado > 0) {
    const neg = (function(){ try { const s = document.getElementById("oc-negocio-nombre"); return s ? s.textContent.trim() : ""; } catch(_){ return ""; } })();
    const mes = _mesPago ? _ocMesEtiqueta(_mesPago) : new Date().toLocaleDateString("es", { month: "long", year: "numeric" });
    // #19: lineas del desglose — "de qué ventas exactas". Cada producto con
    // unidades y comisión, para que el socio concilie sin preguntar.
    const detallePersona = detalle.filter(d => !payeeId || String(d.payeeId || "") === String(payeeId));
    const _itemsPayout = Array.isArray(r && r.items) ? r.items : [];
    const lineasDet = _itemsPayout.map(it => {
      const d = detallePersona.find(x =>
        (it.kind === "sale" && String(x.ventaId || "") === String(it.sourceId || "")) ||
        (it.kind === "adjustment" && String(x.ajusteId || "") === String(it.sourceId || ""))
      );
      const etiqueta = d ? `${d.cantidad}× ${d.producto}` : (it.kind === "adjustment" ? "Adjustment / return" : (it.kind === "void" ? "Voided after payment" : "Commissioned sale"));
      const signo = it.offset ? "-" : "";
      return `• ${etiqueta} — ${signo}${fmtMoney((Number(it.amountCents) || 0) / 100)}`;
    });
    const recibo = [
      `*Commission payment confirmed*`,
      `Asociado/a: ${_nombreRegistrado}`,
      `Monto: ${fmtMoney(_montoRegistrado)}`,
      `Pagado con: ${({ efectivo: "efectivo", transferencia: "transferencia", cheque: "cheque", "credito-tienda": "crédito en tienda", otro: "otro" })[medioPago] || medioPago}`,
      _saldoAFavor,
      `Mes: ${mes}`,
      neg ? `Negocio: ${neg}` : "",
      lineasDet.length ? `` : "",
      lineasDet.length ? `*Detalle del pago:*` : "",
      ...lineasDet,
      ``,
      `Gracias por tu trabajo este mes. — friendly-123`,
    ].filter(Boolean).join("\n");
    if (await ocConfirm(_esP ? `Pago registrado: ${fmtMoney(_montoRegistrado)} para ${_nombreRegistrado}. Por pagar: ${fmtMoney(_saldoRestante)}. ${_saldoAFavor} ¿Enviar recibo por WhatsApp?` : `Payment recorded: ${fmtMoney(_montoRegistrado)} for ${_nombreRegistrado}. Still due: ${fmtMoney(_saldoRestante)}. ${_saldoAFavor} Send receipt via WhatsApp?`, { cancelLabel: _esP ? "Salir" : "Exit" /* JFC 2026-10-08: "Cancel" sonaba a anular el pago ya registrado */ })) {
      window.open("https://wa.me/?text=" + encodeURIComponent(recibo), "_blank");
    }
  }
}

// --- VISTA AVANZADO ---
// --- Selector de zona horaria (Microcirugia USA-ready 2026-07-15) ---
// Zonas más comunes de USA + la detectada por el navegador (para que un
// dueño en, digamos, Denver, no tenga que buscarla en una lista larga).
// El valor se guarda en localStorage("oc_timezone"); mock-backend.js y
// server.js lo leen ahí para decidir qué cuenta como "hoy". Vacío = auto.
const TIMEZONES_COMUNES = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu",
];
// --- Indicador offline (Microcirugia USA-ready 2026-07-15) ---
// El service worker ya soporta trabajar sin conexion, pero no habia forma
// visible de saber si una venta se guardo local o si de plano no hay señal.
(function () {
  const badge = document.getElementById("oc-offline-badge");
  function actualizar() { if (badge) badge.style.display = navigator.onLine ? "none" : "flex"; }
  window.addEventListener("online", actualizar);
  window.addEventListener("offline", actualizar);
  actualizar();
})();


function inicializarSelectorTimezone(){
  const sel = document.getElementById("selectTimezone");
  if (!sel || sel.dataset.ocListo) return;
  sel.dataset.ocListo = "1";
  const detectada = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zonas = TIMEZONES_COMUNES.includes(detectada) ? TIMEZONES_COMUNES : [detectada, ...TIMEZONES_COMUNES];
  sel.innerHTML = `<option value="">${t("adv.timezoneAuto")} — ${detectada}</option>` +
    zonas.map(z => `<option value="${z}">${z}</option>`).join("");
  sel.value = localStorage.getItem("f123_timezone") || "";
  sel.addEventListener("change", () => {
    const msg = document.getElementById("msgTimezone");
    if (sel.value) localStorage.setItem("f123_timezone", sel.value);
    else localStorage.removeItem("f123_timezone");
    msg.style.color = "var(--verde)";
    msg.textContent = t("adv.timezoneSaved");
    cargarAvanzado();
  });
}

async function cargarGastosMensuales(){
  const input = document.getElementById("inputGastosMensuales");
  const msg = document.getElementById("msgGastos");
  const btn = document.getElementById("btnGuardarGastos");
  const selectorWrap = document.getElementById("gastosSelectorWrap");
  msg.textContent = "";

  // Reforzado (JFC 2026-07-18): mismo patron que cargarActividad() (Microcirugia
  // 12) — sin este guard, un fallo de red aqui dejaba el resto de Avanzado sin
  // cargar (esta funcion es un await dentro de cargarAvanzado). Ahora se avisa
  // claro y no arrastra el fallo al resto del panel.
  let data;
  try {
    const res = await fetch(`${API}/configuracion/gastos?ubicacionId=${ubicacionActual}`);
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch (err) {
    console.error("[cargarGastosMensuales]", err);
    msg.style.color = "var(--rojo-ink)";
    msg.textContent = "Could not load expenses. Check your connection and try again.";
    return;
  }
  input.value = data.gastosMensuales;

  if (ubicacionActual === "todas"){
    input.disabled = true;
    btn.disabled = true;
    msg.textContent = `This total covers ${fmtMoney(data.gastosMensuales)} across all your locations. Pick one below to edit.`;
    // Antes esto solo mostraba un mensaje y el dueño tenía que acordarse de
    // subir hasta el selector del header — muchos pensaban que la caja
    // estaba rota. Ahora el selector vive aquí mismo, al lado del problema.
    selectorWrap.style.display = "block";
    const sel = document.getElementById("gastosUbicSelector");
    sel.innerHTML = ubicaciones.map(u => `<option value="${u.id}">${escHtml(u.nombre)}</option>`).join("");
    if (!sel.dataset.ocListo) {
      sel.dataset.ocListo = "1";
      sel.addEventListener("change", () => {
        document.getElementById("selectUbicacion").value = sel.value;
        ubicacionActual = sel.value;
        cargarGastosMensuales();
      });
    }
  } else {
    input.disabled = false;
    btn.disabled = false;
    selectorWrap.style.display = "none";
  }
}

document.getElementById("btnGuardarGastos").addEventListener("click", async () => {
  const input = document.getElementById("inputGastosMensuales");
  const msg = document.getElementById("msgGastos");
  const res = await fetch(`${API}/configuracion/gastos`, {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ ubicacionId: ubicacionActual, gastosMensuales: Number(input.value) })
  });
  const data = await res.json();
  if (!res.ok){
    msg.style.color = "var(--rojo-ink)";
    msg.textContent = data.error;
    return;
  }
  msg.style.color = "var(--verde)";
  msg.textContent = t("adv.savedUpdatingPL");
  cargarAvanzado();
});

function volverArribaAvanzado() {
  const sec = document.getElementById("vista-avanzado");
  if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* DEEP-LINK DE EDICIÓN (JFC 2026-09-10, #6). El dashboard es un VISOR; para editar
   con calma (p.ej. corregir el precio de una venta ya asentada y cuadrar la
   ganancia real, como pide Belén) pone un lapicito que abre la app aquí, en su
   editor PROBADO, vía el hash #editar=venta:<id>. No se re-implementa dinero en el
   dashboard: se reusa el editor de la app (que ya valida y es solo dueño/admin).
   Extensible: #editar=producto:<id> abre el inventario en ese producto. */
async function procesarDeepLinkEditar() {
  var _hashEditar = location.hash || "";
  var m = _hashEditar.match(/#editar=([a-z]+):([^&]+)/i);
  if (!m) return;
  var tipo = m[1].toLowerCase(), id = decodeURIComponent(m[2]);
  // El enlace de producto conserva su alcance mientras el teclado espera login.
  // oc-login reintenta; consumirlo antes dejaría al admin sin la ficha elegida.
  var _sinSesionCom = tipo === "comisiones" && (!window.OCAuth || !window.OCAuth.rolActual());
  if ((tipo === "venta" || tipo === "comisionproducto" || window.parent !== window) && (!window.OCAuth || !window.OCAuth.rolActual())) return;
  var _mesEditarM = _hashEditar.match(/[&?]mes=(\d{4}-(?:0[1-9]|1[0-2]))(?:&|$)/i);
  var _mesEditar = _mesEditarM ? _mesEditarM[1] : "";
  if (!_sinSesionCom) {
    try { history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
  }
  var sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id.replace(/"/g, '\\"');
  if (tipo === "venta") {
    var nav = document.querySelector('nav button[data-vista="escanear"]');
    if (nav) nav.click();
    setTimeout(async function () {
      var det = document.getElementById("ventasSold");
      // Abrir el details dispara su propio listener 'toggle' que llama a
      // cargarVentasSold(). NO se llama aquí también: un doble render borraría el
      // editor recién abierto (bug detectado 2026-09-10). Si ya estaba abierto,
      // las filas ya están y el bucle las encuentra.
      if (det && !det.open) det.open = true;
      for (var i = 0; i < 40; i++) {
        var sold = document.getElementById("ventasSoldLista");
        if (sold && sold._ocEditarVenta && sold._ocEditarVenta(id, true)) return;
        await new Promise(function (r) { setTimeout(r, 200); });
      }
      await ocAlert(document.documentElement.lang === 'es' ? 'No se encontró el recibo en las ventas disponibles.' : 'The receipt was not found in the available sales.');
    }, 500);
  } else if (tipo === "comisionpercha") {
    /* #2 (JFC 2026-09-11): editar la comisión de una percha desde el dashboard.
       Abre el editor de comisión PROBADO de la app (abrirEditorComisionPercha),
       igual patrón que #6. Aditivo y en try/catch: si algo no está, no rompe. */
    var navP = document.querySelector('nav button[data-vista="perchas"]');
    if (navP) navP.click();
    setTimeout(function () { try { if (typeof abrirEditorComisionPercha === "function") abrirEditorComisionPercha(id); } catch (_) {} }, 600);
  } else if (tipo === "comisionproducto") {
    if (_mesEditar) _ocMesComisiones = _mesEditar;
    const nav = document.querySelector('nav button[data-vista="comisiones"]');
    if (nav) nav.click();
    cambiarVistaComisiones("product");
    await abrirFichaProducto(id);
  } else if (tipo === "comisiones") {
    /* v448 GOLDEN hotfix 2026-10-04: el dashboard debe traer tambien el mes exacto
       que estaba viendo. Se fija ANTES de abrir Commissions para que todas sus
       lecturas y el pago usen ese periodo; un mes ausente/invalido conserva el
       comportamiento anterior. El dashboard sigue siendo solo lectura. */
    if (_mesEditar) _ocMesComisiones = _mesEditar;
    /* Bloque 6 (JFC 2026-09-24): el dashboard manda aqui con #editar=comisiones:<ubicacionId>
       para PAGAR o revisar una percha. El tablero no escribe dinero: la app lo hace
       con su boton probado. Se abre Commissions y se resalta la tarjeta. */
    var navC = document.querySelector('nav button[data-vista="comisiones"]');
    if (navC) navC.click();
    if (typeof cambiarVistaComisiones === "function") cambiarVistaComisiones("rack");
    (function buscar(i) {
      var card = document.querySelector('[data-liq-ubic="' + sel + '"]');
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.style.outline = "3px solid var(--sim-amarillo,#E8A020)";
        setTimeout(function () { try { card.style.outline = ""; } catch (_) {} }, 4000);
      } else if (i < 40) setTimeout(function () { buscar(i + 1); }, 250);
    })(0);
  } else if (tipo === "producto") {
    var navI = document.querySelector('nav button[data-vista="inventario"]');
    if (navI) navI.click();
    setTimeout(function () {
      var card = document.querySelector('[data-id="' + sel + '"], [data-producto="' + sel + '"]');
      if (card) { card.scrollIntoView({ behavior: "smooth", block: "center" }); card.style.outline = "3px solid var(--sim-amarillo,#E8A020)"; setTimeout(function () { try { card.style.outline = ""; } catch (_) {} }, 4000); }
    }, 500);
  }
}
window.addEventListener("hashchange", procesarDeepLinkEditar);
window.addEventListener("oc-login", function () { setTimeout(procesarDeepLinkEditar, 600); });
// Sesión ya activa (restaurada sin oc-login fresco): reintento al cargar. Si aún
// no hay login, no-op (el nav no responde) y oc-login lo cubre luego.
setTimeout(procesarDeepLinkEditar, 1600);

/* SYNC DE PRUEBA (Plan C / Yjs) — FASE 2, JFC 2026-09-09.
   Prende/apaga la bandera que lee sync-yjs.js al cargar. Hay que recargar para
   que el módulo re-evalúe el gate (no engancha/desengancha en caliente a propósito:
   más simple y sin riesgo). Add-only, corre en paralelo al sync de siempre. */
function pintarSyncNuevoEstado() {
  // Default ON (JFC 2026-09-15): solo "0" explícito lo apaga. Sin clave = on.
  var on = true; try { on = localStorage.getItem("OC_YJS_FASE0") !== "0"; } catch (_) {}
  var e = document.getElementById("ocSyncNuevoEstado");
  var b = document.getElementById("btnSyncNuevo");
  if (e) e.textContent = on ? "Status: on" : "Status: off";
  if (b) b.textContent = on ? "Turn off sync" : "Turn on sync";
}
function toggleSyncNuevo() {
  // Default ON (JFC 2026-09-15): apagar = guardar "0" explícito; prender =
  // borrar la clave (vuelve al default encendido).
  var on = true; try { on = localStorage.getItem("OC_YJS_FASE0") !== "0"; } catch (_) {}
  try { if (on) localStorage.setItem("OC_YJS_FASE0", "0"); else localStorage.removeItem("OC_YJS_FASE0"); } catch (_) {}
  pintarSyncNuevoEstado();
  location.reload(); // sync-yjs.js decide al cargar; recargar lo aplica
}

/* AVISO DE MERGE POR SYNC EN "Today's alerts" + RE-PINTAR HOY (A2/A3, JFC 2026-09-10).
   El puente del sync nuevo (sync-yjs.js) dispara oc-sync-merge cuando un merge
   sumó algo desde otro aparato. Antes salía como banner suelto encima del hero y
   además el hero se quedaba en "Loading your business...". Ahora:
   (A2) se agrega un <li> dentro de #listaAlertas (mismo estilo semáforo).
   (A3) si la vista Hoy está activa, se re-pinta para soltar el "Loading...". */
/* A render receipt is only evidence for the active view, after its async
   loader explicitly confirms a DOM commit and the browser had a paint chance.
   Uninstrumented views still refresh, but never certify visible delivery. */
window.OCSyncRender = (function () {
  var revision = 0, enCurso = false, pendiente = null, terminar = null, aplazado = false;
  function visible() {
    // A visible browser tab can still be LOCKED at its PIN gate. Cold Sync3
    // hydration may emit hundreds of merges before login; rendering the full
    // Today dashboard behind that gate needlessly retains large DOM/JSON trees.
    // Defer the visual refresh, NOT the underlying durable store or sync.
    if (document.visibilityState !== "visible") return false;
    var gate = document.getElementById("oc-gate");
    return !gate || gate.style.display === "none";
  }
  function editando() {
    var a = document.activeElement;
    return !!(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
  }
  function pintar() {
    return new Promise(function (resolve) {
      if (!visible() || typeof requestAnimationFrame !== "function") { resolve(false); return; }
      var listo = false;
      var limite = setTimeout(function () { fin(false); }, 1000);
      function fin(ok) {
        if (listo) return;
        listo = true; clearTimeout(limite);
        document.removeEventListener("visibilitychange", oculto);
        resolve(ok);
      }
      function oculto() { if (!visible()) fin(false); }
      document.addEventListener("visibilitychange", oculto);
      requestAnimationFrame(function () {
        if (!visible()) { fin(false); return; }
        requestAnimationFrame(function () { fin(visible()); });
      });
    });
  }
  async function cargarVista(id, fn) {
    var nodo = document.getElementById(id);
    if (!nodo || !nodo.classList.contains("activa") || typeof fn !== "function") return null;
    if (typeof MutationObserver !== "function") { try { await fn(); } catch (_) {} return false; }
    var cambio = false;
    var observador = new MutationObserver(function (registros) { if (registros.length) cambio = true; });
    observador.observe(nodo, { subtree: true, childList: true, characterData: true, attributes: true });
    try {
      var ok = await fn();
      cambio = cambio || observador.takeRecords().length > 0;
      return ok === true && cambio && nodo.classList.contains("activa");
    } catch (_) { return false; }
    finally { observador.disconnect(); }
  }
  function vistasActivas() {
    return Array.from(document.querySelectorAll('[id^="vista-"].activa'));
  }
  function mismasVistas(antes) {
    var ahora = vistasActivas();
    return antes.length === ahora.length && antes.every(function (nodo, i) { return nodo === ahora[i]; });
  }
  async function ejecutar() {
    var ok = false, actual;
    do {
      actual = revision;
      if (!visible() || editando()) { aplazado = true; ok = false; break; }
      aplazado = false;
      var vistas = vistasActivas();
      var resultados = await Promise.all([
        cargarVista("vista-hoy", window.cargarHoy),
        cargarVista("vista-inventario", window.cargarInventario),
        cargarVista("vista-perchas", window.VPerchas && window.VPerchas.cargar),
        cargarVista("vista-clientes", window.cargarClientes),
        cargarVista("vista-gastos", window.cargarGastos),
        cargarVista("vista-avanzado", window.cargarAvanzado),
        cargarVista("vista-comisiones", window.cargarComisiones)
      ]);
      var activas = resultados.filter(function (r) { return r !== null; });
      ok = activas.length > 0 && activas.every(function (r) { return r === true; });
      if (ok) ok = await pintar();
      ok = ok && mismasVistas(vistas);
    } while (actual !== revision);
    var resolver = terminar;
    enCurso = false; pendiente = null; terminar = null;
    resolver(ok && visible() && !editando());
  }
  function reanudar() {
    if (!aplazado) return;
    queueMicrotask(function () {
      if (aplazado && visible() && !editando() && window.OCSyncRender) window.OCSyncRender.solicitar();
    });
  }
  document.addEventListener("visibilitychange", reanudar);
  document.addEventListener("focusout", reanudar);
  // Auth hides #oc-gate BEFORE dispatching oc-login. Replay exactly one
  // coalesced active-view refresh once the user actually enters the app.
  window.addEventListener("oc-login", reanudar);
  return {
    solicitar: function () {
      revision++;
      if (!enCurso) {
        enCurso = true;
        pendiente = new Promise(function (resolve) { terminar = resolve; });
        queueMicrotask(ejecutar);
      }
      return pendiente;
    },
    esperar: function () { return pendiente || Promise.resolve(false); }
  };
})();

window.addEventListener("oc-sync-merge", function (ev) {
  try {
    var d = ev.detail || {};
    var es = false; try { es = !window.OCI18n || window.OCI18n.getLang() !== "en"; } catch (_) {}
    var partes = [];
    if (d.perchas)   partes.push(d.perchas + " " + (es ? (d.perchas === 1 ? "percha" : "perchas") : (d.perchas === 1 ? "shelf" : "shelves")));
    if (d.productos) partes.push(d.productos + " " + (es ? (d.productos === 1 ? "producto" : "productos") : (d.productos === 1 ? "product" : "products")));
    if (d.clientes)  partes.push(d.clientes + " " + (es ? (d.clientes === 1 ? "cliente" : "clientes") : (d.clientes === 1 ? "customer" : "customers")));
    if (d.promotoras) partes.push(d.promotoras + " " + (es ? (d.promotoras === 1 ? "comisionista" : "comisionistas") : (d.promotoras === 1 ? "promoter" : "promoters")));
    if (d.sucursales) partes.push(d.sucursales + " " + (es ? (d.sucursales === 1 ? "sucursal" : "sucursales") : (d.sucursales === 1 ? "branch" : "branches")));
    if (d.miembros)  partes.push(d.miembros + " " + (es ? "de equipo" : "team"));
    if (partes.length) {
      // El aviso se guarda en una variable y lo PINTA cargarHoy (único que arma
      // #listaAlertas). Insertarlo por fuera no sirve: el re-pintado de A3 lo
      // borraría. Así sobrevive a cada refresco hasta la próxima recarga.
      window.__syncMergeAviso = {
        ts: Date.now(), // J (2026-09-11): marca de tiempo para que el aviso expire (~3 min)
        texto: es ? ("Sync: llegaron " + partes.join(", ") + " de otro aparato.")
                  : ("Sync: merged " + partes.join(", ") + " from another device.")
      };
    }
    // One microtask batches a burst; subsequent changes rerun after the current
    // async render, so an older completion cannot acknowledge a newer update.
    window.OCSyncRender.solicitar();
  } catch (_) {}
});

/* v290: cuando llegan bytes de fotos por el sync (oc-fotos-actualizadas), re-pintar
   la vista de inventario activa para que la foto de PRODUCTO que cruzo aparezca
   (la de perchas ya la escucha vista-perchas.js). Debounce por vista. */
window.addEventListener("oc-fotos-actualizadas", function () {
  try {
    var v = document.getElementById("vista-inventario");
    if (v && v.classList.contains("activa") && typeof window.cargarInventario === "function") {
      clearTimeout(window.__fotoInvT);
      window.__fotoInvT = setTimeout(function () { try { window.cargarInventario(); } catch (_) {} }, 400);
    }
  } catch (_) {}
});

/* IMPUESTO DEL CUADERNO (v359, JFC 2026-09-23). Casilla + tasa + nombre.
   Solo dueño/admin lo cambian; los demás lo ven. Se guarda en el cuaderno y
   viaja a todos los aparatos de la licencia. Texto siempre en tinta sólida. */
/* v361 (JFC 2026-09-23): valores SUGERIDOS por país. Solo rellenan la caja;
   el dueño revisa y guarda. Tasas generales vigentes a 2026 hasta donde se
   sabe: en EE. UU. y Canadá la tasa depende del estado/provincia, por eso va
   vacía o con la federal. Si un país cambia su tasa, se edita aquí. */
const OC_IMPUESTO_PAISES = [
  { k: "US", n: "United States", nombre: "Sales tax", modo: "agregado", tasa: "", moneda: "USD" },
  { k: "CA", n: "Canada (GST)", nombre: "GST", modo: "agregado", tasa: 5, moneda: "CAD" },
  { k: "MX", n: "México", nombre: "IVA", modo: "incluido", tasa: 16, moneda: "MXN" },
  { k: "GB", n: "United Kingdom", nombre: "VAT", modo: "incluido", tasa: 20, moneda: "GBP" },
  { k: "ES", n: "España", nombre: "IVA", modo: "incluido", tasa: 21, moneda: "EUR" },
  { k: "DE", n: "Deutschland", nombre: "MwSt", modo: "incluido", tasa: 19, moneda: "EUR" },
  { k: "FR", n: "France", nombre: "TVA", modo: "incluido", tasa: 20, moneda: "EUR" },
  { k: "AU", n: "Australia", nombre: "GST", modo: "incluido", tasa: 10, moneda: "AUD" },
  { k: "CO", n: "Colombia", nombre: "IVA", modo: "incluido", tasa: 19, moneda: "COP" },
  { k: "PE", n: "Perú", nombre: "IGV", modo: "incluido", tasa: 18, moneda: "PEN" },
  { k: "CL", n: "Chile", nombre: "IVA", modo: "incluido", tasa: 19, moneda: "CLP" },
  { k: "AR", n: "Argentina", nombre: "IVA", modo: "incluido", tasa: 21, moneda: "ARS" },
  { k: "EC", n: "Ecuador", nombre: "IVA", modo: "incluido", tasa: 15, moneda: "USD" },
];
/* IMPUESTO Y MONEDA DEL CUADERNO (v359/v361, JFC 2026-09-23). Solo dueño/admin
   cambian; los demás lo ven. Se guarda en el cuaderno y viaja a todos los
   aparatos de la licencia. Texto siempre en tinta sólida; campos de 44 px. */
async function pintarImpuestoCfg(){
  const box = document.getElementById("ocImpuestoCfg");
  if (!box) return;
  let cfg, mon;
  try {
    [cfg, mon] = await Promise.all([fetch(`${API}/config/impuesto`).then((r) => r.json()), fetch(`${API}/config/moneda`).then((r) => r.json())]);
  } catch (_) { box.innerHTML = ""; return; }
  const rol = window.OCAuth && window.OCAuth.rolActual ? window.OCAuth.rolActual() : "";
  const puede = rol === "dueno" || rol === "admin";
  const dis = puede ? "" : "disabled";
  const tinta = "color:#0F1923 !important;-webkit-text-fill-color:#0F1923 !important;";
  const campo = "min-height:44px;font-size:16px;padding:6px 10px;border:2px solid #2E6278;border-radius:6px;" + tinta;
  const lab = "font-size:15px;" + tinta;
  box.innerHTML = `<div style="border:2px solid #5294AC;border-radius:8px;padding:12px 14px;background:#F8F9FB;">
    ${puede ? `<label style="display:block;${lab}">${escHtml(t("adv.tax.preset"))}<br>
      <select id="ocImpPais" style="width:100%;max-width:320px;${campo}"><option value="">—</option>${OC_IMPUESTO_PAISES.map((x) => `<option value="${x.k}">${escHtml(x.n)}</option>`).join("")}</select></label>` : ""}
    <label style="display:flex;gap:10px;align-items:center;font-size:16px;font-weight:700;min-height:44px;margin-top:6px;${tinta}">
      <input type="checkbox" id="ocImpActivo" ${cfg.activo ? "checked" : ""} ${dis} style="width:24px;height:24px;">
      <span>${escHtml(t("adv.tax.enable"))}</span></label>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;align-items:flex-end;">
      <label style="${lab}">${escHtml(t("adv.tax.rate"))}<br><input id="ocImpTasa" type="number" min="0" max="100" step="0.001" value="${escHtml(String(cfg.tasa || 0))}" ${dis} style="width:110px;${campo}"></label>
      <label style="${lab}">${escHtml(t("adv.tax.name"))}<br><input id="ocImpNombre" type="text" maxlength="30" value="${escHtml(cfg.nombre || "Sales tax")}" ${dis} style="width:150px;${campo}"></label>
      <label style="${lab}">${escHtml(t("adv.tax.mode"))}<br><select id="ocImpModo" ${dis} style="${campo}">
        <option value="incluido" ${cfg.modo !== "agregado" ? "selected" : ""}>${escHtml(t("adv.tax.modeIncluded"))}</option>
        <option value="agregado" ${cfg.modo === "agregado" ? "selected" : ""}>${escHtml(t("adv.tax.modeAdded"))}</option></select></label>
      <label style="${lab}">${escHtml(t("adv.tax.currency"))}<br><input id="ocMoneda" type="text" maxlength="3" value="${escHtml(mon.codigo || "USD")}" ${dis} style="width:90px;text-transform:uppercase;${campo}"></label>
      ${puede ? `<button type="button" id="ocImpGuardar" class="ir" style="min-height:44px;height:44px;padding:0 18px;font-size:15px;">${escHtml(t("adv.tax.save"))}</button>` : ""}
    </div>
    <p style="font-size:14px;margin:8px 0 0;${tinta}">${escHtml(t("adv.tax.hint"))}</p>
    <p id="ocImpMsg" role="status" aria-live="polite" style="font-size:15px;font-weight:700;margin:6px 0 0;${tinta}"></p>
  </div>`;
  const pais = document.getElementById("ocImpPais");
  if (pais) pais.addEventListener("change", () => {
    const x = OC_IMPUESTO_PAISES.find((y) => y.k === pais.value);
    if (!x) return;
    document.getElementById("ocImpActivo").checked = x.tasa !== "";
    document.getElementById("ocImpTasa").value = x.tasa;
    document.getElementById("ocImpNombre").value = x.nombre;
    document.getElementById("ocImpModo").value = x.modo;
    document.getElementById("ocMoneda").value = x.moneda;
    document.getElementById("ocImpMsg").textContent = t("adv.tax.presetFilled");
  });
  const btn = document.getElementById("ocImpGuardar");
  if (btn) btn.addEventListener("click", async () => {
    const msg = document.getElementById("ocImpMsg");
    try {
      const r = await fetch(`${API}/config/impuesto`, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo: document.getElementById("ocImpActivo").checked, modo: document.getElementById("ocImpModo").value,
          tasa: Number(document.getElementById("ocImpTasa").value), nombre: document.getElementById("ocImpNombre").value }) });
      const d = await r.json();
      if (!r.ok) { msg.textContent = d.error || t("adv.tax.failed"); return; }
      const r2 = await fetch(`${API}/config/moneda`, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: document.getElementById("ocMoneda").value }) });
      const d2 = await r2.json();
      if (!r2.ok) { msg.textContent = d2.error || t("adv.tax.failed"); return; }
      msg.textContent = t("adv.tax.saved");
      cargarAvanzado();
    } catch (_) { msg.textContent = t("adv.tax.failed"); }
  });
}
/* LEALTAD (benchmark #5, 2026-09-25). Regla global apagada por defecto: cada N
   compras de un cliente, la siguiente lleva X %. Las compras se cuentan de las
   ventas (no hay contador), asi todos los aparatos dan lo mismo. La app SUGIERE
   el descuento en el panel de venta; nunca lo aplica sola. */
async function pintarLealtadCfg(){
  const imp = document.getElementById("ocImpuestoCfg"); if (!imp) return;
  let box = document.getElementById("ocLealtadCfg");
  if (!box) { box = document.createElement("div"); box.id = "ocLealtadCfg"; box.style.marginTop = "12px"; imp.insertAdjacentElement("afterend", box); }
  let cfg; try { cfg = await (await fetch(`${API}/lealtad`)).json(); } catch (_) { box.innerHTML = ""; return; }
  const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
  const rol = window.OCAuth && window.OCAuth.rolActual ? window.OCAuth.rolActual() : "";
  const puede = rol === "dueno" || rol === "admin";
  const dis = puede ? "" : "disabled";
  box.innerHTML = `<div style="border:2px solid #5294AC;border-radius:8px;padding:12px 14px;background:#F8F9FB;color:var(--ink,#1a1a1a);">
    <div style="font-size:16px;font-weight:700;margin-bottom:6px;">${es ? "Lealtad de clientes" : "Customer loyalty"}</div>
    <label style="display:flex;gap:8px;align-items:center;font-size:14px;font-weight:700;"><input type="checkbox" id="ocLealActiva" ${cfg.activa ? "checked" : ""} ${dis}> ${es ? "Activar" : "Turn on"}</label>
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:8px;font-size:14px;">
      ${es ? "Cada" : "Every"} <input id="ocLealCada" type="number" min="2" max="50" value="${cfg.cada}" style="width:70px;padding:8px;min-height:44px;" ${dis}> ${es ? "compras, la siguiente lleva" : "purchases, the next one gets"}
      <input id="ocLealPct" type="number" min="1" max="50" value="${cfg.pct}" style="width:70px;padding:8px;min-height:44px;" ${dis}> % ${es ? "de descuento" : "off"}
    </div>
    <p style="font-size:13px;margin:6px 0 0;">${es ? "Se cuenta con las ventas registradas a nombre del cliente. La app lo sugiere al vender; tú decides." : "Counted from the sales recorded for that customer. The app suggests it at the sale; you decide."}</p>
    ${puede ? `<button type="button" id="ocLealGuardar" style="margin-top:8px;min-height:44px;">${es ? "Guardar" : "Save"}</button>` : ""}
    <p id="ocLealMsg" role="status" style="font-size:14px;font-weight:700;margin:6px 0 0;"></p></div>`;
  const b = document.getElementById("ocLealGuardar"); if (!b) return;
  b.addEventListener("click", async () => {
    const msg = document.getElementById("ocLealMsg");
    try {
      const r = await fetch(`${API}/lealtad`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activa: document.getElementById("ocLealActiva").checked, cada: document.getElementById("ocLealCada").value, pct: document.getElementById("ocLealPct").value }) });
      const d = await r.json();
      if (!r.ok) { msg.textContent = d.error || "Error"; return; }
      document.getElementById("ocLealCada").value = d.cada; document.getElementById("ocLealPct").value = d.pct;
      msg.textContent = es ? "Guardado. Viaja a todos los aparatos." : "Saved. It travels to all devices.";
    } catch (_) { msg.textContent = es ? "No se pudo guardar." : "Could not save."; }
  });
}
/* RETENCION ANTES DE PAGAR COMISIONES (JFC 2026-10-07: "dale choices al usuario sin arruinar
   nada mas"). Apagada por defecto. Con 7/14/30 dias, una venta mas nueva que eso queda
   "retenida": se ve en Commissions con su fecha, pero aun no se puede pagar. Va debajo de
   Lealtad y solo dueno/admin la cambia (el backend lo vuelve a exigir). */
async function pintarRetencionCfg(){
  const leal = document.getElementById("ocLealtadCfg"); if (!leal) return;
  let box = document.getElementById("ocRetencionCfg");
  if (!box) { box = document.createElement("div"); box.id = "ocRetencionCfg"; box.style.marginTop = "12px"; leal.insertAdjacentElement("afterend", box); }
  let cfg; try { cfg = await (await fetch(`${API}/config/retencion`)).json(); } catch (_) { box.innerHTML = ""; return; }
  const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
  const rol = window.OCAuth && window.OCAuth.rolActual ? window.OCAuth.rolActual() : "";
  const puede = rol === "dueno" || rol === "admin";
  const opciones = Array.isArray(cfg.opciones) ? cfg.opciones : [0, 7, 14, 30];
  const etiqueta = (d) => d === 0 ? (es ? "Sin retención (se paga en cuanto se vende)" : "No hold (pay as soon as it sells)") : (es ? `${d} días` : `${d} days`);
  box.innerHTML = `<div style="border:2px solid #5294AC;border-radius:8px;padding:12px 14px;background:#F8F9FB;color:var(--ink,#1a1a1a);">
    <label for="ocRetDias" style="display:block;font-size:16px;font-weight:700;margin-bottom:6px;">${es ? "Retención antes de pagar comisiones" : "Hold before paying commissions"}</label>
    <select id="ocRetDias" style="min-height:44px;font-size:16px;padding:6px 8px;" ${puede ? "" : "disabled"}>
      ${opciones.map(d => `<option value="${d}" ${Number(cfg.dias) === d ? "selected" : ""}>${etiqueta(d)}</option>`).join("")}
    </select>
    <p style="font-size:14px;margin:6px 0 0;">${es ? "Una venta más nueva que estos días aparece como retenida y todavía no se puede pagar. Sirve por si hay una devolución." : "A sale newer than this shows as on hold and cannot be paid yet, in case it is returned."}</p>
    ${puede ? `<button type="button" id="ocRetGuardar" style="margin-top:8px;min-height:44px;">${es ? "Guardar" : "Save"}</button>` : ""}
    <p id="ocRetMsg" role="status" style="font-size:14px;font-weight:700;margin:6px 0 0;"></p></div>`;
  const b = document.getElementById("ocRetGuardar"); if (!b) return;
  b.addEventListener("click", async () => {
    const msg = document.getElementById("ocRetMsg");
    try {
      const r = await fetch(`${API}/config/retencion`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dias: Number(document.getElementById("ocRetDias").value) }) });
      const d = await r.json();
      if (!r.ok) { msg.textContent = d.error || "Error"; return; }
      msg.textContent = es ? "Guardado en este aparato. Llega a los demás cuando sincronicen." : "Saved on this device. Other devices get it when they sync.";
    } catch (_) { msg.textContent = es ? "No se pudo guardar." : "Could not save."; }
  });
}
/* Sugerencia de lealtad en el panel de venta: al elegir cliente, si le toca, un
   boton llena "Adjust price" con el descuento. Delegado: sirve para cualquier panel. */
document.addEventListener("change", async (ev) => {
  const sel = ev.target; if (!sel || sel.id !== "vi-cliente") return;
  const p = document.getElementById("vi-lealtad"); if (!p) return;
  p.style.display = "none"; p.textContent = "";
  if (!sel.value) return;
  let l; try { l = await (await fetch(`${API}/clientes/${encodeURIComponent(sel.value)}/lealtad`)).json(); } catch (_) { return; }
  if (!l || !l.activa) return;
  const es = !!(window.OCI18n && window.OCI18n.locale && window.OCI18n.locale() === "es");
  const base = Number(p.dataset.precio) || 0;
  p.style.display = "block";
  if (!l.tocaDescuento) { p.textContent = es ? `Lealtad: ${l.faltan} compra(s) más y la siguiente lleva ${l.pct} %.` : `Loyalty: ${l.faltan} more purchase(s), then the next one gets ${l.pct} % off.`; return; }
  const nuevo = +(base * (1 - l.pct / 100)).toFixed(2);
  p.textContent = es ? `Lealtad: esta es su compra n.º ${l.compras + 1}. ` : `Loyalty: this is purchase #${l.compras + 1}. `;
  const b = document.createElement("button"); b.type = "button";
  b.textContent = es ? `Aplicar −${l.pct} % (${fmtMoney(nuevo)})` : `Apply −${l.pct} % (${fmtMoney(nuevo)})`;
  b.style.cssText = "min-height:40px;font-weight:700;margin-left:4px;";
  b.addEventListener("click", () => {
    const box = document.getElementById("vi-precio-box"); if (box) box.style.display = "block";
    const inp = document.getElementById("vi-precio-override"); if (inp) { inp.value = nuevo.toFixed(2); inp.dispatchEvent(new Event("input", { bubbles: true })); }
    b.disabled = true; b.textContent = es ? "Aplicado" : "Applied";
  });
  p.appendChild(b);
});
async function cargarAvanzado(){
  const rolAvanzado = window.OCAuth && window.OCAuth.rolActual && window.OCAuth.rolActual();
  if (rolAvanzado === "empleado" || rolAvanzado === "contador") return;
  try { avisosRutinariosDeAvanzado(); } catch (_) {}
  try { pintarImpuestoCfg().then(() => pintarLealtadCfg()).then(() => pintarRetencionCfg()); } catch (_) {}
  try { pintarSyncNuevoEstado(); } catch (_) {}
  inicializarSelectorTimezone();
  await cargarGastosMensuales();
  await cargarActividad();
  // Reforzado (JFC 2026-07-18): cargarAvanzado() se llama fire-and-forget (nav
  // click, sin await) — sin este try/catch, un fallo de red aqui tiraba una
  // excepcion no atrapada y el panel Avanzado se quedaba congelado en blanco,
  // sin ningun aviso (el click parecia no hacer nada). Ahora se avisa claro
  // en las 3 tablas y no revienta silencioso.
  let pl, balance, valorizado;
  try {
    [pl, balance, valorizado] = await Promise.all([
      fetch(`${API}/reportes/pl?ubicacionId=${ubicacionActual}`).then(r => r.json()),
      fetch(`${API}/reportes/balance?ubicacionId=${ubicacionActual}`).then(r => r.json()),
      fetch(`${API}/reportes/valorizado?ubicacionId=${ubicacionActual}`).then(r => r.json()),
    ]);
  } catch (err) {
    console.error("[cargarAvanzado]", err);
    const aviso = `<tr><td colspan="5" style="color:var(--rojo-ink);padding:12px;">Could not load. Check your connection and try again.</td></tr>`;
    document.getElementById("tablaPL").innerHTML = aviso;
    document.getElementById("tablaBalance").innerHTML = aviso;
    document.getElementById("tablaValorizado").innerHTML = aviso;
    return;
  }

  // Color intencional: azul = capa contable (Simon semantica). Verde solo
  // en resultados positivos. Sin rojo — los gastos son normales, no alarma.
  document.getElementById("tablaPL").innerHTML = `
    <tr><th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.concept")}</th><th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.amount")}</th></tr>
    ${(pl.impuesto && pl.impuesto.activo) ? `<tr><td>${escHtml(t("adv.pl.grossSales").replace("{name}", pl.impuesto.nombre))}</td><td>${fmtMoneyPend(pl.ingresosConIva)}</td></tr>
    <tr><td>${escHtml(t("adv.pl.taxCollected").replace("{name}", pl.impuesto.nombre).replace(" ({rate}%)", pl.impuesto.tasa ? " (" + pl.impuesto.tasa + "%)" : ""))}</td><td>${fmtMoneyPend(pl.ivaCobrado)}</td></tr>` : ""}
    <tr><td>${t("adv.pl.revenue")}</td><td>${fmtMoneyPend(pl.ingresos)}</td></tr>
    <tr><td>${t("adv.pl.cogs")}</td><td>${fmtMoneyPend(pl.costoVentas)}</td></tr>
    <tr style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;"><td>${t("adv.pl.grossProfit")}</td><td>${fmtMoneyPend(pl.utilidadBruta)}</td></tr>
    <tr><td>${t("adv.pl.commissions")}</td><td>${fmtMoneyPend(pl.comisiones)}</td></tr>
    <tr><td>${t("adv.pl.opex")}</td><td>${fmtMoneyPend(pl.gastosOperativos)}</td></tr>
    <tr style="background:var(--sim-verde);"><td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${t("adv.pl.netProfit")}</strong></td><td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${fmtMoneyPend(pl.utilidadNeta)}</strong></td></tr>
    <tr><td>${t("adv.pl.budget")}</td><td>${fmtMoneyPend(pl.presupuestoDiario)}</td></tr>
  `;

  document.getElementById("tablaBalance").innerHTML = `
    <tr><th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.concept")}</th><th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.amount")}</th></tr>
    <tr><td colspan="2">${t("adv.bal.cashUnknown")}</td></tr>
    <tr><td>${t("adv.bal.estCash")}</td><td>${fmtMoneyPend(balance.activos.efectivoEstimado)}</td></tr>
    <tr><td>${t("adv.bal.valuedInv")}</td><td>${fmtMoneyPend(balance.activos.inventarioValorizado)}</td></tr>
    ${balance.memo ? `<tr><td>${t("adv.bal.memoRetail")}</td><td>${fmtMoneyPend(balance.memo.inventarioPropioPrecioVenta)}</td></tr>
    <tr><td>${t("adv.bal.memoConsign")}</td><td>${fmtMoneyPend(balance.memo.consignacionPrecioVenta)}</td></tr>` : ""}
    <tr style="background:var(--sim-azul);"><td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${t("adv.bal.totalAssets")}</strong></td><td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${fmtMoneyPend(balance.activos.total)}</strong></td></tr>
  `;

  document.getElementById("tablaValorizado").innerHTML = `
    <tr>
      <th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.val.product")}</th>
      <th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.val.stock")}</th>
      <th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.val.costValue")}</th>
      <th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.val.saleValue")}</th>
      <th style="background:var(--sim-azul-dk);color:#fff;">${t("adv.val.potentialProfit")}</th>
    </tr>
    ${valorizado.productos.map(p => `
      <tr>
        <td>${escHtml(p.nombre)}</td>
        <td>${p.stockActual}</td>
        <td>${fmtMoney(p.valorCosto)}</td>
        <td>${fmtMoney(p.valorVenta)}</td>
        <td style="color:var(--sim-verde-dk);font-weight:600;">${fmtMoney(p.utilidadPotencial)}</td>
      </tr>
    `).join("")}
    <tr style="background:var(--sim-azul);">
      <td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${t("adv.val.total")}</strong></td>
      <td></td>
      <td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${fmtMoney(valorizado.totales.valorCosto)}</strong></td>
      <td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${fmtMoney(valorizado.totales.valorVenta)}</strong></td>
      <td><strong style="color:#FFFFFF;-webkit-text-fill-color:#FFFFFF;">${fmtMoney(valorizado.totales.utilidadPotencial)}</strong></td>
    </tr>
  `;
}

// --- Init ---
// Reintenta una vez antes de rendirse (ver nota igual en Olimpo Control):
// en la demo estática, mock-backend.js se carga externo y en red lenta puede
// no haber interceptado fetch() a tiempo. El mensaje final nunca debe hablar
// de "server.js" cuando window.OC_DEMO está activo (seteado por mock-backend.js).
async function cargarDashboardInicial(intento){
  try{
    await cargarUbicaciones();
    // C200: login may resume an already coalesced Sync3 repaint. Reuse that
    // single active-view render instead of painting Hoy twice in parallel.
    // The ordinary direct path stays for standalone/non-renderer contexts.
    if (window.OCSyncRender && typeof window.OCSyncRender.solicitar === "function")
      await window.OCSyncRender.solicitar();
    else await cargarHoy();
  }catch(err){
    if (!intento) {
      await new Promise((r) => setTimeout(r, 400));
      return cargarDashboardInicial(1);
    }
    console.error("No se pudo cargar el panel inicial:", err);
    const hero = document.getElementById("heroSemaforo");
    hero.className = "hero-semaforo tag-card amarillo";
    if (window.OC_DEMO) {
      document.getElementById("heroTitulo").setAttribute("data-i18n", "hero.loadingDemo");
      document.getElementById("heroTitulo").textContent = t("hero.loadingDemo");
      // Estaba en inglés duro: un usuario en español lo leía en inglés.
      document.getElementById("heroSubtitulo").textContent = t("hero.loadingDemoHint");
    } else {
      document.getElementById("heroTitulo").textContent = "Could not connect to the server.";
      document.getElementById("heroSubtitulo").textContent = "Verify that the backend (server.js) is running and reload the page.";
    }
  }
}
// P0 C200: the primary dashboard must never hydrate before PIN validation.
// auth-ui.js is loaded later in index.html and emits oc-login only after it
// establishes the actual role and hides #oc-gate. A missing gate BEFORE
// auth-ui.js runs is NOT proof of a valid login.
(function iniciarDashboardTrasLogin() {
  var cargando = false, repetir = false;
  function accesoVerificado() {
    var gate = document.getElementById("oc-gate"), auth = window.OCAuth;
    return !!(gate && gate.style.display === "none" && auth &&
      typeof auth.rolActual === "function" && auth.rolActual());
  }
  async function iniciar() {
    if (!accesoVerificado()) return;
    if (cargando) { repetir = true; return; }
    cargando = true;
    try { await cargarDashboardInicial(0); }
    finally {
      cargando = false;
      if (repetir) { repetir = false; if (accesoVerificado()) iniciar(); }
    }
  }
  window.addEventListener("oc-login", iniciar);
  // Fallback only for a script injected after auth-ui already completed its
  // login. The usual defer order reaches this point BEFORE the gate exists.
  if (accesoVerificado()) queueMicrotask(iniciar);
})();

// Splash de arranque: visible ~0.8s, fade de 0.45s y se quita del DOM.
setTimeout(() => {
  const sp = document.getElementById("oc-splash");
  if (sp) { sp.classList.add("fuera"); setTimeout(() => sp.remove(), 500); }
}, 800);
