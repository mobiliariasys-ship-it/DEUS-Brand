'use strict';
// La ruleta del costado. Hasta el 12-dic-2026 fue una pestaña gris quieta al
// medio a la izquierda (se probó que se arrastrara y que bajara sola con la
// página, y el dueño pidió dejarla quieta: 22-nov-2026, "ponelo quieto como
// antes"). El 12-dic-2026 pasó unas horas a un botón dorado abajo a la
// izquierda, que tapaba los colores, y el dueño eligió la opción B de las
// maquetas «con movimiento que saque chispas»: media ruleta dorada que asoma
// al medio a la izquierda, quieta en su lugar, que gira y saca chispas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('un toque la abre, y es un botón de verdad (también con el teclado)', () => {
  assert.ok(html.includes('<button type="button" class="rl-flota" id="ruleta-tab" onclick="abrirRuleta()" aria-label="Gira la ruleta gratis: gana hasta $10.000">'));
  assert.ok(!html.includes('class="rifa-tab"'), 'quedó la pestaña gris');
  assert.ok(!/\.rifa-tab\{/.test(html), 'quedó el estilo de la pestaña gris');
});

test('va al medio a la izquierda, no abajo (ahí tapaba los colores)', () => {
  assert.match(html, /\.rl-flota\{position:fixed;left:0;top:calc\(50% - 49px\);z-index:900;width:52px;height:98px;/);
  assert.ok(!/\.rl-flota\{[^}]*bottom:/.test(html), 'volvió abajo');
  assert.ok(!html.includes('body.sb-on .rl-flota'), 'no tiene que subir con la barra de compra');
  // Media ruleta afuera de la pantalla: a la vista quedan 36 px de rueda, la
  // flecha y la etiqueta con el monto.
  assert.ok(html.includes('.rl-flota-rueda{position:absolute;left:0;top:0;width:36px;height:72px;overflow:hidden;}'));
  assert.ok(html.includes('.rl-flota-giro{position:absolute;left:-36px;top:0;width:72px;height:72px;display:block;}'));
});

test('sin arrastre: ningún script la cambia de lugar', () => {
  assert.ok(!/(getElementById\('ruleta-tab'\)|\$\('ruleta-tab'\)|\brl)\.style\.(left|top|bottom|right|transform)\b/.test(html), 'un script la mueve');
  // Las funciones que la pintan y la hacen girar no tocan su estilo: el giro es CSS.
  for (const f of ['  function pintarFlota() {', '  function girarFlota() {']) {
    const i = html.indexOf(f);
    assert.ok(i > 0, 'falta ' + f.trim());
    assert.ok(!html.slice(i, html.indexOf('\n  }\n', i)).includes('.style.'), f.trim() + ' toca el estilo');
  }
  assert.ok(!html.includes("'deus-ruleta-tab'"), 'no guarda una altura');
  assert.ok(!/\.rl-flota\{[^}]*touch-action:none/.test(html), 'el dedo sobre ella mueve la página');
  assert.ok(!/\.rl-flota\{[^}]*transition:[^}]*transform/.test(html), 'sin transición de posición');
});

test('gira y saca chispas solo con transform y opacity, y queda quieta con «reducir movimiento»', () => {
  for (const k of ['rlRuedaGiro', 'rlFlecha', 'rlBrillo', 'rlChispa', 'rlLuz']) {
    const m = html.match(new RegExp('@keyframes ' + k + '\\{(.*)\\}\\n'));
    assert.ok(m, 'falta ' + k);
    // Solo lo que el celular anima sin trabarse (ni layout ni pintura).
    const props = [...m[1].matchAll(/([a-z-]+):/g)].map(x => x[1]).filter(p => p !== 'animation-timing-function');
    assert.ok(props.length && props.every(p => p === 'transform' || p === 'opacity'), k + ' anima ' + props.join(','));
  }
  assert.ok(html.includes('@media (prefers-reduced-motion: reduce){.rl-flota *{animation:none!important;}}'));
  // Todo con el mismo ciclo de 6,5 s: la flecha, el brillo y las chispas van con la vuelta.
  assert.strictEqual((html.match(/\.rl-flota\.gira [^{]+\{animation:rl\w+ 6\.5s/g) || []).length, 5);
  const chispas = html.match(/<span class="rl-flota-chispas" aria-hidden="true">((?:<i><\/i>)+)<\/span>/);
  assert.ok(chispas, 'faltan las chispas');
  assert.strictEqual(chispas[1].length / '<i></i>'.length, 12);
  // Al descansar, la flecha queda en el gajo dorado: el primer gajo del dibujo
  // es el dorado y está centrado a la derecha (a las 3).
  assert.match(html, /<circle cx="36" cy="36" r="35\.5" fill="#1b1b20"\/>\n    <path d="M36,36 L65\.10,23\.95 A31\.5,31\.5 0 0,1 65\.10,48\.05 Z" fill="#e2b766"\/>/);
});

test('dice lo que corresponde: antes de girar, con premio vivo, y se esconde usado o vencido', () => {
  // Corre pintarFlota() de la página con un botón y un estado de mentira.
  const trozo = (desde) => { const i = html.indexOf(desde); return html.slice(i, html.indexOf('\n', i)); };
  const ini = html.indexOf('  function pintarFlota() {');
  const fn = html.slice(ini, html.indexOf('\n  }\n', ini) + 4);
  function pintar(estado) {
    const monto = { textContent: '' }, attrs = {};
    const boton = { hidden: false, querySelector: s => (s === '.rl-flota-monto' ? monto : null), setAttribute: (k, v) => { attrs[k] = v; } };
    vm.runInNewContext(trozo('  function nombrePremio(p) {') + '\n' + fn + '\npintarFlota();', {
      MAYOR: '$10.000',
      document: { getElementById: id => (id === 'ruleta-tab' ? boton : null) },
      leer: () => estado,
    });
    return { hidden: boton.hidden, texto: monto.textContent, aria: attrs['aria-label'] };
  }
  const luego = new Date(Date.now() + 864e5).toISOString(), antes = new Date(Date.now() - 864e5).toISOString();
  const p10 = { id: 'p10', etiqueta: '10% OFF', tipo: 'descuento', pct: 10 };
  let r = pintar({});
  assert.deepStrictEqual(r, { hidden: false, texto: '$10.000', aria: 'Gira la ruleta gratis: gana hasta $10.000' });
  assert.strictEqual(pintar({ estado: 'visto' }).texto, '$10.000');
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego });
  assert.deepStrictEqual(r, { hidden: false, texto: '10% OFF', aria: 'Tu premio de la ruleta: 10% OFF' });
  r = pintar({ estado: 'giro', premio: { id: 'correa', etiqueta: 'Correa extra', tipo: 'correa' }, codigo: 'X', vence: luego });
  assert.strictEqual(r.texto, 'Correa', 'en la etiqueta va corto');
  assert.strictEqual(r.aria, 'Tu premio de la ruleta: Correa extra');
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, otro: { premio: { id: 'd3000', etiqueta: '$3.000 OFF' } } });
  assert.strictEqual(r.texto, '2 premios');
  assert.strictEqual(r.aria, 'Tus premios de la ruleta: elige uno');
  assert.strictEqual(pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, usado: true }).hidden, true, 'usado');
  assert.strictEqual(pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: antes }).hidden, true, 'vencido');
});

test('se esconde con el chat abierto, entra con el botón IA DEUS y gira al cerrar el popup', () => {
  const i = html.indexOf('  function flotantes(mostrar){');
  const fl = html.slice(i, html.indexOf('\n  }\n', i));
  assert.ok(fl.includes("var rl = $('ruleta-tab'); if(rl) rl.style.display = v;"));
  assert.ok(html.includes("fab.classList.add('fab-in'); var rl=document.getElementById('ruleta-tab'); if(rl) rl.classList.add('fab-in','gira');"));
  assert.ok(html.includes('.rl-flota:not(.fab-in){opacity:0;pointer-events:none;}'));
  // Se pinta al cargar, al cerrar la ruleta y cuando el código ya se usó; al
  // cerrar el popup además da su vuelta de una, para que se vea adónde se fue.
  assert.ok(html.includes("window.addEventListener('resize', ajustarLienzo);\n  pintarFlota();"));
  assert.ok(html.includes("document.removeEventListener('keydown', teclaEsc);\n    pintarFlota(); girarFlota();"));
  assert.ok(html.includes('est.usado = true; guardar(est); pintarFlota();'));
  assert.ok(html.includes("b.classList.remove('gira'); void b.offsetWidth; b.classList.add('gira');"));
});
