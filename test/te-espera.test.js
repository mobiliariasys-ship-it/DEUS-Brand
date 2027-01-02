'use strict';
// «Tu DEUS Band negra te espera» (idea 3 aprobada por el dueño, 27-dic-2026): quien abrió la compra, no pagó y vuelve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../services/ruleta-pruebas');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');
const MIN = 60000, DIA = 24 * 60 * MIN;

function barra({ guardado, version = 'b', x = 0, agotados = {}, premio = null }) {
  const ls = guardado ? { 'deus-te-espera': JSON.stringify(guardado) } : {}, entradas = [];
  if (x) ls['deus-ruleta-abajo-x'] = String(x);
  const i = HTML.indexOf("  var CLAVE_ESPERA = 'deus-te-espera'"), j = HTML.indexOf('  // Giró y no guardó su premio (versión c): la barra dice', i);
  assert.ok(i > 0 && j > i);
  const el = {}, q = s => (el[s] = el[s] || {});
  const ctx = vm.createContext({
    localStorage: { getItem: k => (k in ls ? ls[k] : null) }, CLAVE_ABAJO_X: 'deus-ruleta-abajo-x', ABAJO_PAUSA_MS: DIA, JSON, Date, Number, Math, parseInt,
    window: { deusTienda: { vuelve: () => { entradas.push(1); return version; } } }, bandThumbs: { negra: 'n.webp', gris: 'g.webp', rosada: 'r.webp' }, AGOTADOS: agotados,
    COLOR_PLURAL: { negra: 'negras', gris: 'grises', rosada: 'rosadas' }, precio: () => 68990, premioEnPagina: n => premio && { ahora: 68990 * n - premio }, clp: n => '$' + n, esc: s => s,
    abajo: { a: {}, getAttribute(k) { return this.a[k]; }, setAttribute(k, v) { this.a[k] = v; }, classList: { add() {}, remove() {} }, querySelector: q },
  });
  vm.runInContext(HTML.slice(i, j) + '\nllegoEn -= 5000;', ctx);
  return { ls, el, entradas, ctx, sale: () => vm.runInContext('!!porEsperar()', ctx), dice: () => { vm.runInContext('textoEspera(espera)', ctx); return [el['.rl-abajo-t b'].innerHTML.replace(/<[^>]+>/g, ''), el['.rl-abajo-t small'].innerHTML.replace(/<[^>]+>/g, ''), el['.rl-abajo-foto img'].src]; } };
}
const hace = (ms, p = { cantidad: 1, colores: ['negra'] }, s = 0) => ({ t: Date.now() - ms, s, p });

test('le sale a quien abrió la compra, no fue a pagar y vuelve de 3 minutos a 7 días después', () => {
  assert.strictEqual(barra({ premio: 7000, guardado: hace(DIA) }).sale(), true);
  for (const [por, g] of Object.entries({ 'nunca abrió la compra': null, 'recién la cerró': hace(MIN), 'hace más de una semana': hace(8 * DIA), 'fue a pagar: puede que ya haya comprado': hace(DIA, undefined, 1), 'dato roto': { t: 'x' }, 'color que no existe': hace(DIA, { cantidad: 1, colores: ['verde'] }) })) {
    const b = barra({ premio: 7000, guardado: g }); assert.strictEqual(b.sale(), false, por); assert.strictEqual(b.entradas.length, 0, por + ': tampoco entra a la prueba');
  }
  assert.strictEqual(barra({ premio: 7000, guardado: hace(DIA), agotados: { negra: true } }).sale(), false, 'agotada: no se le ofrece');
  assert.strictEqual(barra({ premio: 7000, guardado: hace(DIA), x: Date.now() - MIN }).sale(), false, 'la cerró con la ✕ hace menos de un día');
});

test('la mitad no lo ve, y entra a la prueba una sola vez', () => {
  const a = barra({ premio: 7000, guardado: hace(DIA), version: 'a' }); a.sale(); assert.strictEqual(a.sale(), false); assert.strictEqual(a.entradas.length, 1);
  assert.strictEqual(barra({ premio: 7000, guardado: hace(DIA), version: null }).sale(), false, 'sin reparto, la tienda de siempre');
  const b = barra({ premio: 7000, guardado: hace(DIA) }); b.sale(); delete b.ls['deus-te-espera']; assert.strictEqual(b.sale(), false, 'compró en otra pestaña');
});

test('solo a quien ya giró y tiene su descuento puesto; al resto le toca «Gana una DEUS Band»', () => {
  const b = barra({ guardado: hace(DIA) });
  assert.strictEqual(b.sale(), false); assert.strictEqual(b.entradas.length, 0, 'tampoco entra a la prueba');
  assert.strictEqual(barra({ guardado: hace(DIA), premio: 7000 }).sale(), true);
});

test('dice su color, su cantidad y lo que va a pagar, con su premio si tiene', () => {
  assert.deepStrictEqual(barra({ guardado: hace(DIA) }).dice(), ['Tu DEUS Band negra te espera', '$68990 · envío gratis', 'n.webp']);
  assert.deepStrictEqual(barra({ guardado: hace(DIA, { cantidad: 1, colores: ['rosada'] }), premio: 7000 }).dice(), ['Tu DEUS Band rosada te espera', 'Con tu premio: $61990', 'r.webp']);
  assert.deepStrictEqual(barra({ guardado: hace(DIA, { cantidad: 2, colores: ['gris', 'gris'] }) }).dice().slice(0, 2), ['Tus 2 DEUS Band grises te esperan', '$137980 · envío gratis']);
  assert.strictEqual(barra({ guardado: hace(DIA, { cantidad: 2, colores: ['gris', 'negra'] }) }).dice()[0], 'Tus 2 DEUS Band te esperan');
});

test('«Comprar» rearma su compra; se guarda solo color y cantidad, y se borra al comprar', () => {
  assert.ok(HTML.includes("if (typeof reponerPedido === 'function') reponerPedido(espera.p);"));
  const r = /function recordarCompra\(salio\) \{[\s\S]*?\n        \}/.exec(HTML)[0];
  assert.ok(r.includes('if (checkoutTapones || checkoutSoloCorreas) return;'), 'solo la banda');
  assert.ok(r.includes('p: { cantidad: checkoutQty, colores: checkoutColores.slice(0, checkoutQty) }') && !/email|nombre|fono|rut/i.test(r), 'ningún dato de la persona');
  assert.match(HTML, /function marcarSalidaPago\(medio, orden\) \{\n\s+recordarCompra\(true\);/);
  assert.match(leer('success.html'), /removeItem\('deus-te-espera'\)/);
  assert.ok(HTML.includes('if (Date.now() - llegoEn < ESPERA_ENTRA_MS && valeEspera()) return;'), 'no alcanza a verse el del sorteo antes');
  assert.ok(HTML.includes("evento(abajo.classList.contains('espera') ? 'espera-x' : 'ruleta-abajo-x');"));
});

test('la prueba «vuelve» decide con ventas y su paso es volver a abrir la compra', () => {
  const d = P.PRUEBAS.vuelve;
  assert.deepStrictEqual([d.familia, d.exito, d.prefijo, d.paso, Object.keys(d.versiones)], ['tienda', 'ventas', 'te1', 'vuelven a abrir la compra', ['a', 'b']]);
  assert.deepStrictEqual(P.leerEvento('accion:te1-b-giro-ig'), { prueba: 'vuelve', version: 'b', que: 'giro', ig: true });
  assert.ok(HTML.includes("['orden', 'pildora', 'resenas', 'vuelve'].forEach(paso);"));
});

// El dueño la sacó el 30-dic-2026 («saca eso de tu DEUS Band color negra te espera, no está funcionando o sí?»).
test('desde el 30-dic-2026 nadie ve «te espera» (la sacó el dueño) y el panel lo cuenta en personas, sin un % con tan pocos', () => {
  assert.deepStrictEqual(P.PRUEBAS.vuelve.elegida, { version: 'a', fecha: '2026-12-30' });
  assert.strictEqual(P.configDe(P.normalizar(null, '2026-12-29')).vuelve.ganador, null, 'antes de ese día seguía la prueba');
  const st = P.normalizar(null, '2026-12-29');
  st.pruebas.vuelve.dias['2026-12-28'] = { a: { n: 13, correos: 4, ventas: 1, ig: { n: 9, correos: 3, ventas: 1 } }, b: { n: 15, correos: 6, ventas: 0, ig: { n: 11, correos: 5, ventas: 0 } } };
  P.evaluar(st, '2026-12-30', {});
  assert.strictEqual(P.configDe(st).vuelve.ganador, 'a', 'la ven todos, también quien tenía la b');
  const r = P.resumenDe(st, '2026-12-30', 'tienda').pruebas.find(x => x.clave === 'vuelve');
  assert.ok(!/de ser la mejor/.test(r.texto), r.texto);
  assert.match(r.texto, /^La eligió el dueño el 30-dic: A \(sin aviso\)\. Ahora la ven todos \(Sin aviso \(como estaba\)\)\. Hasta ese día: A \(sin aviso\), compraron 1 de 13 personas y 4 vuelven a abrir la compra; B \(te espera\), compraron 0 de 15 y 6 vuelven a abrir la compra\.$/);
  // La página: la ganadora manda sobre la versión que ya tenía guardada, y sin reparto tampoco sale.
  assert.ok(/if \(ganador\(t\)\) return ganador\(t\);\n(?: *\/\/.*\n)* *if \(!conf\) return PRUEBAS_T\[t\]\.g \|\| null;\n *var x = leer\(\); if \(valida\(t, x\.v\[t\]\)\) return x\.v\[t\];/.test(HTML),
    'la ganadora primero; sin reparto, nada guardado (1-ene-2027)');
  assert.ok(HTML.includes("versionEspera = (window.deusTienda && window.deusTienda.vuelve && window.deusTienda.vuelve()) || 'a';"));
});
