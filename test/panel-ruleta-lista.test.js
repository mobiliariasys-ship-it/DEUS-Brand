'use strict';
// «Sigue demorándose en cargar algunas partes» (dueño, 14-dic-2026, desde el
// iPhone): con ~3.300 giros, cada repintado de Ruleta formateaba decenas de
// miles de fechas con toLocaleString/toLocaleDateString con opciones (cada
// llamada arma un formateador nuevo) y rearmaba la lista entera de giros. El
// panel lo repinta cada vez que cambian las visitas (cada 5 s), así que el
// celular pasaba trabado y dejaba partes sin pintar. Ahora cada cuenta arma un
// formateador por llamada y la lista muestra de a 100, solo si cambió algo.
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

// Un documento mínimo para rows() y la lista de giros.
function armarLista(personas) {
  const tbody = { filas: [], set innerHTML(v) { if (v === '') this.filas = []; }, appendChild(tr) { this.filas.push(tr); } };
  const tabla = { style: { display: '' } };
  const els = {
    'ru-buscar': { value: '' },
    'ru-mas': { style: { display: 'none' }, textContent: '' },
    'ruleta-empty': { style: { display: 'none' } }
  };
  const cuenta = { tr: 0 };
  const document = {
    getElementById: id => els[id] || null,
    querySelector: sel => (sel === '#t-ruleta tbody' ? tbody : sel === '#t-ruleta' ? tabla : null),
    createElement: () => { cuenta.tr++; return { innerHTML: '' }; }
  };
  const ctx = vm.createContext({ document, ruleta: { personas } });
  vm.runInContext([
    extraer('rows'), extraer('esc'), extraer('num0'), extraer('fechaRuleta'),
    HTML.match(/var RU_LISTA_PASO = [^\n]*/)[0],
    extraer('pintarListaRuleta'), extraer('buscarRuleta'), extraer('masRuleta')
  ].join('\n'), ctx);
  return { ctx, tbody, els, cuenta, correos: () => tbody.filas.map(tr => (tr.innerHTML.match(/class="ru-mail">([^<]*)</) || [])[1]) };
}

const H = 3600000, T0 = Date.parse('2026-12-14T18:00:00Z');
const giros = n => Array.from({ length: n }, (_, i) => ({
  fecha: new Date(T0 - i * H).toISOString(), email: 'p' + i + '@x.cl', premio: '5% OFF', premioId: 'p5',
  codigo: 'DEUS5-' + i, estado: 'vencido', vence: new Date(T0 - i * H + 48 * H).toISOString()
}));

test('la lista de giros muestra los últimos 100 y «Ver más» suma de a 100', () => {
  const { ctx, tbody, els, correos } = armarLista(giros(250));
  assert.strictEqual(vm.runInContext('RU_LISTA_PASO', ctx), 100);
  vm.runInContext('pintarListaRuleta()', ctx);
  assert.strictEqual(tbody.filas.length, 100);
  assert.strictEqual(correos()[0], 'p0@x.cl', 'parte por el más nuevo, como viene del servidor');
  assert.strictEqual(correos()[99], 'p99@x.cl');
  assert.strictEqual(els['ru-mas'].style.display, '');
  assert.strictEqual(els['ru-mas'].textContent, 'Ver 100 más · quedan 150');
  vm.runInContext('masRuleta()', ctx);
  assert.strictEqual(tbody.filas.length, 200);
  assert.strictEqual(els['ru-mas'].textContent, 'Ver 50 más · quedan 50');
  vm.runInContext('masRuleta()', ctx);
  assert.strictEqual(tbody.filas.length, 250);
  assert.strictEqual(els['ru-mas'].style.display, 'none', 'sin más giros, no hay botón');
});

test('buscar revisa TODOS los giros (no solo los que se ven) y vuelve a mostrar desde los primeros', () => {
  const { ctx, tbody, els, correos } = armarLista(giros(250));
  vm.runInContext('pintarListaRuleta(); masRuleta();', ctx);
  assert.strictEqual(tbody.filas.length, 200);
  els['ru-buscar'].value = ' P24 ';
  vm.runInContext('buscarRuleta()', ctx);
  assert.deepStrictEqual(correos(), ['p24@x.cl', 'p240@x.cl', 'p241@x.cl', 'p242@x.cl', 'p243@x.cl', 'p244@x.cl', 'p245@x.cl', 'p246@x.cl', 'p247@x.cl', 'p248@x.cl', 'p249@x.cl']);
  assert.strictEqual(els['ru-mas'].style.display, 'none');
  // También por código, y con muchos resultados vuelve a ir de a 100.
  els['ru-buscar'].value = 'deus5-1';
  vm.runInContext('buscarRuleta()', ctx);
  assert.strictEqual(tbody.filas.length, 100);
  assert.strictEqual(els['ru-mas'].textContent, 'Ver 11 más · quedan 11', 'DEUS5-1, -10…-19 y -100…-199: 111');
  els['ru-buscar'].value = '';
  vm.runInContext('buscarRuleta()', ctx);
  assert.strictEqual(tbody.filas.length, 100);
  assert.strictEqual(correos()[0], 'p0@x.cl');
});

test('si no cambió nada no se rearma la lista; con datos nuevos del servidor, sí', () => {
  const { ctx, tbody, cuenta } = armarLista(giros(150));
  vm.runInContext('pintarListaRuleta()', ctx);
  assert.strictEqual(cuenta.tr, 100);
  vm.runInContext('pintarListaRuleta(); pintarListaRuleta();', ctx);
  assert.strictEqual(cuenta.tr, 100, 'el repintado de cada 5 s ya no toca la lista');
  // cargarRuleta deja un objeto nuevo en `ruleta` (cada 2 min).
  vm.runInContext('ruleta = { personas: ruleta.personas.slice(1) }; pintarListaRuleta();', ctx);
  assert.strictEqual(cuenta.tr, 200);
  assert.strictEqual(tbody.filas.length, 100);
});

test('las filas siguen diciendo lo mismo: fecha de Chile, premio, código, estado y el código generado a mano', () => {
  const p = giros(2);
  p[0].estado = 'vigente';
  p[1] = { fecha: '2026-12-14T19:48:00Z', manual: true, premio: '10% OFF', premioId: 'p10', codigo: 'DEUS10-8VJ5HJ', estado: 'vigente', vence: '2026-12-16T19:48:00Z' };
  const { ctx, tbody } = armarLista(p);
  vm.runInContext('pintarListaRuleta()', ctx);
  const fmt = iso => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  assert.ok(tbody.filas[0].innerHTML.startsWith('<td class="ru-f">' + fmt(p[0].fecha) + '</td>'));
  assert.ok(tbody.filas[0].innerHTML.includes('⏳ Vigente</span><span class="ru-cod">vence ' + fmt(p[0].vence)));
  assert.ok(tbody.filas[0].innerHTML.includes('5% OFF · DEUS5-0'));
  assert.ok(tbody.filas[1].innerHTML.includes('🎟️ Generado · cualquier correo'));
  assert.ok(tbody.filas[1].innerHTML.includes('10% OFF · DEUS10-8VJ5HJ'));
});

test('pintarRuleta deja la lista a pintarListaRuleta; el buscador solo rearma la lista y hay botón «Ver más»', () => {
  const pr = extraer('pintarRuleta');
  assert.match(pr, /pintarListaRuleta\(\);\n\s*pintarSorteo\(\);/);
  assert.ok(!pr.includes("rows('#t-ruleta'"), 'la lista ya no se arma entera en cada repintado');
  assert.match(HTML, /<input id="ru-buscar" type="search"[^>]* oninput="buscarRuleta\(\)"/);
  assert.match(HTML, /<button class="btn ghost ru-mas" id="ru-mas" type="button" onclick="masRuleta\(\)" style="display:none"><\/button>/);
  assert.match(HTML, /\.ru-mas\{display:block;width:100%;margin-top:8px;\}/);
});

const CUENTAS = ['correosPorDia', 'correosPorMomento', 'correosRuletaEmbudo', 'correosHoyVsAyer', 'kpisRuleta', 'visitasSinRuleta', 'fechaRuleta', 'enRango'];

test('las cuentas de la ruleta y de las ventas por periodo no arman un formateador por fecha', () => {
  for (const f of CUENTAS) {
    const src = extraer(f);
    assert.ok(!/toLocale(Date)?String\(/.test(src), f + ' no usa toLocaleString/toLocaleDateString');
    assert.match(src, /new Intl\.DateTimeFormat\(/, f);
  }
  // Y el bloque de horas y días de las ventas del periodo tampoco.
  const i = HTML.indexOf('var horas=new Array(24).fill(0), dias=new Array(7).fill(0), suma=0;');
  assert.ok(i > 0);
  assert.ok(!/toLocale(Date)?String\(/.test(HTML.slice(i, HTML.indexOf('vm={horas:horas,dias:dias};', i))));
});

test('con 500 giros, correosPorDia arma UN formateador y da los mismos días que antes', () => {
  let armados = 0;
  const ctx = vm.createContext({ Intl: { DateTimeFormat: function (l, o) { armados++; return new Intl.DateTimeFormat(l, o); } } });
  vm.runInContext(extraer('correosPorDia'), ctx);
  const p = giros(500).map((x, i) => Object.assign(x, { email: 'c' + (i % 400) + '@x.cl' }));
  p.push({ fecha: 'no es fecha', email: 'malo@x.cl' }, { fecha: '2026-12-14T03:30:00Z', email: 'z@x.cl', manual: true });
  const r = JSON.parse(JSON.stringify(vm.runInContext('correosPorDia', ctx)(p, 30, '2026-12-14')));
  assert.strictEqual(armados, 1);
  // Lo mismo, contado a mano con toLocaleDateString (como era antes).
  const dia = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const primera = {};
  p.forEach(x => { if (x.manual || isNaN(Date.parse(x.fecha))) return; const t = Date.parse(x.fecha); if (primera[x.email] == null || t < primera[x.email]) primera[x.email] = t; });
  const esperado = {};
  Object.values(primera).forEach(t => { const d = dia(t); esperado[d] = (esperado[d] || 0) + 1; });
  r.forEach(x => assert.strictEqual(x.valor, esperado[x.fecha] || 0, x.fecha));
  assert.strictEqual(r.length, 30);
});

test('fechaRuleta da lo mismo que toLocaleString, arma su formateador una vez y aguanta fechas malas', () => {
  let armados = 0;
  const ctx = vm.createContext({ Intl: { DateTimeFormat: function (l, o) { armados++; return new Intl.DateTimeFormat(l, o); } } });
  vm.runInContext(extraer('fechaRuleta'), ctx);
  const f = vm.runInContext('fechaRuleta', ctx);
  const antes = iso => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  // Incluye los cambios de horario de Chile (abril y septiembre).
  for (const iso of ['2026-12-14T19:48:00Z', '2026-04-05T02:30:00Z', '2026-04-05T03:30:00Z', '2026-09-06T03:30:00Z', '2026-09-06T04:30:00Z', '2026-01-01T03:00:00Z']) {
    assert.strictEqual(f(iso), antes(iso), iso);
  }
  assert.strictEqual(armados, 1);
  assert.strictEqual(f(undefined), 'Invalid Date');
  assert.strictEqual(f('no es fecha'), 'Invalid Date');
});
