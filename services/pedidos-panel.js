'use strict';
// Pedidos recientes del panel, con su botón a Starken (pedido del dueño,
// 2-dic-2026: volver a tener la lista de pedidos en el panel y llenar Starken
// desde ahí, igual que con el botón del correo del pedido). Lleva datos de
// clientes: solo viaja al panel, que pide la clave (/admin/stats).

const { linkStarken, linkStarkenVarios } = require('./starken-datos');
const { cruzarPedidos } = require('./envios-starken');

const ANTES_MS = 10 * 60 * 1000;      // la venta puede quedar anotada un poco antes que el pedido
const DESPUES_MS = 3 * 86400000;      // ...o hasta 3 días después (pagos que tardan)
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ¿Está pagado? Flow y Webpay lo marcan en el mismo pedido ('paid'). Un pago
// de MercadoPago se registra como venta con su propio número y el pedido sigue
// en 'pending': cuenta como pagado si hay una venta con el mismo nombre entre
// 10 minutos antes y 3 días después de creado el pedido.
function estaPagado(p, ventas) {
  const st = String((p && p.status) || '').toLowerCase();
  if (st === 'paid' || st === 'approved' || st === 'enviado') return true;
  if (st !== 'pending') return false;
  const t = Date.parse(p.created_at), n = norm(p.customer && p.customer.name);
  if (!n || isNaN(t)) return false;
  return (ventas || []).some(v => {
    const tv = Date.parse(v.fecha);
    return norm(v.nombre) === n && tv >= t - ANTES_MS && tv <= t + DESPUES_MS;
  });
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
  const lista = (pedidos || []).slice(-n).reverse().map(p => {
    const pagado = estaPagado(p, ventas);
    const enviado = String(p.status || '').toLowerCase() === 'enviado';
    const carrier = String((p.shipping && p.shipping.carrier) || '');
    const porStarken = !carrier || /starken/i.test(carrier);
    const f = {
      fecha: p.created_at,
      nombre: p.customer && p.customer.name,
      comuna: p.shipping && p.shipping.address && p.shipping.address.commune,
      color: p.color,
      total: p.total,
      estado: p.status,
      id: p.preference_id,
      pagado,
      enviado,
      starken: pagado && !enviado && porStarken ? (linkStarken(p) || null) : null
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

module.exports = { estaPagado, armar, ventasDesdeParaCruzar };
