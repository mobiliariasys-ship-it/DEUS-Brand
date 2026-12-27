'use strict';
// Pedidos recientes del panel, con su botón a Starken (pedido del dueño,
// 2-dic-2026: volver a tener la lista de pedidos en el panel y llenar Starken
// desde ahí, igual que con el botón del correo del pedido). Lleva datos de
// clientes: solo viaja al panel, que pide la clave (/admin/stats).

const { linkStarken, linkStarkenVarios } = require('./starken-datos');
const { cruzarPedidos } = require('./envios-starken');
const datosEnvio = require('./datos-envio');

const ANTES_MS = 10 * 60 * 1000;      // la venta puede quedar anotada un poco antes que el pedido
const DESPUES_MS = 3 * 86400000;      // ...o hasta 3 días después (pagos que tardan)
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ¿Está pagado? Flow y Webpay lo marcan en el mismo pedido ('paid'). Un pago
// de MercadoPago se registra como venta con su propio número y el pedido sigue
// en 'pending': cuenta como pagado si hay una venta con el mismo nombre entre
// 10 minutos antes y 3 días después de creado el pedido.
//
// Cada venta paga UN solo pedido (16-dic-2026). Antes, si el cliente intentó
// dos veces y pagó una, los dos 'pending' con su nombre salían pagados: «por
// enviar» salía inflado y el aviso del N° de Starken quedaba en duda (casos
// reales del 15-dic, 17:40/17:45 y 21:55/21:56). Ahora las ventas se reparten:
//  1. primero los pedidos ya pagados ('paid', 'enviado') toman la suya (Flow y
//     Webpay también anotan venta), así no le dejan una de sobra a otro intento;
//  2. después los 'pending': cada venta va al de monto igual y, entre esos, al
//     de hora más cercana.
const YA_PAGADO = new Set(['paid', 'approved', 'enviado']);
const estado = p => String((p && p.status) || '').toLowerCase();

/**
 * Los pedidos que están pagados, con las ventas repartidas una por pedido.
 * @param {Array} pedidos  los pedidos a mirar juntos (todos los intentos del cliente)
 * @param {Array} ventas   { nombre, fecha, monto?, metodo? }
 * @returns {Set} los objetos de `pedidos` que están pagados
 */
function pagados(pedidos, ventas) {
  const out = new Set();
  const porNombre = new Map();
  (ventas || []).forEach((v, i) => {
    const n = norm(v && v.nombre), t = Date.parse(v && v.fecha);
    if (!n || isNaN(t)) return;
    if (!porNombre.has(n)) porNombre.set(n, []);
    porNombre.get(n).push({ i, t, monto: Number(v.monto) || 0, mp: /mercado ?pago/i.test(String(v.metodo || '')) });
  });
  const pares = [];
  (pedidos || []).forEach(p => {
    if (!p) return;
    const st = estado(p), ya = YA_PAGADO.has(st);
    if (ya) out.add(p);
    else if (st !== 'pending') return;
    const t = Date.parse(p.created_at), cands = porNombre.get(norm(p.customer && p.customer.name));
    if (!cands || isNaN(t)) return;
    const total = Number(p.total) || 0;
    cands.forEach(v => {
      if (v.t < t - ANTES_MS || v.t > t + DESPUES_MS) return;
      // Orden: pagados primero (y con venta que no sea de MercadoPago, que
      // deja el pedido en 'pending'), monto igual, hora más cercana.
      pares.push({ p, v: v.i, k: [ya ? 0 : 1, ya && v.mp ? 1 : 0, total && v.monto === total ? 0 : 1, Math.abs(v.t - t)] });
    });
  });
  pares.sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || a.k[3] - b.k[3]);
  const usadas = new Set(), conVenta = new Set();
  pares.forEach(({ p, v }) => {
    if (usadas.has(v) || conVenta.has(p)) return;
    usadas.add(v); conVenta.add(p); out.add(p);
  });
  return out;
}

// Un pedido suelto. `todos`: los demás pedidos que compiten por las mismas
// ventas (sin ellos, cualquier venta con su nombre lo da por pagado).
function estaPagado(p, ventas, todos) {
  const lista = Array.isArray(todos) && todos.includes(p) ? todos : [p];
  return pagados(lista, ventas).has(p);
}

// Los últimos `n` pedidos, del más nuevo al más viejo. El botón a Starken va
// solo en los pagados que todavía no se envían (así no se despacha uno sin
// pagar ni dos veces el mismo) y si el envío es por Starken, como en el correo.
// Los pagados sin enviar que salen despachados en su Dashboard de envíos de
// Starken (`envios`: services/envios-starken.js) cuentan como enviados, aunque
// no se haya tocado «Avisar al cliente»: llevan `enStarken` con el N° OF y el
// estado, y ya no el botón para llenar Starken.
function armar(pedidos, ventas, n = 15, envios = []) {
  const crudo = new Map();
  const ultimos = (pedidos || []).slice(-n);
  const pagos = pagados(ultimos, ventas);
  const lista = ultimos.slice().reverse().map(p => {
    const pagado = pagos.has(p);
    const enviado = String(p.status || '').toLowerCase() === 'enviado';
    const carrier = String((p.shipping && p.shipping.carrier) || '');
    const porStarken = !carrier || /starken/i.test(carrier);
    // Pagó con pocos datos y falta algo: si es más que el teléfono, no se puede despachar todavía
    // (services/datos-envio.js).
    const faltan = pagado && !enviado && p.claveDatos ? datosEnvio.faltantes(p) : [];
    const f = {
      fecha: p.created_at,
      nombre: p.customer && (p.customer.name || p.customer.phone || p.customer.email), // compró sin dejar su nombre
      comuna: p.shipping && p.shipping.address && p.shipping.address.commune,
      color: p.color,
      total: p.total,
      estado: p.status,
      id: p.preference_id,
      pagado,
      enviado,
      // Para «📧 Avisar al cliente» en Pedidos (abre aviso-envio.html): ya
      // avisado = quedó 'enviado' o tiene su N° anotado.
      email: (p.customer && p.customer.email) || null,
      avisado: enviado || !!(p.envio && p.envio.numero),
      falta: datosEnvio.describir(faltan) || null,
      starken: pagado && !enviado && porStarken && datosEnvio.sePuedeDespachar(faltan) ? (linkStarken(p) || null) : null
    };
    crudo.set(f, p);
    return f;
  });
  const pendientes = lista.filter(f => f.pagado && !f.enviado);
  cruzarPedidos(pendientes, envios).forEach((e, i) => {
    if (!e) return;
    const f = pendientes[i];
    f.enviado = true;
    f.starken = null;
    f.enStarken = { of: e.of, estado: e.estado || null, emision: e.emision || null };
    if (e.entrega) f.enStarken.entrega = e.entrega;
  });
  // Todos los por enviar en el mismo carro de Starken (11-dic-2026): cada
  // botón lleva primero su pedido y después los demás por enviar, del más
  // antiguo al más nuevo. El marcador sigue con el siguiente al «Crear otro envío».
  const porEnviar = lista.filter(f => f.starken).reverse();
  if (porEnviar.length > 1) {
    porEnviar.forEach(f => {
      f.starken = linkStarkenVarios([f, ...porEnviar.filter(o => o !== f)].map(o => crudo.get(o))) || f.starken;
    });
  }
  return lista;
}

// Desde cuándo hacen falta las ventas para cruzar con estos pedidos.
function ventasDesdeParaCruzar(pedidos, n = 15) {
  const ts = (pedidos || []).slice(-n).map(p => Date.parse(p.created_at)).filter(t => !isNaN(t));
  return ts.length ? Math.min(...ts) - ANTES_MS : Date.now();
}

module.exports = { estaPagado, pagados, armar, ventasDesdeParaCruzar };
