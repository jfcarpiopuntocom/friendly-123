// v767 (revision de codigo 13 nov 2026), hallazgo 2.
// consumedReturnsFor() (docs/core/payout-ledger.js) re-escaneaba TODOS los ajustes
// y reconstruia sus obligaciones en cada llamada, dentro del bucle de ventas
// anuladas x persona: O(anuladas x personas x ajustes). Ahora las devoluciones se
// agrupan por id de venta UNA vez. La huella historica cubre filas no afectadas
// por I-016 y el oraculo agrupado comprueba los centavos de las restantes.
//  - la prueba estructural cuenta cuantas veces se recorre el arreglo de ajustes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const L = require('../docs/core/payout-ledger.js');

// Small seeded PRNG (mulberry32) so the case is the same on every machine.
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bigCase(AdjArray) {
  const r = rng(767);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const payees = ['ana', 'beto', 'caro', 'dani'];
  const locations = [{ id: 'r1', promotoraId: 'ana' }, { id: 'r2', promotoraId: 'beto' }, { id: 'r3', promotoraId: null }];
  const sales = [], adjustments = new AdjArray(), payouts = [];
  for (let i = 0; i < 400; i++) {
    const fecha = '2026-' + String(1 + Math.floor(r() * 10)).padStart(2, '0') + '-' + String(1 + Math.floor(r() * 27)).padStart(2, '0') + 'T10:00:00.000Z';
    const loc = pick(locations);
    const reparto = r() < 0.5
      ? [{ promotoraId: pick(payees), monto: +(r() * 30 + 1).toFixed(2) }, { promotoraId: pick(payees), monto: +(r() * 10 + 1).toFixed(2) }]
      : null;
    const v = { id: 'v' + i, fecha, ubicacionId: loc.id, split: reparto ? { reparto } : { montoComisionSocio: +(r() * 40 + 1).toFixed(2) },
      liquidada: r() < 0.1 };
    if (r() < 0.4) { v.anulada = true; v.anuladaEn = '2026-' + String(1 + Math.floor(r() * 11)).padStart(2, '0') + '-15T10:00:00.000Z'; }
    if (r() < 0.2) v.direccionComision = 'asociadoPaga';
    sales.push(v);
    // Returns of this sale: deterministic aj-dev-<id> and/or extra ones.
    const nRet = r() < 0.45 ? 1 + Math.floor(r() * 2) : 0;
    for (let k = 0; k < nRet; k++) {
      const a = { id: k === 0 && r() < 0.6 ? 'aj-dev-' + v.id : 'aj-x-' + i + '-' + k, tipo: 'devolucion', ventaId: v.id,
        fecha: '2026-' + String(1 + Math.floor(r() * 11)).padStart(2, '0') + '-20T10:00:00.000Z', ubicacionId: v.ubicacionId,
        liquidada: r() < 0.1 };
      if (reparto && r() < 0.7) a.reparto = reparto.map((x) => ({ promotoraId: x.promotoraId, monto: -(+(x.monto * r()).toFixed(2) || 0.5) }));
      else a.montoComisionSocio = -(+(r() * 20 + 0.5).toFixed(2));
      adjustments.push(a);
    }
  }
  // A few non-return adjustments too (must be untouched by the grouping).
  for (let j = 0; j < 30; j++) adjustments.push({ id: 'aj-retro-' + j, tipo: 'retro', ventaId: 'v' + j, fecha: '2026-05-05T10:00:00.000Z',
    ubicacionId: 'r1', montoComisionSocio: +(r() * 5 + 0.25).toFixed(2) });
  // Payouts that touch sales, returns (incl. aj-dev ids not listed) and voids.
  for (let p = 0; p < 500; p++) {
    const payee = pick(payees);
    const kind = pick(['sale', 'sale', 'adjustment', 'void']);
    const sid = kind === 'adjustment' ? (r() < 0.5 ? 'aj-dev-v' + Math.floor(r() * 400) : 'aj-x-' + Math.floor(r() * 400) + '-0') : 'v' + Math.floor(r() * 400);
    const amountCents = 100 + Math.floor(r() * 2500);
    payouts.push({ id: 'pay' + p, opId: 'op' + p, status: 'paid', payeeId: payee, amountCents, locationId: 'r1',
      items: [{ kind, sourceId: sid, payeeId: payee, amountCents }] });
  }
  return { sales, adjustments, locations, payouts };
}

const huella = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');

const scopes = [{}, { month: "2026-06" }, { locationId: "r2" }];
const project = (input, core = L) => scopes.map(scope => core.buildObligations({ ...input, ...scope }));

function i016Fixture(input) {
  const folded = structuredClone(input);
  const affected = new Set();
  function fold(record, kind, parts) {
    if (!parts || parts[0].promotoraId !== parts[1].promotoraId) return parts;
    const payee = parts[0].promotoraId;
    affected.add(L.key(kind, record.id, payee));
    if (kind === "sale") affected.add(L.key("void", record.id, payee));
    if (record.tipo === "devolucion") affected.add(L.key("void", record.ventaId, payee));
    const cents = parts.reduce((sum, part) => sum + Math.round(part.monto * 100), 0);
    return [{ ...parts[0], monto: cents / 100 }];
  }
  for (const sale of folded.sales) if (sale.split.reparto) sale.split.reparto = fold(sale, "sale", sale.split.reparto);
  for (const adj of folded.adjustments) if (adj.reparto) adj.reparto = fold(adj, "adjustment", adj.reparto);
  return { folded, affected };
}

function moneyBySource(rows) {
  const amounts = new Map();
  for (const row of rows) {
    const key = L.key(row.kind, row.sourceId, row.payeeId);
    const totals = amounts.get(key) || [0, 0, 0, 0];
    for (const [i, field] of ["signedAmountCents", "paidCents", "dueCents", "overpaidCents"].entries()) {
      totals[i] += row[field] || 0;
    }
    amounts.set(key, totals);
  }
  return [...amounts].sort(([a], [b]) => a.localeCompare(b));
}

test("v767 retains historical obligations outside I-016 and conserves amounts within each corrected source", () => {
  const input = bigCase(Array);
  const { folded, affected } = i016Fixture(input);
  const actual = project(input);
  assert.ok(affected.size > 0);
  assert.ok(actual[0].filter(o => o.kind === "void").length > 50);
  assert.ok(actual[0].some(o => o.kind === "adjustment" && o.amountCents < 0 && o.paidCents > 0));
  const unaffected = actual.map(rows => rows.filter(o => !affected.has(L.key(o.kind, o.sourceId, o.payeeId))));
  // Prior fingerprint verified on v954, then restricted to rows outside I-016.
  assert.equal(huella(unaffected), "e90e2f68839637440022965c55de81a7e284cc9f48bfb72f31486a88e1341750");
  assert.deepEqual(actual.map(moneyBySource), project(folded).map(moneyBySource));
});

test('v767 RED: returns are grouped once, not rescanned per voided sale and payee', () => {
  let scans = 0;
  class Contada extends Array {
    forEach(fn, self) { scans++; return super.forEach(fn, self); }
  }
  L.buildObligations(bigCase(Contada));
  assert.ok(scans <= 3, 'adjustments must be scanned a constant number of times, got ' + scans);
});
