'use strict';
// Link de anuncio con color (29-dic-2026): ?color=rosada abre la tienda en la rosada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const src = HTML.match(/function colorDelLink\(busqueda\) \{[\s\S]*?\n\}/)[0];
const orden = JSON.parse(HTML.match(/const colorOrder = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
const color = q => {
  const ctx = { URLSearchParams, colorOrder: orden };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return ctx.colorDelLink(q);
};

test('el link con color deja elegido ese color', () => {
  assert.strictEqual(color('?color=rosada'), 'rosada');
  assert.strictEqual(color('?color=rosada&utm_source=ig&fbclid=abc'), 'rosada');
  assert.strictEqual(color('?color=gris'), 'gris');
});

test('sin color, con uno que no existe o desde un correo, todo sigue igual', () => {
  assert.strictEqual(color(''), null);
  assert.strictEqual(color('?color=negra'), null);
  assert.strictEqual(color('?color=azul'), null);
  assert.strictEqual(color('?premio=X&color=rosada'), null);
});

test('la galería parte en la foto correcta: mismo orden que el carrusel', () => {
  const temprano = HTML.match(/i=(\[[^\]]*\])\.indexOf\(q\.get\('color'\)\)/)[1];
  assert.deepStrictEqual(JSON.parse(temprano.replace(/'/g, '"')), orden);
});
