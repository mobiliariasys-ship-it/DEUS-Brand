'use strict';
// El correo que pide la reseña (pedido del dueño, 27-dic-2026: «pedirle su reseña a cada comprador… pero solo cuando le
// llegue la banda a su casa, agradeciendo por su compra y con la opción de enviar una foto en el correo»). Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const pr = require('../services/pedir-resena');
const { crearServicio } = require('../services/resenas');
const email = require('../services/email');
const { RESPALDOS } = require('../services/correo');

const RAIZ = path.join(__dirname, '..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const AHORA = Date.parse('2026-12-30T15:00:00Z'); // miércoles a las 12:00 en Chile
const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString('base64');

// Un pedido pagado con su N° ya avisado, y su envío en Starken.
const pedido = (n, extra = {}) => ({ id: 'DB-' + n, preference_id: 'PRB-' + n, created_at: '2026-12-22T15:00:00.000Z', status: 'paid', color: 'Negro', total: 49900,
  customer: { name: 'Camila Pérez Soto', email: `camila${n}@example.com` }, shipping: { address: { region: 'Metropolitana', commune: 'Ñuñoa' } }, envio: { numero: String(285000000 + n) }, ...extra });
const envio = (n, extra = {}) => ({ of: String(285000000 + n), cliente: 'Camila Perez', emision: '2026-12-23', estado: 'Entregado', entregado: '2026-12-26', ...extra });

function memoria(inicial = {}) {
  const datos = JSON.parse(JSON.stringify(inicial));
  return { datos, load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
}
async function armar({ pedidos, filas, desde = '2026-12-27', ahora = AHORA, enviar, ...extra } = {}) {
  const m = memoria({ 'pedir-resena.json': { desde, pedidos: {}, fallidos: {}, enviados: 0, ultimo: null } }), salieron = [], reloj = { t: ahora };
  const resenas = crearServicio(m); await resenas.init();
  const s = pr.crear({
    load: m.load, save: m.save, ahora: () => reloj.t, pedidos: () => pedidos, ventas: () => [], filas: () => filas,
    enviar: enviar || (async d => { salieron.push(d); return { ok: true, status: 200 }; }),
    guardarResena: d => resenas.crear(d, { porAprobar: true }), borrarResena: id => resenas.borrar(id), siguePorAprobar: id => resenas.siguePorAprobar(id), ...extra
  });
  return { s, m, resenas, salieron, reloj };
}
const clave = d => Object.fromEntries(new URLSearchParams(d.link.split('#')[1]));

test('sale solo si Starken dice «Entregado», 2 días después (para que alcance a usarla), y nunca por la fecha estimada', async () => {
  const casos = [['Origen', null], ['Tránsito', null], ['Reparto', null], ['Destino', null], ['Contacto/Término', null], ['Anulado', null], ['', null]];
  for (const [estado] of casos) {
    const { s, salieron } = await armar({ pedidos: [pedido(1)], filas: [envio(1, { estado, entregado: undefined })] });
    await s.revisar();
    assert.strictEqual(salieron.length, 0, estado || 'sin estado');
  }
  // Entregado hoy o ayer: todavía no.
  for (const dia of ['2026-12-30', '2026-12-29']) {
    const { s, salieron } = await armar({ pedidos: [pedido(1)], filas: [envio(1, { entregado: dia })] });
    assert.strictEqual((await s.revisar()).esperando, 1, dia);
    assert.strictEqual(salieron.length, 0, dia);
  }
  const { s, salieron } = await armar({ pedidos: [pedido(1)], filas: [envio(1, { entregado: '2026-12-28' })] });
  assert.strictEqual((await s.revisar()).enviados, 1);
  assert.deepStrictEqual([salieron[0].email, salieron[0].nombre, salieron[0].color], ['camila1@example.com', 'Camila', 'Negro']);
  // Uno solo, aunque revise mil veces.
  await s.revisar(); await s.revisar();
  assert.strictEqual(salieron.length, 1);
});

test('no les escribe a los que recibieron la banda hace mucho, ni a los despachados antes de publicarse', async () => {
  const tarde = await armar({ pedidos: [pedido(1)], filas: [envio(1, { entregado: '2026-12-08' })] });
  await tarde.s.revisar();
  assert.strictEqual(tarde.salieron.length, 0, 'hace 22 días');
  // La primera vez que Starken se lee, un envío de noviembre aparece «entregado hoy»: no es para él.
  const viejo = await armar({ pedidos: [pedido(1)], filas: [envio(1, { emision: '2026-12-16' })] });
  await viejo.s.revisar();
  assert.strictEqual(viejo.salieron.length, 0, 'despachado 11 días antes de partir');
  const justo = await armar({ pedidos: [pedido(1)], filas: [envio(1, { emision: '2026-12-17' })] });
  await justo.s.revisar();
  assert.strictEqual(justo.salieron.length, 1);
  const sinFecha = await armar({ pedidos: [pedido(1)], filas: [envio(1, { emision: undefined })] });
  await sinFecha.s.revisar();
  assert.strictEqual(sinFecha.salieron.length, 0);
});

test('solo a compradores de una banda pagada, una vez por persona, sin dudas de que el envío es suyo', async () => {
  const no = [
    ['solo correas', { soloCorreas: true }], ['solo tapones', { soloTapones: true }], ['sin pagar', { status: 'pending' }], ['rechazado', { status: 'rejected' }],
    ['sin correo', { customer: { name: 'Camila Pérez Soto', email: '' } }], ['con el correo de la tienda', { customer: { name: 'Camila Pérez Soto', email: RESPALDOS[0] } }]
  ];
  for (const [que, extra] of no) {
    const { s, salieron } = await armar({ pedidos: [pedido(1, extra)], filas: [envio(1)] });
    await s.revisar();
    assert.strictEqual(salieron.length, 0, que);
  }
  // Dos compras de la misma persona: un correo.
  const dos = await armar({ pedidos: [pedido(1), pedido(2, { customer: { name: 'Camila Pérez Soto', email: 'CAMILA1@example.com' } })], filas: [envio(1), envio(2)] });
  await dos.s.revisar(); await dos.s.revisar();
  assert.strictEqual(dos.salieron.length, 1);
  // Sin N° avisado: solo si calza un pedido con un envío.
  const sinN = { envio: undefined, customer: { name: 'Rodrigo Fuentes Lara', email: 'rodrigo@example.com' } }, f = { cliente: 'Rodrigo Fuentes', emision: '2026-12-23', comuna: 'Ñuñoa' };
  const uno = await armar({ pedidos: [pedido(3, sinN)], filas: [envio(3, f)] });
  await uno.s.revisar();
  assert.strictEqual(uno.salieron.length, 1, 'un pedido y un envío');
  const duda = await armar({ pedidos: [pedido(3, sinN)], filas: [envio(3, f), envio(4, f)] });
  await duda.s.revisar();
  assert.strictEqual(duda.salieron.length, 0, 'dos envíos a su nombre: no se sabe cuál');
});

test('respeta las bajas, el horario y a Gmail; si el correo falla reintenta y no lo cuenta como enviado', async () => {
  const filas = [envio(1)], pedidos = [pedido(1)];
  const baja = await armar({ pedidos, filas, bajas: async () => ['Camila1@Example.com'] });
  await baja.s.revisar();
  assert.strictEqual(baja.salieron.length, 0, 'se dio de baja');
  const noche = await armar({ pedidos, filas, enHorario: () => false });
  assert.strictEqual((await noche.s.revisar()).motivo, 'fuera de horario');
  const gmail = await armar({ pedidos, filas, espera: () => true });
  await gmail.s.revisar();
  assert.strictEqual(gmail.salieron.length, 0, 'Gmail los está reteniendo: espera');
  let veces = 0;
  const falla = await armar({ pedidos, filas, enviar: async () => { veces++; return { ok: false, status: 422 }; } });
  for (let i = 0; i < 8; i++) await falla.s.revisar();
  assert.strictEqual(veces, 5, 'a la quinta lo deja');
  const e = await falla.s.estado();
  assert.deepStrictEqual([e.enviados, e.fallando], [0, 1]);
  veces = 0;
  const sinCupo = await armar({ pedidos: [pedido(1), pedido(2)], filas: [envio(1), envio(2)], enviar: async () => { veces++; return { ok: false, status: 429 }; } });
  await sinCupo.s.revisar();
  assert.strictEqual(veces, 1, 'sin cupo de correos: no insiste con los demás');
  assert.strictEqual((await sinCupo.s.estado()).fallando, 0);
});

test('van de a poco: 10 por vuelta y 40 al día', async () => {
  const n = [...Array(60)].map((_, i) => i + 1);
  const { s, salieron, reloj } = await armar({ pedidos: n.map(i => pedido(i)), filas: n.map(i => envio(i)) });
  await s.revisar();
  assert.strictEqual(salieron.length, 10);
  for (let i = 0; i < 9; i++) await s.revisar();
  assert.strictEqual(salieron.length, 40);
  reloj.t += 86400000;
  await s.revisar();
  assert.strictEqual(salieron.length, 50, 'al otro día sigue');
  assert.strictEqual(new Set(salieron.map(x => clave(x).k)).size, 50, 'cada uno con su clave');
});

// El 27-dic-2026 esto botó el servidor: cruzaba todos los pedidos con todos los envíos y armaba un calendario por cruce (1,8 GB).
test('con todos los pedidos y envíos de la tienda no ahoga al servidor, y el panel no lo recalcula en cada vista', async () => {
  const D = 86400000, dia = t => new Date(t).toISOString().slice(0, 10), nombres = ['Camila', 'Pedro', 'Ana', 'Luis', 'Diego', 'Sofía'], apes = ['Pérez', 'Soto', 'Rojas', 'Díaz', 'Fuentes', 'Núñez', 'Lara'];
  const pedidos = [...Array(488)].map((_, i) => pedido(i + 1, { created_at: new Date(AHORA - (488 - i) * D / 8).toISOString(), customer: { name: nombres[i % 6] + ' ' + apes[i % 7] + ' ' + apes[(i * 3) % 7], email: 'c' + i + '@example.com' }, ...(i % 2 ? {} : { envio: undefined }) }));
  const suyo = (p, n) => { const t = Date.parse(p.created_at); return envio(n, { cliente: p.customer.name.split(' ').slice(0, 2).join(' '), emision: dia(t + D), entregado: dia(t + 3 * D) }); };
  const filas = pedidos.slice(0, 315).map((p, i) => suyo(p, 5001 + i)).concat(pedidos.map((p, i) => suyo(p, i + 1)));
  const Real = Intl.DateTimeFormat;
  let armados = 0, leidas = 0;
  Intl.DateTimeFormat = function (...a) { armados++; return new Real(...a); };
  try {
    const t0 = Date.now(), r = pr.elegir({ pedidos, ventas: [], filas, desde: '2026-12-27', ahora: AHORA });
    assert.ok(Date.now() - t0 < 1500, 'demoró ' + (Date.now() - t0) + ' ms');
    assert.ok(r.enviar.length > 20, 'igual encuentra a quién pedírsela: ' + r.enviar.length);
    assert.ok(armados <= 5, 'armó ' + armados + ' calendarios');
  } finally { Intl.DateTimeFormat = Real; }
  const m = memoria(), s = pr.crear({ load: m.load, save: m.save, ahora: () => AHORA, pedidos: () => { leidas++; return pedidos; }, ventas: () => [], filas: () => filas, enviar: async () => ({ ok: true }), guardarResena: async () => ({}) });
  for (let i = 0; i < 6; i++) await s.estado();
  assert.strictEqual(leidas, 1, 'seis vistas del panel, una sola cuenta');
});

test('queda anotado antes de mandarlo: si el servidor se cae justo ahí, no le llega dos veces', async () => {
  let m;
  const a = await armar({ pedidos: [pedido(1)], filas: [envio(1)], enviar: async () => { assert.ok(m.datos['pedir-resena.json'].pedidos['PRB-1'].k, 'ya guardado'); return { ok: true, status: 200 }; } });
  m = a.m;
  assert.strictEqual((await a.s.revisar()).enviados, 1);
});

test('su nombre como sale en la web: «Camila P.»', () => {
  for (const [n, p] of [['camila andrea perez soto', 'Camila P.'], ['PEDRO ROJAS', 'Pedro R.'], ['Ana', 'Ana'], ['Juan Pérez Soto', 'Juan P.'], ['  ', ''], ['ñandú órdenes', 'Ñandú Ó.']]) assert.strictEqual(pr.nombrePublico(n), p, n);
});

test('el link trae su pedido, su clave y su nombre después del «#», y la página nunca recibe datos suyos', async () => {
  const { s, salieron } = await armar({ pedidos: [pedido(1)], filas: [envio(1)] });
  await s.revisar();
  const q = clave(salieron[0]);
  assert.match(salieron[0].link, /^https:\/\/deusbrand\.cl\/resena\.html#p=PRB-1&k=[0-9a-f]{32}&n=Camila%20P\.$/);
  assert.deepStrictEqual(await s.consultar(q), { ok: true, yaEnvio: false });
  assert.strictEqual(await s.consultar({ p: q.p, k: 'x' }), null);
  assert.strictEqual(await s.consultar({ p: q.p, k: q.k.replace(/^./, c => (c === 'a' ? 'b' : 'a')) }), null);
  assert.strictEqual(await s.consultar({ p: 'PRB-2', k: q.k }), null, 'la clave es de ese pedido');
  for (const p of ['__proto__', 'constructor', '', undefined, {}]) assert.strictEqual(await s.consultar({ p, k: q.k }), null);
  assert.strictEqual(await s.recibir({ p: q.p, k: 'x', estrellas: 5, texto: 'hola que tal' }), null);
});

test('la reseña queda por aprobar con «Compra verificada»; si la manda de nuevo reemplaza la anterior, y una publicada no se cambia', async () => {
  const { s, resenas, salieron, m } = await armar({ pedidos: [pedido(1)], filas: [envio(1)] });
  await s.revisar();
  const q = clave(salieron[0]);
  await assert.rejects(() => s.recibir({ ...q, estrellas: 0, texto: 'Muy buena' }), e => e instanceof pr.ErrorPedir && e.campo === 'estrellas');
  await assert.rejects(() => s.recibir({ ...q, estrellas: 5, texto: ' ' }), e => e.campo === 'texto');
  await assert.rejects(() => s.recibir({ ...q, estrellas: 5, texto: 'Muy buena', foto: 'data:image/jpeg;base64,AAAA' }), /imagen válida/);
  const r = await s.recibir({ ...q, estrellas: 4, texto: 'La uso todos los días.', autor: '' });
  assert.deepStrictEqual([r.resena.autor, r.resena.ubicacion, r.resena.estrellas], ['Camila P.', 'Ñuñoa', 4]);
  assert.strictEqual(resenas.publicas().length, 0, 'no sale en la web hasta que el dueño la aprueba');
  assert.deepStrictEqual(resenas.todas().map(x => [x.visible, x.pendiente, x.verificada]), [[false, true, true]]);
  assert.deepStrictEqual(await s.consultar(q), { ok: true, yaEnvio: true, cambia: true });
  // De nuevo, ahora con foto y otro nombre (y dos toques seguidos al botón).
  const [a, b] = await Promise.all([1, 2].map(() => s.recibir({ ...q, estrellas: 5, texto: 'La uso todos los días y la correa de nylon es cómoda.', autor: 'Cami', foto: JPEG })));
  assert.ok(a.resena && b.resena);
  assert.strictEqual(resenas.todas().length, 1, 'una sola');
  assert.strictEqual(resenas.todas()[0].autor, 'Cami');
  assert.ok(resenas.todas()[0].foto);
  const id = resenas.todas()[0].id;
  assert.strictEqual(await resenas.foto(id), null, 'la foto tampoco se ve antes de aprobarla');
  await resenas.cambiarVisible(id, true);
  assert.deepStrictEqual(resenas.publicas().map(x => [x.autor, x.verificada, 'pendiente' in x]), [['Cami', true, false]]);
  assert.deepStrictEqual(await s.recibir({ ...q, estrellas: 1, texto: 'otra cosa' }), { ok: true, yaEnvio: true });
  assert.deepStrictEqual(await s.consultar(q), { ok: true, yaEnvio: true });
  assert.strictEqual(resenas.publicas()[0].estrellas, 5);
  const e = await s.estado();
  assert.deepStrictEqual([e.enviados, e.respondieron, e.conFoto], [1, 1, 1]);
  assert.ok(!JSON.stringify(e).includes('@') && !JSON.stringify(m.datos['pedir-resena.json']).includes('@'), 'solo cuentas, y lo guardado no lleva correos');
});

test('una que el dueño ocultó después de publicarla no vuelve a «por aprobar»', async () => {
  const m = memoria(), r = crearServicio(m); await r.init();
  const x = await r.crear({ autor: 'Ana D.', texto: 'Buena', estrellas: 5, cercano: true }, { porAprobar: true });
  assert.strictEqual(r.siguePorAprobar(x.id), true);
  assert.ok(!r.todas()[0].cercano, 'una compra verificada no es de alguien cercano');
  await r.cambiarVisible(x.id, true); await r.cambiarVisible(x.id, false);
  assert.strictEqual(r.siguePorAprobar(x.id), false);
  assert.strictEqual(r.todas()[0].pendiente, undefined);
  const mano = await r.crear({ autor: '@a', texto: 'hola', estrellas: 5 });
  assert.strictEqual(mano.verificada, undefined, 'las que carga el dueño a mano no dicen «Compra verificada»');
});

test('el correo: agradece la compra, usa su nombre solo si lo sabe, muestra su banda y deja mandar la foto por el correo o por la página', async () => {
  assert.strictEqual(email.asuntoPedirResena('Camila'), '🖤 Camila, ¿cómo te ha ido con tu DEUS Band?');
  assert.strictEqual(email.asuntoPedirResena(''), '🖤 ¿Cómo te ha ido con tu DEUS Band?');
  const link = 'https://deusbrand.cl/resena.html#p=PRB-1&k=' + 'a'.repeat(32) + '&n=Camila%20P.';
  const h = email.htmlPedirResena({ email: 'camila@example.com', nombre: 'Camila', color: 'Rosada', link });
  assert.match(h, /¡Gracias por tu compra, Camila! 🖤/);
  assert.match(h, /Ya llevas unos días con tu DEUS Band/);
  assert.match(h, /img\/correo-banda-rosada\.jpg/);
  for (let i = 1; i <= 5; i++) assert.ok(h.includes(link + '&e=' + i + '"'), i + ' estrellas');
  assert.match(h, /📷 Enviar mi foto y mi opinión/);
  assert.match(h, /Responde este correo con tu foto/, 'también puede responder el correo');
  assert.match(h, /BAJA|Darte de baja/);
  assert.match(email.htmlPedirResena({ email: 'a@b.cl', nombre: '', color: '', link }), /¡Gracias por tu compra! 🖤[\s\S]*|correo-banda-negra/);
  for (const [c, f] of [['Negro', 'negra'], ['Gris', 'gris'], ['Rosada', 'rosada'], ['Negra + Gris', 'negra'], [undefined, 'negra']]) {
    assert.ok(email.htmlPedirResena({ email: 'a@b.cl', color: c, link }).includes('correo-banda-' + f + '.jpg'), String(c));
    assert.ok(fs.existsSync(path.join(RAIZ, 'img', 'correo-banda-' + f + '.jpg')));
  }
  assert.match(leer('.gitignore'), /^!img\/correo-banda-\*\.jpg$/m, 'los .jpg no se suben: estas sí');
  assert.deepStrictEqual(await email.enviarPedirResena({ email: 'no-es-correo', link }), { ok: false, status: 0, cuerpo: 'faltan datos' });
});

test('las rutas: sin la clave no dicen nada, avisan qué campo falta, frenan a quien insiste y le avisan al dueño', async () => {
  const llegaron = [];
  const { s, resenas, salieron } = await armar({ pedidos: [pedido(1)], filas: [envio(1)] });
  await s.revisar();
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(require('../routes/resena')({ pedir: s, alLlegar: (r, foto) => llegaron.push([r.autor, r.estrellas, !!foto]) }));
  const srv = await new Promise(ok => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  const post = async (ruta, cuerpo) => { const r = await fetch('http://127.0.0.1:' + srv.address().port + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }); return [r.status, await r.json(), r.headers.get('cache-control')]; };
  try {
    const q = clave(salieron[0]);
    assert.strictEqual((await post('/resena/pedido', { p: q.p, k: 'mala' }))[0], 404);
    assert.deepStrictEqual(await post('/resena/pedido', q), [200, { ok: true, yaEnvio: false }, 'no-store']);
    assert.deepStrictEqual((await post('/resena/enviar', { ...q, estrellas: 5, texto: '' })).slice(0, 2), [400, { error: 'Cuéntanos en una línea cómo te ha ido.', campo: 'texto' }]);
    assert.deepStrictEqual((await post('/resena/enviar', { ...q, estrellas: 5, texto: 'Muy buena', foto: 'data:text/html;base64,AAAA' }))[1].campo, 'foto');
    assert.deepStrictEqual((await post('/resena/enviar', { ...q, estrellas: 5, texto: 'Muy buena', autor: 'Camila P.', foto: JPEG })).slice(0, 2), [200, { ok: true, yaEnvio: false }]);
    assert.deepStrictEqual(llegaron, [['Camila P.', 5, true]]);
    assert.strictEqual(resenas.todas().length, 1);
    let st = 200;
    for (let i = 0; i < 12 && st !== 429; i++) st = (await post('/resena/enviar', { p: 'x', k: 'y' }))[0];
    assert.strictEqual(st, 429);
  } finally { srv.close(); }
});

test('la página: no se indexa, no lleva píxeles, y el servidor la recibe por el mismo dominio', () => {
  const h = leer('resena.html'), j = leer('resena.js'), t = leer('netlify.toml');
  assert.match(h, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(h, /<meta name="referrer" content="no-referrer">/);
  assert.ok(!/fbq|gtag|analytics\.|tiktok|connect\.facebook/i.test(h + j));
  assert.match(h, /nos autorizas a mostrarla en deusbrand\.cl con ese nombre y tu foto/);
  assert.match(h, /<input type="file" id="r-foto" accept="image\/\*"/);
  for (const r of ['/resena/pedido', '/resena/enviar']) assert.ok(j.includes(`'${r}'`), r);
  assert.match(t, /from = "\/resena\/\*"\s*\n\s*to = "https:\/\/deus-band\.onrender\.com\/resena\/:splat"\s*\n\s*status = 200/);
  assert.ok(!/innerHTML = [^;]*(q\.get|x\.j|\.value)/.test(j), 'nada de lo que viene en el link o del servidor entra como HTML');
});

test('en el panel hay que aprobarlas, y en la web dicen «Compra verificada»', () => {
  const a = leer('admin.html'), i = leer('index.html'), s = leer('server.js');
  assert.match(a, /<div class="rp-aprobar" id="rp-aprobar-caja" style="display:none">/);
  assert.match(a, /rpBoton\('Publicar', 'Publicar la reseña de '\+x\.autor/);
  assert.match(a, /'sec-resenas': PEND\.resenas \? PEND\.resenas \+ ' por aprobar' : ''/);
  assert.match(i, /if\(r\.verificada\)\{[^\n]*ok\.textContent='✓ Compra verificada'/);
  assert.match(s, /guardarResena: d => resenas\.crear\(d, \{ porAprobar: true \}\)/);
  assert.match(s, /if \(IS_PROD\) pedirResena_\.iniciar\(pedirResena\);/);
  assert.match(leer('services/email.js'), /href="https:\/\/deusbrand\.cl\/admin#sec-resenas"/, 'el aviso al dueño lleva al panel');
});
