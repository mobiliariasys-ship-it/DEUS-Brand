'use strict';
// El scroll del checkout se quedaba "pegado" en el celular (aviso del dueño,
// 4-dic-2026): al llegar arriba o abajo el gesto se le pasaba a la página de
// atrás, y las listas de región/comuna quedaban abiertas tapando el
// formulario (el dedo movía la lista y no el checkout).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('el checkout no le pasa el scroll a la página de atrás', () => {
  const m = HTML.match(/\.checkout-overlay\{display:none;[^}]*\}/);
  assert.ok(m, 'falta la regla .checkout-overlay');
  assert.match(m[0], /overflow-y:auto/);
  assert.match(m[0], /overscroll-behavior:contain/);
});

test('región y comuna son listas del teléfono: nada propio que quede flotando sobre el formulario', () => {
  assert.match(HTML, /<select class="shipping-input" id="sh-region" autocomplete="address-level1"><option value="">Elige tu región<\/option><\/select>/);
  assert.match(HTML, /<select class="shipping-input" id="sh-commune" autocomplete="address-level2" disabled><option value="">Elige tu comuna<\/option><\/select>/);
  assert.ok(!/ac-list|ac-wrap|filterRegion|filterComuna/.test(HTML), 'el buscador escrito a mano ya no está');
});
test('al abrir el checkout, el cursor no se pone solo: en Android el teclado tapaba los botones de pago', () => {
  const abrir = HTML.slice(HTML.indexOf('function abrirCheckout('), HTML.indexOf('let rescateMostrado = false;'));
  assert.ok(abrir.length > 2000, 'no se encontró abrirCheckout');
  assert.ok(!/\.focus\(|autofocus/.test(abrir), 'abrirCheckout no enfoca ninguna casilla');
  assert.ok(!/<input[^>]*id="(co-|sh-)[^>]*autofocus/.test(HTML));
});
test('en el celular, tocar el borde oscuro no cierra el checkout (en el PC sí)', () => {
  assert.match(HTML, /<div class="checkout-overlay" id="checkout-overlay" onclick="toqueFondoCheckout\(event\)">/);
  const i = HTML.indexOf('function toqueFondoCheckout(');
  let prof = 0, fin = -1;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) { fin = k + 1; break; }
  }
  const correr = (tactil, mismoElemento) => {
    let cerro = 0;
    const ctx = vm.createContext({ window: {}, cerrarCheckout: () => cerro++ });
    ctx.window.matchMedia = ctx.matchMedia = () => ({ matches: tactil });
    vm.runInContext(HTML.slice(i, fin), ctx);
    const fondo = {};
    ctx.toqueFondoCheckout({ target: mismoElemento ? fondo : {}, currentTarget: fondo });
    return cerro;
  };
  assert.strictEqual(correr(true, true), 0, 'celular: el borde no cierra');
  assert.strictEqual(correr(false, true), 1, 'PC: clic afuera cierra');
  assert.strictEqual(correr(false, false), 0, 'clic dentro del checkout no cierra');
  // La ✕ (la forma de cerrar en el celular) tiene zona de toque grande.
  assert.match(HTML, /\.checkout-close\{position:absolute;top:4px;right:6px;padding:10px;/);
});
