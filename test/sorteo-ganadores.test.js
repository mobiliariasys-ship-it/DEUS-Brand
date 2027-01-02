'use strict';
// Desde el sorteo de enero de 2027 son 3 ganadores, una DEUS Band para cada uno, del color que elija (el dueño, 1-ene-2027: «que
// muestre en 3 colores, gris, rosada y negra, y pone que es para 3 ganadores»), y toda compra pagada participa sola
// (27-dic-2026). Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const ruleta = require('../services/ruleta');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');
const sinTags = h => h.replace(/<[^>]+>/g, '');

function nuevo({ compras = [], elegir = () => 0, datos = {}, desde = '2027-01-10T15:00:00Z' } = {}) {
  const reloj = { t: Date.parse(desde) };
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, azar: () => 0.9, elegir, compras: () => compras,
  });
  return { s, datos, ir: x => { reloj.t = Date.parse(x); } };
}
const compra = (email, fecha, orden) => ({ email, fecha, orden });
const correos = l => l.map(g => g.email.split('@')[0]);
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
  assert.deepStrictEqual([enero.participantes, enero.porCompra, enero.cupos, enero.premio], [5, 3, 3, '3 ganadores, 1 DEUS Band para cada uno'], 'Ana (dejó su correo y compró dos veces) cuenta una vez; más Fran, Beto y dos sin correo');
});

test('salen 3 ganadores distintos, una banda cada uno; un doble clic no los cambia ni suma otro', async () => {
  const h = nuevo();
  for (const c of ['ana', 'beto', 'cami', 'dani', 'eli']) await h.s.girar(c + '@example.com');
  h.ir(FEB);
  const [a, b] = await Promise.all([h.s.sortearMes('2027-01'), h.s.sortearMes('2027-01')]);
  assert.deepStrictEqual(a.ganadores.map(g => [correos([g])[0], g.bandas, g.candidatos]), [['ana', 1, 5], ['beto', 1, 4], ['cami', 1, 3]]);
  assert.deepStrictEqual([correos(b.ganadores), a.nuevos.length, b.nuevos.length], [['ana', 'beto', 'cami'], 3, 0], 'los correos salen una sola vez');
  // Uno no respondió: sale otro en su lugar, los demás quedan, y dos clics seguidos sacan a uno solo.
  const sin = { anular: 'BETO@example.com', motivo: 'No respondió' };
  const [c, d] = await Promise.all([h.s.sortearMes('2027-01', sin), h.s.sortearMes('2027-01', sin)]);
  assert.deepStrictEqual([correos(c.ganadores), correos(c.nuevos), correos(d.ganadores), d.nuevos], [['ana', 'cami', 'dani'], ['dani'], ['ana', 'cami', 'dani'], []]);
  const m = (await h.s.resumenSorteo())[0];
  assert.deepStrictEqual([correos(m.ganadores), m.anulados.map(x => [x.email, x.motivo])], [['ana', 'cami', 'dani'], [['beto@example.com', 'No respondió']]]);
});

test('con menos de 3 participantes salen los que hay, sin inventar ganadores', async () => {
  const h = nuevo();
  await h.s.girar('ana@example.com'); await h.s.girar('beto@example.com');
  h.ir(FEB);
  assert.deepStrictEqual(correos((await h.s.sortearMes('2027-01')).ganadores), ['ana', 'beto']);
  assert.strictEqual((await h.s.sortearMes('2027-01')).nuevo, false);
  await assert.rejects(h.s.sortearMes('2027-01', { anular: 'ana@example.com' }), /No quedan participantes/);
  assert.deepStrictEqual(correos((await h.s.resumenSorteo())[0].ganadores), ['beto']);
});

// Hasta ese día las bases y la tienda decían «si ganas y eres cliente, te llevas 3»: a quien ya participaba se le cumple.
test('a quien participó hasta el 2 de enero y es cliente se le cumplen las 3 bandas; a los demás, 1', async () => {
  const gana = async (giro, compras) => {
    const h = nuevo({ compras: compras.map(([f, o]) => compra('ana@example.com', f, o)), desde: giro || '2027-01-10T15:00:00Z' });
    if (giro) await h.s.girar('ana@example.com');
    h.ir(FEB); const g = (await h.s.sortearMes('2027-01')).ganador; return [g.bandas, g.cliente, g.orden || null];
  };
  assert.deepStrictEqual(await gana('2027-01-01T15:00:00Z', [['2026-11-20T12:00:00Z', 'NOV']]), [3, true, 'NOV'], 'cliente de antes que giró el 1');
  assert.deepStrictEqual(await gana('2027-01-03T02:30:00Z', [['2027-01-20T12:00:00Z', 'ENE-20']]), [3, true, 'ENE-20'], 'giró el 2 a las 23:30 de Chile y compró ese mes');
  assert.deepStrictEqual(await gana('2027-01-10T15:00:00Z', [['2027-01-02T15:00:00Z', 'ENE-2']]), [3, true, 'ENE-2'], 'compró el 2, aunque giró después');
  assert.deepStrictEqual(await gana(null, [['2027-01-01T20:00:00Z', 'ENE-1']]), [3, true, 'ENE-1'], 'compró el 1 y no giró');
  assert.deepStrictEqual(await gana('2027-01-01T15:00:00Z', []), [1, false, null], 'giró el 1 y no es cliente');
  assert.deepStrictEqual(await gana('2027-01-01T15:00:00Z', [['2027-02-01T15:00:00Z', 'FEB']]), [1, false, null], 'compró después de que terminó enero');
  assert.deepStrictEqual(await gana('2027-01-03T03:00:00Z', [['2026-11-20T12:00:00Z', 'NOV']]), [1, true, 'NOV'], 'participó desde el 3: ya eran 3 ganadores');
  // Y en febrero, nadie.
  const h = nuevo({ compras: [compra('ana@example.com', '2027-01-01T20:00:00Z', 'ENE-1')], desde: '2027-02-10T15:00:00Z' });
  await h.s.girar('ana@example.com'); h.ir('2027-03-02T15:00:00Z');
  assert.strictEqual((await h.s.sortearMes('2027-02')).ganador.bandas, 1);
});

test('comprar no da más probabilidad: cada persona sale una vez en la lista', async () => {
  const cuantos = [], h = nuevo({ elegir: n => { cuantos.push(n); return 0; }, compras: [1, 2, 3].map(i => compra('ana@example.com', '2027-01-0' + i + 'T12:00:00Z', 'A-' + i)) });
  await h.s.girar('ana@example.com'); await h.s.girar('beto@example.com');
  h.ir(FEB); await h.s.sortearMes('2027-01');
  assert.deepStrictEqual(cuantos, [2, 1]);
});

test('quien compró sin dejar su correo puede ganar: queda su n° de compra y se puede volver a sortear', async () => {
  const h = nuevo({ compras: [compra('', '2027-01-08T12:00:00Z', 'deus-1798390709404')] });
  h.ir(FEB);
  const g = (await h.s.sortearMes('2027-01')).ganador;
  assert.deepStrictEqual([g.email, g.cliente, g.bandas, g.orden], ['', true, 1, 'deus-1798390709404']);
  assert.deepStrictEqual((await h.s.sorteoPublico()).ganadores, [{ mes: '2027-01', nombre: 'enero', correo: 'compra •••9404' }]);
  const m = (await h.s.resumenSorteo())[0];
  assert.strictEqual(m.ganadores[0].id, 'compra:deus-1798390709404');
  assert.strictEqual((await h.s.sortearMes('2027-01')).nuevo, false, 'un doble clic no lo cambia');
  await assert.rejects(() => h.s.sortearMes('2027-01', { anular: m.ganadores[0].id, motivo: 'No respondió' }), /No quedan participantes/);
});

test('en la ruleta salen los 3 con el correo tapado, en una línea; con uno, como antes', async () => {
  const h = nuevo();
  for (const c of ['ana.rojas', 'beto', 'camila']) await h.s.girar(c + '@example.com');
  h.ir(FEB); await h.s.sortearMes('2027-01');
  const g = (await h.s.sorteoPublico()).ganadores[0];
  assert.strictEqual(g.correos.length, 3); assert.ok(!/rojas|camila/.test(JSON.stringify(g)));
  const fn = /function quienesGanaron\(g\) \{[\s\S]*?\n  \}/.exec(HTML)[0], dice = x => vm.runInNewContext(fn + '; quienesGanaron(x)', { x });
  assert.match(dice(g), /^Ganaron enero: \S+•••, \S+•••, \S+•••$/);
  assert.strictEqual(dice({ nombre: 'diciembre', correo: 'ca•••@gmail.com' }), 'Ganó diciembre: ca•••@gmail.com');
});

test('diciembre de 2026 no cambia: un ganador, una banda, y las compras no participan', async () => {
  const h = nuevo({ compras: [compra('ana@example.com', '2026-12-05T12:00:00Z', 'A-1'), compra('dani@example.com', '2026-12-06T12:00:00Z', 'B-1')], desde: '2026-12-27T15:00:00Z' });
  for (const c of ['ana', 'beto', 'cami']) await h.s.girar(c + '@example.com');
  h.ir('2027-01-04T15:00:00Z');
  const r = await h.s.sortearMes('2026-12'), g = r.ganador;
  assert.deepStrictEqual([r.cupos, r.ganadores.length, g.email, g.candidatos, 'bandas' in g, 'cliente' in g], [1, 1, 'ana@example.com', 3, false, false]);
  const m = (await h.s.resumenSorteo()).find(x => x.mes === '2026-12');
  assert.deepStrictEqual([m.participantes, m.premio, 'porCompra' in m], [3, '1 DEUS Band', false]);
});

test('avisa si dos ganadores participaron desde la misma conexión: puede ser la misma persona', async () => {
  const h = nuevo();
  await h.s.girar('ana@example.com', { huella: 'casa' }); await h.s.girar('beto@example.com', { huella: 'casa' }); await h.s.girar('cami@example.com', { huella: 'otra' });
  h.ir(FEB); await h.s.sortearMes('2027-01');
  assert.deepStrictEqual((await h.s.resumenSorteo())[0].ganadores.map(g => !!g.conOtroGanador), [true, true, false]);
});

test('con miles de compras y participantes responde al tiro', async () => {
  const h = nuevo({ compras: Array.from({ length: 5000 }, (_, i) => compra('c' + (i % 4000) + '@example.com', new Date(Date.parse('2026-06-01T12:00:00Z') + i * 40 * 60000 * 1.7).toISOString(), 'O-' + i)) });
  await h.s.girar('ana@example.com'); h.ir('2027-03-02T15:00:00Z');
  const t0 = Date.now(); await h.s.resumenSorteo(); const r = await h.s.sortearMes('2027-01');
  assert.ok(Date.now() - t0 < 1500, 'tardó ' + (Date.now() - t0) + ' ms'); assert.ok(r.ganadores.length === 3 && r.ganador.candidatos > 100);
});

test('las bases, el chat, los correos y el panel dicen lo mismo que hace el sorteo', () => {
  const bases = sinTags(leer('bases-sorteo.html'));
  assert.deepStrictEqual([ruleta.GANADORES, ruleta.ganadoresDe('2026-12'), ruleta.ganadoresDe('2027-01')], [3, 1, 3]);
  for (const r of [/3 DEUS Band al mes, una para cada uno de los 3 ganadores/, /Cada ganador elige el color de la suya: negra, gris o rosada/, /elige al azar a 3 ganadores distintos/, /se sortea otro ganador en su lugar/,
    /Participa automáticamente al pagar/, /misma probabilidad de salir, con o sin compra/, /No hace falta comprar/, /El sorteo de diciembre de 2026 no cambia: es 1 ganador/, /Si participaste el 1 o el 2 de enero de 2027[\s\S]*te llevas 3/]) assert.match(bases, r);
  assert.strictEqual(new Date(ruleta.PROMESA_3_HASTA - 1).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long', year: 'numeric' }), '2 de enero de 2027');
  const { construirPrompt } = require('../services/chat');
  const ene = construirPrompt({ precio: 68990, stock: 5, ahora: Date.parse('2027-01-15T12:00:00Z') }), feb = construirPrompt({ precio: 68990, stock: 5, ahora: Date.parse('2027-02-15T12:00:00Z') });
  assert.match(ene, /sorteo de enero\. Son 3 ganadores y cada uno se lleva 1 DEUS Band gratis, del color que elija/);
  assert.ok(/«3 bandas si eres cliente»/.test(ene) && !/3 bandas si eres cliente/.test(feb), 'la promesa de antes se explica solo en enero');
  // El dueño: «no es necesario comprar, pero no lo pongas». No se ofrece, pero si preguntan se dice la verdad.
  assert.match(feb, /Comprar no es obligatorio ni aumenta la probabilidad de ganar: no lo menciones por tu cuenta, pero si preguntan dilo\s+claro/);
  const { notaSorteo } = require('../services/email');
  assert.match(sinTags(notaSorteo(Date.parse('2027-02-15T12:00:00Z'))), /Ya participas por otra DEUS Band gratisSorteo de febrero: 3 ganadores, una banda para cada uno\./);
  assert.match(leer('services/email.js'), /Eres uno de los \$\{de\} ganadores/);
  assert.match(leer('server.js'), /for \(const g of r\.nuevos\) \{\n\s+enviarGanadorSorteo\(\{ email: g\.email,/);
});

test('la ruleta: las 3 bandas de color grandes arriba, «3 ganadores», que eligen el color y el premio seguro', () => {
  const i = HTML.indexOf('  function pantallaInicio('), ini = HTML.slice(i, HTML.indexOf('\n  }\n', i));
  assert.ok(ini.includes("(chapa ? htmlChapaSorteo() : '') + TRES_BANDAS +"), 'las bandas van primero');
  assert.ok(!/Otra oportunidad/.test(ini), 'al reaparecer no dice «Otra oportunidad»: la sacó el dueño (2-ene-2027)');
  const titulo = sinTags(ini.slice(ini.indexOf('<div class="rl-tit rl-tit-dos">'), ini.indexOf('(abajoCd ?')).replace(/' \+ esc\(MAYOR\) \+ '/, '$10.000').replace(/' \+\s+'/g, ' '));
  assert.match(titulo, /^Gana una DEUS Band gratis3 ganadores · tú eliges el color y premio seguro de hasta \$10\.000/);
  assert.ok(!/Un premio por visitarnos/.test(HTML), 'el dueño lo sacó (1-ene-2027)');
  // La foto: las tres de verdad, liviana y pedida antes de que la ruleta se abra sola.
  const kb = fs.statSync(path.join(__dirname, '..', 'img', 'tres-bandas.webp')).size / 1024;
  assert.ok(kb < 30, 'pesa ' + Math.round(kb) + ' KB');
  assert.ok(HTML.includes("window.deusTrasFoto(function () { new Image().src = 'img/tres-bandas.webp'; });"));
  for (const c of ['gris', 'negra', 'rosada']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'scripts', 'fuentes', `banda-${c}.webp`)), c);
});

test('el aviso, la pestaña, la compra y el pago listo: 3 ganadores, sin la promesa de antes ni «no hace falta comprar»', () => {
  assert.ok(HTML.includes("'Gana una de las 3 <em>DEUS Band <span>gratis</span></em>'") && HTML.includes("'🎁 Gana una de las 3 DEUS Band gratis'"));
  const bloque = /function bloqueSorteo\(e\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  const di = e => sinTags(vm.runInNewContext(bloque + '; bloqueSorteo(e)', { e, mesActual: () => '2027-01', nombreMes: () => 'enero', BASES: 'Bases', esc: x => x }));
  assert.strictEqual(di({ sorteo: '2027-01' }), '🎁Ya participas por una DEUS Band gratisSorteo de enero · 3 ganadores · Bases');
  assert.strictEqual(di({ sorteo: '2027-01', usado: true }), di({ sorteo: '2027-01' }), 'comprar no cambia el premio');
  assert.match(di({ sorteo: '2026-12', email: 'a@b.cl' }), /^🎁Participa por una DEUS Band gratisSorteo de enero · 3 ganadores · toca para anotarte con a@b\.cl$/);
  // En la compra va escrito en la página: no espera al servidor ni aparece después.
  assert.match(HTML, /<div class="join-line con-banda">[\s\S]{0,1000}<div class="s3-pag"><div class="s3"><img class="s3-f" src="img\/tres-bandas\.webp"[\s\S]{0,160}Cómprala hoy y <em>participa por otra gratis<\/em><\/b><small>3 ganadores al mes · <a href="\/bases-sorteo\.html"/);
  // El dueño, 1-ene-2027: «en el checkout no es necesario poner participa por otra gratis».
  const co = HTML.slice(HTML.indexOf('<div class="checkout-body">'), HTML.indexOf('id="mp-btn"'));
  assert.ok(co.length > 1000 && !/sorteo|ganador|participa/i.test(co.replace(/<!--[\s\S]*?-->/g, '')));
  const listo = leer('success.html');
  assert.match(listo, /id="s-sorteo" hidden>[\s\S]*?Ya participas por <em>otra DEUS Band gratis<\/em><\/b>Sorteo de <i id="s-mes">este mes<\/i>: 3 ganadores/);
  assert.match(listo, /if \(!\(q\.get\('orden'\) \|\| q\.get\('payment_id'\) \|\| q\.get\('collection_id'\)\)\) return;/, 'solo a quien trae un pago');
  for (const f of [HTML, listo]) assert.ok(!/te llevas 3|si eres cliente, <b>3|Sin comprar tambi|no es necesario comprar/i.test(f));
});

test('el sorteo antiguo, una banda y tapones entre los compradores, no queda en ninguna parte', () => {
  for (const f of ['index.html', 'admin.html', 'server.js', 'services/email.js', 'services/metrics.js', 'success.html']) {
    assert.ok(!/abrirRifa|rifaOverlay|canjearTicket|reclamarInstagram|enviarTicketSorteo|elegirGanador|entre nuestros compradores|Tickets del sorteo(?!»)/.test(leer(f)), f);
  }
  assert.ok(!/app\.post\('\/sorteo'/.test(leer('server.js')));
});

test('el panel: un solo sorteo; cada ganador con su «Volver a sortear» y el botón para los que falten', async () => {
  const panel = leer('admin.html'), a = panel.indexOf('  function pintarSorteo(){'), fn = panel.slice(a, panel.indexOf('\n  }\n', a) + 4);
  assert.strictEqual(panel.split('id="ru-sorteo"').length, 2);
  assert.match(panel, /onclick="irA\('ru-sorteo-caja',this\)"><span class="ico">🎁<\/span> Sorteo<\/button>/);
  const pinta = meses => { const el = {}; vm.runInNewContext(fn + '; pintarSorteo()', { ruleta: { sorteo: meses }, document: { getElementById: () => el }, esc: s => String(s), num0: String, fechaRuleta: () => 'hoy', Date }); return el.innerHTML; };
  const h = nuevo({ compras: [compra('ana@example.com', '2027-01-01T20:00:00Z', 'ENE-1')], desde: '2027-01-02T15:00:00Z' });
  for (const c of ['ana', 'beto', 'cami', 'dani']) await h.s.girar(c + '@example.com', { huella: 'casa' });
  assert.match(pinta(await h.s.resumenSorteo()), /3 ganadores, 1 DEUS Band para cada uno[\s\S]*En curso/);
  h.ir(FEB);
  assert.match(pinta(await h.s.resumenSorteo()), /data-cuantos="3"[^>]*>🎲 Sortear enero 2027</);
  await h.s.sortearMes('2027-01');
  const html = pinta(await h.s.resumenSorteo());
  assert.deepStrictEqual(html.match(/🏆 \d de 3/g), ['🏆 1 de 3', '🏆 2 de 3', '🏆 3 de 3']);
  assert.deepStrictEqual(html.match(/data-anular="[^"]+"/g), ['ana', 'beto', 'cami'].map(c => `data-anular="${c}@example.com"`));
  assert.ok(/Se lleva 3 DEUS Band<\/b>: es cliente \(compra ENE-1\) y participó cuando la tienda todavía prometía 3/.test(html) && html.includes('Otro ganador de este mes participó desde su misma conexión') && !html.includes('🎲'));
  const falta = await h.s.resumenSorteo(); falta[0].ganadores.pop();
  assert.match(pinta(falta), /🎲 Sortear al que falta</);
});
