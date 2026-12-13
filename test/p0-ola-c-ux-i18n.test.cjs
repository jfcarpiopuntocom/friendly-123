'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('Ola C wires #1/#2 chip order badges, ES/EN plan modals/filters and ocAlert in shelves', () => {
  const ui = read('docs/plan-pagos-ui.js');
  assert.match(ui, /ord\.className = "pp-ord"/);
  assert.match(ui, /ord\.textContent = "#" \+ \(idx \+ 1\)/);
  assert.match(ui, /Cambiar acuerdo de cuotas/);
  assert.match(ui, /Ver quiénes son/);
  assert.match(ui, /Atrasados/);

  const perchas = read('docs/vista-perchas.js');
  assert.match(perchas, /if \(window\.ocAlert\) window\.ocAlert\(msgFull\)/);
  assert.match(perchas, /if \(window\.ocAlert\) window\.ocAlert\(msgPtr\)/);
  assert.match(perchas, /if \(window\.ocAlert\) window\.ocAlert\(msgRes\)/);
});

test('pintarSaldoCartera renders localized ES/EN debt and restricted credit badges', async () => {
  const appSrc = read('src/app/app-inline-01.js');
  const fnStart = appSrc.indexOf('async function pintarSaldoCartera(');
  const fnEnd = appSrc.indexOf('\nfunction _accionesVinculoCartera(', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart);
  const cardEl = { innerHTML: '', dataset: { clienteNombre: 'Ana' }, append() {} };
  let locale = 'es-EC';
  const ctx = {
    window: {
      OCAuth: { rolActual: () => 'empleado' },
      OCI18n: { locale: () => locale },
      AMG: { Cartera: { alertaActiva: () => true } },
    },
    document: { getElementById: id => (id === 'cartera-c1' ? cardEl : null) },
    escHtml: String,
    fmtMoney: n => '$' + Number(n).toFixed(2),
    argHtml: JSON.stringify,
    t: String,
    _credExpOverride: () => '',
    _accionesVinculoCartera: () => '',
    console,
    Date, Math, Number, Array, Object, Set, JSON, Promise, Error,
  };
  vm.runInNewContext(appSrc.slice(fnStart, fnEnd) + '\nthis.pintarSaldoCartera = pintarSaldoCartera;', ctx);

  await ctx.pintarSaldoCartera('c1', {
    saldo: -25,
    integridad: { ok: true },
    historial: [{ id: 'c', tipo: 'cargo', monto: 25 }],
  });
  assert.match(cardEl.innerHTML, />pendiente</);

  await ctx.pintarSaldoCartera('c1', {
    saldo: 10,
    integridad: { ok: true },
    historial: [{ id: 'a', tipo: 'abono', monto: 10, motivo: '[for:Gorra][exp:2020-01-01]' }],
  });
  assert.match(cardEl.innerHTML, /solo para: Gorra/);
  assert.match(cardEl.innerHTML, /VENCIDO/);

  locale = 'en-US';
  await ctx.pintarSaldoCartera('c1', {
    saldo: -25,
    integridad: { ok: true },
    historial: [{ id: 'c', tipo: 'cargo', monto: 25 }],
  });
  assert.match(cardEl.innerHTML, />pending</);
});
