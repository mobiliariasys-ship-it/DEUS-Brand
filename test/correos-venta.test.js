// Correos de venta primero (pedido del dueño, 4-dic-2026: "reserva correos
// para los pagos y envíos de confirmación de compra"). Ver services/email.js
// y services/cupo-correos.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const email = require('../services/email');
const { crearCupo, DIA } = require('../services/cupo-correos');

const ENV = ['RESEND_API_KEY', 'MAIL_TO', 'MAIL_FROM', 'MAIL_FROM_MARKETING', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'RESEND_LIMITE_DIA', 'FRENO_GMAIL', 'AVISOS_POR_GMAIL'];
const antes = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
test.after(() => { for (const k of ENV) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; } });

function almacen() {
  const mem = {};
  return {
    load: async (k, f) => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : f),
    save: async (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); },
    mem
  };
}
function preparar({ ahora } = {}) {
  process.env.RESEND_API_KEY = 're_prueba';
  process.env.MAIL_TO = 'dueno.tienda@example.com';
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.RESEND_LIMITE_DIA;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ...(ahora ? { ahora } : {}) });
  return { a, cupo };
}

test('un correo de venta se reintenta al momento si Resend responde 429 por ritmo; el marketing no', async () => {
  const { cupo } = preparar();
  const llamadas = [];
  let respuestas = [
    { ok: false, status: 429, cuerpo: '{"name":"rate_limit_exceeded","message":"Too many requests"}' },
    { ok: true, status: 200, cuerpo: '', id: 'e1' }
  ];
  email._probar({ cupo, espacio: 0, dormir: async () => {}, llamar: async (...a) => { llamadas.push(a[0]); return respuestas.shift() || { ok: true, status: 200 }; } });
  assert.strictEqual(await email.enviarCorreo('✅ Pago confirmado DEUS Band', '<p>x</p>'), true);
  assert.strictEqual(llamadas.length, 2, 'el segundo intento salió');

  llamadas.length = 0;
  respuestas = [{ ok: false, status: 429, cuerpo: 'Too many requests' }];
  assert.strictEqual(await email.enviarCorreo('🎁 Tu premio', '<p>x</p>', null, 'cliente@example.com', null, 'marketing'), false);
  assert.strictEqual(llamadas.length, 1, 'el marketing no se reintenta');
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 0, 'ni entra a la cola de ventas');
});

test('un correo de venta que no sale queda en cola, avisa al dueño y llega después con "Atrasado"', async () => {
  const { cupo } = preparar();
  let modo = 'falla';
  const asuntos = [];
  email._probar({ cupo, espacio: 0, dormir: async () => {}, llamar: async subject => { asuntos.push(subject); return modo === 'falla' ? { ok: false, status: 503, cuerpo: 'Service Unavailable' } : { ok: true, status: 200 }; } });
  const avisos = [];
  email.alFallarVenta(i => avisos.push(i));
  assert.strictEqual(await email.enviarCorreo('✅ Pago confirmado DEUS Band — prueba', '<p>x</p>'), false);
  assert.strictEqual(asuntos.length, 4, 'un intento y tres reintentos al momento');
  assert.strictEqual(avisos.length, 1);
  assert.strictEqual(avisos[0].alDueno, true);
  assert.strictEqual(avisos[0].status, 503);
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 1);

  modo = 'ok';
  asuntos.length = 0;
  assert.deepStrictEqual(await email.reintentarCola(), { enviados: 1, pendientes: 0 });
  assert.match(asuntos[0], /^⏰ Atrasado · ✅ Pago confirmado/);
});

test('los correos al cliente que se reintentan llegan con su asunto de siempre', async () => {
  const { cupo } = preparar();
  let modo = 'falla';
  const asuntos = [];
  email._probar({ cupo, espacio: 0, dormir: async () => {}, llamar: async subject => { asuntos.push(subject); return modo === 'falla' ? { ok: false, status: 0, cuerpo: 'timeout' } : { ok: true, status: 200 }; } });
  assert.strictEqual(await email.enviarCorreo('✅ Recibimos tu compra — DEUS Band', '<p>x</p>', null, 'cliente@example.com'), false);
  modo = 'ok';
  asuntos.length = 0;
  await email.reintentarCola();
  assert.strictEqual(asuntos[0], '✅ Recibimos tu compra — DEUS Band');
});

test('sin RESEND_LIMITE_DIA (plan Pro) el marketing no tiene tope diario', async () => {
  const { cupo } = preparar();
  for (let i = 0; i < 300; i++) await cupo.registrar('marketing', { ok: true, status: 200 });
  assert.ok((await cupo.puedeMarketing()).ok);
  assert.strictEqual((await cupo.resumen()).limiteDia, 'sin tope diario');
});

test('con tope diario, el marketing deja libre la reserva de las ventas y vuelve al día siguiente', async () => {
  let t = 1e12;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, ahora: () => t, limite: () => 100, reserva: () => 25, esperaGuardar: 0 });
  for (let i = 0; i < 75; i++) {
    assert.ok((await cupo.puedeMarketing()).ok, 'envío ' + (i + 1));
    await cupo.registrar('marketing', { ok: true, status: 200 });
  }
  const no = await cupo.puedeMarketing();
  assert.ok(!no.ok);
  assert.match(no.motivo, /quota/, 'los envíos en tanda lo leen como "sin cupo" y siguen en su próxima vuelta');
  await cupo.registrar('venta', { ok: true, status: 200 });
  const r = await cupo.resumen();
  assert.deepStrictEqual([r.ultimas24h.ventas, r.ultimas24h.marketing, r.ultimas24h.marketingRetenido, r.cupoMarketingLibre], [1, 75, 1, 0]);
  t += DIA;
  assert.ok((await cupo.puedeMarketing()).ok);
});

test('si Resend se queda sin cupo, el marketing espera 30 minutos y queda anotado el porqué', async () => {
  let t = 1e12;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, ahora: () => t, esperaGuardar: 0 });
  await cupo.registrar('venta', { ok: false, status: 429, cuerpo: '{"name":"daily_quota_exceeded","message":"You have reached your daily email sending quota."}' });
  assert.ok(!(await cupo.puedeMarketing()).ok);
  const r = await cupo.resumen();
  assert.strictEqual(r.resendSinCupoAhora, true);
  assert.strictEqual(r.ultimoError.nombre, 'daily_quota_exceeded');
  assert.strictEqual(r.ultimosCorreosDeVenta[0].ok, false);
  t += 31 * 60 * 1000;
  assert.ok((await cupo.puedeMarketing()).ok);
});

test('la cola para si Resend sigue sin cupo, borra lo de más de 3 días y no pasa de 60', async () => {
  let t = 1e12;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, ahora: () => t, esperaGuardar: 0 });
  for (let i = 0; i < 3; i++) await cupo.encolar({ subject: 'Pedido ' + i, html: '<p>x</p>' });
  let llamadas = 0;
  const r = await cupo.reintentar(async () => { llamadas++; return { ok: false, status: 429, cuerpo: 'monthly_quota_exceeded' }; }, { pausa: 0 });
  assert.strictEqual(llamadas, 1, 'no insiste con los demás');
  assert.strictEqual(r.pendientes, 3);
  t += 3 * DIA + 1;
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 0);
  for (let i = 0; i < 65; i++) await cupo.encolar({ subject: 'P' + i, html: '<p>x</p>' });
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 60);
  // fotos pesadas de una reseña: se guarda sin ellas
  await cupo.encolar({ subject: 'Reseña', html: '<p>x</p>', attachments: [{ content: 'a'.repeat(1100000) }] });
  const ult = cupo._estado().cola.slice(-1)[0];
  assert.strictEqual(ult.attachments, null);
  assert.match(ult.html, /no se reenviaron/);
});

function dnsFalso(registros) {
  const buscar = tipo => async nombre => {
    const v = registros[tipo + ' ' + nombre];
    if (v === undefined) throw Object.assign(new Error('ENOTFOUND ' + nombre), { code: 'ENOTFOUND' });
    return v;
  };
  return { resolveTxt: buscar('TXT'), resolveMx: buscar('MX'), resolveNs: buscar('NS'), resolveCname: buscar('CNAME') };
}
const NS_OK = { 'NS deusbrand.cl': ['ana.ns.cloudflare.com', 'bob.ns.cloudflare.com'] };

test('/admin/metricas/correos: sin correos de clientes, el aviso del dueño tapado y lo que de verdad hay en el DNS', async () => {
  const { cupo } = preparar();
  process.env.MAIL_FROM = 'DEUS Band <wellness@deusbrand.cl>';
  await cupo.registrar('venta', { ok: false, status: 422, cuerpo: '{"name":"validation_error","message":"Invalid `to` field: cliente.real@gmail.com"}' });
  email._probar({
    cupo, espacio: 0,
    get: async ruta => ruta === '/domains'
      ? { ok: true, status: 200, json: { data: [{ id: 'd1', name: 'deusbrand.cl', status: 'verified', region: 'sa-east-1' }] } }
      : { ok: true, status: 200, json: { status: 'verified', records: [
        { record: 'DKIM', type: 'TXT', name: 'resend._domainkey', status: 'failed', value: 'p=MIGfMA0GCSqGSIb3' },
        { record: 'SPF', type: 'MX', name: 'send', status: 'verified', value: 'feedback-smtp.sa-east-1.amazonses.com', priority: 10 },
        { record: 'SPF', type: 'TXT', name: 'send', status: 'verified', value: '"v=spf1 include:amazonses.com ~all"' },
        { record: 'Receiving', type: 'MX', name: '@', status: 'not_started', value: 'inbound-smtp.sa-east-1.amazonaws.com' }
      ] } },
    dns: dnsFalso({
      ...NS_OK,
      // la firma DKIM se perdió en el cambio de DNS
      'MX send.deusbrand.cl': [{ exchange: 'feedback-smtp.sa-east-1.amazonses.com', priority: 10 }],
      'TXT send.deusbrand.cl': [['v=spf1 include:amazonses.com ', 'include:_spf.google.com ~all']],
      'MX deusbrand.cl': [{ exchange: 'mx.zoho.com', priority: 10 }],
      'TXT _dmarc.deusbrand.cl': [['v=DMARC1; p=none; rua=mailto:reportes@example.com']]
    })
  });
  const s = await email.saludCorreos();
  const txt = JSON.stringify(s);
  assert.ok(!/cliente\.real|@gmail|reportes@|mailto/.test(txt), 'sin correos de nadie');
  assert.match(txt, /\[correo\]/);
  assert.ok(!txt.includes('p=MIG'), 'sin el valor de los registros');
  assert.strictEqual(s.avisosAlDueno, 'due***@example.com');
  assert.strictEqual(s.remitente, 'deusbrand.cl');
  assert.strictEqual(s.dominio.estado, 'verified');
  assert.deepStrictEqual(s.dominio.registros[0], { registro: 'DKIM', tipo: 'TXT', nombre: 'resend._domainkey', estado: 'failed', enDns: 'falta' });
  assert.deepStrictEqual(s.dominio.registros.map(r => r.enDns), ['falta', 'coincide', 'coincide', 'distinto'], 'el SPF con otros include igual sirve');
  assert.strictEqual(s.dominio.dmarc, 'p=none');
  assert.deepStrictEqual(s.dominio.servidoresDns, ['ana.ns.cloudflare.com', 'bob.ns.cloudflare.com']);
  const dns = s.diagnostico.filter(d => /en el DNS/.test(d));
  assert.strictEqual(dns.length, 1, 'el MX para recibir correo es opcional: no se reclama');
  assert.match(dns[0], /^Falta en el DNS el registro DKIM TXT resend\._domainkey/);
  assert.match(dns[0], /Cloudflare/);
});

test('/admin/metricas/correos dice si los correos de venta llegaron (Sent no es Delivered), sin ids ni correos', async () => {
  const hace20 = () => Date.now() - 20 * 60 * 1000;
  const { cupo } = preparar({ ahora: hace20 });
  process.env.MAIL_FROM = 'DEUS Band <wellness@deusbrand.cl>';
  await cupo.registrar('venta', { ok: true, status: 200, id: 'e-dueno-1' }, { alDueno: true });
  await cupo.registrar('venta', { ok: true, status: 200, id: 'e-cli-1' }, { alDueno: false });
  await cupo.registrar('venta', { ok: true, status: 200, id: 'e-dueno-2' }, { alDueno: true });
  const pedidas = [];
  const ultimo = { 'e-dueno-1': 'sent', 'e-cli-1': 'delivered', 'e-dueno-2': 'delivery_delayed' };
  email._probar({
    cupo, espacio: 0,
    get: async ruta => {
      pedidas.push(ruta);
      const id = ruta.split('/emails/')[1];
      if (id) return { ok: true, status: 200, json: { id, last_event: ultimo[id] } };
      return { ok: false, status: 401, json: { name: 'restricted_api_key' } };
    },
    dns: dnsFalso({
      ...NS_OK,
      'TXT resend._domainkey.deusbrand.cl': [['p=MIGfMA0GCSqGSIb3']],
      'MX send.deusbrand.cl': [{ exchange: 'feedback-smtp.us-east-1.amazonses.com', priority: 10 }],
      'TXT send.deusbrand.cl': [['v=spf1 include:amazonses.com ~all']]
    })
  });
  const s = await email.saludCorreos();
  const txt = JSON.stringify(s);
  assert.ok(!/e-dueno|e-cli/.test(txt), 'sin los ids de Resend');
  assert.deepStrictEqual(s.ultimosCorreosDeVenta.map(v => [v.entrega, v.dueno]), [['delivery_delayed', true], ['delivered', false], ['sent', true]]);
  assert.ok(s.diagnostico.some(d => d.startsWith('2 de los últimos 3 correos de venta llevan más de 10 minutos sin entregarse (2 al dueño)')), s.diagnostico.join(' | '));
  assert.match(s.dominio.nota, /solo permite enviar/);
  assert.deepStrictEqual(s.dominio.registros.map(r => [r.registro, r.tipo, r.nombre, r.enDns]), [
    ['DKIM', 'TXT', 'resend._domainkey', 'coincide'], ['SPF', 'MX', 'send', 'coincide'], ['SPF', 'TXT', 'send', 'coincide']
  ], 'con una clave que solo envía, revisa los registros de siempre de Resend');
  assert.ok(!s.diagnostico.some(d => /en el DNS/.test(d)));

  await email.saludCorreos();
  assert.strictEqual(pedidas.filter(r => r.startsWith('/emails/')).length, 3, 'no vuelve a preguntar lo entregado ni lo recién revisado');
  assert.strictEqual(pedidas.filter(r => r === '/domains').length, 1, 'el dominio se revisa cada 10 minutos');
});

test('si la clave de Resend no deja ver el estado de cada correo, lo dice', async () => {
  const { cupo } = preparar();
  await cupo.registrar('venta', { ok: true, status: 200, id: 'e1' }, { alDueno: true });
  email._probar({ cupo, espacio: 0, get: async () => ({ ok: false, status: 401, json: null }), dns: dnsFalso(NS_OK) });
  const s = await email.saludCorreos();
  assert.ok(s.diagnostico.some(d => /solo permite enviar: el estado de cada correo/.test(d)));
  assert.strictEqual(s.ultimosCorreosDeVenta[0].entrega, undefined);
  assert.strictEqual(s.ultimosCorreosDeVenta[0].dueno, true);
});

test('el panorama de los últimos 100 correos muestra si Gmail los retiene, sin correos ni asuntos', async () => {
  const { cupo } = preparar();
  process.env.MAIL_FROM = 'DEUS Band <wellness@deusbrand.cl>';
  const hace = min => new Date(Date.now() - min * 60000).toISOString().replace('T', ' ').replace('Z', '+00');
  const correos = [
    ...Array.from({ length: 4 }, (_, i) => ({ to: ['cliente' + i + '@gmail.com'], subject: '🎁 Ganaste en la ruleta, Ana', last_event: 'sent', created_at: hace(30 + i) })),
    { to: ['dueno.tienda@example.com'], subject: '🛒 Nuevo pedido de Ana Pérez', last_event: 'sent', created_at: hace(40) },
    { to: ['dueno.tienda@example.com'], subject: '✅ Pago confirmado', last_event: 'delivery_delayed', created_at: hace(35) },
    { to: ['otra@gmail.com'], subject: 'x', last_event: 'delivered', created_at: hace(50) },
    ...Array.from({ length: 3 }, (_, i) => ({ to: ['c' + i + '@hotmail.com'], subject: 'x', last_event: 'delivered', created_at: hace(20) }))
  ];
  email._probar({
    cupo, espacio: 0,
    get: async ruta => ruta === '/emails?limit=100' ? { ok: true, status: 200, json: { object: 'list', data: correos } } : { ok: false, status: 404, json: null },
    dns: dnsFalso({ ...NS_OK, 'TXT resend._domainkey.deusbrand.cl': [['p=x']], 'MX send.deusbrand.cl': [{ exchange: 'feedback-smtp.sa-east-1.amazonses.com' }], 'TXT send.deusbrand.cl': [['v=spf1 include:amazonses.com ~all']] })
  });
  process.env.MAIL_TO = 'dueno.tienda@example.com';
  const s = await email.saludCorreos();
  const txt = JSON.stringify(s);
  assert.ok(!/cliente0|otra@|hotmail\.com|Ana|Nuevo pedido/.test(txt), 'solo cuentas');
  assert.strictEqual(s.panorama.revisados, 10);
  assert.deepStrictEqual(s.panorama.porProveedor, { gmail: { sent: 4, delivered: 1 }, otros: { sent: 1, delivery_delayed: 1 }, microsoft: { delivered: 3 } });
  assert.deepStrictEqual(s.panorama.alDueno, { sent: 1, delivery_delayed: 1 });
  assert.ok(s.panorama.sinEntregarMasAntiguo);
  assert.ok(s.diagnostico.some(d => /^De los últimos 5 correos a Gmail, 4 siguen sin entregarse/.test(d) && /Gmail los está reteniendo/.test(d)), s.diagnostico.join(' | '));
  assert.ok(!s.diagnostico.some(d => /microsoft/i.test(d)), 'a Microsoft sí llegan');
  assert.ok(s.diagnostico.some(d => d.startsWith('Al dueño: 2 correo(s) sin entregar y 0 entregado(s)')));
  assert.ok(s.diagnostico.some(d => /Falta el registro DMARC/.test(d) && /v=DMARC1; p=none;/.test(d)), 'sin DMARC, dice cómo agregarlo');
});

test('con MAIL_FROM_MARKETING, la ruleta y las promos salen de otro remitente y las ventas del de siempre', async () => {
  const { cupo } = preparar();
  process.env.MAIL_FROM_MARKETING = 'DEUS Band <ruleta@novedades.deusbrand.cl>';
  const desde = [];
  email._probar({ cupo, espacio: 0, dormir: async () => {}, llamar: async (...a) => { desde.push(a[5]); return { ok: true, status: 200, id: 'x' }; } });
  try {
    await email.enviarCorreo('🎁 Premio', '<p>x</p>', null, 'cliente@example.com', null, 'marketing');
    await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>');
  } finally { delete process.env.MAIL_FROM_MARKETING; }
  assert.deepStrictEqual(desde, ['DEUS Band <ruleta@novedades.deusbrand.cl>', undefined]);
  const src = fs.readFileSync(path.join(RAIZ, 'services', 'email.js'), 'utf8');
  assert.match(src, /from: from \|\| process\.env\.MAIL_FROM \|\|/);
});

test('freno por Gmail: se pone si Gmail retiene la mitad o más, frena solo el marketing masivo a Gmail y se suelta solo', async () => {
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0 });
  assert.strictEqual((await cupo.ajustarFreno({ total: 8, sin: 8 })).activo, false, 'con poca muestra, nada');
  assert.strictEqual((await cupo.ajustarFreno({ total: 20, sin: 8 })).activo, false, 'un 40 % no lo pone');
  let f = await cupo.ajustarFreno({ total: 91, sin: 80 });
  assert.deepStrictEqual([f.activo, f.cambio], [true, true]);
  const no = await cupo.puedeMarketing('alguien@gmail.com', true);
  assert.ok(!no.ok);
  assert.match(no.motivo, /Gmail está reteniendo/);
  assert.match(no.motivo, /quota/, 'las tandas lo leen como "sin cupo" y siguen en su próxima vuelta');
  assert.ok((await cupo.puedeMarketing('alguien@hotmail.com', true)).ok, 'a Microsoft sí llega: sale');
  assert.ok((await cupo.puedeMarketing('alguien@gmail.com', false)).ok, 'el premio de la ruleta (lo pidió la persona) sale igual');
  f = await cupo.ajustarFreno({ total: 20, sin: 8 });
  assert.deepStrictEqual([f.activo, f.cambio, f.frenados], [true, false, 1], 'puesto, un 40 % no lo suelta');
  f = await cupo.ajustarFreno({ total: 20, sin: 4 });
  assert.deepStrictEqual([f.activo, f.cambio], [false, true], 'bajo el 25 % se suelta');
  assert.ok((await cupo.puedeMarketing('alguien@gmail.com', true)).ok);
  process.env.FRENO_GMAIL = '0';
  try { assert.strictEqual((await cupo.ajustarFreno({ total: 91, sin: 80 })).activo, false, 'FRENO_GMAIL=0 lo apaga'); }
  finally { delete process.env.FRENO_GMAIL; }
  await cupo.ajustarFreno({ total: 91, sin: 80 });
  const tras = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0 });
  assert.ok(!(await tras.puedeMarketing('x@gmail.com', true)).ok, 'un reinicio no lo suelta');
});

test('con el freno, el marketing masivo a Gmail no sale; las ventas y el premio sí, y el dueño se entera', async () => {
  const { cupo } = preparar();
  const hace = min => new Date(Date.now() - min * 60000).toISOString();
  const correos = Array.from({ length: 12 }, (_, i) => ({ to: ['c' + i + '@gmail.com'], last_event: i < 10 ? 'delivery_delayed' : 'delivered', created_at: hace(30) }));
  const llamadas = [];
  email._probar({
    cupo, espacio: 0, dormir: async () => {},
    llamar: async (subject, html, adj, to) => { llamadas.push(to || 'dueño'); return { ok: true, status: 200, id: 'z' }; },
    get: async ruta => ruta === '/emails?limit=100' ? { ok: true, status: 200, json: { data: correos } } : { ok: false, status: 404, json: null },
    dns: dnsFalso(NS_OK)
  });
  const avisos = [];
  email.alFrenoGmail(f => avisos.push([f.activo, f.gmail.total, f.gmail.sinEntregar]));
  await email.saludCorreos();
  assert.deepStrictEqual(avisos, [[true, 12, 10]]);
  assert.ok(email.frenadoPara('x@gmail.com'));
  assert.ok(!email.frenadoPara('x@outlook.com'));
  assert.strictEqual(await email.enviarCorreo('Te esperamos', '<p>x</p>', null, 'x@gmail.com', undefined, 'masivo'), false);
  assert.strictEqual(await email.enviarCorreo('🎁 Premio', '<p>x</p>', null, 'x@gmail.com', null, 'marketing'), true);
  assert.strictEqual(await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>'), true);
  assert.strictEqual(await email.enviarCorreo('Te esperamos', '<p>x</p>', null, 'x@outlook.com', undefined, 'masivo'), true);
  assert.deepStrictEqual(llamadas, ['x@gmail.com', 'dueño', 'x@outlook.com'], 'el masivo a Gmail ni se intentó');
  const s = await email.saludCorreos();
  assert.deepStrictEqual([s.frenoGmail.activo, s.frenoGmail.frenados], [true, 1]);
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 0, 'lo frenado no entra a la cola de ventas');
});

test('/admin/metricas/correos dice si el Gmail de respaldo conecta desde el servidor y cuántos avisos push tiene el dueño', async () => {
  const { cupo } = preparar();
  process.env.GMAIL_USER = 'dueno.tienda@example.com';
  process.env.GMAIL_APP_PASSWORD = 'x';
  let pruebas = 0;
  email._probar({ cupo, espacio: 0, get: async () => ({ ok: false, status: 404, json: null }), dns: dnsFalso(NS_OK),
    smtp: async () => { pruebas++; return { ok: false, error: 'ETIMEDOUT Connection timeout' }; }, push: async () => 2 });
  const s = await email.saludCorreos();
  assert.deepStrictEqual([s.gmailSmtpDesdeServidor.ok, s.gmailSmtpDesdeServidor.error], [false, 'ETIMEDOUT Connection timeout']);
  assert.deepStrictEqual(s.avisosPushAlDueno, { suscripciones: 2 });
  await email.saludCorreos();
  assert.strictEqual(pruebas, 1, 'la conexión se prueba cada 30 minutos, no en cada lectura');
});

test('los avisos al dueño salen por su propio Gmail cuando ese camino funciona; los del cliente, por Resend', async () => {
  const { cupo } = preparar();
  process.env.GMAIL_USER = 'dueno.tienda@example.com';
  process.env.GMAIL_APP_PASSWORD = 'x';
  const porGmail = [], porResend = [];
  let gmailOk = true;
  const armar = smtp => email._probar({
    cupo, espacio: 0, dormir: async () => {}, push: async () => 1, smtp,
    gmail: async (subject, html, to) => { porGmail.push(to || 'dueño'); return gmailOk; },
    llamar: async (subject, html, adj, to) => { porResend.push(to || 'dueño'); return { ok: true, status: 200, id: 'r' }; }
  });
  armar(async () => ({ ok: true }));
  assert.strictEqual(await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>'), true);
  assert.strictEqual(await email.enviarCorreo('✅ Recibimos tu compra', '<p>x</p>', null, 'cliente@example.com'), true);
  assert.strictEqual(await email.enviarCorreo('⭐ Nueva reseña', '<p>x</p>', [{ filename: 'a.jpg', content: 'eA==' }]), true);
  assert.deepStrictEqual([porGmail, porResend], [['dueño'], ['cliente@example.com', 'dueño']], 'la reseña con fotos va por Resend');
  assert.strictEqual((await email.saludCorreos()).avisosAlDuenoPorGmail, true);

  porGmail.length = porResend.length = 0;
  gmailOk = false;
  await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>');
  assert.deepStrictEqual([porGmail, porResend], [['dueño'], ['dueño']], 'si Gmail falla, sale por Resend');

  porGmail.length = porResend.length = 0;
  gmailOk = true;
  process.env.AVISOS_POR_GMAIL = '0';
  await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>');
  delete process.env.AVISOS_POR_GMAIL;
  assert.deepStrictEqual([porGmail, porResend], [[], ['dueño']], 'AVISOS_POR_GMAIL=0 lo apaga');

  porGmail.length = porResend.length = 0;
  armar(async () => ({ ok: false, error: 'EAUTH Invalid login: 535-5.7.8 Username and Password not accepted' }));
  email._probar({ cupo, espacio: 0, dormir: async () => {}, push: async () => 0, get: async () => ({ ok: false, status: 404, json: null }), dns: dnsFalso(NS_OK),
    smtp: async () => ({ ok: false, error: 'EAUTH Invalid login: 535-5.7.8 Username and Password not accepted' }),
    gmail: async (subject, html, to) => { porGmail.push(to || 'dueño'); return false; },
    llamar: async (subject, html, adj, to) => { porResend.push(to || 'dueño'); return { ok: true, status: 200, id: 'r' }; } });
  await email.enviarCorreo('🛒 Nuevo pedido', '<p>x</p>');
  assert.deepStrictEqual([porGmail, porResend], [[], ['dueño']], 'con la contraseña rechazada ni lo intenta');
  const s = await email.saludCorreos();
  assert.strictEqual(s.avisosAlDuenoPorGmail, false);
  assert.ok(s.diagnostico.some(d => /contraseña de aplicación/.test(d)));
  assert.ok(s.diagnostico.some(d => /Activar aviso de ventas/.test(d)), 'sin aparatos con el aviso push, lo dice');
});

test('al cliente nunca le escribe el Gmail del dueño: si Resend falla, queda en cola y se reintenta por Resend', async () => {
  const { cupo } = preparar();
  process.env.GMAIL_USER = 'dueno.tienda@example.com';
  process.env.GMAIL_APP_PASSWORD = 'x';
  const porGmail = [];
  let resendOk = false;
  email._probar({
    cupo, espacio: 0, dormir: async () => {}, push: async () => 1, smtp: async () => ({ ok: true }),
    gmail: async (subject, html, to) => { porGmail.push(to || 'dueño'); return true; },
    llamar: async () => (resendOk ? { ok: true, status: 200, id: 'r' } : { ok: false, status: 503, cuerpo: 'Service Unavailable' })
  });
  assert.strictEqual(await email.enviarCorreo('✅ Recibimos tu compra', '<p>x</p>', null, 'cliente@example.com'), false);
  assert.deepStrictEqual(porGmail, [], 'ni de respaldo');
  assert.strictEqual((await cupo.resumen()).colaVentas.pendientes, 1);
  assert.deepStrictEqual(await email.reintentarCola(), { enviados: 0, pendientes: 1 });
  assert.deepStrictEqual(porGmail, [], 'tampoco al reintentar');
  resendOk = true;
  assert.deepStrictEqual(await email.reintentarCola(), { enviados: 1, pendientes: 0 });
  const s = await email.saludCorreos();
  assert.strictEqual(s.respuestasDeClientesA, 'due***@example.com');
});

test('la prueba al dueño: solo si en 24 h no salió ningún correo de venta, y anota qué pasó', async () => {
  const { cupo } = preparar();
  const enviados = [];
  email._probar({
    cupo, espacio: 0, dormir: async () => {},
    llamar: async subject => { enviados.push(subject); return { ok: true, status: 200, id: 'p1' }; },
    get: async ruta => ({ ok: true, status: 200, json: { id: 'p1', last_event: ruta.endsWith('/p1') ? 'delivered' : '' } })
  });
  const p = await email.probarCorreoDueno();
  assert.strictEqual(enviados.length, 1);
  assert.match(enviados[0], /Prueba/);
  assert.strictEqual(p.aceptadaPorResend, true);
  assert.strictEqual(p.estado, 'delivered');
  await email.probarCorreoDueno();
  assert.strictEqual(enviados.length, 1, 'una vez al día como mucho');
});

test('cada correo va con su clase: marketing marcado, ventas sin marcar (van primero)', () => {
  const src = fs.readFileSync(path.join(RAIZ, 'services', 'email.js'), 'utf8');
  const conBaja = src.match(/(?:enviarCorreo|resendDetallado)\([^;]*?require\('\.\/baja'\)\.cabeceras\(email\)[^;]*;/g) || [];
  assert.strictEqual(conBaja.length, 7, 'premio, dos premios, recordatorio, 11:11, rescate, el que pide la reseña y «¿Qué te faltó?»');
  for (const c of conBaja) assert.match(c, /'(marketing|masivo)'\);$/);
  // masivo: lo que no pidió la persona (recordatorio, 11:11, rescate, pedir la reseña, «¿Qué te faltó?») — espera con el
  // freno por Gmail. La prueba al dueño de los dos últimos sale como el premio (marketing): es un solo correo, a él.
  assert.strictEqual(conBaja.filter(c => /'masivo'\);$/.test(c)).length, 5);
  for (const f of ['enviarPedirResena', 'enviarQueFalto']) {
    const i = src.indexOf('async function ' + f + '(');
    assert.match(src.slice(i, src.indexOf('\n}\n', i)), /datos\.prueba \? 'marketing' : 'masivo'\);/, f);
  }
  for (const f of ['enviarPremioRuleta', 'enviarDosPremiosRuleta']) {
    const i = src.indexOf('async function ' + f + '(');
    assert.match(src.slice(i, src.indexOf('\nasync function ', i + 10)), /'marketing'\);/, f + ': el premio lo pidió la persona, sale igual');
  }
  // El carrito abandonado: respeta el freno por Gmail, pero no espera la vuelta de a poco (5-dic-2026).
  assert.match(fs.readFileSync(path.join(RAIZ, 'services', 'recovery.js'), 'utf8'), /pedido\.customer\.email, undefined, 'carrito'\);/);
  for (const f of ['enviarPedidoNuevo', 'enviarPagoConfirmado', 'enviarConfirmacionCliente', 'enviarEnvioDespachado', 'enviarPagoFallido']) {
    const i = src.indexOf('async function ' + f + '(');
    assert.ok(i > 0, f);
    const cuerpo = src.slice(i, src.indexOf('\nasync function ', i + 10));
    assert.match(cuerpo, /enviarCorreo\(/);
    assert.ok(!/'marketing'/.test(cuerpo), f + ' es un correo de venta');
  }
  const rec = fs.readFileSync(path.join(RAIZ, 'services', 'recordatorios.js'), 'utf8');
  const espera = 'if (frenadoPara(datos.email)) { esperan++; continue; }';
  assert.ok(rec.indexOf(espera) > 0 && rec.indexOf(espera) < rec.indexOf('r = await enviar(datos);'), 'el recordatorio a Gmail espera sin contar falla (y el vigía cuenta cuántos esperan)');
  // El rescate y los recordatorios esperan por el freno o por la vuelta de a poco a Gmail.
  for (const f of ['rescate.js', 'recordatorios.js']) {
    assert.match(fs.readFileSync(path.join(RAIZ, 'services', f), 'utf8'), /frenadoPara: correo => require\('\.\/email'\)\.esperaGmailPara\(correo\)/, f);
  }
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  assert.match(srv, /alFrenoGmail\(f => \{/);
  assert.match(srv, /app\.get\('\/admin\/metricas\/correos', async \(req, res\) => \{\n {2}if \(!claveMetricasOk\(req, res\)\) return;/);
  assert.match(srv, /if \(IS_PROD\) iniciarCorreos\(\);/);
  assert.match(srv, /alFallarVenta\(info => \{/);
});
