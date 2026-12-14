'use strict';
// Rescate de la ruleta (pedido del dueño, 3-dic-2026): a quien se le venció el
// premio sin comprar, un 10% OFF nuevo en dos correos: todos los días a las
// 14:00 y el último aviso 7 horas después. La primera vuelta le llega a todos
// los que no lo habían recibido; después, a los del día. Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.BAJA_SECRET = 'secreto-de-prueba';
const r = require('../services/rescate');
const email = require('../services/email');
const baja = require('../services/baja');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
// Diciembre: Chile en horario de verano (UTC-3).
const chile = (dia, hora) => Date.parse(`2026-12-${String(dia).padStart(2, '0')}T${String(hora + 3).padStart(2, '0')}:00:00Z`);
const AHORA = chile(3, 15);

function fuentes() {
  return {
    personasRuleta: [
      { email: 'a@ejemplo.cl', fecha: '2026-11-28T15:00:00Z', estado: 'vencido', codigo: 'A1' },                                                   // entra
      { email: 'b@ejemplo.cl', fecha: '2026-11-27T15:00:00Z', estado: 'vencido', codigo: 'B1', recordatorio: '2026-11-27T20:00:00Z', recordatorioResultado: 'enviado' }, // tuvo recordatorio y no compró: entra
      { email: 'c@ejemplo.cl', fecha: '2026-12-02T15:00:00Z', estado: 'vigente', codigo: 'C1' },                                                   // vigente
      { email: 'd@ejemplo.cl', fecha: '2026-11-20T15:00:00Z', estado: 'usado', codigo: 'D1' },                                                     // compró
      { email: 'e@ejemplo.cl', fecha: '2026-11-29T15:00:00Z', estado: 'vencido', codigo: 'E1' },                                                   // se dio de baja
      { email: 'f@ejemplo.cl', fecha: '2026-11-29T16:00:00Z', estado: 'vencido', codigo: 'F1' },                                                   // compró (ticket)
      { email: 'g@ejemplo.cl', fecha: '2026-11-29T17:00:00Z', estado: 'vencido', codigo: 'G1' },                                                   // está pagando
      { email: 'h@ejemplo.cl', fecha: '2026-11-10T15:00:00Z', estado: 'vencido', codigo: 'H1' },
      { email: 'h@ejemplo.cl', fecha: '2026-12-02T15:00:00Z', estado: 'vigente', codigo: 'H2' },                                                   // volvió a girar
      { email: 'i@ejemplo.cl', fecha: '2026-11-25T15:00:00Z', estado: 'vencido', codigo: 'I1' },
      { email: 'i@ejemplo.cl', fecha: '2026-12-03T10:00:00Z', estado: 'vigente', codigo: 'I2', manual: true, campana: '11.11' },                  // tiene un 11:11 vigente
      { email: 'j@ejemplo.cl', fecha: '2026-11-30T15:00:00Z', estado: 'anulado', codigo: 'J1' },                                                   // usó el otro del par
      { email: 'k@ejemplo.cl', fecha: '2026-11-30T18:00:00Z', estado: 'vencido', codigo: 'K1', recordatorio: '2026-11-30T23:00:00Z', recordatorioResultado: 'fallido' } // falló: entra
    ],
    pedidos: [{ customer: { email: 'g@ejemplo.cl' }, status: 'pending', created_at: new Date(AHORA - 10 * 60 * 1000).toISOString() }],
    intentos: [],
    correosCompradores: ['f@ejemplo.cl']
  };
}

test('a quiénes les llega: a quien se le venció el premio y no compró (tenga o no recordatorio)', () => {
  const lista = r.audiencia(fuentes(), { bajas: ['e@ejemplo.cl'], ahora: AHORA });
  assert.deepStrictEqual(lista.map(p => p.email), ['k@ejemplo.cl', 'a@ejemplo.cl', 'b@ejemplo.cl'], 'los más recientes primero');
  assert.deepStrictEqual(r.audiencia(fuentes(), { bajas: ['e@ejemplo.cl'], yaRescatados: ['a@ejemplo.cl'], ahora: AHORA }).map(p => p.email), ['k@ejemplo.cl', 'b@ejemplo.cl'], 'una vez por persona');
});

test('los horarios: el último aviso 7 horas después, nunca después de las 21:30; el código vence al mediodía siguiente', () => {
  const hora = t => new Date(t).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  assert.strictEqual(hora(r.momentoSegundo(chile(3, 14))), '3, 21:00', 'a las 14:00 → 21:00, justo 7 horas');
  assert.strictEqual(hora(r.momentoSegundo(chile(3, 10))), '3, 17:00');
  assert.strictEqual(hora(r.momentoSegundo(chile(3, 15))), '3, 21:30', 'si la 7ª hora pasa de las 21:30, sale a las 21:30');
  assert.strictEqual(hora(r.momentoSegundo(chile(3, 19))), '4, 10:00', 'muy tarde: al otro día a las 10:00');
  assert.strictEqual(hora(r.venceRescate(chile(3, 15))), '4, 12:00');
});

function campana({ compraLuego = false } = {}) {
  let t = AHORA, n = 0;
  const enviados = [], codigos = {};
  const f = fuentes();
  const c = r.crearRescate({
    load: async () => null, save: async () => {},
    ruleta: {
      bajas: async () => ['e@ejemplo.cl'],
      generar: async (premio, o) => { const codigo = 'RESC-' + (++n); codigos[codigo] = { premio, ...o }; return { codigo, vence: new Date(t + o.vigenciaMs).toISOString() }; }
    },
    enviar: async d => { enviados.push(d); return { ok: true }; },
    ahora: () => t, esperar: async () => {}
  });
  return { c, f, enviados, codigos, avanzar: ms => { t += ms; }, compra: () => { f.correosCompradores.push('a@ejemplo.cl'); } };
}

test('el envío: primero en la tarde con su $10.000 OFF nuevo, y el último aviso solo a quien no compró', async () => {
  const k = campana();
  assert.strictEqual((await k.c.vistaPrevia(k.f)).total, 3);
  await k.c.iniciar(k.f);
  await new Promise(res => setImmediate(res));
  assert.deepStrictEqual(k.enviados.map(e => [e.email, e.vez]), [['k@ejemplo.cl', 1], ['a@ejemplo.cl', 1], ['b@ejemplo.cl', 1]]);
  const cod = Object.values(k.codigos)[0];
  assert.strictEqual(cod.premio, 'd10000', 'desde el 5-dic-2026 el rescate da $10.000 OFF (antes 10%)');
  assert.strictEqual(cod.campana, 'rescate');
  assert.strictEqual(AHORA + cod.vigenciaMs, chile(4, 12), 'vale hasta mañana a mediodía');
  // Antes de la hora no sale nada.
  k.avanzar(3 * 3600 * 1000);
  assert.strictEqual(await k.c.revisarSegundos(k.f), 0);
  // "a" compró en la tarde: el último aviso les llega solo a "k" y a "b".
  k.compra();
  k.avanzar(4 * 3600 * 1000); // 22:00 > 21:30
  assert.strictEqual(await k.c.revisarSegundos(k.f), 2);
  assert.deepStrictEqual(k.enviados.slice(3).map(e => [e.email, e.vez]), [['k@ejemplo.cl', 2], ['b@ejemplo.cl', 2]]);
  assert.strictEqual(await k.c.revisarSegundos(k.f), 0, 'no se repite');
  const est = await k.c.estado();
  assert.deepStrictEqual([est.primeros, est.segundos, est.segundosPendientes], [3, 2, 0]);
  // Volver a apretar Enviar no le escribe de nuevo a "a" ni a "k". Solo queda
  // "g": hace 7 horas estaba pagando (por eso se esperó) y no compró.
  const otra = await k.c.vistaPrevia(k.f);
  assert.strictEqual(otra.total, 1);
  await k.c.iniciar(k.f);
  await new Promise(res => setImmediate(res));
  assert.deepStrictEqual(k.enviados.slice(5).map(e => [e.email, e.vez]), [['g@ejemplo.cl', 1]]);
});

test('la vuelta diaria: sola a las 14:00, una vez por día; la primera a todos y después a los del día', async () => {
  let t = chile(3, 13) + 50 * 60 * 1000; // 13:50
  const enviados = [];
  const f = { personasRuleta: [
    { email: 'a@ejemplo.cl', fecha: '2026-11-20T15:00:00Z', estado: 'vencido', codigo: 'A1' },
    { email: 'b@ejemplo.cl', fecha: '2026-11-25T15:00:00Z', estado: 'vencido', codigo: 'B1' },
    { email: 'c@ejemplo.cl', fecha: '2026-12-02T15:00:00Z', estado: 'vigente', codigo: 'C1' } // giró ayer: vigente
  ], pedidos: [], intentos: [], correosCompradores: [] };
  let n = 0;
  const c = r.crearRescate({
    load: async () => null, save: async () => {},
    ruleta: { bajas: async () => [], generar: async (p, o) => ({ codigo: 'RESC-' + (++n), vence: new Date(t + o.vigenciaMs).toISOString() }) },
    enviar: async d => { enviados.push(d.email + ':' + d.vez); return { ok: true }; },
    ahora: () => t, esperar: async () => {}
  });
  const vuelta = async () => { const r1 = await c.revisarDiario(f); await new Promise(res => setImmediate(res)); return r1; };
  assert.strictEqual(await vuelta(), false, 'a las 13:50 todavía no');
  t = chile(3, 14) + 5 * 60 * 1000;
  assert.strictEqual(await vuelta(), true, 'a las 14:05 sí');
  assert.deepStrictEqual(enviados, ['b@ejemplo.cl:1', 'a@ejemplo.cl:1'], 'la primera vez, a todos los que no lo habían recibido');
  t += 25 * 60 * 1000;
  assert.strictEqual(await vuelta(), false, 'una sola vez por día');
  // Al día siguiente a "c" ya se le venció el premio: le llega solo a él.
  f.personasRuleta[2].estado = 'vencido';
  t = chile(4, 14) + 5 * 60 * 1000;
  assert.strictEqual(await vuelta(), true);
  assert.deepStrictEqual(enviados.slice(2), ['c@ejemplo.cl:1'], 'desde el segundo día, solo los del día');
  // Si el servidor estuvo dormido hasta las 17:00, ese día no sale (sale al otro, a las 14:00).
  t = chile(5, 17);
  assert.strictEqual(await vuelta(), false);
  assert.strictEqual((await c.estado()).ultimoDiario, '2026-12-04');
});

test('los dos correos: botón con el descuento aplicado y su marca, precio con los $10.000 y link de baja', () => {
  const vence = new Date(chile(4, 12)).toISOString();
  const h1 = email.htmlRescate({ codigo: 'RESC-1', vence, email: 'a@ejemplo.cl', vez: 1 }, chile(3, 15));
  const h2 = email.htmlRescate({ codigo: 'RESC-1', vence, email: 'a@ejemplo.cl', vez: 2 }, chile(3, 21));
  assert.ok(h1.includes('https://deusbrand.cl/?premio=RESC-1&c=resc1'));
  assert.ok(h2.includes('https://deusbrand.cl/?premio=RESC-1&c=resc2'));
  assert.ok(h1.includes('$58.990'), 'el precio con los $10.000 OFF');
  for (const h of [h1, h2]) assert.ok(!h.includes('10%'), 'ya no promete un 10%');
  assert.ok(h1.includes('mañana a las 12:00') && h2.includes('Último aviso: quedan 15 horas'));
  for (const h of [h1, h2]) assert.ok(h.includes(baja.link('a@ejemplo.cl')));
  assert.strictEqual(email.asuntoRescate(1, chile(4, 12), chile(3, 15)), '🎁 Te guardamos $10.000 OFF en tu DEUS Band (hasta mañana a mediodía)');
  assert.strictEqual(email.asuntoRescate(2, chile(4, 12), chile(4, 10)), '🚨🔥 Último aviso: tu descuento de $10.000 en la DEUS Band vence hoy a las 12:00');
});

test('servidor y panel: rutas con la clave, el último aviso sale solo y el botón está en la ruleta', () => {
  const S = leer('server.js');
  for (const ruta of ["app.get('/admin/rescate'", "app.post('/admin/rescate/enviar'"]) {
    const i = S.indexOf(ruta);
    assert.ok(i > 0, ruta);
    assert.ok(S.slice(i, i + 120).includes('if (!clavePanelOk(req, res)) return;'), ruta + ' pide la clave');
  }
  assert.ok(S.includes('rescate_.iniciar(fuentesPromo);'), 'la vuelta diaria y los últimos avisos, cada 10 minutos');
  assert.match(leer('services', 'rescate.js'), /await rescate\(\)\.revisarDiario\(f\); await rescate\(\)\.revisarSegundos\(f\);/);
  const P = leer('admin.html');
  assert.ok(P.indexOf('id="sec-ruleta"') < P.indexOf('id="rescate"'), 'en la sección de la ruleta');
  assert.ok(P.includes('    cargarRescate();\n'));
  assert.ok(P.includes("onclick=\"enviarRescate(this)\""));
  // La tabla de correos cuenta el rescate por su campaña.
  const i = P.search(/function\s+correosRuletaEmbudo\s*\(/);
  let prof = 0, fin = i;
  for (let k = P.indexOf('{', i); k < P.length; k++) { if (P[k] === '{') prof++; else if (P[k] === '}' && --prof === 0) { fin = k + 1; break; } }
  const ctx = vm.createContext({});
  vm.runInContext(P.slice(i, fin), ctx);
  const personas = [
    { fecha: '2026-12-03T18:00:00Z', email: 'a@ejemplo.cl', manual: true, campana: 'rescate', estado: 'usado', usadoEn: '2026-12-03T23:00:00Z' },
    { fecha: '2026-12-03T18:00:00Z', email: 'k@ejemplo.cl', manual: true, campana: 'rescate', estado: 'vigente' }
  ];
  const res = JSON.parse(vm.runInContext('JSON.stringify(correosRuletaEmbudo(' + JSON.stringify(personas) + ', {"2026-12-03":{"accion:correo-resc1":2,"accion:correo-resc2":1}}, [], 14, "2026-12-03"))', ctx));
  assert.deepStrictEqual(res.filas.find(x => x.id === 'resc').d, { enviados: 2, clics: 3, compras: 1 });
});

test('freno por Gmail: a Gmail no se le genera código ni correo (queda para otro día); a los demás sí', async () => {
  const enviados = [], codigos = [];
  const c = r.crearRescate({
    load: async () => null, save: async () => {},
    ruleta: { bajas: async () => [], generar: async (premio, o) => { codigos.push(o.email); return { codigo: 'R' + codigos.length, vence: new Date(AHORA + o.vigenciaMs).toISOString() }; } },
    enviar: async d => { enviados.push(d.email); return { ok: true }; },
    ahora: () => AHORA, esperar: async () => {},
    frenadoPara: correo => /@gmail\.com$/.test(correo)
  });
  const f = {
    personasRuleta: [
      { email: 'uno@gmail.com', fecha: '2026-11-28T15:00:00Z', estado: 'vencido', codigo: 'U1' },
      { email: 'dos@ejemplo.cl', fecha: '2026-11-27T15:00:00Z', estado: 'vencido', codigo: 'D1' }
    ],
    pedidos: [], intentos: [], correosCompradores: []
  };
  await c.iniciar(f);
  await new Promise(res => setImmediate(res));
  assert.deepStrictEqual(enviados, ['dos@ejemplo.cl']);
  assert.deepStrictEqual(codigos, ['dos@ejemplo.cl'], 'sin códigos que nadie va a recibir');
  const est = await c.estado();
  assert.strictEqual(est.frenados, 1);
  assert.match(est.motivo, /Gmail/);
  assert.strictEqual((await c.vistaPrevia(f)).total, 1, 'el de Gmail sigue en la lista para otro día');
});
