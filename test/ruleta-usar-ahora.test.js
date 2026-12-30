'use strict';
// Las dos ideas que aprobó el dueño el 27-dic-2026 («dale la 1 con una versión de testeo y la 2 también»): la versión que
// gira sola apenas se abre, y «Usarlo ahora» para quien ganó sin dejar su correo. Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ruleta = require('../services/ruleta');
const RP = require('../services/ruleta-pruebas');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html'), SERVER = leer('server.js');
const HORA = 3600000;

function nuevo({ azar = 0.9, datos = {} } = {}) {
  const reloj = { t: Date.parse('2026-12-27T15:00:00Z') }, suerte = { r: azar };
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, azar: () => suerte.r, secreto: 'clave-de-prueba'
  });
  return { s, reloj, suerte, datos };
}
const conSuerte = id => { let a = 0; for (const p of ruleta.PREMIOS) { if (p.id === id) return a + p.prob / 2; a += p.prob; } };
const ganar = async (h, id) => { h.suerte.r = conSuerte(id); const t = h.s.tirar(); return { t, u: await h.s.usarBoleto(t.boleto, { origen: 'inicio' }) }; };

test('«Usarlo ahora»: el boleto da un solo código, del premio que ganó, que dura lo que le quedaba', async () => {
  const h = nuevo(), { t, u } = await ganar(h, 'd7000');
  assert.match(u.codigo, /^DEUS7K-/);
  assert.deepStrictEqual([u.premio.id, u.vence], ['d7000', t.hasta]);
  assert.strictEqual((await h.s.usarBoleto(t.boleto)).codigo, u.codigo, 'dos clics, o volver más tarde: el mismo');
  assert.strictEqual((await nuevo({ datos: h.datos }).s.usarBoleto(t.boleto)).codigo, u.codigo, 'también si se reinicia el servidor');
  await assert.rejects(() => h.s.usarBoleto('d10000.' + t.boleto.split('.').slice(1).join('.')), e => e.codigoError === 'boleto', 'no se puede cambiar por uno mejor');
  await assert.rejects(() => h.s.usarBoleto(''), e => e.codigoError === 'boleto');
  h.reloj.t += 24 * HORA + 1;
  await assert.rejects(() => h.s.usarBoleto(t.boleto), e => e.codigoError === 'boleto');
  assert.strictEqual((await h.s.validar(u.codigo)).error, 'vencido');
});

test('paga con cualquier correo o sin ninguno, reintenta sin trabarse, y sirve una sola vez', async () => {
  const h = nuevo(), { t, u } = await ganar(h, 'd7000'), cobro = c => h.s.premioParaCobro(u.codigo, '', { cliente: c });
  assert.strictEqual((await cobro('')).monto, 7000, 'solo con su teléfono');
  assert.strictEqual((await cobro('ana.prueba@gmail.com')).monto, 7000, 'reintenta con correo: no dice «reservado»');
  await h.s.girar('ana.prueba@gmial.com', { boleto: t.boleto, enCompra: true });
  assert.strictEqual((await cobro('ana.prueba@gmail.com')).monto, 7000, 'lo había escrito mal: no se cae el pago');
  assert.strictEqual(await h.s.marcarUsado(u.codigo, 'ORD-1', { descuento: 7000, unidades: 1 }), true);
  await assert.rejects(() => cobro('ana.prueba@gmail.com'), e => e.codigoError === 'usado');
  await assert.rejects(() => h.s.usarBoleto(t.boleto), e => e.codigoError === 'boleto', 'con el mismo boleto no sale otro');
  // El código de alguien que lo ganó con su correo sigue sirviendo solo con ese correo.
  h.suerte.r = conSuerte('p7');
  const otro = (await h.s.girar('beto.prueba@gmail.com')).publico.codigo;
  await assert.rejects(() => h.s.premioParaCobro(otro, '', { cliente: 'ana.prueba@gmail.com' }), e => e.codigoError === 'otro-correo');
});

test('si escribe su correo en la compra, el código pasa a ser suyo, sin correo en medio del pago y con recordatorio si no compra', async () => {
  const h = nuevo(), { t, u } = await ganar(h, 'd7000');
  assert.deepStrictEqual((await h.s.lista()).length, 0, 'sin correo no cuenta como correo juntado');
  assert.deepStrictEqual((await h.s.resumen()).sinCorreo, { usaron: 1, compraron: 0 });
  assert.strictEqual((await h.s.resumen()).giros, 0);
  const r = await h.s.girar('ana.prueba@gmail.com', { boleto: t.boleto, enCompra: true });
  assert.deepStrictEqual([r.yaGiro, r.reenviar, r.publico.codigo, r.publico.sorteo.mes], [false, false, u.codigo, '2026-12']);
  assert.deepStrictEqual((await h.s.lista()).map(x => [x.email, x.codigo, x.origen]), [['ana.prueba@gmail.com', u.codigo, 'inicio']]);
  // Lo corrige: queda el bueno, y el otro no recibe nada.
  const c = await h.s.girar('ana.pruebas@gmail.com', { boleto: t.boleto, enCompra: true });
  assert.deepStrictEqual([c.publico.codigo, (await h.s.lista()).map(x => x.email)], [u.codigo, ['ana.pruebas@gmail.com']]);
  h.reloj.t += 20 * HORA;
  assert.deepStrictEqual([...new Set((await h.s.pendientesRecordatorio()).map(x => x.email))], ['ana.pruebas@gmail.com']);
});

test('si lo guarda después en la ruleta, le llega su código por correo; y si ese correo ya tenía un premio, manda el mejor', async () => {
  const h = nuevo(), { t, u } = await ganar(h, 'd7000');
  const r = await h.s.girar('ana.prueba@gmail.com', { boleto: t.boleto });
  assert.deepStrictEqual([r.reenviar, r.paraCorreo.codigo, r.paraCorreo.email], [true, u.codigo, 'ana.prueba@gmail.com']);
  // Beto ya tenía $3.000: en la compra sigue con los $7.000 que está usando y su premio de antes no cambia.
  h.suerte.r = conSuerte('d3000');
  const antes = (await h.s.girar('beto.prueba@gmail.com')).publico.codigo, g = await ganar(h, 'd7000');
  const b = await h.s.girar('beto.prueba@gmail.com', { boleto: g.t.boleto, enCompra: true });
  assert.deepStrictEqual([b.yaGiro, b.publico.codigo, b.publico.premio.id], [true, antes, 'd3000']);
  assert.strictEqual((await h.s.premioParaCobro(g.u.codigo, '', { cliente: 'beto.prueba@gmail.com' })).monto, 7000);
  // Guardándolo en la ruleta, su premio sube a los $7.000.
  const m = await h.s.girar('beto.prueba@gmail.com', { boleto: g.t.boleto });
  assert.deepStrictEqual([m.publico.mejoro, m.publico.codigo, m.publico.premio.id], [true, antes, 'd7000']);
});

test('servidor: la ruta va con límite por conexión y solo acepta un boleto firmado', () => {
  const f = /app\.post\('\/ruleta\/usar'[\s\S]*?\n\}\);/.exec(SERVER)[0];
  assert.ok(f.includes('giroPedidoIp.lleno(ip) || giroNuevoTodos.lleno') && f.includes('usarBoleto(txt(req.body && req.body.boleto, 160)'));
  assert.ok(SERVER.includes('enCompra: !!(boleto && req.body.enCompra)'));
});

test('las pruebas: «Usarlo ahora» cuenta cuántos abren la compra y cuántos dejan su correo (la D, que giraba sola, se sacó el 30-dic-2026)', async () => {
  const s = RP.servicio({ load: async () => null, save: async () => {}, hoy: () => '2026-12-27', esperaGuardarMs: 1 });
  for (const e of ['rpc-d', 'rpc-d', 'rpc-d-tira', 'rpc-d-tira', 'rpc-d-giro', 'rpu-b', 'rpu-b', 'rpu-b-giro', 'rpu-b-tira', 'rpu-a', 'rpu-a-tira']) await s.anotarEvento('accion:' + e, false);
  const p = Object.fromEntries((await s.resumen()).pruebas.map(x => [x.clave, x])), v = (k, x) => p[k].versiones.find(y => y.version === x);
  assert.deepStrictEqual(p.correo.versiones.map(y => y.version), ['a', 'b'], 'lo de la D se bota');
  assert.deepStrictEqual([v('usar', 'b').n, v('usar', 'b').correos, v('usar', 'b').dejaron, v('usar', 'a').dejaron, v('usar', 'a').giraron], [2, 1, 1, 1, undefined]);
  assert.deepStrictEqual([p.usar.paso, p.usar.unidad, p.usar.versiones.length], ['abrieron la compra con su premio', 'de 100', 2]);
  await s.guardarYa();
});

test('tienda: «Usarlo ahora» sale solo en su versión, «Guardar mi premio» sigue primero, y el correo de la compra no frena nada', () => {
  const g = HTML.slice(HTML.indexOf('  function pantallaGuardar(recien) {'), HTML.indexOf('  // «Usarlo ahora» (idea 2'));
  assert.ok(g.includes("lleva(true) || entrarPrueba('usar') === 'b';"));
  assert.ok(g.indexOf('Guardar mi premio</button></form>') < g.indexOf('id="rl-ya"') && g.indexOf('id="rl-ya"') < g.indexOf('id="rl-no"'));
  const u = /  function usarAhora\(sola\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.ok(u.includes("fetch(base + '/ruleta/usar'") && u.includes('alCheckout(x, d.codigo, d.color);'));
  const c = /window\.deusCorreoCompra = function[\s\S]*?\n  \};/.exec(HTML)[0];
  assert.ok(c.includes('enCompra: true') && c.includes('if (!d || d.codigo !== e.codigo) return;'));
  assert.ok(HTML.includes('if (window.deusCorreoCompra) window.deusCorreoCompra(e);') && HTML.includes('if (window.deusUsoPremio) window.deusUsoPremio();'));
  assert.match(leer('success.html'), /ru\.estado === 'gano' && ru\.codigo\) \{ ru\.estado = 'giro'; ru\.usado = true;/);
});
