'use strict';
// Escribir en la cajita del chat de la IA (#ia-input) se trababa en la web y
// en el celular (4-dic-2026): las letras aparecían con retraso. Causas:
//  1. el refresco de cada 5 s repintaba todo el panel con el chat abierto;
//  2. el vidrio esmerilado (backdrop-filter) de cada tarjeta se recalculaba
//     con cada cuadro, y en la PC el fondo animado lo movía 30 veces por segundo;
//  3. la altura de la cajita se medía con cada tecla.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

function funcion(nombre) {
  const i = HTML.indexOf('function ' + nombre + '(');
  assert.ok(i >= 0, 'falta ' + nombre + '() en admin.html');
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
  throw new Error('sin cierre: ' + nombre);
}

test('con el chat abierto el refresco de 5 s no repinta el panel, pero avisa las ventas', () => {
  const cargar = funcion('cargar');
  assert.match(cargar, /if \(!primera && \(\(IA\.abierto && !IA\.fija\) \|\| iaEscribiendo\(\)\)\) \{ statsPendientes = d; avisarVentas\(d\); return; \}/);
  assert.ok(cargar.indexOf('statsPendientes = d') < cargar.indexOf('pintarSiCambio(d, primera)'), 'se corta antes de pintar');
  // Al cerrar el chat se pone al día con lo último que llegó, un momento
  // después para que la pestaña tocada cambie primero (14-dic-2026).
  const cerrar = funcion('cerrarIA');
  assert.match(cerrar, /if \(statsPendientes\) setTimeout\(function\(\)\{ if \(!IA\.abierto\) ponerseAlDiaIA\(\); \}, 150\);/);
  assert.match(funcion('ponerseAlDiaIA'), /if \(statsPendientes\) \{ var d = statsPendientes; statsPendientes = null; pintarSiCambio\(d\); cargarChats\(\); \}/);
});

test('si los datos no cambiaron no se vuelve a pintar (salvo al minuto)', () => {
  let ahora = 1000000;
  const pintadas = [];
  const ctx = vm.createContext({ Date: { now: () => ahora }, JSON, pintar: d => pintadas.push(d) });
  vm.runInContext('var statsPintado = { txt: "", t: 0 };\n' + funcion('pintarSiCambio'), ctx);
  const d = { vistasHoy: 10, ventas: { hoy: { count: 1 } } };
  ctx.pintarSiCambio(d, true);
  ctx.pintarSiCambio({ vistasHoy: 10, ventas: { hoy: { count: 1 } } });
  assert.strictEqual(pintadas.length, 1, 'mismo contenido: no repinta');
  ctx.pintarSiCambio({ vistasHoy: 11, ventas: { hoy: { count: 1 } } });
  assert.strictEqual(pintadas.length, 2, 'cambió: repinta');
  ahora += 61000;
  ctx.pintarSiCambio({ vistasHoy: 11, ventas: { hoy: { count: 1 } } });
  assert.strictEqual(pintadas.length, 3, 'al minuto repinta igual ("hace 3 min")');
  ctx.pintarSiCambio({ vistasHoy: 11, ventas: { hoy: { count: 1 } } }, true);
  assert.strictEqual(pintadas.length, 4, 'la primera carga siempre pinta');
});

test('con el chat abierto, sin vidrio esmerilado y con el fondo animado quieto', () => {
  assert.ok(HTML.includes('html.ia-abierta section,html.ia-abierta .stat,html.ia-abierta .vm-caja,html.ia-abierta .sidebar{-webkit-backdrop-filter:none;backdrop-filter:none;}'));
  // La regla va después de las del vidrio (también la del celular), para ganarles.
  assert.ok(HTML.indexOf('html.ia-abierta section,') > HTML.lastIndexOf('backdrop-filter:blur('));
  // Flotante (la IA tapa el panel): sin vidrio. Fija al lado en el PC
  // (5-dic-2026): el vidrio sigue y solo el fondo se aquieta mientras escribe.
  assert.ok(funcion('abrirIA').includes("document.documentElement.classList.toggle('ia-abierta', !fijar);"));
  assert.ok(funcion('cerrarIA').includes("document.documentElement.classList.remove('ia-abierta', 'ia-fija', 'ia-escribe');"));
  assert.ok(funcion('cuadro').includes("if (cl.contains('ia-abierta') || cl.contains('ia-escribe')) return;"));
});

test('la altura de la cajita se mide como mucho una vez por cuadro, y escribiendo solo al pasar de línea', () => {
  const cuadros = [];
  const inp = { value: '', scrollHeight: 38, clientHeight: 38, offsetHeight: 40, style: { height: '' }, alturas: [] };
  Object.defineProperty(inp.style, 'height', { set(v) { inp.alturas.push(v); }, get() { return ''; } });
  const ctx = vm.createContext({
    IA: { ajuste: 0, largoInput: 0 },
    requestAnimationFrame: f => { cuadros.push(f); return cuadros.length; },
    document: { getElementById: () => inp },
    Math,
  });
  vm.runInContext(funcion('ajustarInputIA'), ctx);
  const correrCuadro = () => { const f = cuadros.shift(); if (f) f(); };
  // Tres teclas seguidas en el mismo cuadro: una sola medición.
  inp.value = 'h'; ctx.ajustarInputIA(); inp.value = 'ho'; ctx.ajustarInputIA(); inp.value = 'hol'; ctx.ajustarInputIA();
  assert.strictEqual(cuadros.length, 1);
  correrCuadro();
  assert.deepStrictEqual(inp.alturas, [], 'todavía cabe en una línea: no toca la altura');
  // El texto pasa a la segunda línea: ahí sí crece.
  inp.value = 'hola, esto ya no cabe en una sola línea'; inp.scrollHeight = 58;
  ctx.ajustarInputIA(); correrCuadro();
  assert.deepStrictEqual(inp.alturas, ['auto', '58px']);
  // Borrando se mide de nuevo para que se achique.
  inp.value = 'hola'; inp.scrollHeight = 38; inp.clientHeight = 56;
  ctx.ajustarInputIA(); correrCuadro();
  assert.deepStrictEqual(inp.alturas.slice(2), ['auto', '38px']);
  assert.ok(HTML.includes("inp.addEventListener('input', ajustarInputIA);"));
});
