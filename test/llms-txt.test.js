'use strict';
// llms.txt (7-dic-2026): el resumen de la tienda que leen ChatGPT y otras IAs
// para recomendarla. Tiene que decir lo mismo que la tienda y el backend: si
// cambia el precio, la batería o una garantía, esta prueba avisa.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { precioBanda } = require('../services/precio');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const llms = leer('llms.txt');
const html = leer('index.html');
const miles = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

test('empieza con el nombre y un resumen corto', () => {
  assert.match(llms, /^# DEUS Band\n\n> .+/);
});

test('el precio es el que cobra el backend, y la cuota la redondea igual que la tienda (cuotaDe en index.html)', () => {
  const p = precioBanda();
  assert.ok(llms.includes('$' + miles(p)), 'precio ' + p);
  assert.ok(llms.includes('3 cuotas sin interés de $' + miles(Math.floor(p / 3 / 10) * 10)), 'cuota');
  assert.ok(html.includes(miles(p)), 'la tienda muestra el mismo precio');
});

test('dice lo mismo que la tienda: batería, agua, garantías y envío', () => {
  for (const dato of ['20 días', '1 ATM', '10 días', '60 días', '6 meses', '1 a 3 días hábiles', 'Da Halo', 'Strava', 'Apple Health']) {
    assert.ok(llms.includes(dato), 'llms.txt: ' + dato);
    assert.ok(html.includes(dato), 'index.html: ' + dato);
  }
});

test('repositorio público: sin correos ni teléfonos', () => {
  assert.ok(!/[\w.-]+@[\w-]+\.[a-z]/i.test(llms), 'sin correos');
  assert.ok(!/\+?56\s?9\s?\d{4}\s?\d{4}|\b9\d{8}\b/.test(llms), 'sin teléfonos');
});

test('Netlify lo sirve: no cae en ninguna regla que bloquee archivos', () => {
  const toml = leer('netlify.toml');
  assert.ok(!/from = "\/\*\.txt"/.test(toml) && !/from = "\/llms\.txt"/.test(toml));
});
