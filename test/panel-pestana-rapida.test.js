'use strict';
// «Cuando pincho los logos de la ruleta o el de la casa se demora mucho en
// cambiar» (dueño, 14-dic-2026, desde el celular). Tocar 🏠 Hoy o 🎡 Ruleta:
//  - saliendo de la IA DEUS, primero se repintaba todo el panel con lo que
//    llegó mientras chateaba y recién después cambiaba la pestaña;
//  - el salto se animaba si era corto;
//  - el ícono se coloreaba con una transición;
//  - y al cerrar la IA las tarjetas cambiaban de fondo y había que volver a
//    pintarlas todas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};

function armarCierre() {
  const r = { pintados: [], chats: 0, timers: [] };
  const ctx = vm.createContext({
    IA: { abierto: true, fija: false },
    document: { getElementById: () => ({ classList: { remove() {} } }), documentElement: { classList: { remove() {} } } },
    window: { dispatchEvent() {} }, Event: function Event() {},
    pestanaIA() {}, guardarPrefFijaIA() {}, programarIA() {}, ajustarIATeclado() {},
    pintarSiCambio: d => r.pintados.push(d), cargarChats: () => r.chats++,
    setTimeout: (f, ms) => r.timers.push({ f, ms })
  });
  vm.runInContext('var statsPendientes = null;\n' + extraer('ponerseAlDiaIA') + '\n' + extraer('cerrarIA'), ctx);
  return { ctx, r };
}

test('al salir de la IA, la pestaña cambia primero y el panel se pone al día un momento después', () => {
  const { ctx, r } = armarCierre();
  vm.runInContext("statsPendientes = { v: 1 }; cerrarIA();", ctx);
  assert.deepStrictEqual(r.pintados, [], 'no repinta todo antes de cambiar de pestaña');
  assert.strictEqual(r.timers.length, 1);
  assert.strictEqual(r.timers[0].ms, 150);
  r.timers[0].f();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.pintados)), [{ v: 1 }]);
  assert.strictEqual(r.chats, 1);
  assert.strictEqual(vm.runInContext('statsPendientes', ctx), null);
});

test('si vuelve a abrir la IA antes, no repinta (queda pendiente); sin nada pendiente, no programa nada', () => {
  const { ctx, r } = armarCierre();
  vm.runInContext("statsPendientes = { v: 2 }; cerrarIA(); IA.abierto = true;", ctx);
  r.timers[0].f();
  assert.deepStrictEqual(r.pintados, []);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(vm.runInContext('statsPendientes', ctx))), { v: 2 });
  const otro = armarCierre();
  vm.runInContext('cerrarIA();', otro.ctx);
  assert.strictEqual(otro.r.timers.length, 0);
});

test('lo que llega después (cada 5 s, ya sin la IA) reemplaza a lo pendiente: no se pinta algo más viejo encima', () => {
  assert.match(extraer('cargar'), /\{ statsPendientes = d; avisarVentas\(d\); return; \}\n\s*statsPendientes = null;[^\n]*\n\s*pintarSiCambio\(d, primera\);/);
});

test('cambiar de pestaña salta directo; solo tocar la que ya está marcada vuelve suave', () => {
  assert.match(extraer('pestana'), /if \(!op\.sinScroll\) irAGrupo\(p, p === antes && !conIA\);/);
});

test('el ícono de la pestaña se colorea al tiro (sin transición de color) y la barra del celular va sólida', () => {
  assert.match(HTML, /\.tb \.tb-i\{font-size:1\.32rem;line-height:1;filter:grayscale\(1\) brightness\(1\.5\);opacity:\.6;transition:transform \.15s;\}/);
  const barra = HTML.match(/html\.pestanas \.tabbar\{display:flex;[^}]*\}/)[0];
  assert.ok(!/backdrop-filter/.test(barra), 'sin vidrio esmerilado en la barra del celular');
  assert.match(barra, /background:#050e12;/);
});

test('en el celular, abrir o cerrar la IA no cambia el fondo de las tarjetas (no hay que volver a pintarlas)', () => {
  const fondo = re => (HTML.match(re) || [])[1];
  const movil = fondo(/@media\(max-width:820px\),\(max-height:520px\) and \(pointer:coarse\)\{\s*section,\.stat,\.vm-caja\{-webkit-backdrop-filter:none;backdrop-filter:none;\s*background:([^;]+);\}/);
  const conIA = fondo(/@media\(max-width:820px\),\(max-height:520px\) and \(pointer:coarse\)\{\s*html\.ia-abierta section,html\.ia-abierta \.stat,html\.ia-abierta \.vm-caja\{background:([^;]+);\}/);
  assert.ok(movil && conIA);
  assert.strictEqual(conIA, movil);
  // Y va DESPUÉS de la regla general de la IA abierta (mismo peso: gana la última).
  assert.ok(HTML.indexOf('html.ia-abierta section,html.ia-abierta .stat,html.ia-abierta .vm-caja{background:linear-gradient(118deg') >
    HTML.indexOf('html.ia-abierta section,html.ia-abierta .stat,html.ia-abierta .vm-caja{background:linear-gradient(160deg'));
});
