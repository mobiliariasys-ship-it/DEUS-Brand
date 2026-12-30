'use strict';
// El correo que pide la reseña también para los que pagan con Webpay o Flow (pedido del dueño, 30-dic-2026: «Arreglar
// Webpay y Flow»). Sus pedidos no quedan en pedidos.json: salen de su venta y su ticket. Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const pr = require('../services/pedir-resena');
const { crearServicio } = require('../services/resenas');
const metrics = require('../services/metrics');

const AHORA = Date.parse('2026-12-30T15:00:00Z'); // miércoles a las 12:00 en Chile
const DIA = 86400000;
const hace = d => new Date(AHORA - d * DIA).toISOString();
// Una compra de Webpay (metrics.comprasConCorreo) y su envío de Starken, entregado hace 3 días.
const compra = (n, extra = {}) => ({ email: `webpay${n}@example.com`, nombre: 'Camila Pérez Soto', orden: 'deus-' + (1700000000000 + n), fecha: hace(8),
  conBanda: true, metodo: 'Flow', comuna: '', color: '', ...extra });
const envio = (n, extra = {}) => ({ of: String(286000000 + n), cliente: 'Camila Perez', comuna: 'Ñuñoa', emision: '2026-12-23', estado: 'Entregado', entregado: '2026-12-27', ...extra });
const pedidoMP = (n, extra = {}) => ({ id: 'DB-' + n, preference_id: 'PRB-' + n, created_at: hace(8), status: 'paid', color: 'Negro', total: 68990,
  customer: { name: 'Camila Pérez Soto', email: `mp${n}@example.com` }, shipping: { address: { commune: 'Ñuñoa' } }, ...extra });

function memoria(inicial = {}) {
  const datos = JSON.parse(JSON.stringify(inicial));
  return { datos, load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
}
async function armar({ compras = [], pedidos = [], filas = [], guardados = [], hechos = {}, ...extra } = {}) {
  const m = memoria({ 'pedir-resena.json': { desde: '2026-12-27', pedidos: hechos, fallidos: {}, enviados: 0, ultimo: null } }), salieron = [];
  const resenas = crearServicio(m); await resenas.init();
  const s = pr.crear({
    load: m.load, save: m.save, ahora: () => AHORA, pedidos: () => pedidos, ventas: () => [], filas: () => filas,
    compras: () => compras, pasarela: async () => guardados,
    enviar: async d => { salieron.push(d); return { ok: true, status: 200 }; },
    guardarResena: d => resenas.crear(d, { porAprobar: true }), borrarResena: id => resenas.borrar(id), siguePorAprobar: id => resenas.siguePorAprobar(id), ...extra
  });
  return { s, m, resenas, salieron };
}
const clave = d => Object.fromEntries(new URLSearchParams(d.link.split('#')[1]));

test('el que pagó con Webpay recibe su correo 2 días después de que Starken dice «Entregado», y su reseña queda verificada', async () => {
  const { s, m, resenas, salieron } = await armar({ compras: [compra(1)], filas: [envio(1)] });
  const r = await s.revisar();
  assert.strictEqual(r.enviados, 1);
  assert.strictEqual(salieron[0].email, 'webpay1@example.com');
  assert.strictEqual(salieron[0].nombre, 'Camila', 'lo saluda por su primer nombre');
  const q = clave(salieron[0]);
  assert.strictEqual(q.p, 'f-deus-1700000000001', 'el link lleva su n° de orden, no su correo');
  assert.strictEqual(q.n, 'Camila P.');
  const guardado = JSON.stringify(m.datos['pedir-resena.json']);
  assert.ok(!guardado.includes('@'), 'lo guardado no lleva correos');
  assert.strictEqual(m.datos['pedir-resena.json'].pedidos[q.p].f, 1, 'anotado como de Webpay o Flow');
  const e = await s.estado();
  assert.deepStrictEqual(e.webpayFlow, { enviados: 1, respondieron: 0, porMandar: 0 });

  const x = await s.recibir({ p: q.p, k: q.k, estrellas: 5, texto: 'Me encantó, duermo mejor' });
  assert.ok(x.ok && x.resena, 'su reseña llega');
  assert.strictEqual(x.resena.autor, 'Camila P.', 'con su nombre aunque su pedido no esté en pedidos.json');
  assert.ok(resenas.siguePorAprobar(x.resena.id), 'por aprobar en el panel');
  assert.strictEqual((await s.estado()).webpayFlow.respondieron, 1);
});

test('nunca por la fecha estimada, nunca antes de los 2 días y nunca pasados los 21', async () => {
  for (const f of [envio(1, { estado: 'En tránsito', entregado: undefined, entrega: '2026-12-26' }), envio(1, { entregado: '2026-12-29' }), envio(1, { emision: '2026-12-01', entregado: '2026-12-05' })]) {
    const { s, salieron } = await armar({ compras: [compra(1, { fecha: hace(30) })], filas: [f] });
    await s.revisar();
    assert.strictEqual(salieron.length, 0, JSON.stringify(f));
  }
});

test('solo Webpay y Flow con banda: ni Mercado Pago (va por su pedido), ni ventas a mano, ni solo correas, ni sin correo', async () => {
  const compras = [compra(1, { metodo: 'MercadoPago' }), compra(2, { metodo: 'Manual' }), compra(3, { conBanda: false }), compra(4, { email: '' })];
  const { s, salieron } = await armar({ compras, filas: [1, 2, 3, 4].map(n => envio(n)) });
  await s.revisar();
  assert.strictEqual(salieron.length, 0);
});

test('si se duda de quién es el envío, no le escribe a nadie', async () => {
  // Dos Camila Pérez Soto pagaron con Webpay esos días y hay un solo envío.
  const dos = await armar({ compras: [compra(1), compra(2)], filas: [envio(1)] });
  await dos.s.revisar();
  assert.strictEqual(dos.salieron.length, 0, 'el envío calza con las dos');
  // Solo dejó su primer nombre: sirve si la comuna del pedido que guardó la pasarela es la del envío.
  const solo = compra(3, { nombre: 'Victor' }), fila = envio(3, { cliente: 'Victor Lagos', comuna: 'Maipú' });
  const sin = await armar({ compras: [solo], filas: [fila] });
  await sin.s.revisar();
  assert.strictEqual(sin.salieron.length, 0, 'sin comuna no hay cómo saber');
  const guardados = [{ pasarela: 'flow', orden: solo.orden, guardado: hace(8), pedido: { color: 'Negro', customer: { name: 'Victor' }, shipping: { address: { commune: 'Maipú' } } } }];
  const con = await armar({ compras: [solo], filas: [fila], guardados });
  await con.s.revisar();
  assert.strictEqual(con.salieron.length, 1, 'con la comuna de la pasarela sí');
  assert.strictEqual(con.salieron[0].color, 'Negro', 'y su color');
  const otra = await armar({ compras: [{ ...solo, comuna: 'Maipú' }], filas: [fila] });
  await otra.s.revisar();
  assert.strictEqual(otra.salieron.length, 1, 'o con la comuna que guardó la venta');
});

test('uno por persona: probó con Mercado Pago y pagó con Webpay, o ya le llegó el de compradores antiguos', async () => {
  // El pedido de Mercado Pago ya cuenta como pagado (con esta venta): no entra dos veces, o el envío calzaría con los dos.
  const mp = pedidoMP(1, { customer: { name: 'Camila Pérez Soto', email: 'webpay1@example.com' } });
  const a = await armar({ pedidos: [mp], compras: [compra(1)], filas: [envio(1)] });
  await a.s.revisar();
  assert.strictEqual(a.salieron.length, 1, 'le llega una vez');
  assert.strictEqual(clave(a.salieron[0]).p, 'PRB-1', 'por su pedido de Mercado Pago, que tiene todos sus datos');
  // Mismo nombre y apellido, otro correo, a 2 días: la misma compra.
  const b = await armar({ pedidos: [pedidoMP(2)], compras: [compra(2, { fecha: hace(6) })], filas: [envio(2)] });
  await b.s.revisar();
  assert.strictEqual(b.salieron.length, 1);
  // Ya recibió el de compradores antiguos (queda su huella): este no sale.
  const primero = await armar({ compras: [compra(3)], filas: [envio(3)] });
  await primero.s.revisar();
  const hechos = { 't-otra': { ...Object.values(primero.m.datos['pedir-resena.json'].pedidos)[0], antiguo: 1 } };
  const c = await armar({ compras: [compra(3)], filas: [envio(3)], hechos });
  await c.s.revisar();
  assert.strictEqual(c.salieron.length, 0, 'ya le llegó uno');
  // Y al revés: después del de Webpay, la vuelta de antiguos no le escribe.
  const r = pr.elegirAntiguos({ compras: [{ ...compra(3), fecha: hace(20) }], pedidos: [], hechos: primero.m.datos['pedir-resena.json'].pedidos, ahora: AHORA });
  assert.strictEqual(r.listos.length, 0);
});

test('el primer nombre y la comuna no bastan si los dos traen apellido: «Felipe Soto» no es «Felipe Pizarro»', async () => {
  // El envío de Felipe Pizarro (una venta que no es de la web) salió a Ñuñoa, y un Felipe Soto de Ñuñoa compró esos días.
  const mp = pedidoMP(1, { customer: { name: 'Felipe Soto Rojas', email: 'felipe@example.com' } });
  const a = await armar({ pedidos: [mp], filas: [envio(1, { cliente: 'Felipe Pizarro' })] });
  await a.s.revisar();
  assert.strictEqual(a.salieron.length, 0, 'no le pregunta por una banda que no le llegó');
  // Si en la web dejó solo «Felipe», sí sirve su primer nombre con la comuna.
  const b = await armar({ pedidos: [pedidoMP(2, { customer: { name: 'Felipe', email: 'felipe@example.com' } })], filas: [envio(2, { cliente: 'Felipe Pizarro' })] });
  await b.s.revisar();
  assert.strictEqual(b.salieron.length, 1);
});

// Nombres y comunas variados, como en la tienda: cada uno con su envío, y se revisa que el correo le llegue a su dueño.
test('con todos los pedidos, ventas y envíos de la tienda (y los de Webpay) no ahoga al servidor ni confunde personas', async () => {
  const D = DIA, dia = t => new Date(t).toISOString().slice(0, 10);
  const N = ['Camila', 'Pedro', 'Ana', 'Luis', 'Diego', 'Sofía', 'Javiera', 'Tomás', 'Valentina', 'Matías', 'Isidora', 'Benjamín', 'Antonia', 'Joaquín', 'Florencia', 'Vicente', 'Martina', 'Agustín', 'Catalina', 'Felipe', 'Josefa', 'Ignacio', 'Fernanda', 'Cristóbal'];
  const A = ['Pérez', 'Soto', 'Rojas', 'Díaz', 'Fuentes', 'Núñez', 'Lara', 'Muñoz', 'Reyes', 'Castro', 'Vargas', 'Torres', 'Silva', 'Morales', 'Herrera', 'Medina', 'Bravo', 'Cortés', 'Contreras', 'Sepúlveda', 'Espinoza', 'Valenzuela', 'Araya', 'Tapia', 'Figueroa', 'Carrasco', 'Navarro', 'Gutiérrez', 'Salazar', 'Pizarro', 'Orellana', 'Cáceres', 'Riquelme', 'Jara', 'Vega', 'Olivares', 'Campos', 'Leiva', 'Godoy', 'Aguilera'];
  const C = ['Ñuñoa', 'Maipú', 'Puente Alto', 'La Florida', 'Providencia', 'Las Condes', 'Viña del Mar', 'Concepción', 'Temuco', 'Antofagasta', 'La Serena', 'Rancagua', 'Talca', 'Arica', 'Iquique', 'Valdivia', 'Osorno', 'Puerto Montt', 'Chillán', 'Curicó', 'Quilpué', 'San Bernardo', 'Peñalolén', 'Macul', 'Recoleta', 'Independencia', 'Santiago', 'Vitacura', 'Lo Barnechea', 'Pudahuel'];
  const nombre = i => N[i % 24] + ' ' + A[Math.floor(i / 24) % 40] + ' ' + A[(i * 7) % 40], comuna = i => C[(i * 13) % 30];
  const pedidos = [...Array(488)].map((_, i) => pedidoMP(i + 1, { created_at: new Date(AHORA - (488 - i) * D / 8).toISOString(), customer: { name: nombre(800 + i), email: 'c' + i + '@example.com' },
    shipping: { address: { commune: comuna(800 + i) } }, ...(i % 2 ? { envio: { numero: String(286000001 + i) } } : {}) }));
  const compras = [...Array(800)].map((_, i) => compra(i, { fecha: new Date(AHORA - (800 - i) * D / 8).toISOString(), nombre: nombre(i), metodo: i % 2 ? 'Flow' : 'MercadoPago' }));
  const deFlow = compras.filter(c => c.metodo === 'Flow');
  const guardados = deFlow.slice(-40).map(c => ({ pasarela: 'flow', orden: c.orden, guardado: c.fecha, pedido: { color: 'Negro', customer: { name: c.nombre }, shipping: { address: { commune: comuna(Number(c.orden.slice(5)) - 1700000000000) } } } }));
  const suyo = (t, of, quien, co) => envio(0, { of: String(of), cliente: quien.split(' ').slice(0, 2).join(' '), comuna: co, emision: dia(t + D), entregado: dia(t + 3 * D) });
  const dueno = new Map();
  const filas = pedidos.map((p, i) => { dueno.set(String(286000001 + i), p.preference_id); return suyo(Date.parse(p.created_at), 286000001 + i, p.customer.name, p.shipping.address.commune); })
    .concat(deFlow.map((c, i) => { dueno.set(String(286005001 + i), 'f-' + c.orden); return suyo(Date.parse(c.fecha), 286005001 + i, c.nombre, comuna(Number(c.orden.slice(5)) - 1700000000000)); }));
  const Real = Intl.DateTimeFormat;
  let armados = 0;
  Intl.DateTimeFormat = function (...a) { armados++; return new Real(...a); };
  try {
    global.gc && global.gc();
    const m0 = process.memoryUsage().heapUsed, t0 = Date.now();
    const r = pr.elegir({ pedidos, otros: pr.deOtrasPasarelas(compras, guardados), ventas: [], filas, desde: '2026-12-27', ahora: AHORA });
    const ms = Date.now() - t0, mb = (process.memoryUsage().heapUsed - m0) / 1048576;
    assert.ok(ms < 1500, 'demoró ' + ms + ' ms');
    assert.ok(mb < 150, 'gastó ' + mb.toFixed(0) + ' MB');
    assert.ok(armados <= 5, 'armó ' + armados + ' calendarios');
    const flow = r.enviar.filter(x => x.pedido.pasarela === 'flow').length;
    assert.ok(flow > 20 && r.enviar.length - flow > 40, 'encuentra a los de Webpay (' + flow + ') y a los de Mercado Pago (' + (r.enviar.length - flow) + ')');
    const ajenos = r.enviar.filter(x => dueno.get(x.fila.of) !== x.pedido.preference_id).length;
    assert.strictEqual(ajenos, 0, ajenos + ' correos a quien no era el dueño del envío');
  } finally { Intl.DateTimeFormat = Real; }
});

test('la venta de Webpay guarda su comuna y su color, y comprasConCorreo los entrega con el medio', () => {
  const orden = 'deus-prueba-wf-' + Date.now();
  metrics.registrarVenta({ monto: 68990, metodo: 'Flow', nombre: 'Prueba Webpay Flow', orden, email: 'prueba-wf@example.com', unidades: 1, comuna: 'Ñuñoa', color: 'Negro' });
  let c = metrics.comprasConCorreo().find(x => x.orden === orden);
  assert.deepStrictEqual({ metodo: c.metodo, comuna: c.comuna, color: c.color, conBanda: c.conBanda }, { metodo: 'Flow', comuna: 'Ñuñoa', color: 'Negro', conBanda: true });
  // Pagó sin dejar la dirección y la completó después.
  const sinDatos = orden + '-b';
  metrics.registrarVenta({ monto: 68990, metodo: 'Flow', nombre: 'Prueba', orden: sinDatos, email: 'prueba-wf2@example.com', unidades: 1 });
  assert.strictEqual(metrics.comprasConCorreo().find(x => x.orden === sinDatos).comuna, '');
  metrics.completarVenta(sinDatos, { nombre: 'Prueba Webpay Flow', email: 'prueba-wf2@example.com', comuna: 'Maipú' });
  c = metrics.comprasConCorreo().find(x => x.orden === sinDatos);
  assert.strictEqual(c.comuna, 'Maipú');
  assert.strictEqual(c.nombre, 'Prueba Webpay Flow');
});
