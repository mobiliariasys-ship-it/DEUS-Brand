'use strict';
// La ruleta se prende la primera vez que se abre (el dueño, 27-dic-2026: «que sea más llamativo cuando se abre la primera
// vez, con un fondo o unos bordes fluorescentes que combinen»; opción 3: primero el aro y después el borde).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('solo la primera vez que se abre sola: si la pincha, sale normal como antes', () => {
  const linea = HTML.match(/if \(origenRuleta === 'inicio' && !previo\.estado && !estrenada && !grande\) \{[^\n]*\}/)[0];
  const nueva = new Function('var estrenada = false, grande = false; return function (origenRuleta, previo) { var c = []; var card = { classList: { add: function (x) { c.push(x); } } }; ' + linea + ' return c; };');
  for (const origen of ['pestana', 'barra', 'abajo', 'cupon', '']) assert.deepStrictEqual(nueva()(origen, {}), [], origen + ': la pinchó');
  const abrir = nueva();
  assert.deepStrictEqual(abrir('inicio', { estado: 'visto' }), [], 'ya la conocía');
  assert.deepStrictEqual(abrir('inicio', {}), ['estreno']);
  assert.deepStrictEqual(abrir('inicio', {}), [], 'la misma visita, por un error: no parpadea de nuevo');
  assert.strictEqual((HTML.match(/abrirRuleta\('inicio'\)/g) || []).length, 1, 'el único lugar donde se abre sola');
});

test('la luz va detrás de la tarjeta, solo cambia de opacidad y no tiñe el botón', () => {
  assert.ok(HTML.includes(`'<div class="rl-marco"><div class="rl-card" id="rl-card">' + html + '</div><div class="rl-halo" aria-hidden="true"></div></div>'`));
  assert.match(HTML, /\.rl-card\.estreno \+ \.rl-halo\{[^}]*z-index:-1;[^}]*pointer-events:none;/);
  assert.match(HTML, /\.rl-card\.estreno \.rl-form\{position:relative;z-index:1;\}/);
  for (const k of ['rlNeonAro', 'rlNeonGolpe', 'rlNeonBorde']) {
    const cuadros = HTML.match(new RegExp('@keyframes ' + k + '\\{((?:[^{}]*\\{[^}]*\\})+)\\}'))[1];
    assert.deepStrictEqual([...new Set([...cuadros.matchAll(/\{([a-z-]+):/g)].map(m => m[1]))], ['opacity'], k + ' anima solo la opacidad');
  }
  // Parpadea dos veces: menos de 3 destellos por segundo, para no molestar a quien es sensible a la luz.
  const aro = HTML.match(/@keyframes rlNeonAro\{(.*)\}\n/)[1];
  assert.strictEqual((aro.match(/opacity:1/g) || []).length, 2);
  assert.match(HTML, /@media \(prefers-reduced-motion: reduce\)\{\.rl-card\.estreno \+ \.rl-halo,[^}]*animation:none;\}\}/);
});
