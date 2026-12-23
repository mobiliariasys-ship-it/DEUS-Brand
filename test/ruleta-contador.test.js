// Contador del sorteo en la ruleta (pedido del dueño, 23-dic-2026: «un contador en la ruleta
// para que sea como una urgencia participar»). Cuenta hasta el cierre REAL del sorteo: la
// medianoche del 1 del mes siguiente en Chile (bases: un sorteo por mes calendario, hora de Chile).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ini = HTML.indexOf("  var MESES = ['enero'");
const fin = HTML.indexOf('  var relojSorteo = 0;', ini);
const SRC = HTML.slice(ini, fin);

function cargar(ahoraIso) {
  const X = Date.parse(ahoraIso);
  class Reloj extends Date { constructor(...a) { if (a.length) super(...a); else super(X); } static now() { return X; } }
  const ctx = vm.createContext({ Date: Reloj, Intl, Math, String });
  vm.runInContext(SRC + '\nthis.f = { mesActual, finSorteo, htmlCuentaSorteo };', ctx);
  return ctx.f;
}

test('el sorteo cierra a la medianoche de Chile del 1 del mes siguiente (verano e invierno)', () => {
  const f = cargar('2026-12-23T15:00:00Z');
  assert.strictEqual(f.finSorteo(Date.parse('2026-12-23T15:00:00Z')), Date.parse('2027-01-01T03:00:00Z'));
  assert.strictEqual(f.finSorteo(Date.parse('2027-06-15T15:00:00Z')), Date.parse('2027-07-01T04:00:00Z'), 'en invierno Chile va en UTC-4');
  assert.strictEqual(f.finSorteo(Date.parse('2027-03-10T15:00:00Z')), Date.parse('2027-04-01T03:00:00Z'));
  // El 31-dic a las 23:30 de Chile todavía es diciembre.
  assert.strictEqual(f.mesActual(Date.parse('2026-12-31T23:30:00-03:00')), '2026-12');
});

test('la línea dice cuánto falta, y el último día lo avisa', () => {
  const html = cargar('2026-12-23T00:49:30-03:00').htmlCuentaSorteo();
  assert.match(html, /Sorteo de diciembre · cierra en<\/span><span class="rl-cd" id="rl-cd" role="timer"><i><b>08<\/b>d<\/i><i><b>23<\/b>h<\/i><i><b>10<\/b>m<\/i><i><b>30<\/b>s<\/i>/);
  const ultimo = cargar('2026-12-31T22:30:05-03:00').htmlCuentaSorteo();
  assert.match(ultimo, /class="rl-kick rl-kick-cd ultimo"><span>Último día · sorteo de diciembre · cierra en/);
  assert.ok(!/<b>00<\/b>d/.test(ultimo), 'el último día no muestra «00 d»');
  assert.match(ultimo, /<i><b>01<\/b>h<\/i><i><b>29<\/b>m<\/i><i><b>55<\/b>s<\/i>/);
  // Pasada la medianoche, ya cuenta el de enero.
  assert.match(cargar('2027-01-01T00:00:01-03:00').htmlCuentaSorteo(), /Sorteo de enero · cierra en/);
});

test('se mueve cada segundo mientras la ruleta está abierta y se detiene al cerrarla', () => {
  assert.ok(HTML.includes('    if (!relojSorteo) relojSorteo = setInterval(moverCuentaSorteo, 1000);'));
  assert.match(HTML, /function moverCuentaSorteo\(\) \{\n    var el = document\.getElementById\('rl-cd'\), linea = el && el\.parentNode;\n    if \(!linea\) \{ clearInterval\(relojSorteo\); relojSorteo = 0; return; \}/);
});
