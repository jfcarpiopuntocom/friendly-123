'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const {selectTests} = require('../scripts/pruebas-del-area.cjs');

test('even CSS-only releases exercise the customer workflows before promotion', () => {
  const selected = selectTests(['docs/app-style-02.min.css']);
  for (const file of ['ui-continuity.test.js','expense-presale-allocation-browser.test.js',
    'expense-receipt-period.test.js','p0-one-apparatus-local-journey.test.cjs',
    'p0-v970-credit-demo-app.test.cjs',
    'p0-hermes-roles-cobros-real-source.test.cjs',
    'credit-forward-gap.test.cjs',
    'p0-v1001-fiado-primitive-fallback.test.cjs',
    'sale-credit-browser-v489.test.js',
    'credit-sale-payment-pin.test.js']) {
    assert.ok(selected.includes('test/' + file), 'missing release guard: ' + file);
  }
});

test('app and dashboard preserve the previous release controls', async t => {
  const {inventory, losses} = require('../scripts/ui-continuity.cjs');
  const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
  const base = process.env.BASE_SHA || (git('branch','-r','--list','origin/estable') ? 'origin/estable' : 'HEAD^');
  const sha = git('rev-parse','--verify','--end-of-options',base + '^{commit}');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    for (const file of ['docs/index.html','docs/dashboard.html']) {
      const previous = await page.evaluate(inventory, git('show', sha + ':' + file));
      const html = fs.readFileSync(file,'utf8');
      const current = await page.evaluate(inventory, html);
      assert.ok(previous.length && current.length);
      assert.deepEqual(losses(previous, current), [], file + ' vs ' + sha);
      t.diagnostic(file + ': ' + previous.length + ' previous controls, ' + current.length + ' current');
      if (file !== 'docs/index.html') continue;
      const mutations = [
        ['#gastoFactura', 'remove'], ['#gastoMonto','disabled'], ['#gastoFecha','readOnly'],
        ['#gastoMetodoPago option[value=transfer]','remove'], ['#gastoFoto','hidden'],
        ['[data-vista=inventario]','remove'], ['#inputBuscarInventario','duplicate'],
        ['#gastoFactura','type'], ['#gastoFactura','shorten'], ['#gastoConcepto','hideParent'],
        ['[onclick="registrarGasto()"]','remove']
      ];
      for (const [selector, change] of mutations) {
        const altered = await page.evaluate(({html,selector,change}) => {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const el = doc.querySelector(selector);
          if (!el) throw Error('Stale mutation target ' + selector);
          if (change === 'remove') el.remove();
          else if (change === 'duplicate') el.after(el.cloneNode(true));
          else if (change === 'type') el.type = 'number';
          else if (change === 'shorten') el.maxLength = 5;
          else if (change === 'hideParent') el.parentElement.style.display = 'none';
          else el[change] = true;
          return doc.documentElement.outerHTML;
        }, {html,selector,change});
        assert.ok(losses(current, await page.evaluate(inventory, altered)).length, selector + ' ' + change);
      }
      assert.deepEqual(losses(current,await page.evaluate(inventory,html + '<button id="extra">New</button>')),[]);
      t.diagnostic(mutations.length + ' regressions detected, additive control accepted');
    }
  } finally { await browser.close(); }
});
