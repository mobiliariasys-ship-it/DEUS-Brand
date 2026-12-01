'use strict';
// Publicidad de Mercado Libre por mes (30-nov-2026): el dueño anota lo que
// gastó en anuncios de ML y la utilidad resta eso, repartido entre las ventas
// de ML del mes, en vez del porcentaje fijo de octubre (que quedó corto
// cuando subió el presupuesto).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const pml = require('../services/publicidad-ml');
const u = require('../services/utilidad');

function servicio() {
  const datos = {};
  const s = pml.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => Date.parse('2026-11-30T15:00:00Z'),
  });
  return { s, datos };
}

test('guarda, reemplaza y quita la publicidad de un mes', async () => {
  const { s, datos } = servicio();
  await s.guardar({ mes: '2026-11', inversion: 665869, atribuidas: 28, otras: 22 });
  assert.strictEqual((await s.todos())['2026-11'].inversion, 665869);
  await s.guardar({ mes: '2026-11', inversion: 700000, atribuidas: 30, otras: 22, sumarIva: true });
  const n = (await s.todos())['2026-11'];
  assert.deepStrictEqual([n.inversion, n.atribuidas, n.otras, n.sumarIva], [700000, 30, 22, true]);
  assert.ok(datos[pml.ARCHIVO].meses['2026-11']);
  assert.ok(await s.quitar('2026-11'));
  assert.strictEqual(await s.quitar('2026-11'), null);
  assert.deepStrictEqual(await s.todos(), {});
});

test('rechaza meses futuros o mal escritos y montos fuera de rango', async () => {
  const { s } = servicio();
  await assert.rejects(s.guardar({ mes: '2026-12', inversion: 1 }), /futuro/);
  await assert.rejects(s.guardar({ mes: '2026-13', inversion: 1 }), /mes/);
  await assert.rejects(s.guardar({ mes: 'nov', inversion: 1 }), /mes/);
  await assert.rejects(s.guardar({ mes: '2026-11', inversion: -5 }), /inversión/);
  await assert.rejects(s.guardar({ mes: '2026-11', inversion: 'abc' }), /inversión/);
  await assert.rejects(s.guardar({ mes: '2026-11', inversion: 1, atribuidas: -1 }), /ventas/);
});

// Días de prueba: tres ventas de ML de $68.990 en noviembre, una en octubre.
const dia = (fecha, ml) => u.calcularDia({ fecha, pedidos: ml, unidades: ml, ingresos: ml * 68990,
  pedidosExternos: ml, unidadesExternas: ml, ingresosExternos: ml * 68990, brutoML: ml * 68990 }, 0, 0);

test('reparte la inversión del mes entre las ventas de ML y cuadra al peso', () => {
  const filas = [dia('2026-10-31', 1), dia('2026-11-02', 1), dia('2026-11-10', 2), dia('2026-11-20', 0)];
  const antes = u.totalizar(filas);
  const r = u.aplicarPublicidadML(filas, { '2026-11': { inversion: 300000 } }, { '2026-11': 3 * 68990 });
  // Octubre no se toca (sin anotar: % fijo).
  assert.deepStrictEqual(r[0], filas[0]);
  assert.strictEqual(r[0].mlPubReal, undefined);
  // Noviembre: 1/3 y 2/3 de la inversión; el día sin ventas de ML, nada.
  assert.deepStrictEqual(r.slice(1).map(f => f.mlPublicidad), [100000, 200000, 0]);
  assert.ok(r.slice(1).every(f => f.mlPubReal));
  // La utilidad baja justo lo que sube la publicidad, y los cargos de ML con ella.
  const t = u.totalizar(r);
  const difPub = 300000 - (filas[1].mlPublicidad + filas[2].mlPublicidad);
  assert.strictEqual(t.utilidad, antes.utilidad - difPub);
  assert.strictEqual(t.cargosML, antes.cargosML + difPub);
  // No modifica las filas de entrada.
  assert.strictEqual(filas[1].mlPubReal, undefined);
});

test('con la ventana cortando el mes, cada día se lleva solo su parte', () => {
  // El mes completo vendió 4 en ML, pero en la ventana solo hay un día con 1.
  const r = u.aplicarPublicidadML([dia('2026-11-29', 1)], { '2026-11': { inversion: 400000 } }, { '2026-11': 4 * 68990 });
  assert.strictEqual(r[0].mlPublicidad, 100000);
});

test('con IVA suma el 19%, y sin ventas de ML la inversión va al último día', () => {
  const r = u.aplicarPublicidadML([dia('2026-11-01', 0), dia('2026-11-02', 0)],
    { '2026-11': { inversion: 100000, sumarIva: true } }, {});
  assert.deepStrictEqual(r.map(f => f.mlPublicidad), [0, 119000]);
  assert.strictEqual(r[1].utilidad, -119000);
});

test('la utilidad mensual del servidor aplica la publicidad anotada y la manda al panel', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /aplicarPublicidadML\(filas, publicidadML, brutoMes\)/);
  assert.match(src, /publicidadML: d\.publicidadML/);
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(admin, /onclick="abrirPublicidadML\(/);
  assert.match(admin, /\/admin\/publicidad-ml\?clave=/);
});
