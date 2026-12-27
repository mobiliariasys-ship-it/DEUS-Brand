'use strict';
// Al terminar de girar, la compra se abre sola con el premio puesto, a la mitad de la gente (el dueño, 27-dic-2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../services/ruleta-pruebas');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('la prueba «lleva» parte mitad y mitad, y decide la venta', async () => {
  const d = P.PRUEBAS.lleva, s = P.servicio({ load: async () => null, save: async () => {}, hoy: () => '2026-12-27', esperaGuardarMs: 1 });
  assert.deepStrictEqual([d.familia, d.exito, d.prefijo, Object.keys(d.versiones)], ['tienda', 'ventas', 'tl1', ['a', 'b']]);
  assert.deepStrictEqual((await s.config()).lleva, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
});

test('solo recién terminado el giro: al volver a abrir la ruleta no lo lleva', () => {
  assert.strictEqual(HTML.match(/pantallaGuardar\(true\)/g).length, 1);
  assert.strictEqual(HTML.match(/pantallaPremio\(true\)/g).length, 1);
  assert.ok(HTML.includes("var sola = recien === true && lleva(), ya = sola || lleva(true) || entrarPrueba('usar') === 'b';"));
  assert.ok(HTML.includes('if (recien === true && usar && !dos && e.codigo && !e.usado && !vencido && lleva())'), 'un premio vencido o ya usado no lo lleva');
});

test('espera 3,5 s, se detiene si la persona toca algo o cierra, y en otra pestaña no avanza', () => {
  const f = /  function llevarSolo\(card, btn, ir\) \{[\s\S]*?\n  \}\n/.exec(HTML)[0];
  const armar = () => {
    const gestos = {}, r = { ahora: 0, fue: 0, visible: 'visible', capa: {}, esta: true, tic: null };
    const btn = { innerHTML: 'Usar mi descuento', style: { setProperty() {} }, classList: { add() {}, remove() {} } };
    const card = { addEventListener: (g, fn) => { gestos[g] = fn; }, removeEventListener: g => { delete gestos[g]; } };
    const ctx = vm.createContext({ LLEVA_MS: 3500, Date: { now: () => r.ahora }, document: { get visibilityState() { return r.visible; }, contains: () => r.esta }, setInterval: fn => { r.tic = fn; return 1; }, clearInterval: () => { r.tic = null; }, get capa() { return r.capa; } });
    vm.runInContext(f + '\nthis.llevarSolo = llevarSolo;', ctx);
    ctx.llevarSolo(card, btn, () => { r.fue++; });
    return Object.assign(r, { gestos, btn, pasar: ms => { for (let i = 0; i < ms && r.tic; i += 100) { r.ahora += 100; r.tic(); } } });
  };
  const a = armar(); assert.match(a.btn.innerHTML, /Abriendo tu compra…/); a.pasar(3400); assert.strictEqual(a.fue, 0); a.pasar(200); assert.strictEqual(a.fue, 1); a.pasar(5000); assert.strictEqual(a.fue, 1, 'una sola vez');
  for (const g of ['pointerdown', 'keydown', 'focusin', 'wheel', 'touchmove']) { const b = armar(); b.pasar(1000); b.gestos[g](); b.pasar(9000); assert.deepStrictEqual([b.fue, b.btn.innerHTML], [0, 'Usar mi descuento'], g); }
  const c = armar(); c.capa = null; c.pasar(9000); assert.strictEqual(c.fue, 0, 'cerró la ruleta');
  const o = armar(); o.visible = 'hidden'; o.pasar(20000); assert.strictEqual(o.fue, 0); o.visible = 'visible'; o.pasar(3600); assert.strictEqual(o.fue, 1, 'al volver, sigue');
});

test('no se pierde el correo: si cierra la compra sin haberlo dejado, abajo le ofrece guardar su premio', () => {
  assert.ok(HTML.includes("(!!localStorage.getItem('deus-ruleta-aplicado') && !porGuardar())"));
});
