'use strict';
// Tema de Navidad 2026 «Nieve de vidrio dorada» (opción 3, elegida por el dueño el 15-dic-2026).
// Se prende con clases desde el <head> y se apaga solo: estas pruebas cuidan las fechas y que
// todo el tema cuelgue de esas clases (sin ellas la tienda queda igual que antes).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ini = SRC.indexOf('window.NAVIDAD = {');
const fin = SRC.indexOf('</script>', ini);

function clasesEl(fechaIso) {
  const lista = new Set();
  const ctx = vm.createContext({
    window: {},
    document: { documentElement: { classList: { add: (...c) => c.forEach(x => lista.add(x)) } } },
    Date: { now: () => Date.parse(fechaIso), parse: Date.parse },
  });
  vm.runInContext(SRC.slice(ini, fin), ctx);
  return [...lista].sort().join(' ');
}

test('el tema se prende ya y se apaga solo al terminar el 25-dic (hora de Chile)', () => {
  assert.ok(ini > 0 && ini < SRC.indexOf('</head>'), 'las clases se ponen desde el <head>, sin parpadeo');
  assert.strictEqual(clasesEl('2026-12-15T15:00:00Z'), 'nav nav-caja nav-llega nvp-vidrio nvr-oro');
  assert.strictEqual(clasesEl('2026-12-20T23:59:00-03:00'), 'nav nav-caja nav-llega nvp-vidrio nvr-oro', 'el 20-dic todavía se promete');
  // El 21-dic el dueño pidió sacar «compra antes del 21»: ese día ya se leía como plazo vencido.
  assert.strictEqual(clasesEl('2026-12-21T00:00:00-03:00'), 'nav nav-caja nvp-vidrio nvr-oro', 'desde el 21-dic ya no promete llegar antes de Navidad');
  assert.strictEqual(clasesEl('2026-12-21T09:00:00-03:00'), 'nav nav-caja nvp-vidrio nvr-oro');
  assert.strictEqual(clasesEl('2026-12-25T23:59:00-03:00'), 'nav nav-caja nvp-vidrio nvr-oro');
  // La cajita «Empieza el 2027…» (elegida el 21-dic-2026) sigue sola después del tema, hasta el 7-ene.
  assert.strictEqual(clasesEl('2026-12-26T00:00:00-03:00'), 'nav-caja', 'el 26-dic se apaga el tema y queda la cajita');
  assert.strictEqual(clasesEl('2027-01-07T23:59:00-03:00'), 'nav-caja');
  assert.strictEqual(clasesEl('2027-01-08T00:00:00-03:00'), '', 'el 8-ene la tienda vuelve a la normalidad');
});

test('la línea «Llega antes de Navidad» usa la misma fecha que corta la promesa', () => {
  const m = SRC.match(/window\.NAVIDAD = \{ fin: '([^']+)', llegaHasta: '([^']+)', fecha: '([^']+)', cajaHasta: '([^']+)' \}/);
  assert.ok(m, 'falta window.NAVIDAD');
  assert.ok(Date.parse(m[2]) < Date.parse(m[1]));
  const [d, mes] = m[3].split('-');
  assert.strictEqual(mes, 'dic');
  // llegaHasta es el fin de ese día en Chile (UTC-3 en diciembre).
  assert.strictEqual(new Date(Date.parse(m[2]) - 3 * 3600e3 - 1).getUTCDate(), Number(d));
});

test('todo el CSS del tema depende de sus clases o de sus propias piezas (.nv-…)', () => {
  const i = SRC.indexOf('/* ── Navidad 2026 «Nieve de vidrio dorada»: todo cuelga de html.nav');
  assert.ok(i > 0);
  const css = SRC.slice(i, SRC.indexOf('</style>', i)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '');
  const reglas = css.replace(/@media[^{]*\{/g, '').split('}').map(r => r.trim()).filter(r => r.includes('{'));
  assert.ok(reglas.length > 40);
  for (const r of reglas) {
    for (const s of r.slice(0, r.indexOf('{')).split(',').map(x => x.trim())) {
      assert.ok(/^html\.(nav|nav-llega|nvp-vidrio|nvr-oro|nv-ruleta)\b/.test(s) || /^\.(nv-|rl-card \.nv-)/.test(s), 'regla fuera del tema: ' + s);
    }
  }
});

test('la nieve sale con la página: no espera al «load» y lo animado no está dentro de los SVG', () => {
  const i = SRC.indexOf('/* ── Navidad 2026 «Nieve de vidrio dorada» (opción 3, elegida por el dueño el 15-dic-2026).\n   Nieve esponjosa');
  assert.ok(i > 0, 'falta el script del tema');
  assert.ok(i > SRC.indexOf('class="buybox"') && i < SRC.indexOf('id="stickyBuy"'), 'va justo después de la caja del precio');
  const js = SRC.slice(i, SRC.indexOf('</script>', i));
  assert.doesNotMatch(js, /addEventListener\('load'/, 'esperar al load la atrasaba segundos en el celular');
  assert.match(js, /\n  iniciar\(\);\n/);
  assert.doesNotMatch(js, /<ellipse class="nv-(agua|destello)"|<path class="nv-chispa"/, 'lo que se mueve va en <i>, no dentro del SVG');
  // Sin nieve cayendo (pedido del dueño, 15-dic-2026): solo la nieve de los bordes.
  assert.ok(!SRC.includes('nv-nevada') && !/function nevada\(/.test(SRC), 'volvió la nieve que cae');
  assert.match(js, /function ponerNieve\(/, 'la nieve de los bordes se queda');
});

// La cajita DEUS bajo el precio va en su propio script: no depende del tema de Navidad.
function scriptCajita(h) {
  const i = h.indexOf('/* ── Cajita DEUS bajo el precio');
  assert.ok(i > 0, 'falta el script de la cajita');
  return h.slice(i, h.indexOf('</script>', i));
}

test('la cajita lleva la caja DEUS que se abre en vez del 🎄', () => {
  const fs = require('fs'), path = require('path');
  const h = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const f = scriptCajita(h);
  assert.ok(f.includes('img/sorteo-caja.webm') && f.includes('img/sorteo-caja.mp4') && f.includes('img/sorteo-caja-final.webp'));
  assert.ok(!f.includes('🎄</span>'), 'volvió el árbol en el recuadro');
  assert.match(f, /IntersectionObserver/);
  assert.match(h, /\.nv-llega \.nv-caja\{/);
});

test('el recuadro de Navidad ya no nombra Aysén ni Magallanes (pedido del dueño, 15-dic-2026)', () => {
  const fs = require('fs'), path = require('path');
  const h = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(!/<small>[^<]*Ays/.test(scriptCajita(h)));
});

test('la cajita dice el texto que eligió el dueño (21-dic-2026) y no promete fechas de llegada', () => {
  const fs = require('fs'), path = require('path');
  const h = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const f = scriptCajita(h);
  assert.ok(f.includes('<b>Empieza el 2027 en tu mejor versión</b><small>Mide tu sueño, tu pulso y tu recuperación</small>'));
  assert.doesNotMatch(f.slice(f.indexOf('(function')), /antes de Navidad|compras antes|FECHA_LARGA/);
  assert.match(f, /classList\.contains\('nav-caja'\)/);
  const i = h.indexOf('/* ── Cajita DEUS bajo el precio');
  assert.ok(i > h.indexOf('class="buybox"') && i < h.indexOf('id="stickyBuy"'), 'va justo después de la caja del precio');
  // Se apaga al terminar el 7-ene en Chile (UTC-3 en enero).
  const m = h.match(/cajaHasta: '([^']+)'/);
  assert.strictEqual(m[1], '2027-01-08T03:00:00Z');
});
