'use strict';
// La tienda aprende (pedido del dueño, 26-dic-2026): pruebas de la página que deciden con ventas de
// bandas. El motor está en services/ruleta-pruebas.js y la página en PRUEBAS_T de index.html.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../services/ruleta-pruebas');
// Desde el 30-dic-2026 Mercado Pago va primero para todos (lo eligió el dueño). Estas pruebas corren en 2027 y revisan
// cómo la guiaba antes, que queda armada por si la reabre: sin la elegida. La elegida se prueba aparte, al final.
// Las que ya eligió el dueño, antes de sacárselas a algunas para probar el motor.
const YA_ELEGIDAS = Object.fromEntries(Object.entries(P.PRUEBAS).filter(([, d]) => d.elegida).map(([k, d]) => [k, d.elegida.version]));
const MEDIOS_ELEGIDA = P.PRUEBAS.medios.elegida;
delete P.PRUEBAS.medios.elegida;
// «$0» a la izquierda y la compra que se abre sola las cerró el dueño el 30-dic-2026 con la A («esas cosas que no
// venden nada, sácalas»): aquí prueban el motor, sin la elegida. Las elegidas se prueban aparte, al final.
// El correo de la ruleta también se cerró ese día, y una prueba de aquí lo usa para ver que la ruleta decide con correos.
const ORDEN_ELEGIDA = P.PRUEBAS.orden.elegida, LLEVA_ELEGIDA = P.PRUEBAS.lleva.elegida, CORREO_ELEGIDA = P.PRUEBAS.correo.elegida;
delete P.PRUEBAS.orden.elegida; delete P.PRUEBAS.lleva.elegida; delete P.PRUEBAS.correo.elegida;
// El formulario lo cerró el dueño el 31-dic-2026 con la A («dale, deja solo la a»): las pruebas del motor del checkout
// (y la de Instagram, que usa esta prueba) corren sin la elegida; la elegida se prueba aparte, al final.
const FORM_ELEGIDA = P.PRUEBAS.formulario.elegida;
delete P.PRUEBAS.formulario.elegida;
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html'), ADMIN = leer('admin.html'), SERVER = leer('server.js');
const TIENDA = Object.keys(P.PRUEBAS).filter(k => P.familiaDe(k) === 'tienda');
const dia = n => new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10);
const plano = x => JSON.parse(JSON.stringify(x));
// Personas y ventas de una versión; y de esas, las del grupo aparte (Instagram).
const dato = (n, ventas, nIg, ventasIg) => ({ n, correos: 0, ventas, ig: { n: nIg, correos: 0, ventas: ventasIg } });

// ── El motor ──
test('decide la venta: gana la que vende más aunque menos gente abra el checkout', () => {
  const st = P.vacio(dia(0));
  st.pruebas.orden.dias[dia(0)] = { a: { n: 5000, correos: 900, ventas: 50 }, b: { n: 5000, correos: 300, ventas: 110 } };
  for (let i = 1; i <= 3; i++) P.evaluar(st, dia(i));
  assert.strictEqual(st.pruebas.orden.ganador.version, 'b');
  assert.deepStrictEqual(P.configDe(st).orden, { pesos: { b: 1 }, ganador: 'b' });
});

test('con pocas ventas no decide, aunque la diferencia parezca enorme', () => {
  const st = P.vacio(dia(0));
  st.pruebas.orden.dias[dia(0)] = { a: { n: 3000, correos: 0, ventas: 20 }, b: { n: 3000, correos: 0, ventas: 70 } };
  for (let i = 1; i <= 5; i++) P.evaluar(st, dia(i));
  assert.strictEqual(st.pruebas.orden.ganador, null, '90 ventas < 100');
  assert.ok(P.configDe(st).orden.pesos.b > 0.8, 'pero la que va ganando recibe más visitas');
});

test('las de la ruleta y los correos siguen decidiendo con correos y clics', () => {
  const st = P.vacio(dia(0));
  st.pruebas.correo.dias[dia(0)] = { a: { n: 2000, correos: 200, ventas: 9 }, b: { n: 2000, correos: 400, ventas: 9 } };
  for (let i = 1; i <= 3; i++) P.evaluar(st, dia(i));
  assert.strictEqual(st.pruebas.correo.ganador.version, 'b');
  assert.deepStrictEqual(P.resumenDe(st, dia(3)).pruebas.map(x => x.clave), ['momento', 'correo', 'aviso', 'diseno', 'interes', 'tamano', 'reloj', 'usar']);
  assert.deepStrictEqual(P.resumenDe(st, dia(3), 'tienda').pruebas.map(x => x.clave), TIENDA);
});

test('cuánto más dejaría al mes: prudente, y solo con datos suficientes', () => {
  const con = (dias, a, b) => {
    const st = P.vacio(dia(0));
    for (let i = 0; i < dias; i++) st.pruebas.orden.dias[dia(i)] = { a: { n: 400, correos: 0, ventas: a }, b: { n: 400, correos: 0, ventas: b } };
    return ctx => P.resumenDe(st, dia(dias), 'tienda', ctx).pruebas.find(x => x.clave === 'orden').impacto;
  };
  const ctx = { utilidadPorVenta: 40000 };
  // 60 contra 120 ventas en 15 días, con 800 personas al día: si todos vieran B serían 240 ventas
  // más al mes. Con tan pocas ventas, la mitad puede ser suerte.
  const r = con(15, 4, 8)(ctx);
  assert.ok(r.ventasMes > 100 && r.ventasMes < 140, JSON.stringify(r));
  assert.strictEqual(r.utilidadMes, r.ventasMes * 40000);
  assert.strictEqual(con(5, 8, 16)(ctx), undefined, 'menos de una semana');
  assert.strictEqual(con(15, 1, 2)(ctx), undefined, 'menos de 60 ventas');
  assert.strictEqual(con(15, 5, 5)(ctx), undefined, 'iguales');
  assert.strictEqual(con(15, 8, 4)(ctx), undefined, 'gana la de antes: nada que sumar');
  assert.strictEqual(con(15, 4, 8)(null), undefined, 'sin los datos del panel');
  assert.match(SERVER, /return pruebasRuleta\.resumen\('tienda', \{ utilidadPorVenta \}\);/);
});

test('una compra suma una vez a cada versión que vio la persona', async () => {
  const s = P.servicio({ load: async () => null, save: async () => {}, hoy: () => dia(0) });
  await s.anotarEvento('accion:tl1-b', false);
  await s.anotarEvento('accion:to1-a', false);
  await s.anotarEvento('accion:to1-a', true); // el dueño no cuenta
  const acc = ['accion:tl1-b-cli', 'accion:to1-a-cli', 'co:4pago'];
  await s.anotarVenta(acc, 'o1', false);
  await s.anotarVenta(acc, 'o1', false);
  const r = Object.fromEntries((await s.resumen('tienda')).pruebas.map(x => [x.clave, x.versiones]));
  assert.deepStrictEqual([r.lleva[1].n, r.lleva[1].ventas, r.orden[0].n, r.orden[0].ventas], [1, 1, 1, 1]);
  await s.guardarYa();
});

// ── La página ──
// El reloj de la página simulada: por defecto el 31-dic-2026, antes de que partiera «triple» (1-ene-2027), que estas pruebas
// no esperan (se prueba en sorteo-clientes.test.js). Sin esto fallaban solas desde ese día.
const ANTES_DE_TRIPLE = Date.UTC(2026, 11, 31, 12);
const relojEn = t => class extends Date { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } };
function pagina({ conf = null, url = '', app = false, ls = {}, ss = {}, ua = '', referrer = '', ahora = ANTES_DE_TRIPLE } = {}) {
  const i = HTML.indexOf("(function () {\n  var CLAVE = 'deus-tienda-prueba';"), j = HTML.indexOf('\n})();\n', i);
  assert.ok(i > 0 && j > i, 'falta el bloque de las pruebas de la tienda');
  const enviados = [], relojes = [];
  let ojo = null; const pil = new Set(), linea = { classList: { toggle: (c, si) => (si ? pil.add(c) : pil.delete(c)) } };
  const bat = { id: 'bat' }, cero = { id: 'cero' };
  const specs = { children: [bat, cero], insertBefore: (x, y) => { specs.children = [x, y]; } };
  const pagos = { hijos: ['mp-btn', 'wp-btn'].map(id => ({ id })), insertBefore: (x, y) => { pagos.hijos = pagos.hijos.filter(h => h !== x); pagos.hijos.splice(pagos.hijos.indexOf(y), 0, x); } };
  pagos.hijos.forEach(h => { h.parentNode = pagos; });
  const els = { specs, 'mp-btn': pagos.hijos[0], 'wp-btn': pagos.hijos[1] };
  const clases = new Set();
  const botones = { classList: { toggle: (c, si) => (si ? clases.add(c) : clases.delete(c)), remove: c => clases.delete(c) }, querySelectorAll: () => pagos.hijos };
  const almacen = o => ({ getItem: k => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: k => { delete o[k]; } });
  const window = { deusEvento: e => enviados.push(e), IntersectionObserver: function (f) { ojo = f; this.observe = this.disconnect = () => {}; } };
  if (conf) window.deusPruebas = { then: f => { f(conf); return { catch: () => {} }; } };
  const ctx = vm.createContext({
    window, IntersectionObserver: window.IntersectionObserver, URLSearchParams, location: { search: url }, navigator: { userAgent: ua }, EN_APP: app, Date: relojEn(ahora),
    localStorage: almacen(ls), sessionStorage: almacen(ss),
    document: { referrer, getElementById: id => els[id] || null, createElement: () => ({ style: {}, setAttribute() {} }),
      querySelector: q => (q === '.join-line' ? linea : q === '.buybox' ? { insertAdjacentElement() {} } : q === '#checkout-overlay .pay-buttons' ? botones : null) },
    setTimeout: f => { relojes.push(f); },
  });
  vm.runInContext(HTML.slice(i, j + 6), ctx);
  return {
    enviados, ls, ss, orden: () => specs.children.map(x => x.id), primero: () => pagos.hijos[0].id,
    pasan2s: () => relojes.forEach(f => f()),
    baja: () => ojo && ojo([{ isIntersecting: true, boundingClientRect: { top: 500 } }]),
    todaviaNo: () => ojo([{ isIntersecting: false, boundingClientRect: { top: 900 } }]),
    uno: () => clases.has('uno'), pildora: () => pil.has('con-banda'),
    checkout: (b, conDatos) => window.deusTienda.checkout(b, conDatos), paga: () => window.deusTienda.pagar(),
    marcas: () => Object.keys(ss).filter(k => /-cli(-ig)?$/.test(k)).map(k => k.slice(15).replace('-cli', '')).sort(),
  };
}
const reparto = v => Object.fromEntries(TIENDA.map(k => [k, { pesos: { [v[k] || 'a']: 1 }, ganador: null }]));

test('la página y el servidor conocen las mismas pruebas y versiones', () => {
  const m = HTML.match(/var PRUEBAS_T = (\{.*\});/);
  const servidor = {};
  // g: en las decididas, la que ganó, para quien no alcanza a recibir el reparto.
  for (const k of TIENDA) servidor[k] = { p: P.PRUEBAS[k].prefijo, v: Object.keys(P.PRUEBAS[k].versiones), ...(YA_ELEGIDAS[k] ? { g: YA_ELEGIDAS[k] } : {}) };
  assert.deepStrictEqual(plano(vm.runInNewContext('(' + m[1] + ')')), servidor);
  const prefijos = Object.values(P.PRUEBAS).map(x => x.prefijo);
  assert.strictEqual(new Set(prefijos).size, prefijos.length, 'sin prefijos repetidos');
});

test('cada persona entra una vez a cada prueba, cuando llega a lo que cambia, y siempre ve lo mismo', () => {
  const p = pagina({ conf: reparto({ orden: 'b' }) });
  assert.deepStrictEqual(p.orden(), ['cero', 'bat']);
  p.todaviaNo(); assert.deepStrictEqual(p.enviados, [], 'todavía no baja hasta ahí');
  p.baja(); assert.deepStrictEqual(p.enviados, ['accion:to1-b', 'accion:tj1-a']);
  p.checkout(true); p.checkout(true);
  assert.deepStrictEqual(p.enviados.slice(2), ['accion:tf1-a', 'accion:tm1-a', 'accion:to1-b-giro', 'accion:tj1-a-giro'], 'abrir el checkout cuenta una vez (en Safari o Chrome no entra a la de un solo medio)');
  assert.deepStrictEqual(p.marcas(), ['tf1-a', 'tj1-a', 'tm1-a', 'to1-b']);
  // Otra visita, con otro reparto: ve las mismas, no vuelve a entrar y su compra sigue contando.
  const q = pagina({ conf: reparto({}), ls: p.ls });
  assert.deepStrictEqual([q.orden(), q.marcas()], [['cero', 'bat'], ['tf1-a', 'tj1-a', 'tm1-a', 'to1-b']]);
  q.baja(); assert.deepStrictEqual(q.enviados, []);
});

test('una compra de solo correas no cuenta como venta de banda (pedido del dueño)', () => {
  const p = pagina({ conf: reparto({ orden: 'b' }) });
  p.baja(); assert.deepStrictEqual(p.marcas(), ['tj1-a', 'to1-b']);
  p.checkout(false); assert.deepStrictEqual(p.marcas(), [], 'con el checkout de correas, su compra no suma');
  p.checkout(true); assert.deepStrictEqual(p.marcas(), ['tf1-a', 'tj1-a', 'tm1-a', 'to1-b'], 'si al final compra la banda, sí');
});

test('el formulario corto: entra quien abre el checkout sin haber puesto sus datos', () => {
  const conf = reparto({ formulario: 'c' });
  const p = pagina({ conf }); assert.strictEqual(p.checkout(true, false), 'c');
  assert.ok(p.enviados.includes('accion:tf1-c'));
  p.paga(); p.paga(); assert.strictEqual(p.enviados.filter(e => e === 'accion:tf1-c-giro').length, 1);
  assert.strictEqual(p.checkout(true, true), 'a', 'si después puso su dirección, la ve; su compra sigue siendo de la versión c');
  assert.ok(p.marcas().includes('tf1-c'));
  const lleno = pagina({ conf }); assert.strictEqual(lleno.checkout(true, true), 'a');
  assert.ok(!lleno.enviados.some(e => /tf1/.test(e)), 'con sus datos ya escritos no entra: vería lo mismo');
  const correas = pagina({ conf }); assert.strictEqual(correas.checkout(false, false), 'a', 'solo correas: todos los datos');
  assert.strictEqual(pagina({ url: '?tienda=formulario:c' }).checkout(true, false), 'c', 'para mirarla sin que cuente');
  // La de nombre y teléfono se sacó el 28-dic-2026 (el dueño: «es la que menos deja»): quien la tenía entra de nuevo,
  // como persona nueva, a la a o la c; la b ya no se muestra y sus marcas no cuentan en ninguna parte.
  const b = pagina({ conf, ls: { 'deus-tienda-prueba': JSON.stringify({ v: { formulario: 'b' }, en: { formulario: 1 }, g: { formulario: 1 }, i: {} }) } });
  assert.strictEqual(b.checkout(true, false), 'c');
  b.paga(); assert.deepStrictEqual(b.enviados.filter(e => /tf1/.test(e)), ['accion:tf1-c', 'accion:tf1-c-giro']);
  assert.ok(b.marcas().includes('tf1-c'));
  assert.strictEqual(pagina({ url: '?tienda=formulario:b' }).checkout(true, false), 'a', 'la b ya no se muestra');
  assert.ok(P.esEvento('accion:tf1-b') && P.esEvento('accion:tf1-b-cli-ig') && P.leerEvento('accion:tf1-b') === null);
  assert.ok(!P.esEvento('accion:tf1-bx') && P.leerEvento('accion:tf1-c').version === 'c');
});

// ── Usar el premio de la ruleta ── (se probó del 27 al 29-dic-2026: directo al checkout o primero la banda con su precio
// rebajado. Compraron 6 de 18 y 1 de 19, y la cerró el dueño: «A (directo al checkout), ya defínelo»)
test('quien usa su premio va directo al checkout, y lo de esa prueba ya no cuenta en ninguna parte', () => {
  const i = HTML.indexOf('  function usarPremio(x) {'), fue = [], eventos = [];
  const usar = vm.runInNewContext(HTML.slice(i, HTML.indexOf('  function alCheckout(', i)) + '; usarPremio', {
    leer: () => ({ codigo: 'UNO', color: 'gris', premio: { id: 'd10000' }, otro: { codigo: 'DOS', premio: { id: 'p7' } } }), evento: x => eventos.push(x), alCheckout: (e, cod, col) => fue.push([cod, col]) });
  usar(); usar(); usar({ codigo: 'DOS', color: 'negra', segundo: true });
  assert.deepStrictEqual(fue, [['UNO', 'gris'], ['UNO', 'gris'], ['DOS', 'negra']], 'siempre, también la primera vez');
  assert.deepStrictEqual(eventos, ['ruleta-usar', 'ruleta-usar', 'ruleta-usar', 'ruleta-otro-usar']);
  assert.ok(!/pantallaBanda|vioBanda|deusTienda\.premio|rl-bn-/.test(HTML), 'la otra versión ya no está en la página');
  // Quien había visto la b y vuelve no entra a nada ni deja su marca; la de quien quedó con la página abierta se bota.
  const p = pagina({ conf: reparto({}), ls: { 'deus-tienda-prueba': JSON.stringify({ v: { premio: 'b' }, en: { premio: 1 }, g: {}, i: {} }) } });
  p.baja(); p.checkout(true, false); p.paga();
  assert.ok(p.enviados.length && ![...p.enviados, ...p.marcas()].some(x => /tg1/.test(x)));
  assert.strictEqual(P.PRUEBAS.premio, undefined);
  for (const e of ['accion:tg1-a', 'accion:tg1-b', 'accion:tg1-b-giro-ig', 'accion:tg1-b-cli']) assert.ok(P.esEvento(e) && P.leerEvento(e) === null, e);
});

// ── Instagram manda en el checkout ── (el dueño, 27-dic-2026: «por Instagram llegan más y tiene la mayoría de las
// ventas; tómalo como referencia para el sistema del checkout, solo si es aplicable y conveniente»)
test('cuentan todos y, si no coinciden, manda Instagram: recibe más gente la que gana ahí y ella puede quedar', () => {
  // A vende más en total, pero a los que llegan por Instagram les vende más C.
  const dias = { a: dato(400, 88, 280, 34), c: dato(400, 80, 280, 66) };
  const st = P.vacio(dia(0)); st.pruebas.formulario.dias[dia(0)] = dias;
  P.evaluar(st, dia(1));
  assert.strictEqual(st.pruebas.formulario.evaluaciones[0].lider, 'a');
  assert.ok(P.configDe(st).formulario.pesos.c > 0.7, 'reparte según Instagram');
  const r = P.resumenDe(st, dia(1), 'tienda'), f = r.pruebas.find(x => x.clave === 'formulario');
  assert.match(f.texto, /^Va ganando C \(nombre y correo\): compraron 80 de 400 personas; con la de antes, 88 de 400\. De los que llegan por Instagram, 66 de 280; con la de antes, 34 de 280: manda Instagram, que es por donde llega más gente\./);
  assert.match(r.mejorCheckout.partes[0].detalle, /^De los que llegan por Instagram compraron 66 de 280 personas; con A \(todos los datos\), 34 de 280\./);
  assert.deepStrictEqual(f.versiones.find(v => v.version === 'c').instagram, { personas: 280, pasos: 0, ventas: 66 });
  P.evaluar(st, dia(2)); P.evaluar(st, dia(3));
  assert.deepStrictEqual([st.pruebas.formulario.ganador.version, st.pruebas.formulario.ganador.porInstagram], ['c', true]);
  // La que gana en total no queda si en Instagram va ganando otra, aunque Instagram todavía no alcance a decidir.
  const duda = P.vacio(dia(0)); duda.pruebas.formulario.dias[dia(0)] = { a: dato(400, 100, 100, 9), c: dato(400, 40, 100, 14) };
  for (let i = 1; i <= 4; i++) P.evaluar(duda, dia(i));
  assert.strictEqual(duda.pruebas.formulario.ganador, null);
});

test('si coinciden decide con todos; sin gente de Instagram marcada, también', () => {
  for (const ig of [[280, 28, 60], [0, 0, 0]]) {
    const st = P.vacio(dia(0)); st.pruebas.formulario.dias[dia(0)] = { a: dato(400, 44, ig[0], ig[1]), c: dato(400, 92, ig[0], ig[2]) };
    for (let i = 1; i <= 3; i++) P.evaluar(st, dia(i));
    assert.deepStrictEqual([st.pruebas.formulario.ganador.version, st.pruebas.formulario.ganador.porInstagram], ['c', undefined]);
  }
  // Solo en el checkout: las otras de la tienda siguen con todos.
  const st = P.vacio(dia(0)); st.pruebas.orden.dias[dia(0)] = { a: dato(5000, 50, 2500, 45), b: dato(5000, 110, 2500, 20) };
  for (let i = 1; i <= 3; i++) P.evaluar(st, dia(i));
  assert.strictEqual(st.pruebas.orden.ganador.version, 'b');
});

test('la página marca a quien llegó por Instagram, y su compra suma al mismo grupo aunque vuelva por otro lado', async () => {
  const conf = reparto({ formulario: 'c' }), marca = p => p.enviados.filter(e => /tf1/.test(e));
  const p = pagina({ conf, url: '?utm_source=ig&utm_medium=paid' }); p.checkout(true); p.paga();
  assert.deepStrictEqual(marca(p), ['accion:tf1-c-ig', 'accion:tf1-c-giro-ig']);
  assert.ok('deus-ev-accion:tf1-c-cli-ig' in p.ss && !('deus-ev-accion:tf1-c-cli' in p.ss));
  const q = pagina({ conf, ls: p.ls }); // vuelve otro día, directo
  assert.ok('deus-ev-accion:tf1-c-cli-ig' in q.ss, 'sigue siendo de Instagram');
  for (const x of [{ ua: 'Mozilla/5.0 (iPhone) Instagram 350.0' }, { referrer: 'https://l.instagram.com/' }]) { const y = pagina(Object.assign({ conf }, x)); y.checkout(true); assert.deepStrictEqual(marca(y), ['accion:tf1-c-ig']); }
  // En la de los medios de pago el grupo es el navegador: el de la app o uno normal, aunque venga de Instagram.
  const med = x => { const y = pagina(Object.assign({ conf, url: '?utm_source=ig' }, x)); y.checkout(true); return y.enviados.filter(e => /tm1/.test(e))[0]; };
  assert.deepStrictEqual([med({ app: true }), med({})], ['accion:tm1-a-ig', 'accion:tm1-a']);
  const directo = pagina({ conf }); directo.checkout(true);
  assert.deepStrictEqual(marca(directo), ['accion:tf1-c']);
  // Entró a la prueba por otro lado y después llegó por Instagram: no se cambia de grupo.
  const r = pagina({ conf, ls: directo.ls, url: '?utm_source=instagram' }); r.checkout(true); r.paga();
  assert.deepStrictEqual(marca(r), ['accion:tf1-c-giro']);
  // En el servidor: suma en el total y aparte, una vez por orden.
  const s = P.servicio({ load: async () => null, save: async () => {}, hoy: () => dia(0) });
  for (const e of ['accion:tf1-c-ig', 'accion:tf1-c-giro-ig', 'accion:tf1-c']) assert.strictEqual(await s.anotarEvento(e, false), true);
  await s.anotarVenta(['accion:tf1-c-cli-ig', 'co:4pago'], 'o1', false); await s.anotarVenta(['accion:tf1-c-cli-ig'], 'o1', false);
  const f = (await s.resumen('tienda')).pruebas.find(x => x.clave === 'formulario').versiones.find(v => v.version === 'c');
  assert.deepStrictEqual([f.n, f.ventas, f.instagram], [2, 1, { personas: 1, pasos: 1, ventas: 1 }]);
  await s.guardarYa();
});

test('una versión que se saca deja de recibir gente desde el mismo día: su parte va a las que quedan', () => {
  // Así quedó la del formulario el 28-dic-2026: la cuenta de hoy se había hecho con la b adentro.
  const st = P.vacio(dia(0));
  st.pruebas.formulario.dias[dia(0)] = { a: { n: 25, correos: 9, ventas: 4 }, b: { n: 32, correos: 4, ventas: 1 }, c: { n: 29, correos: 6, ventas: 5 } };
  st.pruebas.formulario.evaluaciones = [{ fecha: dia(1), pMejor: { a: 0.4, b: 0.1, c: 0.5 }, pesos: { a: 0.333, b: 0.333, c: 0.333 }, lider: 'c', seguridad: 0.5, minN: 25, arrancando: true }];
  assert.deepStrictEqual(P.configDe(st).formulario.pesos, { a: 0.5, c: 0.5 }, 'aunque todavía no se rehaga la cuenta');
  P.evaluar(st, dia(1));
  assert.deepStrictEqual(st.pruebas.formulario.evaluaciones.map(e => Object.keys(e.pesos)), [['a', 'c']], 'la cuenta de hoy se rehace');
  const f = P.resumenDe(st, dia(1), 'tienda').pruebas.find(x => x.clave === 'formulario');
  assert.deepStrictEqual(f.versiones.map(v => [v.version, v.n, v.ventas]), [['a', 25, 4], ['c', 29, 5]], 'lo de la b no se cuenta');
});

test('una versión nueva recibe gente desde el mismo día en que entra', () => {
  const st = P.vacio(dia(0));
  // La prueba venía corriendo con dos versiones y ya tenía la cuenta de hoy.
  P.evaluar(st, dia(0));
  st.pruebas.formulario.evaluaciones = [{ fecha: dia(0), pMejor: { a: 1 }, pesos: { a: 1 }, lider: 'a', seguridad: 1, minN: 0, arrancando: true }];
  const otras = plano(st.pruebas.orden.evaluaciones);
  assert.strictEqual(P.evaluar(st, dia(0)), true);
  assert.deepStrictEqual(P.configDe(st).formulario.pesos, { a: 0.5, c: 0.5 });
  assert.strictEqual(st.pruebas.formulario.evaluaciones.length, 1, 'la cuenta de hoy se rehace, no se suma otra');
  assert.deepStrictEqual(plano(st.pruebas.orden.evaluaciones), otras);
  assert.strictEqual(P.evaluar(st, dia(0)), false);
});

test('el medio de pago que va primero sale del reparto de su navegador', () => {
  const conf = reparto({}); conf.medios = { pesos: { a: 1 }, pesosEn: { app: { b: 1 }, normal: { a: 1 } }, ganador: null };
  const ig = pagina({ conf, app: true }), safari = pagina({ conf });
  ig.checkout(true); safari.checkout(true);
  assert.deepStrictEqual([ig.primero(), safari.primero()], ['mp-btn', 'wp-btn']);
  assert.ok(ig.enviados.includes('accion:tm1-b-ig') && safari.enviados.includes('accion:tm1-a'));
  // Si el reparto no llega, Mercado Pago primero en todos (lo eligió el dueño, 30-dic-2026), y sin contar.
  for (const app of [true, false]) {
    const sin = pagina({ app }); sin.pasan2s(); sin.checkout(true);
    assert.deepStrictEqual([sin.primero(), sin.enviados], ['mp-btn', []], 'si el reparto no llega: Mercado Pago primero, y sin contar');
  }
});

// ── El sistema analiza qué medio de pago da menos problemas ──
const cuentas = (mp, pagoMp, wp, pagoWp) => ({ mercadopago: { intentos: mp, pagaron: pagoMp, pct: Math.round(100 * pagoMp / mp) }, webpay: { intentos: wp, pagaron: pagoWp, pct: Math.round(100 * pagoWp / wp) } });

test('va primero el que más termina pagado, por separado en Instagram y en Safari o Chrome', () => {
  const todos = cuentas(120, 80, 220, 120);
  const g = P.guiaMedios({ desde: '2026-12-06', todos, app: cuentas(70, 48, 130, 52), normal: cuentas(50, 25, 90, 70) });
  assert.ok(g.app.b > 0.9 && g.normal.a > 0.9, JSON.stringify(g));
  assert.ok(Math.max(g.app.b, g.normal.a) <= 0.95, 'nunca lo cree del todo: las ventas lo pueden dar vuelta');
  const st = P.vacio(dia(0)); P.evaluar(st, dia(0), { medios: g });
  const c = P.configDe(st).medios;
  assert.ok(c.pesosEn.app.b > 0.8 && c.pesosEn.normal.a > 0.8, JSON.stringify(c));
  for (const x of [c.pesosEn.app, c.pesosEn.normal]) assert.ok(x.a >= P.PISO && x.b >= P.PISO, 'el otro orden sigue saliendo, para comprobarlo con ventas');
  assert.ok(!P.configDe(st).orden.pesosEn, 'las demás reparten como siempre');
  const r = P.resumenDe(st, dia(0), 'tienda').pruebas.find(x => x.clave === 'medios');
  assert.match(r.texto, /^En Instagram, donde llega más gente, va primero Mercado Pago: Webpay se usa más, pero falla más\. En Safari o Chrome va primero Webpay: es el que más se usa y el que menos falla\. A unos pocos les sale el otro orden, para comprobarlo con ventas\./);
  assert.strictEqual(P.resumenDe(st, dia(0), 'tienda').mejorCheckout.texto, 'Hasta ahora, el mejor va con Mercado Pago primero en Instagram y Webpay primero en Safari o Chrome. Una parte se sigue comparando.');
  const igual = P.vacio(dia(0)); P.evaluar(igual, dia(0), { medios: P.guiaMedios({ todos: cuentas(80, 58, 190, 97) }) });
  assert.match(P.resumenDe(igual, dia(0), 'tienda').pruebas.find(x => x.clave === 'medios').texto, /^En todos los navegadores va primero Mercado Pago: Webpay se usa más, pero falla más\. A unos pocos/);
  assert.strictEqual(r.analisis.todos.webpay.intentos, 220);
});

// El dueño (27-dic-2026): «primero o segundo según el que se ocupe más y tenga menos errores».
const usan = (c, mp, justo = true) => Object.assign(c, { uso: { webpay: 100 - mp, mercadopago: mp, justo } });

test('va primero el que más se usa y menos falla: si fallan parecido manda el uso; si uno falla mucho más, los errores', () => {
  // Fallan parecido: el que más se usa, y con más fuerza cuando el uso se midió con los dos órdenes.
  const parejo = (mp, justo) => P.guiaMedios({ todos: usan(cuentas(100, 66, 200, 131), mp, justo) }).todos.b;
  assert.ok(parejo(35) < 0.35 && parejo(65) > 0.75, `${parejo(35)} ${parejo(65)}`);
  assert.ok(parejo(35) < parejo(35, false) && parejo(35, false) < 0.5, 'medido con un solo orden, pesa la mitad');
  // Lo que pasaba el 27-dic en la tienda: en Instagram Webpay se usa más, pero se cae el doble.
  const g = P.guiaMedios({ desde: '2026-12-06', todos: usan(cuentas(70, 47, 142, 72), 33, false), app: usan(cuentas(45, 31, 88, 30), 34, false), normal: usan(cuentas(25, 16, 54, 42), 32, false) });
  assert.ok(g.app.b >= 0.9 && g.normal.a >= 0.9, JSON.stringify([g.app, g.normal]));
  const st = P.vacio(dia(0)); P.evaluar(st, dia(0), { medios: g });
  const r = P.resumenDe(st, dia(0), 'tienda'), x = r.pruebas.find(y => y.clave === 'medios');
  assert.match(x.texto, /^En Instagram, donde llega más gente, va primero Mercado Pago: Webpay se usa más, pero falla más\. En Safari o Chrome va primero Webpay: es el que más se usa y el que menos falla\. A unos pocos/);
  assert.strictEqual(r.mejorCheckout.partes.find(y => y.clave === 'medios').detalle, 'En Instagram, donde llega más gente, con Mercado Pago pagaron 31 de 45 personas y con Webpay, 30 de 88. En Safari o Chrome, con Webpay pagaron 42 de 54 personas y con Mercado Pago, 16 de 25. Es en el primer intento: algunos pagan después.');
  assert.deepStrictEqual(x.analisis.app.uso, { webpay: 66, mercadopago: 34, justo: false }, 'el panel arma la tabla con esto');
  // Fallan parecido, en palabras; y si las ventas lo dan vuelta, también se dice por qué.
  const texto = (c, ventas) => { const e = P.vacio(dia(0)); if (ventas) e.pruebas.medios.dias[dia(0)] = ventas; P.evaluar(e, dia(1), { medios: P.guiaMedios({ todos: c }) }); return P.resumenDe(e, dia(1), 'tienda').pruebas.find(y => y.clave === 'medios').texto; };
  assert.match(texto(usan(cuentas(100, 66, 200, 131), 35)), /^En todos los navegadores va primero Webpay: es el que más se usa y fallan parecido\./);
  assert.match(texto(usan(cuentas(100, 66, 200, 131), 35), { a: dato(1500, 150, 750, 75), b: dato(1500, 260, 750, 130) }), /^En todos los navegadores va primero Mercado Pago: (Webpay se usa más, pero falla más|con él primero se cierran más ventas)\./);
});

test('si la cuenta de hoy se hizo antes de mirar el uso, se rehace una vez', async () => {
  const st = P.vacio(dia(0)), g = P.guiaMedios({ todos: usan(cuentas(80, 58, 190, 97), 40) });
  P.evaluar(st, dia(0), { medios: plano(g) });
  delete st.pruebas.medios.evaluaciones[0].analisis.version; // la cuenta de la versión anterior
  let veces = 0;
  const s = P.servicio({ load: async () => st, save: async () => {}, hoy: () => dia(0), guias: async () => { veces++; return { medios: g }; } });
  await s.config(); await s.config(); await s.config();
  assert.strictEqual(veces, 1);
  await s.guardarYa();
});

test('con pocos pagos no se guía; con pocos en un navegador usa los de todos', () => {
  assert.strictEqual(P.guiaMedios({ todos: cuentas(12, 9, 200, 100) }), null);
  assert.strictEqual(P.guiaMedios(null), null);
  const g = P.guiaMedios({ todos: cuentas(80, 58, 190, 97), app: cuentas(75, 54, 180, 90), normal: cuentas(5, 1, 10, 9) });
  assert.deepStrictEqual(g.normal, g.todos);
  const st = P.vacio(dia(0)); P.evaluar(st, dia(0), { medios: null });
  assert.deepStrictEqual(P.configDe(st).medios, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
});

test('las ventas corrigen el análisis, cada navegador con las suyas; y el orden no queda fijo', () => {
  const g = P.guiaMedios({ todos: cuentas(80, 60, 200, 100) }), con = dias => { const st = P.vacio(dia(0)); st.pruebas.medios.dias[dia(0)] = dias; for (let i = 1; i <= 4; i++) P.evaluar(st, dia(i), { medios: g }); return st; };
  // Todos juntos, Webpay primero vende más (260 de 1.500 contra 150). Pero es porque lo ve la gente de Safari, que
  // compra más: dentro de Instagram gana Mercado Pago primero, y en Safari, Webpay.
  const st = con({ a: dato(1500, 260, 300, 15), b: dato(1500, 150, 1200, 120) }), en = P.configDe(st).medios.pesosEn;
  assert.ok(en.app.b > 0.8, JSON.stringify(en));
  const vuelta = P.configDe(con({ a: dato(1500, 260, 300, 15), b: dato(1500, 135, 1200, 120) })).medios.pesosEn;
  assert.ok(vuelta.app.b > 0.8 && vuelta.normal.a > 0.8, 'si en Safari vende más Webpay primero, se da vuelta solo ahí');
  assert.strictEqual(st.pruebas.medios.ganador, null, 'se revisa todos los días, por si uno empieza a fallar');
  const x = P.resumenDe(st, dia(4), 'tienda').pruebas.find(y => y.clave === 'medios');
  assert.match(x.texto, / En Instagram han comprado 120 de 1\.200 personas con Mercado Pago primero y 15 de 300 con Webpay primero\. En Safari o Chrome han comprado 30 de 300 personas con Mercado Pago primero y 245 de 1\.200 con Webpay primero\.$/);
  assert.strictEqual(x.estado, 'aprendiendo');
});

test('las cuentas salen de los pagos de verdad: el primer intento de cada persona', async () => {
  const M = require('../services/motivos-pago');
  const t0 = Date.UTC(2027, 0, 20, 12), IG = 'Mozilla/5.0 (iPhone) Instagram 300.0', SAFARI = 'Mozilla/5.0 (iPhone) Safari';
  let t = t0 - 3 * 86400000;
  const r = M.crearRegistro({ load: async () => [], save: async () => {}, ahora: () => t });
  const sale = async (orden, medio, ua, quien, pago) => { t += 60000; await r.inicio(Object.assign({ orden, medio, ua }, quien)); await r.resultado(orden, { estado: pago ? 'pagado' : 'rechazado' }); };
  await sale('1', 'webpay', IG, { email: 'a@x.cl' }, false);
  await sale('2', 'mercadopago', IG, { email: 'a@x.cl' }, true); // la misma persona: su segundo intento no cuenta
  await sale('3', 'mercadopago', SAFARI, { telefono: '+56 9 1111 1111' }, true);
  await sale('4', 'webpay', SAFARI, { telefono: '911111111' }, true); // la misma, sin correo: por su teléfono
  await sale('5', 'webpay', SAFARI, { telefono: '922222222' }, true);
  t = t0; await r.inicio({ orden: '6', medio: 'webpay', ua: SAFARI, telefono: '933333333' }); // todavía puede estar pagando
  const c = await r.comparar();
  assert.deepStrictEqual([c.todos.webpay, c.todos.mercadopago], [{ intentos: 2, pagaron: 1, despues: 1, pct: 50 }, { intentos: 1, pagaron: 1, despues: 0, pct: 100 }], 'la que falló con Webpay y pagó después no está perdida');
  assert.strictEqual(c.desde, '2027-01-17');
  assert.deepStrictEqual([c.app.webpay.intentos, c.app.mercadopago.intentos, c.normal.webpay.intentos, c.normal.mercadopago.intentos], [1, 0, 1, 1]);
  assert.deepStrictEqual(c.todos.uso, { webpay: 67, mercadopago: 33, justo: false });
  assert.match(SERVER, /guias: async \(\) => \(\{ medios: pruebasRuleta_\.guiaMedios\(await motivos_\.registro\(\)\.comparar\(\)\) \}\)/);
});

test('cuál se usa más: se mira en los dos órdenes, porque el que va primero se elige más solo por ir primero', async () => {
  const M = require('../services/motivos-pago');
  let t = Date.UTC(2026, 11, 20, 12), n = 0;
  const r = M.crearRegistro({ load: async () => [], save: async () => {}, ahora: () => t });
  const salen = async (cuantos, mp, primero) => { for (let i = 0; i < cuantos; i++) { t += 60000; n++; await r.inicio({ orden: 'o' + n, medio: i < mp ? 'mercadopago' : 'webpay', ua: 'Safari', email: n + '@x.cl', primero }); } };
  await salen(20, 5); // antes del 27-dic Webpay iba primero para todos, aunque el intento no lo diga
  assert.strictEqual((await r.todos()).filter(x => 'primero' in x).length, 0);
  t += 3600000; assert.deepStrictEqual((await r.comparar()).todos.uso, { webpay: 75, mercadopago: 25, justo: false });
  t = Date.UTC(2026, 11, 28, 12);
  await salen(20, 13, 'mercadopago'); await salen(5, 5, 'cualquiera'); // sin saber cuál iba primero, no entra al promedio
  t += 3600000; const c = await r.comparar();
  assert.deepStrictEqual(c.normal.uso, { webpay: 55, mercadopago: 45, justo: true }, '25% con Webpay primero y 65% con Mercado Pago primero');
  assert.strictEqual(c.app.uso, null);
  assert.strictEqual((await r.todos()).filter(x => x.primero === 'mercadopago').length, 20);
  // La página lo manda con cada pago, y los dos medios lo anotan.
  assert.match(HTML, /medioPrimero: \(document\.querySelector\('#checkout-overlay \.pay-buttons \.btn-pay'\) \|\| \{\}\)\.id === 'mp-btn' \? 'mercadopago' : 'webpay',/);
  assert.match(SERVER, /motivos_\.inicio\(\{ orden: intentoMp, medio: 'mercadopago',.*primero: req\.body\.medioPrimero, solo: req\.body\.medioSolo === true \}\);/);
  assert.match(leer('routes/flow.js'), /motivos_\.inicio\(\{ orden: commerceOrder, medio: 'webpay',.*primero: req\.body\.medioPrimero, solo: req\.body\.medioSolo === true \}\);/);
  // Quien tenía el otro medio escondido (prueba «unmedio») no eligió entre los dos: cuenta en los pagos, no en el uso.
  for (let i = 0; i < 10; i++) { t += 60000; n++; await r.inicio({ orden: 'o' + n, medio: 'mercadopago', ua: 'Safari', email: n + '@x.cl', primero: 'mercadopago', solo: true }); }
  t += 3600000; const s = await r.comparar();
  assert.deepStrictEqual([s.normal.uso, s.normal.mercadopago.intentos - c.normal.mercadopago.intentos], [{ webpay: 55, mercadopago: 45, justo: true }, 10]);
  assert.strictEqual((await r.todos()).filter(x => x.solo === true).length, 10);
});

test('la guía se busca una vez al día y, si falla, la prueba reparte como las demás', async () => {
  let veces = 0, hoy = dia(0);
  const s = P.servicio({ load: async () => null, save: async () => {}, hoy: () => hoy, guias: async () => { veces++; if (veces > 1) throw new Error('sin datos'); return { medios: P.guiaMedios({ todos: cuentas(80, 60, 200, 100) }) }; } });
  await s.config(); await s.config();
  assert.strictEqual(veces, 1);
  assert.ok((await s.config()).medios.pesosEn);
  hoy = dia(1);
  assert.deepStrictEqual((await s.config()).medios, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  await s.guardarYa();
});

test('las marcas de la prueba retirada (td1) no se cuentan en ninguna parte', () => {
  assert.ok(P.esEvento('accion:td1-b') && P.esEvento('accion:td1-a-cli'), 'no pasan como acciones de la visita');
  assert.strictEqual(P.leerEvento('accion:td1-b'), null);
  assert.ok(!('datos' in P.PRUEBAS));
});

// También del 26 al 29-dic-2026 («déjalo fijo»): justo bajo la compra compraron 12 de 594 personas y al final, 3 de 324.
test('«Únete a +1.000 usuarios» va fijo justo bajo la compra, sobre las cifras, y su prueba ya no cuenta', () => {
  assert.strictEqual(HTML.split('<div class="join-line con-banda">').length, 2, 'una sola vez');
  const u = HTML.indexOf('<div class="join-line con-banda">');
  assert.ok(u > HTML.indexOf('<div class="buybox">') && u < HTML.indexOf('<div class="specs" id="specs">') && u < HTML.indexOf('<div class="app-badge-sub">'));
  assert.ok(!('usuarios' in P.PRUEBAS) && !/tu1/.test(HTML));
  assert.ok(P.esEvento('accion:tu1-b') && P.esEvento('accion:tu1-a-cli') && P.leerEvento('accion:tu1-b') === null);
});
// Se probó del 26 al 29-dic-2026 y la dejó fija el dueño («pone el B, déjalo definitivo»): con ella compraron 12 de 24
// personas que empezaron a llenar sus datos y sin ella 6 de 14.
test('la garantía de 10 días va fija sobre los botones de pago, y lo de esa prueba ya no cuenta en ninguna parte', () => {
  const caja = HTML.slice(HTML.indexOf('id="total-row"'), HTML.indexOf('id="mp-btn"'));
  assert.match(caja, /<div class="co-garantia"><svg [^\n]*<b>10 días para probarla\.<\/b> Si no es para ti, te devolvemos tu dinero\.<\/span><\/div>\s*<div class="pay-buttons">/, 'escrita en la página: no espera al servidor');
  assert.strictEqual(HTML.split('class="co-garantia"').length, 2, 'una sola vez');
  assert.match(HTML, /#checkout-overlay\.tapones \.co-garantia,#checkout-overlay\.solo-correas \.co-garantia\{display:none;\}/, 'es de la banda');
  assert.match(HTML, /tienes 10 días desde que recibes tu DEUS Band para probarla/, 'lo mismo que dicen las políticas');
  assert.ok(!('cierre' in P.PRUEBAS) && !/tp-cierre|tp1/.test(HTML));
  assert.ok(P.esEvento('accion:tp1-b') && P.esEvento('accion:tp1-a-cli-ig') && P.leerEvento('accion:tp1-b') === null, 'lo que manden las páginas que quedaron abiertas se bota');
});

// «Testeemos la 12 y la 13, en la 12 que se cambie el color de la banda cuando seleccionen el rosado» (el dueño, 30-dic-2026).
// Dos días después: «ya ganó». Con la banda compraron 10 de 199 personas y de lado a lado, 2 de 224: queda para todos.
test('la píldora de los usuarios: con la banda del color elegido, para todos y sin esperar al reparto', () => {
  assert.deepStrictEqual(P.PRUEBAS.pildora.elegida, { version: 'a', fecha: '2027-01-01' });
  assert.strictEqual(pagina({ conf: reparto({ pildora: 'a' }) }).pildora(), true);
  assert.strictEqual(pagina({ conf: reparto({ pildora: 'b' }) }).pildora(), false);
  const s = pagina({}); s.pasan2s(); assert.strictEqual(s.pildora(), true, 'sin el reparto, la que ganó');
  const f = /function pintarPildora\(\) \{[\s\S]*?\n\}/.exec(HTML)[0], c = new Set();
  const pinta = color => { vm.runInNewContext(f + 'pintarPildora()', { selectedColor: color, document: { querySelector: () => ({ classList: { toggle: (x, si) => (si ? c.add(x) : c.delete(x)) } }) } }); return c.has('rosada'); };
  assert.deepStrictEqual(['negra', 'rosada', 'gris'].map(pinta), [false, true, false], 'la gris trae la banda negra de silicona');
  assert.match(HTML, /  pintarPildora\(\);\n  updateStockUI\(\);/, 'cada vez que cambia el color');
  for (const n of ['negra', 'rosada']) assert.ok(fs.statSync(path.join(__dirname, '..', 'img', 'pildora-' + n + '.webp')).size < 20000, n);
  // El botón manda: lleva la misma luz, más fuerte, y sigue blanco («para que quede como entendido que cuando compra se une»).
  assert.match(HTML, /\.buybox \.btn-p\{box-shadow:0 0 0 2px #8fd6fb,0 0 26px 2px rgba\(129,206,240,\.62\) !important;\}/);
  assert.match(HTML, /\.join-line\{[^}]*height:48px;/);
  assert.match(HTML, /\.join-line\.con-banda\{[^}]*height:60px;[^}]*0 0 26px rgba\(129,206,240,\.5\)/, 'la de la banda, como la eligió el dueño: «esta no me la modifiques»');
  // El aviso de las 3 bandas (desde el 1-ene) va después: la píldora está montada en el borde de la caja.
  assert.match(HTML, /<span class="jl-u">usuarios<\/span><\/div>\s*<!--[^>]*-->\s*<div class="s3-pag">/);
  const st = P.vacio(dia(0)); st.pruebas.pildora.dias[dia(0)] = { a: { n: 199, correos: 26, ventas: 10 }, b: { n: 224, correos: 27, ventas: 2 } };
  P.evaluar(st, '2027-01-01'); assert.match(P.resumenDe(st, '2027-01-01', 'tienda').pruebas.find(x => x.clave === 'pildora').texto, /^La eligió el dueño el 1-ene: A \(con la banda\)[\s\S]*A \(con la banda\), compraron 10 de 199 personas[\s\S]*B \(de lado a lado\), compraron 2 de 224/);
});

test('con ganadora la ven todos sin contar; sin reparto a tiempo, la página de siempre', () => {
  const conf = reparto({}); conf.orden = { pesos: { b: 1 }, ganador: 'b' };
  const p = pagina({ conf }); p.baja();
  assert.deepStrictEqual([p.orden(), p.enviados, p.marcas()], [['cero', 'bat'], ['accion:tj1-a'], ['tj1-a']]);
  const s = pagina({}); s.pasan2s(); s.baja(); s.checkout(true);
  assert.deepStrictEqual([s.orden(), s.enviados, s.marcas(), s.ls], [['bat', 'cero'], [], [], {}]);
});

test('sin reparto a tiempo, quien tenía guardada una versión también ve la página de siempre (31-dic-2026)', () => {
  // Con señal lenta, quien tuvo la c del formulario (ya cerrada) la seguía viendo: usaba la que tenía guardada.
  const guardada = () => ({ 'deus-tienda-prueba': JSON.stringify({ v: { formulario: 'c', medios: 'a', orden: 'b', lleva: 'b', vuelve: 'b' }, en: { formulario: 1, medios: 1 }, g: {}, i: {} }) });
  const s = pagina({ ls: guardada() }); s.pasan2s(); s.baja();
  assert.strictEqual(s.checkout(true, false), 'a', 'todos los datos a la vista');
  s.paga();
  assert.deepStrictEqual([s.primero(), s.orden(), s.enviados, s.marcas()], ['mp-btn', ['bat', 'cero'], [], []], 'Mercado Pago primero, el orden de siempre y sin contar');
  assert.deepStrictEqual(JSON.parse(s.ls['deus-tienda-prueba']).v.formulario, 'c', 'no se le borra: si el reparto llega en otra visita, manda la ganadora');
  // Con el reparto, la ganadora manda sobre la guardada.
  const conf = reparto({}); conf.formulario = { pesos: { a: 1 }, ganador: 'a' };
  assert.strictEqual(pagina({ conf, ls: guardada() }).checkout(true, false), 'a');
});

test('/?tienda=… muestra una versión sin contarla', () => {
  const p = pagina({ conf: reparto({}), url: '?tienda=orden:b,nada:x' });
  assert.deepStrictEqual(p.orden(), ['cero', 'bat']);
  p.baja(); p.checkout(true);
  assert.deepStrictEqual([p.enviados, p.marcas(), p.ls], [[], [], {}]);
});

test('«2 correas incluidas» va fijo bajo el envío gratis, sobre el botón de compra', () => {
  const i = HTML.indexOf('id="ship-line"'), j = HTML.indexOf('2 CORREAS INCLUIDAS'), k = HTML.indexOf('<div class="cta-row">');
  assert.ok(i > 0 && i < j && j < k);
  assert.strictEqual(HTML.split('2 CORREAS INCLUIDAS').length, 2, 'una sola vez');
});

test('el botón de compra no se prueba y el carro de la barra fija no toma su color', () => {
  assert.ok(!TIENDA.includes('boton'));
  assert.match(HTML, /<button class="btn-p" data-buy="Comprar ahora" data-reserve="Comprar ahora" onclick="abrirCheckout\(\)">Comprar ahora<\/button>/);
  assert.match(HTML, /\.btn-p,\.sb-btn\[data-buy\]\{background:#f3f8fc !important/);
});

test('el panel la muestra en Hoy', () => {
  assert.match(ADMIN, /<section id="sec-tienda">/);
  assert.match(ADMIN, /el\.id === 'sec-tienda' \|\|/);
});

test('Pedidos: a quién le falta la dirección, con su WhatsApp listo; y una sola tabla de recientes', () => {
  assert.strictEqual(ADMIN.split("rows('#t-pedidos'").length, 2, 'dos pintadas de la misma tabla tapaban los botones de Starken (2 al 26-dic-2026)');
  assert.match(ADMIN, /<div class="ped-faltan" id="ped-faltan" hidden><\/div>/);
  assert.match(ADMIN, /pintarFaltanDatos\(d\.datosPendientes\);\n\s+pintarPedidos\(d\.pedidos\);/);
  const panel = require('../services/pedidos-panel');
  const base = { created_at: new Date().toISOString(), status: 'paid', total: 68990, preference_id: 'p1', color: 'negra' };
  const [sin, con] = panel.armar([
    Object.assign({ customer: { name: 'Persona Uno', phone: '911111111' }, shipping: { address: { region: 'Maule', commune: 'Talca', address: 'Calle 1' } } }, base),
    Object.assign({ customer: { name: '', phone: '922222222' }, shipping: { address: {} }, claveDatos: 'x', refDatos: 'y' }, base)], []);
  assert.deepStrictEqual([sin.falta, sin.starken, sin.nombre], ['nombre y dirección', null, '922222222']);
  assert.ok(!con.falta && /starken\.cl/.test(con.starken));
});

test('el mejor checkout hasta ahora: junta lo que va ganando en cada parte, sin nombrar uno a la suerte', () => {
  const g = { medios: P.guiaMedios({ todos: cuentas(81, 58, 196, 100) }) }, de = (st, h) => P.resumenDe(st, h, 'tienda').mejorCheckout;
  const st = P.vacio(dia(0)); P.evaluar(st, dia(0), g);
  let m = de(st, dia(0));
  assert.deepStrictEqual(m.partes.map(p => [p.clave, p.estado]), [['formulario', 'comparando'], ['medios', 'va-ganando']]);
  assert.strictEqual(m.texto, 'Hasta ahora, el mejor va con Mercado Pago primero. Una parte se sigue comparando.');
  // Una va ganando con buena seguridad; la otra está pareja: se dice así.
  st.pruebas.formulario.dias[dia(0)] = { a: { n: 150, correos: 40, ventas: 18 }, c: { n: 150, correos: 60, ventas: 30 } };
  P.evaluar(st, dia(1), g); m = de(st, dia(1));
  assert.strictEqual(m.texto, 'Hasta ahora, el mejor va con solo nombre y correo en una pantalla, y con Mercado Pago primero.');
  assert.match(m.partes[0].detalle, /^Compraron 30 de 150 personas; con A \(todos los datos\), 18 de 150\. Lleva \d\d% de seguridad/, 'en personas: así lo pidió');
  // Si van parejas, también se entiende.
  const con = c => { const x = P.vacio(dia(0)); x.pruebas.formulario.dias[dia(0)] = { a: { n: 150, correos: 40, ventas: 18 }, c: { n: 150, correos: 60, ventas: c } }; P.evaluar(x, dia(1), g); return de(x, dia(1)); };
  assert.strictEqual(con(19).partes[0].detalle, 'Van parejos. Compraron 18 de 150 personas con A (todos los datos); 19 de 150 con C (nombre y correo).');
  // Todo decidido.
  for (const [k, v] of [['formulario', 'c'], ['medios', 'a']]) st.pruebas[k].ganador = { version: v, fecha: dia(40), seguridad: 0.97 };
  m = de(st, dia(41));
  assert.match(m.texto, /en una pantalla, y con Webpay primero\. Todas las partes están decididas\.$/);
  // Si nadie abre el checkout y no hay pagos que mirar, no inventa uno.
  assert.match(de(P.vacio(dia(0)), dia(0)).texto, /^Todavía no hay uno claramente mejor\. Todas las partes se siguen comparando\.$/);
});

test('el panel lo muestra en personas y partiendo por donde llega más gente (el dueño: «no por %, por gente»)', () => {
  const i = ADMIN.indexOf('  function tablaMedios('), src = ADMIN.slice(i, ADMIN.indexOf('\n  }\n', i) + 4);
  const tabla = vm.runInNewContext(ADMIN.match(/var ENV_MESES = \[[^\]]*\];/)[0] + 'var num0 = String;' + src + '\ntablaMedios');
  const d = (mp, pagoMp, wp, pagoWp, uso, desMp = 0, desWp = 0) => { const c = usan(cuentas(mp, pagoMp, wp, pagoWp), uso, false); c.mercadopago.despues = desMp; c.webpay.despues = desWp; return c; };
  const p = { analisis: { desde: '2026-12-06', app: d(45, 31, 88, 30, 34, 6, 28), normal: d(25, 16, 54, 42, 32) }, repartoEn: { app: { a: 0.14, b: 0.86 }, normal: { a: 0.85, b: 0.15 } } };
  const filas = x => [...tabla(x).matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map(y => y[1].replace(/<[^>]*>/g, '')).join(' ')).slice(1);
  assert.deepStrictEqual(filas(p), ['Instagram · 133 personas', '1° Mercado Pago 45 31 +6 8', '2° Webpay 88 30 +28 30', 'Safari o Chrome · 79 personas', '1° Webpay 54 42 12', '2° Mercado Pago 25 16 9']);
  assert.match(tabla(p), /El \+ son los que fallaron y pagaron en otro intento\. Personas que salieron a pagar desde el 6-dic\. Hasta el 26-dic Webpay iba siempre primero, y el primero se elige más\./, 'su uso está inflado y se dice');
  assert.ok(!/%/.test(tabla(p)));
  const alReves = { analisis: Object.assign({}, p.analisis, { app: d(5, 3, 8, 3, 34) }), repartoEn: p.repartoEn };
  assert.strictEqual(filas(alReves)[0], 'Safari o Chrome · 79 personas', 'arriba, donde llega más gente');
  assert.strictEqual(tabla({ analisis: { app: cuentas(45, 31, 88, 30), normal: cuentas(25, 16, 54, 42) }, repartoEn: p.repartoEn }), '', 'sin el uso medido, no hay tabla');
  assert.match(ADMIN, /\(p\.analisis && tablaMedios\(p\) \|\| filas\)/);
});

test('el checkout tiene su propia tarjeta en Hoy, con el mejor arriba', () => {
  assert.match(ADMIN, /<section id="sec-checkout-aprende">/);
  assert.match(ADMIN, /el\.id === 'sec-checkout-aprende' \|\|/, 'la pestaña Hoy la pone asignarPestanas');
  assert.ok(ADMIN.indexOf('id="ti-mejor"') < ADMIN.indexOf('id="ch-aprende-pruebas"'));
  const r = P.resumenDe(P.vacio(dia(0)), dia(0), 'tienda').pruebas;
  assert.deepStrictEqual(r.filter(x => x.delCheckout).map(x => x.clave), ['formulario', 'medios']);
  assert.match(ADMIN, /pintarRuletaAprende\(soloLas\(true\), deVentas\('ch-aprende', 'sec-checkout-aprende'\)\);\n\s+pintarRuletaAprende\(soloLas\(false\), deVentas\('ti-aprende', 'sec-tienda'\)\);/);
});

test('los dos medios de pago se ven siempre: la prueba de esconder uno se cerró (el dueño, 29-dic-2026)', () => {
  // Quien ya tenía la versión de uno solo, en Instagram, ahora ve los dos y no se le cuenta nada de esa prueba.
  const p = pagina({ conf: Object.assign(reparto({ medios: 'b' }), { unmedio: { pesos: { b: 1 }, ganador: null } }), app: true,
    ls: { 'deus-tienda-prueba': JSON.stringify({ v: { unmedio: 'b' }, en: { unmedio: 1 }, g: {}, i: { unmedio: 1 } }) } });
  p.checkout(true); p.paga();
  assert.deepStrictEqual([p.uno(), p.primero()], [false, 'mp-btn']);
  assert.ok(![...p.enviados, ...p.marcas()].some(e => /tn1/.test(e)));
  assert.ok(!('unmedio' in P.PRUEBAS) && P.esEvento('accion:tn1-b') && P.esEvento('accion:tn1-b-cli-ig'), 'las páginas abiertas de antes no ensucian las acciones');
  assert.ok(!/pay-otro|pay-buttons\.uno|deusPagoAmbos|medioSolo|unmedio/.test(HTML));
});

test('Mercado Pago primero para todos desde el 30-dic-2026, también en Safari y Chrome (lo eligió el dueño)', () => {
  // «muestra las dos opciones de pago, solo deja Mercado Pago primera; parece que la gente le da más confianza cuando ve
  // dos opciones de pago».
  assert.deepStrictEqual(MEDIOS_ELEGIDA, { version: 'b', fecha: '2026-12-30' });
  P.PRUEBAS.medios.elegida = MEDIOS_ELEGIDA;
  try {
    assert.strictEqual(P.configDe(P.normalizar(null, '2026-12-29')).medios.ganador, null, 'antes de ese día sigue guiada');
    const st = P.normalizar(null, '2026-12-30'), c = P.configDe(st).medios;
    assert.deepStrictEqual(c, { pesos: { b: 1 }, ganador: 'b' }, 'sin un reparto aparte para Instagram');
    P.evaluar(st, '2026-12-31', { medios: P.guiaMedios({ todos: cuentas(80, 60, 200, 100) }) });
    assert.strictEqual(P.configDe(st).medios.ganador, 'b', 'la guía ya no la mueve');
    assert.match(P.resumenDe(st, '2026-12-31', 'tienda').pruebas.find(x => x.clave === 'medios').texto, /^La eligió el dueño el 30-dic: B \(Mercado Pago primero\)\. Ahora la ven todos/);
    // Lo que juntó, cada navegador con su gente: todos juntos compararía a Instagram con Safari y no un orden con el otro.
    const con = P.normalizar(null, '2026-12-30');
    con.pruebas.medios.dias['2026-12-28'] = { a: { n: 64, correos: 0, ventas: 10, ig: { n: 12, correos: 0, ventas: 1 } }, b: { n: 170, correos: 0, ventas: 13, ig: { n: 140, correos: 0, ventas: 8 } } };
    const texto = P.resumenDe(con, '2026-12-30', 'tienda').pruebas.find(x => x.clave === 'medios').texto;
    assert.ok(!/de ser la mejor/.test(texto), 'sin la cuenta con todos juntos: ' + texto);
    assert.match(texto, /Hasta ese día, en Instagram compraron 8 de 140 personas con Mercado Pago primero y 1 de 12 con Webpay primero; en Safari o Chrome, 5 de 30 con Mercado Pago primero y 9 de 52 con Webpay primero\.$/);
  } finally { delete P.PRUEBAS.medios.elegida; }
  // Si el reparto no llega, la página también pone Mercado Pago primero, y los dos botones se ven.
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(HTML.includes("PINTAR.medios(version('medios') || 'b');"));
  assert.ok(HTML.indexOf('id="mp-btn"') < HTML.indexOf('id="wp-btn"'), 'Mercado Pago va primero en el HTML');
});

test('«$0» a la izquierda y la compra que se abre sola: cerradas por el dueño el 30-dic-2026 con la A, y el panel en personas', () => {
  // «esas cosas que no venden nada, sácalas» y «dale las 3».
  assert.deepStrictEqual(ORDEN_ELEGIDA, { version: 'a', fecha: '2026-12-30' });
  assert.deepStrictEqual(LLEVA_ELEGIDA, { version: 'a', fecha: '2026-12-30' });
  P.PRUEBAS.orden.elegida = ORDEN_ELEGIDA; P.PRUEBAS.lleva.elegida = LLEVA_ELEGIDA;
  try {
    const antes = P.configDe(P.normalizar(null, '2026-12-29'));
    assert.strictEqual(antes.orden.ganador, null); assert.strictEqual(antes.lleva.ganador, null);
    const st = P.normalizar(null, '2026-12-29');
    st.pruebas.orden.dias['2026-12-28'] = { a: { n: 568, correos: 64, ventas: 11, ig: { n: 0, correos: 0, ventas: 0 } }, b: { n: 577, correos: 61, ventas: 8, ig: { n: 0, correos: 0, ventas: 0 } } };
    st.pruebas.lleva.dias['2026-12-28'] = { a: { n: 234, correos: 20, ventas: 8, ig: { n: 0, correos: 0, ventas: 0 } }, b: { n: 204, correos: 13, ventas: 7, ig: { n: 0, correos: 0, ventas: 0 } } };
    P.evaluar(st, '2026-12-30', {});
    const c = P.configDe(st);
    assert.deepStrictEqual([c.orden, c.lleva], [{ pesos: { a: 1 }, ganador: 'a' }, { pesos: { a: 1 }, ganador: 'a' }]);
    const r = P.resumenDe(st, '2026-12-30', 'tienda').pruebas, texto = k => r.find(x => x.clave === k).texto;
    assert.ok(!/de ser la mejor/.test(texto('orden') + texto('lleva')), 'sin un % que no llegó al 95%');
    assert.match(texto('orden'), /Hasta ese día: A \(20 días primero\), compraron 11 de 568 personas y 64 abren el checkout; B \(\$0 primero\), compraron 8 de 577 y 61 abren el checkout\.$/);
    assert.match(texto('lleva'), /Hasta ese día: A \(decide\), compraron 8 de 234 personas y 20 aprietan pagar; B \(lo lleva\), compraron 7 de 204 y 13 aprietan pagar\.$/);
  } finally { delete P.PRUEBAS.orden.elegida; delete P.PRUEBAS.lleva.elegida; }
  // La página: la ganadora manda sobre la que tenía guardada; con la A no se mueven las cifras ni se abre sola la compra.
  const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(HTML.includes('if (ganador(t)) return ganador(t);'));
  assert.ok(HTML.includes("if (v === 'b' && c && c.children.length === 2) c.insertBefore(c.children[1], c.children[0]);"));
  assert.ok(HTML.includes("lleva: function (mirar) { try { var v = version('lleva'); if (v && !mirar) entrar('lleva'); return v === 'b'; }"));
});

test('el formulario: cerrado por el dueño el 31-dic-2026 con la A (todos los datos), y el panel en personas', () => {
  // «dale, deja solo la a»: le parecía que sin la dirección a la vista la gente desconfiaba.
  assert.deepStrictEqual(FORM_ELEGIDA, { version: 'a', fecha: '2026-12-31' });
  P.PRUEBAS.formulario.elegida = FORM_ELEGIDA;
  try {
    assert.strictEqual(P.configDe(P.normalizar(null, '2026-12-30')).formulario.ganador, null, 'antes de ese día seguía repartiendo');
    const st = P.normalizar(null, '2026-12-30');
    st.pruebas.formulario.dias['2026-12-29'] = { a: { n: 125, correos: 26, ventas: 13, ig: { n: 100, correos: 23, ventas: 11 } }, c: { n: 133, correos: 25, ventas: 14, ig: { n: 104, correos: 16, ventas: 7 } } };
    P.evaluar(st, '2026-12-31', {});
    assert.deepStrictEqual(P.configDe(st).formulario, { pesos: { a: 1 }, ganador: 'a' });
    const r = P.resumenDe(st, '2026-12-31', 'tienda'), f = r.pruebas.find(x => x.clave === 'formulario');
    assert.ok(!/de ser la mejor/.test(f.texto), 'sin un % que no llegó al 95%');
    assert.match(f.texto, /^La eligió el dueño el 31-dic: A \(todos los datos\)\. Ahora la ven todos/);
    assert.match(f.texto, /Hasta ese día: A \(todos los datos\), compraron 13 de 125 personas y 26 aprietan pagar; C \(nombre y correo\), compraron 14 de 133 y 25 aprietan pagar\.$/);
    const parte = r.mejorCheckout.partes.find(x => x.clave === 'formulario');
    assert.strictEqual(parte.version, 'a'); assert.strictEqual(parte.estado, 'decidida');
    assert.match(parte.detalle, /^Lo eligió el dueño el 31-dic: ahora lo ven todos\.$/);
  } finally { delete P.PRUEBAS.formulario.elegida; }
  // La página: la ganadora manda sobre la que tenía guardada, y sin reparto también parte con todos los datos.
  assert.ok(HTML.includes('if (ganador(t)) return ganador(t);'));
  assert.ok(HTML.includes("var v = conDatos ? 'a' : version('formulario') || 'a';"));
});
