'use strict';
// La tienda aprende (pedido del dueño, 26-dic-2026): pruebas de la página que deciden con ventas de
// bandas. El motor está en services/ruleta-pruebas.js y la página en PRUEBAS_T de index.html.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../services/ruleta-pruebas');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html'), ADMIN = leer('admin.html'), SERVER = leer('server.js');
const TIENDA = Object.keys(P.PRUEBAS).filter(k => P.familiaDe(k) === 'tienda');
const dia = n => new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10);
const plano = x => JSON.parse(JSON.stringify(x));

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
  st.pruebas.mensaje.dias[dia(0)] = { a: { n: 2000, correos: 200, ventas: 9 }, b: { n: 2000, correos: 400, ventas: 9 } };
  for (let i = 1; i <= 3; i++) P.evaluar(st, dia(i));
  assert.strictEqual(st.pruebas.mensaje.ganador.version, 'b');
  assert.deepStrictEqual(P.resumenDe(st, dia(3)).pruebas.map(x => x.clave), ['momento', 'mensaje']);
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
  await s.anotarEvento('accion:tu1-b', false);
  await s.anotarEvento('accion:to1-a', false);
  await s.anotarEvento('accion:to1-a', true); // el dueño no cuenta
  const acc = ['accion:tu1-b-cli', 'accion:to1-a-cli', 'co:4pago'];
  await s.anotarVenta(acc, 'o1', false);
  await s.anotarVenta(acc, 'o1', false);
  const r = Object.fromEntries((await s.resumen('tienda')).pruebas.map(x => [x.clave, x.versiones]));
  assert.deepStrictEqual([r.usuarios[1].n, r.usuarios[1].ventas, r.orden[0].n, r.orden[0].ventas], [1, 1, 1, 1]);
  await s.guardarYa();
});

// ── La página ──
function pagina({ conf = null, url = '', ua = 'iPhone', nombre = '', ls = {}, ss = {} } = {}) {
  const i = HTML.indexOf("(function () {\n  var CLAVE = 'deus-tienda-prueba';"), j = HTML.indexOf('\n})();\n', i);
  assert.ok(i > 0 && j > i, 'falta el bloque de las pruebas de la tienda');
  const enviados = [], movido = [], relojes = [];
  let ojo = null, escribe = null, garantia = false;
  const bat = { id: 'bat' }, cero = { id: 'cero' }, join = { id: 'usuarios' };
  const specs = { children: [bat, cero], insertBefore: (x, y) => { specs.children = [x, y]; }, parentNode: { insertBefore: (x, y) => movido.push(x.id + ' sobre ' + (y === specs ? 'las cifras' : '?')) } };
  const campo = { value: nombre, oir: null, addEventListener: (e, f) => { campo.oir = f; } };
  const els = { specs, 'co-nombre': campo, 'checkout-overlay': { addEventListener: (e, f) => { escribe = f; } } };
  const botones = { insertAdjacentHTML: (d, h) => { garantia = d === 'beforebegin' && h.includes('10 días para probarla'); } };
  const almacen = o => ({ getItem: k => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: k => { delete o[k]; } });
  const window = { deusEvento: e => enviados.push(e), IntersectionObserver: function (f) { ojo = f; this.observe = this.disconnect = () => {}; } };
  if (conf) window.deusPruebas = { then: f => { f(conf); return { catch: () => {} }; } };
  const ctx = vm.createContext({
    window, IntersectionObserver: window.IntersectionObserver, URLSearchParams, location: { search: url }, navigator: { userAgent: ua },
    localStorage: almacen(ls), sessionStorage: almacen(ss),
    document: { getElementById: id => els[id] || null, createElement: () => ({ style: {}, setAttribute() {} }),
      querySelector: q => (q === '.join-line' ? join : q === '.buybox' ? { insertAdjacentElement() {} } : q === '#checkout-overlay .pay-buttons' ? botones : q === '.tp-cierre' && garantia ? {} : null) },
    setTimeout: f => { relojes.push(f); },
  });
  vm.runInContext(HTML.slice(i, j + 6), ctx);
  return {
    enviados, movido, ls, ss, campo, orden: () => specs.children.map(x => x.id),
    pasan2s: () => relojes.forEach(f => f()),
    baja: () => ojo && ojo([{ isIntersecting: true, boundingClientRect: { top: 500 } }]),
    todaviaNo: () => ojo([{ isIntersecting: false, boundingClientRect: { top: 900 } }]),
    checkout: b => window.deusTienda.checkout(b), paga: () => window.deusTienda.pagar(), garantia: () => garantia,
    escribe: (id, sola) => escribe({ isTrusted: !sola, target: { id } }),
    marcas: () => Object.keys(ss).filter(k => k.endsWith('-cli')).map(k => k.slice(15, -4)).sort(),
  };
}
const reparto = v => Object.fromEntries(TIENDA.map(k => [k, { pesos: { [v[k] || 'a']: 1 }, ganador: null }]));

test('la página y el servidor conocen las mismas pruebas y versiones', () => {
  const m = HTML.match(/var PRUEBAS_T = (\{.*\});/);
  const servidor = {};
  for (const k of TIENDA) servidor[k] = { p: P.PRUEBAS[k].prefijo, v: Object.keys(P.PRUEBAS[k].versiones) };
  assert.deepStrictEqual(plano(vm.runInNewContext('(' + m[1] + ')')), servidor);
  const prefijos = Object.values(P.PRUEBAS).map(x => x.prefijo);
  assert.strictEqual(new Set(prefijos).size, prefijos.length, 'sin prefijos repetidos');
});

test('cada persona entra una vez a cada prueba, cuando llega a lo que cambia, y siempre ve lo mismo', () => {
  const p = pagina({ conf: reparto({ orden: 'b', usuarios: 'b' }) });
  assert.deepStrictEqual([p.orden(), p.movido], [['cero', 'bat'], ['usuarios sobre las cifras']]);
  p.todaviaNo(); assert.deepStrictEqual(p.enviados, [], 'todavía no baja hasta ahí');
  p.baja(); assert.deepStrictEqual(p.enviados, ['accion:to1-b', 'accion:tu1-b']);
  p.checkout(true); p.checkout(true);
  assert.deepStrictEqual(p.enviados.slice(2), ['accion:to1-b-giro', 'accion:tu1-b-giro'], 'abrir el checkout cuenta una vez');
  assert.deepStrictEqual(p.marcas(), ['to1-b', 'tu1-b']);
  // Otra visita, con otro reparto: ve las mismas, no vuelve a entrar y su compra sigue contando.
  const q = pagina({ conf: reparto({}), ls: p.ls });
  assert.deepStrictEqual([q.orden(), q.movido, q.marcas()], [['cero', 'bat'], ['usuarios sobre las cifras'], ['to1-b', 'tu1-b']]);
  q.baja(); assert.deepStrictEqual(q.enviados, []);
});

test('una compra de solo correas no cuenta como venta de banda (pedido del dueño)', () => {
  const p = pagina({ conf: reparto({ orden: 'b' }) });
  p.baja(); assert.deepStrictEqual(p.marcas(), ['to1-b', 'tu1-a']);
  p.checkout(false); assert.deepStrictEqual(p.marcas(), [], 'con el checkout de correas, su compra no suma');
  p.checkout(true); assert.deepStrictEqual(p.marcas(), ['to1-b', 'tu1-a'], 'si al final compra la banda, sí');
  assert.match(HTML, /window\.deusTienda\.checkout\(!checkoutTapones && !checkoutSoloCorreas\) === 'b'/);
});

test('la del checkout corre solo en Android y con el nombre vacío', () => {
  const conf = reparto({ datos: 'b' });
  const iphone = pagina({ conf }); assert.strictEqual(iphone.checkout(true), 'a');
  assert.deepStrictEqual(iphone.enviados, [], 'en iPhone las dos versiones serían iguales');
  const lleno = pagina({ conf, ua: 'Android', nombre: 'x' }); assert.strictEqual(lleno.checkout(true), 'a');
  assert.deepStrictEqual(lleno.enviados, [], 'con los datos escritos no se abre el teclado');
  const android = pagina({ conf, ua: 'Mozilla/5.0 (Linux; Android 15)' }); assert.strictEqual(android.checkout(true), 'b');
  android.campo.oir(); android.campo.oir();
  assert.deepStrictEqual(android.enviados, ['accion:td1-b', 'accion:td1-b-giro']);
});

test('la garantía sobre los botones: entra quien empieza a escribir, y recién ahí aparece', () => {
  const p = pagina({ conf: reparto({ cierre: 'b' }) });
  p.checkout(true); assert.deepStrictEqual([p.garantia(), p.enviados], [false, []]);
  p.escribe('co-email', true); assert.deepStrictEqual([p.garantia(), p.enviados], [false, []], 'el correo que deja puesto la ruleta no cuenta');
  p.escribe('rlc-in'); assert.deepStrictEqual(p.enviados, [], 'el código tampoco es un dato');
  p.escribe('co-nombre'); p.escribe('co-fono');
  assert.deepStrictEqual([p.garantia(), p.enviados, p.marcas()], [true, ['accion:tp1-b'], ['tp1-b']]);
  p.paga(); p.paga(); assert.deepStrictEqual(p.enviados.slice(1), ['accion:tp1-b-giro']);
  // Si vuelve otro día, la ve desde que abre el checkout; en la versión de antes, nunca.
  const q = pagina({ conf: reparto({}), ls: p.ls }); q.checkout(true); assert.strictEqual(q.garantia(), true);
  const a = pagina({ conf: reparto({}) }); a.checkout(true); a.escribe('co-nombre');
  assert.deepStrictEqual([a.garantia(), a.enviados], [false, ['accion:tp1-a']]);
  // Con solo correas en el checkout no corre.
  const c = pagina({ conf: reparto({ cierre: 'b' }) }); c.checkout(false); c.escribe('co-nombre'); assert.deepStrictEqual(c.enviados, []);
});

test('con ganadora la ven todos sin contar; sin reparto a tiempo, la página de siempre', () => {
  const conf = reparto({}); conf.orden = { pesos: { b: 1 }, ganador: 'b' };
  const p = pagina({ conf }); p.baja();
  assert.deepStrictEqual([p.orden(), p.enviados, p.marcas()], [['cero', 'bat'], ['accion:tu1-a'], ['tu1-a']]);
  const s = pagina({}); s.pasan2s(); s.baja(); s.checkout(true);
  assert.deepStrictEqual([s.orden(), s.movido, s.enviados, s.marcas(), s.ls], [['bat', 'cero'], [], [], [], {}]);
});

test('/?tienda=… muestra una versión sin contarla', () => {
  const p = pagina({ conf: reparto({}), url: '?tienda=orden:b,nada:x' });
  assert.deepStrictEqual([p.orden(), p.movido], [['cero', 'bat'], []]);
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
  assert.match(ADMIN, /pintarRuletaAprende\(ruleta\.pruebasTienda, \{ id: 'ti-aprende'/);
});
