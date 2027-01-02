'use strict';
// Desde el sorteo de enero de 2027, toda compra participa sola y, si gana un cliente, son 3 DEUS Band (idea del dueño,
// 27-dic-2026). Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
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
  assert.ok(HTML.includes('function hayTriple() { return !!(ver && ver.triple) || Date.now() >= TRIPLE_DESDE; }'));
});

// El dueño, 1-ene-2027: «revisa la ruleta, que salga que se sortean 3, que tenga sentido toda la web y el dashboard y los
// tests». La regla no cambió (1 banda; 3 si el ganador es cliente): ahora la dicen todos, y de la misma forma.
test('todo lo que habla del sorteo dice 3: la ruleta, el aviso, la pestaña, la compra y el pago listo', () => {
  assert.ok(HTML.includes("<span>Gana hasta <b>3 DEUS Band</b> gratis</span>' + TRES_BANDAS"), 'el título de la ruleta, con las tres bandas');
  assert.ok(HTML.includes("var REGLA_SORTEO = 'Si ganas te llevas <b>1</b>; si eres cliente, <b>3</b>.';"), 'y la regla, entera, justo abajo');
  assert.strictEqual(HTML.split("quedas en el sorteo. ' + REGLA_SORTEO").length, 3, 'igual en la grande (también en «otra oportunidad») que en la chica');
  assert.ok(HTML.includes("'Gana hasta <em>3 DEUS Band <span>gratis</span></em>'") && HTML.includes("'🎁 Gana hasta 3 DEUS Band gratis'"));
  // Bajo el premio: quien ya compró con él es cliente, así que son 3 seguro.
  const bloque = /function bloqueSorteo\(e\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  const di = e => vm.runInNewContext(bloque + '; bloqueSorteo(e)', { e, mesActual: () => '2027-01', nombreMes: () => 'enero', BASES: 'Bases', esc: x => x }).replace(/<[^>]+>/g, '');
  assert.strictEqual(di({ sorteo: '2027-01' }), '🎁Participas por hasta 3 DEUS BandSorteo de enero · si ganas te llevas 1; si compras, 3 · Bases');
  assert.strictEqual(di({ sorteo: '2027-01', usado: true }), '🎁Participas por 3 DEUS BandSorteo de enero · ya eres cliente: si ganas, son 3 · Bases');
  assert.match(di({ sorteo: '2026-12', email: 'a@b.cl' }), /^🎁Participa por hasta 3 DEUS Band/);
  // En la compra va escrito en la página: no espera al servidor ni aparece después.
  assert.match(HTML, /<div class="join-line con-banda">[\s\S]{0,900}<div class="s3-pag"><div class="s3">[\s\S]{0,600}Cómprala hoy: si ganas el sorteo, <em>te llevas 3<\/em>/);
  // Después de pagar se lo confirman la página y el correo; solo a quien trae un pago.
  const listo = leer('success.html');
  assert.match(listo, /id="s-sorteo" hidden>[\s\S]*?Ya participas en el sorteo de[\s\S]*?te llevas 3 DEUS Band/);
  assert.match(listo, /if \(!\(q\.get\('orden'\) \|\| q\.get\('payment_id'\) \|\| q\.get\('collection_id'\)\)\) return;/);
  const { notaSorteo } = require('../services/email');
  assert.match(notaSorteo(Date.parse('2027-01-15T12:00:00Z')).replace(/<[^>]+>/g, ''), /Ya participas en el sorteo de eneroSi ganas, te llevas 3 DEUS Band gratis/);
  assert.strictEqual(notaSorteo(Date.parse('2026-12-15T12:00:00Z')), '', 'en diciembre las compras no participaban');
});

test('el sorteo antiguo, una banda y tapones entre los compradores, no queda en ninguna parte', () => {
  for (const f of ['index.html', 'admin.html', 'server.js', 'services/email.js', 'services/metrics.js', 'success.html']) {
    assert.ok(!/abrirRifa|rifaOverlay|canjearTicket|reclamarInstagram|enviarTicketSorteo|elegirGanador|entre nuestros compradores|Tickets del sorteo(?!»)/.test(leer(f)), f);
  }
  assert.ok(!/app\.post\('\/sorteo'/.test(leer('server.js')));
});

test('el panel: un solo sorteo, con su premio y cuántos de los que participan ya son clientes', async () => {
  const { s } = nuevo({ compras: [compra('Cliente@gmail.com', '2026-11-20T12:00:00Z', 'A1'), compra('nueva@gmail.com', '2027-01-05T12:00:00Z', 'A2')] });
  await s.girar('cliente@gmail.com'); await s.girar('otra@gmail.com');
  const ene = (await s.resumenSorteo()).find(m => m.mes === '2027-01');
  assert.deepStrictEqual([ene.participantes, ene.porCompra, ene.clientes, ene.premio], [3, 1, 2, '1 DEUS Band, o 3 si gana un cliente']);
  const panel = leer('admin.html');
  assert.strictEqual(panel.split('id="ru-sorteo"').length, 2);
  assert.match(panel, /onclick="irA\('ru-sorteo-caja',this\)"><span class="ico">🎁<\/span> Sorteo<\/button>/);
  assert.ok(panel.includes("🎁 Premio: ' + esc(m.premio || '1 DEUS Band')"));
});
