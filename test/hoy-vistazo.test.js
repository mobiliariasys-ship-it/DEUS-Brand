'use strict';
// "Hoy, de un vistazo" (opción 1 de la reestructuración del dashboard, elegida
// por el dueño el 2-dic-2026) y la cascada de lo vendido a la utilidad (de la
// opción 3, que también pidió). Cuida las cuentas: el % contra ayer, las
// visitas de ayer hasta esta hora, la conversión de 7 días y que la cascada
// sume exacto con la misma utilidad de "Utilidad diaria".
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const u = require('../services/utilidad');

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
function montar() {
  const els = {};
  const ctx = vm.createContext({
    els,
    document: {
      getElementById: id => (els[id] = els[id] || { innerHTML: '', id }),
      querySelectorAll: () => [],
    },
    window: {},
  });
  vm.runInContext(['fmtPct', 'ponerHTML', 'sparkSVG', 'deltaHTML', 'visitasAyerHasta', 'conversion7', 'filasUtil', 'utilDeDias',
    'pintarCascada', 'cascadaDias', 'money0', 'esc'].map(extraer).join('\n') +
    '\nvar utilHist = { d: null }; var CASCADA_DIAS = 7;', ctx);
  return { ctx, els, run: c => vm.runInContext(c, ctx) };
}

test('el % contra ayer: verde si sube, rojo si baja, nada si ayer fue 0', () => {
  const h = montar();
  assert.match(h.run("deltaHTML(5, 4, 'vs ayer')"), /t-up">▲ \+25%<\/span> vs ayer/);
  assert.match(h.run("deltaHTML(3, 4, 'vs ayer')"), /t-down">▼ −25%<\/span>/);
  assert.strictEqual(h.run("deltaHTML(3, 0, 'vs ayer')"), '');
  assert.strictEqual(h.run('fmtPct(1.7604, 2)'), '1,76%', 'con coma decimal, como en Chile');
});

test('visitas de ayer hasta esta hora: las horas completas más la parte de la hora en curso', () => {
  const h = montar();
  const ayer = [10, 20, 30].concat(new Array(21).fill(0));
  assert.strictEqual(h.run('visitasAyerHasta(' + JSON.stringify(ayer) + ', 2, 30)'), 45); // 10 + 20 + la mitad de 30
});

test('la conversión de 7 días suma ventas y visitas de los 7 días anteriores a hoy (no promedia %)', () => {
  const h = montar();
  const dias = [{ ventas: 99, visitas: 1 }]  // hace 8 días: no entra
    .concat(new Array(7).fill(0).map((_, i) => ({ ventas: i, visitas: 100 })))
    .concat([{ ventas: 50, visitas: 100 }]); // hoy: no entra
  assert.strictEqual(h.run('conversion7(' + JSON.stringify(dias) + ')'), 21 / 700 * 100);
});

test('la cascada suma exacto: vendido − costos = la misma utilidad de "Utilidad diaria"', () => {
  const h = montar();
  const filas = [];
  for (let i = 13; i >= 0; i--) {
    const fecha = new Date(Date.UTC(2026, 10, 30) - i * 86400000).toISOString().slice(0, 10);
    filas.push(u.calcularDia({ fecha, pedidos: i % 3, unidades: i % 3, ingresos: (i % 3) * 66000, ruleta: i % 3 ? 3000 : 0 }, 30000 + i * 500));
  }
  h.ctx.utilHist.d = { filas, adsOk: true };
  h.run('pintarCascada()');
  const html = h.els.cascada.innerHTML;
  const ult7 = filas.slice(-7), t = u.totalizar(ult7);
  const plata = n => (n < 0 ? '−' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('es-CL');
  assert.ok(html.includes('Vendido') && html.includes('$' + Math.round(t.ingresos).toLocaleString('es-CL')), 'lo vendido de los 7 días');
  assert.ok(html.includes('= Utilidad') && html.includes(plata(t.utilidad)), 'la utilidad de los 7 días');
  assert.ok(!html.includes('Otros ajustes'), 'con las columnas de siempre, cuadra sin ajustes');
  assert.ok(html.includes('Premios de la ruleta') && html.includes('ya descontados'), 'los premios van como nota, no se restan dos veces');
  // Con 30 días, la de 30 (acá hay 14: todas).
  h.run('cascadaDias(30)');
  assert.ok(h.els.cascada.innerHTML.includes(plata(u.totalizar(filas).utilidad)));
});

test('el panel llama a todo esto en su lugar', () => {
  assert.match(HTML, /CONV_DIAS = convDias;\s*pintarHoy\(d\);/, 'las tarjetas de hoy, después de las series por día');
  assert.match(extraer('pintarUtilTarjeta'), /if \(typeof pintarHoyUtil === 'function'\) pintarHoyUtil\(\);/);
  assert.match(extraer('pintarHoyUtil'), /pintarCascada\(\);/);
  assert.match(HTML, /correosHoyN = ch\.hoy;/, 'los correos de hoy alimentan el embudo');
});
