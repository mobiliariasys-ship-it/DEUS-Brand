'use strict';
// Correo al comprador con su N° de seguimiento de Starken, solo (pedido del
// dueño, 15-dic-2026): solo envíos NUEVOS (no los que ya estaban pagados),
// solo los de CONTADO (nunca POR PAGAR) y solo si el envío calza con UN pedido.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const aviso = require('../services/aviso-seguimiento');
const et = require('../services/etiquetas-starken');

const T = Date.parse('2026-12-15T15:00:00Z'); // 12:00 en Chile
const pedido = (id, nombre, comuna, fecha, extra = {}) => ({
  preference_id: id, created_at: fecha, status: 'paid', color: 'negra',
  customer: { name: nombre, email: id + '@prueba.cl' },
  shipping: { carrier: 'Starken', address: { commune: comuna } }, ...extra,
});
const fila = (of, cliente, comuna, emision, pago = 'contado') => ({ of, cliente, comuna, emision, pago, etiqueta: true });

function armar({ pedidos, filas, horario = true }) {
  const datos = {}, enviados = [], novedades = [];
  const s = aviso.crear({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => T,
    filas: () => filas,
    pedidos: () => pedidos,
    ventas: () => [],
    enviar: async (p, f) => { enviados.push([p.customer.email, f.of]); return true; },
    marcar: (p, f) => { p.status = 'enviado'; p.envio = { numero: f.of }; },
    novedad: n => novedades.push(n),
    enHorario: () => horario,
  });
  return { s, datos, enviados, novedades };
}

test('los envíos que ya estaban (ya pagados) no se avisan: solo los nuevos desde ahora', async () => {
  const pedidos = [pedido('ana', 'Ana Rojas', 'Temuco', '2026-12-13T12:00:00Z'), pedido('beto', 'Beto Soto', 'Chillan', '2026-12-14T12:00:00Z')];
  const filas = [fila('100000001', 'Ana Rojas', 'Temuco', '2026-12-14')];
  const h = armar({ pedidos, filas });
  assert.deepStrictEqual(await h.s.revisar(), { ok: true, enviados: 0, ofs: [], dudosos: 0, ofsDudosos: [] });
  assert.deepStrictEqual(h.datos[aviso.CLAVE].base, ['100000001'], 'la primera vez guarda los que ya estaban');
  assert.deepStrictEqual(h.enviados, []);
  // Llega una etiqueta nueva de Beto: a él sí.
  filas.push(fila('100000002', 'Beto Soto', 'Chillan', '2026-12-15'));
  assert.strictEqual((await h.s.revisar()).enviados, 1);
  assert.deepStrictEqual(h.enviados, [['beto@prueba.cl', '100000002']]);
  assert.strictEqual(pedidos[1].status, 'enviado', 'queda como enviado, igual que con «Avisar al cliente»');
  assert.strictEqual((await h.s.revisar()).enviados, 0, 'una sola vez');
  assert.deepStrictEqual(await h.s.estado().then(e => [e.activo, e.enviados]), [true, 1]);
});

test('solo los envíos de CONTADO: nunca los POR PAGAR ni los que no se sabe', async () => {
  const pedidos = [pedido('caro', 'Caro Diaz', 'Talca', '2026-12-14T12:00:00Z'), pedido('dani', 'Dani Paz', 'Arica', '2026-12-14T12:00:00Z'), pedido('eli', 'Eli Mora', 'Osorno', '2026-12-14T12:00:00Z')];
  const filas = [];
  const h = armar({ pedidos, filas });
  assert.strictEqual((await h.s.revisar()).ok, false, "sin envíos cargados todavía no arranca")
  filas.push(fila('900000000', 'Otra Persona', 'Lota', '2026-12-10'));
  await h.s.revisar();
  filas.push(fila('200000001', 'Caro Diaz', 'Talca', '2026-12-15', 'por-pagar'), fila('200000002', 'Dani Paz', 'Arica', '2026-12-15', ''), fila('200000003', 'Eli Mora', 'Osorno', '2026-12-15', 'contado'));
  await h.s.revisar();
  assert.deepStrictEqual(h.enviados, [['eli@prueba.cl', '200000003']]);
  assert.notStrictEqual(pedidos[0].status, 'enviado');
});

test('si el envío calza con dos pedidos (o el pedido con dos envíos) no se manda y avisa a la IA una vez', async () => {
  const pedidos = [pedido('f1', 'Fran Lagos', 'Lota', '2026-12-13T12:00:00Z'), pedido('f2', 'Fran Lagos', 'Lota', '2026-12-14T12:00:00Z')];
  const filas = [fila('900000000', 'Otra Persona', 'Lota', '2026-12-10')];
  const h = armar({ pedidos, filas });
  await h.s.revisar();
  filas.push(fila('300000001', 'Fran Lagos', 'Lota', '2026-12-15'));
  assert.deepStrictEqual(await h.s.revisar(), { ok: true, enviados: 0, ofs: [], dudosos: 1, ofsDudosos: ['300000001'] });
  assert.deepStrictEqual(h.enviados, []);
  assert.strictEqual(h.novedades.length, 1);
  assert.match(h.novedades[0].texto, /Fran \(N° 300000001\)/);
  await h.s.revisar();
  assert.strictEqual(h.novedades.length, 1, 'la IA se entera una vez');
});

test('no se avisa fuera de horario, ni un envío viejo, ni un pedido sin pagar o por otra empresa', async () => {
  const pedidos = [
    pedido('g', 'Gabi Nunez', 'Lebu', '2026-12-01T12:00:00Z'),
    pedido('h', 'Hugo Vera', 'Angol', '2026-12-14T12:00:00Z', { status: 'pending' }),
    pedido('i', 'Ines Toro', 'Tome', '2026-12-14T12:00:00Z', { shipping: { carrier: 'Chilexpress', address: { commune: 'Tome' } } }),
    pedido('j', 'Juan Rios', 'Coronel', '2026-12-14T12:00:00Z'),
  ];
  const filas = [fila('900000000', 'Otra Persona', 'Lota', '2026-12-10')];
  const h = armar({ pedidos, filas, horario: false });
  await h.s.revisar();
  filas.push(fila('400000001', 'Gabi Nunez', 'Lebu', '2026-12-05'), fila('400000002', 'Hugo Vera', 'Angol', '2026-12-15'),
    fila('400000003', 'Ines Toro', 'Tome', '2026-12-15'), fila('400000004', 'Juan Rios', 'Coronel', '2026-12-15'));
  assert.strictEqual((await h.s.revisar()).motivo, 'fuera de horario');
  assert.deepStrictEqual(h.enviados, []);
  const r = aviso.elegir({ pedidos, ventas: [], filas, base: new Set(['900000000']), ahora: T });
  assert.deepStrictEqual(r.enviar.map(x => x.fila.of), ['400000004'], 'solo el de Juan: emitido hace 5 días o menos, pagado y por Starken');
});

test('la etiqueta dice si es CONTADO o POR PAGAR y queda anotado en el envío', () => {
  assert.strictEqual(et.tipoPago('CONTADO'), 'contado');
  assert.strictEqual(et.tipoPago('Por Pagar'), 'por-pagar');
  assert.strictEqual(et.tipoPago('POR  PAGAR'), 'por-pagar');
  assert.strictEqual(et.tipoPago(''), '');
  assert.ok(et.ESQUEMA.properties.etiquetas.items.required.includes('pago'));
  const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'envios-starken.js'), 'utf8');
  assert.ok(src.includes("if (r.pago === 'contado' || r.pago === 'por-pagar') f.pago = r.pago;"));
});

test('el servidor lo conecta: al llegar una etiqueta, cada 15 min y en la métrica de envíos', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(server.includes("enviar: (p, f) => enviarEnvioDespachado({ email: p.customer.email, name: p.customer.name, tracking: f.of, carrier: 'Starken', color: p.color })"));
  assert.ok(server.includes('if (avisoSeguimiento) avisoSeguimiento.revisar()'));
  assert.ok(server.includes('if (IS_PROD) avisoSeguimiento_.iniciar(avisoSeguimiento);'));
  assert.ok(server.includes('avisoSeguimiento: await avisoSeguimiento.estado().catch(() => null),'));
});

// Dos intentos de MercadoPago y un pago (16-dic-2026): antes los dos salían
// pagados, el envío calzaba con dos pedidos y el correo quedaba en duda.
test('dos intentos y un pago: el envío calza con un solo pedido y el correo sale', async () => {
  const intento = (id, fecha) => pedido(id, 'Fran Vega', 'Rancagua', fecha, { status: 'pending', customer: { name: 'Fran Vega', email: 'fran@prueba.cl' } });
  const pedidos = [intento('f1', '2026-12-14T20:40:00Z'), intento('f2', '2026-12-14T20:45:00Z')];
  const filas = [fila('900000000', 'Otra Persona', 'Lota', '2026-12-10')];
  const r0 = aviso.elegir({ pedidos, ventas: [], filas, base: new Set(), ahora: T });
  assert.strictEqual(r0.enviar.length + r0.dudosos.length, 0, 'sin venta, ninguno está pagado');
  filas.push(fila('300000001', 'Fran Vega', 'Rancagua', '2026-12-15'));
  const ventas = [{ nombre: 'Fran Vega', fecha: '2026-12-14T20:47:00Z', monto: 0, metodo: 'MercadoPago' }];
  const r = aviso.elegir({ pedidos, ventas, filas, base: new Set(['900000000']), ahora: T });
  assert.strictEqual(r.dudosos.length, 0);
  assert.deepStrictEqual(r.enviar.map(e => [e.pedido.preference_id, e.fila.of]), [['f2', '300000001']]);
});
