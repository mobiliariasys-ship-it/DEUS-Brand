'use strict';
// La ruleta del costado. Hasta el 12-dic-2026 fue una pestaña gris quieta al
// medio a la izquierda (se probó que se arrastrara y que bajara sola con la
// página, y el dueño pidió dejarla quieta: 22-nov-2026, "ponelo quieto como
// antes"). El 12-dic-2026 pasó unas horas a un botón dorado abajo (tapaba los
// colores) y después a una media ruleta que asomaba y sacaba chispas, pero
// tardaba en aparecer. El dueño eligió entonces la pestaña dorada (la opción
// A de las maquetas laterales) «con la ruletita un poco más grande y que gire
// y tire chispas como el que está ahora».
// El 13-dic-2026 el dueño mandó un video: «tiene saltos extraños la barra
// lateral». En el navegador de Instagram, con top:50%, saltaba 50-60 px cada
// vez que su barra de abajo se escondía o volvía; desde entonces, en las
// pantallas táctiles queda a la altura en px con que cargó (fijarPestana).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('un toque la abre, y es un botón de verdad (también con el teclado)', () => {
  assert.ok(html.includes('<button type="button" class="rl-flota gira" id="ruleta-tab" onclick="abrirRuleta()" aria-label="Gira la ruleta gratis: gana hasta $10.000">'));
  assert.ok(html.includes('<span class="rl-flota-txt"><span class="rl-flota-pre">Gana hasta</span> <b class="rl-flota-monto">$10.000</b></span>'));
  assert.ok(!html.includes('class="rifa-tab"'), 'quedó la pestaña gris');
  assert.ok(!/\.rifa-tab\{/.test(html), 'quedó el estilo de la pestaña gris');
});

test('va al medio a la izquierda, no abajo (ahí tapaba los colores), angosta y con la ruletita de 36 px', () => {
  assert.match(html, /\.rl-flota\{position:fixed;left:0;top:50%;z-index:900;[^}]*width:46px;[^}]*transform:translateY\(-50%\);/);
  assert.ok(!/\.rl-flota\{[^}]*bottom:/.test(html), 'volvió abajo');
  assert.ok(!html.includes('body.sb-on .rl-flota'), 'no tiene que subir con la barra de compra');
  assert.ok(html.includes('.rl-flota-rueda{position:relative;flex:none;width:36px;height:36px;'), 'la ruletita «un poco más grande» (antes 27 px)');
  assert.ok(html.includes('.rl-flota-txt{position:relative;writing-mode:vertical-rl;'), 'el texto va de arriba abajo');
  // En el PC crece un poco, sin perder el centrado.
  assert.ok(html.includes('@media (min-width:900px){.rl-flota{transform:translateY(-50%) scale(1.18);transform-origin:0 50%;}}'));
});

test('se ve desde que carga la página (la media ruleta esperaba al botón IA DEUS)', () => {
  assert.ok(!html.includes('.rl-flota:not(.fab-in)'), 'volvió a esperar para aparecer');
  assert.ok(!/rl\.classList\.add\('fab-in'/.test(html), 'el botón IA DEUS la vuelve a hacer esperar');
  assert.ok(!/\.rl-flota\{[^}]*opacity:0/.test(html), 'arranca invisible');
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
  // Lo único que la ubica es fijarPestana, una vez al cargar y al girar el
  // celular: no escucha el dedo ni el scroll, ni guarda nada.
  const ini = html.indexOf('  (function fijarPestana() {');
  assert.ok(ini > 0, 'falta fijarPestana');
  const fp = html.slice(ini, html.indexOf('\n  })();\n', ini));
  assert.ok(!/addEventListener\('(scroll|touch\w*|pointer\w*|mouse\w*)'/.test(fp), 'se mueve con el dedo o con el scroll');
  assert.ok(!/Storage/.test(fp), 'guarda una altura');
  assert.ok(!/\.style\.(left|top|bottom|right|transform)\b/.test(fp), 'toca la posición directo, no por --rl-mitad');
});

test('en el celular queda a la altura con que cargó: no salta cuando la barra de Instagram se esconde (13-dic-2026)', () => {
  // Con la clase, la altura sale de --rl-mitad (y sin la variable, 50% como antes).
  assert.ok(html.includes('.rl-flota.fija{top:var(--rl-mitad,50%);}'));
  assert.ok(html.indexOf('.rl-flota.fija{') > html.indexOf('.rl-flota{position:fixed;'), 'la regla nueva va después de la base');
  const ini = html.indexOf('  (function fijarPestana() {');
  const codigo = html.slice(ini, html.indexOf('\n  })();\n', ini) + 8);
  assert.ok(html.indexOf('<button type="button" class="rl-flota gira" id="ruleta-tab"') < ini, 'corre antes de que exista la pestaña');
  function cargar(ancho, alto, tactil) {
    const props = {}, clases = new Set(), oyentes = [];
    const tab = { style: { setProperty: (k, v) => { props[k] = v; } }, classList: { add: c => clases.add(c) } };
    const window = { innerWidth: ancho, innerHeight: alto, addEventListener: (ev, fn) => oyentes.push([ev, fn]),
      matchMedia: q => ({ matches: q === '(pointer: coarse)' && tactil }) };
    vm.runInNewContext(codigo, { window, document: { getElementById: id => (id === 'ruleta-tab' ? tab : null) } });
    const cambiar = (w, h) => { window.innerWidth = w; window.innerHeight = h; oyentes.filter(o => o[0] === 'resize').forEach(o => o[1]()); };
    return { props, clases, oyentes, cambiar };
  }
  // iPhone 13 en Instagram: carga con 664 px de alto.
  const cel = cargar(390, 664, true);
  assert.strictEqual(cel.props['--rl-mitad'], '332px');
  assert.ok(cel.clases.has('fija'));
  assert.deepStrictEqual(cel.oyentes.map(o => o[0]), ['resize'], 'solo escucha el cambio de tamaño');
  // La barra de abajo se esconde y vuelve, y se abre el teclado: cambia solo el alto, no se mueve.
  for (const h of [720, 664, 720, 400, 664]) { cel.cambiar(390, h); assert.strictEqual(cel.props['--rl-mitad'], '332px', 'se movió con alto ' + h); }
  // Al girar el celular cambia el ancho: se recoloca al medio del nuevo alto, y de vuelta igual.
  cel.cambiar(844, 340);
  assert.strictEqual(cel.props['--rl-mitad'], '170px');
  cel.cambiar(390, 700);
  assert.strictEqual(cel.props['--rl-mitad'], '350px');
  // En el PC (mouse) sigue con top:50%: se recentra si se agranda la ventana.
  const pc = cargar(1366, 768, false);
  assert.deepStrictEqual(pc.props, {});
  assert.strictEqual(pc.clases.size, 0);
  assert.strictEqual(pc.oyentes.length, 0);
  // Si el navegador todavía no sabe su alto al cargar, espera al primer tamaño de verdad.
  const tarde = cargar(390, 0, true);
  assert.strictEqual(tarde.clases.size, 0);
  tarde.cambiar(390, 664);
  assert.strictEqual(tarde.props['--rl-mitad'], '332px');
  assert.ok(tarde.clases.has('fija'));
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
  // Las chispas salen del borde de la ruletita (no le cruzan la cara).
  assert.ok(html.includes('transform:rotate(var(--a)) translateX(17px) scaleX(.4);'));
  // Al descansar, el gajo dorado queda bajo la flecha de arriba: el primer gajo
  // del dibujo es el dorado (centrado a las 3) y el grupo va girado -90°.
  assert.match(html, /<g transform="rotate\(-90 36 36\)">\n\s*<path d="M36,36 L65\.10,23\.95 A31\.5,31\.5 0 0,1 65\.10,48\.05 Z" fill="#e2b766"\/>/);
});

test('dice lo que corresponde: antes de girar, con premio vivo, usado o vencido (y nunca se esconde)', () => {
  // Corre pintarFlota() de la página con un botón y un estado de mentira.
  const trozo = (desde) => { const i = html.indexOf(desde); return html.slice(i, html.indexOf('\n', i)); };
  const ini = html.indexOf('  function pintarFlota() {');
  const fn = html.slice(ini, html.indexOf('\n  }\n', ini) + 4);
  const iniP = html.indexOf('  function premioEnPrecio() {');
  const fnP = html.slice(iniP, html.indexOf('\n  }\n', iniP) + 4);
  let delBoton = {};
  // mundo: lo que hay fuera de la ruleta (premioEnPagina() del checkout o lo guardado en el navegador).
  function pintar(estado, mundo = {}) {
    const pre = { textContent: '' }, monto = { textContent: '' }, attrs = {}, clases = {};
    delBoton = {};
    const boton = { hidden: false, querySelector: s => ({ '.rl-flota-pre': pre, '.rl-flota-monto': monto })[s] || null, setAttribute: (k, v) => { attrs[k] = v; },
      classList: { toggle: (c, v) => { delBoton[c] = !!v; }, remove: c => { delBoton[c] = false; } } };
    vm.runInNewContext(trozo('  function nombrePremio(p) {') + '\n' + fnP + '\n' + fn + '\npintarFlota();', {
      ...(mundo.premioEnPagina ? { premioEnPagina: mundo.premioEnPagina } : {}),
      localStorage: { getItem: k => (mundo.guardado && k in mundo.guardado ? mundo.guardado[k] : null) },
      MAYOR: '$10.000',
      mesActual: () => '2026-12',
      document: {
        getElementById: id => (id === 'ruleta-tab' ? boton : null),
        documentElement: { classList: { toggle: (c, v) => { clases[c] = v; } } },
      },
      leer: () => estado,
      porGuardar: e => e.estado === 'gano',
    });
    return { hidden: boton.hidden, texto: pre.textContent + ' ' + monto.textContent, aria: attrs['aria-label'], participa: clases['rl-participa'] };
  }
  const luego = new Date(Date.now() + 864e5).toISOString(), antes = new Date(Date.now() - 864e5).toISOString();
  const p10 = { id: 'p10', etiqueta: '10% OFF', tipo: 'descuento', pct: 10 };
  let r = pintar({});
  assert.deepStrictEqual(r, { hidden: false, texto: 'Gana hasta $10.000', aria: 'Gira la ruleta gratis: gana hasta $10.000', participa: false });
  assert.strictEqual(pintar({ estado: 'visto' }).texto, 'Gana hasta $10.000');
  // Giró y todavía no deja su correo (versión c de la prueba, 27-dic-2026).
  assert.deepStrictEqual(pintar({ estado: 'gano', premio: p10, boleto: 'x' }), { hidden: false, texto: 'Tu premio · 10% OFF', aria: 'Tu premio de la ruleta: 10% OFF. Falta tu correo para mandártelo', participa: false });
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, sorteo: '2026-12' });
  assert.deepStrictEqual(r, { hidden: false, texto: 'Tu premio · 10% OFF', aria: 'Tu premio de la ruleta: 10% OFF', participa: true });
  r = pintar({ estado: 'giro', premio: { id: 'correa', etiqueta: 'Correa extra', tipo: 'correa' }, codigo: 'X', vence: luego });
  assert.strictEqual(r.texto, 'Tu premio · 2 correas', 'en la pestaña va corto');
  assert.strictEqual(r.aria, 'Tu premio de la ruleta: 2 correas extra');
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, otro: { premio: { id: 'd3000', etiqueta: '$3.000 OFF' } } });
  assert.strictEqual(r.texto, 'Tienes 2 premios');
  assert.strictEqual(r.aria, 'Tus premios de la ruleta: elige uno');
  // Antes se escondía usado o vencido; el dueño la echó de menos en su PC (15-dic-2026): queda siempre.
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, usado: true });
  assert.deepStrictEqual([r.hidden, r.texto, r.aria], [false, 'Sorteo 3 DEUS Band', 'Sorteo del mes: eres cliente, si ganas te llevas 3 DEUS Band'], 'usado: invita al sorteo, y como ya compró son 3');
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: antes });
  assert.deepStrictEqual([r.hidden, r.texto, r.aria], [false, 'Gana hasta $10.000', 'Tu premio venció: gira de nuevo y gana hasta $10.000'], 'vencido: gira de nuevo (15-dic-2026)');
  // Anotado en el sorteo de un mes pasado: la barra lo invita a participar de nuevo.
  assert.strictEqual(pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego, sorteo: '2026-11' }).participa, false);
  // Sin premio en el precio, grande como siempre.
  assert.strictEqual(delBoton.mini, false);

  // Con el premio ya en el precio, solo la ruletita (idea 2 que aprobó el dueño el 30-dic-2026), y dice el premio
  // del precio aunque la ruleta tenga otro (en su captura decía $3.000 OFF y el precio bajaba $10.000).
  const p3 = { id: 'd3000', etiqueta: '$3.000 OFF', tipo: 'descuento', monto: 3000 };
  r = pintar({ estado: 'giro', premio: p3, codigo: 'X', vence: luego }, { premioEnPagina: () => ({ sello: '-$10.000', ahorro: 10000 }) });
  assert.strictEqual(delBoton.mini, true);
  assert.strictEqual(r.aria, 'Tu premio de la ruleta ya está en el precio (-$10.000)');
  // Antes de que cargue el script del checkout se mira lo guardado: no sale grande un instante.
  const guardado = premio => ({ guardado: { 'deus-ruleta-aplicado': JSON.stringify({ codigo: 'X', premio }) } });
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego }, guardado({ tipo: 'descuento', monto: 10000 }));
  assert.strictEqual(delBoton.mini, true);
  assert.strictEqual(r.aria, 'Tu premio de la ruleta ya está en el precio');
  // Una correa o unos tapones no cambian el precio: la pestaña sigue grande y los dice.
  r = pintar({ estado: 'giro', premio: { id: 'correa', etiqueta: 'Correa extra', tipo: 'correa' }, codigo: 'X', vence: luego }, guardado({ tipo: 'correa' }));
  assert.deepStrictEqual([delBoton.mini, r.texto], [false, 'Tu premio · 2 correas']);
  r = pintar({ estado: 'giro', premio: p10, codigo: 'X', vence: luego }, { premioEnPagina: () => null });
  assert.deepStrictEqual([delBoton.mini, delBoton.aparte], [false, false], 'sin premio en el precio, grande y a la vista');
  // Guardado roto o tocado a mano: grande.
  pintar({}, { guardado: { 'deus-ruleta-aplicado': '{roto' } });
  assert.strictEqual(delBoton.mini, false);
});

test('la pestaña chica: angosta, a la misma altura, se aparta junto a «Únete a +1.000 usuarios» y sigue al precio', () => {
  assert.ok(html.includes('.rl-flota.mini{width:34px;gap:0;padding:9px 0 7px;border-radius:0 17px 17px 0;transition:opacity .25s ease;}'));
  assert.ok(html.includes('.rl-flota.mini .rl-flota-txt{display:none;}'));
  assert.ok(html.includes('.rl-flota.mini.aparte{opacity:0;pointer-events:none;}'));
  assert.ok(!/\.rl-flota\.mini\{[^}]*(top|bottom):/.test(html), 'va donde siempre (la altura con que cargó)');
  // Al bajar: solo lee medidas y cambia una clase; mira la línea solo si está a su lado (no en el computador).
  const i = html.indexOf('(function apartarPastilla() {');
  const f = html.slice(i, html.indexOf('})();', i));
  assert.match(f, /tab\.classList\.toggle\('aparte', l\.bottom > a\.top - 12 && l\.top < a\.bottom \+ 12 && l\.left < a\.right \+ 80\);/);
  assert.match(f, /window\.addEventListener\('scroll', function \(\) \{ if \(!pend\) \{ pend = true; requestAnimationFrame\(mirar\); \} \}, \{ passive: true \}\);/);
  // El precio la vuelve a pintar al poner o sacar el premio.
  assert.ok(html.includes('window.deusPintarFlota = pintarFlota;'));
  const pp = html.slice(html.indexOf('function pintarPrecios() {'), html.indexOf('function aplicarReserva() {'));
  assert.ok(pp.includes('if (window.deusPintarFlota) { try { window.deusPintarFlota(); } catch (e) {} }'));
  // La iluminación de la otra prueba (interes) no sale con un premio puesto: no choca con la chica.
  assert.ok(html.includes("if (!sinCorreoAun(e) || localStorage.getItem(CLAVE_2DA) || localStorage.getItem('deus-ruleta-aplicado')) return false;"));
});

test('se esconde con el chat abierto y gira al cerrar el popup', () => {
  const i = html.indexOf('  function flotantes(mostrar){');
  const fl = html.slice(i, html.indexOf('\n  }\n', i));
  assert.ok(fl.includes("var rl = $('ruleta-tab'); if(rl) rl.style.display = v;"));
  // Se pinta al cargar, al cerrar la ruleta y cuando el código ya se usó; al
  // cerrar el popup además da su vuelta de una, para que se vea adónde se fue.
  assert.ok(html.includes("window.addEventListener('resize', ajustarLienzo);\n  pintarFlota();"));
  const cierra = html.slice(html.indexOf('  function cerrarRuleta() {'), html.indexOf('  function soltarCapa('));
  assert.match(cierra, /soltarCapa\(chica \? 460 : 260\);[\s\S]*pintarFlota\(\); girarFlota\(\);\n  \}/);
  assert.ok(html.includes('est.usado = true; guardar(est); pintarFlota();'));
  assert.ok(html.includes("b.classList.remove('gira'); void b.offsetWidth; b.classList.add('gira');"));
});
