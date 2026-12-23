// Botón de compra «Filo celeste» (opción 2 de 3, elegida por el dueño el 23-dic-2026):
// blanco, con una luz celeste (la del pulso del encabezado) que da vueltas por el borde.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('los botones de compra llevan el filo celeste que gira', () => {
  assert.match(HTML, /@property --filo-a\{syntax:'<angle>';inherits:false;initial-value:0deg\}/);
  assert.match(HTML, /@keyframes filoGira\{to\{--filo-a:360deg\}\}/);
  assert.match(HTML, /\.btn-p,\.sb-btn\[data-buy\]\{position:relative;isolation:isolate;box-shadow:[^}]*rgba\(157,215,244,/);
  const i = HTML.indexOf('.btn-p::before,.sb-btn[data-buy]::before{');
  assert.ok(i > 0, 'falta el borde que gira');
  const regla = HTML.slice(i, HTML.indexOf('}', HTML.indexOf('animation:', i)));
  assert.match(regla, /conic-gradient\(from var\(--filo-a\),[^;]*#9dd7f4[^;]*#5ebeee/, 'con el celeste del pulso');
  assert.match(regla, /mask-composite:exclude/, 'solo el contorno: el texto queda a la vista');
  assert.match(regla, /animation:filoGira 3\.2s linear infinite/);
  // Sin máscaras, el ::before taparía el texto: va dentro de @supports.
  const sup = HTML.lastIndexOf('@supports ((-webkit-mask-composite:xor) or (mask-composite:exclude)){', i);
  assert.ok(sup > 0 && !HTML.slice(sup, i).includes('\n}'), 'el borde va dentro de @supports');
  assert.match(HTML, /@media \(prefers-reduced-motion:reduce\)\{\.btn-p::before,\.sb-btn\[data-buy\]::before\{animation:none;\}\}/);
  assert.ok(!/html\.nav \.btn-p\{/.test(HTML), 'el borde dorado de Navidad ya no pisa el celeste');
});
