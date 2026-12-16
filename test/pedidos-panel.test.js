'use strict';
// "Pedidos recientes" en el panel, con su botón a Starken (pedido del dueño,
// 2-dic-2026). El botón va solo en los pedidos pagados que todavía no se
// envían, para no despachar uno sin pagar ni dos veces el mismo. Todos los
// datos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pp = require('../services/pedidos-panel');

const pedido = (extra = {}) => ({
  created_at: '2026-12-01T15:00:00Z', status: 'paid', preference_id: 'pref-1', color: 'negra', total: 68990,
  customer: { name: 'Cliente Inventado Uno', email: 'cliente.uno@ejemplo.cl', phone: '+56911111111', rut: '11.111.111-1' },
  shipping: { carrier: '', address: { address: 'Calle Inventada 123', commune: 'Las Condes', region: 'Metropolitana' } },
  ...extra
});

test('pagado: Flow y Webpay lo marcan; MercadoPago se cruza con la venta del mismo nombre', () => {
  assert.strictEqual(pp.estaPagado(pedido({ status: 'paid' }), []), true);
  assert.strictEqual(pp.estaPagado(pedido({ status: 'enviado' }), []), true);
  assert.strictEqual(pp.estaPagado(pedido({ status: 'rejected' }), []), false);
  const pendiente = pedido({ status: 'pending' });
  assert.strictEqual(pp.estaPagado(pendiente, []), false, 'sin venta, sin pagar');
  assert.strictEqual(pp.estaPagado(pendiente, [{ nombre: 'cliente inventádo  UNO', fecha: '2026-12-01T15:04:00Z' }]), true,
    'mismo nombre (sin importar mayúsculas, tildes ni espacios) a los 4 minutos');
  assert.strictEqual(pp.estaPagado(pendiente, [{ nombre: 'Cliente Inventado Uno', fecha: '2026-11-20T15:00:00Z' }]), false,
    'una venta vieja de la misma persona no cuenta');
  assert.strictEqual(pp.estaPagado(pendiente, [{ nombre: 'Otra Persona', fecha: '2026-12-01T15:04:00Z' }]), false);
});

test('el botón a Starken: solo en pagados sin enviar y con envío por Starken', () => {
  const lista = pp.armar([
    pedido({ preference_id: 'a', status: 'pending' }),                                     // sin pagar
    pedido({ preference_id: 'b', status: 'paid' }),                                        // pagado: botón
    pedido({ preference_id: 'c', status: 'enviado' }),                                     // ya enviado
    pedido({ preference_id: 'd', status: 'paid', shipping: { carrier: 'Chilexpress', address: { address: 'Calle Inventada 9', commune: 'Ñuñoa' } } }),
    pedido({ preference_id: 'e', status: 'paid', shipping: { carrier: 'Starken', address: { address: 'Pasaje Inventado 45', commune: 'Maipú' } } })
  ], []);
  assert.deepStrictEqual(lista.map(p => p.id), ['e', 'd', 'c', 'b', 'a'], 'del más nuevo al más viejo');
  const por = id => lista.find(p => p.id === id);
  assert.ok(por('b').starken.startsWith('https://') && por('b').starken.includes('#deus='));
  assert.ok(por('e').starken);
  assert.strictEqual(por('a').starken, null);
  assert.strictEqual(por('c').starken, null);
  assert.strictEqual(por('c').enviado, true);
  assert.strictEqual(por('d').starken, null, 'otro courier: sin botón');
  assert.strictEqual(por('b').comuna, 'Las Condes');
});

test('solo los últimos 15, y las ventas se buscan desde el pedido más viejo de esos', () => {
  const muchos = Array.from({ length: 20 }, (_, i) => pedido({ preference_id: 'p' + i, created_at: new Date(Date.UTC(2026, 10, 10 + i, 15)).toISOString() }));
  assert.strictEqual(pp.armar(muchos, []).length, 15);
  assert.strictEqual(pp.ventasDesdeParaCruzar(muchos), Date.UTC(2026, 10, 15, 15) - 10 * 60 * 1000);
});

test('el servidor manda la lista armada al panel, que pide la clave', () => {
  const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  // Con su Dashboard de envíos de Starken: los ya despachados no cuentan como por enviar (test/envios-starken.test.js).
  assert.match(SERVER, /const pedidosRecientes = pedidosPanel\.armar\(pedidos, metrics\.ventasDesde\(pedidosPanel\.ventasDesdeParaCruzar\(pedidos\)\), 15, enviosStarken\.filasEnMemoria\(\)\);/);
  const i = SERVER.indexOf("app.get('/admin/stats'");
  assert.ok(SERVER.slice(i, i + 400).includes("if ((req.query.clave || '') !== clave) return res.status(403)"), 'con la clave del panel');
});

// ── El panel ──
const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};

test('la sección vuelve donde estaba (después de Negocio), plegada, con su enlace abajo en el menú', () => {
  const pos = s => HTML.indexOf(s);
  assert.match(HTML, /<section id="sec-pedidos" class="plegable cerrada">/);
  assert.ok(pos('<section id="sec-negocio"') < pos('<section id="sec-pedidos"'));
  assert.ok(pos('<section id="sec-pedidos"') < pos('<section id="sec-resenas"'));
  assert.ok(pos("irA('sec-negocio',this)") < pos("irA('sec-pedidos',this)"), 'el enlace "🚚 Pedidos" va después de "Negocio", como antes');
  assert.ok(pos("irA('sec-pedidos',this)") < pos("irA('sec-resenas',this)"));
  assert.ok(HTML.includes('pintarPedidos(d.pedidos);'));
  assert.ok(HTML.includes('href="/starken.html"'), 'dónde instalar el marcador');
});

test('cada pedido muestra su estado y el botón solo si hay link; los nombres van como texto', () => {
  const els = {};
  const tbody = { innerHTML: '', filas: [], appendChild(tr) { this.filas.push(tr.innerHTML); } };
  const ctx = vm.createContext({
    document: {
      getElementById: id => (els[id] = els[id] || { id, style: {}, textContent: '' }),
      querySelector: sel => (sel.endsWith(' tbody') ? tbody : { style: {} }),
      createElement: () => ({ innerHTML: '' })
    },
    // El número de la pestaña «Más» (pestañas del panel, 13-dic-2026) recibe la misma cuenta.
    PEND: { porEnviar: null }, pintarPendientes: () => {}
  });
  vm.runInContext(['esc', 'money', 'fecha', 'rows', 'pintarPedidos'].map(extraer).join('\n'), ctx);
  vm.runInContext(`pintarPedidos([
    { fecha: '2026-12-01T15:00:00Z', nombre: '<b>Cliente</b> Inventado', comuna: 'Las Condes', color: 'negra', total: 68990, estado: 'paid', pagado: true, enviado: false, starken: 'https://www.starken.cl/x#deus=abc' },
    { fecha: '2026-12-01T14:00:00Z', nombre: 'Otro Inventado', comuna: 'Maipú', color: 'gris', total: 68990, estado: 'enviado', pagado: true, enviado: true, starken: null },
    { fecha: '2026-12-01T13:00:00Z', nombre: 'Tercero Inventado', comuna: 'Ñuñoa', color: 'negra', total: 68990, estado: 'pending', pagado: false, enviado: false, starken: 'javascript:alert(1)' }
  ])`, ctx);
  const [f1, f2, f3] = tbody.filas;
  assert.match(f1, /^<td>[^<]*&lt;b&gt;Cliente&lt;\/b&gt; Inventado<\/td><td><a class="ped-starken" href="https:\/\/www\.starken\.cl\/x#deus=abc" target="_blank" rel="noopener">📦 Starken<\/a><\/td>/,
    'el botón va al lado del nombre, en vez de "Pagado"');
  assert.ok(f1.includes('&lt;b&gt;Cliente&lt;/b&gt;'), 'el nombre va escapado');
  assert.match(f2, /🚚 Enviado/);
  assert.ok(!f2.includes('ped-starken'));
  assert.match(f3, /⏳ Sin pagar/);
  assert.ok(!f3.includes('javascript:'), 'un link que no es https no se pone');
  assert.strictEqual(els['ped-por-enviar'].textContent, '1 por enviar');
  assert.strictEqual(ctx.PEND.porEnviar, 1, '«Más» dice lo mismo');
});

// Varios pedidos en el mismo carro de Starken (pedido del dueño, 11-dic-2026:
// "cuando agrego al carro no me deja agregar otro fácilmente"). El carro de
// Starken vive en la pestaña, así que cada botón lleva su pedido primero y
// después los demás por enviar (del más antiguo al más nuevo).
test('con varios por enviar, cada botón a Starken lleva todos: el suyo primero', () => {
  const decodificar = link => JSON.parse(Buffer.from(link.split('#deus=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  const cliente = n => ({ name: 'Cliente Inventado ' + n, email: n.toLowerCase() + '@ejemplo.cl', phone: '+56911111111', rut: '' });
  const lista = pp.armar([
    pedido({ preference_id: 'a', created_at: '2026-12-01T10:00:00Z', customer: cliente('Uno') }),
    pedido({ preference_id: 'b', created_at: '2026-12-02T10:00:00Z', status: 'pending', customer: cliente('Dos') }), // sin pagar
    pedido({ preference_id: 'c', created_at: '2026-12-03T10:00:00Z', customer: cliente('Tres') }),
    pedido({ preference_id: 'd', created_at: '2026-12-04T10:00:00Z', customer: cliente('Cuatro') })
  ], []);
  const por = id => lista.find(p => p.id === id);
  const apellidos = link => { const d = decodificar(link); return [d.apellido].concat((d.cola || []).map(x => x.apellido)); };
  assert.deepStrictEqual(apellidos(por('c').starken), ['Inventado Tres', 'Inventado Uno', 'Inventado Cuatro']);
  assert.deepStrictEqual(apellidos(por('a').starken), ['Inventado Uno', 'Inventado Tres', 'Inventado Cuatro']);
  assert.ok(!apellidos(por('d').starken).includes('Inventado Dos'), 'el sin pagar no va');
  assert.strictEqual(por('b').starken, null);
  // Un marcador de antes de la lista usa lo de arriba, que es el pedido del botón.
  assert.strictEqual(decodificar(por('d').starken).email, 'cuatro@ejemplo.cl');
  // Con uno solo por enviar, el link es el de siempre (sin "cola").
  const solo = pp.armar([pedido({ preference_id: 'x' })], []);
  assert.strictEqual(decodificar(solo[0].starken).cola, undefined);
});

// Dos intentos y un solo pago (16-dic-2026, casos reales del 15-dic a las
// 17:40/17:45 y 21:55/21:56): cada venta paga UN pedido. Datos inventados.
test('cada venta paga un solo pedido: dos intentos y un pago → uno pagado', () => {
  const intento = (id, hora, extra = {}) => pedido({ preference_id: id, status: 'pending', created_at: '2026-12-15T' + hora + ':00Z', ...extra });
  const a = intento('a', '20:40'), b = intento('b', '20:45');
  const venta = { nombre: 'Cliente Inventado Uno', fecha: '2026-12-15T20:47:00Z', monto: 68990, metodo: 'MercadoPago' };
  const s = pp.pagados([a, b], [venta]);
  assert.deepStrictEqual([s.has(a), s.has(b)], [false, true], 'la hora más cercana');
  assert.strictEqual(pp.estaPagado(a, [venta], [a, b]), false);
  assert.strictEqual(pp.estaPagado(b, [venta], [a, b]), true);
  // El de monto igual gana aunque esté más lejos en la hora.
  const c = intento('c', '00:55', { total: 68990 }), d = intento('d', '00:56', { total: 137980 });
  const v2 = { nombre: 'Cliente Inventado Uno', fecha: '2026-12-15T00:58:00Z', monto: 68990 };
  assert.deepStrictEqual([...pp.pagados([c, d], [v2])].map(p => p.preference_id), ['c']);
  // Dos ventas, dos pedidos: los dos pagados.
  assert.strictEqual(pp.pagados([a, b], [venta, { ...venta, fecha: '2026-12-15T20:42:00Z' }]).size, 2);
  // En el panel: «por enviar» cuenta uno, no dos.
  const lista = pp.armar([a, b], [venta]);
  assert.strictEqual(lista.filter(f => f.pagado && !f.enviado).length, 1);
  assert.strictEqual(lista.find(f => f.id === 'b').pagado, true);
});

test('un pedido ya pagado (Flow o Webpay) se queda con su venta y no se la deja a otro intento', () => {
  const pagadoFlow = pedido({ preference_id: 'flow', status: 'paid', created_at: '2026-12-15T20:45:00Z' });
  const intento = pedido({ preference_id: 'mp', status: 'pending', created_at: '2026-12-15T20:46:00Z' });
  const ventaFlow = { nombre: 'Cliente Inventado Uno', fecha: '2026-12-15T20:46:30Z', monto: 68990, metodo: 'Flow' };
  const s = pp.pagados([pagadoFlow, intento], [ventaFlow]);
  assert.deepStrictEqual([s.has(pagadoFlow), s.has(intento)], [true, false]);
});

test('«📧 Avisar al cliente» en Pedidos: el panel sabe el correo y si ya se avisó', () => {
  const [enviado, conNumero, sinAvisar] = pp.armar([
    pedido({ preference_id: 'x', status: 'paid' }),
    pedido({ preference_id: 'y', status: 'paid', envio: { numero: '123456789' } }),
    pedido({ preference_id: 'z', status: 'enviado' })
  ], []).reverse();
  assert.deepStrictEqual([enviado.avisado, conNumero.avisado, sinAvisar.avisado], [false, true, true]);
  assert.strictEqual(enviado.email, 'cliente.uno@ejemplo.cl');
  const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(ADMIN, /p\.pagado && !p\.avisado && !link && p\.email/, 'solo pagados sin avisar y sin el botón a Starken');
  assert.match(ADMIN, /href="\/aviso-envio\.html#d=' \+ d \+ '"[^>]*>📧 Avisar al cliente<\/a>/);
  assert.match(ADMIN, /tracking: \(p\.enStarken && p\.enStarken\.of\) \|\| ''/, 'con el N° de Starken ya puesto');
});
