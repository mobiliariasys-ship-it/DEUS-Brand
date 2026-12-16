'use strict';
// Un pedido puntual para la IA DEUS (pedido del dueño, 4-dic-2026: le pidió
// a la IA "el número de seguimiento de <cliente> en Starken" y no pudo).
//
// La IA sigue sin ver la lista de clientes: cuando el dueño le pregunta por
// uno, busca por el nombre (aunque sea parte, sin tildes), el número de
// pedido o el N° de seguimiento, y recibe solo lo que calza (hasta 5, del más
// nuevo al más viejo) con lo justo para responder: estado, fecha, producto,
// color, comuna y el N° de seguimiento. Nunca correo, teléfono, RUT ni
// dirección: eso queda en Pedidos del panel.
//
// El N° de seguimiento lo anota /envio/despachado en el pedido (pedido.envio)
// cuando el dueño toca «Avisar al cliente» con el marcador DEUS → Starken.

const { pagados } = require('./pedidos-panel');
const { cruzarPedidos } = require('./envios-starken');

const MAX = 5;
const ANTES_MS = 10 * 60 * 1000; // la venta puede quedar anotada un poco antes que el pedido
const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const compacto = s => norm(s).replace(/\s+/g, '');
const corto = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const enviadoPorEstado = p => String((p && p.status) || '').toLowerCase() === 'enviado';

// Los números con que se puede buscar un pedido (además del nombre).
function numerosDe(p) {
  return [p.preference_id, p.commerceOrder, p.orden, p.envio && p.envio.numero].map(compacto).filter(Boolean);
}

function calza(p, palabras, numero) {
  const nombre = norm(p && p.customer && p.customer.name).split(' ').filter(Boolean);
  // Cada palabra buscada tiene que ser el comienzo de una palabra del nombre:
  // «valen» encuentra a «Valenzuela», pero «ana» no encuentra a «Mariana».
  if (palabras.length && nombre.length && palabras.every(w => nombre.some(x => x.startsWith(w)))) return true;
  return numero.length >= 5 && numerosDe(p).some(x => x.includes(numero));
}

/**
 * @param {Array} pedidos   los pedidos guardados (server.js), del más viejo al más nuevo
 * @param {string} texto    lo que escribió el dueño: nombre, número de pedido o N° de seguimiento
 * @param {object} [o]
 * @param {Function} [o.ventasDesde] metrics.ventasDesde: para saber si un pedido de MercadoPago se pagó
 * @param {number} [o.ahora]
 * @returns {{ total: number, pedidos: Array }}
 */
function buscar(pedidos, texto, { ventasDesde = () => [], ahora = Date.now(), max = MAX, envios = [] } = {}) {
  const palabras = norm(texto).split(' ').filter(Boolean);
  const numero = compacto(texto);
  if (numero.length < 3) throw new Error('Escribe al menos 3 letras del nombre, el número de pedido o el N° de seguimiento.');
  const todos = (Array.isArray(pedidos) ? pedidos : []).filter(p => p && calza(p, palabras, numero)).reverse();
  const elegidos = todos.slice(0, max);
  const ts = elegidos.map(p => Date.parse(p.created_at)).filter(t => !isNaN(t));
  const ventas = elegidos.length ? (ventasDesde(ts.length ? Math.min(...ts) - ANTES_MS : 0) || []) : [];
  // Las ventas se reparten entre todos sus pedidos: si intentó dos veces y
  // pagó una, solo una sale pagada.
  const pagos = pagados(Array.isArray(pedidos) ? pedidos : [], ventas);
  const filas = elegidos.map(p => fila(p, pagos, ahora));
  // Los que salen despachados en su Dashboard de envíos de Starken (aunque no
  // se haya tocado «Avisar al cliente»): enviados, con el N° OF y el estado.
  const pendientes = filas.filter(f => f.estado === 'pagado, falta enviarlo');
  cruzarPedidos(pendientes, envios).forEach((e, i) => {
    if (!e) return;
    const f = pendientes[i];
    f.estado = e.etiqueta && !e.estado ? 'enviado (su etiqueta de Starken ya está emitida)' : 'enviado (sale en su Dashboard de envíos de Starken)';
    f.empresa = 'Starken';
    f.starken = { of: e.of, estado: e.estado || null, emision: e.emision || null };
    if (e.entrega) f.starken.entregaEstimada = e.entrega;
    delete f.horasEsperando;
  });
  return { total: todos.length, pedidos: filas };
}

function fila(p, pagos, ahora) {
  const dir = (p.shipping && p.shipping.address) || {};
  const envio = p.envio && p.envio.numero ? p.envio : null;
  const enviado = enviadoPorEstado(p) || !!envio;
  const pagado = enviado || pagos.has(p);
  const t = Date.parse(p.created_at);
  const o = {
    nombre: corto(p.customer && p.customer.name, 60),
    orden: corto(p.preference_id || p.commerceOrder || p.orden, 60) || null,
    fecha: p.created_at || null,
    estado: enviado ? 'enviado' : pagado ? 'pagado, falta enviarlo' : 'sin pagar (llegó a pagar y no terminó)',
    producto: corto(p.product, 80) || null,
    cantidad: Number(p.cantidad) || 1,
    color: corto(p.color, 30) || null,
    comuna: corto(dir.commune, 40) || null,
    region: corto(String(dir.region || '').replace(/^\s*\d+\s*\|\s*/, ''), 40) || null,
    empresa: corto((envio && envio.empresa) || (p.shipping && p.shipping.carrier), 30) || null,
    seguimiento: envio ? { numero: corto(envio.numero, 40), avisado: envio.fecha || null } : null
  };
  if (pagado && !enviado && !isNaN(t)) o.horasEsperando = Math.max(0, Math.round((ahora - t) / 3600000));
  return o;
}

// El pedido al que corresponde un aviso de envío (por el correo del cliente):
// el más nuevo que está pagado y falta enviar; si no hay, el más nuevo sin
// enviar, y si no, el más nuevo. Antes se tomaba el primero que calzaba, que
// en un cliente que compró dos veces era el pedido viejo.
function pedidoParaEnvio(pedidos, email, ventas = []) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  const suyos = (Array.isArray(pedidos) ? pedidos : []).filter(p => p && String((p.customer && p.customer.email) || '').trim().toLowerCase() === e);
  const sinEnviar = suyos.filter(p => !enviadoPorEstado(p));
  const pagos = pagados(suyos, ventas);
  for (let i = sinEnviar.length - 1; i >= 0; i--) if (pagos.has(sinEnviar[i])) return sinEnviar[i];
  return sinEnviar[sinEnviar.length - 1] || suyos[suyos.length - 1] || null;
}

module.exports = { buscar, pedidoParaEnvio, MAX };
