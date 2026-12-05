'use strict';
// La última hora en el panel (pedido del dueño, 5-dic-2026): visitas de los
// últimos 60 minutos y el promedio de ese mismo tramo del día en los días
// anteriores, para saber si a esta hora hay más o menos visitas que lo normal.
const test = require('node:test');
const assert = require('node:assert');

const persist = require('../services/persist');
const MIN = 60000;
// 4-dic-2026 21:35 en Chile (UTC-3 en diciembre).
const AHORA = Date.parse('2026-12-05T00:35:00Z');
const hora = (vals) => { const a = new Array(24).fill(0); for (const [h, n] of Object.entries(vals)) a[h] = n; return a; };
const guardado = {
  vistasPorHora: {
    // Primer día medido: empezó a las 15 (sus horas hasta las 15 no cuentan).
    '2026-12-01': hora({ 15: 2, 20: 10, 21: 30 }),
    '2026-12-02': hora({ 10: 4, 20: 20, 21: 30 }),
    '2026-12-03': hora({ 10: 8, 20: 40, 21: 60 }),
    '2026-12-04': hora({ 20: 500, 21: 500 })   // hoy: no entra en el promedio
  },
  vistasPorMinuto: {
    [Math.floor((AHORA - 61 * MIN) / MIN)]: 7,  // hace 61 min: fuera
    [Math.floor((AHORA - 59 * MIN) / MIN)]: 5,
    [Math.floor((AHORA - 10 * MIN) / MIN)]: 10,
    [Math.floor(AHORA / MIN)]: 3
  },
  minutosDesde: AHORA - 5 * 3600000
};
persist.load = async () => JSON.parse(JSON.stringify(guardado));
persist.save = async () => {};
const metrics = require('../services/metrics');

test('cuenta los últimos 60 minutos y los compara con el promedio de ese tramo', async () => {
  await metrics.init();
  const u = metrics.ultimaHora(AHORA);
  assert.strictEqual(u.visitas, 18);
  // 20:35–21:35: 25 min de la hora 20 (prom. (10+20+40)/3) y 35 de la 21 (prom. 40).
  assert.strictEqual(u.promedio, Math.round(((70 / 3) * 25 / 60 + 40 * 35 / 60) * 10) / 10);
  assert.strictEqual(u.dias, 3);
  assert.strictEqual(u.desde, '20:35');
  assert.strictEqual(u.hasta, '21:35');
  assert.strictEqual(u.completa, true);
});

test('el primer día medido no cuenta en las horas en que todavía no se medía', () => {
  assert.deepStrictEqual(metrics.promedioDeLaHora(10, '2026-12-04'), { promedio: 6, dias: 2 });
  assert.deepStrictEqual(metrics.promedioDeLaHora(21, '2026-12-04'), { promedio: 40, dias: 3 });
  assert.strictEqual(metrics.promedioDeLaHora(21, '2026-12-01'), null, 'sin días anteriores no hay promedio');
});

test('pasada la medianoche, cada hora se promedia con sus días anteriores', () => {
  // 5-dic 00:20 en Chile: 40 min de las 23 (del 4) y 20 de las 0 (del 5).
  const u = metrics.ultimaHora(Date.parse('2026-12-05T03:20:00Z'));
  assert.strictEqual(u.desde, '23:20');
  assert.strictEqual(u.hasta, '00:20');
  assert.strictEqual(u.promedio, 0);
  assert.strictEqual(u.dias, 3);
});

test('cada visita nueva suma en la última hora (las del dueño no)', () => {
  const antes = metrics.ultimaHora().visitas;
  metrics.ping('uh-a', true, false);
  metrics.ping('uh-b', true, true);
  assert.strictEqual(metrics.ultimaHora().visitas, antes + 1);
  assert.ok(metrics.snapshot().ultimaHora, 'va en lo que lee el panel');
});

test('recién instalado, cuenta desde que empezó a medir y compara ese mismo tramo', async () => {
  persist.load = async () => ({ ...JSON.parse(JSON.stringify(guardado)), minutosDesde: AHORA - 20 * MIN });
  await metrics.init();
  const u = metrics.ultimaHora(AHORA);
  assert.strictEqual(u.desde, '21:15');
  assert.strictEqual(u.completa, false);
  assert.strictEqual(u.visitas, 13);
  assert.strictEqual(u.promedio, Math.round(40 * 20 / 60 * 10) / 10);
});

test('el panel lo muestra en «Viendo ahora» y la lectura de métricas lo trae', () => {
  const fs = require('fs'), path = require('path');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(admin, /id="s-live">0<\/div><div class="t-d" id="t-hora"><\/div>/);
  assert.match(admin, /pintarUltimaHora\(d\.ultimaHora\);/);
  assert.ok(require('../services/metricas-lectura').CAMPOS.includes('ultimaHora'));
});
