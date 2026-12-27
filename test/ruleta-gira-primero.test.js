'use strict';
// Primero gira, después su correo: la versión c de la prueba «correo» (el dueño, 27-dic-2026: «dale la 1, hagámoslo como
// sistema para ver cuál es mejor»). El servidor sortea sin pedir nada y entrega un boleto firmado; al dejar su correo,
// la persona recibe el código de ESE premio. Correos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ruleta = require('../services/ruleta');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html'), SERVER = leer('server.js');
const HORA = 3600000;

function nuevo({ azar = 0.9, datos = {}, secreto = 'clave-de-prueba' } = {}) {
  const reloj = { t: Date.parse('2026-12-27T15:00:00Z') }, suerte = { r: azar };
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, azar: () => suerte.r, secreto
  });
  return { s, reloj, suerte, datos };
}
// Con qué número sale cada premio (el mismo sorteo de siempre).
const conSuerte = id => { let a = 0; for (const p of ruleta.PREMIOS) { if (p.id === id) return a + p.prob / 2; a += p.prob; } };

test('gira sin dejar nada, con las mismas probabilidades; con su correo recibe el código de ESE premio y queda en el sorteo', async () => {
  const cuentas = {}, h = nuevo();
  for (let i = 0; i < 1000; i++) { h.suerte.r = i / 1000; const id = h.s.tirar().premio.id; cuentas[id] = (cuentas[id] || 0) + 1; }
  for (const p of ruleta.PREMIOS) assert.ok(Math.abs((cuentas[p.id] || 0) - p.prob * 1000) <= 1, p.id + ': ' + cuentas[p.id]);
  assert.deepStrictEqual(h.datos, {}, 'girar no guarda nada: todavía no es de nadie');
  h.suerte.r = conSuerte('d7000');
  const t = h.s.tirar();
  assert.deepStrictEqual([t.premio, t.hasta], [{ id: 'd7000', etiqueta: '$7.000 OFF', tipo: 'descuento', monto: 7000 }, '2026-12-28T15:00:00.000Z']);
  assert.ok(!('prob' in t.premio) && t.boleto.length <= 160);
  h.suerte.r = conSuerte('d10000'); // el sorteo ya pasó: guardar no sortea de nuevo
  h.reloj.t += 5 * 60000;
  const r = await h.s.girar('ana.prueba@gmail.com', { boleto: t.boleto, origen: 'inicio' });
  assert.deepStrictEqual([r.yaGiro, r.reenviar, r.publico.premio.id, r.publico.vence], [false, true, 'd7000', '2026-12-28T15:05:00.000Z'], '24 horas desde que lo guarda');
  assert.match(r.publico.codigo, /^DEUS7K-/);
  assert.strictEqual(r.publico.sorteo.mes, '2026-12');
  assert.strictEqual((await h.s.validar(r.publico.codigo)).ok, true);
});

test('el boleto no se puede cambiar, sirve una vez, dura 24 horas y sobrevive a un reinicio del servidor', async () => {
  const h = nuevo({ azar: conSuerte('p7') }), t = h.s.tirar(), otro = b => h.s.girar('otra.prueba@gmail.com', { boleto: b });
  const partes = t.boleto.split('.');
  for (const malo of [['d10000', ...partes.slice(1)].join('.'), [partes[0], (h.reloj.t + 9 * HORA).toString(36), ...partes.slice(2)].join('.'), partes.slice(0, 3).join('.'), t.boleto.slice(0, -1), 'x', '....'])
    await assert.rejects(() => otro(malo), e => e.codigoError === 'boleto', malo);
  await assert.rejects(() => nuevo({ secreto: 'otra-clave' }).s.girar('otra.prueba@gmail.com', { boleto: t.boleto }), e => e.codigoError === 'boleto', 'firmado con otra clave');
  // Se reinicia entre que gira y deja su correo: el boleto sigue sirviendo.
  const h2 = nuevo({ datos: h.datos });
  assert.strictEqual((await h2.s.girar('ana.prueba@gmail.com', { boleto: t.boleto })).publico.premio.id, 'p7');
  const h3 = nuevo({ datos: h.datos });
  await assert.rejects(() => h3.s.girar('otra.prueba@gmail.com', { boleto: t.boleto }), e => e.codigoError === 'boleto', 'ya lo usó otra persona');
  // Si ella misma lo manda de nuevo (se cortó la respuesta), recibe su mismo código.
  const denuevo = await h3.s.girar('ana.prueba@gmail.com', { boleto: t.boleto });
  assert.deepStrictEqual([denuevo.yaGiro, denuevo.publico.premio.id], [true, 'p7']);
  const v = nuevo({ azar: conSuerte('p7') }), tv = v.s.tirar();
  v.reloj.t += 24 * HORA + 1;
  await assert.rejects(() => v.s.girar('ana.prueba@gmail.com', { boleto: tv.boleto }), /Gira de nuevo/);
});

test('si ese correo ya tenía un premio vigente, queda con el que más descuenta; si ya compró con él, no hay otro', async () => {
  const h = nuevo({ azar: conSuerte('p7') });
  const antes = (await h.s.girar('ana.prueba@gmail.com')).publico;
  h.reloj.t += 20 * HORA; h.suerte.r = conSuerte('d10000');
  const mejor = await h.s.girar('ana.prueba@gmail.com', { boleto: h.s.tirar().boleto });
  assert.deepStrictEqual([mejor.yaGiro, mejor.publico.mejoro, mejor.publico.premio.id, mejor.publico.codigo === antes.codigo, mejor.reenviar], [true, true, 'd10000', true, true], 'su mismo código, ahora de $10.000');
  assert.strictEqual(mejor.publico.vence, new Date(h.reloj.t + 24 * HORA).toISOString());
  h.suerte.r = conSuerte('d3000'); h.reloj.t += 60000;
  const peor = await h.s.girar('ana.prueba@gmail.com', { boleto: h.s.tirar().boleto });
  assert.deepStrictEqual([peor.publico.premio.id, 'mejoro' in peor.publico], ['d10000', false], 'no pierde el bueno');
  await h.s.marcarUsado(antes.codigo, 'orden-1');
  h.suerte.r = conSuerte('d10000');
  const usado = await h.s.girar('ana.prueba@gmail.com', { boleto: h.s.tirar().boleto });
  assert.deepStrictEqual([usado.publico.usado, 'codigo' in usado.publico, usado.reenviar], [true, false, false]);
  // Sin boleto, todo como siempre.
  assert.strictEqual((await h.s.girar('luis.prueba@gmail.com')).publico.premio.id, 'd10000');
});

test('servidor: la ruta tiene su freno y el error del boleto va marcado para que la página gire de nuevo', () => {
  const i = SERVER.indexOf("app.post('/ruleta/tirar'"), f = SERVER.slice(i, SERVER.indexOf('\n});', i));
  assert.ok(i > 0 && f.includes("if (tiroIp.lleno(ip) || tiroTodos.lleno('todos')) return res.status(429)"));
  assert.ok(f.includes('res.json(ruleta_.servicio().tirar());'));
  assert.ok(SERVER.includes("...(e.codigoError === 'boleto' ? { tipo: 'boleto' } : {})"));
});

test('la página: gira sin correo, guarda lo que salió y, si se corta la conexión, lo dice en español', () => {
  const g = HTML.slice(HTML.indexOf('  function girarPrimero() {'), HTML.indexOf('  // Ya sabe lo que ganó'));
  assert.ok(g.includes("fetch(base + '/ruleta/tirar'"));
  assert.ok(g.includes("guardar({ estado: 'gano', premio: d.premio, boleto: d.boleto, hasta: d.hasta, cerro: Date.now() });"));
  assert.ok(g.includes('pantallaInicio(false, true, true);'), 'si no se pudo, le pide el correo antes y gira igual');
  assert.ok(!/ruleta-giro/.test(g), 'girar no es dejar el correo: no suma a los correos');
  const f = HTML.slice(HTML.indexOf('  function intentarGiro() {'), HTML.indexOf('  // Una de las dos opciones cuando lanzó dos veces'));
  assert.ok(f.includes('boleto: guardando ? gano.boleto : undefined'));
  assert.ok(f.includes('err.textContent = e && e.nuestro ? e.message : guardando ?'), 'nunca el mensaje en inglés del navegador');
  assert.ok(f.includes("if (guardando && e && e.tipo === 'boleto') {"));
  assert.ok(f.includes('anotarCorreo(d, correo);') && HTML.includes('delete e.boleto; delete e.hasta;'));
});

test('gira sola: con «Participar» y la pestaña dorada en la versión C, siempre en la D, y nunca donde se pide el correo antes (el dueño, 27-dic-2026)', () => {
  const f = /function girarSola\(ms\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.match(f, /if \(!btn \|\| btn\.form\) return;/, 'en la a y la b el botón es del formulario del correo: no gira sola');
  assert.match(f, /if \(capa && document\.getElementById\('rl-btn'\) === btn && !btn\.disabled\) girarPrimero\(\);/, 'si la cerró o ya pinchó, no gira otra vez');
  assert.ok(HTML.includes("var sola = despues && !sinPrueba && (suya === 'd' || origenRuleta === 'abajo' || origenRuleta === 'pestana');"));
  assert.ok(HTML.includes("if (sola) girarSola(card.classList.contains('estreno') && !quieto ? 1500 : 650);"), 'espera a que se prenda el neón');
  assert.strictEqual(HTML.match(/girarSola\(/g).length, 2, 'un solo lugar la llama');
});
