'use strict';
// "Hoy vs ayer a esta hora" en el panel (pedido del dueño, 2-dic-2026): el
// servidor guarda las visitas por hora y cuenta las ventas de ayer hasta esta
// misma hora, para no comparar medio día de hoy contra el día entero de ayer.
const test = require('node:test');
const assert = require('node:assert');
const metrics = require('../services/metrics');

const suma = a => (a || []).reduce((x, y) => x + (y || 0), 0);

test('cada visita nueva suma en su hora de hoy; las del dueño y las recargas no', () => {
  const antes = suma(metrics.snapshot().vistasHora.hoy);
  metrics.ping('hora-test-a', true, false);   // visita nueva
  metrics.ping('hora-test-a', false, false);  // la misma sesión sigue: no suma
  metrics.ping('hora-test-b', true, true);    // el dueño: no suma
  const sn = metrics.snapshot();
  assert.strictEqual(suma(sn.vistasHora.hoy), antes + 1);
  assert.strictEqual(sn.vistasHora.hoy.length, 24, 'una casilla por hora');
  assert.ok(Array.isArray(sn.vistasHora.ayer));
});

test('las ventas de ayer se cuentan hasta esta misma hora (hora de Chile)', () => {
  // Ahora: 15-jun-2026 14:00 en Chile (UTC-4 en invierno).
  const ahora = Date.parse('2026-06-15T18:00:00Z');
  const venta = (orden, iso, monto) => metrics.registrarVenta({ monto, metodo: 'Flow', orden, fecha: iso, unidades: 1 });
  venta('hora-test-1', '2026-06-14T14:00:00Z', 68990);  // ayer 10:00: antes de esta hora → cuenta
  venta('hora-test-2', '2026-06-15T00:30:00Z', 64160);  // ayer 20:30: después de esta hora → no
  venta('hora-test-3', '2026-06-15T16:00:00Z', 65990);  // hoy 12:00
  const r = metrics.resumenVentas(ahora);
  assert.deepStrictEqual(r.hoy, { count: 1, monto: 65990 });
  assert.deepStrictEqual(r.ayerHastaAhora, { count: 1, monto: 68990 });
});
