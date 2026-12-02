'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(repo, 'src', 'app', 'app-inline-01.js'), 'utf8');
const minSrc = fs.readFileSync(path.join(repo, 'docs', 'app-inline-01.min.js'), 'utf8');

function extract(s) {
  const a = s.indexOf('function _comisionFilaHtml(');
  const b = s.indexOf('function renderPerchaCard(', a);
  const c = s.indexOf('async function abrirEditorComisionista(id, pr)');
  const d = s.indexOf('/* Ir a la tarjeta de un cliente', c);
  assert.ok(a >= 0 && b > a && c > b && d > c, 'commission editor slices not found');
  return s.slice(a, b) + '\n' + s.slice(c, d);
}

test('v0.9.63 L21: shared commission editor helpers preserve rendering, add-tier binding and save flow', async () => {
  assert.ok(src.includes('function _comisionTramosHtml('));
  assert.ok(src.includes('function _comisionFooterHtml('));
  assert.ok(src.includes('function _comisionAtarAgregar('));
  assert.ok(minSrc.includes('_comisionTramosHtml') && minSrc.includes('_comisionFooterHtml'));

  const slice = extract(src);
  for (const person of [false, true]) {
    const trace = [], elements = new Map();
    const rows = [{ dataset: { ocListo: '1' }, querySelector(k) { return { value: k === '.oc-com-hasta' ? '150' : '25' }; } }];
    function element(id) {
      if (!elements.has(id)) {
        const handlers = {};
        elements.set(id, {
          id, handlers, style: {}, value: id === 'oc-com-base' ? '25' : id === 'oc-com-casa' ? '75' : '5',
          checked: false, innerHTML: '', textContent: '',
          addEventListener(k, fn) { trace.push(['bind', id, k]); handlers[k] = fn; },
          querySelector(k) { return element(k); },
          querySelectorAll(k) { return k === '.oc-com-fila' ? rows : []; },
          insertAdjacentHTML(pos, html) { trace.push(['insert', id, pos, html]); }
        });
      }
      return elements.get(id);
    }
    const window = {
      t: (k) => 'EN:' + k, tf: (k, v) => k + JSON.stringify(v),
      OCI18n: { locale: () => 'en' },
      OCPromotorasCache: [{ id: 'p', nombre: 'Artist', comisionBase: 12 }]
    };
    const document = { getElementById: element };
    const escHtml = (x) => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
    const fetch = async (url, options) => { trace.push(['fetch', url, options]); return { ok: true, json: async () => ({}) }; };
    const api = new Function(
      'window', 'document', 'escHtml', 'fetch', 'API', 'cargarPerchas', 'cargarComisiones', 'renderGestionPromotoras',
      slice + ';return { abrirEditorComision, abrirEditorComisionista };'
    )(window, document, escHtml, fetch, '/synthetic', () => {}, () => {}, () => {});

    await (person ? api.abrirEditorComisionista : api.abrirEditorComision)('id1', {
      nombre: 'Test', promotoraId: 'p', usarComisionPropia: true, comisionSocio: 25, comisionBase: 25,
      metaMensual: 100, contribFija: 0, minimoGarantizado: 0, baseComision: 'bruto',
      rebajaEdad: { activa: false, pasos: [] }, escalasComision: [{ hasta: 500, comision: 20 }],
      telefono: '', notas: ''
    });
    const html = element('oc-comision-caja').innerHTML;
    assert.ok(html.includes('id="oc-com-filas"') && html.includes('id="oc-com-agregar"') && html.includes('id="oc-com-guardar"'));
    element('oc-com-agregar').handlers.click();
    assert.equal(trace.filter((x) => x[0] === 'insert').length, 1);
    await element('oc-com-guardar').handlers.click();
    const calls = trace.filter((x) => x[0] === 'fetch');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], person ? '/synthetic/promotoras/id1' : '/synthetic/ubicaciones/id1');
  }
});
