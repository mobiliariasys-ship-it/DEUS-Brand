'use strict';
// «La x de la IA DEUS se demora en cerrar, optimiza las velocidades de todo
// DEUS» (dueño, 14-dic-2026). Lo que trababa el panel en el celular:
//  - la X medía 17×24 (se fallaba el toque) y es lo que más se toca en la IA;
//  - el chat armaba tres formateadores de fecha por mensaje en cada consulta;
//  - cada número ($, %) armaba su formateador, y los gráficos piden uno por
//    cifra en cada cuadro;
//  - cada gráfico se redibujaba igual en cada refresco, y al dibujarse leía el
//    ancho de todos los gráficos (la página entera se recalculaba decenas de
//    veces seguidas);
//  - Ruleta sacaba el día de Chile de las mismas ~3.300 fechas cada 5 s.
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
// Intl que cuenta cuántos formateadores se arman y cuántas veces se usan.
function intlContado() {
  const c = { armados: 0, usos: 0 };
  const envolver = Clase => function (l, o) { c.armados++; const f = new Clase(l, o); return { format: v => { c.usos++; return f.format(v); } }; };
  return { c, Intl: { NumberFormat: envolver(Intl.NumberFormat), DateTimeFormat: envolver(Intl.DateTimeFormat) } };
}

test('la X de la IA se toca fácil: 44×44 sin agrandar el encabezado, y responde al apretarla', () => {
  assert.match(HTML, /<button class="ia-close" onclick="cerrarIA\(\)" aria-label="Cerrar chat">&times;<\/button>/);
  const r = HTML.match(/\.ia-close\{([^}]*)\}/)[1];
  assert.match(r, /width:44px;height:44px;/);
  assert.match(r, /margin:-10px -12px -10px 0;/, 'los márgenes negativos dejan el encabezado del mismo alto');
  assert.match(r, /touch-action:manipulation;/);
  assert.match(HTML, /\.ia-close:active\{background:rgba\(255,255,255,\.08\);color:#fff;\}/);
});

test('los números dan exactamente lo mismo que antes y arman un solo formateador cada uno', () => {
  const { c, Intl: I } = intlContado();
  const ctx = vm.createContext({ Intl: I });
  vm.runInContext(['money', 'money0', 'moneyK', 'num0', 'pct1', 'fmtPct', 'veces'].map(extraer).join('\n'), ctx);
  const f = n => vm.runInContext(n, ctx);
  const es = (x, o) => Number(x).toLocaleString('es-CL', o);
  for (const n of [0, 7, 999, 1234, 68990, 1234567.891, -2500, NaN, undefined, '3500']) {
    assert.strictEqual(f('money')(n), '$' + es(Number(n) || 0), 'money ' + n);
    assert.strictEqual(f('money0')(n), '$' + es(Math.round(Number(n) || 0)), 'money0 ' + n);
    assert.strictEqual(f('num0')(n), es(Math.round(Number(n) || 0)), 'num0 ' + n);
    assert.strictEqual(f('pct1')(n), es(Math.round((Number(n) || 0) * 10) / 10) + '%', 'pct1 ' + n);
    assert.strictEqual(f('fmtPct')(n), es(Number(n) || 0, { maximumFractionDigits: 2 }) + '%', 'fmtPct ' + n);
    assert.strictEqual(f('fmtPct')(n, 0), es(Number(n) || 0, { maximumFractionDigits: 0 }) + '%', 'fmtPct0 ' + n);
  }
  assert.strictEqual(f('moneyK')(68990), '$69k');
  assert.strictEqual(f('moneyK')(1234567), '$' + es(1234.6) + 'k');
  assert.strictEqual(f('moneyK')(850), '$850');
  assert.strictEqual(f('veces')(2.345), es(2.3));
  assert.strictEqual(f('veces')(14.6), '15');
  assert.strictEqual(f('veces')(0), '');
  // money, money0, num0, pct1, fmtPct(2), fmtPct(0), moneyK y veces: 8 formateadores para 70 números.
  assert.strictEqual(c.armados, 8);
});

test('las fechas del chat de la IA y de las listas salen igual, con un formateador guardado', () => {
  const { c, Intl: I } = intlContado();
  const ctx = vm.createContext({ Intl: I });
  vm.runInContext(['diaCL', 'horaIA', 'fecha'].map(extraer).join('\n'), ctx);
  const horaIA = vm.runInContext('horaIA', ctx), fecha = vm.runInContext('fecha', ctx);
  const op = { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false };
  const ahora = new Date();
  assert.strictEqual(horaIA(ahora.toISOString()), ahora.toLocaleString('es-CL', op), 'hoy: solo la hora');
  const antes = new Date(Date.now() - 3 * 86400000);
  assert.strictEqual(horaIA(antes.toISOString()), antes.toLocaleString('es-CL', Object.assign({ day: '2-digit', month: '2-digit' }, op)), 'otro día: con la fecha');
  assert.strictEqual(horaIA('no es fecha'), '');
  const iso = '2026-12-14T19:48:00Z';
  assert.strictEqual(fecha(iso), new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
  assert.strictEqual(fecha('malo'), 'Invalid Date', 'igual que antes');
  const armados = c.armados;
  for (let i = 0; i < 200; i++) horaIA(new Date(Date.now() - i * 3600000).toISOString());
  assert.strictEqual(c.armados, armados, '200 mensajes más: ningún formateador nuevo');
});

test('Ruleta recuerda el día de Chile de cada fecha: el segundo repintado no vuelve a formatear', () => {
  const { c, Intl: I } = intlContado();
  const ctx = vm.createContext({ Intl: I });
  vm.runInContext(extraer('correosPorDia') + '\n' + extraer('kpisRuleta'), ctx);
  const H = 3600000, T = Date.parse('2026-12-14T18:00:00Z');
  const p = Array.from({ length: 400 }, (_, i) => ({ fecha: new Date(T - i * 5 * H).toISOString(), email: 'c' + (i % 300) + '@x.cl', estado: i % 5 ? 'vencido' : 'usado', usadoEn: new Date(T - i * 5 * H + H).toISOString(), orden: i, vence: new Date(T - i * 5 * H + 48 * H).toISOString() }));
  const correos = () => JSON.stringify(vm.runInContext('correosPorDia', ctx)(p, 30, '2026-12-14'));
  const kpis = () => JSON.stringify(vm.runInContext('kpisRuleta', ctx)(p, [], T));
  const r1 = correos(), k1 = kpis(), usos = c.usos;
  assert.ok(usos > 300, 'la primera vez formatea');
  assert.strictEqual(correos(), r1, 'mismo resultado');
  assert.strictEqual(kpis(), k1);
  assert.ok(c.usos - usos <= 4, 'la segunda casi no formatea (' + (c.usos - usos) + ')');
  assert.strictEqual(c.armados, 2, 'un formateador por función, para siempre');
  // Una fecha que no es fecha sigue contando como antes («Invalid Date», sin romper).
  p.push({ fecha: 'malo', email: 'z@x.cl' });
  assert.doesNotThrow(correos);
});

// Un lienzo de mentira que cuenta lo que se dibuja.
function montarGrafico() {
  const textos = [];
  const ctx2d = new Proxy({}, {
    get(o, k) {
      if (k in o) return o[k];
      if (k === 'measureText') return t => ({ width: String(t).length * 7 });
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'fillText') return t => textos.push(String(t));
      return () => {};
    },
    set(o, k, v) { o[k] = v; return true; }
  });
  const lienzo = () => ({ clientWidth: 1200, clientHeight: 240, width: 0, height: 0, getContext: () => ctx2d });
  let canvas = lienzo();
  const cuadros = [];
  const c = vm.createContext({
    window: { devicePixelRatio: 1 }, document: { getElementById: () => canvas, querySelectorAll: () => [], fonts: { status: 'loaded' } },
    requestAnimationFrame: f => { cuadros.push(f); return cuadros.length; }
  });
  vm.runInContext("var charts = {}; var FUENTE_GRAF = 'x'; var COLOR_LINEA = '#f2c14e'; var alFinalPedido = 0;\n" +
    ['dibujarBarras', 'graficosAlFinal', 'pedirGraficosAlFinal', 'arrancarChart', 'frameBarras', 'pct1', 'fmtPct'].map(extraer).join('\n'), c);
  // Corre los cuadros pedidos hasta que el gráfico se queda quieto.
  const correr = () => { let n = 0; while (cuadros.length && n++ < 500) cuadros.shift()(); return n; };
  return { textos, run: s => vm.runInContext(s, c), correr, nuevoLienzo: () => { canvas = lienzo(); } };
}

test('un gráfico que no cambió no se vuelve a dibujar; con datos nuevos, otro tamaño u otro lienzo, sí', () => {
  const g = montarGrafico();
  const datos = Array.from({ length: 30 }, (_, i) => ({ fecha: '2026-11-' + String(i + 1).padStart(2, '0'), valor: 100 + i }));
  const dibujar = d => g.run('dibujarBarras("chartDias", ' + JSON.stringify(d) + ', "#17a6ab", { todasCifras: true })');
  dibujar(datos); g.correr();
  const primero = g.textos.length;
  assert.ok(primero > 0, 'la primera vez dibuja');
  // El refresco de cada 5 s vuelve a llamar con lo mismo: no dibuja nada.
  dibujar(datos); g.correr();
  dibujar(datos); g.correr();
  assert.strictEqual(g.textos.length, primero, 'sin cambios, no se redibuja');
  // Cambia un día (llegó una visita): se redibuja.
  const otro = datos.map((x, i) => (i === 29 ? { fecha: x.fecha, valor: x.valor + 1 } : x));
  dibujar(otro); g.correr();
  assert.ok(g.textos.length > primero, 'con datos nuevos sí');
  // La selección cambia en el mismo objeto (como CONV_SEL) y se pide redibujar: se nota.
  let n = g.textos.length;
  g.run('charts.chartDias.opts.sel = { "2026-11-30": true }; arrancarChart("chartDias")'); g.correr();
  assert.ok(g.textos.length > n, 'otra selección sí');
  // Un lienzo nuevo (vacío) siempre se dibuja.
  n = g.textos.length;
  g.nuevoLienzo(); g.run('arrancarChart("chartDias")'); g.correr();
  assert.ok(g.textos.length > n, 'lienzo nuevo sí');
});

test('con el teclado abierto, la IA a pantalla completa queda en lo visible (la X a la vista); al cerrarlo o cerrar la IA, vuelve a como era', () => {
  const panel = { style: { height: '', bottom: '', transform: '' } };
  const vv = { height: 844, offsetTop: 0 };
  const ctx = vm.createContext({
    window: { innerHeight: 844, visualViewport: vv },
    document: { getElementById: () => panel, documentElement: { clientHeight: 844 } },
    IA: { abierto: true }, iaComoPestana: () => true
  });
  vm.runInContext(extraer('ajustarIATeclado'), ctx);
  const ajustar = () => vm.runInContext('ajustarIATeclado()', ctx);
  ajustar();
  assert.deepStrictEqual({ ...panel.style }, { height: '', bottom: '', transform: '' }, 'sin teclado, nada cambia');
  // Sube el teclado: queda a la vista 508 px y la vista bajó 290 px.
  vv.height = 508.4; vv.offsetTop = 290.2;
  ajustar();
  assert.deepStrictEqual({ ...panel.style }, { height: '508px', bottom: 'auto', transform: 'translateY(290px)' });
  // En iPhones viejos innerHeight también se achica: se mide con la pantalla entera.
  ctx.window.innerHeight = 508;
  ajustar();
  assert.strictEqual(panel.style.height, '508px');
  // Baja el teclado.
  vv.height = 844; vv.offsetTop = 0; ctx.window.innerHeight = 844;
  ajustar();
  assert.deepStrictEqual({ ...panel.style }, { height: '', bottom: '', transform: '' });
  // En el PC (IA al costado) no se toca nada.
  ctx.iaComoPestana = () => false; vv.height = 400;
  ajustar();
  assert.strictEqual(panel.style.height, '');
  // Cerrar la IA deja el panel como era.
  assert.match(extraer('cerrarIA'), /IA\.sobre = false;\n\s*ajustarIATeclado\(\);/);
  assert.match(HTML, /window\.visualViewport\.addEventListener\('resize', ajustarIATeclado\);\s*window\.visualViewport\.addEventListener\('scroll', ajustarIATeclado\);/);
});
