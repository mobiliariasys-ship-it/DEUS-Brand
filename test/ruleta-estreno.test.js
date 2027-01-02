'use strict';
// La ruleta se prendía como un letrero de neón la primera vez que se abría sola (el dueño, 27-dic-2026, opción 3). El
// 2-ene-2027 la sacó: «que cuando se abra sola sea como la segunda foto, ya que la primera es muy invasiva». Desde ese día
// se abre igual que cuando vuelve a salir: sin luz rosada alrededor de la tarjeta ni del aro.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('cuando se abre sola ya no se prende como neón: se ve igual que cuando vuelve a salir', () => {
  for (const x of ['estreno', 'rl-halo', 'rlNeon']) assert.ok(!HTML.includes(x), x + ' no vuelve');
  assert.ok(HTML.includes(`capa.innerHTML = '<div class="rl-marco"><div class="rl-card" id="rl-card">' + html + '</div></div>';`));
  assert.match(HTML, /\.rl-marco\{position:relative;display:flex;width:100%;max-width:370px;\}/);
  // La tarjeta es la misma se abra sola o la abran: ninguna clase depende de que se haya abierto sola.
  const f = /function pantallaInicio\([^)]*\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.ok(!/origenRuleta === 'inicio'/.test(f), 'pantallaInicio no distingue si se abrió sola');
  assert.strictEqual((HTML.match(/abrirRuleta\('inicio'\)/g) || []).length, 1, 'el único lugar donde se abre sola');
});
