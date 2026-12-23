// Orden de los colores en la portada: negra, gris y rosada. El 22-dic-2026 la
// rosada pasó al segundo lugar y el 23-dic el dueño pidió volver al orden
// anterior, con la rosada tercera. goSlide() mueve la galería por posición y marca los círculos
// por posición: las fotos de #slides, los .cdot y colorOrder tienen que ir en
// el mismo orden o se elegiría un color distinto al que se ve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('carrusel, círculos y colorOrder en el mismo orden: negra, gris, rosada', () => {
  const orden = HTML.match(/const colorOrder = \[([^\]]*)\];/)[1].match(/'(\w+)'/g).map(c => c.slice(1, -1));
  assert.deepStrictEqual(orden, ['negra', 'gris', 'rosada']);
  const i = HTML.indexOf('<div class="slider-dots">');
  const slides = HTML.slice(HTML.lastIndexOf('id="slides"', i), i);
  const fotos = [...slides.matchAll(/<img class="slide"[^>]*data-color="(\w+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(fotos, orden, 'las fotos del carrusel');
  const circulos = [...HTML.matchAll(/<div class="cdot[^"]*"[^>]*onclick="setColor\('(\w+)',this\)"/g)].map(m => m[1]);
  assert.deepStrictEqual(circulos, orden, 'los círculos de color');
  assert.strictEqual((HTML.slice(i, i + 400).match(/class="sdot/g) || []).length, 3, 'un puntito por foto');
});
