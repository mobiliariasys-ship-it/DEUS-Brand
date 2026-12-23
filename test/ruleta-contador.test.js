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

function cargar(ahoraIso, search) {
  const X = Date.parse(ahoraIso);
  class Reloj extends Date { constructor(...a) { if (a.length) super(...a); else super(X); } static now() { return X; } }
  const ctx = vm.createContext({ Date: Reloj, Intl, Math, String, ...(search != null ? { location: { search } } : {}) });
  vm.runInContext(SRC + '\nthis.f = { mesActual, finSorteo, htmlCuentaSorteo, htmlBotonGiro, cuentaSorteo, formaCd };', ctx);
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

test('opción 1 (elegida por el dueño el 23-dic-2026): un reloj grande con días, horas, minutos y segundos', () => {
  const f = cargar('2026-12-23T00:49:30-03:00');
  assert.strictEqual(f.formaCd, 'reloj');
  assert.strictEqual(f.htmlCuentaSorteo(), '<div class="rl-cdw rl-cdr" data-ult="false"><div class="rl-kick">Sorteo de diciembre · cierra en</div>' +
    '<div class="rl-cdreloj" id="rl-cd" role="timer"><span class="u"><b data-k="d">08</b><small>días</small></span><i>:</i><span class="u"><b data-k="h">23</b><small>horas</small></span><i>:</i>' +
    '<span class="u"><b data-k="m">10</b><small>min</small></span><i>:</i><span class="u"><b data-k="s">30</b><small>seg</small></span></div></div>');
  // El último día: sin los días, en rojo (clase «ultimo») y lo dice.
  const ultimo = cargar('2026-12-31T22:30:05-03:00').htmlCuentaSorteo();
  assert.match(ultimo, /^<div class="rl-cdw rl-cdr ultimo" data-ult="true"><div class="rl-kick">Último día · sorteo de diciembre · cierra en<\/div><div class="rl-cdreloj" id="rl-cd" role="timer"><span class="u"><b data-k="h">01<\/b><small>horas<\/small><\/span>/);
  assert.ok(!/data-k="d"/.test(ultimo));
  // Con 1 día dice «día».
  assert.match(cargar('2026-12-30T22:30:05-03:00').htmlCuentaSorteo(), /<b data-k="d">01<\/b><small>día<\/small>/);
  // El botón de girar queda como siempre (solo la forma «boton» lleva la cuenta adentro).
  assert.strictEqual(f.htmlBotonGiro(), '<button class="rl-btn" id="rl-btn" type="submit">Girar y participar</button>');
  // El reloj nuevo no choca con «Tu premio vence en» (.rl-reloj, en la pantalla del premio).
  assert.ok(!/\.rl-reloj\{display:flex/.test(HTML));
});

test('las otras formas se pueden mirar con ?cd= (barra y en el botón)', () => {
  const b = cargar('2026-12-23T00:49:30-03:00', '?cd=barra');
  assert.strictEqual(b.formaCd, 'barra');
  assert.match(b.htmlCuentaSorteo(), /<span>Sorteo de diciembre<\/span><span class="q" id="rl-cd" role="timer"><span class="ql">quedan <\/span><b>8 días · 23:10:30<\/b><\/span>/);
  assert.match(b.htmlCuentaSorteo(), /<i style="width:28\.\d\d%"><\/i>/, 'queda ~29% del mes');
  // El último día la barra mide las horas de ese día.
  const bu = cargar('2026-12-31T22:30:05-03:00', '?cd=barra').htmlCuentaSorteo();
  assert.match(bu, /<span>Último día del sorteo<\/span>/);
  assert.match(bu, /<i style="width:6\.2\d%"><\/i>/);
  const bt = cargar('2026-12-23T00:49:30-03:00', '?cd=boton');
  assert.strictEqual(bt.htmlCuentaSorteo(), '<div class="rl-kick rl-cdw" data-ult="false">Sorteo de diciembre</div>');
  assert.match(bt.htmlBotonGiro(), /<span>Girar y participar<\/span><small id="rl-cd" role="timer">⏳ El sorteo cierra en <b>8d 23h 10m 30s<\/b><\/small><\/button>$/);
  assert.strictEqual(cargar('2026-12-23T00:49:30-03:00', '?cd=otra').formaCd, 'reloj', 'una forma que no existe: el reloj');
});

test('la forma de antes (cajitas) sigue igual: dice cuánto falta, y el último día lo avisa', () => {
  const html = cargar('2026-12-23T00:49:30-03:00', '?cd=actual').htmlCuentaSorteo();
  assert.match(html, /Sorteo de diciembre · cierra en<\/span><span class="rl-cd" id="rl-cd" role="timer"><i><b>08<\/b>d<\/i><i><b>23<\/b>h<\/i><i><b>10<\/b>m<\/i><i><b>30<\/b>s<\/i>/);
  const ultimo = cargar('2026-12-31T22:30:05-03:00', '?cd=actual').htmlCuentaSorteo();
  assert.match(ultimo, /class="rl-kick rl-kick-cd rl-cdw ultimo" data-ult="true"><span>Último día · sorteo de diciembre · cierra en/);
  assert.ok(!/<b>00<\/b>d/.test(ultimo), 'el último día no muestra «00 d»');
  assert.match(ultimo, /<i><b>01<\/b>h<\/i><i><b>29<\/b>m<\/i><i><b>55<\/b>s<\/i>/);
  // Pasada la medianoche, ya cuenta el de enero.
  assert.match(cargar('2027-01-01T00:00:01-03:00', '?cd=actual').htmlCuentaSorteo(), /Sorteo de enero · cierra en/);
  assert.match(cargar('2027-01-01T00:00:01-03:00').htmlCuentaSorteo(), /Sorteo de enero · cierra en/);
});

test('se mueve cada segundo mientras la ruleta está abierta y se detiene al cerrarla', () => {
  assert.ok(HTML.includes('    if (!relojSorteo) relojSorteo = setInterval(moverCuentaSorteo, 1000);'));
  assert.match(HTML, /function moverCuentaSorteo\(\) \{\n    var el = document\.getElementById\('rl-cd'\);\n    if \(!el\) \{ clearInterval\(relojSorteo\); relojSorteo = 0; return; \}/);
  // El reloj cambia solo los números que cambian (y ese da la vuelta); al pasar al último día se arma de nuevo.
  assert.ok(HTML.includes("if (b.textContent !== t) { b.textContent = t; b.classList.remove('gira'); void b.offsetWidth; b.classList.add('gira'); }"));
  assert.ok(HTML.includes("if (formaCd === 'actual' || caja.getAttribute('data-ult') !== String(!c.d)) {"));
  // Sin animación para quien la tiene apagada en su teléfono.
  assert.match(HTML, /@media \(prefers-reduced-motion: reduce\)\{\.rl-cdreloj b\.gira\{animation:none;\}/);
});
