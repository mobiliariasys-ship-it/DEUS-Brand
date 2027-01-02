'use strict';
// Prueba «reloj» de la ruleta (idea del dueño, 27-dic-2026: «quizás el contador podría quedar abajo de la ruleta, hazlo
// como otra opción, juega con opciones válidas y con coherencia»).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const RP = require('../services/ruleta-pruebas');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('la prueba está en el servidor y en la página, con las mismas versiones y sus eventos', () => {
  const def = RP.PRUEBAS.reloj;
  assert.deepStrictEqual(Object.keys(def.versiones), ['a', 'b', 'c']);
  assert.strictEqual(RP.familiaDe('reloj'), 'ruleta');
  assert.ok(HTML.includes("reloj: { p: 'rpr', v: ['a', 'b', 'c'], g: 'b' }"), 'decidida: abajo para todos, también si no llega el reparto');
  assert.ok(HTML.includes("var lugar = segunda === true || sinPrueba ? versionPrueba('reloj') : entrarPrueba('reloj')"), 'y también en «otra oportunidad», donde seguía arriba');
  assert.deepStrictEqual(RP.leerEvento('accion:rpr-b'), { prueba: 'reloj', version: 'b', que: 'entra' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpr-c-giro'), { prueba: 'reloj', version: 'c', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpr-a-cli'), { prueba: 'reloj', version: 'a', que: 'cli' });
  for (const x of ['accion:rpr-d', 'accion:rpr-c-tira']) assert.strictEqual(RP.leerEvento(x), null, x);
});

test('lo ya juntado en las otras pruebas sigue igual y la nueva parte pareja', () => {
  const st = RP.normalizar({ pruebas: { correo: { inicio: '2026-12-27', dias: { '2026-12-27': { a: { n: 40, correos: 5, ventas: 1 } } }, evaluaciones: [], ganador: null } } }, '2026-12-28');
  const r = RP.resumenDe(st, '2026-12-28').pruebas;
  assert.deepStrictEqual(r.map(p => p.clave), ['momento', 'correo', 'aviso', 'diseno', 'interes', 'reloj', 'usar', 'afuera', 'dedo']);
  assert.strictEqual(r[1].versiones[0].n, 40);
  assert.deepStrictEqual(r.find(p => p.clave === 'reloj').versiones.map(v => v.n), [0, 0, 0]);
  assert.deepStrictEqual(Object.keys(RP.configDe(st).reloj.pesos), ['a', 'b', 'c']);
});

test('dónde queda la cuenta en cada versión, con la casilla del correo arriba o abajo', () => {
  const i = HTML.indexOf("(abajoCd ? (arriba ?"), expr = HTML.slice(i, HTML.indexOf(" +\n", i));
  const orden = (abajoCd, arriba, chapa) => new Function('abajoCd', 'arriba', 'texto', 'form', 'cuenta', 'rueda', 'rot', 'return ' + expr)(
    abajoCd, arriba, 'texto ', 'correo ', chapa ? '' : 'cuenta ', () => 'ruleta ', 0).trim();
  assert.strictEqual(orden(false, false), 'cuenta texto ruleta correo');
  assert.strictEqual(orden(false, true), 'texto correo cuenta ruleta');
  assert.strictEqual(orden(true, false), 'texto ruleta correo cuenta');
  assert.strictEqual(orden(true, true), 'texto correo ruleta cuenta');
  assert.strictEqual(orden(false, true, true), 'texto correo ruleta');
});

test('la cuenta en la etiqueta: días y hora, y el último día avisa', () => {
  const i = HTML.indexOf('  function textoChapa(c)'), linea = HTML.slice(i, HTML.indexOf('\n', i));
  const texto = new Function('dosCifras', linea + '\nreturn textoChapa;')(n => (n < 10 ? '0' : '') + n);
  assert.strictEqual(texto({ d: 4, h: 13, m: 7, s: 32 }), '⏳ El sorteo cierra en <b>4d 13:07:32</b>');
  assert.strictEqual(texto({ d: 0, h: 1, m: 29, s: 5 }), '⏳ Último día: cierra en <b>01:29:05</b>');
  assert.ok(HTML.includes("if (el.classList.contains('rl-tag-cd')) { el.innerHTML = textoChapa(c); el.classList.toggle('ultimo', !c.d); return; }"), 'se mueve cada segundo');
});
