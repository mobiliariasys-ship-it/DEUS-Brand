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

test('región y comuna se escriben o se eligen, y nada queda flotando ni atrapa el dedo', () => {
  for (const [id, nivel] of [['sh-region', 1], ['sh-commune', 2]]) assert.match(HTML, new RegExp('<input class="shipping-input" id="' + id + '" autocomplete="address-level' + nivel + '"[^>]* enterkeyhint="next" placeholder="[^"]+"'));
  // Las sugerencias no tienen scroll propio (el dedo movía la lista y no el checkout) y son pocas: caben sobre el teclado.
  const css = HTML.match(/\.lug-s\{[^}]*\}/)[0];
  assert.ok(!/overflow|max-height/.test(css), css);
  assert.ok(HTML.includes('l.slice(0, 4).forEach(function (x, i) {'));
  // La lista completa es la del teléfono, sobre la flecha: 16 px, para que el iPhone no agrande la página.
  assert.match(HTML, /\.lug-f\{position:absolute;top:0;right:0;width:40px;height:52px;[^}]*opacity:0;font-size:16px;/);
  assert.ok(!/ac-list|ac-wrap|filterRegion|filterComuna/.test(HTML), 'el buscador antiguo ya no está');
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

test('la foto del checkout muestra las dos correas y dice cuántas vienen, según cuántas bandas lleva', () => {
  assert.match(HTML, /<div class="co-foto"><img id="co-prod-img" src="img\/dos-correas-negra\.webp" alt="" width="72" height="72" decoding="async"><span id="co-foto-n">2 correas<\/span><\/div>/);
  assert.match(HTML, /\.co-foto span\{display:none;\}/, 'con solo correas o tapones no se dice');
  assert.match(HTML, /#checkout-overlay\.con-banda \.co-foto span\{[^}]*display:block;/);
  const i = HTML.indexOf('function actualizarResumenColor()'), f = HTML.slice(i, HTML.indexOf('function pintarColoresCheckout()', i));
  const ver = colores => {
    const n = {}, c = vm.createContext({ document: { getElementById: id => (n[id] = n[id] || {}) }, checkoutTapones: false, checkoutSoloCorreas: false, checkoutColores: colores,
      colorOrder: ['negra', 'gris', 'rosada'], COLOR_LABEL: { negra: 'negro', gris: 'gris' }, COLOR_PLURAL: { negra: 'negras' }, bandThumbs: { negra: 'n.webp', gris: 'g.webp' } });
    vm.runInContext(f + ';actualizarResumenColor()', c);
    return [n['co-prod-img'].src, n['co-foto-n'].textContent, n['co-prod-color'].textContent];
  };
  assert.deepStrictEqual(ver(['gris']), ['g.webp', '2 correas', 'Color gris']);
  assert.deepStrictEqual(ver(['negra', 'gris', 'negra']), ['n.webp', '6 correas', '2 negras + 1 gris']);
});

test('«Envío gratis» del checkout se puede leer: es lo único que lo dice comprando la banda', () => {
  const [, px] = HTML.match(/\.co-prod-price \.pb-off\{[^}]*font-size:([\d.]+)px;/);
  assert.ok(Number(px) >= 10, 'medía 7 px');
  assert.match(HTML, /#checkout-overlay\.con-banda \.envio-free\{display:none!important;\}/);
});
