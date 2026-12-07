'use strict';
// Belen v0.9.47 unified regression tests:
// 1. Confirmed $0 commission hiding (all-dates & monthly) preserving totals, unknown/conflict/offset rows, and truthful empty states.
// 2. Payment session generation & legacy storage fence (direct + two-phase allocation + A->B->A).
// 3. Sold collapsible product fold, black [data-belen-fold] chevron CSS, and UI2 search filter priority.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadCommissionCore() {
  const m = { exports: {} };
  new Function('module', 'window', read('docs/core/commission-history.js'))(m, {});
  return m.exports;
}

test('Belen v0.9.47: commission visibility hides confirmed $0 while preserving unknowns, conflicts, offsets, and totals', () => {
  const core = loadCommissionCore();
  const confirmedZero = {
    id: 'v1', fechaLocal: '2026-11-30', mes: '2026-11',
    productoId: 'p0', productoNombre: 'Confirmed Zero', ubicacionId: 'r0', ubicacionNombre: 'Rack 0',
    cantidad: 1, precioUnit: 10, comisionPct: 0, comisionAsociado: 0,
  };
  const unverifiedZero = {
    id: 'v2', fechaLocal: '2026-11-30', mes: '2026-11',
    productoId: 'pu', productoNombre: 'Unverified Zero', ubicacionId: 'ru', ubicacionNombre: 'Rack U',
    cantidad: 1, precioUnit: 10, comisionAsociado: 0,
  };

  // Confirmed $0 hidden in product view; unverified $0 (missing comisionPct & not noCommission) retained.
  const vZero = core.project({ sales: [confirmedZero], group: 'producto' });
  assert.equal(vZero.totals.gross, 10);
  assert.equal(vZero.totals.count, 1);
  assert.equal(core.visibleCommissionGroups(vZero, [confirmedZero]).length, 0);
  assert.equal(core.visibleCommissionRows(vZero, [confirmedZero]).length, 0);

  const vUnverified = core.project({ sales: [unverifiedZero], group: 'producto' });
  assert.equal(core.visibleCommissionGroups(vUnverified, [unverifiedZero]).length, 1);

  // Explicit noCommission: true hides even when comisionPct is null.
  const explicitZero = { ...confirmedZero, id: 'v3', noCommission: true, comisionPct: null };
  assert.equal(core.visibleCommissionGroups(core.project({ sales: [explicitZero], group: 'producto' }), [explicitZero]).length, 0);

  // Truthful empty states (EN & ES) distinguish hidden $0 from genuine empty and conflicts.
  const enHidden = core.render({ sales: [confirmedZero], group: 'producto' });
  assert.ok(enHidden.includes('No commission groups to display.'));
  assert.ok(!enHidden.includes('No sales in the selected dates.'));
  const esHidden = core.render({ sales: [confirmedZero], group: 'producto', lang: 'es' });
  assert.ok(esHidden.includes('No hay grupos con comisiones para mostrar.'));
  assert.ok(core.render({ sales: [], group: 'producto' }).includes('No sales in the selected dates.'));
  const conflictHtml = core.render({ sales: [confirmedZero, { ...confirmedZero, precioUnit: 11 }], group: 'producto' });
  assert.ok(conflictHtml.includes('No verified groups to display.'));

  // Offsetting +/- commissions whose sum is 0 stay visible.
  const offsetSales = [
    { ...confirmedZero, id: 'o1', comisionPct: 50, comisionAsociado: 5 },
    { ...confirmedZero, id: 'o2', comisionPct: 50, comisionAsociado: -5 },
  ];
  const vOffset = core.project({ sales: offsetSales, group: 'producto' });
  assert.equal(vOffset.totals.commission, 0);
  assert.equal(core.visibleCommissionGroups(vOffset, offsetSales).length, 1);

  // Attribution conflicts & unknown gross stay visible in both groups and rows.
  const clientConflict = [{ ...confirmedZero, clienteId: 'cA' }, { ...confirmedZero, clienteId: 'cB' }];
  const vClient = core.project({ sales: clientConflict, group: 'cliente' });
  assert.ok(core.visibleCommissionGroups(vClient, clientConflict).some((g) => g.id === '__f123_cliente_por_verificar__'));
  assert.ok(core.visibleCommissionRows(vClient, clientConflict).some((r) => r.group === '__f123_cliente_por_verificar__'));

  const overflowGross = [{ ...confirmedZero, id: 'ov1', precioUnit: 1e14, cantidad: 1 }];
  const vOverflow = core.project({ sales: overflowGross, group: 'producto' });
  assert.equal(vOverflow.totals.unknownGross, 1);
  assert.equal(core.visibleCommissionRows(vOverflow, overflowGross).length, 1);

  // Monthly helper + ledger evidence guard.
  const monthlyFixture = [
    confirmedZero,
    explicitZero,
    { ...confirmedZero, id: 'm1', productoId: 'pPos', ubicacionId: 'rPos', comisionAsociado: 5 },
    { ...confirmedZero, id: 'm2', productoId: 'pRev', ubicacionId: 'rRev', needsReview: true },
  ];
  assert.deepEqual([...core.zeroOnlyCommissionGroups(monthlyFixture, 'producto')], ['p0']);
  assert.equal(core.hasCommissionLedgerEvidence({ comisionSocio: 0 }), false);
  assert.equal(core.hasCommissionLedgerEvidence({ comisionSocio: 0, payoutHistory: [{ amount: 5 }] }), true);
  assert.equal(core.hasCommissionLedgerEvidence({ comisionSocio: 0, needsReview: true }), true);
});

test('Belen v0.9.47: payment session & legacy storage fence fails closed on notebook/generation switch', async () => {
  const src = read('docs/plan-pagos-ui.js');
  const start = src.indexOf('  function guardarReferenciaPago(clave,');
  const end = src.indexOf('  function modalAbonar(clienteId, nombre)');
  assert.ok(start >= 0 && end > start, 'payment reference block present');
  const body = 'var generacionSesionPlanes = 0; global.__bumpGen = function(){ generacionSesionPlanes += 1; };\n' + src.slice(start, end);

  async function runStage(stage) {
    let active = stage === 'joined' ? 'B' : 'A';
    const calls = [];
    const store = new Map();
    if (stage !== 'historical' && stage !== 'missingJoined') {
      store.set('f123_owned', JSON.stringify({ licenseCode: 'A', instanceId: 'fixture-device' }));
    }
    if (stage === 'missingJoined') store.set('f123_tienda_activa', 'fixture-joined');
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    const g = { OCI18n: { locale: () => 'en' }, OCAuth: { rolActual: () => 'dueno' }, OCTienda: { licenciaActual: () => active }, crypto: { randomUUID: () => 'fixture-0001' } };
    const fakeFetch = async (url, opt) => {
      const payload = JSON.parse(opt.body);
      calls.push({ active, url, opId: payload.opId });
      if (url.endsWith('/abonar')) {
        if (stage === 'switchAck' || stage === 'directSwitch') active = 'B';
        if (stage === 'abaLegacy') g.__bumpGen();
        return { ok: true, json: async () => ({ opId: payload.opId, movimientoId: 'receipt-A' }) };
      }
      return { ok: true, json: async () => ({ opId: payload.opId, aplicacionId: 'alloc-A' }) };
    };
    const resume = new Function('global', 'API', 'fetch', 'localStorage', body + ';return reanudarAsignacion;')(g, '/api', fakeFetch, storage);
    const data = { paymentOpId: 'customer-payment:fixture-0001', opId: 'customer-allocation:fixture-0001', abonoId: null, partes: [{ cargoKey: 'cargo:synthetic', monto: 10 }], monto: 10, motivo: 'Abono' };
    let error = null;
    try {
      if (stage === 'directSwitch') await g.ocEnviarAbono('fixture', 10, 'Abono');
      else await resume('fixture', data);
    } catch (e) {
      error = { message: e.message, codigo: e.codigo, cobroConfirmado: !!e.cobroConfirmado };
    }
    return { calls, error, pending: [...store.entries()].filter(([k]) => k.includes('intent_v1')) };
  }

  for (const okStage of ['same', 'historical']) {
    const res = await runStage(okStage);
    assert.equal(res.error, null, okStage + ' succeeds');
    assert.equal(res.calls.length, 2, okStage + ' completes both abonar and aplicar');
    assert.equal(res.pending.length, 0, okStage + ' clears pending intent');
  }
  for (const switchStage of ['switchAck', 'abaLegacy']) {
    const res = await runStage(switchStage);
    assert.ok(res.error, switchStage + ' fails closed');
    assert.equal(res.error.codigo, 'F123_REFERENCIA_PAGO_NO_GUARDADA');
    assert.equal(res.error.cobroConfirmado, true);
    assert.equal(res.calls.length, 1, switchStage + ' never sends /aplicar after session change');
    assert.ok(res.pending.length >= 1, switchStage + ' keeps pending intent');
  }
  const direct = await runStage('directSwitch');
  assert.ok(direct.error, 'directSwitch fails closed');
  assert.ok(direct.pending.length >= 1, 'directSwitch preserves pending intent under wrong identity');
  for (const blocked of ['joined', 'missingJoined']) {
    const res = await runStage(blocked);
    assert.ok(res.error, blocked + ' fails closed before HTTP');
    assert.equal(res.calls.length, 0);
  }
});

test('Belen v0.9.47: Sold fold, black chevron marker CSS, i18n key, and UI2 important search hide', () => {
  const html = read('docs/index.html');
  const css = read('docs/ui2.css');
  const i18n = read('docs/i18n.js');
  const app = read('src/app/app-inline-01.js');
  assert.ok(html.includes('<details id="sold-products-fold" data-belen-fold open>'), 'Sold fold exists and opens by default');
  assert.ok(css.includes('[data-belen-fold] > summary::before') && css.includes('border-right:2px solid #000'), 'black non-native chevron present');
  assert.ok(i18n.includes('"sold.productsFold": "Products"') && i18n.includes('"sold.productsFold": "Productos"'), 'EN/ES fold labels present');
  assert.ok(app.includes('btn.style.setProperty("display", show ? "" : "none", show ? "" : "important")'), 'UI2 search filter uses !important');
  assert.ok(app.includes('Commission details') && app.includes('Detalle de comisiones'), 'RAW label removed in favor of Commission details');
});
