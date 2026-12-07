'use strict';
// «Utilidad hoy» contra el promedio del mes a esta misma hora (pedido del
// dueño, 7-dic-2026: «la utilidad que ponga el promedio del mes de esa hora y
// de ese día»). Cada día del mes cuenta las ventas hechas hasta ese minuto de
// Chile y el gasto de Meta hasta ese minuto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const u = require('../services/utilidad');
const metrics = require('../services/metrics');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test('los días del mes antes de hoy; el día 1, el mes anterior completo', () => {
  assert.deepStrictEqual(u.diasDelMes('2026-12-07'), { desde: '2026-12-01', hasta: '2026-12-06', dias: 6 });
  assert.deepStrictEqual(u.diasDelMes('2026-12-01'), { desde: '2026-11-01', hasta: '2026-11-30', dias: 30 });
  assert.deepStrictEqual(u.diasDelMes('2027-01-01'), { desde: '2026-12-01', hasta: '2026-12-31', dias: 31 });
  assert.deepStrictEqual(u.diasDelMes('2026-03-01'), { desde: '2026-02-01', hasta: '2026-02-28', dias: 28 });
  assert.deepStrictEqual(u.diasDelMes('2026-12-02'), { desde: '2026-12-01', hasta: '2026-12-01', dias: 1 });
});

test('el gasto cuenta las horas enteras y la parte que va de la hora en curso', () => {
  const filas = [
    { fecha: '2026-12-01', hora: 0, gasto: 100 },
    { fecha: '2026-12-01', hora: 14, gasto: 60 },
    { fecha: '2026-12-01', hora: 15, gasto: 999 },
    { fecha: '2026-12-02', hora: 13, gasto: 40 }
  ];
  assert.deepStrictEqual(u.gastoHastaMinuto(filas, 14 * 60 + 30), { '2026-12-01': 130, '2026-12-02': 40 });
  assert.deepStrictEqual(u.gastoHastaMinuto(filas, 14 * 60), { '2026-12-01': 100, '2026-12-02': 40 }, 'a las 14:00 en punto, nada de la hora 14');
  assert.deepStrictEqual(u.gastoHastaMinuto([], 600), {});
});

test('el promedio es la misma cuenta de la utilidad diaria, día por día', () => {
  const dias = [
    { fecha: '2026-12-01', pedidos: 1, unidades: 1, ingresos: 68990 },
    { fecha: '2026-12-02', pedidos: 0, unidades: 0, ingresos: 0 }
  ];
  const gasto = { '2026-12-01': 10000, '2026-12-02': 5000 };
  const r = u.promedioAEstaHora(dias, gasto);
  const a = u.calcularDia(dias[0], 10000).utilidad, b = u.calcularDia(dias[1], 5000).utilidad;
  assert.strictEqual(r.dias, 2);
  assert.strictEqual(r.promedio, Math.round((a + b) / 2));
  assert.deepStrictEqual(r.porDia.map(x => x.fecha), ['2026-12-01', '2026-12-02']);
  assert.ok(b < 0, 'un día sin ventas a esa hora resta lo gastado');
  assert.strictEqual(u.promedioAEstaHora([], {}), null);
});

test('las ventas de cada día se cortan a la misma hora de Chile', () => {
  const id = 'hora-' + Date.now();
  const dia = new Date(Date.now() - 3 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const delDia = (op) => metrics.ventasPorDia(10, op).find(d => d.fecha === dia) || { pedidos: 0, ingresos: 0 };
  // Diciembre en Chile es UTC−3: las 10:00 y las 20:00 de Chile.
  const antes12 = delDia({ hastaMinuto: 12 * 60 }), antes20 = delDia({ hastaMinuto: 20 * 60 }), antesTodo = delDia();
  metrics.registrarVenta({ monto: 68990, metodo: 'Transferencia', orden: id + '-am', fecha: dia + 'T10:00:00-03:00', unidades: 1, manual: true });
  metrics.registrarVenta({ monto: 68990, metodo: 'Transferencia', orden: id + '-pm', fecha: dia + 'T20:00:00-03:00', unidades: 1, manual: true });
  try {
    assert.strictEqual(delDia({ hastaMinuto: 12 * 60 }).pedidos, antes12.pedidos + 1, 'a las 12:00 solo la de la mañana');
    assert.strictEqual(delDia().pedidos, antesTodo.pedidos + 2, 'sin corte, el día completo');
    assert.strictEqual(delDia({ hastaMinuto: 20 * 60 }).pedidos, antes20.pedidos + 2, 'a las 20:00 en punto ya cuenta la de la tarde');
    assert.strictEqual(metrics.minutoChile(dia + 'T20:00:00-03:00'), 20 * 60);
    assert.strictEqual(metrics.minutoChile('2026-12-07T02:59:00Z'), 23 * 60 + 59, 'pasada la medianoche UTC sigue siendo el día anterior en Chile');
  } finally {
    metrics.quitarVentaManual(id + '-am');
    metrics.quitarVentaManual(id + '-pm');
  }
});

test('el servidor entrega el promedio a esta hora con la clave de los anuncios', () => {
  const s = leer('server.js');
  assert.match(s, /app\.get\('\/admin\/utilidad-hora',[\s\S]{0,80}claveAdsOk\(req, res\)/);
  assert.match(s, /metrics\.ventasPorDia\(r\.dias \+ 1, \{ hastaMinuto: minuto \}\)/);
  assert.match(s, /metaAds\.getGastoHorario\(r\.desde, r\.hasta\)/);
  assert.match(s, /60 \* 60000/, 'a Meta se le pide el gasto por hora como mucho una vez por hora');
});

test('la tarjeta «Utilidad hoy» compara con el mes a esta hora y muestra el día completo', () => {
  const h = leer('admin.html');
  assert.match(h, /fetch\(BASE\+'\/admin\/utilidad-hora\?clave='/);
  assert.match(h, /cargarUtilHist\(\);\s*if \(typeof cargarUtilHora === 'function'\) cargarUtilHora\(\);/);
  assert.match(h, /var hora = typeof lineaUtilHora === 'function' \? lineaUtilHora\(hoyF, f\) : '';/);
  assert.match(h, /vs prom\. de ' \+ mes \+ ' a las ' \+ u\.hora/);
  assert.match(h, /prom\. día completo de ' \+ mes/);
  assert.match(h, /hora \|\| \(prom != null \? 'prom\. 7 días: '/, 'sin el dato nuevo queda la línea de 7 días');
});

test('la línea dice cuánto arriba o abajo del promedio va hoy', () => {
  const h = leer('admin.html');
  const ini = h.indexOf('var MESES_UTIL'), fin = h.indexOf('// Qué muestra la tarjeta.', ini);
  const codigo = h.slice(ini, fin);
  const money0 = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');
  const armar = new Function('utilHora', 'money0', codigo + '; return lineaUtilHora;');
  const u0 = { d: { hoy: '2026-12-07', hora: '14:30', desde: '2026-12-01', hasta: '2026-12-06', dias: 6, promedio: 50000 } };
  const filas = [{ fecha: '2026-12-01', utilidad: 200000 }, { fecha: '2026-12-06', utilidad: 100000 }, { fecha: '2026-11-30', utilidad: 999999 }];
  const linea = armar(u0, money0)({ fecha: '2026-12-07', utilidad: 75000 }, filas);
  assert.match(linea, /t-up/);
  assert.match(linea, /▲ \+50%/);
  assert.match(linea, /prom\. de diciembre a las 14:30 \(\$50\.000\)/);
  assert.match(linea, /día completo de diciembre: \$150\.000/, 'solo los días del mes, sin el 30 de noviembre');
  const abajo = armar(u0, money0)({ fecha: '2026-12-07', utilidad: 25000 }, filas);
  assert.match(abajo, /t-down/);
  assert.match(abajo, /▼ −50%/);
  const negativo = armar({ d: Object.assign({}, u0.d, { promedio: -10000 }) }, money0)({ fecha: '2026-12-07', utilidad: 5000 }, filas);
  assert.match(negativo, /▲ \+\$15\.000/, 'con promedio negativo, la diferencia en pesos');
  assert.strictEqual(armar({ d: null }, money0)({ fecha: '2026-12-07', utilidad: 1 }, filas), '');
  assert.strictEqual(armar(u0, money0)({ fecha: '2026-12-08', utilidad: 1 }, filas), '', 'si cambió el día, no compara con el de ayer');
});
