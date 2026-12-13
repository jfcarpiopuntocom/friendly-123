'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/app/app-inline-01.js'), 'utf8');
const planSrc = fs.readFileSync(path.resolve(__dirname, '../docs/plan-pagos.js'), 'utf8');

test('statement returns structured reasonCode and printable fallback button', () => {
  const fnSrc = appSrc.slice(
    appSrc.indexOf('function statement(view)'),
    appSrc.indexOf('async function', appSrc.indexOf('function renderStatement('))
  ) + '\nreturn { statement, renderStatement };';
  const { statement, renderStatement } = new Function(fnSrc)();

  assert.equal(statement({ puedeExportar: false }).reasonCode, 'F123_STMT_RESTRICTED');
  assert.equal(statement({ puedeExportar: true, historialEnConflicto: true }).reasonCode, 'F123_STMT_OWNERSHIP_CONFLICT');
  assert.equal(statement({ puedeExportar: true, saldoProvisional: true }).reasonCode, 'F123_STMT_PROVISIONAL');

  const ok = renderStatement({
    puedeExportar: true,
    integridad: { ok: true },
    saldo: -80,
    historial: [
      { id: 'c1', tipo: 'cargo', monto: 100, pendiente: 80, fecha: 1700000000000 },
      { id: 'a1', tipo: 'abono', monto: 20, sinAsignar: 0, fecha: 1700000001000 },
      { id: 'a2', tipo: 'abono', monto: 30, sinAsignar: 30, revertido: true, fecha: 1700000002000 },
      { id: 'r2', tipo: 'reverso_abono', abonoId: 'a2', monto: 30, sinAsignar: 30, fecha: 1700000003000 },
    ],
  }, { customer: 'Ana', locale: 'es-EC' });
  assert.equal(ok.status, 'ready');
  assert.match(ok.html, /Imprimir \/ Guardar PDF/);
  assert.match(ok.html, /class="rev"/);
});

test('pintarSaldoCartera excludes reversed payments from card breakdown and credit expiry', async () => {
  const fnStart = appSrc.indexOf('async function pintarSaldoCartera(');
  const fnEnd = appSrc.indexOf('\nfunction _accionesVinculoCartera(', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart);
  const cardEl = { innerHTML: '', dataset: { clienteNombre: 'Ana' }, append() {} };
  const ctx = {
    window: {
      OCAuth: { rolActual: () => 'empleado' },
      OCI18n: { locale: () => 'es-EC' },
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
    saldo: -80,
    integridad: { ok: true },
    historial: [
      { id: 'c', tipo: 'cargo', monto: 100, motivo: 'Compra' },
      { id: 'a1', tipo: 'abono', monto: 20, motivo: 'Efectivo' },
      { id: 'a2', tipo: 'abono', monto: 30, revertido: true, motivo: 'Error' },
      { id: 'r2', tipo: 'reverso_abono', abonoId: 'a2', monto: 30, motivo: 'Reverso' },
    ],
  });
  assert.match(cardEl.innerHTML, /Cargos \$100\.00 − pagos\/créditos \$20\.00 = deuda \$80\.00/);
  assert.doesNotMatch(cardEl.innerHTML, /\+\$30\.00/);
  assert.match(cardEl.innerHTML, /\$0\.00 \(\$30\.00\)/);

  // Reversed credit with expired [for:...][exp:...] must not strike through valid credit
  await ctx.pintarSaldoCartera('c1', {
    saldo: 15,
    integridad: { ok: true },
    historial: [
      { id: 'aOld', tipo: 'abono', monto: 10, revertido: true, motivo: '[for:Gorra][exp:2020-01-01]' },
      { id: 'rOld', tipo: 'reverso_abono', abonoId: 'aOld', monto: 10 },
      { id: 'aNew', tipo: 'abono', monto: 15, motivo: 'Saldo libre' },
    ],
  });
  assert.doesNotMatch(cardEl.innerHTML, /EXPIRED/);
  assert.doesNotMatch(cardEl.innerHTML, /text-decoration:line-through;opacity:\.7/);
});

test('plan-pagos avisarDesdeDias measures from oldest unpaid installment and caps numCuotas', async () => {
  const hechos = [
    {
      id: 'p1',
      tipo: 'plan_pago_creado',
      fecha: Date.UTC(2026, 0, 1),
      datos: {
        clienteId: 'c1',
        montoTotal: 30,
        numCuotas: 3,
        montoCuota: 10,
        primerVencimiento: new Date(2026, 0, 1).toISOString(),
        frecuencia: 'mensual',
        diaAncla: 1,
        avisarDesdeDias: 5,
      },
    },
  ];
  const ctx = {
    AMG: {
      Hechos: {
        todos: async () => hechos.slice(),
        registrar: async () => ({ id: 'ok' }),
      },
    },
    Date, Math, Number, Array, Object, Map, String, Promise, Error, console,
  };
  ctx.window = ctx;
  vm.runInNewContext(planSrc, ctx);

  // On Feb 2 (32 days past unpaid Jan 1 installment, only 1 day past Feb 1): MUST be atrasado
  const st0 = await ctx.AMG.PlanPagos.estadoDelPlan('c1', new Date(2026, 1, 2));
  assert.equal(st0.estado, 'atrasado');

  // After paying $10 (Jan 1 covered, Feb 1 unpaid by 1 day < 5 days grace): MUST be al_dia
  hechos.push({ id: 'ab1', tipo: 'cartera_abono', fecha: Date.UTC(2026, 0, 5), datos: { clienteId: 'c1', monto: 10 } });
  const st1 = await ctx.AMG.PlanPagos.estadoDelPlan('c1', new Date(2026, 1, 2));
  assert.equal(st1.estado, 'al_dia');

  // Cap on excessive numCuotas
  await assert.rejects(
    () => ctx.AMG.PlanPagos.crearPlan('c1', { montoTotal: 100, numCuotas: 500, frecuencia: 'mensual' }),
    /maximo 120 cuotas/
  );
});

test('pago-intento-idb exposes structured error codes on conflict', async () => {
  const { indexedDB } = require('fake-indexeddb');
  const mod = await import(pathToFileURL(path.resolve(__dirname, '../src/pago-intento-idb.mjs')).href);
  const store = mod.createPaymentIntentStore({ indexedDB, namespace: 'a'.repeat(64) });
  await store.putIfAbsent({ clientId: 'c-code', kind: 'payment', value: { opId: 'op-1', monto: 10 } });
  await assert.rejects(
    () => store.putIfAbsent({ clientId: 'c-code', kind: 'payment', value: { opId: 'op-2', monto: 20 } }),
    err => err.code === 'F123_IDB_CONFLICT'
  );
});
