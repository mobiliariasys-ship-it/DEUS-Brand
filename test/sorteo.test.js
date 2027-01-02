'use strict';
// Sorteo mensual de una DEUS Band (desde el 1-dic-2026): cada correo que se
// deja en la ruleta participa en el sorteo de su mes, y el dueño sortea desde
// el panel cuando el mes terminó. Estos tests cuidan lo que pidió el dueño:
// que nadie la pueda "sacar traposamente" (no sale en el giro, una
// participación por persona, nunca antes de que termine el mes, un doble clic
// no cambia al ganador) y que la página prometa lo mismo que hace el servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ruleta = require('../services/ruleta');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const DIA = 24 * 60 * 60 * 1000;

// Almacenamiento en memoria, reloj controlable y ganador elegible.
function servicio(opciones = {}) {
  const datos = {};
  let t = Date.parse(opciones.desde || '2026-12-10T15:00:00Z');
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => t,
    elegir: opciones.elegir || (() => 0),
  });
  return { s, datos, avanzar: ms => { t += ms; }, ir: iso => { t = Date.parse(iso); } };
}

test('el mes del sorteo cambia a medianoche de Chile, no de Londres', () => {
  // Diciembre en Chile es UTC-3: el 1-dic empieza a las 03:00 UTC.
  assert.strictEqual(ruleta.mesChile(Date.parse('2026-12-01T02:59:00Z')), '2026-11');
  assert.strictEqual(ruleta.mesChile(Date.parse('2026-12-01T03:00:00Z')), '2026-12');
  assert.strictEqual(ruleta.nombreMes('2026-12'), 'diciembre');
  assert.strictEqual(ruleta.nombreMes('2027-01'), 'enero');
});

test('la banda NO es un gajo de la ruleta: el giro nunca la puede dar', () => {
  assert.ok(!ruleta.PREMIOS.some(p => /band/i.test(p.etiqueta) || p.tipo === 'banda'));
  const html = leer('index.html');
  const gajos = html.slice(html.indexOf('var GAJOS = ['), html.indexOf('];', html.indexOf('var GAJOS = [')));
  assert.ok(!/band/i.test(gajos), 'la ruleta dibuja un gajo de banda');
});

test('girar anota al correo en el sorteo de su mes y lo dice en la respuesta', async () => {
  const { s, datos } = servicio();
  const r = await s.girar('camila@gmail.com', { huella: 'abc' });
  assert.deepStrictEqual(r.publico.sorteo, { mes: '2026-12', nombre: 'diciembre' });
  const p = datos['ruleta.json'].sorteo['2026-12'].p;
  assert.deepStrictEqual(Object.keys(p), ['camila@gmail.com']);
  assert.strictEqual(p['camila@gmail.com'].h, 'abc');
});

test('una participación por persona: puntos, +etiqueta y mayúsculas no suman', async () => {
  const { s, datos } = servicio();
  await s.girar('camila.rojas@gmail.com');
  await s.girar('Camila.Rojas+1@gmail.com');
  await s.girar('camilarojas+sorteo@googlemail.com');
  assert.strictEqual(Object.keys(datos['ruleta.json'].sorteo['2026-12'].p).length, 1);
  await assert.rejects(s.girar('alguien@mailinator.com'), e => e.codigoError === 'desechable');
  assert.strictEqual(Object.keys(datos['ruleta.json'].sorteo['2026-12'].p).length, 1);
});

test('quien giró el mes pasado vuelve a participar dejando su correo este mes (sin premio nuevo)', async () => {
  const { s, datos, ir } = servicio({ desde: '2026-12-31T12:00:00Z' });
  const r1 = await s.girar('pedro@gmail.com');
  ir('2027-01-01T06:00:00Z'); // 03:00 del 1 de enero en Chile: su premio sigue vigente (24 h)
  const r2 = await s.girar('pedro@gmail.com');
  assert.strictEqual(r2.yaGiro, true);
  assert.strictEqual(r2.publico.codigo, r1.publico.codigo, 'su mismo código en pantalla (15-dic-2026)');
  assert.strictEqual(r2.publico.sorteo.mes, '2027-01');
  const g = datos['ruleta.json'];
  assert.ok(g.sorteo['2026-12'].p['pedro@gmail.com'] && g.sorteo['2027-01'].p['pedro@gmail.com']);
  assert.strictEqual(Object.keys(g.codigos).length, 1, 'no le dio otro código');
  assert.strictEqual(g.codigos[r1.paraCorreo.codigo].premio, r1.publico.premio.id);
});

test('no se puede sortear antes de que termine el mes (hora de Chile)', async () => {
  const { s, ir } = servicio();
  await s.girar('a@gmail.com');
  await assert.rejects(s.sortearMes('2026-12'), /cuando termine el mes/);
  ir('2027-01-01T02:59:00Z'); // 23:59 del 31-dic en Chile
  await assert.rejects(s.sortearMes('2026-12'), /cuando termine el mes/);
  ir('2027-01-01T03:00:00Z');
  const r = await s.sortearMes('2026-12');
  assert.strictEqual(r.nuevo, true);
  assert.strictEqual(r.ganador.email, 'a@gmail.com');
  await assert.rejects(s.sortearMes('2027-02'), /cuando termine el mes/);
  await assert.rejects(s.sortearMes('dic'), /Mes inválido/);
  await assert.rejects(s.sortearMes('2026-11'), /Nadie participó/);
});

test('el ganador sale al azar entre todos (orden fijo, decide solo el índice)', async () => {
  let n = null;
  const { s, ir } = servicio({ elegir: k => { n = k; return 2; } });
  for (const c of ['d@gmail.com', 'b@gmail.com', 'a@gmail.com', 'c@gmail.com']) await s.girar(c);
  ir('2027-01-02T12:00:00Z');
  const r = await s.sortearMes('2026-12');
  assert.strictEqual(n, 4, 'se sortea entre los 4');
  assert.strictEqual(r.ganador.email, 'c@gmail.com'); // a, b, c, d → índice 2
  assert.strictEqual(r.ganador.candidatos, 4);
  assert.strictEqual(r.ganador.plazo - r.ganador.fecha, ruleta.SORTEO_PLAZO_MS);
});

test('por defecto el ganador lo elige crypto, no Math.random', () => {
  const src = leer('services', 'ruleta.js');
  assert.match(src, /elegir \|\| \(n => crypto\.randomInt\(0, n\)\)/);
  assert.ok(!/Math\.random/.test(src));
});

test('un doble clic en "Sortear" no cambia al ganador', async () => {
  const { s, ir } = servicio({ elegir: (() => { let i = 0; return () => i++; })() });
  await s.girar('a@gmail.com'); await s.girar('b@gmail.com');
  ir('2027-01-02T12:00:00Z');
  const [r1, r2] = await Promise.all([s.sortearMes('2026-12'), s.sortearMes('2026-12')]);
  assert.strictEqual(r1.ganador.email, r2.ganador.email);
  assert.strictEqual([r1.nuevo, r2.nuevo].filter(Boolean).length, 1, 'solo uno sorteó');
});

test('volver a sortear: anula al actual (con motivo), no lo repite, y dos clics anulan a uno solo', async () => {
  const { s, ir } = servicio({ elegir: () => 0 });
  for (const c of ['a@gmail.com', 'b@gmail.com', 'c@gmail.com']) await s.girar(c);
  ir('2027-01-02T12:00:00Z');
  const r1 = await s.sortearMes('2026-12');
  assert.strictEqual(r1.ganador.email, 'a@gmail.com');
  // Sin anular (o anulando a otro correo) devuelve al mismo.
  assert.strictEqual((await s.sortearMes('2026-12', { anular: 'b@gmail.com' })).ganador.email, 'a@gmail.com');
  ir('2027-01-10T12:00:00Z');
  const [r2, r3] = await Promise.all([
    s.sortearMes('2026-12', { anular: 'a@gmail.com', motivo: 'No respondió' }),
    s.sortearMes('2026-12', { anular: 'a@gmail.com', motivo: 'No respondió' }),
  ]);
  assert.strictEqual(r2.ganador.email, 'b@gmail.com');
  assert.strictEqual(r3.ganador.email, 'b@gmail.com');
  assert.strictEqual(r2.ganador.candidatos, 2, 'el anulado ya no participa');
  const mes = (await s.resumenSorteo()).find(m => m.mes === '2026-12');
  assert.strictEqual(mes.ganador.email, 'b@gmail.com');
  assert.deepStrictEqual(mes.anulados.map(a => [a.email, a.motivo]), [['a@gmail.com', 'No respondió']]);
});

test('un mismo correo gana como máximo una vez cada 12 meses', async () => {
  const { s, ir } = servicio({ elegir: () => 0 });
  await s.girar('a@gmail.com'); await s.girar('b@gmail.com');
  ir('2027-01-02T12:00:00Z');
  assert.strictEqual((await s.sortearMes('2026-12')).ganador.email, 'a@gmail.com');
  // En enero vuelven a participar los dos; 'a' ya ganó hace menos de un año.
  await s.girar('a@gmail.com'); await s.girar('b@gmail.com');
  ir('2027-02-02T12:00:00Z');
  const r = await s.sortearMes('2027-01');
  assert.strictEqual(r.ganador.email, 'b@gmail.com');
  assert.strictEqual(r.ganador.candidatos, 1);
});

test('un ganador anulado (no recibió la banda) sí puede ganar otro mes', async () => {
  const { s, ir } = servicio({ elegir: () => 0 });
  await s.girar('a@gmail.com'); await s.girar('b@gmail.com');
  ir('2027-01-02T12:00:00Z');
  await s.sortearMes('2026-12');
  await s.sortearMes('2026-12', { anular: 'a@gmail.com' });
  await s.girar('a@gmail.com');
  ir('2027-02-02T12:00:00Z');
  assert.strictEqual((await s.sortearMes('2027-01')).ganador.email, 'a@gmail.com');
});

test('se queda sin candidatos → error claro, sin ganador inventado', async () => {
  const { s, ir } = servicio();
  await s.girar('a@gmail.com');
  ir('2027-01-02T12:00:00Z');
  await s.sortearMes('2026-12');
  await assert.rejects(s.sortearMes('2026-12', { anular: 'a@gmail.com' }), /No quedan participantes/);
  assert.strictEqual((await s.resumenSorteo())[0].ganador, null);
});

test('avisa cuántos correos participaron desde la misma conexión que el ganador', async () => {
  const { s, ir } = servicio({ elegir: () => 0 });
  await s.girar('a@gmail.com', { huella: 'casa' });
  await s.girar('a2@gmail.com', { huella: 'casa' });
  await s.girar('a3@gmail.com', { huella: 'casa' });
  await s.girar('z@gmail.com', { huella: 'otra' });
  await s.girar('y@gmail.com');
  ir('2027-01-02T12:00:00Z');
  const r = await s.sortearMes('2026-12');
  assert.strictEqual(r.ganador.email, 'a2@gmail.com'); // ordenados: a2, a3, a, y, z ('2' va antes que '@')
  assert.strictEqual(r.ganador.mismaConexion, 2);
});

test('lo público muestra a los ganadores con el correo tapado, nunca entero', async () => {
  const { s, ir } = servicio({ elegir: () => 0 });
  await s.girar('camila.rojas@gmail.com');
  ir('2027-01-02T12:00:00Z');
  await s.sortearMes('2026-12');
  const p = await s.sorteoPublico();
  assert.strictEqual(p.mes, '2027-01');
  assert.strictEqual(p.nombre, 'enero');
  assert.deepStrictEqual(p.ganadores, [{ mes: '2026-12', nombre: 'diciembre', correo: 'ca•••@gmail.com' }]);
  assert.ok(!JSON.stringify(p).includes('camila.rojas'));
});

test('los códigos que genera el dueño no participan en el sorteo', async () => {
  const { s, datos } = servicio();
  await s.generar('d3000', { email: 'regalo@gmail.com' });
  assert.deepStrictEqual(datos['ruleta.json'].sorteo, {});
});

test('las bases dicen lo mismo que hace el servidor', () => {
  const bases = leer('bases-sorteo.html');
  assert.strictEqual(ruleta.SORTEO_PLAZO_MS, 7 * DIA);
  assert.match(bases, /7 días corridos/);
  assert.strictEqual(ruleta.SORTEO_UNA_CADA_MS, 365 * DIA);
  assert.match(bases, /una vez cada 12 meses/);
  assert.match(bases, /No hace falta comprar/);
  assert.match(bases, /parcialmente oculto/);
});

test('la ruleta anuncia el sorteo, enlaza las bases y ya no gasta un intento con /ruleta/codigo/HOLA', () => {
  const html = leer('index.html');
  assert.match(html, /Gana hasta <b>3 DEUS Band<\/b> gratis/);
  assert.match(html, /href="\/bases-sorteo\.html"/);
  assert.match(html, /\/ruleta\/sorteo'/);
  assert.ok(!html.includes('/ruleta/codigo/HOLA'));
});

test('el servidor expone el sorteo y lo protege con la clave del panel', () => {
  const src = leer('server.js');
  assert.match(src, /app\.get\('\/ruleta\/sorteo'/);
  const i = src.indexOf("app.post('/admin/ruleta/sortear'");
  assert.ok(i > 0);
  assert.match(src.slice(i, i + 400), /req\.query\.clave \|\| ''\) !== clave/);
  // La IP no se guarda: solo una huella con sal.
  // (Desde el 3-dic-2026 también viaja el momento que abrió la ruleta, no la IP.)
  assert.match(src, /girar\(correo_\.normalizar\(email\), \{ huella: huellaConexion\(ip\), origen, boleto, enCompra: /);
});

test('la banda del título (opción B) es liviana, sin cuadro y con su brillo rosado alrededor', () => {
  // Pedido del dueño (12-dic-2026): el cuadrito con la foto de la caja delante
  // del «+» quedaba raro; después, «arregla la parte rosada que se ve en la
  // parte de abajo de la banda» (era el brillo que se colaba por el hueco de
  // la correa) y «deja ese efecto rosado alrededor de la banda». Va recortada,
  // con el hueco de la correa tapado en la misma imagen, y el brillo rosado
  // parejo alrededor: centrado, sin correrse hacia abajo.
  const html = leer('index.html');
  const kb = fs.statSync(path.join(__dirname, '..', 'img', 'sorteo-banda.webp')).size / 1024;
  assert.ok(kb < 15, 'sorteo-banda.webp pesa ' + Math.round(kb) + ' KB');
  const regla = html.match(/\.rl-banda\{[^}]*\}/);
  assert.ok(regla, 'falta el estilo de la banda');
  assert.match(regla[0], /drop-shadow\(0 0 \d+px rgba\(255,143,191,\.\d+\)\)/, 'falta el brillo rosado alrededor de la banda');
  const sombras = regla[0].match(/drop-shadow\([^)]*\)\)?/g) || [];
  for (const s of sombras) {
    if (/255,\s*143,\s*191/.test(s)) assert.match(s, /^drop-shadow\(0 0 /, 'el brillo rosado se corrió hacia un lado: ' + s);
  }
  assert.ok(!html.includes('function cajaSorteo()') && !html.includes('rl-sb-caja'), 'volvió el cuadrito de la caja');
});

test('el aviso nombra el mes del sorteo ("Sorteo de diciembre"), no "cada mes" ni «1 ganador»', () => {
  const html = leer('index.html');
  const i = html.indexOf('  function pantallaInicio(segunda, sinPrueba, conCorreo, grande) {');
  assert.ok(i > 0, 'falta pantallaInicio');
  const fn = html.slice(i, html.indexOf('\n  }\n', i));
  // Desde el 23-dic-2026 la línea lleva el contador hasta el cierre (test/ruleta-contador.test.js).
  assert.ok(fn.includes("    var cuenta = (chapa ? '' : htmlCuentaSorteo()) +\n"));
  assert.ok(html.includes("tit = (ult ? 'Último día · sorteo de ' : 'Sorteo de ') + c.mes;"));
  assert.ok(html.includes('mes: nombreMes(mesActual(ahora)) };'));
  // El 13-dic-2026 el dueño pidió sacar «· 1 ganador»: «desmotiva». Las bases
  // (bases-sorteo.html) siguen diciendo cómo se elige al ganador.
  assert.ok(!/1 ganador/i.test(fn), 'volvió «1 ganador» al aviso del sorteo');
  assert.match(leer('bases-sorteo.html'), /elige al azar un ganador/);
  // Y el último ganador (con el correo tapado) se sigue mostrando debajo.
  assert.ok(fn.includes(`'<div class="rl-gan" id="rl-sorteo-gan">' + (ultimoGanador ? esc('Ganó ' + ultimoGanador.nombre + ': ' + ultimoGanador.correo) : '') + '</div>'`));
  assert.ok(!/cada mes|al mes/.test(fn), 'el pedido del dueño: por diciembre, no por mes');
});

test('la letra chica de la ruleta no dice "Dura 48 horas" (se confundía con el sorteo)', () => {
  const html = leer('index.html');
  const fino = html.slice(html.indexOf('<div class="rl-fino">Todos los gajos son premio'), html.indexOf('</div>', html.indexOf('<div class="rl-fino">Todos los gajos son premio')));
  assert.ok(fino.length > 0, 'falta la letra chica');
  assert.ok(!/48|hora/i.test(fino), 'pedido del dueño: sin "Dura 48 horas" en la ruleta');
});
