'use strict';
// La ruleta chica (prueba «tamano»; el dueño, 1-ene-2027: «testeemos esta ruleta, hacerla menos invasiva, más pequeña, y esta
// que queda en grande»). Estos tests cuidan que de verdad no moleste: no tapa ni traba la página, se aparta al bajar, cede el
// lugar a la compra, y gira en grande como siempre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const P = require('../services/ruleta-pruebas');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const fn = nombre => {
  const i = HTML.indexOf('  function ' + nombre + '('); assert.ok(i > 0, 'falta ' + nombre);
  return HTML.slice(i, HTML.indexOf('\n  }\n', i) + 4);
};

test('la prueba está en la página y en el servidor: decide por correos y con el freno de ventas en las dos', () => {
  const d = P.PRUEBAS.tamano;
  assert.deepStrictEqual([d.prefijo, Object.keys(d.versiones), d.frenoParejo, P.familiaDe('tamano')], ['rpt', ['a', 'b'], true, 'ruleta']);
  assert.ok(HTML.includes("tamano: { p: 'rpt', v: ['a', 'b'] }"));
  assert.deepStrictEqual(P.leerEvento('accion:rpt-b-giro'), { prueba: 'tamano', version: 'b', que: 'giro' });
  // Lo juntado en las otras sigue igual y esta parte pareja.
  const st = P.normalizar({ pruebas: { momento: { inicio: '2026-12-23', dias: { '2026-12-28': { a: { n: 40, correos: 5, ventas: 1 } } }, evaluaciones: [], ganador: null } } }, '2027-01-02');
  assert.deepStrictEqual([P.configDe(st).tamano.pesos, P.totales(st, 'momento', null).a.n], [{ a: 0.5, b: 0.5 }, 40]);
  // Si la chica junta más correos pero vende claramente menos, no gana.
  st.pruebas.tamano.dias['2027-01-01'] = { a: { n: 1500, correos: 210, ventas: 40 }, b: { n: 1500, correos: 290, ventas: 12 } };
  P.evaluar(st, '2027-01-02');
  assert.ok(P.resumenDe(st, '2027-01-02').pruebas.find(x => x.clave === 'tamano').versiones.find(v => v.version === 'b').frenada);
});

test('sale chica solo cuando se abre sola; quien la abre tocando algo la ve en grande', () => {
  const ini = fn('pantallaInicio');
  assert.ok(HTML.includes("var SE_ABRE_SOLA = ['inicio', 'vuelta', 'interes', 'salida', 'checkout'];"));
  const linea = ini.match(/if \((!grande && [^\n]*)\) return pantallaChica\(\);/);
  const sale = (origenRuleta, x = {}) => vm.runInNewContext(linea[1], { grande: false, sinPrueba: false, despues: false, SE_ABRE_SOLA: ['inicio', 'vuelta', 'interes', 'salida', 'checkout'], origenRuleta, entrarPrueba: () => 'b', ...x });
  assert.deepStrictEqual(['inicio', 'vuelta', 'checkout'].map(o => sale(o)), [true, true, true]);
  assert.deepStrictEqual(['pestana', 'abajo', 'barra'].map(o => sale(o)), [false, false, false]);
  let entro = 0; sale('pestana', { entrarPrueba: () => { entro++; return 'b'; } }); sale('inicio', { grande: true, entrarPrueba: () => { entro++; return 'b'; } });
  assert.strictEqual(entro, 0, 'y no entra a la prueba quien la pinchó, ni la cuenta otra vez al crecer');
  assert.strictEqual(sale('inicio', { entrarPrueba: () => 'a' }), false);
});

test('no es invasiva: no oscurece, no traba la página, deja a la vista la barra de compra y va bajo las demás ventanas', () => {
  const css = HTML.match(/\.rl-capa\.chica\{([^}]*)\}/)[1];
  assert.match(css, /background:none/); assert.match(css, /backdrop-filter:none/); assert.match(css, /pointer-events:none/, 'se puede tocar y deslizar la página al lado');
  const z = Number(css.match(/z-index:(\d+)/)[1]), de = s => Number(HTML.match(new RegExp('\\n' + s + '\\{[^}]*z-index:(\\d+)'))[1]);
  assert.ok(z > de('\\.sticky-buy') && z < de('\\.checkout-overlay') && z < 1100, 'el checkout y el carro la tapan, no al revés');
  assert.match(HTML, /body\.sb-on \.rl-capa\.chica\{padding-bottom:72px;\}/);
  const m = fn('montar');
  assert.ok(m.includes("if (!chica) document.body.style.overflow = 'hidden';") && m.includes("if (!chica) capa.setAttribute('aria-modal', 'true');"));
  assert.ok(HTML.includes("['ruleta', '.rl-capa.abierta:not(.chica)', '.rl-capa.abierta .rl-x']"), '«atrás» no la cierra: saca de la página, como si no estuviera');
  assert.ok(fn('pintarAbajo').includes("if (esChica() && !girando && (otraVentanaAbierta() || document.documentElement.classList.contains('mn-quieto'))) cerrarRuleta();"), 'abrió la compra: se va sola');
});

test('se aparta mientras bajan, vuelve al quedarse quietos y a la cuarta se va; escribiendo no se mueve', () => {
  const clases = new Set(['chica']), relojes = []; let cerrada = 0;
  const ctx = vm.createContext({ QUIETO_MS: 1100, capa: { classList: { contains: c => clases.has(c), add: c => clases.add(c), remove: c => clases.delete(c) } }, inp: { value: '' },
    document: { activeElement: null, getElementById: () => ctx.inp }, cerrarRuleta: () => { cerrada++; }, clearTimeout: () => { relojes.length = 0; }, setTimeout: f => relojes.push(f) });
  vm.runInContext('var VUELTAS_CHICA = 3, vueltasChica = 0, timerChica = 0;' + ['esChica', 'escribiendoChica', 'apartarChica'].map(fn).join('\n'), ctx);
  const baja = () => { ctx.apartarChica(); ctx.apartarChica(); const ido = clases.has('aparte'); relojes.splice(0).forEach(f => f()); return [ido, clases.has('aparte'), cerrada]; };
  assert.deepStrictEqual([baja(), baja(), baja()], [[true, false, 0], [true, false, 0], [true, false, 0]]);
  assert.deepStrictEqual(baja(), [true, true, 1], 'la pasaron de largo cuatro veces');
  clases.delete('aparte'); ctx.inp.value = 'cam';
  ctx.apartarChica(); assert.ok(!clases.has('aparte'), 'con su correo a medio escribir se queda');
});

test('gira en grande, con el correo ya puesto, y dice lo mismo que la grande', () => {
  const g = fn('intentarGiro');
  const i = g.indexOf('if (esChica()) {'), crece = g.slice(i, g.indexOf('correoUsado = correo;'));
  assert.ok(i > g.indexOf('if (sug) {') && crece.includes('pantallaInicio(false, false, false, true);') && crece.includes("document.getElementById('rl-email').value = correo;") && crece.includes('return intentarGiro();'));
  assert.ok(g.indexOf("evento('ruleta-giro');") > g.indexOf('correoUsado = correo;'), 'el giro se cuenta una vez');
  const c = fn('pantallaChica');
  assert.ok(c.includes('<i>Gana hasta</i><b>3 DEUS Band</b> gratis') && c.includes("y quedas en el sorteo. ' + REGLA_SORTEO") && c.includes('BASES') && c.includes('htmlChapaSorteo()'));
  for (const id of ['rl-form', 'rl-email', 'rl-err', 'rl-btn']) assert.ok(c.includes('id="' + id + '"'), id);
  assert.ok(!/giro gratis/i.test(c));
});
