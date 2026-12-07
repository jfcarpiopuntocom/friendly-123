'use strict';
// Business bytes stay encrypted end-to-end. Cloudflare carries SDP/ICE metadata only; Supabase Realtime carries ephemeral encrypted dashboard PIN/snapshot packets, without database writes.
// Parte 1 (estatica): recorre docs/ (sin vendor ni demo) y clasifica cada destino de red.
// Parte 2 (navegador real): abre la app en Chromium con licencia sintetica, registra CADA
// pedido y CADA WebSocket (sin bloquear a ciegas) mientras se crea producto, venta, fiado,
// gasto, cliente y se abren Perchas y dashboard.html. Solo datos sinteticos, cero produccion
// (test/helpers/sin-red-produccion.cjs ademas aborta *.workers.dev si algo lo intentara).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, openDevice, enterAs, go, chromium } = require('./helpers/e2e-app.cjs');

const FIREBASE_ALLOWED_PATH = /^\/f123\/[a-f0-9]{40}(-y|-ops|-fotos)?\/(o|k)(\/[^/]+)?\.json$/;
const DOCS = path.resolve(__dirname, '..', 'docs');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== 'vendor' && e.name !== 'demo') walk(path.join(dir, e.name), out); }
    // C213: X.min.js is the generated mirror of X.js (scripts/build-min-scripts.cjs, C200 v0.8.86); the source X.js is
    // the one audited here, so the mirror is skipped. A .min.js WITHOUT its source (dashboard-main.min.js) is still audited.
    else if (/\.min\.js$/.test(e.name) && fs.existsSync(path.join(dir, e.name.replace(/\.min\.js$/, '.js')))) continue;
    else if (/\.(js|mjs|html)$/.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}
const archivos = walk(DOCS).map(f => ({ rel: path.relative(DOCS, f).replace(/\\/g, '/'), src: fs.readFileSync(f, 'utf8') }));
// Los respaldos "swbackup ..." de sw.js no se cargan; se cuentan igual para no esconder nada.
const donde = re => archivos.filter(a => re.test(a.src)).map(a => a.rel).sort();

// ---------- Parte 1: estatica ----------
test('estatico: Firebase admite sala cifrada de fotos pero no salas ajenas', () => {
  const id = 'a'.repeat(40);
  for (const suffix of ['', '-y', '-ops', '-fotos'])
    assert.match(`/f123/${id}${suffix}/o.json`, FIREBASE_ALLOWED_PATH);
  assert.doesNotMatch(`/f123/${id}-desconocida/o.json`, FIREBASE_ALLOWED_PATH);
});

test('estatico: ningun archivo de docs/ abre un socket o canal crudo (WebSocket/EventSource/sendBeacon/XHR)', () => {
  for (const re of [/new\s+WebSocket\s*\(/, /new\s+EventSource\s*\(/, /sendBeacon\s*\(/, /new\s+XMLHttpRequest\s*\(/]) {
    assert.deepEqual(donde(re), [], 'destino de red crudo: ' + re);
  }
  assert.deepEqual(donde(/new\s+WS\s*\(/), ['peer-sync.js'], 'only the peer adapter may open the metadata socket');
});

test('estatico: los localizadores legacy solo llegan al adaptador directo y su socket usa /signal/', () => {
  const esperados = ['dashboard-main.min.js', 'sync-realtime.js', 'sync-yjs.js'];
  // firebase-relay.js only parses the locator (regex) to derive its room; it never opens it.
  assert.deepEqual(donde(/friendly123-sync-relay/), [...esperados, 'cf-relay.js', 'dashboard-broadcast.js', 'firebase-relay.js', 'peer-sync.js'].sort());
  assert.ok(!/new\s+(WebSocket|WS)\s*\(/.test(archivos.find(a => a.rel === 'firebase-relay.js').src), 'firebase relay opens no socket');
  for (const nombre of esperados) {
    const src = nombre === 'dashboard-main.min.js'
      ? fs.readFileSync(path.resolve(DOCS, '../src/dashboard/dashboard-main.js'), 'utf8')
      : archivos.find(a => a.rel === nombre).src;
    // /sala/ remains a local locator; the adapter never opens it as a network destination.
    for (const m of src.matchAll(/wss?:\/\/friendly123-sync-relay[^\s"'`]*/g)) assert.match(m[0], /^wss:\/\/friendly123-sync-relay\.jfcarpio\.workers\.dev\/sala\/$/);
    assert.ok(!/https?:\/\/friendly123-sync-relay/.test(src), nombre + ': el relay viejo no se usa por HTTP');
    // RELAY_URL solo se consume a traves del adaptador F123Relay.connect (nunca new WebSocket).
    const usos = [...src.matchAll(/RELAY_URL/g)].length;
    const viaAdaptador = [...src.matchAll(/(?:F123Relay|F123DashboardBroadcast)\.connect\(\s*RELAY_URL|(?:var|const|let)\s+url\s*=\s*RELAY_URL/g)].length;
    assert.ok(/F123Relay\.connect\(/.test(src), nombre + ': conecta por F123Relay.connect');
    assert.equal(usos, 1 + viaAdaptador, nombre + ': RELAY_URL = 1 definicion + usos que terminan en el adaptador');
    // Sin adaptador nativo, el codigo lanza y reintenta; no cae a un socket crudo.
    assert.match(src, /F123Relay/);
    assert.match(src, /(native relay unavailable|Native sync adapter unavailable)/);
  }
  const peer = archivos.find(a => a.rel === 'peer-sync.js').src;
  assert.match(peer, /signalURL\s*=.*wss:\/\/friendly123-sync-relay\.jfcarpio\.workers\.dev\/signal\//);
  assert.match(peer, /new WS\(signalURL \+ this\.room \+ '\?peer='/);
  assert.doesNotMatch(peer, /supabase|resolveRoute|f123_relay_command/);
});

// Contract change (JFC 2026-11-02): the app keeps direct peers AND loads the durable Supabase relay through
// relay-selector.js (daily byte budget, peers as fallback). The dashboard uses a separate ephemeral encrypted Supabase broadcast while retaining peer fallback.
test('estatico: app retains durable relay; dashboard transports encrypted realtime without durable business writes', () => {
  const app = archivos.find(a => a.rel === 'index.html').src;
  // C213: since C200 (v0.8.86) index.html loads the generated X.min.js mirror; accept either name, same order.
  const pos = n => Math.max(app.indexOf('src="./' + n + '"'), app.indexOf('src="./' + n.replace(/\.js$/, '.min.js') + '"'));
  const orden = ['peer-sync.js', 'vendor/supabase-relay.min.js', 'firebase-relay.js', 'relay-selector.js'].map(pos);
  assert.ok(orden.every(i => i > 0) && orden[0] < orden[1] && orden[1] < orden[2] && orden[2] < orden[3], 'peer-sync → supabase → firebase → selector');
  const dash = archivos.find(a => a.rel === 'dashboard.html').src;
  assert.match(dash, /<script\b[^>]*\bsrc="\.\/peer-sync\.js"[^>]*><\/script>/);
  assert.match(dash, /vendor\/supabase-relay\.min\.js/);
  assert.match(dash, /dashboard-broadcast\.js/);
  assert.doesNotMatch(dash, /f123_relay_command/, 'no dashboard durable business command');
  const bridge = archivos.find(a => a.rel === 'dashboard-broadcast.js').src;
  assert.match(bridge, /\.channel\("f123-dash-"/, 'dashboard uses ephemeral broadcast');
  assert.doesNotMatch(bridge, /(?:client|_channel|\.supabase)\.(?:from|insert|upsert|rpc)\s*\(/, 'dashboard bridge never opens a persistent database client');
});

test('estatico: workers.dev queda limitado a licencias y senalizacion, nunca negocio central', () => {
  const hosts = new Map();
  for (const a of archivos) for (const m of a.src.matchAll(/([a-z0-9-]+)\.[a-z0-9-]+\.workers\.dev/gi)) {
    if (!hosts.has(m[1])) hosts.set(m[1], new Set()); hosts.get(m[1]).add(a.rel);
  }
  // 'amigable-licencias' solo aparece en un comentario historico de auth-ui.js (el nombre viejo del Worker).
  // C224 (MDD-2026-10-31 #2): friendly123-relay-privado stores E2E AES-256-GCM ciphertext only.
  assert.deepEqual([...hosts.keys()].sort(), ['amigable-licencias', 'friendly123-licencias', 'friendly123-relay-privado', 'friendly123-sync-relay']);
  assert.deepEqual([...hosts.get('friendly123-relay-privado')].sort(), ['cf-relay.js']);
  assert.deepEqual([...hosts.get('amigable-licencias')], ['auth-ui.js']);
  assert.match(archivos.find(a => a.rel === 'auth-ui.js').src, /\/\*[^]*?amigable-licencias\.jfcarpio\.workers\.dev[^]*?\*\//);
  // Licencias: referencias permitidas (panel de JFC, verificacion maestra, comentarios de auth-ui).
  const lic = [...hosts.get('friendly123-licencias')].sort();
  assert.deepEqual(lic, ['auth-ui.js', 'cf-relay.js', 'crypto-store.js', 'dashboard-main.min.js', 'panel-pin.js', 'panel.html']);
  // The dashboard may call ONLY the canonical PIN verification endpoint. This is not a business-data relay.
  const dashboardSource = archivos.find(a => a.rel === 'dashboard-main.min.js').src;
  const dashboardWorkerUrls = [...dashboardSource.matchAll(/https:\/\/friendly123-licencias\.jfcarpio\.workers\.dev\/[a-z/-]+/g)].map(m => m[0]);
  assert.deepEqual(dashboardWorkerUrls, ['https://friendly123-licencias.jfcarpio.workers.dev/pin/verify']);
  assert.deepEqual([...hosts.get('friendly123-sync-relay')].sort(), ['dashboard-main.min.js', 'peer-sync.js', 'sync-realtime.js', 'sync-yjs.js']);
  assert.match(archivos.find(a => a.rel === 'dashboard-broadcast.js').src, /var LOC = \/\^wss:/, 'dashboard transport only validates room locators as a local regex');
  // Rutas que el cliente pide al Worker de licencias: solo licencia, latido, canario y maestro. Nada de datos.
  const rutas = new Set();
  for (const a of archivos) for (const m of a.src.matchAll(/workerUrl\(\)[^;]{0,200}?["'`](\/[a-z\-]+)/gi)) rutas.add(m[1]);
  // v656 (JFC 2026-11-03 aprobó el QR): /pair lleva solo el estado de PIN ya cifrado en el aparato (la llave nunca sale del QR).
  for (const r of rutas) assert.match(r, /^\/(checkin|canario|licencias|maestro|rescate|recover|pin|pair|panel|api)/, 'ruta de worker inesperada: ' + r);
});

test('estatico: nada en docs/ nombra KV de Cloudflare ni su API', () => {
  assert.deepEqual(donde(/api\.cloudflare\.com|kv_namespaces|\bKVNamespace\b|\.LICENCIAS\.(get|put|list|delete)\b/), []);
});

test('estatico: toda llamada fetch/cliente a hosts externos esta clasificada', () => {
  // Telemetria (solo https y fuera de localhost): Sentry + PostHog en canarios.js
  assert.deepEqual(donde(/ingest\.us\.sentry\.io/), ['canarios.js']);
  assert.deepEqual(donde(/us\.i\.posthog\.com/), ['canarios.js']);
  // Geolocalizacion opcional (no es dato de negocio): geo-ping.js
  assert.deepEqual(donde(/ipapi\.co|ip-api\.com/), ['geo-ping.js']);
  // Ningun fetch() apunta a un host de datos de Cloudflare o Supabase escrito a mano.
  assert.deepEqual(donde(/fetch\(\s*["'`]https?:\/\/[^"'`]*(sync-relay[^"'`]*workers\.dev|supabase\.co)/), []);
  // crypto-store.js llama a /maestro/verificar del Worker de LICENCIAS (clave maestra), no es dato de negocio.
  assert.deepEqual(donde(/fetch\(\s*["'`]https?:\/\/friendly123-licencias/), ['crypto-store.js', 'dashboard-main.min.js']);
});

test('frontera real del Worker: solo metadatos SDP/ICE/reloj; negocio y binarios no se reenvian', async () => {
  const src = fs.readFileSync(path.resolve(DOCS, '../cloudflare-sync-relay/worker.js'), 'utf8');
  const { validSignal, SignalRoom } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  const to = 'b'.repeat(32);
  const ice = { v: 1, k: 'ice', to, data: { candidate: 'candidate:1 1 UDP 2122260223 192.0.2.1 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 } };
  assert.equal(validSignal(ice), true, 'known connection metadata is permitted');
  assert.equal(validSignal({ v: 1, k: 'clock', t0: 1 }), true);
  const bad = [
    { k: 'op', ack: 1, id: 'synthetic-op', c: 'synthetic-ciphertext' },
    { k: 'ckpt', ack: 1, id: 'synthetic-checkpoint', c: 'synthetic-ciphertext' },
    { v: 1, k: 'binary', to, data: 'synthetic-business' },
    { ...ice, business: { stock: 7 } },
    { ...ice, data: { ...ice.data, candidate: 'candidate: synthetic business amount 100' } },
    { v: 1, k: 'offer', to, data: { type: 'offer', sdp: 'v=0\na=msid-semantic: WMS {"business":"synthetic"}' } },
    { ...ice, data: { ...ice.data, candidate: 'candidate:1 1 UDP 2122260223 192.0.2.1 50000 typ business' } },
  ];
  for (const frame of [...bad.map(value => JSON.stringify(value)), new Uint8Array([1, 2])]) {
    const forwarded = [], closed = [];
    const source = { readyState: 1, close: (...args) => closed.push(args) };
    const target = { readyState: 1, deserializeAttachment: () => ({ peer: to }), send: value => forwarded.push(value) };
    const room = new SignalRoom({ getWebSockets: () => [source, target], get storage() { throw Error('signal boundary must not use business storage'); } });
    room.webSocketMessage(source, frame);
    assert.equal(closed[0]?.[0], 1008, 'reject invalid/business frame at the actual server boundary');
    assert.deepEqual(forwarded, [], 'no rejected business bytes reach another socket');
  }
});

// ---------- Parte 2: navegador real ----------
let server, base, web;
before(async () => { ({ srv: server, base } = await startServer()); web = await chromium.launch(); });
after(async () => { await web.close(); await new Promise(r => server.close(r)); });

const api = (page, url, method = 'GET', body) => page.evaluate(async ([u, m, b]) => {
  const r = await fetch(u, { method: m, body: b === undefined ? undefined : JSON.stringify(b) }); return r.json();
}, [url, method, body]);

test('navegador: acciones de negocio solo permiten WS /signal y el proyecto Supabase propio, nunca /sala', async () => {
  const porAccion = {}; let accion = 'carga';
  const mirar = (tipo, url) => {
    if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith(base)) return;
    // Preserve the full path/query: a hostname alone cannot distinguish metadata from business relay routes.
    let destino; try { destino = new URL(url).href; } catch (_) { destino = url; }
    (porAccion[accion] ||= new Set()).add(tipo + ' ' + destino);
  };
  // Dispositivo propio (no openDevice) para poder registrar sin bloquear a ciegas: el WebSocket
  // se envuelve para anotar la URL y luego lanzar; los pedidos HTTP externos se anotan y se abortan.
  const ctx = await web.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.exposeBinding('__logWs', (_s, url) => mirar('WS', String(url)));
  await ctx.addInitScript(() => {
    try { if (!localStorage.getItem('f123_owned')) localStorage.setItem('f123_owned', JSON.stringify({ licenseCode: 'F123-SYNTHETIC-AUDIT-ONLY' })); } catch (_) {}
    window.WebSocket = class { constructor(u) { try { window.__logWs(String(u)); } catch (_) {} throw new Error('no network in audit'); } };
  });
  ctx.on('request', r => mirar('HTTP', r.url()));
  await ctx.route(u => !u.href.startsWith(base) && !u.href.startsWith('data:') && !u.href.startsWith('blob:'), r => r.abort());
  const page = await ctx.newPage(); const errores = [];
  page.on('pageerror', e => errores.push(e.message));
  await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
  // v937: waiting for cargarHoy before the synthetic login deadlocks the lazy loader.
  await page.waitForFunction(() => window.OCAuth && window.OCSync && window.OCYjs && window.OCI18n);
  await page.evaluate(() => {
    OCAuth.rolActual=()=> 'dueno'; OCI18n.setLang('es');
    const gate=document.getElementById('oc-gate');
    if(!gate)throw Error('missing synthetic PIN gate');
    gate.style.display='none'; document.body.style.overflow='';
    window.dispatchEvent(new CustomEvent('oc-login',{detail:{rol:'dueno',demo:false}}));
  });
  await page.waitForFunction(() => window.__ocPostPinListo === true && typeof window.cargarHoy === 'function');
  await page.waitForFunction(() => OCYjs.estado === 'activo');
  // Una sala sintetica obliga a la app a pedir su conexion de sync (la ruta que se audita).
  await page.evaluate(() => { try { localStorage.setItem('f123_sync_room', JSON.stringify({ codigo: 'SYNTHETICAUDIT' })); } catch (_) {} });

  accion = 'producto';
  const p = await api(page, '/api/productos', 'POST', { nombre: 'Prod sintetico', barcode: 'SYN-A1', stockInicial: 5, precio: 20, costo: 8 });
  assert.ok(p.id);
  await page.waitForTimeout(600);

  accion = 'venta';
  await api(page, '/api/productos/' + p.id + '/venta', 'POST', { cantidad: 1 });
  await page.waitForTimeout(600);

  accion = 'cliente';
  const c = await api(page, '/api/clientes', 'POST', { nombre: 'Cliente Sintetico' });
  assert.ok(c.id, 'cliente creado');
  await page.waitForTimeout(600);

  accion = 'fiado';
  const v = await api(page, '/api/productos/' + p.id + '/venta', 'POST', { cantidad: 1, clienteId: c.id, info: { formaPago: 'fiado' } });
  assert.ok(v, 'venta fiada registrada');
  await api(page, '/api/clientes/' + c.id + '/abonar', 'POST', { monto: 1 }).catch(() => {});
  await page.waitForTimeout(600);

  accion = 'gasto';
  await api(page, '/api/gastos', 'POST', { concepto: 'Gasto sintetico', monto: 12.5, fecha: new Date().toISOString() });
  await page.waitForTimeout(600);

  accion = 'perchas';
  await go(page, 'perchas'); await page.waitForTimeout(600);

  accion = 'dashboard';
  const dash = await ctx.newPage();
  dash.on('pageerror', e => errores.push('dashboard: ' + e.message));
  await dash.goto(base + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await dash.waitForTimeout(1500);
  await ctx.close();

  // These are attempted endpoints: the stub aborts sockets before messages exist.
  // Actual SDP/ICE-only traffic and durable RTC delivery are checked by peer-sync-browser.test.js.
  const tabla = Object.fromEntries(Object.entries(porAccion).map(([k, v2]) => [k, [...v2].sort()]));
  console.log('DESTINOS POR ACCION ' + JSON.stringify(tabla, null, 1));
  const todo = Object.values(tabla).flat();
  // Permit the exact metadata route, not every WebSocket on the sync hostname.
  for (const s of todo) {
    const split = s.indexOf(' '), tipo = s.slice(0, split), u = new URL(s.slice(split + 1));
    if (/(^|\.)firebaseio\.com$/i.test(u.hostname)) { // second durable layer: only the app's own database
      assert.equal(u.hostname, 'friendly-123-ab7b3-default-rtdb.firebaseio.com', 'foreign Firebase database: ' + s);
      assert.match(u.pathname, FIREBASE_ALLOWED_PATH);
      continue;
    }
    if (/(^|\.)supabase\.co$/i.test(u.hostname)) { // durable relay (JFC 2026-11-02): only the app's own project
      assert.equal(u.hostname, 'uhvzdrlhmznxxelniizi.supabase.co', 'foreign Supabase project: ' + s);
      if (tipo === 'WS') assert.match(u.pathname, /^\/realtime\/v1\/websocket$/);
      else assert.match(u.pathname, /^\/rest\/v1\/rpc\/f123_relay_[a-z_]+$/);
      continue;
    }
    if (u.hostname === 'friendly123-sync-relay.jfcarpio.workers.dev') {
      assert.equal(tipo, 'WS', 'sync coordinator must not accept HTTP business traffic');
      assert.equal(u.protocol, 'wss:');
      assert.match(u.pathname, /^\/signal\/[a-f0-9]{40}$/);
      assert.deepEqual([...u.searchParams.keys()], ['peer']);
      assert.match(u.searchParams.get('peer'), /^[a-f0-9]{32}$/);
      assert.equal(u.hash, '');
    } else {
      assert.notEqual(tipo, 'WS', 'unexpected external socket: ' + s);
      if (/\.workers\.dev$/i.test(u.hostname)) {
        if (u.hostname === 'friendly123-relay-privado.jfcarpio.workers.dev') {
          assert.match(u.pathname, /^\/f123\/[a-f0-9]{40}(-y|-ops|-fotos)?\/(session|head|pull|op|ckpt|ts)$/);
        } else {
          assert.equal(u.hostname, 'friendly123-licencias.jfcarpio.workers.dev');
        }
      }
    }
  }
  assert.deepEqual(errores.filter(e => /Cloudflare data connection/.test(e)), []);
});
