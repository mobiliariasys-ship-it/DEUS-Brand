'use strict';
// El recorrido de quien compra: qué hizo en su visita (girar la ruleta, ver las reseñas…) y qué versión le tocó en cada
// prueba. Viaja con el pedido y se cuenta cuando la pasarela CONFIRMA el pago, vuelva o no a la tienda.
//
// Mercado Pago ya lo hacía (en la metadata del pago). Con Webpay (Flow) se contaba solo en la página de compra exitosa: si
// la persona pagaba en la app del banco y no volvía, la venta quedaba registrada pero no sumaba en ninguna prueba
// (27-dic-2026; el dueño: «¿todos los cambios y test que estamos haciendo están bien conectados?»). Le quitaba ventas a
// las versiones con Webpay. Contarla dos veces no se puede: cada orden suma una sola vez.

const FORMA = /^(?:accion|hito|co|disp|fuente):[a-z0-9_:-]{1,48}$/i;
const MAX = 120;

// Solo claves con el formato de la página: nada de texto libre dentro del pedido.
function limpio(acciones) {
  return Array.isArray(acciones) ? [...new Set(acciones.filter(a => typeof a === 'string' && FORMA.test(a)))].slice(0, MAX) : [];
}

let contar = null;
// server.js dice quién cuenta (las métricas y las pruebas).
function conectar(fn) { contar = fn; }
// Nunca lanza: contar mal no puede trabar un pago.
function comprar(acciones, orden) {
  const a = limpio(acciones);
  if (!contar || !orden || !a.length) return false;
  try { contar(a, String(orden)); return true; } catch (e) { console.error('[recorrido]', e.message); return false; }
}

module.exports = { limpio, conectar, comprar };
