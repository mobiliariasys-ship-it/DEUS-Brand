'use strict';
// «¿Qué te faltó?» (pedido del dueño, 30-dic-2026: «sacarle más provecho a los correos… sin contar a los que nos hayan
// comprado»; «arma los dos»). Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const qf = require('../services/que-falto');
const email = require('../services/email');
const { RESPALDOS } = require('../services/correo');

const RAIZ = path.join(__dirname, '..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const AHORA = Date.parse('2026-12-30T15:00:00Z'); // miércoles a las 12:00 en Chile
const DIA = 86400000;
const hace = d => new Date(AHORA - d * DIA).toISOString();

// Una persona de la ruleta que no compró.
const persona = (n, extra = {}) => ({ email: `persona${n}@example.com`, fecha: hace(10 + n / 1000), estado: 'vencido', manual: false, ...extra });

function memoria(inicial = {}) {
  const datos = JSON.parse(JSON.stringify(inicial));
  return { datos, load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
}
function armar({ fuentes = {}, enviar, ahora = AHORA, bajas = [], propios = [], frenadoPara, enHorario, codigos } = {}) {
  const m = memoria(), salieron = [], reloj = { t: ahora }, hechos = codigos || [];
  const ruleta = {
    bajas: async () => bajas,
    generar: async (premio, o) => { const c = { codigo: 'DEUS10-' + String(hechos.length + 1).padStart(4, '0'), vence: reloj.t + o.vigenciaMs, premio, ...o }; hechos.push(c); return c; }
  };
  const s = qf.crear({
    load: m.load, save: m.save, ruleta, ahora: () => reloj.t, esperar: async () => {},
    enviar: enviar || (async d => { salieron.push(d); return { ok: true, status: 200 }; }),
    fuentes: async () => ({ personasRuleta: [], pedidos: [], intentos: [], correosCompradores: [], nombresCompradores: [], ...fuentes }),
    propios: () => propios, frenadoPara, enHorario
  });
  return { s, m, salieron, reloj, codigos: hechos };
}
const idDe = d => d.id;

test('no sale nada hasta que el dueño aprieta «Enviar»', async () => {
  const { s, salieron } = armar({ fuentes: { personasRuleta: [persona(1), persona(2)] } });
  for (let i = 0; i < 3; i++) assert.strictEqual((await s.revisar()).motivo, 'sin empezar');
  assert.strictEqual(salieron.length, 0);
  const v = await s.vistaPrevia({ personasRuleta: [persona(1), persona(2)] });
  assert.deepStrictEqual([v.inicio, v.listos, v.esperan, v.enviados], [null, 2, 0, 0]);
  await s.iniciar();
  await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email).sort(), ['persona1@example.com', 'persona2@example.com']);
});

test('a quién: sin compradores, bajas, el dueño, los correos de respaldo ni quien está pagando', async () => {
  const fuentes = {
    personasRuleta: [
      persona(1),
      persona(2, { estado: 'usado' }),                                   // compró con su premio
      persona(3), persona(4), persona(5),
      { email: 'manual@example.com', fecha: hace(10), estado: 'vencido', manual: true }, // código del panel, no dejó su correo
      { email: 'dueno@example.com', fecha: hace(10), estado: 'vencido', manual: false },
      { email: RESPALDOS[0], fecha: hace(10), estado: 'vencido', manual: false }
    ],
    correosCompradores: ['persona3@example.com'],                        // compró con otro medio
    pedidos: [{ status: 'pending', created_at: new Date(AHORA - 20 * 60000).toISOString(), customer: { email: 'persona4@example.com', name: 'X' } }] // pagando ahora
  };
  const { s, salieron } = armar({ fuentes, bajas: ['persona5@example.com'], propios: ['Dueno@Example.com'] });
  await s.iniciar(); await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email), ['persona1@example.com']);
});

test('quien dejó su correo hace menos de 4 días o tiene un premio vigente espera (le están llegando el premio, los recordatorios y el rescate)', async () => {
  const fuentes = { personasRuleta: [persona(1, { fecha: hace(3.9) }), persona(2, { estado: 'vigente' }), persona(3, { fecha: hace(4.1) })] };
  const { s, salieron, reloj } = armar({ fuentes });
  await s.iniciar(); await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email), ['persona3@example.com']);
  const v = await s.vistaPrevia(fuentes);
  assert.deepStrictEqual([v.listos, v.esperan], [0, 2]);
  // Pasan los días: le llega al que cumplió 4 días; el del premio vigente, cuando vence.
  reloj.t += DIA;
  await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email), ['persona3@example.com', 'persona1@example.com']);
  assert.strictEqual((await s.estado()).terminado, null, 'todavía queda uno esperando');
});

test('la lista queda fija al apretar «Enviar»: quien deja su correo después no lo recibe', async () => {
  const lista = [persona(1)];
  const { s, salieron, reloj } = armar({ fuentes: { get personasRuleta() { return lista; } } });
  await s.iniciar();
  lista.push(persona(2, { fecha: new Date(AHORA + 60000).toISOString() }));
  reloj.t += 5 * DIA;
  await s.revisar(); await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email), ['persona1@example.com']);
  assert.ok((await s.estado()).terminado, 'terminó: no quedan');
});

test('de a 20 por vuelta, 500 el primer día y después 1.000, los más nuevos primero; una vez por persona', async () => {
  const gente = Array.from({ length: 1700 }, (_, i) => persona(i + 1));
  const { s, salieron, reloj } = armar({ fuentes: { personasRuleta: gente } });
  await s.iniciar();
  let vueltas = 0;
  while ((await s.revisar()).enviados) vueltas++;
  assert.strictEqual(salieron.length, 500);
  assert.strictEqual(vueltas, 25, 'de a 20');
  assert.strictEqual(salieron[0].email, 'persona1@example.com', 'el más nuevo primero');
  assert.strictEqual((await s.revisar()).motivo, 'listo el tope de hoy');
  reloj.t += DIA;
  while ((await s.revisar()).enviados) { /* el segundo día */ }
  assert.strictEqual(salieron.length, 1500);
  reloj.t += DIA;
  while ((await s.revisar()).enviados) { /* el tercero */ }
  assert.strictEqual(salieron.length, 1700);
  assert.strictEqual(new Set(salieron.map(d => d.email)).size, 1700, 'nadie dos veces');
  assert.strictEqual(new Set(salieron.map(idDe)).size, 1700, 'cada uno con su número');
  assert.ok(salieron.every(d => /^[A-Za-z0-9_-]{12}$/.test(d.id) && !d.id.includes('@')));
  assert.ok((await s.estado()).terminado);
});

test('solo de 9:00 a 22:00, y en pausa no sale', async () => {
  let abierto = false;
  const { s, salieron } = armar({ fuentes: { personasRuleta: [persona(1), persona(2)] }, enHorario: () => abierto });
  await s.iniciar();
  assert.strictEqual((await s.revisar()).motivo, 'fuera de horario');
  abierto = true;
  await s.pausar(true);
  assert.strictEqual((await s.revisar()).motivo, 'en pausa');
  assert.strictEqual(salieron.length, 0);
  await s.pausar(false);
  await s.revisar();
  assert.strictEqual(salieron.length, 2);
});

test('si Gmail está reteniendo los correos de la tienda, los de Gmail esperan su turno', async () => {
  const fuentes = { personasRuleta: [persona(1, { email: 'ana@gmail.com' }), persona(2)] };
  let frenado = true;
  const { s, salieron } = armar({ fuentes, frenadoPara: e => frenado && /@gmail\.com$/.test(e) });
  await s.iniciar();
  const r = await s.revisar();
  assert.deepStrictEqual([r.enviados, r.frenados], [1, 1]);
  assert.strictEqual((await s.estado()).terminado, null, 'el de Gmail sigue en la lista');
  frenado = false;
  await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email), ['persona2@example.com', 'ana@gmail.com']);
});

test('cada correo queda anotado antes de salir (si el servidor se reinicia, a nadie le llega dos veces)', async () => {
  let m;
  const r = armar({
    fuentes: { personasRuleta: [persona(1)] },
    enviar: async d => { assert.strictEqual(m.datos['que-falto.json'].enviados['persona1@example.com'].i, d.id, 'ya guardado'); return { ok: true }; }
  });
  m = r.m;
  await r.s.iniciar(); await r.s.revisar();
  assert.strictEqual(r.m.datos['que-falto.json'].dias['2026-12-30'], 1);
});

test('sin cupo en Resend para y sigue en la próxima vuelta; uno que falla 3 veces se deja', async () => {
  let cuota = true;
  const salieron = [];
  const { s } = armar({
    fuentes: { personasRuleta: [persona(1), persona(2, { email: 'mala@example.com' }), persona(3)] },
    enviar: async d => {
      if (cuota) return { ok: false, status: 429, cuerpo: 'daily_quota_exceeded' };
      if (d.email === 'mala@example.com') return { ok: false, status: 422, cuerpo: 'invalid' };
      salieron.push(d.email); return { ok: true };
    }
  });
  await s.iniciar();
  const r = await s.revisar();
  assert.strictEqual(r.enviados, 0);
  assert.match(r.motivo, /cupo/);
  assert.strictEqual((await s.estado()).enviados, 0, 'los que no salieron no quedan como enviados');
  cuota = false;
  for (let i = 0; i < 4; i++) await s.revisar();
  assert.deepStrictEqual(salieron.sort(), ['persona1@example.com', 'persona3@example.com']);
  const e = await s.estado();
  assert.strictEqual(e.enviados, 2);
  assert.ok(e.terminado, 'al que falla 3 veces no se le insiste más');
});

test('la respuesta: crea su 10% por 48 h una sola vez, se puede cambiar y escribir; nunca devuelve su correo', async () => {
  const { s, salieron, codigos } = armar({ fuentes: { personasRuleta: [persona(1)] } });
  await s.iniciar(); await s.revisar();
  const id = salieron[0].id;
  const [a, b] = await Promise.all([s.responder({ i: id, r: 'precio' }), s.responder({ i: id, r: 'precio' })]); // doble toque
  assert.strictEqual(codigos.length, 1, 'un solo código');
  assert.deepStrictEqual([a.codigo, b.codigo], [codigos[0].codigo, codigos[0].codigo]);
  assert.deepStrictEqual([codigos[0].premio, codigos[0].email, codigos[0].vigenciaMs, codigos[0].campana], ['p10', 'persona1@example.com', 48 * 3600 * 1000, 'que-falto']);
  assert.strictEqual(a.vence, new Date(AHORA + 48 * 3600 * 1000).toISOString());
  assert.ok(!JSON.stringify(a).includes('@'));
  const c = await s.responder({ i: id, r: 'envio' });
  assert.strictEqual(c.r, 'envio');
  await s.responder({ i: id, texto: '  no sé si me llega   a Puerto Williams ' });
  const e = await s.estado({ textos: 5 });
  assert.deepStrictEqual([e.respondieron, e.porRespuesta.envio, e.porRespuesta.precio, e.cambiaron, e.escribieron, e.codigos], [1, 1, 0, 1, 1, 1]);
  assert.deepStrictEqual(e.textos.map(t => [t.r, t.texto]), [['envio', 'no sé si me llega a Puerto Williams']]);
  assert.ok(!JSON.stringify(e).includes('@'), 'solo cuentas y lo que escribió, sin su correo');
  assert.strictEqual(codigos.length, 1, 'cambiar la respuesta no crea otro código');
});

test('la respuesta: links rotos, respuestas inventadas y la prueba del dueño', async () => {
  const { s, salieron, codigos } = armar({ fuentes: { personasRuleta: [persona(1)] } });
  await s.iniciar(); await s.revisar();
  const id = salieron[0].id;
  assert.strictEqual(await s.responder({ i: 'noexiste1234', r: 'precio' }), null);
  assert.strictEqual(await s.responder({ i: '', r: 'precio' }), null);
  await assert.rejects(s.responder({ i: id, r: 'gratis' }), qf.ErrorFalto);
  await assert.rejects(s.responder({ i: id, r: '__proto__' }), qf.ErrorFalto);
  await assert.rejects(s.responder({ i: id }), qf.ErrorFalto, 'sin tocar nada no hay código');
  assert.strictEqual(codigos.length, 0);
  const p = await s.responder({ i: 'prueba-abcdef1234', r: 'sirve' });
  assert.deepStrictEqual([p.ok, p.prueba, p.codigo, p.r], [true, true, null, 'sirve']);
  assert.strictEqual(codigos.length, 0, 'la prueba no crea códigos');
  const largo = await s.responder({ i: id, r: 'otra', texto: 'x'.repeat(5000) });
  assert.ok(largo.ok);
  assert.strictEqual((await s.estado({ textos: 1 })).textos[0].texto.length, 500);
});

test('la prueba al dueño le llega solo a él, con un número de prueba', async () => {
  const { s, salieron } = armar({ fuentes: { personasRuleta: [persona(1)] } });
  await s.prueba('dueno@example.com');
  assert.strictEqual(salieron.length, 1);
  assert.strictEqual(salieron[0].email, 'dueno@example.com');
  assert.ok(salieron[0].prueba);
  assert.match(salieron[0].id, /^prueba-[A-Za-z0-9_-]{10}$/);
  assert.strictEqual((await s.estado()).enviados, 0, 'no cuenta ni empieza nada');
  assert.strictEqual((await s.estado()).inicio, null);
});

test('el correo: asunto corto con el gancho al principio, seis respuestas de un toque y la baja', () => {
  const visibles = [...email.ASUNTO_QUE_FALTO].length;
  assert.ok(visibles <= 40, 'el asunto se lee entero en la notificación: ' + visibles);
  assert.match(email.ASUNTO_QUE_FALTO, /^\p{Extended_Pictographic}/u, 'emoji al principio');
  assert.ok(!email.PREVIA_QUE_FALTO.includes('¿Qué te faltó?'), 'la vista previa no repite el asunto');
  const h = email.htmlQueFalto({ email: 'persona1@example.com', id: 'abcDEF123_-x' });
  const links = [...h.matchAll(/href="([^"]*opinion\.html#[^"]*)"/g)].map(m => m[1]);
  assert.deepStrictEqual(links.map(l => new URLSearchParams(l.split('#')[1]).get('r')), qf.ORDEN);
  assert.ok(links.every(l => l.startsWith('https://deusbrand.cl/opinion.html#i=abcDEF123_-x&r=')), 'la respuesta va después del #');
  for (const t of Object.values(qf.RESPUESTAS)) assert.ok(h.includes(t), t);
  assert.match(h, /10%/);
  assert.match(h, /48 horas/);
  assert.match(h, /baja/i, 'lleva cómo darse de baja');
  assert.ok(!h.includes('persona1@example.com') || /baja/.test(h), 'el correo solo aparece en el link de baja');
  assert.ok(!/3 DEUS Band|sorteo/i.test(h), 'no habla del sorteo de enero (ensuciaría la prueba «triple»)');
});

test('la página de gracias: sin píxeles ni buscadores, responde por POST y solo promete lo que la tienda cumple', () => {
  const h = leer('opinion.html'), js = leer('opinion.js');
  assert.match(h, /<meta name="robots" content="noindex, nofollow">/);
  for (const t of [h, js]) assert.ok(!/fbq|gtag|googletagmanager|tiktok|clarity|hotjar/i.test(t), 'sin píxeles');
  assert.match(js, /fetch\('\/ruleta\/opinion'/);
  assert.match(js, /location\.hash/);
  assert.match(js, /\/\?premio=' \+ encodeURIComponent\(j\.codigo\) \+ '&c=falto'/);
  assert.match(js, /10 días para probarla/);
  assert.match(js, /envío gratis a todo Chile/i);
  assert.match(js, /3 cuotas sin interés/);
  assert.ok(!/sorteo|3 DEUS Band/i.test(h + js), 'no habla del sorteo de enero');
  // El link de «Usar mi 10%» se cuenta en la tienda.
  assert.match(leer('index.html'), /\/\^\(premio\|premio2\|rec1\|rec2\|promo\|resc1\|resc2\|falto\)\$\//);
});

test('el servidor: la respuesta tiene freno por IP, «Enviar» pide la clave del panel y las vueltas solo en producción', () => {
  const srv = leer('server.js');
  assert.match(srv, /const opinionIp = limitador\(30, DIEZ_MIN\);\napp\.post\('\/ruleta\/opinion'/);
  for (const r of ['enviar', 'prueba', 'pausa']) {
    const i = srv.indexOf(`app.post('/admin/correos-todos/${r}'`);
    assert.ok(i > 0, r);
    assert.match(srv.slice(i, i + 200), /clavePanelOk\(req, res\)/, r);
  }
  assert.match(srv, /if \(IS_PROD\) queFalto_\.iniciarVueltas\(queFalto\);/);
  // La de métricas, solo cuentas: sin los textos.
  const i = srv.indexOf("app.get('/admin/metricas/correos-todos'");
  assert.match(srv.slice(i, i + 200), /correosATodos\(\)\)/);
});

test('rápido con miles: 5.000 personas y 800 pedidos', async () => {
  const gente = Array.from({ length: 5000 }, (_, i) => persona(i + 1, { email: `p${i}@${i % 3 ? 'gmail.com' : 'example.com'}` }));
  const pedidos = Array.from({ length: 800 }, (_, i) => ({ status: i % 2 ? 'paid' : 'pending', created_at: hace(20), customer: { email: `p${i * 5}@gmail.com`, name: 'Ana Pérez ' + i } }));
  const correosCompradores = Array.from({ length: 800 }, (_, i) => `p${i * 3}@gmail.com`);
  const { s } = armar({ fuentes: { personasRuleta: gente, pedidos, correosCompradores } });
  const m0 = process.memoryUsage().heapUsed, t0 = process.hrtime.bigint();
  await s.iniciar();
  for (let i = 0; i < 10; i++) await s.revisar();
  const v = await s.vistaPrevia({ personasRuleta: gente, pedidos, correosCompradores });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6, mb = (process.memoryUsage().heapUsed - m0) / 1048576;
  assert.strictEqual(v.enviados, 200);
  assert.ok(v.listos > 3000, 'quedan: ' + v.listos);
  assert.ok(ms < 3000, 'tardó ' + Math.round(ms) + ' ms');
  assert.ok(mb < 150, 'usó ' + Math.round(mb) + ' MB');
});
