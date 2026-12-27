// Estrellas doradas y limpias (opción 1, elegida por el dueño el 27-dic-2026): las mismas en toda la tienda.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('todas las estrellas son doradas: junto al precio, en las reseñas y en la ruleta', () => {
  assert.match(HTML, /\.proof-line \.proof-stars,\.proof-stars,\.review-stars,\.est-oro,\.rl-bn-est b\{color:#fac650 !important;\}/);
  assert.ok(!/\.proof-stars\{color:#f3f8fc/.test(HTML), 'ya no quedan blancas junto al precio');
  const regla = HTML.indexOf('.proof-line .proof-stars,.proof-stars,.review-stars');
  assert.ok(regla > HTML.indexOf('.proof-line,.proof-line *{color:rgba('), 'va después de la que pinta gris toda la línea');
});

test('la forma viene en una letra propia, chica y dentro de la página: no se baja nada aparte', () => {
  const m = /@font-face\{font-family:'Estrella';src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\('woff2'\);unicode-range:U\+2605-2606;\}/.exec(HTML);
  assert.ok(m, 'la letra va metida en la hoja de estilos');
  const datos = Buffer.from(m[1], 'base64');
  assert.strictEqual(datos.subarray(0, 4).toString('latin1'), 'wOF2');
  assert.ok(datos.length < 1024, 'menos de 1 KB: ' + datos.length);
});

test('siguen siendo texto: el promedio y la cantidad salen de las reseñas de la página', () => {
  assert.match(HTML, /<span class="proof-stars">★★★★★<\/span> <b>5\.0<\/b> <span class="proof-count"><span id="rating-count">(\d+)<\/span> reseñas/);
  assert.ok(HTML.includes("st.textContent.match(/★/g)"));
  const n = +/id="rating-count">(\d+)</.exec(HTML)[1];
  assert.strictEqual(n, (HTML.match(/<div class="review-stars">★+<\/div>/g) || []).length, 'el número de partida es el de las tarjetas que trae la página');
});

test('«Comentarios de la comunidad» cambia solo el texto y no borra las estrellas', () => {
  assert.ok(HTML.includes('<div class="reviews-sub"><span class="est-oro">★★★★★</span> · <span id="rv-origen">Comentarios de Instagram</span></div>'));
  assert.ok(HTML.includes("var sub=document.getElementById('rv-origen');") && HTML.includes("sub.textContent='Comentarios de la comunidad'"));
});
