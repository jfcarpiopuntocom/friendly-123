'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadInvariantes() {
  const w = { console };
  w.window = w;
  w.globalThis = w;
  vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/invariantes.js'), 'utf8'), w);
  return w.OCInvariantes;
}

const makeSale = (id, productId = id) => ({
  id,
  productoId: productId,
  cantidad: 1,
  precioUnit: 10,
  costoUnit: 2,
  split: { montoBruto: 10, montoComisionSocio: 2, montoNetoDueno: 8 }
});
const codes = r => Array.from(r.avisos, x => x.codigo);

function oracleAplicar(report, sales) {
  let count = 0;
  for (const r of (report && report.reparaciones) || []) {
    for (const v of sales || []) {
      if (v && r && v.id === r.ventaId && !v.ubicacionId && r.codigo === 'ubicacion-vacia') {
        v.ubicacionId = r.ubicacionId;
        count++;
      }
    }
  }
  return count;
}

test('invariantes isolates Object.prototype keys in sale and product IDs', () => {
  const api = loadInvariantes();
  for (const id of [...Object.getOwnPropertyNames(Object.prototype), '__proto__', 'a', '0']) {
    const v = makeSale(id);
    const absent = codes(api.revisar({ ventas: [v], productos: [] }));
    assert.ok(!absent.includes('id-duplicado'), 'single sale must not trigger duplicate: ' + id);
    assert.ok(absent.includes('producto-huerfano'), 'missing product must trigger orphan: ' + id);

    const present = codes(api.revisar({ ventas: [v], productos: [{ id, ubicacionId: 'u' }] }));
    assert.ok(!present.includes('producto-huerfano'), 'present product must not trigger orphan: ' + id);

    const dup = codes(api.revisar({ ventas: [v, { ...v }], productos: [{ id }] }));
    assert.ok(dup.includes('id-duplicado'), 'duplicate sale must trigger duplicate: ' + id);
  }
});

test('invariantes indexed repair matches quadratic oracle across 2000 seeded sequences without altering money', () => {
  const api = loadInvariantes();
  let seed = 952;
  const rand = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const ids = [undefined, null, 0, -0, 1, '1', 'a', 'toString', 'constructor', '__proto__', NaN];
  const locs = [undefined, null, '', 0, 'u1', 'u2'];
  for (let i = 0; i < 2000; i++) {
    const sales = Array.from({ length: rand(25) }, () => ({
      ...makeSale(ids[rand(ids.length)]),
      ubicacionId: locs[rand(locs.length)]
    }));
    const report = {
      reparaciones: Array.from({ length: rand(25) }, () => ({
        ventaId: ids[rand(ids.length)],
        ubicacionId: locs[rand(locs.length)],
        codigo: rand(4) ? 'ubicacion-vacia' : 'otro'
      }))
    };
    const a = structuredClone(sales);
    const b = structuredClone(sales);
    assert.equal(api.aplicar(report, a), oracleAplicar(report, b), 'iter ' + i);
    assert.deepEqual(a, b, 'iter ' + i);
    for (let j = 0; j < sales.length; j++) {
      const { ubicacionId: _ua, ...restA } = a[j];
      const { ubicacionId: _uo, ...restOrig } = sales[j];
      assert.deepEqual(restA, restOrig, 'money or other field mutated at iter ' + i);
    }
  }
});

test('invariantes tolerates null/undefined entries in reparaciones and preserves idempotence', () => {
  const api = loadInvariantes();
  assert.equal(api.aplicar({ reparaciones: [null, undefined] }, []), 0);
  const v = { ...makeSale('v1'), ubicacionId: '' };
  assert.equal(api.aplicar({ reparaciones: [null, { codigo: 'ubicacion-vacia', ventaId: 'v1', ubicacionId: 'u1' }, undefined] }, [v]), 1);
  assert.equal(v.ubicacionId, 'u1');
  assert.equal(api.aplicar({ reparaciones: [{ codigo: 'ubicacion-vacia', ventaId: 'v1', ubicacionId: 'u2' }] }, [v]), 0);
  assert.equal(v.ubicacionId, 'u1');
});
