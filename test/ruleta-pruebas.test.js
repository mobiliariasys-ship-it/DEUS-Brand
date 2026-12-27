'use strict';
// La ruleta aprende sola (pedido del dueño, 23-dic-2026: «que se retroalimente para darme mejores
// resultados en absorción de datos»; aprobó las dos pruebas el mismo día: «dale hacelo»).
// Dos pruebas: cuándo se abre al entrar (a 3 s, b 10 s, c reseñas o 20 s) y si se anuncia el giro
// de regalo (a sorpresa, b «🎁 2 giros gratis»). Cada día la que va ganando recibe más visitas,
// ninguna baja de 10%, y con 95% de seguridad tres días seguidos queda para todos. La que junte
// más correos pero venda claramente menos que la de antes no gana.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RP = require('../services/ruleta-pruebas');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');
const PANEL = leer('admin.html');
const SERVER = leer('server.js');

const sig = f => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
function nuevo(dia = '2026-12-23') {
  const datos = {};
  const reloj = { dia };
  const s = RP.servicio({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    hoy: () => reloj.dia, esperaGuardarMs: 1,
  });
  return { s, datos, reloj };
}
async function sumar(s, ev, n) { for (let i = 0; i < n; i++) await s.anotarEvento('accion:' + ev, false); }
// Un día de visitas repartidas como dice la config, con la tasa real de cada versión.
async function dia(h, tasas, visitas) {
  const conf = await h.s.config();
  for (const [prueba, pref] of [['momento', 'rpm'], ['mensaje', 'rpx']]) {
    for (const [v, tasa] of Object.entries(tasas[prueba] || {})) {
      const n = Math.round(visitas * (conf[prueba].pesos[v] || 0));
      await sumar(h.s, pref + '-' + v, n);
      await sumar(h.s, pref + '-' + v + '-giro', Math.round(n * tasa));
    }
  }
  h.reloj.dia = sig(h.reloj.dia);
}

test('lee solo sus eventos: rpm-<a|b|c> y rpx-<a|b>, con -giro o -cli', () => {
  assert.deepStrictEqual(RP.leerEvento('accion:rpm-c'), { prueba: 'momento', version: 'c', que: 'entra' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpm-b-giro'), { prueba: 'momento', version: 'b', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpx-b-cli'), { prueba: 'mensaje', version: 'b', que: 'cli' });
  for (const x of ['accion:rpx-c', 'accion:rpm-z-giro', 'accion:ruleta-giro', 'hito:precio', 'rpm-a', '', null]) assert.strictEqual(RP.esEvento(x), false, String(x));
});

test('cuenta por día y versión: entradas y correos; el dueño y las marcas -cli no suman', async () => {
  const h = nuevo();
  await sumar(h.s, 'rpm-b', 3); await sumar(h.s, 'rpm-b-giro', 1); await sumar(h.s, 'rpx-a', 2);
  assert.strictEqual(await h.s.anotarEvento('accion:rpm-b', true), true, 'es de la prueba aunque no se cuente');
  assert.strictEqual(await h.s.anotarEvento('accion:rpm-b-cli', false), true);
  assert.strictEqual(await h.s.anotarEvento('accion:ruleta-giro', false), false, 'los demás siguen a la conducta');
  await h.s.guardarYa();
  const d = h.datos[RP.ARCHIVO].pruebas;
  assert.deepStrictEqual(d.momento.dias['2026-12-23'].b, { n: 3, correos: 1, ventas: 0 });
  assert.deepStrictEqual(d.mensaje.dias['2026-12-23'].a, { n: 2, correos: 0, ventas: 0 });
});

test('una venta suma a la versión de cada prueba que trae la visita, una vez por orden', async () => {
  const h = nuevo();
  assert.strictEqual(await h.s.anotarVenta(['hito:precio', 'accion:rpm-c-cli', 'accion:rpx-b-cli', 'accion:rpm-c-cli'], 'ORD-1', false), true);
  assert.strictEqual(await h.s.anotarVenta(['accion:rpm-c-cli'], 'ORD-1', false), false, 'la misma orden por success.html y por el aviso del pago');
  assert.strictEqual(await h.s.anotarVenta(['accion:rpm-a-cli'], 'ORD-2', true), false, 'el dueño no cuenta');
  assert.strictEqual(await h.s.anotarVenta(['hito:precio', 'accion:ruleta-giro'], 'ORD-3', false), false, 'sin prueba no hay nada que sumar');
  await h.s.guardarYa();
  const d = h.datos[RP.ARCHIVO].pruebas;
  assert.strictEqual(d.momento.dias['2026-12-23'].c.ventas, 1);
  assert.strictEqual(d.mensaje.dias['2026-12-23'].b.ventas, 1);
  assert.deepStrictEqual(h.datos[RP.ARCHIVO].ordenes, ['ORD-1']);
});

test('reparte parejo al principio, carga visitas a la que va ganando y nunca baja una de 10%', async () => {
  const h = nuevo();
  const c0 = await h.s.config();
  assert.deepStrictEqual(c0.momento, { pesos: { a: 0.333, b: 0.333, c: 0.333 }, ganador: null });
  assert.deepStrictEqual(c0.mensaje, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  // Un día flojo (menos de 150 por versión): sigue parejo aunque una vaya adelante.
  await dia(h, { momento: { a: 0.11, b: 0.11, c: 0.2 } }, 300);
  assert.deepStrictEqual((await h.s.config()).momento.pesos, { a: 0.333, b: 0.333, c: 0.333 });
  // Con datos: la c (15%) recibe más que la a y la b (11%).
  await dia(h, { momento: { a: 0.11, b: 0.11, c: 0.15 } }, 1500);
  const p = (await h.s.config()).momento.pesos;
  assert.ok(p.c > 0.5 && p.a >= 0.1 && p.b >= 0.1, JSON.stringify(p));
  assert.ok(Math.abs(p.a + p.b + p.c - 1) < 0.01);
  // Se calcula una vez al día (con lo de hasta ayer): lo de hoy no lo cambia.
  await sumar(h.s, 'rpm-a-giro', 200);
  assert.deepStrictEqual((await h.s.config()).momento.pesos, p);
});

test('declara ganadora con 95% tres días seguidos y datos suficientes: desde ahí la ven todos', async () => {
  const h = nuevo();
  let ganoEl = null;
  for (let i = 0; i < 25 && !ganoEl; i++) {
    await dia(h, { momento: { a: 0.11, b: 0.11, c: 0.15 }, mensaje: { a: 0.16, b: 0.16 } }, 500);
    const c = await h.s.config();
    if (c.momento.ganador) ganoEl = h.reloj.dia;
  }
  const c = await h.s.config();
  assert.strictEqual(c.momento.ganador, 'c');
  assert.deepStrictEqual(c.momento.pesos, { c: 1 });
  assert.strictEqual(c.mensaje.ganador, null, 'iguales: no gana ninguna');
  const r = await h.s.resumen();
  const m = r.pruebas.find(x => x.clave === 'momento');
  assert.strictEqual(m.estado, 'decidida');
  assert.match(m.texto, /^Ganó C \(reseñas o 20 s\) el \d+-[a-z]{3} con \d+% de seguridad: ahora la ven todos/);
  assert.ok(!/100%/.test(m.texto), 'nunca dice 100%');
  assert.ok(m.versiones.every(v => v.n >= 800), 'con al menos 800 por versión');
  // Las últimas tres cuentas antes de ganar, con la misma líder y 95% o más.
  const ult = m.historial.slice(-3);
  assert.ok(ult.every(e => e.lider === 'c' && e.seguridad >= 0.95));
});

test('freno: la que junta más correos pero vende claramente menos que la de antes no gana', async () => {
  // Ya con datos: b junta más correos, pero de 600 visitas vende 3 y la a vende 30.
  const datos = { pruebas: { mensaje: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 90, ventas: 30 }, b: { n: 600, correos: 130, ventas: 3 } } }, evaluaciones: [] } } };
  const s = RP.servicio({ load: async () => datos, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  const c = await s.config();
  assert.strictEqual(c.mensaje.pesos.b, 0.1, 'queda en el piso');
  const r = (await s.resumen()).pruebas.find(x => x.clave === 'mensaje');
  assert.strictEqual(r.versiones.find(v => v.version === 'b').frenada, true);
  assert.strictEqual(r.lider.version, 'a', 'la frenada no puede ir ganando');
  assert.match(r.texto, /Frenada por dejar menos ventas: B \(2 giros gratis\)\./);
  assert.strictEqual(r.versiones.find(v => v.version === 'b').probMejor, 0, 'no compite');
  // Con pocas ventas no frena: la suerte no puede dejar fuera a una versión buena.
  const pocas = { pruebas: { mensaje: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 90, ventas: 6 }, b: { n: 600, correos: 130, ventas: 0 } } }, evaluaciones: [] } } };
  const s2 = RP.servicio({ load: async () => pocas, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  assert.ok((await s2.config()).mensaje.pesos.b > 0.5, 'con 6 ventas en la de antes todavía no se frena');
});

test('el resumen explica en palabras cómo va cada prueba', async () => {
  const h = nuevo();
  const r0 = await h.s.resumen();
  assert.strictEqual(r0.ok, true);
  assert.deepStrictEqual(r0.pruebas.map(p => p.clave), ['momento', 'mensaje']);
  assert.match(r0.pruebas[0].texto, /^Arrancó el 23-dic\. Reparte parejo hasta que cada versión tenga 150 visitantes nuevos \(la que menos lleva va en 0\)\.$/);
  assert.match(r0.pruebas[1].texto, /^Arrancó el 23-dic\. Reparte parejo hasta que cada versión tenga 150 personas que vieron la ruleta /);
  assert.match(r0.pruebas[1].mide, /correos por cada 100 que ven la ruleta/);
  for (let i = 0; i < 2; i++) await dia(h, { mensaje: { a: 0.16, b: 0.19 } }, 600);
  const m = (await h.s.resumen()).pruebas.find(p => p.clave === 'mensaje');
  assert.strictEqual(m.estado, 'aprendiendo');
  assert.match(m.texto, /^Va ganando B \(2 giros gratis\): [\d,]+ correos por cada 100 que ven la ruleta, contra [\d,]+ de la de antes\. Seguridad: \d+%/);
  const b = m.versiones.find(v => v.version === 'b');
  assert.ok(b.correosPor100 > 15 && b.reparto > 0.5 && b.probMejor > 0.5, JSON.stringify(b));
});

test('servidor: rutas, eventos aparte de la conducta y ventas por los dos caminos', () => {
  assert.match(SERVER, /const pruebasRuleta = pruebasRuleta_\.servicio\(\{\n\s+load: persist\.load, save: persist\.save, hoy: \(\) => diaChileStr\(0\),/);
  // La página pide el reparto (sin cuentas, en caché 5 minutos).
  assert.match(SERVER, /app\.get\('\/ruleta\/pruebas', async \(req, res\) => \{\n\s+try \{ res\.set\('Cache-Control', 'public, max-age=300'\); res\.json\(await pruebasRuleta\.config\(\)\); \}/);
  // Solo lectura con la clave de métricas, y en /admin/ruleta para el panel.
  const i = SERVER.indexOf("app.get('/admin/metricas/ruleta-pruebas'");
  assert.ok(i > 0 && SERVER.slice(i, i + 200).includes('if (!claveMetricasOk(req, res)) return;'));
  assert.ok(SERVER.includes("try { pruebas = await pruebasRuleta.resumen(); pruebasCorreos = await pruebasRuleta.resumen('correos'); pruebasTienda = await tiendaAprende(); }"));
  // Sus eventos no gastan claves de la conducta ni van al recorrido de la visita.
  assert.match(SERVER, /if \(pruebasRuleta_\.esEvento\(req\.body\?\.ev\)\) \{\n\s+pruebasRuleta\.anotarEvento\(req\.body\?\.ev, !!req\.body\?\.esOwner\)[^\n]*\n\s+return res\.sendStatus\(204\);\n\s+\}\n\s+metrics\.registrarEvento/);
  // Ventas: success.html y el aviso de Mercado Pago (las marcas viajan aparte en la metadata).
  assert.ok(SERVER.includes('metrics.registrarConversion(sinMarcasDePrueba(req.body?.acciones), req.body?.orden, !!req.body?.esOwner);'));
  assert.ok(SERVER.includes('pruebasRuleta.anotarVenta(req.body?.acciones, req.body?.orden, !!req.body?.esOwner)'));
  assert.ok(SERVER.includes("pruebas_ruleta: Array.isArray(acciones) ? acciones.filter(a => /-cli(-ig)?$/.test(a) && pruebasRuleta_.esEvento(a)).join(',').slice(0, 400) : '',"));
  assert.ok(SERVER.includes("pruebasRuleta.anotarVenta(accionesMP.concat((meta.pruebas_ruleta || '').split(',').filter(Boolean)), info.id, false)"));
  // Netlify ya pasa /ruleta/* y /track/* al servidor.
  const netlify = leer('netlify.toml');
  assert.ok(netlify.includes('from = "/ruleta/*"') && netlify.includes('from = "/track/*"'));
});

// ── La tienda ──
function tienda({ guardado = null, conf = null, otro = true, sesion = {} } = {}) {
  const i = HTML.indexOf('  // ── La ruleta aprende sola (pedido del dueño, 23-dic-2026) ──');
  const j = HTML.indexOf('\n  })();\n', i);
  assert.ok(i > 0 && j > i, 'falta el bloque de las pruebas');
  const ls = guardado ? { 'deus-ruleta-prueba': JSON.stringify(guardado) } : {};
  const ss = Object.assign({}, sesion), enviados = [], pedidos = [];
  const ctx = vm.createContext({
    window: {}, ls, ss, enviados, pedidos, base: '', OTRO_LANZAMIENTO: otro, ESPERA_MS: 3000,
    localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    sessionStorage: { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); } },
    fetch: url => { pedidos.push(url); return { then: f => { const r = f({ ok: !!conf, json: () => conf }); return { then: g => { g(conf); return { catch: () => {} }; }, catch: () => {} }; } }; },
    evento: n => enviados.push(n),
    Math, JSON, Date, Number,
  });
  vm.runInContext(HTML.slice(i, j + '\n  })();\n'.length), ctx);
  return { ls, ss, enviados, pedidos, run: c => vm.runInContext(c, ctx), prueba: () => JSON.parse(ls['deus-ruleta-prueba'] || '{}') };
}

test('tienda: le toca una versión con el reparto de hoy, siempre la misma, y entra una sola vez', () => {
  const t = tienda({ conf: { momento: { pesos: { a: 0, b: 0, c: 1 }, ganador: null }, mensaje: { pesos: { a: 1, b: 0 }, ganador: null } } });
  assert.deepStrictEqual(t.pedidos, ['/ruleta/pruebas']);
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("entrarPrueba('mensaje')"), 'a');
  assert.deepStrictEqual(t.enviados, ['rpm-c', 'rpx-a'], 'una vez por persona');
  assert.strictEqual(t.ss['deus-ev-accion:rpm-c-cli'], '1', 'la marca para que su compra cuente');
  assert.strictEqual(t.ss['deus-ev-accion:rpx-a-cli'], '1');
  // Si cambia el reparto, quien ya estaba sigue viendo la suya.
  t.run("confPrueba = { momento: { pesos: { a: 1, b: 0, c: 0 } }, mensaje: { pesos: { a: 0, b: 1 } } }");
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("versionPrueba('mensaje')"), 'a');
  // Dejó su correo: suma a su versión en las dos pruebas, una sola vez.
  t.run('giroPrueba(); giroPrueba();');
  assert.deepStrictEqual(t.enviados, ['rpm-c', 'rpx-a', 'rpm-c-giro', 'rpx-a-giro']);
});

test('tienda: en otra visita pone la marca de sus pruebas; con ganadora, la ven todos y no se cuenta', () => {
  const t = tienda({ guardado: { v: { momento: 'b' }, en: { momento: 1 } } });
  assert.strictEqual(t.ss['deus-ev-accion:rpm-b-cli'], '1');
  assert.ok(!('deus-ev-accion:rpx-a-cli' in t.ss) && !('deus-ev-accion:rpx-b-cli' in t.ss), 'no entró a la del mensaje');
  assert.strictEqual(t.run("versionPrueba('mensaje')"), null, 'sin entrar ve la de antes');
  const g = tienda({ guardado: { v: { momento: 'b' }, en: { momento: 1 } }, conf: { momento: { pesos: { c: 1 }, ganador: 'c' }, mensaje: { pesos: { a: 0.5, b: 0.5 }, ganador: null } } });
  assert.strictEqual(g.run("entrarPrueba('momento')"), 'c', 'la ganadora, aunque antes le tocara otra');
  g.run('giroPrueba()');
  assert.deepStrictEqual(g.enviados, [], 'decidida: ya no cuenta');
  // Sin respuesta del servidor: reparto parejo (y sin giro de regalo no corre la del mensaje).
  const sinConf = tienda({ otro: false });
  assert.ok(['a', 'b', 'c'].includes(sinConf.run("entrarPrueba('momento')")));
  assert.strictEqual(sinConf.run("entrarPrueba('mensaje')"), null);
});

test('tienda: se abre sola a los 3 s (a), 10 s (b) o al bajar a las reseñas o a los 20 s (c)', () => {
  const t = tienda();
  const toca = (ms, v) => t.run('tocaAbrirSola(' + ms + ', ' + JSON.stringify(v) + ')');
  assert.strictEqual(toca(2800, 'a'), false);
  assert.strictEqual(toca(3000, 'a'), true);
  assert.strictEqual(toca(3000, null), true, 'sin prueba, la de antes');
  assert.strictEqual(toca(9800, 'b'), false);
  assert.strictEqual(toca(10000, 'b'), true);
  assert.strictEqual(toca(15000, 'c'), false);
  assert.strictEqual(toca(20000, 'c'), true);
  t.ss['deus-ev-hito:reviews'] = '1';
  assert.strictEqual(toca(3000, 'c'), true, 'llegó a las reseñas');
  assert.strictEqual(toca(2000, 'c'), false, 'pero nunca antes de los 3 s');
  // El temporizador entra a la prueba a los 3 s y espera lo de su versión.
  assert.ok(HTML.includes("      if (!vMomento) vMomento = entrarPrueba('momento') || 'a';\n      if (!tocaAbrirSola(esperaVisible, vMomento)) return;"));
});

test('tienda: la versión b del mensaje anuncia los 2 giros antes de pedir el correo', () => {
  const i = HTML.indexOf('  function pantallaInicio(segunda, sinPrueba) {');
  const fn = HTML.slice(i, HTML.indexOf('\n  }\n', i));
  assert.ok(fn.includes("var dosGiros = !sinPrueba && entrarPrueba('mensaje') === 'b';"));
  assert.ok(fn.includes("(segunda === true ? '🎁 Otra oportunidad' : dosGiros ? '🎁 2 giros gratis' : '🎁 Un premio por visitarnos')"));
  // Mismo alto que la de antes (2 líneas): así la prueba compara el mensaje, no dónde queda el correo.
  assert.ok(fn.includes("' y te quedas con el mejor premio. Además participas en el sorteo.'"));
  // La de antes queda igual.
  assert.ok(fn.includes("'<b>Premio seguro</b> en cada giro y quedas participando en el sorteo. Solo con tu correo.'"));
  // Un correo nuevo suma a su versión.
  assert.ok(HTML.includes('      if (!d.yaGiro) giroPrueba();'));
});

// ── El panel y la IA DEUS ──
test('panel: «🎯 La ruleta aprende» muestra cada prueba con sus versiones', async () => {
  assert.ok(PANEL.indexOf('id="chartCorreos"') < PANEL.indexOf('id="ru-aprende"') && PANEL.indexOf('id="ru-aprende"') < PANEL.indexOf('id="t-ru-mom"'));
  assert.ok(PANEL.includes('    pintarRuletaAprende(ruleta.pruebas);\n'));
  const extraer = nombre => {
    const i = PANEL.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
    let prof = 0;
    for (let k = PANEL.indexOf('{', i); k < PANEL.length; k++) {
      if (PANEL[k] === '{') prof++;
      else if (PANEL[k] === '}' && --prof === 0) return PANEL.slice(i, k + 1);
    }
    return '';
  };
  const els = {};
  const ctx = vm.createContext({ els, document: { getElementById: id => (els[id] = els[id] || { id, style: {}, textContent: '', innerHTML: '' }) } });
  vm.runInContext(PANEL.match(/var RU_AP_ESTADO = \{[^}]+\};/)[0] + '\n' + ['esc', 'num0', 'fmtPct', 'pintarRuletaAprende'].map(extraer).join('\n'), ctx);
  const h = nuevo();
  for (let i = 0; i < 2; i++) await dia(h, { momento: { a: 0.11, b: 0.11, c: 0.15 }, mensaje: { a: 0.16, b: 0.19 } }, 900);
  ctx.r = await h.s.resumen();
  vm.runInContext('pintarRuletaAprende(r)', ctx);
  const html = els['ru-aprende-pruebas'].innerHTML;
  assert.strictEqual((html.match(/class="ru-ap"/g) || []).length, 2);
  assert.strictEqual((html.match(/class="ru-ap-v[ "]/g) || []).length, 5, 'una fila por versión: 3 + 2');
  assert.ok(html.includes('Cuándo se abre la ruleta al entrar') && html.includes('Aprendiendo'));
  assert.ok(html.includes('<b>C (reseñas o 20 s)</b>') && html.includes('<b>B (2 giros gratis)</b>'));
  assert.match(html, /<span class="ru-ap-num">[\d,]+ <small>c\/100<\/small><\/span>/);
  assert.match(html, /entraron · [\d.]+ correos · [\d.]+ ventas? · recibe hoy \d+% de las visitas · \d+% de ser la mejor/);
  assert.ok(html.includes('✓ va ganando'));
  assert.strictEqual(els['ru-aprende-empty'].style.display, 'none');
  assert.strictEqual(els['ru-aprende-nota'].textContent, '2 pruebas aprendiendo');
  // Sin datos todavía: el aviso.
  vm.runInContext('pintarRuletaAprende(null)', ctx);
  assert.strictEqual(els['ru-aprende-empty'].style.display, 'block');
  assert.strictEqual(els['ru-aprende-pruebas'].innerHTML, '');
});

test('IA DEUS: lee las pruebas con ruleta_aprende', async () => {
  const src = leer('services/asistente.js');
  assert.match(src, /name: 'ruleta_aprende'/);
  assert.match(SERVER, /pruebasRuleta: \(\) => pruebasRuleta\.resumen\(\),/);
  const a = require('../services/asistente');
  const datos = { 'asistente.json': { revisiones: { dia: '2026-12-23', horas: [9, 13] } } };
  const st = { load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
  const h = nuevo();
  await dia(h, { momento: { a: 0.11, b: 0.11, c: 0.15 } }, 600);
  const llamadas = [];
  const respuestas = [
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'tu_r', name: 'ruleta_aprende', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Va arrancando.' }] },
  ];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-23T15:00:00Z'), configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => { llamadas.push(JSON.parse(JSON.stringify(params))); const x = respuestas.shift(); if (!x) throw new Error('no esperaba otra llamada'); return x; },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: Date.parse('2026-12-23T15:00:00Z') }),
    pruebasRuleta: () => h.s.resumen(),
  });
  await asis.mensaje('¿Cómo van las pruebas de la ruleta?');
  await asis.esperar();
  assert.ok(llamadas[0].tools.some(t => t.name === 'ruleta_aprende'));
  const res = JSON.parse(llamadas[1].messages.at(-1).content[0].content);
  assert.deepStrictEqual(res.pruebas.map(p => p.clave), ['momento', 'mensaje']);
  assert.match(res.nota, /Con menos de 150 por versión todavía es suerte/);
});
