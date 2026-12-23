#!/usr/bin/env node
// recorrido-vivo.cjs (Oct14fixes 4, JFC 2026-10-14: "dejemos de sentir que Belen encuentra
// los problemas por nosotros"). Recorre la app VIVA como un cliente nuevo, SOLO LECTURA:
// no entra con PIN, no crea licencias, no toca cuadernos. Falla (exit 1) si:
//  - la app o el tablero lanzan errores de JavaScript al abrir (Chromium y WebKit/iPhone);
//  - el tablero no muestra la version publicada (caso "Dashboard v498" del 14 oct);
//  - algun archivo del shell servido no cuadra con su SHA-256 del manifiesto.
// Uso: node scripts/recorrido-vivo.cjs [baseUrl]   (por defecto https://jfcarpiopuntocom.github.io/friendly-123/)
const { chromium, webkit, devices } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const {inventory, losses} = require('./ui-continuity.cjs');
const crypto = require('node:crypto');
const BASE = (process.argv[2] || 'https://jfcarpiopuntocom.github.io/friendly-123/').replace(/\/?$/, '/');
const fallas = [];
const mal = (m) => { fallas.push(m); console.log('FALLA ' + m); };

async function bajar(rel) {
  const r = await fetch(BASE + rel + (rel.includes('?') ? '&' : '?') + 'r=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error(rel + ' HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

async function recorrer(nombre, engine, opciones) {
  const browser = await engine.launch({ headless: true });
  try {
    const ctx = await browser.newContext(opciones);
    for (const pagina of ['', 'dashboard.html']) {
      const page = await ctx.newPage();
      const errores = [];
      page.on('pageerror', (e) => errores.push(String(e && e.message || e)));
      const response = await page.goto(BASE + pagina, { waitUntil: 'load', timeout: 60000 });
      const file = pagina || 'index.html';
      const expected = await page.evaluate(inventory, fs.readFileSync(path.join(__dirname,'../docs',file),'utf8'));
      const served = await page.evaluate(inventory, await response.text());
      const missing = losses(expected, served);
      console.log(nombre + ' ' + file + ': ' + served.length + ' controles publicados, ' + missing.length + ' diferencias incompatibles');
      for (const issue of missing) mal(nombre + ' ' + file + ': ' + issue);
      await page.waitForTimeout(4000);
      if (!pagina) {
        const invalid = await page.evaluate(() => ['gastoConcepto','gastoCategoria','gastoMonto',
          'gastoFecha','gastoFactura','gastoMetodoPago','gastoFoto','gastoDestino'].filter(id => {
          const fields = document.querySelectorAll('#vista-gastos #' + id);
          return fields.length !== 1 || fields[0].disabled || fields[0].readOnly || fields[0].hidden;
        }));
        if (invalid.length) mal(nombre + ' Expenses: ' + invalid.join(', '));
      }
      // ResizeObserver es ruido conocido del navegador, no un fallo de la app.
      const reales = errores.filter((e) => !/ResizeObserver loop/.test(e));
      if (reales.length) mal(`${nombre} ${pagina || 'app'}: ${reales.length} error(es) JS: ${reales.slice(0, 3).join(' | ')}`);
      if (pagina === 'dashboard.html') {
        const etiqueta = await page.locator('#dashboard-version').textContent().catch(() => '');
        recorrer.etiquetas.push(`${nombre}: ${etiqueta}`);
        if (!etiqueta.includes(recorrer.release)) mal(`${nombre} tablero dice "${etiqueta}" y la version publicada es ${recorrer.release}`);
      }
      await page.close();
    }
  } finally { await browser.close(); }
}
recorrer.etiquetas = [];

(async () => {
  const version = JSON.parse((await bajar('version.json')).toString('utf8'));
  recorrer.release = String(version.releaseName || version.shell.replace(/^f123-shell-/, ''));
  console.log(`Publicado: ${version.shell} (${version.releaseName}) en ${BASE}`);
  const manifiesto = JSON.parse((await bajar('version-manifest.json')).toString('utf8'));
  const archivos = manifiesto.archivos || manifiesto.files || {};
  let ok = 0;
  for (const [rel, esperado] of Object.entries(archivos)) {
    const hash = String(typeof esperado === 'object' ? (esperado.sha256 || esperado.hash) : esperado).replace(/^sha256-/, '');
    try {
      const real = crypto.createHash('sha256').update(await bajar(rel.replace(/^\.\//, ''))).digest('hex');
      if (real !== hash) mal(`archivo ${rel}: SHA-256 servido no cuadra con el manifiesto`); else ok++;
    } catch (e) { mal(`archivo ${rel}: ${e.message}`); }
  }
  console.log(`Manifiesto: ${ok}/${Object.keys(archivos).length} archivos cuadran`);
  await recorrer('Chromium escritorio', chromium, { viewport: { width: 1280, height: 800 } });
  await recorrer('Safari iPhone', webkit, { ...devices['iPhone 13'] });
  console.log(recorrer.etiquetas.join('\n'));
  if (fallas.length) { console.log(`\n${fallas.length} falla(s). La app viva tiene un problema que un cliente veria.`); process.exit(1); }
  console.log('\nRecorrido limpio.');
})().catch((e) => { console.log('FALLA del recorrido: ' + e.message); process.exit(1); });
