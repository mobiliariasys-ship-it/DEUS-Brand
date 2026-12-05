'use strict';
// Mientras Gmail vuelve de a poco después del freno (25 y 50 correos masivos
// por hora los dos primeros días), las tandas no se pierden ni se traban (5-dic-2026, antes de un día
// de ventas):
//  - el recordatorio a Gmail que ya no cabe en la hora espera su turno y la
//    vuelta sigue con los que no son de Gmail (antes el primero que chocaba con
//    el tope detenía a todos);
//  - el rescate no le genera código a quien espera, no lo cuenta como falla y
//    lo reintenta ese mismo día hasta las 21:00 (antes, tres de Gmail seguidos
//    detenían la vuelta diaria y quedaban códigos que nadie recibía);
//  - el carrito abandonado (uno por persona, si no sale se pierde) no espera la
//    vuelta de a poco, pero sí el freno.
// Los correos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const { crearCupo } = require('../services/cupo-correos');
const { crearRecordatorios } = require('../services/recordatorios');
const r = require('../services/rescate');
const email = require('../services/email');

const HORA = 3600000;
const ENV = ['RESEND_API_KEY', 'MAIL_TO', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'RESEND_LIMITE_DIA', 'FRENO_GMAIL', 'AVISOS_POR_GMAIL'];
const antes = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
test.after(() => { for (const k of ENV) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; } });

function almacen() {
  const mem = {};
  return {
    load: async (k, def) => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : def),
    save: async (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); }
  };
}
// Un cupo recién soltado del freno: el primer día, 25 por hora a Gmail.
async function cupoEnRampa(reloj) {
  delete process.env.FRENO_GMAIL;
  delete process.env.RESEND_LIMITE_DIA;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ahora: () => reloj.t });
  await cupo.ajustarFreno({ total: 76, sin: 75 });
  await cupo.ajustarFreno({ total: 20, sin: 2 });
  return { a, cupo };
}
// Hora de Chile (-03 en diciembre).
const chile = (dia, h, m = 0) => Date.parse('2026-12-' + String(dia).padStart(2, '0') + 'T00:00:00Z') + (h + 3) * HORA + m * 60000;

test('rampaLlena: dice cuándo ya salieron los de la hora, solo para Gmail; el carrito pasa igual y cuenta', async () => {
  const reloj = { t: chile(5, 12) };
  const { a, cupo } = await cupoEnRampa(reloj);
  assert.strictEqual(cupo.rampaLlena('alguien@gmail.com'), false);
  for (let i = 0; i < 24; i++) assert.ok((await cupo.puedeMarketing('alguien@gmail.com', true)).ok);
  assert.strictEqual(cupo.rampaLlena('alguien@gmail.com'), false, 'quedaba uno');
  assert.ok((await cupo.puedeMarketing('cliente@gmail.com', true, { sinRampa: true })).ok, 'el carrito sale');
  assert.strictEqual(cupo.rampaLlena('otro@gmail.com'), true, 'y cuenta en la hora');
  assert.strictEqual(cupo.rampaLlena('otro@hotmail.com'), false, 'a otros proveedores, sin tope');
  assert.strictEqual((await cupo.puedeMarketing('otro@gmail.com', true)).ok, false, 'un masivo más a Gmail espera');
  assert.ok((await cupo.puedeMarketing('otro2@gmail.com', true, { sinRampa: true })).ok, 'otro carrito sale aunque la hora esté llena');
  // Recién reiniciado (sin cargar), no frena a ciegas: carga y responde en la próxima consulta.
  await new Promise(res => setTimeout(res, 5));
  const tras = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ahora: () => reloj.t });
  assert.strictEqual(tras.rampaLlena('otro@gmail.com'), false);
  await new Promise(res => setTimeout(res, 5));
  assert.strictEqual(tras.rampaLlena('otro@gmail.com'), true);
  reloj.t += HORA + 1000;
  assert.strictEqual(cupo.rampaLlena('otro@gmail.com'), false, 'a la hora siguiente hay lugar');
});

test('carrito abandonado: no espera la vuelta de a poco a Gmail, pero sí el freno; masivo y carrito no se adelantan a las ventas', async () => {
  const reloj = { t: chile(5, 12) };
  const { cupo } = await cupoEnRampa(reloj);
  process.env.RESEND_API_KEY = 're_prueba';
  process.env.MAIL_TO = 'dueno.tienda@example.com';
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  const asuntos = [];
  email._probar({ cupo, espacio: 0, dormir: async () => {}, llamar: async subject => { asuntos.push(subject); return { ok: true, status: 200 }; } });
  for (let i = 0; i < 25; i++) assert.strictEqual(await email.enviarCorreo('Recordatorio ' + i, '<p>x</p>', null, 'uno@gmail.com', null, 'masivo'), true);
  assert.strictEqual(await email.enviarCorreo('Recordatorio 26', '<p>x</p>', null, 'uno@gmail.com', null, 'masivo'), false, 'el masivo 26 de la hora espera');
  assert.strictEqual(await email.enviarCorreo('Tu DEUS Band te está esperando', '<p>x</p>', null, 'dos@gmail.com', undefined, 'carrito'), true, 'el carrito sale');
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 0, 'el carrito no entra a la cola de ventas');
  // Con el freno puesto, el carrito a Gmail también espera.
  await cupo.ajustarFreno({ total: 40, sin: 30 });
  assert.strictEqual(await email.enviarCorreo('Tu DEUS Band te está esperando', '<p>x</p>', null, 'tres@gmail.com', undefined, 'carrito'), false);
  assert.strictEqual(await email.enviarCorreo('Tu DEUS Band te está esperando', '<p>x</p>', null, 'tres@hotmail.com', undefined, 'carrito'), true, 'a otros proveedores sale');
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 0);
  assert.ok(!asuntos.includes('Recordatorio 26'));
  email._probar({});
});

test('recordatorios: los de Gmail que esperan su turno no traban la vuelta ni gastan el tope por vuelta', async () => {
  const t = chile(5, 12);
  const pendientes = [];
  for (let i = 0; i < 35; i++) pendientes.push({ codigo: 'G' + i, email: 'g' + i + '@gmail.com', clave: 'g' + i + '@gmail.com', vence: t + HORA + i, vez: 1 });
  pendientes.push({ codigo: 'H1', email: 'h1@hotmail.com', clave: 'h1@hotmail.com', vence: t + 2 * HORA, vez: 1 });
  pendientes.push({ codigo: 'O1', email: 'o1@ejemplo.cl', clave: 'o1@ejemplo.cl', vence: t + 3 * HORA, vez: 1 });
  const preparados = [], enviados = [], marcados = [];
  const ruleta = {
    pendientesRecordatorio: async () => pendientes.slice(),
    recordatoriosHoy: async () => 0,
    prepararRecordatorio: async (codigo, vez) => { preparados.push(codigo); const p = pendientes.find(x => x.codigo === codigo); return { email: p.email, vez, codigos: [] }; },
    marcarRecordatorio: async (codigo, res) => { marcados.push(codigo + ':' + res); },
    falloRecordatorio: async () => {}
  };
  const rec = crearRecordatorios({
    ruleta, fuentes: async () => ({}), ahora: () => t, esperar: async () => {},
    enviar: async d => { enviados.push(d.email); return { ok: true, status: 200 }; },
    frenadoPara: correo => /@gmail\.com$/.test(correo)
  });
  const res = await rec.revisar();
  assert.deepStrictEqual(enviados, ['h1@hotmail.com', 'o1@ejemplo.cl'], 'los que no son de Gmail salen aunque haya 35 de Gmail delante');
  assert.deepStrictEqual(preparados, ['H1', 'O1'], 'a quien espera no se le mejora el premio todavía');
  assert.deepStrictEqual(marcados, ['H1:enviado', 'O1:enviado']);
  assert.strictEqual(res.enviados, 2);
});

test('rescate: quien espera a Gmail no recibe código ni cuenta como falla, y se reintenta ese día hasta las 21:00, solo él', async () => {
  let t = chile(5, 14, 5);
  let lleno = true;
  const enviados = [], codigos = [];
  const c = r.crearRescate({
    load: async () => null, save: async () => {},
    ruleta: { bajas: async () => [], generar: async (premio, o) => { codigos.push(o.email); return { codigo: 'R' + codigos.length, vence: new Date(t + o.vigenciaMs).toISOString() }; } },
    enviar: async d => { enviados.push(d.email + ':' + d.vez); return { ok: true }; },
    ahora: () => t, esperar: async () => {},
    frenadoPara: correo => lleno && /@gmail\.com$/.test(correo)
  });
  const f = { personasRuleta: [
    { email: 'uno@gmail.com', fecha: '2026-12-02T15:00:00Z', estado: 'vencido', codigo: 'U1' },
    { email: 'dos@gmail.com', fecha: '2026-12-02T16:00:00Z', estado: 'vencido', codigo: 'D1' },
    { email: 'tres@gmail.com', fecha: '2026-12-02T17:00:00Z', estado: 'vencido', codigo: 'T1' },
    { email: 'cuatro@gmail.com', fecha: '2026-12-02T18:00:00Z', estado: 'vencido', codigo: 'C1' },
    { email: 'cinco@ejemplo.cl', fecha: '2026-12-02T12:00:00Z', estado: 'vencido', codigo: 'X1' }
  ], pedidos: [], intentos: [], correosCompradores: [] };
  const vuelta = async () => { const r1 = await c.revisarDiario(f); await new Promise(res => setImmediate(res)); return r1; };

  assert.strictEqual(await vuelta(), true, 'la vuelta de las 14:00');
  assert.deepStrictEqual(enviados, ['cinco@ejemplo.cl:1'], 'cuatro de Gmail seguidos no detienen la vuelta');
  assert.deepStrictEqual(codigos, ['cinco@ejemplo.cl'], 'sin códigos que nadie recibe');
  let est = await c.estado();
  assert.strictEqual(est.estado, 'listo');
  assert.strictEqual(est.fallidos, 0, 'esperar no es fallar');
  assert.strictEqual(est.frenados, 4);
  assert.match(est.motivo, /hasta las 21:00/);

  t += 10 * 60000;
  assert.strictEqual(await vuelta(), false, 'si la hora sigue llena, no hay a quién mandar');

  // Gira alguien nuevo y se le vence: no entra en el reintento (sale en la vuelta de mañana).
  f.personasRuleta.push({ email: 'seis@ejemplo.cl', fecha: '2026-12-03T12:00:00Z', estado: 'vencido', codigo: 'S1' });
  lleno = false;
  t += 10 * 60000;
  assert.strictEqual(await vuelta(), true, 'hay lugar: se reintenta');
  assert.deepStrictEqual(enviados.slice(1).sort(), ['cuatro@gmail.com:1', 'dos@gmail.com:1', 'tres@gmail.com:1', 'uno@gmail.com:1']);
  t += 10 * 60000;
  assert.strictEqual(await vuelta(), false, 'ya no queda nadie esperando');
  assert.strictEqual((await c.vistaPrevia(f)).total, 1, 'solo el nuevo, para mañana');

  // Después de las 21:00 ya no se reintenta ese día.
  let t2 = chile(5, 14, 5), lleno2 = true;
  const env2 = [];
  const c2 = r.crearRescate({
    load: async () => null, save: async () => {},
    ruleta: { bajas: async () => [], generar: async (premio, o) => ({ codigo: 'Z', vence: new Date(t2 + o.vigenciaMs).toISOString() }) },
    enviar: async d => { env2.push(d.email); return { ok: true }; },
    ahora: () => t2, esperar: async () => {},
    frenadoPara: correo => lleno2 && /@gmail\.com$/.test(correo)
  });
  const f2 = { personasRuleta: [{ email: 'uno@gmail.com', fecha: '2026-12-02T15:00:00Z', estado: 'vencido', codigo: 'U1' }], pedidos: [], intentos: [], correosCompradores: [] };
  assert.strictEqual(await c2.revisarDiario(f2), true);
  await new Promise(res => setImmediate(res));
  lleno2 = false;
  t2 = chile(5, 21, 5);
  assert.strictEqual(await c2.revisarDiario(f2), false, 'a las 21:05 ya no');
  assert.deepStrictEqual(env2, []);
  t2 = chile(6, 14, 5);
  assert.strictEqual(await c2.revisarDiario(f2), true, 'al otro día, en la vuelta de las 14:00');
  await new Promise(res => setImmediate(res));
  assert.deepStrictEqual(env2, ['uno@gmail.com']);
});
