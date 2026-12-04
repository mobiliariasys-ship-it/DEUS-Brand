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

test('las listas de región y comuna se cierran al salir del campo, no al tocarlas', () => {
  const ini = HTML.indexOf("['sh-region', 'sh-commune'].forEach(id => {");
  assert.ok(ini > 0, 'falta el cierre al salir del campo');
  const codigo = HTML.slice(ini, HTML.indexOf('});', HTML.indexOf('}, 150));', ini)) + 3);
  const crear = () => {
    const clases = new Set(['show']);
    const list = { classList: { remove: c => clases.delete(c), contains: c => clases.has(c) } };
    const input = { oyentes: {}, addEventListener(ev, fn) { this.oyentes[ev] = fn; }, parentNode: { querySelector: () => list } };
    return { input, list };
  };
  const region = crear(), comuna = crear();
  const timers = [];
  const ctx = vm.createContext({
    document: { activeElement: null, getElementById: id => ({ 'sh-region': region.input, 'sh-commune': comuna.input })[id] },
    setTimeout: fn => timers.push(fn)
  });
  vm.runInContext(codigo, ctx);
  // Sigue en el campo (p. ej. volvió a enfocarse): la lista se queda.
  ctx.document.activeElement = region.input;
  region.input.oyentes.blur(); timers.shift()();
  assert.ok(region.list.classList.contains('show'));
  // Salió del campo: se cierra.
  ctx.document.activeElement = comuna.input;
  region.input.oyentes.blur(); timers.shift()();
  assert.ok(!region.list.classList.contains('show'));
  assert.ok(comuna.list.classList.contains('show'), 'la otra lista no se toca');
  // Tocar la lista no saca el foco del campo (si no, se cerraría antes de elegir).
  assert.match(HTML, /listEl\.onmousedown = e => e\.preventDefault\(\);/);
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
