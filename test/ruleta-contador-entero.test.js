'use strict';
// El contador del sorteo se ve entero en la ruleta (el dueño, 2-ene-2027: «¿es mi idea o queda recortado el contador?»).
// Entre los tramos de alto del CSS, las etiquetas del contador (DÍAS · HORAS · MIN · SEG) quedaban bajo el borde de la
// tarjeta: en un iPhone 13 a 16 dentro de Instagram (390 × 664) faltaban 3 px, y en casi todo lo de menos de 640 px, más.
// encajarRueda achica la rueda lo justo y deja la tarjeta terminar bajo lo último que se ve entero, para que nada quede
// cortado a la mitad. Las medidas de abajo son las de la página real en esos tamaños.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const INI = '  var RUEDA_LADO = 262,';
const FIN = '  // Al girar el celular o cambiar el alto';

// Una tarjeta de mentira: cada parte con su [arriba, abajo] en px desde el borde de arriba de la tarjeta, como queda sin
// ajustar; lo que va bajo la rueda sube lo que se le quita a sus márgenes. achica: la tarjeta entrando (scale .98).
function tarjeta({ alto, escala = 0.8, mt = -22, mb = -10, partes, inicio = true, achica = 1 }) {
  const borde = 1, pad = 18;
  const rueda = { style: { transform: '', marginTop: '', marginBottom: '' } };
  const card = { style: { maxHeight: '' }, clientTop: borde, scrollTop: 0, classList: { contains: c => c === 'inicio' && inicio } };
  const sube = () => {
    const t = rueda.style.marginTop ? parseFloat(rueda.style.marginTop) : mt, b = rueda.style.marginBottom ? parseFloat(rueda.style.marginBottom) : mb;
    return (mt + mb) - (t + b);
  };
  const visible = () => (card.style.maxHeight ? Math.min(parseFloat(card.style.maxHeight), alto) : alto);
  Object.defineProperties(card, {
    offsetHeight: { get: visible },
    clientHeight: { get: () => visible() - 2 * borde },
    scrollHeight: { get: () => partes.fino[1] - borde + pad - sube() }
  });
  card.getBoundingClientRect = () => ({ top: 40, bottom: 40 + visible() * achica, height: visible() * achica });
  const parte = par => ({
    getClientRects: () => (par ? [1] : []),
    getBoundingClientRect: () => ({ top: 40 + (par[0] - sube()) * achica, bottom: 40 + (par[1] - sube()) * achica })
  });
  const els = { '.rl-rueda': rueda, '#rl-form': parte(partes.form), '.rl-cdr': parte(partes.cuenta), '.rl-gan': parte(partes.gan || null), '#rl-no': parte(partes.no), '.rl-fino': parte(partes.fino) };
  card.querySelector = s => els[s] || null;
  const ctx = vm.createContext({
    lienzo: null, ajustarLienzo: () => {},
    document: { getElementById: id => (id === 'rl-card' ? card : null) },
    getComputedStyle: x => (x === card ? { paddingBottom: pad + 'px' } : { transform: `matrix(${escala}, 0, 0, ${escala}, 0, 0)`, marginTop: mt + 'px', marginBottom: mb + 'px' })
  });
  const i = HTML.indexOf(INI), j = HTML.indexOf(FIN, i);
  assert.ok(i > 0 && j > i, 'falta encajarRueda');
  vm.runInContext(HTML.slice(i, j), ctx);
  return { card, rueda, encajar: () => vm.runInContext('encajarRueda()', ctx) };
}
// 390 × 664 (iPhone 13 a 16 dentro de Instagram): la tarjeta mide 640 y las etiquetas terminaban en 643.
const IPHONE = { alto: 640, partes: { form: [446, 553], cuenta: [568, 643], no: [657, 673], fino: [682, 697] } };

test('iPhone normal en Instagram: la rueda se achica lo justo y el contador queda entero, con su aire', () => {
  const t = tarjeta(IPHONE);
  t.encajar();
  // Le faltaban 18 px (3 para las etiquetas y 14 de aire): 0,8 → 0,731, y sus márgenes bajan 9 px cada uno.
  assert.strictEqual(t.rueda.style.transform, 'scale(0.731)');
  assert.strictEqual(t.rueda.style.marginTop, '-31.0px');
  assert.strictEqual(t.rueda.style.marginBottom, '-19.0px');
  // La tarjeta termina justo donde empieza «No, gracias»: no asoma cortado (se ve bajando).
  assert.strictEqual(t.card.style.maxHeight, '640px');
});

test('mientras la tarjeta entra (un poco achicada) mide igual', () => {
  const t = tarjeta({ ...IPHONE, achica: 0.98 });
  t.encajar();
  assert.strictEqual(t.rueda.style.transform, 'scale(0.731)');
  assert.strictEqual(t.card.style.maxHeight, '640px');
});

test('en un celular alto (el iPhone Pro Max) cabe todo: no cambia nada y borra un ajuste anterior', () => {
  const t = tarjeta({ alto: 742, escala: 0.84, mt: -17, mb: -5, partes: { form: [470, 577], cuenta: [592, 669], no: [683, 699], fino: [705, 720] } });
  t.rueda.style.transform = 'scale(0.7)'; t.card.style.maxHeight = '600px';
  t.encajar();
  assert.deepStrictEqual([t.rueda.style.transform, t.rueda.style.marginTop, t.rueda.style.marginBottom, t.card.style.maxHeight], ['', '', '', '']);
});

test('en el iPhone SE no alcanza: la rueda llega a 0,56 y la tarjeta termina bajo el botón, sin el contador a medias', () => {
  const t = tarjeta({ alto: 514, escala: 0.64, mt: -43, mb: -31, partes: { form: [380, 487], cuenta: [501, 576], no: [590, 606], fino: [615, 630] } });
  t.encajar();
  assert.strictEqual(t.rueda.style.transform, 'scale(0.560)');
  assert.strictEqual(t.rueda.style.marginTop, '-53.5px');
  assert.strictEqual(t.rueda.style.marginBottom, '-41.5px');
  assert.strictEqual(t.card.style.maxHeight, '481px', 'termina donde empieza el contador');
});

test('con la línea del último ganador, la tarjeta termina antes de ella; y solo en la pantalla de girar', () => {
  const t = tarjeta({ ...IPHONE, partes: { ...IPHONE.partes, gan: [650, 663], no: [671, 687], fino: [696, 711] } });
  t.encajar();
  assert.strictEqual(t.rueda.style.transform, 'scale(0.731)');
  assert.strictEqual(t.card.style.maxHeight, '633px');
  const p = tarjeta({ ...IPHONE, inicio: false });
  p.rueda.style.transform = 'scale(0.58)';
  p.encajar();
  assert.strictEqual(p.rueda.style.transform, 'scale(0.58)', 'la pantalla del premio no se toca');
  assert.strictEqual(p.card.style.maxHeight, '');
});

test('se ajusta al abrirse, al cargar las letras, al llegar el último ganador y al cambiar el alto (no mientras escribe)', () => {
  assert.ok(HTML.includes('    pedirSorteo();\n    encajarRueda();\n    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(encajarRueda); } catch (e) {}\n'));
  assert.ok(HTML.includes("        if (el) { el.textContent = quienesGanaron(g); encajarRueda(); }"));
  assert.ok(HTML.includes("    if (!(a && a.tagName === 'INPUT' && capa && capa.contains(a))) encajarRueda();"));
  // Las reglas del CSS siguen siendo la base: el ajuste solo achica cuando no cabe.
  assert.ok(HTML.includes('@media (max-height:699px){.rl-card.inicio .rl-rueda{transform:scale(.8);margin:-22px auto -10px;}}'));
});
