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
  assert.match(SERVER, /const pedidosRecientes = pedidosPanel\.armar\(pedidos, metrics\.ventasDesde\(pedidosPanel\.ventasDesdeParaCruzar\(pedidos\)\)\);/);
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
    }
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
});

// ── El enlace "🚚 Pedidos DEUS" abajo a la izquierda en Starken (3-dic-2026) ──
test('el marcador deja abajo a la izquierda de Starken el enlace a los pedidos, aunque no haya datos', () => {
  const S = fs.readFileSync(path.join(__dirname, '..', 'starken.html'), 'utf8');
  const codigo = S.match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  assert.ok(codigo.includes("lp.href = 'https://deusbrand.cl/admin.html#sec-pedidos';"));
  assert.ok(codigo.includes("lp.target = '_blank';"));
  assert.match(codigo, /lp\.style\.cssText = 'position:fixed;left:14px;bottom:14px;/, 'fijo, abajo a la izquierda');
  assert.ok(codigo.includes("if (!document.getElementById('deus-pedidos')) {"), 'tocar el marcador dos veces no lo duplica');
  assert.ok(codigo.indexOf("'deus-pedidos'") < codigo.indexOf('no encontré datos'), 'sale aunque Starken se haya abierto sin datos');
  assert.ok(S.includes('<b>¿Ya lo tenías?</b> Borra el viejo y arrastra este de nuevo'), 'la página avisa que hay que reinstalarlo');
});

test('el panel abre directo la sección del link (#sec-pedidos), y nada raro', () => {
  const llamadas = [];
  const ctx = vm.createContext({
    location: { hash: '' },
    document: { getElementById: id => (['sec-pedidos'].includes(id) ? { id } : null) },
    setTimeout: f => f(),
    irA: id => llamadas.push(id)
  });
  vm.runInContext(extraer('irAlHash'), ctx);
  for (const hash of ['#sec-pedidos', '#sec-inexistente', '#javascript:alert(1)', '']) {
    ctx.location.hash = hash;
    vm.runInContext('irAlHash()', ctx);
  }
  assert.deepStrictEqual(llamadas, ['sec-pedidos']);
  assert.ok(HTML.includes('      if(primera) irAlHash();'), 'recién pintado el panel la primera vez');
});
