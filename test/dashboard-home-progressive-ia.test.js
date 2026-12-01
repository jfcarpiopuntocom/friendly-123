'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');

const DOCS = path.resolve(__dirname, '../docs');
const ORIGIN = 'http://localhost:18546';
const LIC = 'F123-TEST-0000-0000-00000';
const SHOT_DIR = process.env.DASH_SHOT_DIR || '';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const SOLO_EN = new Set((
  'the your you and of to with for from this that is are not still pay paid pending sales ' +
  'commission commissions customer customers product products price cost margin date today home team alerts tools ' +
  'restock search refresh print who when house takes sold rack shelf deal month people collected profit buyers last ' +
  'description category amount units order reorder transfers phone age country detail device owner receipt goal tiers ' +
  'payments support inventory value events expenses monthly copy report history got how we handle data see my ' +
  'business board waiting snapshot finance status type event associate associates seller none each where goes ' +
  'earned most adjust record full partial unit broken lost selling freight shipping taxes customs other received ' +
  'healthy opportunity urgent dormant running low connected live instant access activity check accountant ago ' +
  'before after split recorded breakdown more view explore manage attention needs money account rent utilities supplies payroll'
).split(/\s+/));

const SOLO_ES = new Set((
  'de la el los las que en por para con sin del hoy ventas venta clientes cliente producto productos ' +
  'percha perchas pendiente pendientes equipo dispositivo dispositivos tu tus ningún todavía entró ganancia inventario ' +
  'dormido sano oportunidad urgente acaba cuaderno lienzo tablero cargando comisionista comisionistas comisión ' +
  'comisiones pagos casa mes rojo vendido cómo datos tratamos desde hasta todas todo historial medio registrado netas ' +
  'efectivo fiado otros devoluciones precio importe vivo instante conectado conexión aparato después costo movimiento ' +
  'unidades vendibles ganas cada una escribe cuánto pagaste liquidar quienes cobran queda ver persona misma puede ser ' +
  'artista distintos cosas ciertas vez alta formulario sincronizan aparatos negocio reponer cero filtro deja juntos ' +
  'compró hace compras monto matriz comportamiento contar cuotas ahí mismo dueño soporte herramientas inicio alertas ' +
  'gastos abonos reparto desglose arriendo insumos nómina transporte impuestos mantenimiento explorar gestionar requiere atención'
).split(/\s+/));

function foreignWords(texts, lang) {
  const bad = [];
  const list = lang === 'es' ? SOLO_EN : SOLO_ES;
  for (const t of texts) {
    const ws = t.toLowerCase().split(/[^0-9a-záéíóúñü]+/i).filter((w) => w && !/\d/.test(w));
    const hit = ws.filter((w) => list.has(w));
    if (lang === 'en' && /[áéíóúñ¿¡]/i.test(t)) hit.push('(accent)');
    if (hit.length) bad.push(`${t.slice(0, 120)} <- ${hit.join(',')}`);
  }
  return bad;
}

function makeFact(writer, seq, tipo, datos, hashPrevio, ts) {
  const h = {
    id: `${writer}-${seq}`,
    instanceId: writer,
    autor: 'dueno',
    reloj: { [writer]: seq },
    ts,
    tipo,
    datos,
    hashPrevio: hashPrevio || '',
    hash: ''
  };
  const canonical = JSON.stringify({
    id: h.id, instanceId: h.instanceId, autor: h.autor, reloj: h.reloj,
    ts: h.ts, tipo: h.tipo, datos: h.datos, hashPrevio: h.hashPrevio
  });
  h.hash = createHash('sha256').update(canonical).digest('hex');
  return h;
}

async function createContext(browser, opts = {}) {
  const ctx = await browser.newContext(Object.assign({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block'
  }, opts));
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.abort();
    const file = path.resolve(DOCS, u.pathname.slice(1));
    if (!file.startsWith(DOCS + path.sep)) return route.abort();
    try {
      await route.fulfill({
        status: 200,
        contentType: MIME[path.extname(file)] || 'application/octet-stream',
        body: fs.readFileSync(file)
      });
    } catch (_) {
      await route.fulfill({ status: 404, body: 'absent' });
    }
  });
  await ctx.addInitScript(() => {
    window.WebSocket = class {
      constructor() { this.readyState = 3; }
      send() {}
      close() {}
      addEventListener() {}
      removeEventListener() {}
    };
  });
  return ctx;
}

async function seedFullBusiness(ctx, lang = 'en') {
  const app = await ctx.newPage();
  await app.goto(ORIGIN + '/index.html', { waitUntil: 'load' });
  await app.waitForFunction(() => window.OCAuth && window.OCSecure && window.OCBusinessReadModel);

  const prevMonthDate = new Date();
  prevMonthDate.setUTCDate(1);
  prevMonthDate.setUTCMonth(prevMonthDate.getUTCMonth() - 1);
  const prevDateStr = prevMonthDate.toISOString().slice(0, 10);

  await app.evaluate(async ({ lic, lang, prevDateStr }) => {
    window.OCAuth = Object.assign({}, window.OCAuth, { rolActual: () => 'dueno' });
    localStorage.setItem('f123_lang', lang);
    localStorage.setItem('f123_owned', JSON.stringify({ licenseCode: lic, nombreNegocio: 'Kora Studio' }));
    await window.OCSecure.guardarSecreto('789', ['260'], '357', '');
    const api = async (u, m = 'GET', b) => {
      const r = await fetch(u, {
        method: m,
        headers: b ? { 'Content-Type': 'application/json' } : undefined,
        body: b ? JSON.stringify(b) : undefined
      });
      const j = await r.json();
      if (r.status >= 400) throw new Error(`${m} ${u} ${r.status} ${JSON.stringify(j)}`);
      return j;
    };
    const mika = await api('/api/promotoras', 'POST', { nombre: 'Mika Zed', comisionBase: 40 });
    const rack = await api('/api/ubicaciones', 'POST', { nombre: 'Mora 7', tipo: 'socio', comisionSocio: 40 });
    await api('/api/ubicaciones/' + rack.id, 'PUT', { promotoraId: mika.id });
    const pPartner = await api('/api/productos', 'POST', {
      nombre: 'Kilo Mug', barcode: 'KM-001', sku: '2010001',
      precio: 100, costo: 30, stockInicial: 20, stockMinimo: 2, ubicacionId: rack.id
    });
    const pHouse = await api('/api/productos', 'POST', {
      nombre: 'Kilo Tote', barcode: 'KT-002', sku: '2010002',
      precio: 45, costo: 15, stockInicial: 20, stockMinimo: 2
    });
    const pCredit = await api('/api/productos', 'POST', {
      nombre: 'Kilo Lamp', barcode: 'KL-003', sku: '2010003',
      precio: 60, costo: 20, stockInicial: 10, stockMinimo: 1
    });
    await api('/api/productos', 'POST', {
      nombre: 'Kilo Candle', barcode: 'KC-004', sku: '2010004',
      precio: 20, costo: 8, stockInicial: 1, stockMinimo: 5
    });
    for (let i = 0; i < 3; i++) await api(`/api/productos/${pPartner.id}/venta`, 'POST', { cantidad: 1, info: { formaPago: 'cash' } });
    for (let i = 0; i < 4; i++) await api(`/api/productos/${pHouse.id}/venta`, 'POST', { cantidad: 1, info: { formaPago: 'cash' } });
    await api(`/api/productos/${pCredit.id}/venta`, 'POST', { cantidad: 1, info: { formaPago: 'fiado' } });

    const todayStr = window.OCBusinessReadModel.day(
      new Date().toISOString(),
      localStorage.getItem('f123_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone
    );
    await api('/api/gastos', 'POST', { concepto: 'Studio rent', monto: 120, categoria: 'rent', fecha: todayStr });
    await api('/api/gastos', 'POST', { concepto: 'Power bill', monto: 45, categoria: 'utilities', fecha: todayStr });
    await api('/api/gastos', 'POST', { concepto: 'Courier', monto: 20, categoria: 'transport', fecha: todayStr });
    await api('/api/gastos', 'POST', { concepto: 'Door lock', monto: 65, categoria: 'maintenance', fecha: prevDateStr });

    // Record real hash-chained payment facts via the app's own ledger
    await window.AMG.Hechos.registrar('cartera_abono', { clienteId: 'cli-1', monto: 25, motivo: 'Cash installment', opId: 'op-abono-1' });
    await window.AMG.Hechos.registrar('cartera_abono', { clienteId: 'cli-1', monto: 10, motivo: '[for:promo] Store credit', opId: 'op-abono-2' });

    // Ensure adjustments array is present on local state so businessResult coverage matches /reporting/corte
    const rawSt = localStorage.getItem('f123_estado_v4');
    if (rawSt) {
      const st = JSON.parse(rawSt);
      if (!Array.isArray(st.ajustesComision)) {
        st.ajustesComision = [];
        localStorage.setItem('f123_estado_v4', JSON.stringify(st));
      }
    }

    // Boot post-PIN scripts so #vista-gastos (cargarGastos) is live for exact parity assertion
    const gate = document.getElementById('oc-gate');
    if (gate) gate.style.display = 'none';
    window.dispatchEvent(new CustomEvent('oc-login', { detail: { rol: 'dueno', demo: false } }));
  }, { lic: LIC, lang, prevDateStr });

  await app.waitForFunction(() => window.__ocPostPinListo === true && typeof window.cargarGastos === 'function', null, { timeout: 10000 });

  return app;
}

async function openDashboard(ctx, hash = '') {
  const dash = await ctx.newPage();
  const errors = [];
  dash.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  dash.on('console', (m) => {
    if (m.type() !== 'error') return;
    // External CDN assets (Tabulator) are intentionally aborted in offline Playwright mode.
    if (/Failed to load resource: net::ERR_FAILED/.test(m.text())) return;
    errors.push('console: ' + m.text());
  });
  await dash.goto(ORIGIN + '/dashboard.html' + hash, { waitUntil: 'load' });
  await dash.fill('#pin', '789');
  await dash.click('#entrar');
  await dash.waitForFunction(() =>
    getComputedStyle(document.getElementById('tablero')).display !== 'none' &&
    document.querySelectorAll('#hub-fin-core .hub-fin-card').length === 5,
    null, { timeout: 10000 }
  );
  return { dash, errors };
}

async function saveShot(page, name) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: false });
}

for (const [engineName, engine] of [['Chromium', chromium], ['WebKit', webkit]]) {
  test(`(${engineName}) 1+3. Exact Expenses parity, progressive disclosure, category chips & ?tab=gastos deep-link`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const ctx = await createContext(browser, { viewport: { width: 1280, height: 900 } });
      const app = await seedFullBusiness(ctx, 'en');

      // Read canonical values directly from #vista-gastos in the app
      await app.evaluate(() => window.cargarGastos());
      await app.waitForFunction(() => document.querySelectorAll('#gastosResumen > div').length === 9, null, { timeout: 8000 });
      const appExpenses = await app.evaluate(() => {
        const cards = [...document.querySelectorAll('#gastosResumen > div')].map((d) => d.children[1].textContent.trim());
        const chips = [...document.querySelectorAll('#gastosPorCategoria .oc-gasto-chip')].map((b) => b.textContent.trim());
        return {
          gastosMes: cards[0],
          totalGastos: cards[1],
          ventasMes: cards[2],
          recibidoMes: cards[3],
          neto: cards[4],
          margenTrasGastos: cards[5],
          resultadoCasa: cards[6],
          comPaga: cards[7],
          comRecibe: cards[8],
          chips
        };
      });

      const { dash, errors } = await openDashboard(ctx);
      // Wait for async IDB chain verification to resolve Money received this month
      await dash.waitForFunction(() => {
        const v = document.querySelector('#hub-fin-core [data-fin-k="recibidoMes"] .hub-fin-v');
        return v && v.textContent.trim() !== '—';
      }, null, { timeout: 8000 });

      // Assert above-the-fold placement and collapsed progressive details
      const layout = await dash.evaluate(() => {
        const core = document.getElementById('hub-fin-core').getBoundingClientRect();
        const details = document.getElementById('hub-fin-mas');
        const extra = document.getElementById('hub-fin-extra').getBoundingClientRect();
        const alerts = document.getElementById('hub-pulso-alertas');
        const read = (k) => document.querySelector(`[data-fin-k="${k}"] .hub-fin-v`)?.textContent.trim();
        const chips = [...document.querySelectorAll('#hub-gastos-cats .hub-cat-chip')].map((s) => s.textContent.trim());
        return {
          coreBottom: core.bottom,
          innerHeight: window.innerHeight,
          detailsOpen: details.open,
          extraHeight: extra.height,
          alertsHidden: alerts.hidden,
          alertLinks: [...alerts.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), h: a.getBoundingClientRect().height })),
          chips,
          values: {
            ventasMes: read('ventasMes'),
            recibidoMes: read('recibidoMes'),
            gastosMes: read('gastosMes'),
            neto: read('neto'),
            resultadoCasa: read('resultadoCasa'),
            totalGastos: read('totalGastos'),
            margenTrasGastos: read('margenTrasGastos'),
            comPaga: read('comPaga'),
            comRecibe: read('comRecibe')
          }
        };
      });

      assert.ok(layout.coreBottom <= layout.innerHeight, `core cards above fold: ${layout.coreBottom} <= ${layout.innerHeight}`);
      assert.equal(layout.detailsOpen, false, 'secondary financial breakdown starts collapsed');
      assert.equal(layout.extraHeight, 0, 'secondary cards hidden while collapsed');
      assert.equal(layout.alertsHidden, false, 'actionable alert strip visible when alerts exist');
      assert.ok(layout.alertLinks.length >= 2, 'restock + commission alerts shown');
      layout.alertLinks.forEach((a) => assert.ok(a.h >= 43.5, `alert link 44px target: ${a.href} (${a.h})`));

      // Exact cent parity with #vista-gastos across all 9 cards & category chips
      for (const k of Object.keys(layout.values)) {
        assert.equal(layout.values[k], appExpenses[k], `exact parity on ${k}: dashboard=${layout.values[k]} vs expenses=${appExpenses[k]}`);
      }
      assert.deepEqual(layout.chips, appExpenses.chips, 'sorted monthly category chips match #vista-gastos');
      assert.equal(layout.values.ventasMes, '$540.00');
      assert.equal(layout.values.recibidoMes, '$505.00');
      assert.equal(layout.values.gastosMes, '$185.00');
      assert.equal(layout.values.totalGastos, '$250.00');
      assert.equal(layout.values.neto, '$355.00');
      assert.equal(layout.values.comPaga, '$120.00');

      if (engineName === 'Chromium') await saveShot(dash, 'dash-home-desktop-1280-collapsed-light.png');

      // Expand progressive <details>
      await dash.click('#hub-fin-mas summary');
      const expanded = await dash.evaluate(() => ({
        open: document.getElementById('hub-fin-mas').open,
        extraHeight: document.getElementById('hub-fin-extra').getBoundingClientRect().height
      }));
      assert.equal(expanded.open, true);
      assert.ok(expanded.extraHeight > 40, 'expanded extra cards visible');

      if (engineName === 'Chromium') await saveShot(dash, 'dash-home-desktop-1280-expanded-light.png');

      // Deep-link #/hoy?tab=gastos via View expenses ->
      await dash.click('#hub-ver-gastos');
      await dash.waitForFunction(() => document.documentElement.getAttribute('data-hub-ruta') === 'hoy', null, { timeout: 5000 });
      const expensesTabActive = await dash.evaluate(() => ({
        on: document.querySelector('#tabsel [data-v="gastos"]').classList.contains('on'),
        tableText: document.getElementById('tabla').innerText
      }));
      assert.equal(expensesTabActive.on, true, 'gastos tab active via #/hoy?tab=gastos');
      assert.match(expensesTabActive.tableText, /Studio rent/, 'expenses table displays seeded expenses');

      // Browser Back returns to Home
      await dash.goBack();
      await dash.waitForFunction(() => document.documentElement.getAttribute('data-hub-ruta') === 'inicio', null, { timeout: 5000 });

      assert.deepEqual(errors, [], `${engineName} zero console/page errors`);
      await ctx.close();
    } finally {
      await browser.close();
    }
  });

  test(`(${engineName}) 2. Honesty guard: unverified hechos & missing cost render — (never $0.00); 0 alerts hides pulse`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const ctx = await createContext(browser, { viewport: { width: 1280, height: 900 } });
      const app = await ctx.newPage();
      await app.goto(ORIGIN + '/index.html', { waitUntil: 'load' });
      await app.waitForFunction(() => window.OCAuth && window.OCSecure);
      await app.evaluate(async (lic) => {
        window.OCAuth = Object.assign({}, window.OCAuth, { rolActual: () => 'dueno' });
        localStorage.setItem('f123_lang', 'en');
        localStorage.setItem('f123_owned', JSON.stringify({ licenseCode: lic, nombreNegocio: 'Honest Shop' }));
        await window.OCSecure.guardarSecreto('789', ['260'], '357', '');
        const api = async (u, m = 'GET', b) => (await fetch(u, {
          method: m,
          headers: b ? { 'Content-Type': 'application/json' } : undefined,
          body: b ? JSON.stringify(b) : undefined
        })).json();
        // Healthy product with NO cost (and no low stock, no commission -> 0 alerts!)
        const p = await api('/api/productos', 'POST', {
          nombre: 'Mystery Item', barcode: 'MI-1', sku: '3010001',
          precio: 50, stockInicial: 10, stockMinimo: 1
        });
        await api(`/api/productos/${p.id}/venta`, 'POST', { cantidad: 1, formaPago: 'efectivo' });
        // Simulate legacy/missing cost evidence on the recorded sale across both A/B localStorage and IDB mirror
        const ab = window.OCEstadoAB.crear({ claveBase: 'f123_estado_v4' });
        const snap = ab.leer();
        const st = JSON.parse(snap.buffers[snap.activo]);
        if (Array.isArray(st.productos)) st.productos.forEach((pr) => { pr.costo = null; });
        if (Array.isArray(st.ventas) && st.ventas.length) {
          st.ventas.forEach((v) => { v.costoUnit = null; });
          st._rev = snap.revMax + 1;
          delete st._abCommit;
          await ab.guardar(JSON.stringify(st));
          if (window.OCEstadoIDB && typeof window.OCEstadoIDB.guardar === 'function') {
            await window.OCEstadoIDB.guardar(st);
          }
        }
      }, LIC);
      // Close the app page so IDB lock is released, then delete the journal before opening Dashboard
      await app.close();
      const cleaner = await ctx.newPage();
      await cleaner.goto(ORIGIN + '/dashboard.html', { waitUntil: 'load' });
      await cleaner.evaluate(() => new Promise((resolve) => {
        const del = indexedDB.deleteDatabase('f123_hechos_db');
        del.onsuccess = del.onerror = del.onblocked = () => resolve();
      }));
      await cleaner.close();

      const { dash, errors } = await openDashboard(ctx);
      await dash.waitForTimeout(400);
      const vals = await dash.evaluate(() => {
        const read = (k) => document.querySelector(`[data-fin-k="${k}"] .hub-fin-v`)?.textContent.trim();
        return {
          ventasMes: read('ventasMes'),
          recibidoMes: read('recibidoMes'),
          margenTrasGastos: read('margenTrasGastos'),
          resultadoCasa: read('resultadoCasa'),
          alertsHidden: document.getElementById('hub-pulso-alertas').hidden
        };
      });
      assert.equal(vals.ventasMes, '$50.00');
      assert.equal(vals.recibidoMes, '—', 'missing hechos DB never invents $0.00');
      assert.equal(vals.margenTrasGastos, '—', 'missing product cost renders —');
      assert.equal(vals.resultadoCasa, '—', 'missing product cost renders —');
      assert.equal(vals.alertsHidden, true, 'pulse alert strip hidden when 0 alerts');
      assert.deepEqual(errors, [], `${engineName} zero errors`);
      await ctx.close();
    } finally {
      await browser.close();
    }
  });

  test(`(${engineName}) 4. JFC visual hard rules (375px & 1280px, light & dark emulation, >=12px, solid ink, 44px targets, zero overflow)`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      for (const [vw, vh, scheme] of [[375, 800, 'light'], [375, 800, 'dark'], [1280, 900, 'dark']]) {
        const ctx = await createContext(browser, { viewport: { width: vw, height: vh }, colorScheme: scheme });
        await seedFullBusiness(ctx, 'en');
        const { dash, errors } = await openDashboard(ctx);
        await dash.waitForFunction(() =>
          document.querySelector('#hub-fin-core [data-fin-k="recibidoMes"] .hub-fin-v')?.textContent.trim() === '$505.00',
          null, { timeout: 8000 }
        );

        if (engineName === 'Chromium' && vw === 375 && scheme === 'light') {
          await saveShot(dash, 'dash-home-mobile-375-collapsed-light.png');
        }

        // Check collapsed + expanded
        for (const step of ['collapsed', 'expanded']) {
          if (step === 'expanded') await dash.click('#hub-fin-mas summary');
          const audit = await dash.evaluate(() => {
            const bad = [], smallTargets = [];
            const hub = document.getElementById('hub');
            hub.querySelectorAll('*').forEach((el) => {
              const cs = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              if (!r.width || !r.height || cs.display === 'none' || cs.visibility === 'hidden') return;
              const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
              if (hasText) {
                if (parseFloat(cs.fontSize) < 12) bad.push(['fontSize<12', el.className || el.tagName, cs.fontSize]);
                if (/rgba\([^)]*,\s*0?\.\d+\)/.test(cs.color)) bad.push(['alphaColor', el.className || el.tagName, cs.color]);
                let p = el;
                while (p && p !== document.body) {
                  if (parseFloat(getComputedStyle(p).opacity) < 1) { bad.push(['opacity<1', p.className || p.tagName]); break; }
                  p = p.parentElement;
                }
              }
              if (el.matches('a, button, summary') && r.height < 43.5) {
                smallTargets.push([el.id || el.className || el.tagName, Math.round(r.height)]);
              }
            });
            const cardBg = getComputedStyle(document.querySelector('.hub-fin-card')).backgroundColor;
            const greenInk = getComputedStyle(document.querySelector('.hub-fin-v--verde')).color;
            const modalOn = !!document.querySelector('#pol.on, [role="alertdialog"]');
            return {
              sw: document.documentElement.scrollWidth,
              iw: window.innerWidth,
              bad,
              smallTargets,
              cardBg,
              greenInk,
              modalOn
            };
          });
          assert.ok(audit.sw <= audit.iw, `${engineName} ${vw}px ${scheme} ${step}: overflow ${audit.sw} > ${audit.iw}`);
          assert.deepEqual(audit.bad, [], `${engineName} ${vw}px ${scheme} ${step}: text rules`);
          assert.deepEqual(audit.smallTargets, [], `${engineName} ${vw}px ${scheme} ${step}: 44px targets`);
          assert.equal(audit.cardBg, 'rgb(255, 255, 255)', `${engineName} ${vw}px ${scheme}: white card bg`);
          assert.equal(audit.greenInk, 'rgb(0, 112, 74)', `${engineName} ${vw}px ${scheme}: solid green ink`);
          assert.equal(audit.modalOn, false, 'zero new error modals');
        }

        if (engineName === 'WebKit' && vw === 375 && scheme === 'dark') {
          await saveShot(dash, 'dash-home-mobile-375-expanded-dark.png');
        }

        assert.deepEqual(errors, [], `${engineName} ${vw}px ${scheme} zero errors`);
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  });

  test(`(${engineName}) 5. Bilingual parity EN <-> ES across all new Home Progressive IA elements`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      for (const lang of ['es', 'en']) {
        const ctx = await createContext(browser, { viewport: { width: 1280, height: 900 } });
        await seedFullBusiness(ctx, lang);
        const { dash, errors } = await openDashboard(ctx);
        await dash.waitForFunction(() =>
          document.querySelector('#hub-fin-core [data-fin-k="recibidoMes"] .hub-fin-v')?.textContent.trim() === '$505.00',
          null, { timeout: 8000 }
        );
        await dash.click('#hub-fin-mas summary');
        await dash.waitForTimeout(250);

        if (engineName === 'WebKit' && lang === 'es') {
          await saveShot(dash, 'dash-home-desktop-1280-es-webkit.png');
        }

        const texts = await dash.evaluate(() => {
          const out = [];
          const root = document.getElementById('hub');
          const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = w.nextNode())) {
            const p = n.parentElement;
            const s = n.nodeValue.replace(/\s+/g, ' ').trim();
            if (!s || !p || /^(SCRIPT|STYLE)$/.test(p.tagName)) continue;
            const r = p.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            out.push(s);
          }
          root.querySelectorAll('[aria-label],[title]').forEach((el) => {
            ['aria-label', 'title'].forEach((a) => {
              const v = el.getAttribute(a);
              if (v) out.push(v);
            });
          });
          return out;
        });

        assert.ok(texts.length >= 25, `${engineName} ${lang}: inspected ${texts.length} texts`);
        assert.deepEqual(foreignWords(texts, lang), [], `${engineName} ${lang}: zero cross-language leaks`);
        assert.deepEqual(errors, [], `${engineName} ${lang} zero errors`);
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  });
}

test('6. Strict coverage & coherence honesty guard: missing cobertura, partial cobertura, and finanzasCoherentes:false never fabricate $0.00', () => {
  const vm = require('node:vm');
  const RM = require('../docs/core/business-read-model.js');
  const SalesAudit = require('../docs/core/sales-audit.js');
  const src = fs.readFileSync(path.resolve(__dirname, '../src/dashboard/dashboard-main.js'), 'utf8');
  const start = src.indexOf('var HUB_GASTO_CAT = {');
  const end = src.indexOf('function pintarHub() {', start);
  assert.ok(start > 0 && end > start, 'extract resumenFinancieroMesDashboard + pintarHubFinanzas');
  const block = src.slice(start, end);

  const todayIso = new Date().toISOString();
  const todayStr = RM.day(todayIso, 'America/Guayaquil');
  function evalSnapshot(datosFixture) {
    const dom = {};
    const makeEl = (id) => (dom[id] = { id, innerHTML: '', textContent: '', hidden: false });
    ['hub-fin-core', 'hub-fin-mes', 'hub-fin-hoy', 'hub-fin-nota', 'hub-fin-extra', 'hub-gastos-cats', 'hub-pulso-alertas'].forEach(makeEl);
    const ctx = {
      window: { OCBusinessReadModel: RM, OCSalesAudit: SalesAudit },
      datos: datosFixture,
      zonaNegocioDashboard: () => 'America/Guayaquil',
      $: (id) => dom[id] || null,
      esc: (s) => String(s == null ? '' : s),
      money: (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '—' : '$' + Number(n).toFixed(2)),
      plural: (n, a, b) => n + ' ' + (n === 1 ? a : b),
      Date, Number, Math, Array, Object, Map, JSON, String, Error
    };
    vm.createContext(ctx);
    vm.runInContext(block + '; this._res = resumenFinancieroMesDashboard(); pintarHubFinanzas({ entra: null, nVentas: null }, []);', ctx);
    return { res: ctx._res, dom };
  }

  // Repro A: initial state before first verified snapshot (no cobertura at all)
  const a = evalSnapshot({ ventas: [], gastos: [] });
  for (const k of ['ventasMes', 'recibidoMes', 'gastosMes', 'totalGastos', 'neto', 'margenTrasGastos', 'resultadoCasa', 'comPaga', 'comRecibe']) {
    assert.equal(a.res[k], null, `Repro A missing cobertura: ${k} must be null (not 0)`);
  }
  assert.equal(a.res.tieneGastos, false);
  assert.match(a.dom['hub-gastos-cats'].innerHTML, /Expense breakdown pending/);
  assert.ok(!/\$0\.00/.test(a.dom['hub-fin-core'].innerHTML), 'Repro A core cards never fabricate $0.00');
  assert.ok(!/\$0\.00/.test(a.dom['hub-fin-extra'].innerHTML), 'Repro A extra cards never fabricate $0.00');

  // Repro B: partial cobertura ({ ventas:true, finanzasCoherentes:true }, gastos omitted)
  const sampleSale = { id: 'v1', fecha: todayIso, fechaLocal: todayStr, precioUnit: 100, costoUnit: 30, cantidad: 1, noCommission: true, formaPago: 'cash' };
  const b = evalSnapshot({ cobertura: { ventas: true, finanzasCoherentes: true }, ventas: [sampleSale], gastos: [] });
  assert.equal(b.res.ventasMes, 100);
  assert.equal(b.res.tieneGastos, false);
  for (const k of ['gastosMes', 'totalGastos', 'neto', 'margenTrasGastos', 'resultadoCasa', 'recibidoMes']) {
    assert.equal(b.res[k], null, `Repro B partial cobertura without gastos: ${k} must be null`);
  }
  assert.match(b.dom['hub-gastos-cats'].innerHTML, /Expense breakdown pending/);

  // Repro C: finanzasCoherentes:false -> cross-table derived metrics must all blank to null (—)
  const sampleExp = { id: 'g1', concepto: 'Rent', monto: 20, categoria: 'rent', fecha: todayStr };
  const sampleFact = { id: 'f1', tipo: 'cartera_abono', ts: Date.now(), datos: { clienteId: 'c1', monto: 10, motivo: 'Cash', opId: 'op1' } };
  const c = evalSnapshot({
    cobertura: { ventas: true, gastos: true, ajustesComision: true, hechosFinancieros: true, finanzasCoherentes: false },
    ventas: [sampleSale],
    gastos: [sampleExp],
    ajustesComision: [],
    hechosFinancieros: [sampleFact]
  });
  for (const k of ['neto', 'margenTrasGastos', 'recibidoMes', 'resultadoCasa', 'comPaga', 'comRecibe']) {
    assert.equal(c.res[k], null, `Repro C incoherent snapshot: ${k} must be null`);
  }
});
