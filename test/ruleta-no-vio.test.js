'use strict';
// Por qué no se abrió la ruleta en una visita (pedido del dueño, 12-dic-2026:
// «me habías dicho que como 300 visitantes no ven el pop-up y se van»). 1 de
// cada 3 visitas no la ve y no se sabía cuántas se van antes de los 3 s y
// cuántas son de gente que vuelve y ya la conoce. La tienda anota UNA razón
// por visita al irse sin verla, sin cambiar nada de lo que ve el visitante, y
// el panel lo muestra en «Visitas que no vieron la ruleta».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const PANEL = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

// El trozo de la tienda que anota la razón, con lo que necesita de alrededor.
const INI = '  var esperaVisible = 0;';
const FIN = "  window.addEventListener('pagehide', anotarNoVio);\n";
function tienda({ estado = '', codigoUrl = null, sesion = {}, version = null, resenas = false } = {}) {
  const i = HTML.indexOf(INI), j = HTML.indexOf(FIN, i);
  assert.ok(i > 0 && j > i, 'falta el bloque que anota por qué no la vio');
  const enviados = [], oyentes = {};
  const ss = Object.assign({}, sesion);
  const ctx = vm.createContext({
    enviados, ss,
    ESPERA_MS: 3000, CLAVE_NO: 'deus-ruleta-no', codigoUrl,
    ESPERA_PRUEBA: { a: 3000, b: 10000, c: 20000 },
    // Su versión de la prueba del momento (la ruleta aprende, 23-dic-2026).
    versionPrueba: t => (t === 'momento' ? version : null),
    vioResenas: () => resenas,
    leer: () => (estado ? { estado } : {}),
    sessionStorage: { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); } },
    document: { visibilityState: 'visible', addEventListener: (n, f) => { oyentes['doc:' + n] = f; } },
    window: { addEventListener: (n, f) => { oyentes['win:' + n] = f; } }
  });
  // evento() de verdad: así se prueba también el descuento «-luego».
  ctx.window.deusEvento = ev => { const f = 'deus-ev-' + ev; if (ss[f]) return; ss[f] = '1'; enviados.push(ev); };
  const evento = HTML.match(/ {2}function evento\(n\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(evento, 'falta evento()');
  const toca = HTML.match(/ {2}function tocaAbrirSola\(espera, v\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(toca, 'falta tocaAbrirSola()');
  vm.runInContext(evento[0] + toca[0] + HTML.slice(i, j + FIN.length), ctx);
  return {
    enviados, ss,
    esperar: ms => vm.runInContext('esperaVisible = ' + ms, ctx),
    dedo: si => vm.runInContext('esperaDedo = ' + !!si, ctx),
    ocultar: () => { ctx.document.visibilityState = 'hidden'; oyentes['doc:visibilitychange'](); },
    salir: () => oyentes['win:pagehide'](),
    volver: () => { ctx.document.visibilityState = 'visible'; },
    ver: () => vm.runInContext("evento('ruleta-vista')", ctx)
  };
}

test('si llega sin conocerla y se va antes de los 3 s, anota a qué segundo se fue', () => {
  for (const [ms, r] of [[0, 'sale-0'], [600, 'sale-0'], [1000, 'sale-1'], [1400, 'sale-1'], [2000, 'sale-2'], [2800, 'sale-2']]) {
    const t = tienda();
    t.esperar(ms);
    t.ocultar();
    assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-' + r], ms + ' ms');
  }
});

test('una sola razón por visita, aunque se vaya y vuelva varias veces', () => {
  const t = tienda();
  t.esperar(1200); t.ocultar();
  t.volver(); t.esperar(2400); t.ocultar(); t.salir();
  assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-sale-1']);
});

test('si ya vio la ruleta en esta visita, no anota nada', () => {
  const t = tienda({ estado: 'visto', sesion: { 'deus-ev-accion:ruleta-vista': '1' } });
  t.ocultar(); t.salir();
  assert.deepStrictEqual(t.enviados, []);
});

test('si vuelve y la ve igual, se descuenta con «-luego» (una vez)', () => {
  const t = tienda();
  t.esperar(1500); t.ocultar();
  t.volver(); t.ver(); t.ver();
  assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-sale-1', 'accion:ruleta-vista', 'accion:ruleta-no-sale-1-luego']);
  // Sin razón anotada, verla no descuenta nada.
  const u = tienda();
  u.ver();
  assert.deepStrictEqual(u.enviados, ['accion:ruleta-vista']);
});

test('las demás razones: otra ventana abierta, ya había girado, ya la había visto, llegó del correo', () => {
  const casos = [
    [{}, 3200, 'ventana'],
    [{ estado: 'giro' }, 0, 'giro'],
    [{ estado: 'visto' }, 0, 'visto'],
    [{ estado: 'visto', codigoUrl: 'DEUS10-ABC' }, 0, 'correo']
  ];
  for (const [op, ms, r] of casos) {
    const t = tienda(op);
    t.esperar(ms);
    t.salir();
    assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-' + r], r);
  }
});

test('prueba del momento: si se va esperando la apertura de su versión, no se confunde con «otra ventana abierta»', () => {
  const casos = [
    [{ version: 'b' }, 5000, 'espera-b'],
    [{ version: 'b' }, 10200, 'ventana'],
    [{ version: 'c' }, 12000, 'espera-c'],
    [{ version: 'c', resenas: true }, 4000, 'ventana'],
    [{ version: 'a' }, 3200, 'ventana'],
    [{ version: 'b' }, 1200, 'sale-1']
  ];
  for (const [op, ms, r] of casos) {
    const t = tienda(op);
    t.esperar(ms);
    t.salir();
    assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-' + r], JSON.stringify(op) + ' ' + ms + ' ms');
  }
});

test('prueba del dedo (2-ene-2027): si se va mientras la ruleta espera que deje de deslizar, anota «dedo»', () => {
  const t = tienda({ version: 'a' });
  t.esperar(4000);
  t.dedo(true);
  t.ocultar();
  assert.deepStrictEqual(t.enviados, ['accion:ruleta-no-dedo']);
  // Si ya paró de deslizar y se abrió otra ventana, es la ventana.
  const u = tienda({ version: 'a' });
  u.esperar(4000);
  u.dedo(false);
  u.salir();
  assert.deepStrictEqual(u.enviados, ['accion:ruleta-no-ventana']);
  // Y ya conocía la ruleta: eso manda, aunque estuviera deslizando.
  const w = tienda({ version: 'a', estado: 'visto' });
  w.dedo(true);
  w.salir();
  assert.deepStrictEqual(w.enviados, ['accion:ruleta-no-visto']);
});

test('el servidor acepta todos los nombres (sin tocarlo) y sale el pop-up según la versión de la prueba', () => {
  const metrics = fs.readFileSync(path.join(__dirname, '..', 'services', 'metrics.js'), 'utf8');
  const ok = new RegExp(metrics.match(/const EVENTO_OK = \/(.+)\/;/)[1]);
  for (const r of ['sale-0', 'sale-1', 'sale-2', 'ventana', 'giro', 'visto', 'correo', 'espera-b', 'espera-c', 'dedo']) {
    for (const k of ['accion:ruleta-no-' + r, 'accion:ruleta-no-' + r + '-luego']) assert.ok(ok.test(k), k + ' no pasa el filtro del servidor');
  }
  // Desde los 3 s de página visible entra a la prueba del momento y se abre cuando toca en su
  // versión (a: 3 s, la de antes; c: reseñas o 20 s; la b, 10 s, se sacó el 30-dic-2026), siempre con el momento «inicio».
  assert.ok(HTML.includes('  var ESPERA_MS = 3000;'));
  assert.ok(HTML.includes("  var ESPERA_PRUEBA = { a: 3000, c: 20000 };"));
  assert.match(HTML, /esperaVisible \+= PASO_MS;\n\s+if \(esperaVisible < ESPERA_MS\) return;\n\s+if \(leer\(\)\.estado\) \{ clearInterval\(t\); return; \}\n[^\n]*\n\s+if \(!vMomento\) vMomento = entrarPrueba\('momento'\) \|\| 'a';\n\s+if \(!vDedo\) vDedo = entrarPrueba\('dedo'\) \|\| 'a';\n\s+if \(!tocaAbrirSola\(esperaVisible, vMomento\)\) return;\n\s+esperaDedo = vDedo === 'b' && moviendoDedo\(\) && esperaVisible < ESPERA_MS \+ DEDO_MAX_MS;\n\s+if \(esperaDedo\) return;\n\s+if \(capa \|\| otraVentanaAbierta\(\)\) return;[^\n]*\n\s+clearInterval\(t\);\n\s+window\.abrirRuleta\('inicio'\);/);
  // La IA DEUS sabe qué significa cada razón en el recorrido de las visitas.
  const { LEYENDA } = require('../services/actividad.js');
  assert.ok(LEYENDA.includes('ruleta-no-<razón>') && LEYENDA.includes('-luego'));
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
function panel() {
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
  vm.runInContext(PANEL.match(/var RU_NOVE_DESDE = '[^']+';/)[0] + '\n' + PANEL.match(/var RU_NOVE = \[[\s\S]*?\];/)[0] +
    '\nvar ULT_CONDUCTA_DIA = null; var ULT_DATA = null;\n' +
    ['esc', 'num0', 'fmtPct', 'rows', 'visitasSinRuleta', 'pintarVisitasSinRuleta'].map(extraer).join('\n'), ctx);
  return { els, tbody, run: c => vm.runInContext(c, ctx) };
}
const vistas = { '2026-12-12': 900, '2026-12-13': 1000, '2026-12-14': 1000 };
const conducta = {
  // El 12 se empezó a medir en la tarde: no se cuenta.
  '2026-12-12': { 'accion:ruleta-vista': 600, 'accion:ruleta-no-sale-0': 50 },
  '2026-12-13': { 'accion:ruleta-vista': 660, 'accion:ruleta-no-sale-0': 70, 'accion:ruleta-no-sale-1': 40, 'accion:ruleta-no-sale-2': 20,
    'accion:ruleta-no-sale-1-luego': 5, 'accion:ruleta-no-ventana': 10, 'accion:ruleta-no-giro': 60, 'accion:ruleta-no-visto': 90, 'accion:ruleta-no-correo': 4,
    // La prueba del momento (desde el 23-dic): se fueron esperando la versión b o c.
    'accion:ruleta-no-espera-b': 8, 'accion:ruleta-no-espera-c': 6, 'accion:ruleta-no-espera-c-luego': 2,
    // La prueba del dedo (desde el 2-ene-2027): se fueron mientras esperaba que dejaran de deslizar.
    'accion:ruleta-no-dedo': 3 },
  '2026-12-14': { 'accion:ruleta-vista': 700, 'accion:ruleta-no-sale-0': 60, 'accion:ruleta-no-visto': 100, 'accion:ruleta-no-visto-luego': 10 }
};

test('panel: cuántas visitas no la vieron y por qué, descontando a las que volvieron y la vieron', () => {
  const p = panel();
  const r = JSON.parse(p.run('JSON.stringify(visitasSinRuleta(' + JSON.stringify(vistas) + ', ' + JSON.stringify(conducta) + ', 14, "2026-12-14"))'));
  assert.strictEqual(r.dias, 2, 'solo cuenta desde el 13-dic');
  assert.strictEqual(r.visitas, 2000);
  assert.strictEqual(r.vieron, 1360);
  assert.strictEqual(r.no, 640);
  const n = Object.fromEntries(r.filas.map(f => [f.id, f.n]));
  assert.deepStrictEqual(n, { sale: 70 + 60 + 35 + 20, espera: 8 + 4, dedo: 3, ventana: 10, giro: 60, visto: 180, correo: 4, 'sin-dato': 640 - (185 + 12 + 3 + 10 + 60 + 180 + 4) });
  assert.deepStrictEqual(r.filas[0].seg, [130, 35, 20]);
  assert.strictEqual(r.filas[0].pct, 185 / 2000 * 100);
  assert.strictEqual(r.filas[r.filas.length - 1].nombre, 'Sin dato');
});

test('panel: la tabla se pinta con el detalle de los segundos, y antes del 13-dic queda vacía con su aviso', () => {
  const p = panel();
  p.run('ULT_DATA = { vistasPorDia: ' + JSON.stringify(vistas) + ', conductaPorDia: ' + JSON.stringify(conducta) + ' }; ULT_CONDUCTA_DIA = ULT_DATA.conductaPorDia;');
  // pintarVisitasSinRuleta usa la fecha de hoy: se fija acá para que el test no dependa del día.
  p.run('var _vsr = visitasSinRuleta; visitasSinRuleta = function (a, b, d) { return _vsr(a, b, d, "2026-12-14"); };');
  p.run('pintarVisitasSinRuleta()');
  assert.strictEqual(p.tbody.filas.length, 8);
  assert.ok(p.tbody.filas[1].includes('Se fue esperando que se abriera'));
  assert.ok(p.tbody.filas[2].includes('prueba del dedo'));
  assert.ok(p.tbody.filas[0].includes('Se fue antes de los 3 s') && p.tbody.filas[0].replace(/<[^>]+>/g, '').includes('a los 0-1 s: 130 · 1-2 s: 35 · 2-3 s: 20'));
  assert.strictEqual(p.els['ru-nove-nota'].textContent, '640 de 2.000 visitas (32%)');
  assert.strictEqual(p.els['ru-nove-empty'].style.display, 'none');
  p.run('_vsr2 = _vsr; visitasSinRuleta = function (a, b, d) { return _vsr2(a, b, d, "2026-12-12"); }; pintarVisitasSinRuleta()');
  assert.strictEqual(p.tbody.filas.length, 8, 'no agrega filas: la tabla se vació');
  assert.strictEqual(p.els['ru-nove-empty'].style.display, 'block');
  assert.ok(PANEL.includes('Se empezó a medir el 12-dic en la tarde: la tabla parte el 13-dic, el primer día completo.'));
  // Se pinta con las métricas y junto a la tabla de momentos.
  assert.ok(PANEL.includes('    ULT_CONDUCTA_DIA = d.conductaPorDia || null;\n    pintarVisitasSinRuleta();\n'));
  assert.ok(PANEL.includes('    pintarCorreosMomento();\n    pintarVisitasSinRuleta();\n'));
});
