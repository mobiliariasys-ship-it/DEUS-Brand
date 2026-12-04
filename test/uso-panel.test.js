// Cómo usa el dueño el panel: solo viajan ids de sección y cuentas válidas.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const u = require('../services/uso-panel');

test('normalizar bota días, ids y campos inválidos y pone techo a los números', () => {
  const d = u.normalizar({
    '2026-12-03': { s: { 'sec-ads': { n: 2, a: 1, c: 9, v: 999999, x: 5 }, 'Juan Pérez': { n: 1 }, 'sec-vacia': { n: 0 } } },
    'no-es-fecha': { s: { 'sec-ads': { n: 1 } } },
    '2026-12-04': { s: { top: { v: 30 } } }
  });
  assert.deepStrictEqual(d, {
    '2026-12-03': { s: { 'sec-ads': { n: 2, a: 1, c: 9, v: 86400 } } },
    '2026-12-04': { s: { top: { v: 30 } } }
  });
  assert.deepStrictEqual(u.normalizar(null), {});
});

test('el resumen ordena las secciones de la más usada a la menos, por aparato y últimos 14 días', () => {
  const ahora = Date.parse('2026-12-04T15:00:00Z');
  const r = u.resumir({
    movil: { actualizado: 'x', dias: {
      '2026-12-04': { s: { 'sec-pedidos': { n: 5 }, 'sec-ads': { v: 60 } } },
      '2026-12-03': { s: { 'sec-pedidos': { n: 1, c: 3 } } },
      '2026-11-01': { s: { 'sec-sorteo': { n: 50 } } }   // más de 14 días: no cuenta
    } }
  }, ahora);
  assert.strictEqual(r.movil.diasConUso, 2);
  assert.deepStrictEqual(r.movil.secciones.map(s => s.id), ['sec-pedidos', 'sec-ads']);
  assert.deepStrictEqual(r.movil.secciones[0], { id: 'sec-pedidos', n: 6, a: 0, c: 3, minutos: 0 });
  assert.strictEqual(r.movil.secciones[1].minutos, 1);
  assert.ok(!r.pc);
});

test('el servicio guarda por aparato y rechaza uno desconocido', async () => {
  const base = {};
  const s = u.servicio({ load: async (k, f) => base[k] || f, save: async (k, d) => { base[k] = d; }, ahora: () => Date.parse('2026-12-04T15:00:00Z') });
  await s.guardar('pc', { '2026-12-04': { s: { 'sec-utilidad': { n: 3 } } } });
  await assert.rejects(s.guardar('tablet', {}), /movil o pc/);
  const r = await s.resumen();
  assert.strictEqual(r.pc.secciones[0].id, 'sec-utilidad');
  assert.ok(base[u.CLAVE].pc.actualizado);
});
