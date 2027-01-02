'use strict';
// El orden de las reseñas (el dueño, 2-ene-2027: «testea cómo quedan mejor las reseñas, en qué orden; el video siempre
// déjalo primero»). El video va primero para todos; la prueba «resenas» (tr1) cambia lo que viene después.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../services/ruleta-pruebas');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// Un carrusel de mentira: tarjetas con data-rid, las de texto con .rv-sin-foto y la del video con <video>.
function carrusel(tarjetas) {
  const hijos = tarjetas.map(([rid, tipo]) => ({
    rid, tipo,
    classList: { contains: c => (c === 'rv-sin-foto' ? tipo === 'texto' : c === 'review-card') },
    querySelector: q => (q === 'video' && tipo === 'video' ? {} : null),
    getAttribute: a => (a === 'data-rid' ? rid : null),
  }));
  const flecha = { flecha: true };
  const carr = {
    hijos: hijos.concat(flecha),
    querySelectorAll(q) {
      const t = this.hijos.filter(h => !h.flecha);
      if (q === ':scope > .review-card') return t;
      if (q === ':scope > .review-card:not(.rv-sin-foto)') return t.filter(h => h.tipo !== 'texto');
      throw new Error('selector no previsto: ' + q);
    },
    querySelector(q) {
      if (q === ':scope > .rv-arrow') return flecha;
      if (q === ':scope > .rv-sin-foto') return this.hijos.find(h => h.tipo === 'texto') || null;
      throw new Error('selector no previsto: ' + q);
    },
    insertBefore(x, antes) { this.hijos = this.hijos.filter(h => h !== x); this.hijos.splice(this.hijos.indexOf(antes), 0, x); },
    orden() { return this.hijos.filter(h => !h.flecha).map(h => h.rid); },
  };
  return carr;
}
function correr(carr) {
  const i = HTML.indexOf('function barajar(a){'), j = HTML.indexOf('\n(function(){', i);
  assert.ok(i > 0 && j > i, 'falta el bloque que ordena las reseñas');
  const ctx = vm.createContext({ document: { getElementById: id => (id === 'reviewsCarr' ? carr : null) }, Math, rehacerModalResenas() {}, armarRolloResenas() {} });
  vm.runInContext(HTML.slice(i, j).replace('var ordenResenas=null;', 'var ordenResenas=null; this.verOrden=function(){ return ordenResenas; };'), ctx);
  return ctx;
}
const TARJETAS = [['f1', 'foto'], ['f2', 'foto'], ['t1', 'texto'], ['v', 'video'], ['f3', 'foto'], ['t2', 'texto'], ['f4', 'foto']];

test('el video va siempre primero y las de solo texto al final, en cualquier orden al azar', () => {
  for (let k = 0; k < 40; k++) {
    const carr = carrusel(TARJETAS); correr(carr);
    const o = carr.orden();
    assert.strictEqual(o[0], 'v');
    assert.deepStrictEqual(o.slice(1, 5).sort(), ['f1', 'f2', 'f3', 'f4']);
    assert.deepStrictEqual(o.slice(5).sort(), ['t1', 't2']);
  }
});

test('la b y la c dejan sus reseñas justo después del video, en su orden, y se saltan las que no están', () => {
  const carr = carrusel(TARJETAS), ctx = correr(carr);
  ctx.ordenarResenas(['f4', 'no-esta', 'f2']);
  const o = carr.orden();
  assert.deepStrictEqual(o.slice(0, 3), ['v', 'f4', 'f2']);
  assert.deepStrictEqual(o.slice(3, 5).sort(), ['f1', 'f3']);
  assert.deepStrictEqual(o.slice(5).sort(), ['t1', 't2']);
  // Llega una del panel (entra en un lugar al azar, incluso antes del video): ordenarResenas() la ordena con lo guardado.
  carr.hijos.unshift({ rid: 'no-esta', tipo: 'foto', classList: { contains: c => c === 'review-card' }, querySelector: () => null, getAttribute: a => (a === 'data-rid' ? 'no-esta' : null) });
  ctx.ordenarResenas();
  assert.deepStrictEqual(carr.orden().slice(0, 4), ['v', 'f4', 'no-esta', 'f2']);
});

test('la página y el servidor: tres versiones, entra quien llega a las reseñas y el paso es abrir la compra', () => {
  const d = P.PRUEBAS.resenas;
  assert.deepStrictEqual([d.familia, d.exito, d.prefijo, d.paso, Object.keys(d.versiones)], ['tienda', 'ventas', 'tr1', 'abren el checkout', ['a', 'b', 'c']]);
  assert.ok(!d.elegida, 'corre: no hay una elegida');
  assert.deepStrictEqual(P.leerEvento('accion:tr1-c-giro-ig'), { prueba: 'resenas', version: 'c', que: 'giro', ig: true });
  assert.ok(HTML.includes("resenas: { p: 'tr1', v: ['a', 'b', 'c'] }"));
  assert.ok(HTML.includes("['orden', 'pildora', 'resenas'].forEach(function (t) { try { PINTAR[t](version(t)); } catch (e) {} });"));
  assert.ok(HTML.includes("ojoRv.disconnect(); entrar('resenas');"));
  // Las reseñas de la página que nombra cada versión existen (las otras son del panel).
  const m = HTML.match(/var ORDEN_RESENAS = (\{[^\n]*\});/);
  const orden = vm.runInNewContext('(' + m[1] + ')');
  assert.deepStrictEqual(Object.keys(orden), ['b', 'c']);
  for (const id of [].concat(orden.b, orden.c).filter(x => x.startsWith('f-'))) assert.ok(HTML.includes(`data-rid="${id}"`), id);
});
