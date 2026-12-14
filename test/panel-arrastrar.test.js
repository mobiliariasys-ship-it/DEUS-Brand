// Panel (admin.html): arrastrar hacia abajo para actualizar. Pedido del dueño
// (14-dic-2026) para el panel instalado en el celular, donde el sistema no
// trae ese gesto.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

function extraer(nombre) {
  const i = html.indexOf('function ' + nombre + '(');
  assert.ok(i >= 0, 'falta ' + nombre);
  let k = html.indexOf('{', i), n = 0;
  for (; k < html.length; k++) {
    if (html[k] === '{') n++;
    else if (html[k] === '}' && --n === 0) break;
  }
  return html.slice(i, k + 1);
}

const ctx = {};
vm.runInNewContext(extraer('pasoArrastre'), ctx);
const paso = ctx.pasoArrastre;

test('arrastrar hacia abajo: espera, tira y desde 70 px suelta para actualizar', () => {
  assert.strictEqual(paso(5, 0, false), 'espera');
  assert.strictEqual(paso(30, 4, false), 'tira');
  assert.strictEqual(paso(69, 0, true), 'tira');
  assert.strictEqual(paso(70, 0, true), 'suelta');
  assert.strictEqual(paso(120, 30, true), 'suelta');
});

test('no actualiza si el dedo sube o va de lado (carruseles)', () => {
  assert.strictEqual(paso(-5, 0, false), 'nada');
  assert.strictEqual(paso(20, 40, false), 'nada');
  assert.strictEqual(paso(4, 15, false), 'nada');
});

test('solo con el panel instalado, y al soltar se vuelve a pedir todo', () => {
  const ref = extraer('refrescarPanel');
  for (const f of ['cargar(true)', 'cargarAds()', 'cargarGastoHora(true)', 'cargarRuleta', 'cargarUtilMensual',
    'cargarIdeasAnuncios', 'cargarResenasPanel', 'cargarAsistente']) {
    assert.ok(ref.includes(f), 'falta ' + f);
  }
  assert.ok(html.includes("if(!('ontouchstart' in window) || !esAppInstalada()) return;"));
  // cargar() devuelve la promesa: así se sabe si las ventas llegaron bien.
  assert.match(extraer('cargar'), /return fetch\(BASE\+'\/admin\/stats/);
});
