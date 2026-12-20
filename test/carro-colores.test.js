'use strict';
// Carro con bandas de distinto color → al pagar llegan TODAS, cada una con su
// color. Antes el botón del carro tomaba solo el color del primer ítem y el
// resto se perdía (reclamo de una clienta, 21-dic-2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ini = html.indexOf('function comprarDesdeCarrito()');
const fin = html.indexOf('\n        }', ini) + '\n        }'.length;
const fuente = html.slice(ini, fin);

function correr(cart) {
  const ctx = {
    cart, checkoutColores: [], llamadas: [],
    cerrarCarrito() {},
    abrirCheckout(color, qty) {
      ctx.llamadas.push([color, qty]);
      ctx.checkoutColores = Array(qty || 1).fill(color || 'negra'); // como setCheckoutColor + sincronizarColores
    },
    pintarColoresCheckout() {}, actualizarResumenColor() {}, actualizarTotalCheckout() {}
  };
  vm.createContext(ctx);
  vm.runInContext(fuente + '\ncomprarDesdeCarrito();', ctx);
  // Las listas nacen en otro contexto (vm): se copian para comparar.
  return JSON.parse(JSON.stringify({ llamadas: ctx.llamadas, checkoutColores: ctx.checkoutColores }));
}

test('dos colores distintos: se cobran las 2 bandas, cada una con su color', () => {
  const c = correr([{ color: 'negra', cantidad: 1 }, { color: 'rosada', cantidad: 1 }]);
  assert.deepStrictEqual(c.llamadas, [['negra', 2]]);
  assert.deepStrictEqual(c.checkoutColores, ['negra', 'rosada']);
});

test('cantidades por color se respetan (2 negras + 1 gris = 3 bandas)', () => {
  const c = correr([{ color: 'negra', cantidad: 2 }, { color: 'gris', cantidad: 1 }]);
  assert.deepStrictEqual(c.llamadas, [['negra', 3]]);
  assert.deepStrictEqual(c.checkoutColores, ['negra', 'negra', 'gris']);
});

test('un solo color sigue igual que antes', () => {
  const c = correr([{ color: 'rosada', cantidad: 2 }]);
  assert.deepStrictEqual(c.llamadas, [['rosada', 2]]);
  assert.deepStrictEqual(c.checkoutColores, ['rosada', 'rosada']);
});

test('carro vacío abre el pago normal', () => {
  const c = correr([]);
  assert.deepStrictEqual(c.llamadas, [[null, null]]);
});
