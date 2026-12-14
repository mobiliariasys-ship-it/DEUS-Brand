'use strict';
// Orden del panel (pedido del dueño, 30-oct-2026): "Dentro del checkout" va
// justo debajo de la utilidad diaria y el gasto por hora después, las
// secciones van agrupadas (Plata, Conversión, Operación) y las últimas ventas
// y los tickets del sorteo quedan plegados al final.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const pos = id => { const i = HTML.indexOf('<section id="' + id + '"'); assert.ok(i >= 0, 'falta ' + id); return i; };

test('debajo de la utilidad diaria va la ruleta, la utilidad por mes, el checkout y el gasto por hora', () => {
  // El 30-oct el dueño pidió el checkout justo debajo de la utilidad diaria; el
  // 10-nov pidió la utilidad por mes debajo de la diaria; el 23-nov, la ruleta
  // ("Gira y gana") justo debajo de la utilidad por mes; y el 2-dic, la utilidad
  // por mes debajo de los correos de la ruleta.
  // El 3-dic la utilidad diaria pasó arriba, justo debajo del gráfico de
  // conversión, y la cascada ("De lo vendido a la utilidad") quedó entre ella y la ruleta.
  const ids = [...HTML.matchAll(/<section id="(sec-[a-z]+)"/g)].map(m => m[1]);
  const u = ids.indexOf('sec-utilidad');
  assert.deepStrictEqual(ids.slice(u, u + 6), ['sec-utilidad', 'sec-cascada', 'sec-ruleta', 'sec-utilmes', 'sec-checkout', 'sec-gastoh']);
});

test('las secciones van agrupadas y los registros plegados al final', () => {
  // Plata primero (utilidad diaria), la ruleta y, debajo de sus correos, la utilidad
  // por mes (pedido del dueño, 2-dic-2026), y el resto de Plata con su propio título.
  // El 2-dic también se sacaron "Pedidos recientes" y el embudo general con su título
  // "Conversión · dónde se cae la venta".
  const orden = ['sec-utilidad', 'sec-ruleta', 'sec-utilmes', 'sec-checkout', 'sec-gastoh', 'sec-ads', 'sec-canales', 'sec-conducta',
    'sec-convierte', 'sec-negocio', 'sec-pedidos', 'sec-resenas', 'sec-chat', 'sec-ventas', 'sec-sorteo'];
  const posiciones = orden.map(pos);
  assert.deepStrictEqual(posiciones, posiciones.slice().sort((a, b) => a - b), 'orden de las secciones');
  assert.strictEqual((HTML.match(/<div class="grupo-h">/g) || []).length, 5);
  const ru = HTML.indexOf('<div class="grupo-h">🎡 Ruleta · Gira y gana</div>');
  const plata2 = HTML.indexOf('<div class="grupo-h">💸 Plata · checkout, anuncios y canales</div>');
  assert.ok(pos('sec-utilidad') < ru && ru < pos('sec-ruleta'), 'el título de la ruleta va entre la utilidad diaria y la ruleta');
  assert.ok(pos('sec-utilmes') < plata2 && plata2 < pos('sec-checkout'), 'el resto de Plata lleva su título después de la utilidad por mes');
  for (const id of ['sec-ventas', 'sec-sorteo']) {
    assert.match(HTML, new RegExp('<section id="' + id + '" class="plegable cerrada">'), id + ' empieza plegada');
    assert.match(HTML, new RegExp("onclick=\"plegar\\('" + id + "'\\)\">Mostrar ▾</button>"));
  }
});

test('el conteo de tickets pasa a la sección plegada y la barra lateral la abre', () => {
  assert.ok(!HTML.includes('<div class="k">Tickets sorteo</div>'), 'ya no va en las tarjetas de arriba');
  assert.strictEqual((HTML.match(/id="s-tickets"/g) || []).length, 1);
  assert.match(HTML, /function irA\(id, el\)\{ marcarUso\(id,'n'\); var t=document\.getElementById\(id\); if\(t && t\.classList\.contains\('cerrada'\)\) plegar\(id, true\);/);
  // Barra lateral en el mismo orden que el panel. Desde las pestañas (opción 2,
  // 13-dic-2026) cada sección cuelga de la suya: «Por mes» de Utilidad, la
  // ruleta en la suya y el resto en «Más», cada grupo en el orden del panel.
  // Desde el 14-dic-2026 Ruleta va antes que Utilidad (pedido del dueño: «deja
  // Hoy primero, después Ruleta y después Utilidad»).
  const PEST_DE = Function('return ' + HTML.match(/var PEST_DE = (\{[^}]*\});/)[1])();
  const orden = id => ({ ruleta: 1, utilidad: 2 })[PEST_DE[id]] || 3;
  const nav = [...HTML.matchAll(/onclick="irA\('(sec-[a-z]+)',this\)"/g)].map(m => m[1]).filter(id => id !== 'sec-graficos');
  const enPanel = nav.slice().sort((a, b) => orden(a) - orden(b) || pos(a) - pos(b));
  assert.deepStrictEqual(nav, enPanel);
});

// Tema constelación (31-oct-2026): nació con la foto del dragón de estrellas
// del dueño; el mismo día eligió de fondo una tinta líquida negra con vetas
// turquesa, en movimiento (humo con brillo de gel), y el panel pasó a sus tonos.
const tramoTema = () => {
  const i = HTML.indexOf('/* ══ Tema constelación');
  assert.ok(i >= 0, 'falta la capa del tema');
  return HTML.slice(i, HTML.indexOf('</style>', i));
};

test('el tema respeta los colores: sin verde ni violeta de adorno', () => {
  const tema = tramoTema();
  assert.ok(tema.length > 500, 'falta la capa del tema');
  assert.match(tema, /backdrop-filter:blur/);
  assert.ok(!/9b8cff|var\(--green\)|#8fce4a/.test(tema), 'el tema no usa verde ni violeta');
  assert.ok(!/#9b8cff|#cfc6ff/.test(HTML), 'los gráficos no usan violeta');
});

test('el fondo de tinta existe en 1080 y 4K, liviano, y va detrás del vidrio', () => {
  // Agrandado ×4 con Real-ESRGAN y exportado por alto (lo que manda en 16:9).
  for (const [archivo, alto, maxKb] of [['panel-fondo.webp', 1080, 300], ['panel-fondo-4k.webp', 2160, 600]]) {
    const img = path.join(__dirname, '..', 'img', archivo);
    assert.ok(fs.existsSync(img), 'falta img/' + archivo);
    const kb = fs.statSync(img).size / 1024;
    assert.ok(kb < maxKb, archivo + ' pesa ' + Math.round(kb) + ' KB: tiene que cargar rápido');
    // Alto del WebP (VP8 con pérdida: bytes 28-29 del archivo, 14 bits).
    const buf = fs.readFileSync(img);
    assert.strictEqual(buf.toString('ascii', 12, 16), 'VP8 ', archivo + ' no es un WebP con pérdida');
    assert.strictEqual(buf.readUInt16LE(28) & 0x3fff, alto, archivo + ' no mide ' + alto + ' px de alto');
  }
  const tema = tramoTema();
  // En un ::before fijo: background-attachment:fixed no anda en el iPhone.
  assert.match(tema, /body::before\{content:'';position:fixed;inset:0;z-index:-1;[^}]*url\(img\/panel-fondo\.webp\)/);
  // El 4K solo en pantallas grandes o de alta densidad.
  assert.match(tema, /@media\(min-width:1921px\),\(min-width:821px\) and \(min-height:521px\) and \(min-resolution:1\.5dppx\)\{\s*body::before\{[^}]*url\(img\/panel-fondo-4k\.webp\)/);
  assert.ok(!/panel-dragones|panel-constelacion/.test(tema), 'quedó un fondo anterior');
  assert.match(tema, /backdrop-filter:blur\(22px\)/);
});

test('las tarjetas de arriba van en bento, en el orden de siempre, con el diseño de "Hoy, de un vistazo"', () => {
  // El dueño eligió el 2-dic-2026 la opción 1 de la reestructuración y luego
  // pidió volver al orden de antes pero manteniendo el diseño nuevo.
  const grid = HTML.slice(HTML.indexOf('<div class="grid bento">'), HTML.indexOf('<div class="rango-bar">'));
  const ids = [...grid.matchAll(/<div class="stat([^"]*)"[^>]*>.*?<div class="v" id="([a-z0-9-]+)"/g)].map(m => [m[2], m[1].trim()]);
  assert.deepStrictEqual(ids.map(x => x[0]), [
    's-vent-hoy', 's-conv-hoy', 's-util', 's-correos-hoy',
    's-live', 's-vhoy', 's-tprom', 's-perv', 's-stock',
    's-conv-sem', 's-conv-mes', 's-conv', 't-ads',
  ]);
  for (const [id, cls] of ids.slice(0, 4)) assert.match(cls, /\bhero\b/, id + ' va grande');
  for (const [id, cls] of ids.slice(-4)) assert.match(cls, /\bcuarto\b/, id + ' va en la fila de a cuatro');
  // El diseño nuevo: comparación y tendencia de 14 días en cada número de hoy.
  for (const id of ['t-vent-sp', 't-util-sp', 't-conv-sp', 't-correos-sp', 't-vis-sp', 't-ads-sp']) assert.ok(grid.includes('id="' + id + '"'), 'tendencia ' + id);
  for (const id of ['t-vent-d', 't-util-d', 't-conv-d', 's-correos-hoy-m', 't-vis-d', 't-ads-d']) assert.ok(grid.includes('id="' + id + '"'), 'comparación ' + id);
  // Las alertas de hoy van arriba de las tarjetas; nada queda plegado en "Más números".
  const pos = id => HTML.indexOf(id);
  assert.ok(pos('<div id="alertas-hoy"></div>') < pos('<div class="grid bento">'));
  assert.ok(!HTML.includes('sec-masnum'), 'sin "Más números"');
  // 3-dic-2026 (pedido del dueño): sin el embudo de hoy, y la utilidad diaria
  // justo debajo del gráfico de conversión, abriendo el grupo "Plata".
  assert.ok(!HTML.includes('sec-hoy-embudo'), 'sin el embudo de hoy');
  assert.ok(pos('id="chartConv"') < pos('<section id="sec-utilidad">'));
  assert.ok(pos('Plata · cuánto queda') < pos('<section id="sec-utilidad">'), 'el título del grupo Plata, arriba de la utilidad');
  assert.ok(pos('<section id="sec-utilidad">') < pos('<section id="sec-cascada"'));
  // Entre el gráfico de conversión y la utilidad diaria no hay otra sección.
  const tramo = HTML.slice(pos('id="chartConv"'), pos('<section id="sec-utilidad">'));
  assert.ok(!tramo.includes('<section'), 'la utilidad va pegada al gráfico de conversión');
  const tema = tramoTema();
  assert.match(tema, /\.grid\.bento\{grid-template-columns:repeat\(12,minmax\(0,1fr\)\)/);
  assert.match(tema, /\.bento \.stat\.cuarto\{grid-column:span 3;\}/);
  // Las fuentes son las del sitio: nada de afuera.
  assert.match(tema, /url\(\/fonts\/michroma-400-lat\.woff2\)/);
  assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(HTML));
});

test('el checkout ya no va arriba de todo: queda después de los gráficos, en el grupo de la plata', () => {
  assert.ok(pos('sec-checkout') > HTML.indexOf('id="sec-graficos"'));
  assert.ok(pos('sec-checkout') > HTML.indexOf('<div class="grupo-h">💸 Plata · checkout'));
  assert.ok(pos('sec-checkout') < HTML.indexOf('<div class="grupo-h">📦 Operación'));
});

test('lo que el dueño mira menos empieza plegado; lo que pidió sacar ya no está (2-dic-2026)', () => {
  // El 13-dic-2026 pidió guardar también «De lo vendido a la utilidad» («nunca la veo»).
  for (const id of ['sec-cascada', 'sec-checkout', 'sec-gastoh', 'sec-ads', 'sec-canales', 'sec-conducta', 'sec-convierte', 'sec-pedidos', 'sec-negocio', 'sec-resenas']) {
    assert.match(HTML, new RegExp('<section id="' + id + '" class="plegable cerrada">'), id + ' empieza plegada');
    assert.match(HTML, new RegExp("onclick=\"plegar\\('" + id + "'\\)\">Mostrar ▾</button>"), id + ' tiene su botón Mostrar');
  }
  // La utilidad diaria y por mes y la ruleta siguen abiertas.
  for (const id of ['sec-utilidad', 'sec-utilmes', 'sec-ruleta']) assert.match(HTML, new RegExp('<section id="' + id + '">'), id + ' abierta');
  // "Pedidos recientes" volvió el mismo 2-dic, plegada y con su botón a Starken
  // (ver test/pedidos-panel.test.js).
  assert.ok(!HTML.includes('id="sec-embudo"') && !HTML.includes('🫗 Conversión · dónde se cae la venta</div>'), 'sin el embudo general');
  assert.ok(!HTML.includes('Las visitas en vivo son en tiempo real'), 'sin la nota del pie');
  // Plegada, la cascada esconde también su selector de días (sale al abrirla).
  assert.match(HTML, /<div class="sec-h-acc"><div class="ctr-rango solo-abierta" id="cas-rango">/);
  // Al abrir una plegada, los gráficos se redibujan (escondidos quedaban de ancho 0).
  assert.match(HTML, /if\(!cerrar\)\{ try\{ window\.dispatchEvent\(new Event\('resize'\)\); \}catch\(e\)\{\} setTimeout\(graficosAlFinal, 60\); \}/);
});

test('el checkout tiene su filtro propio: hoy, ayer, semana, mes y todo', () => {
  const vm = require('vm');
  const extraer = nombre => {
    const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
    assert.ok(i >= 0, 'falta ' + nombre);
    let prof = 0;
    for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
      if (HTML[k] === '{') prof++;
      else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
    }
  };
  for (const [n, txt] of [['1', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Esta semana'], ['mes', 'Este mes'], ['0', 'Todo']]) {
    assert.ok(HTML.includes('data-co="' + n + '" onclick="setRangoCheckout(') && HTML.includes('>' + txt + '</button>'), 'falta ' + txt);
  }
  // Los días de Chile: hoy y ayer, para armar los datos de prueba.
  const hoyCl = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
  const dia = n => { const d = new Date(hoyCl); d.setDate(hoyCl.getDate() - n); return d.toLocaleDateString('en-CA'); };
  const data = {
    conducta: { 'co:1abrio': 100, 'co:5pago': 9 },             // histórico
    conductaPorDia: { [dia(0)]: { 'co:1abrio': 4, 'co:5pago': 1 }, [dia(1)]: { 'co:1abrio': 6, 'co:5pago': 2 } }
  };
  const botones = ['1', 'ayer', 'semana', 'mes', '0'].map(n => ({ n, on: false, getAttribute: () => n,
    classList: { toggle(c, v) { this.d.on = !!v; } } }));
  botones.forEach(b => { b.classList.d = b; });
  const nota = { textContent: '' };
  let pintado = null;
  const ctx = { Date, Number, String, Object, localStorage: { getItem: () => null, setItem() {} },
    document: { querySelectorAll: q => (q === '.co-rango' ? botones : []), getElementById: id => (id === 'co-nota' ? nota : null) },
    pintarCheckout: c => { pintado = c; }, pintarPagosPerdidos() {} };
  vm.createContext(ctx);
  const rangoLbl = HTML.match(/var RANGO_LBL = \{[^}]*\};/)[0];
  vm.runInContext(rangoLbl + '\nvar ULT_DATA = null;\n' + ['diasChile', 'conductaRango', 'pintarCheckoutRango', 'setRangoCheckout'].map(extraer).join('\n') +
    '\n' + HTML.match(/var CO_RANGO = \(function\(\)\{[\s\S]*?\}\)\(\);/)[0], ctx);
  ctx.ULT_DATA = data;
  // JSON: los objetos armados dentro del vm traen otro Object.prototype.
  const ver = n => { vm.runInContext('setRangoCheckout(' + JSON.stringify(n) + ')', ctx); return JSON.parse(JSON.stringify(pintado)); };
  assert.strictEqual(vm.runInContext('CO_RANGO', ctx), 'semana', 'arranca en esta semana');
  assert.deepStrictEqual(ver(1), { 'co:1abrio': 4, 'co:5pago': 1 }, 'hoy');
  assert.match(nota.textContent, /^hoy · 4 abrieron · 1 pagó$/);
  assert.deepStrictEqual(ver('ayer'), { 'co:1abrio': 6, 'co:5pago': 2 }, 'ayer');
  assert.deepStrictEqual(ver(0), data.conducta, 'todo = histórico');
  assert.match(nota.textContent, /^acumulado histórico/);
  assert.deepStrictEqual(botones.filter(b => b.on).map(b => b.n), ['0'], 'se marca el botón elegido');
  // El periodo general no apaga los botones del checkout.
  assert.match(HTML, /document\.querySelectorAll\('\.rango-btn\[data-rango\]'\)/);
});

test('la tinta del fondo se mueve en la PC, y queda quieta en el celular o con "reducir movimiento"', () => {
  assert.ok(HTML.includes('<canvas id="fondo-vivo" aria-hidden="true"></canvas>'));
  const i = HTML.indexOf('// ── Fondo vivo');
  assert.ok(i >= 0, 'falta el script del fondo vivo');
  const js = HTML.slice(i, HTML.indexOf('</script>', i));
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /\(max-width:820px\)/);
  assert.match(js, /if \(ahora - ultimo < 33\) return;/, 'tope de 30 cuadros por segundo');
  assert.match(js, /3840\*2160/, 'el canvas con tope en 4K');
  assert.match(js, /webglcontextlost/);
  assert.match(js, /img\/panel-fondo-4k\.webp/);
  // Solo con la tinta andando se saca la foto quieta del ::before.
  assert.match(tramoTema(), /html\.fondo-vivo body::before\{background:linear-gradient\([^)]*\)[^;]*\);\}/);
});

test('las métricas usan todo el ancho de la pantalla', () => {
  assert.match(tramoTema(), /\.main\{max-width:none;\}/);
});
