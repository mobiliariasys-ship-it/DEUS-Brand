'use strict';
// Panel de corrido y Ruleta con mejores números (pedido del dueño, 14-dic-2026):
// «Que a medida que vaya bajando vaya cambiando de sección, deja Hoy primero,
// después Ruleta y después Utilidad. De repente cuando cambio de sección no
// carga bien o se quedan partes sin cargar. En Ruleta saca la sección de
// 11:11. Dale mejores datos a la parte superior de la sección de la ruleta».
// Hoy, Ruleta y Utilidad van seguidas (ya no se esconden ni se vuelven a
// mostrar al cambiar de pestaña) y la pestaña marcada sigue a lo que está a la
// vista; «Más» sigue siendo una vista aparte.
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
const FLUJO = HTML.match(/var FLUJO = \[[^\]]*\];/)[0];

test('el orden es Hoy, Ruleta y Utilidad: los bloques de Ruleta pasan antes de los de Utilidad', () => {
  assert.strictEqual(FLUJO, "var FLUJO = ['hoy', 'ruleta', 'utilidad'];");
  // En el HTML Utilidad sigue antes que Ruleta: el orden lo pone ordenarFlujo().
  assert.ok(HTML.indexOf('<section id="sec-utilidad">') < HTML.indexOf('<section id="sec-ruleta">'));
  const hijos = ['', 'hoy', 'hoy', 'mas', 'utilidad', 'utilidad', 'ruleta', 'ruleta', 'utilidad', 'mas']
    .map((p, i) => ({ n: i, getAttribute: a => (a === 'data-pest' && p ? p : null) }));
  const main = {
    children: hijos,
    insertBefore(el, ref) { hijos.splice(hijos.indexOf(el), 1); hijos.splice(hijos.indexOf(ref), 0, el); }
  };
  const ctx = vm.createContext({ document: { getElementById: id => (id === 'top' ? main : null) } });
  vm.runInContext(extraer('ordenarFlujo') + 'ordenarFlujo();', ctx);
  assert.deepStrictEqual(hijos.map(h => h.n), [0, 1, 2, 3, 6, 7, 4, 5, 8, 9], 'Ruleta justo antes de Utilidad; lo demás, donde estaba');
});

test('la sección a la vista: la última que ya empezó antes del tercio de arriba, y al fondo de la página la última', () => {
  const tops = { ruleta: 900, utilidad: 2500 };
  const oculto = { getClientRects: () => [], getBoundingClientRect: () => ({ top: -9999 }) };
  const ctx = vm.createContext({
    window: { innerHeight: 800, pageYOffset: 0 },
    document: {
      documentElement: { scrollHeight: 5000 },
      // El título del grupo va escondido: cuenta el primer bloque a la vista.
      querySelectorAll: sel => [oculto, { getClientRects: () => [1], getBoundingClientRect: () => ({ top: tops[sel.match(/data-pest="([a-z]+)"/)[1]] }) }]
    }
  });
  vm.runInContext(FLUJO + ['inicioGrupo', 'grupoALaVista'].map(extraer).join('\n'), ctx);
  const vista = () => vm.runInContext('grupoALaVista()', ctx);
  assert.strictEqual(vista(), 'hoy');
  tops.ruleta = 281;
  assert.strictEqual(vista(), 'hoy', 'Ruleta todavía no llega al tercio de arriba (280 px)');
  tops.ruleta = 280;
  assert.strictEqual(vista(), 'ruleta');
  tops.ruleta = -1500; tops.utilidad = 200;
  assert.strictEqual(vista(), 'utilidad');
  // Al fondo, Utilidad aunque sea corta y no alcance a subir hasta el tercio.
  tops.utilidad = 600; ctx.window.pageYOffset = 4195;
  assert.strictEqual(vista(), 'utilidad');
  // Una página corta, sin bajar, sigue en Hoy.
  tops.ruleta = 900; tops.utilidad = 2500; ctx.window.pageYOffset = 0; ctx.document.documentElement.scrollHeight = 700;
  assert.strictEqual(vista(), 'hoy');
});

test('tocar una pestaña baja a su comienzo (Hoy es el comienzo de la página); lejos, de un salto', () => {
  const scrolls = [];
  let top = 300;
  const ctx = vm.createContext({
    window: { pageYOffset: 1000, innerHeight: 800, scrollTo: (a, b) => scrolls.push(typeof a === 'object' ? a : { top: b }) },
    document: { querySelectorAll: () => [{ getClientRects: () => [1], getBoundingClientRect: () => ({ top }) }] },
    marcarSalto: () => {}, Math
  });
  vm.runInContext(FLUJO + ['inicioGrupo', 'cercaParaAnimar', 'irAGrupo'].map(extraer).join('\n'), ctx);
  vm.runInContext("irAGrupo('ruleta', true); irAGrupo('hoy', false)", ctx);
  // Más de pantalla y media (1.200 px): animar por miles de puntos dejaba partes sin dibujar en el iPhone.
  top = 1300;
  vm.runInContext("irAGrupo('utilidad', true)", ctx);
  // Hoy desde 1.000 px está cerca: anima.
  vm.runInContext("irAGrupo('hoy', true)", ctx);
  // (Los objetos vienen de otro contexto: se comparan como JSON.)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(scrolls)), [{ top: 1292, behavior: 'smooth' }, { top: 0 }, { top: 2292 }, { top: 0, behavior: 'smooth' }], '8 px de aire arriba');
  // Lo mismo al ir a una sección (irA) y al tocar un número de Ruleta.
  assert.match(HTML, /d\.scrollIntoView\(\{ behavior: cercaParaAnimar\(d\.getBoundingClientRect\(\)\.top\) \? 'smooth' : 'auto', block: 'center' \}\);/);
});

// «Derrepente no carga revisa ese error» (14-dic-2026, con capturas del
// iPhone: la mitad de Ruleta y de Hoy sin dibujar).
test('en el celular las tarjetas van sólidas, sin vidrio esmerilado; en el PC sigue el vidrio', () => {
  const movil = HTML.match(/@media\(max-width:820px\),\(max-height:520px\) and \(pointer:coarse\)\{\s*section,\.stat,\.vm-caja\{([^}]*)\}\s*\}/);
  assert.ok(movil, 'falta la regla del celular');
  assert.match(movil[1], /-webkit-backdrop-filter:none;backdrop-filter:none;/);
  assert.match(movil[1], /background:linear-gradient\(118deg,rgba\(180,244,244,\.06\),rgba\(180,244,244,0\) 40%\),linear-gradient\(160deg,#0b2226,#040c0f\);/);
  assert.ok(!/blur\(12px\)/.test(HTML), 'ya no queda el esmerilado del celular');
  assert.match(HTML, /section,\.stat,#login,\.vm-caja\{background:var\(--vidrio\);[^}]*backdrop-filter:blur\(22px\)/, 'en el PC sigue');
});

test('al bajar, la pestaña marcada sigue a la sección a la vista; mientras baja sola a una, no salta por las del medio', () => {
  const r = { aplicada: 0, utilidad: 0 };
  let aLaVista = 'hoy';
  const ctx = vm.createContext({
    PEST: { actual: 'hoy', scroll: {} }, IA: { abierto: false }, Date, movil: false,
    iaComoPestana: () => ctx.movil, grupoALaVista: () => aLaVista,
    aplicarPestana: () => r.aplicada++, utilidadAlDia: () => r.utilidad++
  });
  vm.runInContext(FLUJO + ['enFlujo', 'fijarDestino', 'seguirScroll'].map(extraer).join('\n'), ctx);
  const baja = v => { aLaVista = v; vm.runInContext('seguirScroll()', ctx); return ctx.PEST.actual; };
  assert.strictEqual(baja('hoy'), 'hoy');
  assert.strictEqual(r.aplicada, 0, 'sin cambio no repinta nada');
  assert.strictEqual(baja('ruleta'), 'ruleta');
  assert.strictEqual(r.aplicada, 1);
  assert.strictEqual(baja('utilidad'), 'utilidad');
  assert.strictEqual(r.utilidad, 1, 'al llegar a Utilidad se pone al día');
  // Tocó «Hoy» estando en Utilidad: sube pasando por Ruleta sin marcarla.
  vm.runInContext("PEST.actual = 'hoy'; fijarDestino('hoy')", ctx);
  assert.strictEqual(baja('ruleta'), 'hoy');
  assert.strictEqual(baja('hoy'), 'hoy');
  assert.strictEqual(ctx.PEST.destino, null, 'al llegar, vuelve a seguir el dedo');
  assert.strictEqual(baja('ruleta'), 'ruleta');
  // Si no llega (tocó y siguió bajando con el dedo), a los 1,5 s sigue igual.
  vm.runInContext("fijarDestino('utilidad'); PEST.quieto = Date.now() - 1", ctx);
  assert.strictEqual(baja('hoy'), 'hoy');
  // En «Más» y con la IA a pantalla completa no hace nada.
  ctx.PEST.actual = 'mas';
  assert.strictEqual(baja('ruleta'), 'mas');
  ctx.PEST.actual = 'hoy'; ctx.IA.abierto = true; ctx.movil = true;
  assert.strictEqual(baja('ruleta'), 'hoy');
  // Escucha el scroll de la página, de a un cuadro y sin trabar el dedo.
  assert.match(HTML, /function alScroll\(\)\{ if \(!PEST\.cuadro\) PEST\.cuadro = requestAnimationFrame\(seguirScroll\); \}/);
  assert.match(HTML, /window\.addEventListener\('scroll', alScroll, \{ passive: true \}\);/);
});

test('el CSS ya no esconde Hoy, Ruleta ni Utilidad al cambiar entre ellas: solo «Más» es aparte', () => {
  const css = HTML.slice(HTML.indexOf('/* ══ Pestañas (opción 2 de 4'));
  assert.match(css, /html\.p-hoy \[data-pest="mas"\],\s*html\.p-utilidad \[data-pest="mas"\],\s*html\.p-ruleta \[data-pest="mas"\],\s*html\.p-mas \[data-pest\]:not\(\[data-pest="mas"\]\)\{display:none!important;\}/);
});

// «En Ruleta saca la sección de 11:11» (el resto de las pruebas del 11:11 está en promo.test.js).
test('Ruleta ya no tiene el correo 11:11', () => {
  assert.ok(!HTML.includes('id="promo-1111"') && !HTML.includes('🪄 Correo 11:11 · 10% OFF'));
  assert.ok(!HTML.includes('cargarPromo1111'), 'ni se pide al cargar la ruleta');
  assert.ok(HTML.includes('    cargarRescate();\n'), 'el rescate sigue');
});

// Lo de arriba de Ruleta: cómo va esta semana, no los totales desde que partió.
const cl = (dia, hora, min = 0) => new Date(Date.UTC(2026, 11, dia, hora + 3, min)).toISOString(); // diciembre en Chile: UTC−3
const nov = (dia, hora) => new Date(Date.UTC(2026, 10, dia, hora + 3)).toISOString();
const AHORA = Date.parse(cl(14, 15)); // domingo 14-dic-2026, 15:00 de Chile
const PERSONAS = [
  { fecha: cl(14, 10), email: 'a@x.cl', estado: 'usado', usadoEn: cl(14, 12), orden: 501, recordatorioResultado: 'enviado', recordatorio: cl(14, 11) },
  { fecha: cl(9, 20), email: 'B@x.cl', estado: 'vencido' },
  { fecha: cl(12, 9), email: 'b@x.cl', estado: 'usado', usadoEn: cl(12, 9, 30), orden: 502 },
  // El mismo pedido no cuenta dos veces.
  { fecha: cl(12, 9), email: 'b@x.cl', segundo: true, estado: 'usado', usadoEn: cl(12, 9, 30), orden: 502 },
  // El otro código del par: el recordatorio cuenta como que compró.
  { fecha: cl(11, 8), email: 'b@x.cl', estado: 'anulado', recordatorioResultado: 'enviado', recordatorio: cl(11, 13) },
  // 7-dic a las 16:00: después de la hora de hoy, no entra en «la semana anterior».
  { fecha: cl(7, 16), email: 'c@x.cl', estado: 'vencido' },
  { fecha: cl(7, 9), email: 'd@x.cl', estado: 'usado', usadoEn: cl(7, 10), orden: 503, recordatorioResultado: 'enviado', recordatorio: cl(7, 14) },
  { fecha: cl(2, 10), email: 'e@x.cl', estado: 'usado', usadoEn: cl(3, 12), orden: 504 },
  { fecha: nov(10, 10), email: 'g@x.cl', estado: 'usado', usadoEn: nov(10, 12), orden: 400 },
  { fecha: cl(14, 9), email: 'f@x.cl', manual: true, estado: 'vigente', vence: cl(14, 20) },
  { fecha: cl(13, 1), email: 'h@x.cl', estado: 'vigente', vence: cl(15, 1), recordatorioResultado: 'enviado', recordatorio: cl(13, 6) },
  { fecha: cl(14, 3), email: 'i@x.cl', estado: 'vigente', vence: Date.parse(cl(15, 21)) },
  { fecha: cl(14, 3), email: 'i@x.cl', segundo: true, estado: 'vigente', vence: cl(15, 21) },
  { fecha: cl(10, 10), email: 'l@x.cl', estado: 'vencido', recordatorioResultado: 'fallido', recordatorio: cl(10, 15) }
];
const CONV = [{ fecha: '2026-12-14', visitas: 100, ventas: 3 }, { fecha: '2026-12-08', visitas: 50, ventas: 1 }, { fecha: '2026-12-07', visitas: 999, ventas: 9 }];

function armarKpis() {
  const caja = { innerHTML: '' };
  const ctx = vm.createContext({
    Date, Math, Number, String, isNaN, CONV_DIAS: CONV,
    document: { getElementById: id => (id === 'ru-kpis' ? caja : null) }
  });
  vm.runInContext(['kpisRuleta', 'tendenciaRuleta', 'horasRuleta', 'kpiRuleta', 'pintarKpisRuleta', 'num0', 'fmtPct'].map(extraer).join('\n'), ctx);
  return { ctx, caja };
}

test('Ruleta arriba: los últimos 7 días contra los 7 anteriores hasta la misma hora, una venta por pedido y sin los códigos a mano', () => {
  const { ctx } = armarKpis();
  ctx.P = PERSONAS; ctx.AHORA = AHORA;
  const r = vm.runInContext('kpisRuleta(P, CONV_DIAS, AHORA)', ctx);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), {
    correos: 5, correosAntes: 2, ventas: 2, ventasAntes: 2, giraron30: 8, compraron30: 4, horas: 1.5,
    vigentes: 2, vencen24: 1, rec: 3, recCompro: 2, visitas: 150, ventasWeb: 4
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(vm.runInContext('kpisRuleta([], [], AHORA)', ctx))), {
    correos: 0, correosAntes: 0, ventas: 0, ventasAntes: 0, giraron30: 0, compraron30: 0, horas: null,
    vigentes: 0, vencen24: 0, rec: 0, recCompro: 0, visitas: 0, ventasWeb: 0
  });
});

test('Ruleta arriba: la variación con los colores de «Correos hoy» y el tiempo hasta comprar en palabras', () => {
  const { ctx } = armarKpis();
  const t = (n, a) => vm.runInContext('tendenciaRuleta(' + n + ',' + a + ')', ctx);
  assert.strictEqual(t(5, 2), '<b style="color:#69c46d">▲ +150%</b> vs semana anterior (2)');
  assert.strictEqual(t(1, 2), '<b style="color:#e07a6a">▼ −50%</b> vs semana anterior (2)');
  assert.strictEqual(t(2, 2), '<b style="color:#69c46d">▲ +0%</b> vs semana anterior (2)');
  assert.strictEqual(t(3, 0), 'la semana anterior: 0');
  assert.strictEqual(t(0, 0), '');
  const h = n => vm.runInContext('horasRuleta(' + n + ')', ctx);
  assert.deepStrictEqual([h(0.25), h(0.001), h(1.5), h(26), h(72)], ['15 min', '1 min', '1,5 h', '26 h', '3 días']);
});

test('Ruleta arriba: cinco números que se tocan y bajan a su detalle', () => {
  const { ctx, caja } = armarKpis();
  // Con «hoy» fijo, para que las cuentas den lo de arriba.
  vm.runInContext('var _k = kpisRuleta; kpisRuleta = function(p, c){ return _k(p, c, ' + AHORA + '); };', ctx);
  ctx.P = PERSONAS;
  vm.runInContext('pintarKpisRuleta(P)', ctx);
  const tarjetas = [...caja.innerHTML.matchAll(/<div class="util-kpi ([a-z]*)" id="([a-z0-9-]+)" data-ir="([A-Za-z-]+)" role="button" tabindex="0" title="Ver el detalle"><div class="k">([^<]+)<\/div><div class="v">([^<]+)<\/div><div class="s">(.*?)<\/div><\/div>/g)]
    .map(m => ({ cls: m[1], id: m[2], ir: m[3], k: m[4], v: m[5], s: m[6] }));
  assert.deepStrictEqual(tarjetas.map(t => [t.id, t.ir, t.k, t.v]), [
    ['ru-k-correos', 'chartCorreos', 'Correos · 7 días', '5'],
    ['ru-k-ventas', 't-ru-mail', 'Ventas con su código · 7 días', '2'],
    ['ru-k-conv', 'ru-mejor', 'Compran con su código', '50%'],
    ['ru-k-vigentes', 't-ruleta', 'Premios vigentes', '2'],
    ['ru-k-rec', 't-ru-mail', 'Recordatorios · 7 días', '3']
  ]);
  assert.match(tarjetas[0].s, /^3,3% de las visitas<br><b style="color:#69c46d">▲ \+150%<\/b> vs semana anterior \(2\)$/);
  assert.match(tarjetas[1].s, /^50% de las ventas de la web<br>.*▲ \+0%/);
  assert.strictEqual(tarjetas[1].cls, 'bien');
  assert.strictEqual(tarjetas[2].s, '4 de 8 que giraron en 30 días<br>la mitad compra en menos de 1,5 h');
  assert.strictEqual(tarjetas[3].s, '1 vence antes de 24 h');
  assert.strictEqual(tarjetas[4].s, '2 compraron después (67%)');
  // Cada uno baja a algo que existe en la sección de la ruleta.
  const ruleta = HTML.slice(HTML.indexOf('<section id="sec-ruleta">'), HTML.indexOf('</section>', HTML.indexOf('<section id="sec-ruleta">')));
  for (const t of tarjetas) assert.ok(ruleta.includes('id="' + t.ir + '"'), t.ir + ' está en Ruleta');
  // Tocar (o Enter) baja al detalle; se nota que se tocan.
  assert.match(HTML, /caja\.addEventListener\('click', ir\);/);
  assert.match(HTML, /\.util-kpi\[data-ir\]\{position:relative;cursor:pointer;/);
  assert.match(HTML, /\.util-kpi\[data-ir\]::after\{content:'›';/);
  // Los totales de antes ya no van arriba (el total de correos sigue en la pastilla del título).
  for (const viejo of ["kpi('Dejaron su correo'", "kpi('Compraron con su código'", "kpi('Vencieron sin usar'", "kpi('Recordatorios enviados'"]) assert.ok(!HTML.includes(viejo), viejo);
  assert.match(extraer('pintarRuleta'), /document\.getElementById\('ru-total'\)\.textContent = unicos/);
  assert.match(extraer('pintarRuleta'), /pintarKpisRuleta\(pers\);/);
});

test('sin visitas ni ventas de la web todavía, los números no inventan porcentajes', () => {
  const { ctx, caja } = armarKpis();
  ctx.CONV_DIAS = [];
  vm.runInContext('pintarKpisRuleta([])', ctx);
  assert.ok(!caja.innerHTML.includes('de las visitas') && !caja.innerHTML.includes('de las ventas de la web'));
  assert.match(caja.innerHTML, /<div class="k">Compran con su código<\/div><div class="v">—<\/div><div class="s">0 de 0 que giraron en 30 días<\/div>/);
  assert.match(caja.innerHTML, /nadie con premio por usar/);
  assert.match(caja.innerHTML, /salen 5 h después del código/);
});
