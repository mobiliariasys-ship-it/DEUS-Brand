'use strict';
// IA fija al lado del Dashboard en el PC y el monitor (pedido del dueño,
// 5-dic-2026): con pantalla ancha queda abierta a la derecha, el panel se
// sigue actualizando (salvo mientras escribe) y la ✕ la esconde (se recuerda).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
function funcion(nombre) {
  const i = HTML.search(new RegExp('function ' + nombre + '\\('));
  assert.ok(i >= 0, 'falta ' + nombre + '()');
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
}

test('con pantalla ancha y mouse se fija sola al entrar; si la escondió, no', () => {
  assert.match(HTML, /var IA_FIJA_MQ = '\(min-width:1500px\) and \(hover:hover\) and \(pointer:fine\)';/);
  assert.match(HTML, /if\(location\.hash==='#ia'\) abrirIA\(\); else if\(location\.hash==='#sec-resenas'\) irA\('sec-resenas'\); else if\(puedeFijarIA\(\) && prefFijaIA\(\)\) abrirIA\(true\);/);
  assert.match(HTML, /html\.ia-fija \.shell\{padding-right:var\(--ia-ancho\);\}/);
  assert.match(HTML, /html\.ia-fija \.ia-panel\{top:0;right:0;bottom:0;width:var\(--ia-ancho\);/);
  assert.match(HTML, /html\.ia-fija \.ia-fab\{display:none;\}/);
});

test('fija, el panel se repinta y solo espera mientras escribe', () => {
  assert.match(HTML, /if \(!primera && \(\(IA\.abierto && !IA\.fija\) \|\| iaEscribiendo\(\)\)\) \{ statsPendientes = d; avisarVentas\(d\); return; \}/);
  const ctx = vm.createContext({ IA: { abierto: true, fija: true }, Date });
  vm.runInContext(funcion('iaEscribiendo') + '\n' + funcion('iaEnUso'), ctx);
  assert.strictEqual(ctx.iaEscribiendo(), false, 'sin teclear: se repinta');
  assert.strictEqual(ctx.iaEnUso(), false, 'fija y sin mirarla: no cuenta como minutos en la IA');
  ctx.IA.ultTecla = Date.now();
  assert.strictEqual(ctx.iaEscribiendo(), true, 'tecleando: espera');
  ctx.IA.ultTecla = Date.now() - 3000;
  assert.strictEqual(ctx.iaEscribiendo(), false, 'paró hace 3 s: se pone al día');
  ctx.IA.sobre = true;
  assert.strictEqual(ctx.iaEnUso(), true, 'con el mouse encima sí cuenta');
  ctx.IA.fija = false; ctx.IA.sobre = false;
  assert.strictEqual(ctx.iaEnUso(), true, 'flotante y abierta: cuenta como antes');
});

test('la ✕ la esconde y lo recuerda; achicar la ventana no cambia la preferencia', () => {
  const guardado = {};
  const clases = new Set();
  const ctx = vm.createContext({
    IA: { abierto: true, fija: true }, statsPendientes: null, Event: function (t) { this.type = t; },
    window: { dispatchEvent() {} },
    document: { getElementById: () => ({ classList: { remove() {}, add() {} } }), documentElement: { classList: { remove: (...c) => c.forEach(x => clases.delete(x)), toggle() {}, add: c => clases.add(c) } } },
    localStorage: { getItem: k => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = v; } },
    programarIA() {}, pintarSiCambio() {}, cargarChats() {}, pestanaIA() {}, ajustarIATeclado() {}
  });
  vm.runInContext(funcion('guardarPrefFijaIA') + '\n' + funcion('prefFijaIA') + '\n' + funcion('cerrarIA'), ctx);
  clases.add('ia-fija');
  ctx.cerrarIA(true);
  assert.strictEqual(guardado['deus-ia-fija'], undefined, 'por tamaño: no cambia la preferencia');
  assert.ok(!clases.has('ia-fija'));
  ctx.IA.abierto = true; ctx.IA.fija = true;
  ctx.cerrarIA();
  assert.strictEqual(guardado['deus-ia-fija'], '0', 'con la ✕: queda escondida');
  assert.strictEqual(ctx.prefFijaIA(), false);
  // Escape no esconde la IA fija.
  assert.match(HTML, /if \(e\.key === 'Escape' && IA\.abierto && !IA\.fija\) cerrarIA\(\);/);
});
