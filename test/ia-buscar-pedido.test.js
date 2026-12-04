'use strict';
// La IA DEUS busca un pedido puntual cuando el dueño pregunta por un cliente
// (pedido del dueño, 4-dic-2026: le pidió a la IA el N° de seguimiento de un
// cliente en Starken y no pudo). Solo recibe lo que calza (hasta 5), con
// estado y N° de seguimiento: nunca la lista completa ni correo, teléfono,
// RUT o dirección. Los datos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const b = require('../services/buscar-pedido');
const a = require('../services/asistente');

const RAIZ = path.join(__dirname, '..');
const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const HORA = 3600000;
const AHORA = Date.parse('2026-12-04T17:00:00Z');

function pedido(nombre, extra = {}) {
  return {
    preference_id: 'pref-' + nombre.toLowerCase().replace(/[^a-z]+/g, '') + (extra.n || ''),
    created_at: new Date(AHORA - (extra.horas || 10) * HORA).toISOString(),
    product: 'DEUS Band', cantidad: 1, color: 'negra',
    customer: { name: nombre, email: (extra.email || nombre.split(' ')[0].toLowerCase() + '@ejemplo.cl'), phone: '+56 9 0000 0000', rut: '11.111.111-1' },
    shipping: { carrier: 'Starken', address: { street: 'Calle Inventada 123', commune: 'Ñuñoa', region: '13|Metropolitana' } },
    status: extra.status || 'paid',
    ...(extra.envio ? { envio: extra.envio } : {})
  };
}

test('busca por nombre aunque sea parte, sin tildes ni mayúsculas, y nunca entrega correo, teléfono, RUT ni dirección', () => {
  const pedidos = [
    pedido('Luis Valenzuela Rojas', { horas: 117 }),
    pedido('Mariana Pérez'),
    pedido('José Muñoz', { status: 'enviado', envio: { numero: '987654321', empresa: 'Starken', fecha: '2026-12-03T15:00:00Z' } })
  ];
  for (const q of ['luis valenzuela', 'LUIS VALENZUELA', 'Valenzuéla', 'valen', 'luis rojas']) {
    const r = b.buscar(pedidos, q, { ahora: AHORA });
    assert.strictEqual(r.total, 1, q);
    assert.strictEqual(r.pedidos[0].nombre, 'Luis Valenzuela Rojas', q);
  }
  const luis = b.buscar(pedidos, 'luis valenzuela', { ahora: AHORA }).pedidos[0];
  assert.strictEqual(luis.estado, 'pagado, falta enviarlo');
  assert.strictEqual(luis.horasEsperando, 117);
  assert.strictEqual(luis.seguimiento, null);
  assert.strictEqual(luis.region, 'Metropolitana', 'sin el número de adelante');
  assert.strictEqual(b.buscar(pedidos, 'ana', { ahora: AHORA }).total, 0, '«ana» no encuentra a «Mariana»: cada palabra es el comienzo de una del nombre');

  const jose = b.buscar(pedidos, 'munoz', { ahora: AHORA }).pedidos[0];
  assert.strictEqual(jose.estado, 'enviado');
  assert.deepStrictEqual(jose.seguimiento, { numero: '987654321', avisado: '2026-12-03T15:00:00Z' });
  assert.strictEqual(jose.empresa, 'Starken');

  const txt = JSON.stringify([luis, jose]);
  for (const dato of ['@ejemplo.cl', '+56 9', '11.111.111-1', 'Calle Inventada']) assert.ok(!txt.includes(dato), 'se coló un dato personal: ' + dato);
});

test('busca por número de pedido o N° de seguimiento, del más nuevo al más viejo y nunca más de 5', () => {
  const pedidos = [pedido('Ana Soto', { envio: { numero: '1234567890', empresa: 'Starken', fecha: 'x' }, status: 'enviado' })];
  assert.strictEqual(b.buscar(pedidos, '1234567890', { ahora: AHORA }).pedidos[0].nombre, 'Ana Soto');
  assert.strictEqual(b.buscar(pedidos, 'pref-anasoto', { ahora: AHORA }).pedidos[0].nombre, 'Ana Soto');
  assert.strictEqual(b.buscar(pedidos, '1234', { ahora: AHORA }).total, 0, 'un número corto no calza con cualquier cosa');

  const muchos = [];
  for (let i = 0; i < 8; i++) muchos.push(pedido('Diego Fuentes', { n: i, horas: 100 - i }));
  const r = b.buscar(muchos, 'diego', { ahora: AHORA });
  assert.strictEqual(r.total, 8);
  assert.strictEqual(r.pedidos.length, b.MAX);
  assert.strictEqual(r.pedidos[0].orden, 'pref-diegofuentes7', 'el más nuevo primero');
  assert.throws(() => b.buscar(muchos, 'di', { ahora: AHORA }), /al menos 3 letras/);
});

test('un pedido de MercadoPago en «pending» cuenta como pagado si hay una venta con su nombre', () => {
  const p = pedido('Camila Rojas', { status: 'pending', horas: 5 });
  let desde = null;
  const ventasDesde = t => { desde = t; return [{ nombre: 'Camila Rojas', fecha: new Date(AHORA - 4.9 * HORA).toISOString() }]; };
  assert.strictEqual(b.buscar([p], 'camila', { ahora: AHORA, ventasDesde }).pedidos[0].estado, 'pagado, falta enviarlo');
  assert.ok(desde <= Date.parse(p.created_at), 'pide las ventas desde antes del pedido');
  assert.strictEqual(b.buscar([p], 'camila', { ahora: AHORA }).pedidos[0].estado, 'sin pagar (llegó a pagar y no terminó)');
});

test('el aviso de envío anota el N° en el pedido correcto: el más nuevo pagado que falta enviar', () => {
  const viejo = pedido('Diego Fuentes', { email: 'diego@ejemplo.cl', status: 'enviado', horas: 300 });
  const pagado = pedido('Diego Fuentes', { email: 'diego@ejemplo.cl', status: 'paid', horas: 30, n: 2 });
  const abandonado = pedido('Diego Fuentes', { email: 'diego@ejemplo.cl', status: 'pending', horas: 2, n: 3 });
  assert.strictEqual(b.pedidoParaEnvio([viejo, pagado, abandonado], 'DIEGO@ejemplo.cl '), pagado, 'no el viejo ya enviado ni el que no se pagó');
  assert.strictEqual(b.pedidoParaEnvio([viejo], 'diego@ejemplo.cl'), viejo, 'si no hay otro, el que hay');
  assert.strictEqual(b.pedidoParaEnvio([viejo], 'otro@ejemplo.cl'), null);
  // En server.js: lo usa /envio/despachado y deja el N° anotado en el pedido.
  const i = SERVER.indexOf("app.post('/envio/despachado'");
  const tramo = SERVER.slice(i, i + 2500);
  assert.match(tramo, /buscarPedido_\.pedidoParaEnvio\(pedidos, email/);
  assert.match(tramo, /pedido\.envio = \{ numero: tracking, empresa: carrier/);
  assert.match(SERVER, /buscarPedidos: async texto => buscarPedido_\.buscar\(pedidos, texto/);
});

// ── La herramienta en la IA ──

const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
function armar({ respuestas = [], ...extra } = {}) {
  const st = almacen();
  st.datos['asistente.json'] = { revisiones: { dia: '2026-12-04', horas: [9, 13] } };
  const llamadas = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => AHORA, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => {
      llamadas.push(JSON.parse(JSON.stringify(params)));
      const r = respuestas.shift();
      if (!r) throw new Error('la prueba no esperaba otra llamada');
      return r;
    },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: AHORA }),
    ...extra
  });
  return { asis, st, llamadas };
}

test('buscar_pedido: la IA recibe el pedido con su N° de seguimiento y la orden de no guardarlo', async () => {
  const pedidos = [pedido('Luis Valenzuela', { status: 'enviado', envio: { numero: '555000111', empresa: 'Starken', fecha: '2026-12-04T15:00:00Z' } })];
  let pedido_ = null;
  const h = armar({
    buscarPedidos: async q => { pedido_ = q; return b.buscar(pedidos, q, { ahora: AHORA }); },
    respuestas: [conHerramientas(usar('buscar_pedido', { texto: 'luis valenzuela' })), texto('Su N° de seguimiento en Starken es 555000111.')]
  });
  await h.asis.mensaje('Dime el número de seguimiento de luis valenzuela en starken');
  await h.asis.esperar();
  assert.strictEqual(pedido_, 'luis valenzuela');
  const res = JSON.parse(h.llamadas[1].messages.at(-1).content[0].content);
  assert.strictEqual(res.pedidos[0].seguimiento.numero, '555000111');
  assert.match(res.nota, /no lo guardes en tu memoria/);
  assert.ok(!JSON.stringify(h.st.datos['asistente.json'].memoria || []).includes('Valenzuela'), 'no queda en su memoria');

  const nada = armar({ respuestas: [conHerramientas(usar('buscar_pedido', { texto: 'nadie' })), texto('No lo encuentro.')] });
  await nada.asis.mensaje('¿y el pedido de nadie?');
  await nada.asis.esperar();
  assert.match(JSON.parse(nada.llamadas[1].messages.at(-1).content[0].content).nota, /No encontré pedidos con «nadie»/);
});

test('las instrucciones de la IA le dicen cuándo usar buscar_pedido y qué no guardar', () => {
  const tool = a.HERRAMIENTAS.find(x => x.name === 'buscar_pedido');
  assert.ok(tool, 'la herramienta existe');
  assert.deepStrictEqual(tool.input_schema.required, ['texto']);
  assert.match(tool.description, /No trae correo, teléfono, RUT ni dirección/);
  const fuente = fs.readFileSync(path.join(RAIZ, 'services', 'asistente.js'), 'utf8');
  assert.match(fuente, /búscalo con buscar_pedido[^\n]*nunca lo guardes en tu memoria/);
  assert.match(fuente, /«Solicitud creada» de Starken/);
});
