'use strict';
// Ruleta: qué momento trae cada correo (pedido del dueño, 3-dic-2026: "medir
// por momento"). La tienda anota desde dónde se abrió la ruleta (sola a los
// 3 s, la pestaña, el cupón del checkout o la segunda oportunidad con su
// motivo) en la vista y en el giro, el servidor guarda el momento con el
// correo nuevo y el panel muestra, por momento, cuántos la vieron y cuántos
// dejaron su correo. Todos los correos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ruleta = require('../services/ruleta');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const TIENDA = leer('index.html');
const PANEL = leer('admin.html');
const SERVER = leer('server.js');
const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;
const MOMENTOS = ['inicio', 'pestana', 'barra', 'abajo', 'cupon', 'checkout', 'vuelta', 'interes', 'salida'];

test('la tienda anota el momento en la vista y en el giro, y lo manda con el correo', () => {
  assert.ok(TIENDA.includes("window.abrirRuleta('inicio');"), 'la de los 3 segundos');
  assert.ok(TIENDA.includes("abrirRuleta('cupon');"), 'desde el cupón del checkout');
  assert.ok(TIENDA.includes("window.abrirRuleta('barra');"), 'desde la barra de arriba (opción B, 12-dic-2026)');
  assert.ok(TIENDA.includes("window.abrirRuleta('abajo');"), 'desde la barra de abajo, a quien la cerró sin girar (16-dic-2026)');
  assert.ok(TIENDA.includes("origenRuleta = typeof origen === 'string' && origen ? origen : 'pestana';"), 'sin origen = la pestaña');
  assert.ok(TIENDA.includes("origenRuleta = motivo || 'checkout';"), 'la segunda oportunidad lleva su motivo');
  assert.ok(TIENDA.includes("evento('ruleta-vista-' + origenRuleta);"));
  assert.ok(TIENDA.includes("evento('ruleta-giro-' + (origenRuleta || 'pestana'));"));
  // Desde el 23-dic-2026 el giro lleva también las cookies del anuncio y el id del
  // visitante (Lead de Meta desde el servidor, test/meta-pixel.test.js).
  assert.ok(TIENDA.includes("var o = { email: correo, origen: origenRuleta || 'pestana',") && TIENDA.includes("fetch(base + '/ruleta/girar', datosGiro(correo, "));
  // Cada evento tiene que pasar el filtro de métricas (si no, se descarta callado).
  for (const m of MOMENTOS) {
    for (const ev of ['accion:ruleta-vista-' + m, 'accion:ruleta-giro-' + m]) assert.match(ev, EVENTO_OK, ev);
  }
});

test('el servidor guarda el momento con el correo nuevo (solo los conocidos) y lo entrega al panel', async () => {
  const datos = {};
  let t = Date.parse('2026-12-03T15:00:00Z');
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => t,
  });
  await s.girar('uno.inventado@ejemplo.cl', { origen: 'interes' });
  await s.girar('dos.inventado@ejemplo.cl', { origen: '<script>' });
  await s.girar('tres.inventado@ejemplo.cl');
  await s.girar('cuatro.inventado@ejemplo.cl', { origen: 'barra' });
  const porCorreo = Object.fromEntries((await s.lista()).map(p => [p.email, p.origen]));
  assert.strictEqual(porCorreo['uno.inventado@ejemplo.cl'], 'interes');
  assert.strictEqual(porCorreo['cuatro.inventado@ejemplo.cl'], 'barra', 'la barra de arriba es un momento conocido');
  assert.strictEqual(porCorreo['dos.inventado@ejemplo.cl'], null, 'un momento desconocido no se guarda');
  assert.strictEqual(porCorreo['tres.inventado@ejemplo.cl'], null);
  assert.ok(SERVER.includes("const origen = req.body && typeof req.body.origen === 'string' ? req.body.origen.slice(0, 20) : '';"));
  assert.ok(SERVER.includes('girar(correo_.normalizar(email), { huella: huellaConexion(ip), origen, boleto, enCompra: '));
});

test('métricas tiene espacio para las claves nuevas de la ruleta', () => {
  assert.match(leer('services', 'metrics.js'), /Object\.keys\(eventos\)\.length >= 200\) return;/);
});

// ── El panel ──
const extraer = nombre => {
  const i = PANEL.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = PANEL.indexOf('{', i); k < PANEL.length; k++) {
    if (PANEL[k] === '{') prof++;
    else if (PANEL[k] === '}' && --prof === 0) return PANEL.slice(i, k + 1);
  }
};
function montar() {
  const els = {};
  const tbody = { innerHTML: '', filas: [], appendChild(tr) { this.filas.push(tr.innerHTML); } };
  const ctx = vm.createContext({
    els, tbody,
    document: {
      getElementById: id => (els[id] = els[id] || { id, style: {}, textContent: '' }),
      querySelector: sel => (sel.endsWith(' tbody') ? tbody : { style: {} }),
      createElement: () => ({ innerHTML: '' })
    }
  });
  vm.runInContext(PANEL.match(/var RU_MOMENTOS = \[[\s\S]*?\];/)[0] + '\nvar ULT_CONDUCTA_DIA = null; var ruleta = null;\n' +
    ['esc', 'num0', 'fmtPct', 'rows', 'correosPorMomento', 'pintarCorreosMomento'].map(extraer).join('\n'), ctx);
  return { els, tbody, run: c => vm.runInContext(c, ctx) };
}
const personas = [
  { fecha: '2026-12-03T14:00:00Z', email: 'a.inventado@ejemplo.cl', origen: 'inicio' },
  { fecha: '2026-12-02T14:00:00Z', email: 'b.inventado@ejemplo.cl', origen: 'inicio' },
  { fecha: '2026-12-02T15:00:00Z', email: 'c.inventado@ejemplo.cl', origen: 'interes' },
  { fecha: '2026-12-03T16:00:00Z', email: 'C.Inventado@ejemplo.cl', origen: 'pestana' },      // c otra vez: cuenta el primero
  { fecha: '2026-11-25T15:00:00Z', email: 'd.inventado@ejemplo.cl' },                          // de antes de medir
  { fecha: '2026-11-01T15:00:00Z', email: 'e.inventado@ejemplo.cl', origen: 'inicio' },       // fuera de los 14 días
  { fecha: '2026-12-03T15:00:00Z', email: 'manual@ejemplo.cl', origen: 'inicio', manual: true } // generado a mano
];
const conducta = {
  '2026-12-03': { 'accion:ruleta-vista-inicio': 40, 'accion:ruleta-vista-interes': 5, 'accion:ruleta-vista-pestana': 2 },
  '2026-12-02': { 'accion:ruleta-vista-inicio': 60 },
  '2026-11-01': { 'accion:ruleta-vista-inicio': 999 }  // fuera de la ventana
};

test('correos por momento: cada correo una vez, en su primer momento, dentro de los 14 días', () => {
  const h = montar();
  const r = JSON.parse(h.run('JSON.stringify(correosPorMomento(' + JSON.stringify(personas) + ', ' + JSON.stringify(conducta) + ', 14, "2026-12-03"))'));
  assert.deepStrictEqual(r.filas.map(f => [f.id, f.vistas, f.correos]), [['inicio', 100, 2], ['interes', 5, 1], ['pestana', 2, 0]]);
  assert.strictEqual(r.filas[0].pct, 2);
  assert.strictEqual(r.filas[1].pct, 20);
  assert.strictEqual(r.sinDato, 1, 'el de antes de medir va aparte');
});

test('la tabla del panel: va después del gráfico de correos, con nombres claros', () => {
  assert.ok(PANEL.indexOf('id="chartCorreos"') < PANEL.indexOf('id="t-ru-mom"'));
  assert.ok(PANEL.indexOf('id="t-ru-mom"') < PANEL.indexOf('id="ru-mejor"'));
  assert.ok(PANEL.includes('    pintarCorreosMomento();\n'), 'se pinta con la ruleta');
  assert.ok(PANEL.includes('ULT_CONDUCTA_DIA = d.conductaPorDia || null;'), 'con la conducta de las métricas');
  const h = montar();
  h.run('ruleta = { personas: ' + JSON.stringify(personas) + ' }; ULT_CONDUCTA_DIA = ' + JSON.stringify({}) + '; pintarCorreosMomento();');
  // Sin vistas anotadas todavía igual salen los correos (el % queda en "—").
  assert.ok(h.tbody.filas.length >= 1);
  assert.ok(h.tbody.filas.every(f => /^<td>[^<]+<\/td><td>\d+<\/td><td>\d+<\/td><td>(—|[\d,]+%)<\/td>$/.test(f)), h.tbody.filas.join('\n'));
});
