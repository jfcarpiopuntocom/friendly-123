const assert = require('node:assert/strict');
const test = require('node:test');
const R = require('../docs/core/business-read-model.js');
const F = require('../docs/core/finance-report.js');

const zone = 'America/Guayaquil';
const sale = (id, extra = {}) => ({
  id, fecha: '2026-11-01', cantidad: 1, precioUnit: 35, costoUnit: 10,
  productoId: 'p', productoNombre: 'Product', noCommission: true, ...extra,
});
const earnings = (sales, from, to = from, dimension = 'product') => F.earnings({
  sales, period: { from, to }, zone,
}, dimension);

test('D3 signed replay keeps two exact cents in both orders', () => {
  const refunded = sale('refund', {
    precioUnit: 90071992547409.9, costoUnit: 0, devuelta: true, fechaDevolucion: '2026-11-02',
  });
  const small = sale('small', { precioUnit: 0.02, costoUnit: 0 });
  assert.equal(R.saleAmounts(refunded).revenueCents, Number.MAX_SAFE_INTEGER);
  const forward = earnings([refunded, small], '2026-11-01', '2026-11-02');
  const reverse = earnings([small, refunded], '2026-11-01', '2026-11-02');
  for (const rows of [forward, reverse]) {
    assert.equal(rows[0].netCents, 2);
    assert.equal(rows[0].profitCents, 2);
    assert.equal(rows[1].netCents, 2);
    assert.doesNotThrow(() => JSON.stringify(rows));
  }
  assert.deepEqual(forward, reverse);
  const pending = earnings([{ ...small, noCommission: false }], '2026-11-01');
  assert.equal(pending[0].netCents, 2);
  assert.equal(pending[0].profitCents, null);
});

test('D3 shares the corrected business day and explicit date priority', () => {
  const nearMidnight = sale('midnight', {
    fecha: '2026-11-01T04:59:00.000Z', relojDesfaseMs: 120000,
  });
  assert.equal(R.businessResult({ sales: [nearMidnight], month: '2026-11', zone }).netCents, 3500);
  assert.equal(earnings([nearMidnight], '2026-11-01')[0].netCents, 3500);
  assert.equal(earnings([nearMidnight], '2026-10-31')[0].netCents, 0);
  const explicit = { ...nearMidnight, fechaLocal: '2026-10-31' };
  assert.equal(earnings([explicit], '2026-11-01')[0].netCents, 0);
  assert.equal(earnings([explicit], '2026-10-31')[0].netCents, 3500);
});
