'use strict';
// Desde el sorteo de enero de 2027, toda compra participa sola y, si gana un cliente, son 3 DEUS Band (idea del dueño,
// 27-dic-2026). Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ruleta = require('../services/ruleta');
const P = require('../services/ruleta-pruebas');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');

function nuevo({ compras = [], elegir = () => 0, datos = {} } = {}) {
  const reloj = { t: Date.parse('2027-01-10T15:00:00Z') }, sale = { i: elegir };
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, azar: () => 0.9, elegir: n => sale.i(n), compras: () => compras,
  });
  return { s, reloj, sale, datos, ir: x => { reloj.t = Date.parse(x); } };
}
const compra = (email, fecha, orden) => ({ email, fecha, orden });
const FEB = '2027-02-02T15:00:00Z';

test('toda compra pagada en enero participa sola, una vez por persona, y cuenta el mes de Chile', async () => {
  const h = nuevo({ compras: [
    compra('Ana.Prueba@gmail.com', '2027-01-05T12:00:00Z', 'A-1'), compra('anaprueba+2@gmail.com', '2027-01-20T12:00:00Z', 'A-2'),
    compra('beto@example.com', '2027-02-01T02:30:00Z', 'B-1'), // en Chile todavía es 31 de enero
    compra('cami@example.com', '2027-01-01T02:30:00Z', 'C-1'), // en Chile todavía es 31 de diciembre
    compra('', '2027-01-08T12:00:00Z', 'D-1'), compra('compras@deusbrand.cl', '2027-01-09T12:00:00Z', 'E-1'),
  ] });
  await h.s.girar('ana.prueba@gmail.com'); await h.s.girar('fran@example.com');
  h.ir(FEB);
  const enero = (await h.s.resumenSorteo()).find(m => m.mes === '2027-01');
  assert.deepStrictEqual([enero.participantes, enero.porCompra, enero.bandasCliente], [5, 3, 3], 'Ana (dejó su correo y compró dos veces) cuenta una vez; más Fran, Beto y dos sin correo');
});

test('si gana un cliente son 3; si no ha comprado, 1. Vale una compra antigua, pero no una de después del mes', async () => {
  const orden = ['ana@example.com', 'beto@example.com', 'cami@example.com'];
  const h = nuevo({ compras: [compra('ana@example.com', '2026-11-20T12:00:00Z', 'VIEJA-1'), compra('cami@example.com', '2027-02-01T15:00:00Z', 'TARDE-1')] });
  for (const c of orden) await h.s.girar(c);
  h.ir(FEB);
  const salen = [];
  for (let i = 0; i < 3; i++) {
    const r = (await h.s.sortearMes('2027-01', i ? { anular: salen[i - 1].email, motivo: 'prueba' } : {})).ganador;
    salen.push(r);
  }
  assert.deepStrictEqual(salen.map(g => [g.email, g.cliente, g.bandas, g.orden || null]), [['ana@example.com', true, 3, 'VIEJA-1'], ['beto@example.com', false, 1, null], ['cami@example.com', false, 1, null]]);
});

test('comprar no da más probabilidad: cada persona sale una vez en la lista', async () => {
  const cuantos = [], h = nuevo({ elegir: n => { cuantos.push(n); return 0; }, compras: [1, 2, 3].map(i => compra('ana@example.com', '2027-01-0' + i + 'T12:00:00Z', 'A-' + i)) });
  await h.s.girar('ana@example.com'); await h.s.girar('beto@example.com');
  h.ir(FEB); await h.s.sortearMes('2027-01');
  assert.deepStrictEqual(cuantos, [2]);
});

test('quien compró sin dejar su correo puede ganar: queda su n° de compra, se puede volver a sortear y en la web va tapado', async () => {
  const h = nuevo({ compras: [compra('', '2027-01-08T12:00:00Z', 'deus-1798390709404')] });
  h.ir(FEB);
  const g = (await h.s.sortearMes('2027-01')).ganador;
  assert.deepStrictEqual([g.email, g.cliente, g.bandas, g.orden], ['', true, 3, 'deus-1798390709404']);
  assert.deepStrictEqual((await h.s.sorteoPublico()).ganadores, [{ mes: '2027-01', nombre: 'enero', correo: 'compra •••9404' }]);
  const m = (await h.s.resumenSorteo())[0];
  assert.strictEqual(m.ganador.id, 'compra:deus-1798390709404');
  assert.strictEqual((await h.s.sortearMes('2027-01')).nuevo, false, 'un doble clic no lo cambia');
  await assert.rejects(() => h.s.sortearMes('2027-01', { anular: m.ganador.id, motivo: 'No respondió' }), /No quedan participantes/);
});

test('diciembre de 2026 no cambia: las compras no participan y el premio es 1, sea quien sea', async () => {
  const h = nuevo({ compras: [compra('ana@example.com', '2026-12-05T12:00:00Z', 'A-1'), compra('beto@example.com', '2026-12-06T12:00:00Z', 'B-1')] });
  h.ir('2026-12-27T15:00:00Z'); await h.s.girar('ana@example.com');
  h.ir('2027-01-04T15:00:00Z');
  const g = (await h.s.sortearMes('2026-12')).ganador;
  assert.deepStrictEqual([g.email, g.candidatos, 'bandas' in g, 'cliente' in g], ['ana@example.com', 1, false, false]);
  const m = (await h.s.resumenSorteo()).find(x => x.mes === '2026-12');
  assert.deepStrictEqual([m.participantes, 'porCompra' in m, 'bandas' in m.ganador], [1, false, false]);
});

test('con miles de compras y participantes responde al tiro', async () => {
  const h = nuevo({ compras: Array.from({ length: 5000 }, (_, i) => compra('c' + (i % 4000) + '@example.com', new Date(Date.parse('2026-06-01T12:00:00Z') + i * 40 * 60000 * 1.7).toISOString(), 'O-' + i)) });
  await h.s.girar('ana@example.com'); h.ir('2027-03-02T15:00:00Z');
  const t0 = Date.now(); await h.s.resumenSorteo(); const g = (await h.s.sortearMes('2027-01')).ganador;
  assert.ok(Date.now() - t0 < 1500, 'tardó ' + (Date.now() - t0) + ' ms'); assert.ok(g.candidatos > 100);
});

test('las bases, el chat, el correo y el panel dicen lo mismo que hace el sorteo', () => {
  const bases = leer('bases-sorteo.html');
  assert.deepStrictEqual([ruleta.SORTEO_CLIENTES_DESDE, ruleta.BANDAS_CLIENTE], ['2027-01', 3]);
  for (const r of [/si el ganador es cliente se lleva 3 DEUS Band en vez de 1/, /El sorteo de diciembre de 2026 no cambia/, /Participa automáticamente al pagar/, /misma probabilidad de salir, con o sin compra/, /Vale cualquier compra anterior/, /No hace falta comprar/]) assert.match(bases, r);
  const { construirPrompt } = require('../services/chat');
  const dic = construirPrompt({ precio: 68990, stock: 5, ahora: Date.parse('2026-12-27T15:00:00Z') }), ene = construirPrompt({ precio: 68990, stock: 5, ahora: Date.parse('2027-01-01T03:00:00Z') });
  assert.match(dic, /sorteo de diciembre\. El premio es 1 DEUS Band con envío gratis, sea quien sea el ganador/);
  assert.match(ene, /sorteo de enero\. El premio es 1 DEUS Band con envío gratis, y si el ganador es cliente se lleva 3/);
  for (const x of [dic, ene]) assert.ok(!/Tapones de oído entre quienes compraron/.test(x), 'el sorteo antiguo ya no se ofrece');
  assert.match(leer('services/email.js'), /¡Ganaste \$\{varias \? n \+ ' DEUS Band' : 'una DEUS Band'\}!/);
  assert.match(leer('admin.html'), /Es cliente: se lleva ' \+ g\.bandas \+ ' DEUS Band/);
});

test('la prueba «triple» parte sola el 1 de enero a las 00:00 de Chile', () => {
  const r = P.resumenDe(P.vacio('2026-12-27'), '2026-12-27', 'tienda').pruebas.find(x => x.clave === 'triple');
  assert.deepStrictEqual([r.texto, r.inicio, r.versiones.length], ['Parte sola el 1-ene.', '2027-01-01', 2]);
  assert.ok(HTML.includes('var TRIPLE_DESDE = Date.UTC(2027, 0, 1, 3);'));
  assert.strictEqual(ruleta.mesChile(Date.UTC(2027, 0, 1, 3)) + ruleta.mesChile(Date.UTC(2027, 0, 1, 3) - 1), '2027-012026-12');
  assert.ok(HTML.includes('function hayTriple() { return ver ? !!ver.triple : Date.now() >= TRIPLE_DESDE; }'));
});
