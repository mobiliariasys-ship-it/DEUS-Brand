// IVA débito estimado por mes para la IA DEUS: solo una estimación, sin crédito fiscal.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const imp = require('../services/impuestos');

test('IVA débito = (vendido − devuelto) × 19/119, y marca el mes en curso y el anterior', () => {
  const r = imp.armar([
    { mes: '2026-10', ingresos: 119000, devolMonto: 0 },
    { mes: '2026-11', ingresos: 1190000, devolMonto: 119000, costoBandas: 300000, costoEnvios: 50000, pasarela: 30000, cargosML: 20000, ads: 119000, ivaAds: 19000 },
    { mes: '2026-12', ingresos: 238000, devolMonto: 0 }
  ], Date.parse('2026-12-04T15:00:00Z'));
  const nov = r.meses.find(m => m.mes === '2026-11');
  assert.strictEqual(nov.ivaDebitoEstimado, 171000);
  assert.strictEqual(nov.ventasNetasSinIva, 900000);
  assert.strictEqual(nov.enCurso, false);
  assert.strictEqual(nov.gastosDelMes.ivaDeAnunciosMeta, 19000);
  assert.strictEqual(r.meses.find(m => m.mes === '2026-12').enCurso, true);
  assert.deepStrictEqual(r.f29MesAnterior, { periodo: '2026-11', ivaDebitoEstimado: 171000 });
  assert.match(r.nota, /ESTIMACIÓN/);
  assert.match(r.nota, /no calcules el crédito/);
  assert.ok(!('ivaAPagar' in nov), 'no se inventa el total a pagar');
});

test('sin meses no se rompe', () => {
  const r = imp.armar(null);
  assert.deepStrictEqual(r.meses, []);
  assert.strictEqual(r.f29MesAnterior, null);
});
