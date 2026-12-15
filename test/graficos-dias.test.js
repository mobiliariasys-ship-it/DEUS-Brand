'use strict';
// Gráficos de 30 días del panel (pedido del dueño, 2-dic-2026): en "Vistas"
// va la cifra de TODOS los días (antes salían día por medio porque no cabían)
// y en "Conversión" el % de cada día en un rectángulo arriba de su barra, como
// en el gráfico de correos. Los tres (vistas, ventas y conversión) tienen el
// mismo ancho, así los días quedan alineados al deslizarlos en el celular.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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

// Un canvas falso que anota cada texto que se escribe (con su opacidad).
function montar(ancho) {
  const textos = [];
  const ctx = new Proxy({ globalAlpha: 1 }, {
    get(o, k) {
      if (k in o) return o[k];
      if (k === 'measureText') return t => ({ width: String(t).length * 7 });
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'fillText') return t => textos.push({ t: String(t), alpha: o.globalAlpha });
      return () => {};
    },
    set(o, k, v) { o[k] = v; return true; }
  });
  const canvas = { clientWidth: ancho, clientHeight: 240, width: 0, height: 0, getContext: () => ctx };
  const c = vm.createContext({
    window: { devicePixelRatio: 1 },
    document: { getElementById: () => canvas, querySelectorAll: () => [] },
    requestAnimationFrame: () => {},
  });
  vm.runInContext("var charts = {}; var FUENTE_GRAF = 'x'; var COLOR_LINEA = '#f2c14e'; var alFinalPedido = 0;\n" +
    ['dibujarBarras', 'graficosAlFinal', 'pedirGraficosAlFinal', 'arrancarChart', 'frameBarras', 'pct1', 'fmtPct'].map(extraer).join('\n'), c);
  return { textos, run: s => vm.runInContext(s, c) };
}
const fechas = Array.from({ length: 30 }, (_, i) => '2026-11-' + String(i + 1).padStart(2, '0'));

test('los tres gráficos de 30 días tienen el ancho del de correos', () => {
  assert.match(HTML, /#chartDias,#chartVentas,#chartConv\{min-width:1200px;\}/);
  assert.match(HTML, /#chartConv\{height:240px;\}/, 'alto extra para los rectángulos');
  assert.match(HTML, /#chartCorreos\{min-width:1200px;height:262px;\}/);
});

test('vistas: la cifra de todos los días, aunque sean de cuatro dígitos', () => {
  assert.ok(HTML.includes("dibujarBarras('chartDias', u30.map(function(x){ return { fecha:x.fecha, valor:x.vistas }; }), COLOR_BARRAS, { todasCifras: true });"));
  const h = montar(1200);
  const vistas = fechas.map((f, i) => ({ fecha: f, valor: 1000 + i * 7 }));
  h.run('frameBarras; dibujarBarras("chartDias", ' + JSON.stringify(vistas) + ', "#17a6ab", { todasCifras: true }); frameBarras("chartDias")');
  for (const v of vistas) assert.ok(h.textos.some(x => x.t === String(v.valor)), 'falta la cifra ' + v.valor);
});

test('conversión: el % de cada día arriba, con dos decimales, apagado en días de poca muestra', () => {
  assert.match(HTML, /linea: convDias\.map\(function\(x\)\{ return x\.visitas \? x\.valor : null; \}\), pctArriba: true, pctDec: 2 \}\);/);
  const h = montar(1200);
  const conv = fechas.map((f, i) => ({ fecha: f, valor: i === 0 ? 0.9 : 1.7604, visitas: i === 29 ? 10 : 500, tenue: i === 29 }));
  const linea = conv.map(x => x.valor);
  h.run('dibujarBarras("chartConv", ' + JSON.stringify(conv) + ', "#17a6ab", { ref: 1, refLbl: "promedio", sinCifras: true, sel: {}, linea: ' +
    JSON.stringify(linea) + ', pctArriba: true, pctDec: 2 }); frameBarras("chartConv")');
  const pcts = h.textos.filter(x => /%$/.test(x.t) && x.t !== '1% promedio');
  assert.strictEqual(pcts.length, 30, 'un rectángulo por día');
  assert.strictEqual(pcts[0].t, '0,90%', 'siempre dos decimales');
  assert.strictEqual(pcts[1].t, '1,76%');
  assert.strictEqual(pcts[29].alpha, 0.45, 'el día de poca muestra va tenue');
  assert.strictEqual(pcts[1].alpha, 1);
  assert.ok(!h.textos.some(x => x.t === '1.7604' || x.t === '2'), 'sin cifras sueltas sobre las barras');
});

test('conversión: con días elegidos, los rectángulos de los demás se apagan', () => {
  const h = montar(1200);
  const conv = fechas.map(f => ({ fecha: f, valor: 1, visitas: 500 }));
  h.run('dibujarBarras("chartConv", ' + JSON.stringify(conv) + ', "#17a6ab", { sinCifras: true, sel: { "2026-11-30": true }, linea: ' +
    JSON.stringify(conv.map(x => x.valor)) + ', pctArriba: true, pctDec: 2 }); frameBarras("chartConv")');
  const pcts = h.textos.filter(x => x.t === '1,00%');
  assert.strictEqual(pcts.length, 30);
  assert.strictEqual(pcts[29].alpha, 1, 'el elegido se ve');
  assert.strictEqual(pcts[0].alpha, 0.35, 'los demás se apagan');
});
