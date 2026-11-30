const assert = require('node:assert/strict');
const test = require('node:test');

for (const file of ['business-read-model.js', 'business-read-model.min.js']) {
  const model = require('../docs/core/' + file);

  test(file + ' preserves exact monthly net through cancellation and delivery order', () => {
    const sale = (id, price, extra = {}) => ({
      id, fecha: '2026-11-01', cantidad: 1, precioUnit: price, costoUnit: 0, ...extra,
    });
    const refunded = sale('refund', 90071992547409.9, {
      devuelta: true, fechaDevolucion: '2026-11-02',
    });
    const remainder = sale('remainder', 0.02);
    assert.equal(model.saleAmounts(refunded).revenueCents, Number.MAX_SAFE_INTEGER);
    for (const sales of [[refunded, remainder], [remainder, refunded]]) {
      const result = model.businessResult({ sales, month: '2026-11' });
      assert.equal(result.netCents, 2);
      assert.equal(result.salesCents, null);
      assert.equal(result.returnedCents, Number.MAX_SAFE_INTEGER);
      assert.equal(model.monthly(sales, [], '2026-11').netCents, 2);
      assert.doesNotThrow(() => JSON.stringify(result));
      assert.equal(model.businessResult({ sales, month: '2026-11', coverage: { sales: false } }).netCents, null);
    }
  });
}
