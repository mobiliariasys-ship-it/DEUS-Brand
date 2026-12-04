'use strict';
// Chat de la IA del panel en el iPhone (pedido del dueño, 4-dic-2026): al abrir
// el teclado, iOS no achica 100dvh y el teclado tapaba la cajita y los
// mensajes. Con el teclado arriba, el panel se ajusta a lo que queda visible
// (visualViewport) y esconde las sugerencias y el pie; la página de atrás no
// se mueve; el refresco de cada 5 s queda en pausa con el chat abierto; y en el
// celular no hay vidrio esmerilado (trababa las letras).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

function funcion(nombre) {
  const i = HTML.indexOf('  function ' + nombre + '(');
  assert.ok(i >= 0, 'falta ' + nombre + '() en admin.html');
  return HTML.slice(i, HTML.indexOf('\n  }\n', i) + 4);
}

// Un iPhone de mentira: ventana, visualViewport, el panel, la cajita y los
// mensajes, con el código real del teclado (de IA_MOVIL hasta abrirIA).
function iphone({ ancho = 390, alto = 664, movil = true } = {}) {
  const oyentes = {}, enCajita = {}, cuadros = [], clases = new Set();
  const lista = (o, t) => (o[t] = o[t] || new Set());
  const vv = {
    height: alto, offsetTop: 0, width: ancho,
    addEventListener: (t, f) => lista(oyentes, t).add(f),
    removeEventListener: (t, f) => lista(oyentes, t).delete(f)
  };
  const panel = { style: {}, classList: { add: c => clases.add(c), remove: c => clases.delete(c), contains: c => clases.has(c) } };
  const cajita = { addEventListener: (t, f) => lista(enCajita, t).add(f), removeEventListener: (t, f) => lista(enCajita, t).delete(f) };
  const mensajes = { scrollTop: 0, scrollHeight: 2400 };
  const doc = { activeElement: null, getElementById: id => ({ 'ia-panel': panel, 'ia-input': cajita, 'ia-body': mensajes })[id] || null };
  const win = { innerWidth: ancho, innerHeight: alto, visualViewport: vv, matchMedia: () => ({ matches: movil }) };
  const ctx = {
    window: win, document: doc, IA: { abierto: true },
    requestAnimationFrame: f => { cuadros.push(f); return cuadros.length; },
    cancelAnimationFrame: () => { cuadros.length = 0; }
  };
  vm.createContext(ctx);
  const i = HTML.indexOf('  var IA_MOVIL = ');
  const f = HTML.indexOf('  function abrirIA(){', i);
  assert.ok(i > 0 && f > i, 'el código del teclado va justo antes de abrirIA()');
  vm.runInContext(HTML.slice(i, f), ctx);
  const cuadro = () => { while (cuadros.length) cuadros.shift()(); };
  const emitir = (o, t) => { for (const fn of lista(o, t)) fn(); cuadro(); };
  return {
    ctx, win, doc, vv, panel, clases, cajita, mensajes, oyentes, enCajita, cuadro,
    abrir() { ctx.escucharTecladoIA(true); cuadro(); },
    cerrar() { ctx.IA.abierto = false; ctx.escucharTecladoIA(false); },
    tocarCajita() { doc.activeElement = cajita; emitir(enCajita, 'focus'); },
    soltarCajita() { doc.activeElement = null; emitir(enCajita, 'blur'); },
    teclado(alto, arriba = 0) { vv.height = alto; vv.offsetTop = arriba; emitir(oyentes, 'resize'); },
    moverVista(arriba) { vv.offsetTop = arriba; emitir(oyentes, 'scroll'); }
  };
}
const SIN_ESTILOS = { top: '', height: '', bottom: '', left: '', right: '', width: '', borderRadius: '' };
const estilos = p => Object.fromEntries(Object.keys(SIN_ESTILOS).map(k => [k, p.style[k] || '']));

test('iPhone: con el teclado abierto, el panel queda justo en la parte visible, sobre el teclado', () => {
  const t = iphone();
  t.abrir();
  t.tocarCajita();
  assert.deepStrictEqual(estilos(t.panel), SIN_ESTILOS, 'antes de que suba el teclado, nada cambia');
  // iOS sube el teclado (336 px) y corre la vista 210 px hacia abajo.
  t.teclado(328, 210);
  assert.deepStrictEqual(estilos(t.panel), { top: '210px', height: '328px', bottom: 'auto', left: '0', right: '0', width: '100%', borderRadius: '0' });
  assert.ok(t.clases.has('teclado'), 'esconde las sugerencias y el pie (CSS de .ia-panel.teclado)');
  assert.strictEqual(t.mensajes.scrollTop, 2400, 'el último mensaje queda a la vista');

  // iOS mueve la vista: el panel la sigue, sin volver a bajar los mensajes.
  t.mensajes.scrollTop = 900;
  t.moverVista(150);
  assert.strictEqual(t.panel.style.top, '150px');
  assert.strictEqual(t.mensajes.scrollTop, 900, 'si estaba leyendo más arriba, no lo baja de golpe');

  // Se cierra el teclado (suelta la cajita): vuelve a su CSS.
  t.soltarCajita();
  assert.deepStrictEqual(estilos(t.panel), SIN_ESTILOS);
  assert.ok(!t.clases.has('teclado'));
});

test('al cerrar el chat se quitan los estilos y deja de escuchar el teclado', () => {
  const t = iphone();
  t.abrir();
  t.tocarCajita();
  t.teclado(328, 210);
  assert.ok(t.clases.has('teclado'));
  t.cerrar();
  assert.deepStrictEqual(estilos(t.panel), SIN_ESTILOS);
  assert.ok(!t.clases.has('teclado'));
  for (const ev of ['resize', 'scroll']) assert.strictEqual((t.oyentes[ev] || new Set()).size, 0, 'visualViewport ' + ev);
  for (const ev of ['focus', 'blur']) assert.strictEqual((t.enCajita[ev] || new Set()).size, 0, 'cajita ' + ev);
});

test('no se confunde: sin la cajita activa, con la barra del navegador o en la PC, no cambia nada', () => {
  const t = iphone();
  t.abrir();
  t.teclado(328, 210);
  assert.deepStrictEqual(estilos(t.panel), SIN_ESTILOS, 'sin la cajita activa no es el teclado del chat');
  t.tocarCajita();
  t.teclado(664 - 80, 0);
  assert.deepStrictEqual(estilos(t.panel), SIN_ESTILOS, 'la barra de Safari (80 px) no es el teclado');

  const pc = iphone({ ancho: 1280, alto: 800, movil: false });
  pc.abrir();
  pc.tocarCajita();
  pc.teclado(400, 0);
  assert.deepStrictEqual(estilos(pc.panel), SIN_ESTILOS, 'en la PC no se toca');

  const cerrado = iphone();
  cerrado.ctx.IA.abierto = false;
  cerrado.tocarCajita();
  cerrado.teclado(328, 210);
  assert.deepStrictEqual(estilos(cerrado.panel), SIN_ESTILOS, 'con el chat cerrado no se toca');
});

test('Android (el navegador achica la ventana con el teclado) también queda bien, y girar el teléfono vuelve a medir', () => {
  const t = iphone({ ancho: 412, alto: 800 });
  t.abrir();
  t.tocarCajita();
  t.win.innerHeight = 480;
  t.teclado(480, 0);
  assert.deepStrictEqual(estilos(t.panel), { top: '0px', height: '480px', bottom: 'auto', left: '0', right: '0', width: '100%', borderRadius: '0' }, 'recuerda el alto que tenía sin teclado');
  // De lado: otro ancho, mide de nuevo.
  t.soltarCajita();
  t.win.innerWidth = 800; t.win.innerHeight = 380;
  t.teclado(380, 0);
  t.tocarCajita();
  t.teclado(170, 0);
  assert.strictEqual(t.panel.style.height, '170px');
});

test('el panel escucha el teclado al abrir el chat y lo suelta al cerrarlo', () => {
  assert.ok(funcion('abrirIA').includes('escucharTecladoIA(true);'));
  assert.ok(funcion('cerrarIA').includes('escucharTecladoIA(false);'));
  assert.match(HTML, /<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">/, 'Android achica la ventana con el teclado');
});

test('con el teclado, sin sugerencias ni pie; con el chat abierto en el celular, la página de atrás quieta', () => {
  assert.ok(HTML.includes('.ia-panel.teclado .ia-sug,.ia-panel.teclado .ia-pie{display:none;}'));
  const i = HTML.indexOf('    .ia-panel{right:16px;bottom:16px;height:calc(100vh - 32px);height:calc(100dvh - 32px);}');
  const bloque = HTML.slice(HTML.lastIndexOf('@media', i), HTML.indexOf('\n  }\n', i));
  assert.match(bloque, /^@media\(max-width:600px\),\(max-height:520px\) and \(pointer:coarse\)\{/, 'el mismo corte de celular que usa el JS (IA_MOVIL)');
  assert.ok(bloque.includes('html.ia-abierta body{overflow:hidden;}'));
  assert.ok(bloque.includes('.ia-body{overscroll-behavior:contain;}'));
  assert.ok(HTML.includes("var IA_MOVIL = '(max-width:600px),(max-height:520px) and (pointer:coarse)';"));
});

test('con el chat abierto, el refresco de cada 5 s queda en pausa: solo una vez por minuto revisa las ventas', () => {
  const i = HTML.indexOf("  setInterval(function(){\n    if(!clave || document.getElementById('panel').style.display==='none') return;");
  assert.ok(i > 0, 'el refresco de 5 s');
  const f = HTML.indexOf('}, 5000);', i);
  const cuerpo = HTML.slice(HTML.indexOf('{', i) + 1, f);
  let ahora = 1e12;
  const llamadas = [];
  const ctx = { clave: 'x', document: { getElementById: () => ({ style: { display: 'block' } }) }, IA: { abierto: false }, statsConChat: 0, cargar: p => llamadas.push(p), Date: { now: () => ahora } };
  vm.createContext(ctx);
  const cada5s = vm.runInContext('(function(){' + cuerpo + '})', ctx);
  cada5s();
  assert.deepStrictEqual(llamadas, [false], 'con el chat cerrado, refresca');
  ctx.IA.abierto = true; ctx.statsConChat = ahora;   // lo que hace abrirIA()
  for (let s = 5; s < 60; s += 5) { ahora += 5000; cada5s(); }
  assert.strictEqual(llamadas.length, 1, 'el primer minuto con el chat abierto no pide nada');
  ahora += 5000; cada5s();
  assert.strictEqual(llamadas.length, 2, 'al minuto revisa (cargar avisa las ventas sin repintar)');
  ahora += 5000; cada5s();
  assert.strictEqual(llamadas.length, 2);
  ctx.IA.abierto = false;
  ahora += 5000; cada5s();
  assert.strictEqual(llamadas.length, 3, 'al cerrar el chat vuelve el refresco de 5 s');
  assert.ok(funcion('abrirIA').includes('statsConChat = Date.now();'));
  assert.match(funcion('cargar'), /if \(IA\.abierto && !primera\) \{ statsPendientes = d; avisarVentas\(d\); return; \}/);
});

test('en el celular no hay vidrio esmerilado: tarjetas sólidas del mismo tono', () => {
  const marca = '  @media(max-width:820px),(max-height:520px) and (pointer:coarse){\n    :root{--vidrio:';
  const i = HTML.indexOf(marca);
  assert.ok(i > 0, 'la regla del celular saca el desenfoque');
  assert.ok(i > HTML.lastIndexOf('backdrop-filter:blur('), 'va después de todos los desenfoques, así les gana');
  const bloque = HTML.slice(i, HTML.indexOf('\n  }\n', i));
  assert.ok(!bloque.includes('blur('));
  assert.ok(bloque.includes('section,.stat,#login,.vm-caja,.sidebar{-webkit-backdrop-filter:none;backdrop-filter:none;}'));
  assert.match(bloque, /:root\{--vidrio:linear-gradient\(118deg[^}]*linear-gradient\(160deg,#0b2226,#040c0f\);\}/, 'sin desenfoque, el vidrio es sólido (si no, se vería la foto del fondo nítida detrás de los números)');
  assert.ok(bloque.includes('.sidebar{background:#050e12;}'));
  // Las tarjetas con brillo propio usan var(--vidrio): también quedan sólidas.
  assert.match(HTML, /\.bento \.stat\.hero\{padding:20px 22px 21px;\s*background:radial-gradient\([^;]*\),var\(--vidrio\);/);
});
