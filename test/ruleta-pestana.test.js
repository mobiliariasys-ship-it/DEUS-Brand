'use strict';
// El botón de la ruleta. Hasta el 12-dic-2026 era una pestaña gris quieta al
// medio a la izquierda (se probó que se arrastrara y que bajara sola con la
// página, y el dueño pidió dejarla quieta: 22-nov-2026, "ponelo quieto como
// antes"). Desde el 12-dic-2026 (pedido del dueño, opción 2 de las maquetas)
// es un botón dorado igual de quieto, abajo a la izquierda, a la altura del
// botón IA DEUS: la pestaña la abría muy poca gente.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('un toque lo abre, y es un botón de verdad (también con el teclado)', () => {
  assert.ok(html.includes('<button type="button" class="rl-flota" id="ruleta-tab" onclick="abrirRuleta()">'));
  assert.ok(!html.includes('class="rifa-tab"'), 'quedó la pestaña gris');
  assert.ok(!/\.rifa-tab\{/.test(html), 'quedó el estilo de la pestaña gris');
});

test('va quieto abajo a la izquierda, a la altura del chat, y solo sube con la barra de compra', () => {
  assert.match(html, /\.rl-flota\{position:fixed;left:20px;bottom:20px;/);
  assert.match(html, /\.chat-fab\{position:fixed;bottom:20px;right:20px;/);
  assert.ok(html.includes('body.sb-on .rl-flota{bottom:82px;}'));
  assert.ok(html.includes('body.sb-on .chat-fab{bottom:82px;}'));
  // En el celular, igual que el chat: a 16 px del borde y a 76 con la barra.
  assert.match(html, /@media\(max-width:600px\)\{\.rl-flota\{left:16px;bottom:16px;/);
  assert.match(html, /@media\(max-width:600px\)\{\.chat-fab\{[^}]*bottom:16px;right:16px;/);
  assert.match(html, /@media\(max-width:600px\)\{\.rl-flota\{[^\n]*body\.sb-on \.rl-flota\{bottom:76px;\}/);
});

test('sin arrastre ni movimiento: ningún script lo mueve', () => {
  assert.ok(!/(getElementById\('ruleta-tab'\)|\$\('ruleta-tab'\)|\brl)\.style\.(left|top|bottom|right|transform)\b/.test(html), 'un script lo mueve');
  assert.ok(!html.includes("'deus-ruleta-tab'"), 'no guarda una altura');
  assert.ok(!/\.rl-flota\{[^}]*touch-action:none/.test(html), 'el dedo sobre él mueve la página');
  assert.ok(!/\.rl-flota[^{]*\{[^}]*transition:[^}]*transform/.test(html), 'sin transición de posición');
});

test('en el celular no llega al botón del chat', () => {
  // El chat mide ~114 px y queda a 16 px del borde: el botón dorado deja 160 px
  // libres a la derecha; en pantallas de 345 px o menos se acorta el texto
  // (salvo con premio, que es corto y cabe con su «Tu premio»).
  assert.match(html, /\.rl-flota\{left:16px;bottom:16px;height:48px;max-width:calc\(100vw - 160px\);/);
  assert.ok(html.includes('@media(max-width:345px){.rl-flota:not(.premio) small,.rl-flota-gana{display:none;}}'));
});

test('dice lo que corresponde: antes de girar, con premio vivo, y se esconde usado o vencido', () => {
  // Corre pintarFlota() de la página con un botón y un estado de mentira.
  const trozo = (desde) => { const i = html.indexOf(desde); return html.slice(i, html.indexOf('\n', i)); };
  const ini = html.indexOf('  function pintarFlota() {');
  const fn = html.slice(ini, html.indexOf('\n  }\n', ini) + 4);
  function pintar(estado) {
    const txt = { innerHTML: '' }, clases = new Set();
    const boton = { hidden: false, querySelector: () => txt, classList: { toggle: (c, si) => (si ? clases.add(c) : clases.delete(c)) } };
    vm.runInNewContext(trozo('  function nombrePremio(p) {') + '\n' + trozo('  function esc(s) {') + '\n' + fn + '\npintarFlota();', {
      MAYOR: '$10.000',
      document: { getElementById: id => (id === 'ruleta-tab' ? boton : null) },
      leer: () => estado,
    });
    return { hidden: boton.hidden, html: txt.innerHTML, premio: clases.has('premio') };
  }
  const luego = new Date(Date.now() + 864e5).toISOString(), antes = new Date(Date.now() - 864e5).toISOString();
  const p10 = { id: 'p10', etiqueta: '10% OFF', tipo: 'descuento', pct: 10 };
  let r = pintar({});
  assert.strictEqual(r.hidden, false);
  assert.strictEqual(r.premio, false);
  assert.match(r.html, /<small>Tu giro gratis<\/small><b><span class="rl-flota-gana">Gana <\/span>hasta \$10\.000<\/b>/);
  assert.match(pintar({ estado: 'visto' }).html, /Tu giro gratis/);
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego });
  assert.strictEqual(r.hidden, false);
  assert.strictEqual(r.html, '<small>Tu premio</small><b>10% OFF</b>');
  assert.strictEqual(r.premio, true, 'con premio el texto corto se ve entero en 320 px');
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, otro: { premio: { id: 'd3000', etiqueta: '$3.000 OFF' } } });
  assert.strictEqual(r.html, '<small>Tus premios</small><b>Elige uno</b>');
  assert.strictEqual(pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, usado: true }).hidden, true, 'usado');
  assert.strictEqual(pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: antes }).hidden, true, 'vencido');
});

test('se esconde con el panel del chat abierto y entra junto con el botón IA DEUS', () => {
  const i = html.indexOf('  function flotantes(mostrar){');
  const fl = html.slice(i, html.indexOf('\n  }\n', i));
  assert.ok(fl.includes("var rl = $('ruleta-tab'); if(rl) rl.style.display = v;"));
  assert.ok(html.includes("fab.classList.add('fab-in'); var rl=document.getElementById('ruleta-tab'); if(rl) rl.classList.add('fab-in');"));
  assert.ok(html.includes('.rl-flota:not(.fab-in){opacity:0;pointer-events:none;}'));
  // Se pinta al cargar, al cerrar la ruleta y cuando el código ya se usó.
  assert.ok(html.includes("window.addEventListener('resize', ajustarLienzo);\n  pintarFlota();"));
  assert.ok(html.includes("document.removeEventListener('keydown', teclaEsc);\n    pintarFlota();"));
  assert.ok(html.includes('est.usado = true; guardar(est); pintarFlota();'));
});
