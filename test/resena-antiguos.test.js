'use strict';
// La reseña a los compradores antiguos (30-dic-2026, «arma los dos»): una sola vuelta, de todas las pasarelas, a quien
// compró una banda y nunca recibió el correo de reseñas. Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const pr = require('../services/pedir-resena');
const { crearServicio } = require('../services/resenas');
const email = require('../services/email');
const { RESPALDOS } = require('../services/correo');

const AHORA = Date.parse('2026-12-30T15:00:00Z'); // miércoles a las 12:00 en Chile
const DIA = 86400000;
const hace = d => new Date(AHORA - d * DIA).toISOString();
const compra = (n, extra = {}) => ({ email: `cliente${n}@example.com`, nombre: 'Javiera Muñoz Rojas', orden: 'deus-' + (1000 + n), fecha: hace(20 + n / 100), conBanda: true, ...extra });
// Un pedido de Mercado Pago entregado (el correo de siempre).
const pedido = (n, extra = {}) => ({ id: 'DB-' + n, preference_id: 'PRB-' + n, created_at: '2026-12-22T15:00:00.000Z', status: 'paid', color: 'Negro', total: 49900,
  customer: { name: 'Camila Pérez Soto', email: `camila${n}@example.com` }, shipping: { address: { region: 'Metropolitana', commune: 'Ñuñoa' } }, envio: { numero: String(285000000 + n) }, ...extra });
const envio = (n, extra = {}) => ({ of: String(285000000 + n), cliente: 'Camila Perez', emision: '2026-12-23', estado: 'Entregado', entregado: '2026-12-26', ...extra });

function memoria(inicial = {}) {
  const datos = JSON.parse(JSON.stringify(inicial));
  return { datos, load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
}
async function armar({ compras = [], pedidos = [], filas = [], bajas = [], enviar, ...extra } = {}) {
  const m = memoria({ 'pedir-resena.json': { desde: '2026-12-27', pedidos: {}, fallidos: {}, enviados: 0, ultimo: null } }), salieron = [], reloj = { t: AHORA };
  const resenas = crearServicio(m); await resenas.init();
  const lista = { compras, pedidos, filas };
  const s = pr.crear({
    load: m.load, save: m.save, ahora: () => reloj.t, pedidos: () => lista.pedidos, ventas: () => [], filas: () => lista.filas, compras: () => lista.compras,
    bajas: async () => bajas, enviar: enviar || (async d => { salieron.push(d); return { ok: true, status: 200 }; }),
    guardarResena: d => resenas.crear(d, { porAprobar: true }), borrarResena: id => resenas.borrar(id), siguePorAprobar: id => resenas.siguePorAprobar(id), ...extra
  });
  return { s, m, resenas, salieron, reloj, lista };
}
const clave = d => Object.fromEntries(new URLSearchParams(d.link.split('#')[1]));
const antiguos = l => l.filter(d => d.antiguo);

test('no sale nada hasta que el dueño aprieta «Enviar»', async () => {
  const { s, salieron } = await armar({ compras: [compra(1), compra(2)] });
  for (let i = 0; i < 3; i++) assert.strictEqual((await s.revisar()).antiguos, 0);
  assert.strictEqual(salieron.length, 0);
  const v = await s.vistaAntiguos();
  assert.deepStrictEqual([v.inicio, v.listos, v.esperan, v.enviados], [null, 2, 0, 0]);
  await s.iniciarAntiguos();
  await s.revisar();
  assert.deepStrictEqual(salieron.map(d => d.email).sort(), ['cliente1@example.com', 'cliente2@example.com']);
});

test('a quién: una vez por persona, con banda, su última compra hace 12 días o más; sin bajas, sin respaldos y sin quien ya lo recibió', async () => {
  const compras = [
    compra(1, { email: 'ana.perez@gmail.com', fecha: hace(40), orden: 'deus-1' }),
    compra(2, { email: 'anaperez@gmail.com', fecha: hace(15), orden: 'deus-2', nombre: 'Ana Pérez' }), // la misma persona, compró de nuevo
    compra(3, { fecha: hace(5) }),                          // hace menos de 12 días: espera
    compra(4, { conBanda: false }),                         // solo correas
    compra(5, { email: 'pe.dro@gmail.com' }),               // se dio de baja (la baja se guarda sin los puntos)
    compra(6, { email: RESPALDOS[0] }),                     // no dejó correo: el de la tienda
    compra(7, { orden: '' }),                               // sin orden
    compra(8, { email: 'camila1@example.com' })             // ya recibió el correo de siempre (Mercado Pago)
  ];
  const { s, salieron } = await armar({ compras, pedidos: [pedido(1)], filas: [envio(1)], bajas: ['pedro@gmail.com'] });
  await s.revisar(); // el correo de siempre a camila1
  assert.deepStrictEqual(salieron.map(d => d.email), ['camila1@example.com']);
  await s.iniciarAntiguos();
  await s.revisar();
  assert.deepStrictEqual(antiguos(salieron).map(d => [d.email, d.nombre]), [['anaperez@gmail.com', 'Ana']]);
  assert.match(antiguos(salieron)[0].link, /^https:\/\/deusbrand\.cl\/resena\.html#p=t-deus-2&k=[0-9a-f]{32}&n=Ana%20P\.$/);
  const v = await s.vistaAntiguos();
  assert.deepStrictEqual([v.enviados, v.listos, v.esperan], [1, 0, 1]);
  assert.strictEqual(v.terminado, null, 'queda uno esperando sus 12 días');
});

test('la lista queda fija al apretar «Enviar», y el correo de siempre no repite a quien ya lo recibió como antiguo', async () => {
  const { s, salieron, reloj, lista } = await armar({ compras: [compra(1)] });
  await s.iniciarAntiguos();
  await s.revisar();
  lista.compras.push(compra(2, { fecha: new Date(AHORA + 60000).toISOString() })); // compró después de «Enviar»
  reloj.t += 20 * DIA;
  await s.revisar();
  assert.deepStrictEqual(antiguos(salieron).map(d => d.email), ['cliente1@example.com']);
  // camila9 recibe el de antiguos y después su pedido de Mercado Pago llega a su casa.
  const s2 = await armar({ compras: [compra(9, { email: 'camila9@example.com', fecha: hace(30) })], pedidos: [pedido(9, { created_at: hace(1) })], filas: [envio(9, { emision: '2026-12-29', entregado: '2026-12-30' })] });
  await s2.s.iniciarAntiguos();
  await s2.s.revisar();
  assert.deepStrictEqual(s2.salieron.map(d => [d.email, !!d.antiguo]), [['camila9@example.com', true]]);
  s2.reloj.t += 3 * DIA;
  await s2.s.revisar();
  assert.strictEqual(s2.salieron.length, 1, 'un solo correo por persona');
});

test('de a 12 por vuelta y hasta 150 al día, los más nuevos primero; no le quita cupo al correo de siempre', async () => {
  const compras = Array.from({ length: 400 }, (_, i) => compra(i + 1));
  const { s, salieron, reloj } = await armar({ compras, pedidos: [pedido(1)], filas: [envio(1)] });
  await s.iniciarAntiguos();
  let vueltas = 0;
  while ((await s.revisar()).antiguos) vueltas++;
  assert.strictEqual(antiguos(salieron).length, 150);
  assert.strictEqual(vueltas, 13, 'de a 12');
  assert.strictEqual(antiguos(salieron)[0].email, 'cliente1@example.com', 'la compra más nueva primero');
  assert.ok(salieron.some(d => d.email === 'camila1@example.com' && !d.antiguo), 'el de siempre salió igual');
  reloj.t += DIA;
  while ((await s.revisar()).antiguos) { /* el segundo día */ }
  reloj.t += DIA;
  while ((await s.revisar()).antiguos) { /* el tercero */ }
  assert.strictEqual(antiguos(salieron).length, 400);
  assert.strictEqual(new Set(antiguos(salieron).map(d => d.email)).size, 400, 'nadie dos veces');
  await s.revisar();
  assert.ok((await s.vistaAntiguos()).terminado);
});

test('en pausa no sale, y sin cupo en Resend sigue en la próxima vuelta', async () => {
  let cuota = true;
  const salieron = [];
  const { s } = await armar({ compras: [compra(1), compra(2)], enviar: async d => (cuota ? { ok: false, status: 429 } : (salieron.push(d), { ok: true })) });
  await s.iniciarAntiguos();
  await s.revisar();
  assert.strictEqual((await s.vistaAntiguos()).enviados, 0);
  await s.pausarAntiguos(true);
  cuota = false;
  await s.revisar();
  assert.strictEqual(salieron.length, 0);
  await s.pausarAntiguos(false);
  await s.revisar();
  assert.strictEqual(salieron.length, 2);
});

test('su reseña queda por aprobar con «Compra verificada» y su nombre como sale en la web; lo guardado no lleva correos', async () => {
  const { s, salieron, resenas, m } = await armar({ compras: [compra(1)] });
  await s.iniciarAntiguos();
  await s.revisar();
  const q = clave(salieron[0]);
  assert.deepStrictEqual(await s.consultar(q), { ok: true, yaEnvio: false });
  const r = await s.recibir({ ...q, estrellas: 5, texto: 'La uso hace un mes, impecable.', autor: '' });
  assert.strictEqual(r.resena.autor, 'Javiera M.');
  assert.deepStrictEqual(resenas.todas().map(x => [x.visible, x.pendiente, x.verificada]), [[false, true, true]]);
  const v = await s.vistaAntiguos();
  assert.deepStrictEqual([v.respondieron, v.estrellas], [1, 5]);
  assert.strictEqual((await s.estado()).respondieron, 0, 'no se mezcla con el correo de siempre');
  assert.ok(!JSON.stringify(m.datos['pedir-resena.json']).includes('@'), 'lo guardado no lleva correos');
  assert.ok(!JSON.stringify(v).includes('@'));
});

test('la prueba al dueño: el link sirve, pero lo que mande no queda como reseña ni cuenta', async () => {
  const { s, salieron, resenas } = await armar({ compras: [compra(1)] });
  await s.probarAntiguo('dueno@example.com');
  assert.deepStrictEqual([salieron.length, salieron[0].email, salieron[0].prueba, salieron[0].antiguo], [1, 'dueno@example.com', true, true]);
  const q = clave(salieron[0]);
  assert.match(q.p, /^prueba-[0-9a-f]{10}$/);
  assert.deepStrictEqual(await s.consultar(q), { ok: true, yaEnvio: false });
  assert.deepStrictEqual(await s.recibir({ ...q, estrellas: 5, texto: 'Prueba del dueño' }), { ok: true, prueba: true });
  assert.strictEqual(resenas.todas().length, 0);
  const v = await s.vistaAntiguos();
  assert.deepStrictEqual([v.inicio, v.enviados, v.listos], [null, 0, 1], 'no empieza nada');
});

test('el correo para los antiguos dice «Ya llevas un tiempo» y no nombra un color', () => {
  const h = email.htmlPedirResena({ email: 'cliente1@example.com', nombre: 'Javiera', color: null, link: 'https://deusbrand.cl/resena.html#p=t-deus-1001&k=x&n=', antiguo: true });
  assert.match(h, /Ya llevas un tiempo con tu DEUS Band/);
  assert.ok(!/unos días/.test(h));
  const n = email.htmlPedirResena({ email: 'cliente1@example.com', nombre: 'Javiera', color: 'Negro', link: 'https://deusbrand.cl/resena.html#p=PRB-1&k=x&n=' });
  assert.match(n, /Ya llevas unos días con tu DEUS Band/);
});

test('rápido con cientos: 800 compras, 488 pedidos y 803 envíos', async () => {
  const compras = Array.from({ length: 800 }, (_, i) => compra(i + 1, { email: `c${i}@${i % 2 ? 'gmail.com' : 'example.com'}` }));
  const pedidos = Array.from({ length: 488 }, (_, i) => pedido(i + 1, { customer: { name: 'Ana Pérez', email: `c${i * 2}@example.com` } }));
  const filas = Array.from({ length: 803 }, (_, i) => envio(i + 1, { entregado: i % 3 ? '2026-12-26' : undefined, estado: i % 3 ? 'Entregado' : 'Tránsito' }));
  const { s } = await armar({ compras, pedidos, filas });
  const m0 = process.memoryUsage().heapUsed, t0 = process.hrtime.bigint();
  await s.iniciarAntiguos();
  for (let i = 0; i < 5; i++) await s.revisar();
  const v = await s.vistaAntiguos();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6, mb = (process.memoryUsage().heapUsed - m0) / 1048576;
  assert.ok(v.enviados > 0 && v.listos > 300, JSON.stringify(v));
  assert.ok(ms < 3000, 'tardó ' + Math.round(ms) + ' ms');
  assert.ok(mb < 150, 'usó ' + Math.round(mb) + ' MB');
});

// El dueño pidió mandarla (30-dic-2026: «enviale a la mayoría de compradores el correo»): parte sola al publicarse.
test('por pedido del dueño parte sola una vez: si ya partió o la pausó, no la toca, y sin ventas cargadas no la da por terminada', async () => {
  const { s, salieron, m, lista } = await armar({ compras: [compra(1), compra(2)] });
  const v = await s.iniciarAntiguos(true);
  assert.ok(v.inicio, 'partió');
  await s.revisar();
  assert.strictEqual(antiguos(salieron).length, 2);
  await s.pausarAntiguos(true);
  const inicio = m.datos['pedir-resena.json'].antiguos.inicio;
  const otra = await s.iniciarAntiguos(true); // el servidor se reinicia
  assert.strictEqual(otra.pausa, true, 'la pausa del dueño se respeta');
  assert.strictEqual(m.datos['pedir-resena.json'].antiguos.inicio, inicio, 'la lista sigue siendo la del primer día');
  // Si al partir las ventas todavía no están cargadas, espera: no la cierra sin haberle escrito a nadie.
  const b = await armar({ compras: [] });
  await b.s.iniciarAntiguos(true);
  await b.s.revisar();
  assert.strictEqual(b.m.datos['pedir-resena.json'].antiguos.terminado, undefined);
  b.lista.compras = [compra(3)];
  await b.s.revisar();
  assert.strictEqual(antiguos(b.salieron).length, 1, 'cuando llegan las ventas, sale');
  lista.compras = [];
});

test('el servidor la inicia solo al publicarse y solo hasta el 31-dic-2026; «¿Qué te faltó?» sigue esperando su «Enviar»', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  const i = src.indexOf("if (IS_PROD && Date.now() < Date.parse('2027-01-01T03:00:00Z')) {");
  assert.ok(i > 0, 'con fecha de término');
  assert.ok(src.slice(i, i + 200).includes('pedirResena.iniciarAntiguos(true)'), 'solo si no había partido');
  assert.ok(!/queFalto\.iniciar\(\)/.test(src.replace(/if \(que === 'falto'\) await queFalto\.iniciar\(\);/, '')), '«¿Qué te faltó?» solo con su botón');
});
