'use strict';
// El sistema aprende en conjunto (28-dic-2026): las fichas anónimas por persona (services/fichas.js) y el
// análisis de todo junto con la bitácora con números (services/sistema-aprende.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const F = require('../services/fichas');
const S = require('../services/sistema-aprende');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const IG = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 350.0.0';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1';

function almacen() {
  const m = new Map(), escritos = [];
  return {
    m, escritos,
    load: async (k, f) => (m.has(k) ? JSON.parse(m.get(k)) : f),
    save: async (k, v) => { m.set(k, JSON.stringify(v)); escritos.push(k); },
  };
}
const id = n => ('p' + String(n).padStart(11, '0')).slice(0, 12);

test('la ficha junta lo que hizo la persona, sin datos suyos', async () => {
  const a = almacen();
  let dia = '2026-12-28';
  const s = F.servicio({ load: a.load, save: a.save, hoy: () => dia, esperaGuardarMs: 1e9 });
  const x = id(1);
  for (const ev of ['fuente:ig', 'disp:movil', 'hito:precio', 'accion:rpm-b', 'accion:rpm-c', 'co:1abrio', 'accion:tf1-c', 'accion:tf1-a', 'accion:cr1-a', 'co:2datos'])
    assert.strictEqual(await s.evento(x, ev, { ua: IG }), true);
  await s.evento(x, 'fuente:google', { ua: SAFARI });
  const [f] = await s.lista();
  assert.strictEqual(f.d, '2026-12-28');
  assert.strictEqual(f.f, 'i', 'la fuente es la de la primera vez');
  assert.strictEqual(f.s, 2, 'cuenta las visitas');
  assert.ok(f.b & F.BITS.APP && f.b & F.BITS.MOVIL);
  assert.strictEqual(f.p, 3);
  assert.deepStrictEqual(F.versionesDe(f.v), { rpm: 'c', tf1: 'c' }, 'la primera versión que le tocó; las de los correos y las que se sacaron (rpm-b) no van');
  assert.strictEqual(await s.evento('Malo!', 'fuente:ig'), false);
  assert.strictEqual(await s.evento(id(2), 'x'.repeat(81)), false);
  await s.evento(x, 'co:4pago');
  assert.ok(f.b & F.BITS.CONTACTO_CHECKOUT, 'apretar pagar ya trae un teléfono o un correo');
  await s.contacto(id(3));
  assert.ok((await s.lista()).some(y => y.b & F.BITS.CONTACTO_CHECKOUT && y.p === 0));
  await s.guardarYa();
  const g = JSON.parse(a.m.get('fichas-2026-12-28.json'));
  assert.strictEqual(g.v, 1);
  for (const r of g.f) {
    assert.strictEqual(r.length, 6);
    assert.ok(F.idValido(r[0]));
    assert.doesNotMatch(JSON.stringify(r.slice(1)), /@|\d{8,}/, 'ni correos ni teléfonos');
  }
});

test('la compra cuenta solo con un pago confirmado, también si la página llega antes', async () => {
  const a = almacen();
  let t = 1e12;
  const s = F.servicio({ load: a.load, save: a.save, hoy: () => '2026-12-28', esperaGuardarMs: 1e9, ahora: () => t });
  await s.evento(id(1), 'fuente:ig');
  await s.evento(id(2), 'fuente:ig');
  await s.evento(id(4), 'fuente:ig');
  assert.strictEqual(await s.venta(id(9)), false, 'sin ficha no se inventa una');
  assert.strictEqual(await s.venta(id(1), { banda: true }), true);
  await s.venta(id(4), { banda: false });
  const ventas = { 'deus-1': { orden: 'deus-1', soloCorreas: false } };
  const buscar = o => ventas[o] || null;
  assert.strictEqual(await s.ventaPagina(id(2), 'deus-2', buscar), false, 'el aviso de la pasarela todavía no llega');
  ventas['deus-2'] = { orden: 'deus-2' };
  assert.strictEqual(await s.resolver(buscar), 1);
  await s.ventaPagina(id(4), 'deus-3', buscar);
  t += 4 * 86400000;
  assert.strictEqual(await s.resolver(buscar), 0, 'después de 3 días la orden que no existe se olvida');
  const compras = (await s.lista()).map(f => [f.b & F.BITS.COMPRO ? 1 : 0, f.b & F.BITS.COMPRO_OTRA ? 1 : 0]);
  assert.deepStrictEqual(compras, [[1, 0], [1, 0], [0, 1]], 'una banda, una banda (desde la página) y solo correas');
});

test('cada día se guarda aparte, 45 días, y uno que no se pudo leer no se pisa', async () => {
  const a = almacen();
  a.m.set('fichas-2026-12-01.json', JSON.stringify({ v: 1, f: [[id(7), 'i', 1, 2, 1, '']] }));
  const load = async (k, f) => { if (k === 'fichas-2026-12-02.json') throw new Error('base caída'); return a.load(k, f); };
  let dia = '2026-12-28';
  const s = F.servicio({ load, save: a.save, hoy: () => dia, esperaGuardarMs: 1e9 });
  assert.strictEqual((await s.lista()).length, 1);
  await s.evento(id(7), 'co:4pago');
  assert.strictEqual((await s.lista())[0].p, 4, 'la persona que vuelve sigue en su ficha del primer día');
  dia = '2027-01-15';
  await s.evento(id(8), 'fuente:ig');
  await s.guardarYa();
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(JSON.parse(a.m.get('fichas-2026-12-01.json')), { v: 1, f: [] }, 'el día que cumplió 45 se vacía');
  assert.ok(!a.escritos.includes('fichas-2026-12-02.json'), 'el que no se pudo leer no se escribe');
  assert.ok(!a.escritos.some(k => k >= 'fichas-2026-11-14' && k < 'fichas-2026-12-01'), 'los días sin fichas no se escriben');
  assert.deepStrictEqual((await s.lista()).map(f => f.d), ['2027-01-15']);
});

test('un tope de fichas nuevas por día', async () => {
  const a = almacen();
  const s = F.servicio({ load: a.load, save: a.save, hoy: () => '2026-12-28', esperaGuardarMs: 1e9 });
  for (let i = 0; i < F.TOPE_DIA + 5; i++) await s.evento(id(i), 'fuente:ig');
  assert.strictEqual((await s.lista()).length, F.TOPE_DIA);
});

// ── El análisis de las fichas ──
function fichas({ n, version, prefijo, tasa, ig = 0.8, rng, extra = null }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const esIg = rng() < ig, v = version(i, esIg);
    const t = tasa(v, esIg, i);
    const x = { d: '2026-12-20', f: esIg ? 'i' : 'g', b: esIg ? F.BITS.APP : 0, p: 2, s: 1, v: prefijo + v };
    if (extra) x.v = F.conVersion(x.v, extra.prefijo, extra.version(i));
    if (rng() < (typeof t === 'number' ? t : t(x))) { x.b |= F.BITS.COMPRO; x.p = 4; }
    out.push(x);
  }
  return out;
}

test('una versión que de verdad vende más va ganando, en ventas por cada 1.000 personas', () => {
  const rng = S.generador(7);
  const l = fichas({ n: 6000, prefijo: 'to1', rng, version: i => (i % 2 ? 'b' : 'a'), tasa: v => (v === 'b' ? 0.03 : 0.012) });
  const r = S.analizarFichas(l);
  const p = r.pruebas.find(x => x.clave === 'orden');
  assert.strictEqual(p.lider, 'b');
  assert.strictEqual(p.estado, 'va-ganando');
  assert.match(p.texto, /compraron \d+ de [\d.]+ \([\d,]+ por cada 1\.000\)/);
});

test('si a una versión le tocó más gente de Instagram, no gana por eso', () => {
  const rng = S.generador(11);
  // Sin diferencia real: la a recibió 80% de Instagram (que compra 4 veces más) y la b 20%.
  const l = [];
  for (let i = 0; i < 8000; i++) {
    const v = i % 2 ? 'b' : 'a', esIg = rng() < (v === 'a' ? 0.8 : 0.2);
    const x = { d: '2026-12-20', f: esIg ? 'i' : 'g', b: esIg ? F.BITS.APP : 0, p: 2, s: 1, v: 'to1' + v };
    if (rng() < (esIg ? 0.024 : 0.006)) x.b |= F.BITS.COMPRO;
    l.push(x);
  }
  const p = S.analizarFichas(l).pruebas.find(x => x.clave === 'orden');
  const a = p.versiones.find(v => v.version === 'a'), b = p.versiones.find(v => v.version === 'b');
  assert.ok(a.porMil.ventas > 1.8 * b.porMil.ventas, 'contadas en bruto, la a parece mucho mejor');
  assert.ok(p.seguridad < 0.95, 'comparando gente parecida no hay ganadora: ' + p.seguridad);
  assert.ok(Math.abs(a.ajustado.ventas.porMil - b.ajustado.ventas.porMil) < 0.35 * a.ajustado.ventas.porMil);
});

test('avisa cuando dos pruebas se estorban, y no lo inventa con datos al azar', () => {
  const rng = S.generador(5);
  const cruz = fichas({ n: 8000, prefijo: 'to1', rng, version: i => (i % 2 ? 'b' : 'a'), extra: { prefijo: 'tl1', version: i => (Math.floor(i / 2) % 2 ? 'b' : 'a') },
    tasa: v => x => { const u = F.versionesDe(x.v).tl1; return (v === 'a') === (u === 'a') ? 0.04 : 0.008; } });
  const r = S.analizarFichas(cruz);
  assert.strictEqual(r.combinaciones.sePisan.length, 1);
  assert.match(r.combinaciones.texto, /se estorban/);
  const azar = fichas({ n: 8000, prefijo: 'to1', rng, version: i => (i % 2 ? 'b' : 'a'), extra: { prefijo: 'tl1', version: () => (rng() < 0.5 ? 'a' : 'b') }, tasa: () => 0.02 });
  const r2 = S.analizarFichas(azar);
  assert.strictEqual(r2.combinaciones.sePisan.length, 0);
  assert.match(r2.combinaciones.texto, /ninguna se estorba/);
});

test('el embudo de cada 1.000 personas parte por Instagram', () => {
  const rng = S.generador(3);
  const l = fichas({ n: 2000, prefijo: 'to1', rng, version: () => 'a', tasa: () => 0.01 });
  const r = S.analizarFichas(l);
  assert.deepStrictEqual(r.embudo.map(g => g.clave), ['instagram', 'resto', 'todos']);
  assert.strictEqual(r.embudo[2].personas, 2000);
  assert.strictEqual(r.embudo[2].porMil.abren, 1000);
  assert.match(r.texto, /^De cada 1\.000 personas que llegan por Instagram/);
});

test('con decenas de miles de fichas el análisis es rápido', () => {
  const rng = S.generador(9);
  const pref = Object.values(require('../services/ruleta-pruebas').PRUEBAS).filter(d => d.familia !== 'correos').map(d => [d.prefijo, Object.keys(d.versiones)]);
  const l = [];
  for (let i = 0; i < 50000; i++) {
    let v = '';
    for (const [p, vs] of pref) if (rng() < 0.5) v = F.conVersion(v, p, vs[Math.floor(rng() * vs.length)]);
    l.push({ d: '2026-12-20', f: rng() < 0.8 ? 'i' : 'g', b: (rng() < 0.8 ? F.BITS.APP : 0) | (rng() < 0.012 ? F.BITS.COMPRO : 0) | (rng() < 0.12 ? F.BITS.CORREO_RULETA : 0), p: Math.floor(rng() * 5), s: 1, v });
  }
  const t0 = Date.now();
  const r = S.analizarFichas(l);
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, 'tardó ' + ms + ' ms');
  assert.ok(r.pruebas.length >= 10);
  assert.strictEqual(r.combinaciones.sePisan.length, 0, 'al azar no se estorban');
});

// ── La bitácora ──
function conducta({ dias = 40, desde = '2026-11-10', salto = null, rng }) {
  const out = {};
  for (let i = 0; i < dias; i++) {
    const f = S.lunesDe ? sumar(desde, i) : null;
    const visitas = 700 + Math.floor(rng() * 400), ig = Math.floor(visitas * 0.85);
    const binom = (n, p) => { let k = 0; for (let j = 0; j < n; j++) if (rng() < p) k++; return k; };
    const pc = salto && f >= salto.desde ? salto.contactos : 0.1;
    const abrio = binom(visitas, 0.07), pagar = binom(abrio, 0.25);
    out[f] = { 'fuente:ig': ig, 'fuente:google': visitas - ig, 'hito:precio': binom(visitas, 0.65), 'co:1abrio': abrio, 'co:2datos': binom(abrio, 0.4),
               'co:4pago': pagar, 'co:5pago': binom(pagar, 0.55), 'accion:ruleta-giro': binom(visitas, pc) };
  }
  return out;
}
function sumar(dia, n) { return new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10); }

test('la bitácora ve un salto real en el paso que debía mover, y no inventa los demás', () => {
  const rng = S.generador(21);
  const c = conducta({ rng, salto: { desde: '2026-12-01', contactos: 0.2 } });
  const cambios = [
    { fecha: '2026-11-20', area: 'tienda', cambio: 'Un cambio que no mueve nada.' },
    { fecha: '2026-12-01', area: 'ruleta', cambio: 'La ruleta pide el correo de otra forma.' },
    { fecha: '2026-12-08', area: 'checkout', cambio: 'Otro cambio que no mueve nada.' },
    { fecha: '2026-12-08', area: 'panel', cambio: 'Un cambio del panel, que el visitante no ve.' },
    { fecha: '2026-12-18', area: 'tienda', cambio: 'Un cambio de ayer.' },
  ];
  const dias = S.diasDeConducta(c, { hoy: '2026-12-20' });
  assert.strictEqual(dias.length, 40);
  const b = S.bitacora(dias, cambios, { hoy: '2026-12-20' });
  assert.strictEqual(b.cambiosSinMedir, 1, 'el panel no se mide');
  const d1 = b.dias.find(x => x.fecha === '2026-12-01');
  assert.strictEqual(d1.metricas.contactos.veredicto, 'subio');
  assert.match(d1.metricas.contactos.texto, /los correos de la ruleta subieron: de [\d,]+ a [\d,]+ por cada 1\.000 visitas/);
  for (const x of b.dias.filter(y => y.fecha !== '2026-12-01'))
    for (const [k, m] of Object.entries(x.metricas)) assert.ok(!['subio', 'bajo'].includes(m.veredicto), x.fecha + ' ' + k + ': ' + m.veredicto);
  assert.strictEqual(b.dias.find(x => x.fecha === '2026-12-18').veredicto, 'pronto');
  assert.deepStrictEqual(b.dias.map(x => x.fecha), ['2026-12-18', '2026-12-08', '2026-12-01', '2026-11-20'], 'lo más nuevo primero');
  assert.ok(b.semanas.length >= 6 && b.semanas.every(w => w.metricas.ventas));
  assert.strictEqual(b.senales.length, 1);
});

test('un pico de un solo día no se lee como un cambio', () => {
  const rng = S.generador(33);
  const c = conducta({ rng });
  c['2026-12-03']['accion:ruleta-giro'] *= 2.5;
  const cambios = ['2026-11-28', '2026-12-01', '2026-12-03', '2026-12-04', '2026-12-06'].map(fecha => ({ fecha, area: 'ruleta', cambio: 'x' }));
  const b = S.bitacora(S.diasDeConducta(c, { hoy: '2026-12-20' }), cambios, { hoy: '2026-12-20' });
  for (const x of b.dias) assert.ok(!['subio', 'bajo'].includes((x.metricas.contactos || {}).veredicto), x.fecha);
});

test('el día de hoy no cuenta y sin días de antes no se compara', () => {
  const rng = S.generador(2);
  const c = conducta({ rng, dias: 12, desde: '2026-12-10' });
  const dias = S.diasDeConducta(c, { hoy: '2026-12-21' });
  assert.ok(dias.every(d => d.fecha < '2026-12-21'));
  const b = S.bitacora(dias, [{ fecha: '2026-12-01', area: 'tienda', cambio: 'x' }], { hoy: '2026-12-21' });
  assert.strictEqual(b.dias[0].veredicto, 'sin-dato');
});

test('el modelo descuenta la gente de Meta: más Instagram no es un cambio', () => {
  const rng = S.generador(4);
  const c = conducta({ rng });
  // Desde el 1-dic llega mucha más gente de Google, que compra el doble: las ventas por visita suben sin ningún cambio.
  for (const [f, x] of Object.entries(c)) if (f >= '2026-12-01') {
    const v = x['fuente:ig'] + x['fuente:google'];
    x['fuente:ig'] = Math.floor(v * 0.4); x['fuente:google'] = v - x['fuente:ig'];
    x['co:5pago'] = Math.round(x['co:5pago'] * 1.6); x['co:4pago'] = Math.max(x['co:4pago'], x['co:5pago']);
  }
  for (let i = 0; i < 40; i += 3) { const f = sumar('2026-11-10', i), x = c[f]; const v = x['fuente:ig'] + x['fuente:google']; x['fuente:ig'] = Math.floor(v * 0.5); x['fuente:google'] = v - x['fuente:ig']; }
  const b = S.bitacora(S.diasDeConducta(c, { hoy: '2026-12-20' }), [{ fecha: '2026-12-01', area: 'tienda', cambio: 'x' }], { hoy: '2026-12-20' });
  assert.ok(b.modelos.ventas, 'hay modelo de ventas');
  assert.ok(b.dias[0].metricas.ventas.seguridad < 0.999);
});

test('los textos van en personas, sin palabras en inglés ni datos de clientes', () => {
  const rng = S.generador(8);
  const r = S.resumen({ fichas: fichas({ n: 500, prefijo: 'tf1', rng, version: i => (i % 2 ? 'a' : 'c'), tasa: () => 0.02 }),
    dias: S.diasDeConducta(conducta({ rng }), { hoy: '2026-12-20' }), cambios: [{ fecha: '2026-12-01', area: 'checkout', cambio: 'x' }], hoy: '2026-12-20' });
  const ia = S.paraLaIA(r);
  const txt = JSON.stringify(ia);
  assert.match(ia.comoLeerlo, /personas/);
  assert.doesNotMatch(txt, /undefined|NaN|null por cada|Infinity/);
  assert.ok(txt.length < 20000, 'corto para la IA: ' + txt.length);
});

// ── Conectado de punta a punta ──
test('la página manda su ficha con cada evento, con el pedido y con el correo del checkout', () => {
  const H = leer('index.html');
  assert.match(H, /localStorage\.getItem\('deus-ficha'\)/);
  assert.match(H, /crypto\.getRandomValues\(new Uint8Array\(12\)\)/);
  assert.match(H, /JSON\.stringify\(\{ev:ev,sid:sid,fi:fid,esOwner:esOwner\(\)\}\)/);
  assert.match(H, /ficha: window\.deusFicha \|\| ''/);
  assert.match(H, /body: JSON\.stringify\(\{ email: e, nombre: nombre, fi: window\.deusFicha \|\| '' \}\)/);
  assert.match(leer('success.html'), /ficha:\(function\(\)\{try\{return localStorage\.getItem\('deus-ficha'\)/);
});

test('el servidor la anota en cada evento, en el correo, en la conversión y en los pagos', () => {
  const SV = leer('server.js'), FL = leer('routes/flow.js');
  const ev = SV.indexOf("app.post('/track/event'");
  const a = SV.indexOf('fichas_.anotarEvento(req.body?.fi', ev), b = SV.indexOf('if (pruebasRuleta_.esEvento(req.body?.ev))', ev);
  assert.ok(a > ev && a < b, 'antes de que las pruebas respondan solas');
  assert.match(SV, /if \(!req\.body\?\.esOwner\) fichas_\.anotarEvento/);
  assert.match(SV, /fichas_\.anotarContacto\(b\.fi\)/);
  assert.match(SV, /fichas_\.anotarVentaPagina\(req\.body\?\.ficha, req\.body\?\.orden, metrics\.buscarVenta\)/);
  assert.match(SV, /ficha: fichas_\.idValido\(req\.body && req\.body\.ficha\)/);
  assert.match(SV, /fichas_\.anotarVenta\(meta\.ficha, !soloTaponesPago && !soloCorreasPago\)/);
  assert.match(SV, /metrics\.alVender\(\(\) => \{ fichas_\.registro\(\)\.resolver\(metrics\.buscarVenta\)/);
  assert.match(FL, /ficha: fichas_\.idValido\(req\.body && req\.body\.ficha\)/);
  assert.match(FL, /if \(pedido && !reaviso\) fichas_\.anotarVenta\(pedido\.ficha, !\(pedido\.soloTapones \|\| pedido\.soloCorreas\)\)/);
  assert.match(SV, /app\.get\('\/admin\/metricas\/sistema-aprende'/);
  assert.match(SV, /app\.get\('\/admin\/sistema-aprende', async \(req, res\) => \{\n  if \(!clavePanelOk\(req, res\)\) return;/);
});

test('el panel la muestra en Hoy y la IA DEUS tiene su herramienta', () => {
  const A = leer('admin.html'), IA = leer('services/asistente.js');
  assert.match(A, /<section id="sec-sistema">/);
  assert.match(A, /el\.id === 'sec-sistema' \|\|/);
  assert.match(A, /cargarRuleta\(\); cargarSistema\(\);/);
  assert.match(IA, /name: 'sistema_aprende'/);
  assert.match(IA, /if \(nombre === 'sistema_aprende'\)/);
  assert.match(leer('server.js'), /sistemaAprende: async \(\) => sistemaAprende_\.paraLaIA\(await sistemaAprende\(\)\)/);
});
