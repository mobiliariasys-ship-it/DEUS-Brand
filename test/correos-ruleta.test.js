'use strict';
// Correos de la ruleta (pedido del dueño, 3-dic-2026): cada botón lleva la
// marca de qué correo vino el clic (&c=…), todos traen un link para darse de
// baja (en el pie y en la cabecera List-Unsubscribe) que funciona de verdad, y
// quien se da de baja no recibe más recordatorios ni promociones. El tope de
// recordatorios sube a 300 al día (Resend es de pago). Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const https = require('https');
const { EventEmitter } = require('events');

process.env.BAJA_SECRET = 'secreto-de-prueba';
const baja = require('../services/baja');
const ruleta = require('../services/ruleta');
const email = require('../services/email');
const promo = require('../services/promo');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('el link de baja lleva firma: sirve para ese correo y para ningún otro', () => {
  const l = baja.link('Cliente.Inventado@Ejemplo.cl');
  assert.match(l, /^https:\/\/deusbrand\.cl\/ruleta\/baja\?e=[A-Za-z0-9_-]+&f=[0-9a-f]{24}$/);
  const q = Object.fromEntries(new URL(l).searchParams);
  assert.strictEqual(baja.leer(q), 'cliente.inventado@ejemplo.cl');
  assert.strictEqual(baja.leer({ ...q, f: q.f.replace(/.$/, c => (c === '0' ? '1' : '0')) }), null, 'firma cambiada');
  const otro = Object.fromEntries(new URL(baja.link('otra.persona@ejemplo.cl')).searchParams);
  assert.strictEqual(baja.leer({ e: otro.e, f: q.f }), null, 'la firma de un correo no sirve para otro');
  assert.strictEqual(baja.leer({}), null);
  const c = baja.cabeceras('cliente.inventado@ejemplo.cl');
  assert.strictEqual(c['List-Unsubscribe'], '<' + l + '>', 'la misma dirección del pie');
  assert.match(c['List-Unsubscribe'], /^<https:\/\/deusbrand\.cl\/ruleta\/baja\?e=.+&f=[0-9a-f]{24}>$/);
  assert.strictEqual(c['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

function servicio() {
  const datos = {};
  let t = Date.parse('2026-12-03T15:00:00Z');
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => t,
  });
  return { s, datos, avanzar: ms => { t += ms; } };
}

test('quien se da de baja no recibe más recordatorios; el panel ve cuántas bajas, sin los correos', async () => {
  const { s, avanzar } = servicio();
  await s.girar('uno.inventado@ejemplo.cl');
  await s.girar('dos.inventado@ejemplo.cl');
  avanzar(6 * 3600 * 1000); // pasaron las 5 horas del primer recordatorio
  const antes = (await s.pendientesRecordatorio()).map(p => p.email).sort();
  assert.deepStrictEqual(antes, ['dos.inventado@ejemplo.cl', 'uno.inventado@ejemplo.cl']);
  assert.strictEqual(await s.darDeBaja('Uno.Inventado@Ejemplo.cl'), true);
  assert.strictEqual(await s.darDeBaja('no es un correo'), false);
  assert.deepStrictEqual((await s.pendientesRecordatorio()).map(p => p.email), ['dos.inventado@ejemplo.cl']);
  assert.deepStrictEqual(await s.bajas(), ['uno.inventado@ejemplo.cl']);
  const r = await s.resumen();
  assert.strictEqual(r.bajasFechas.length, 1);
  assert.ok(!JSON.stringify(r).includes('@'), 'el resumen no lleva correos');
});

test('la promoción 11:11 tampoco le llega a quien se dio de baja', async () => {
  const c = promo.crearCampana({
    load: async () => null, save: async () => {},
    ruleta: { bajas: async () => ['uno.inventado@ejemplo.cl'] },
    enviar: async () => ({ ok: true })
  });
  const vista = await c.vistaPrevia({ personasRuleta: [
    { email: 'uno.inventado@ejemplo.cl', fecha: '2026-12-01T15:00:00Z' },
    { email: 'dos.inventado@ejemplo.cl', fecha: '2026-12-01T15:00:00Z' }
  ] });
  assert.strictEqual(vista.total, 1);
});

test('el tope de recordatorios sube a 300 al día', () => {
  assert.match(leer('services', 'recordatorios.js'), /Number\(process\.env\.RECORDATORIOS_MAX_DIA\) : 300;/);
});

// Resend simulado: guarda lo que se le mandó.
async function conResend(fn) {
  const enviados = [], orig = https.request, keyAntes = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'clave-de-prueba';
  https.request = (opts, cb) => {
    const req = new EventEmitter();
    let cuerpo = '';
    req.write = d => { cuerpo += d; };
    req.setTimeout = () => {};
    req.destroy = () => {};
    req.end = () => {
      enviados.push(JSON.parse(cuerpo));
      const res = new EventEmitter(); res.statusCode = 200;
      cb(res); res.emit('data', '{"id":"x"}'); res.emit('end');
    };
    return req;
  };
  try { await fn(); } finally { https.request = orig; if (keyAntes === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = keyAntes; }
  return enviados;
}

test('el correo del premio: botón con su marca, link de baja en el pie y cabecera de baja de un clic', async () => {
  const enviados = await conResend(() => email.enviarPremioRuleta({
    email: 'cliente.inventado@ejemplo.cl', codigo: 'P7-PRUEBA', vence: '2026-12-05T15:00:00Z',
    premio: { id: 'p7', etiqueta: '7% OFF', tipo: 'descuento', pct: 7 }
  }));
  assert.strictEqual(enviados.length, 1);
  const m = enviados[0];
  assert.ok(m.html.includes('?premio=P7-PRUEBA&c=premio'), 'el botón lleva la marca del correo');
  assert.ok(m.html.includes(baja.link('cliente.inventado@ejemplo.cl')), 'link de baja en el pie');
  assert.ok(m.html.includes('>Darte de baja</a>'));
  assert.deepStrictEqual(m.headers, baja.cabeceras('cliente.inventado@ejemplo.cl'));
});

test('recordatorio, último aviso y correo 11:11 llevan su marca y el link de baja', async () => {
  const datos = { email: 'cliente.inventado@ejemplo.cl', vence: '2026-12-05T15:00:00Z', horasQuedan: 6,
    codigos: [{ codigo: 'P7-PRUEBA', vence: '2026-12-05T15:00:00Z', premio: { id: 'p10', etiqueta: '10% OFF', tipo: 'descuento', pct: 10, mejoradoDe: 'p7' }, antes: { id: 'p7', etiqueta: '7% OFF', tipo: 'descuento', pct: 7 } }] };
  const h1 = email.htmlRecordatorioRuleta({ ...datos, vez: 1 });
  const h2 = email.htmlRecordatorioRuleta({ ...datos, vez: 2 });
  assert.ok(h1.includes('?premio=P7-PRUEBA&c=rec1'));
  assert.ok(h2.includes('?premio=P7-PRUEBA&c=rec2'));
  for (const h of [h1, h2]) {
    assert.ok(h.includes(baja.link('cliente.inventado@ejemplo.cl')));
    assert.ok(!h.includes('responde con la palabra BAJA'), 'ya no hay que responder BAJA');
  }
  const h11 = email.html1111({ codigo: 'P10-PRUEBA', vence: '2026-12-05T15:00:00Z', email: 'cliente.inventado@ejemplo.cl' });
  assert.ok(h11.includes('?premio=P10-PRUEBA&c=promo'));
  assert.ok(h11.includes(baja.link('cliente.inventado@ejemplo.cl')));
  const enviados = await conResend(() => email.enviarRecordatorioRuleta({ ...datos, vez: 1 }));
  assert.deepStrictEqual(enviados[0].headers, baja.cabeceras('cliente.inventado@ejemplo.cl'));
});

test('sin secreto no hay link: el pie vuelve al "responde BAJA"', () => {
  const antes = process.env.BAJA_SECRET, stock = process.env.STOCK_KEY;
  delete process.env.BAJA_SECRET; delete process.env.STOCK_KEY;
  try {
    assert.strictEqual(baja.link('cliente.inventado@ejemplo.cl'), '');
    assert.strictEqual(baja.cabeceras('cliente.inventado@ejemplo.cl'), null);
    const h = email.html1111({ codigo: 'P10-PRUEBA', vence: '2026-12-05T15:00:00Z', email: 'cliente.inventado@ejemplo.cl' });
    assert.ok(h.includes('responde con la palabra BAJA'));
  } finally {
    process.env.BAJA_SECRET = antes; if (stock !== undefined) process.env.STOCK_KEY = stock;
  }
});

test('la página de baja: el link solo muestra el botón; la baja se hace con POST', () => {
  const S = leer('server.js');
  const get = S.slice(S.indexOf("app.get('/ruleta/baja'"), S.indexOf("app.post('/ruleta/baja'"));
  const post = S.slice(S.indexOf("app.post('/ruleta/baja'"), S.indexOf('// Sorteo mensual de una DEUS Band'));
  assert.ok(!get.includes('darDeBaja'), 'abrir el link no da de baja (los antivirus abren links solos)');
  assert.ok(get.includes('<form method="post"'));
  assert.ok(post.includes('await ruleta_.servicio().darDeBaja(email);'));
  assert.ok(post.includes('baja_.leer(req.query)'), 'con la firma del link');
});

test('la tienda anota de qué correo vino el clic, y limpia la marca de la dirección', () => {
  const H = leer('index.html');
  assert.ok(H.includes("var correoUrl = /^(premio|premio2|rec1|rec2|promo|resc1|resc2|falto)$/.test(qs.get('c') || '') ? qs.get('c') : '';"));
  assert.ok(H.includes("if (correoUrl) evento('correo-' + correoUrl);"));
  assert.ok(H.includes("qs.delete('premio'); qs.delete('color'); qs.delete('c');"));
  for (const t of ['premio', 'premio2', 'rec1', 'rec2', 'promo', 'resc1', 'resc2', 'falto']) assert.match('accion:correo-' + t, /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/);
});

// ── El panel ──
const PANEL = leer('admin.html');
const extraer = nombre => {
  const i = PANEL.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = PANEL.indexOf('{', i); k < PANEL.length; k++) {
    if (PANEL[k] === '{') prof++;
    else if (PANEL[k] === '}' && --prof === 0) return PANEL.slice(i, k + 1);
  }
};

test('el panel cuenta por correo: enviados, clics y compras (al último correo antes de comprar)', () => {
  const ctx = vm.createContext({});
  vm.runInContext(extraer('correosRuletaEmbudo'), ctx);
  const personas = [
    // Compró antes de cualquier recordatorio → al premio.
    { fecha: '2026-12-01T15:00:00Z', email: 'a@ejemplo.cl', estado: 'usado', usadoEn: '2026-12-01T16:00:00Z' },
    // Recibió el recordatorio y compró después → al recordatorio.
    { fecha: '2026-12-01T15:00:00Z', email: 'b@ejemplo.cl', recordatorio: '2026-12-01T20:00:00Z', recordatorioResultado: 'enviado', estado: 'usado', usadoEn: '2026-12-02T12:00:00Z' },
    // Recibió los dos y compró después del último aviso → al último aviso.
    { fecha: '2026-12-01T15:00:00Z', email: 'c@ejemplo.cl', recordatorio: '2026-12-01T20:00:00Z', recordatorioResultado: 'enviado', recordatorio2: '2026-12-03T09:00:00Z', estado: 'usado', usadoEn: '2026-12-03T10:00:00Z' },
    // Recordatorio que falló: no cuenta como enviado.
    { fecha: '2026-12-02T15:00:00Z', email: 'd@ejemplo.cl', recordatorio: '2026-12-02T20:00:00Z', recordatorioResultado: 'fallido', estado: 'vigente' },
    // Generado a mano y uno de hace un mes: no cuentan.
    { fecha: '2026-12-02T15:00:00Z', email: 'e@ejemplo.cl', manual: true },
    { fecha: '2026-11-01T15:00:00Z', email: 'f@ejemplo.cl', estado: 'vencido' }
  ];
  const conducta = { '2026-12-02': { 'accion:correo-premio': 3, 'accion:correo-premio2': 1, 'accion:correo-rec1': 2 }, '2026-12-03': { 'accion:correo-rec2': 1 } };
  const bajas = [Date.parse('2026-12-02T18:00:00Z'), Date.parse('2026-10-01T18:00:00Z')];
  const r = JSON.parse(vm.runInContext('JSON.stringify(correosRuletaEmbudo(' + JSON.stringify(personas) + ',' + JSON.stringify(conducta) + ',' + JSON.stringify(bajas) + ', 14, "2026-12-03"))', ctx));
  const por = Object.fromEntries(r.filas.map(f => [f.id, f.d]));
  assert.deepStrictEqual(por.premio, { enviados: 4, clics: 4, compras: 1 });
  assert.deepStrictEqual(por.rec1, { enviados: 2, clics: 2, compras: 1 });
  assert.deepStrictEqual(por.rec2, { enviados: 1, clics: 1, compras: 1 });
  assert.strictEqual(r.bajas, 1, 'solo las bajas de los 14 días');
  assert.ok(PANEL.indexOf('id="t-ru-mom"') < PANEL.indexOf('id="t-ru-mail"'), 'va después de "Correos por momento"');
  assert.ok(PANEL.includes('    pintarCorreosRuleta();\n'), 'se pinta con la ruleta');
});
