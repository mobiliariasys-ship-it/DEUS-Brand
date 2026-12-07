'use strict';
// «Ventas hoy» suma las de Mercado Libre (pedido del dueño, 7-dic-2026: «las
// ventas de Mercado Libre que se sumen»). La conversión sigue solo con las de
// la web: las de ML no salen de las visitas a la página.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const metrics = require('../services/metrics');

const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

test('el resumen trae las de ML de hoy y las de ayer hasta esta hora, aparte de las de la web', () => {
  // Ahora: 20-jun-2026 14:00 en Chile (UTC−4 en invierno).
  const ahora = Date.parse('2026-06-20T18:00:00Z');
  const id = 'ml-hoy-' + Date.now();
  const antes = metrics.resumenVentas(ahora);
  const ml = (orden, iso, extra) => metrics.registrarVenta(Object.assign({ monto: 68990, metodo: 'Mercado Libre', orden: id + orden, fecha: iso, unidades: 1, bruto: true }, extra));
  ml('-hoy', '2026-06-20T12:00:00-04:00');
  ml('-ayer-am', '2026-06-19T12:00:00-04:00');    // ayer 12:00: antes de esta hora → cuenta
  ml('-ayer-pm', '2026-06-19T20:00:00-04:00');    // ayer 20:00: después → no
  try {
    const r = metrics.resumenVentas(ahora);
    assert.deepStrictEqual(r.mlHoy, { count: antes.mlHoy.count + 1, monto: antes.mlHoy.monto + 68990 });
    assert.deepStrictEqual(r.mlAyerHastaAhora, { count: antes.mlAyerHastaAhora.count + 1, monto: antes.mlAyerHastaAhora.monto + 68990 });
    assert.deepStrictEqual(r.hoy, antes.hoy, 'las de la web no cambian: la conversión las sigue usando solas');
  } finally {
    ['-hoy', '-ayer-am', '-ayer-pm'].forEach(o => metrics.quitarVentaManual(id + o));
  }
});

test('las devoluciones de ML no cuentan como venta de hoy', () => {
  const ahora = Date.now();
  const antes = metrics.resumenVentas(ahora).mlHoy;
  const id = 'ml-dev-' + Date.now();
  metrics.importarMercadoLibre({ id: id, ventas: [{ orden: id, fecha: new Date(ahora - 60000).toISOString(), monto: -48034, devolucion: true }] });
  assert.deepStrictEqual(metrics.resumenVentas(ahora).mlHoy, antes);
});

test('los 30 días traen las de ML aparte, para la tendencia de la tarjeta', () => {
  const v = metrics.snapshot().ventas30;
  assert.strictEqual(v.length, 30);
  assert.ok(v.every(x => typeof x.ventasML === 'number' && typeof x.montoML === 'number'));
});

test('la tarjeta «Ventas hoy» suma las de ML; la conversión no', () => {
  assert.match(html, /nodeValue=\(d\.ventas\.hoy\.count \+ mlHoy\.count\)\+' '/);
  assert.match(html, /money\(d\.ventas\.hoy\.monto \+ mlHoy\.monto\) \+ \(mlHoy\.count \? ' · ' \+ mlHoy\.count \+ ' ML' : ''\)/);
  assert.match(html, /deltaHTML\(nHoy, nAyer, 'vs ayer a esta hora \(' \+ nAyer \+ '\)'\)/);
  assert.match(html, /x\.ventas \+ \(x\.ventasML \|\| 0\)/);
  assert.match(html, /cHoy = d\.vistasHoy \? vh\.count \/ d\.vistasHoy \* 100/, 'la conversión sigue con las de la web');
});
