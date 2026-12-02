'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../docs/core/commission-history.js');

const base = { fecha:'2026-11-03T12:00:00Z', productoNombre:'Sample', cantidad:1, precioUnit:25, comisionAsociado:5 };

test('historical review names the affected receipt and only offers a supported edit', () => {
  const missingPrice = { ...base, id:'missing/price', precioUnit:null };
  const copies = [{ ...base, id:'two-copies' }, { ...base, id:'two-copies', precioUnit:32 }];
  const split = { ...base, id:'bad-split', reparto:[{ payeeId:'a', monto:3 }] };
  const settled = { ...base, id:'settled', liquidada:true, cantidad:null };
  const sales = [missingPrice, ...copies, split, settled];
  const html = H.render({ sales, lang:'es', canEdit:true });
  assert.match(html, /href="index.html#editar=venta:missing%2Fprice"[^>]*>✎ Editar venta/);
  assert.match(html, /two-copies/);
  assert.match(html, /bad-split/);
  assert.match(html, /settled/);
  assert.doesNotMatch(html, /#editar=venta:(?:two-copies|bad-split|settled)/);
  assert.doesNotMatch(H.reviewHtml(H.project({ sales, lang:'es' }), false), /#editar=venta:/);
  assert.doesNotMatch(H.render({ sales:[base], lang:'es' }), /data-comm-history-review/);
});
