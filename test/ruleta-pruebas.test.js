'use strict';
// La ruleta aprende sola (pedido del dueño, 23-dic-2026: «que se retroalimente para darme mejores
// resultados en absorción de datos»; aprobó las dos pruebas el mismo día: «dale hacelo»).
// Cuándo se abre al entrar (a 3 s, c reseñas o 20 s; la b, 10 s, se sacó el 30-dic-2026), dónde va la casilla
// del correo (a abajo de la ruleta, b arriba; la c y la d, que giraban primero, se sacaron el mismo día), qué dice
// el aviso de abajo y qué pasa al minuto de ver el precio (desde el 30-dic-2026). La de anunciar los 2 giros (rpx)
// se retiró el 27-dic: quedó un solo giro. Cada día la que va ganando recibe más visitas,
// ninguna baja de 10%, y con 95% de seguridad tres días seguidos queda para todos. La que junte
// más correos pero venda claramente menos que la de antes no gana.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RP = require('../services/ruleta-pruebas');
// El correo de la ruleta lo cerró el dueño el 30-dic-2026 con la A («esas cosas que no venden nada, sácalas»). Estas
// pruebas usan el correo para probar el motor (en fechas de 2027): sin la elegida. La elegida se prueba aparte, al final.
// Las que ya eligió el dueño, antes de sacárselas a algunas para probar el motor.
const YA_ELEGIDAS = Object.fromEntries(Object.entries(RP.PRUEBAS).filter(([, d]) => d.elegida).map(([k, d]) => [k, d.elegida.version]));
const CORREO_ELEGIDA = RP.PRUEBAS.correo.elegida;
delete RP.PRUEBAS.correo.elegida;

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');
const PANEL = leer('admin.html');
const SERVER = leer('server.js');

const sig = f => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
function nuevo(dia = '2026-12-23') {
  const datos = {};
  const reloj = { dia };
  const s = RP.servicio({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    hoy: () => reloj.dia, esperaGuardarMs: 1,
  });
  return { s, datos, reloj };
}
async function sumar(s, ev, n) { for (let i = 0; i < n; i++) await s.anotarEvento('accion:' + ev, false); }
// Un día de visitas repartidas como dice la config, con la tasa real de cada versión.
async function dia(h, tasas, visitas) {
  const conf = await h.s.config();
  for (const [prueba, pref] of [['momento', 'rpm'], ['correo', 'rpc'], ['aviso', 'rpa'], ['interes', 'rpi'], ['reloj', 'rpr']]) {
    for (const [v, tasa] of Object.entries(tasas[prueba] || {})) {
      const n = Math.round(visitas * (conf[prueba].pesos[v] || 0));
      await sumar(h.s, pref + '-' + v, n);
      await sumar(h.s, pref + '-' + v + '-giro', Math.round(n * tasa));
    }
  }
  h.reloj.dia = sig(h.reloj.dia);
}

test('lee solo sus eventos: rpm-<a|c>, rpc-<a|b>, rpa- y rpi-, con -giro, -cli o (en «Usarlo ahora») -tira', () => {
  assert.deepStrictEqual(RP.leerEvento('accion:rpm-c'), { prueba: 'momento', version: 'c', que: 'entra' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpm-a-giro'), { prueba: 'momento', version: 'a', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpc-b-cli'), { prueba: 'correo', version: 'b', que: 'cli' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpa-b-giro'), { prueba: 'aviso', version: 'b', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpi-a-cli-ig'), { prueba: 'interes', version: 'a', que: 'cli', ig: true });
  assert.deepStrictEqual(RP.leerEvento('accion:rpu-b-tira'), { prueba: 'usar', version: 'b', que: 'tira' });
  // Las retiradas se botan: ni cuentan en una prueba ni como otra acción de la visita. También las versiones que se
  // sacaron el 30-dic-2026: la b del momento y la c y la d del correo. Y la de la ruleta chica (rpt), del 1-ene-2027.
  for (const x of ['accion:rpt-a', 'accion:rpt-b-giro', 'accion:rpt-b-cli-ig', 'accion:rpx-b', 'accion:rpx-b-giro', 'accion:rpm-b', 'accion:rpm-b-giro', 'accion:rpm-b-cli-ig', 'accion:rpc-c', 'accion:rpc-c-tira', 'accion:rpc-d-giro', 'accion:rpc-d-cli']) {
    assert.deepStrictEqual([RP.leerEvento(x), RP.esEvento(x)], [null, true], x);
  }
  for (const x of ['accion:rpc-e', 'accion:rpc-a-tira', 'accion:rpm-c-tira', 'accion:rpa-b-tira', 'accion:rpm-z-giro', 'accion:rpm-bb', 'accion:ruleta-giro', 'hito:precio', 'rpm-a', '', null]) assert.strictEqual(RP.esEvento(x), false, String(x));
});

// El dueño pidió probar una ruleta más chica, la vio publicada y la sacó el mismo día (1-ene-2027: «vuelve a como antes lo de
// la ruleta»). Cuando se abre sola sale la grande, para todos.
test('se abre siempre en grande: la ruleta chica no vuelve', () => {
  assert.ok(!('tamano' in RP.PRUEBAS) && !/tamano: \{ p: |rl-capa\.chica|pantallaChica|rl-chica-on/.test(HTML));
  const i = HTML.indexOf('  function montar('), fn = HTML.slice(i, HTML.indexOf('\n  }\n', i));
  for (const x of ["capa.className = 'rl-capa';", "capa.setAttribute('role', 'dialog');", "document.body.style.overflow = 'hidden';", 'prepararLienzo(card);']) assert.ok(fn.includes(x), x);
  // Lo guardado de esa prueba no estorba a las otras.
  const st = RP.normalizar({ pruebas: { tamano: { inicio: '2027-01-01', dias: { '2027-01-01': { b: { n: 9, correos: 0, ventas: 0 } } }, evaluaciones: [], ganador: null }, momento: { inicio: '2026-12-23', dias: { '2027-01-01': { a: { n: 40, correos: 5, ventas: 1 } } }, evaluaciones: [], ganador: null } } }, '2027-01-02');
  assert.deepStrictEqual([st.pruebas.tamano, RP.configDe(st).tamano, RP.totales(st, 'momento', null).a.n], [undefined, undefined, 40]);
});

test('cuenta por día y versión: entradas y correos; el dueño y las marcas -cli no suman', async () => {
  const h = nuevo();
  await sumar(h.s, 'rpm-c', 3); await sumar(h.s, 'rpm-c-giro', 1); await sumar(h.s, 'rpc-a', 2);
  assert.strictEqual(await h.s.anotarEvento('accion:rpm-c', true), true, 'es de la prueba aunque no se cuente');
  assert.strictEqual(await h.s.anotarEvento('accion:rpm-c-cli', false), true);
  assert.strictEqual(await h.s.anotarEvento('accion:ruleta-giro', false), false, 'los demás siguen a la conducta');
  assert.strictEqual(await h.s.anotarEvento('accion:rpm-b', false), false, 'la versión que se sacó ya no suma');
  await h.s.guardarYa();
  const d = h.datos[RP.ARCHIVO].pruebas;
  assert.deepStrictEqual(d.momento.dias['2026-12-23'].c, { n: 3, correos: 1, ventas: 0 });
  assert.ok(!('b' in d.momento.dias['2026-12-23']));
  assert.deepStrictEqual(d.correo.dias['2026-12-23'].a, { n: 2, correos: 0, ventas: 0 });
});

test('una venta suma a la versión de cada prueba que trae la visita, una vez por orden', async () => {
  const h = nuevo();
  assert.strictEqual(await h.s.anotarVenta(['hito:precio', 'accion:rpm-c-cli', 'accion:rpc-b-cli', 'accion:rpm-c-cli'], 'ORD-1', false), true);
  assert.strictEqual(await h.s.anotarVenta(['accion:rpm-c-cli'], 'ORD-1', false), false, 'la misma orden por success.html y por el aviso del pago');
  assert.strictEqual(await h.s.anotarVenta(['accion:rpm-a-cli'], 'ORD-2', true), false, 'el dueño no cuenta');
  assert.strictEqual(await h.s.anotarVenta(['hito:precio', 'accion:ruleta-giro'], 'ORD-3', false), false, 'sin prueba no hay nada que sumar');
  await h.s.guardarYa();
  const d = h.datos[RP.ARCHIVO].pruebas;
  assert.strictEqual(d.momento.dias['2026-12-23'].c.ventas, 1);
  assert.strictEqual(d.correo.dias['2026-12-23'].b.ventas, 1);
  assert.deepStrictEqual(h.datos[RP.ARCHIVO].ordenes, ['ORD-1']);
});

test('reparte parejo al principio, carga visitas a la que va ganando y nunca baja una de 10%', async () => {
  const h = nuevo();
  const c0 = await h.s.config();
  assert.deepStrictEqual(c0.momento, { pesos: { a: 0.5, c: 0.5 }, ganador: null });
  assert.deepStrictEqual(c0.correo, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  assert.deepStrictEqual(c0.aviso, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  assert.deepStrictEqual(c0.interes, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  assert.deepStrictEqual(c0.usar, { pesos: { a: 0.5, b: 0.5 }, ganador: null });
  // Un día flojo (menos de 150 por versión): sigue parejo aunque una vaya adelante.
  await dia(h, { momento: { a: 0.11, c: 0.2 } }, 200);
  assert.deepStrictEqual((await h.s.config()).momento.pesos, { a: 0.5, c: 0.5 });
  // Con datos: la c (15%) recibe más que la a (11%).
  await dia(h, { momento: { a: 0.11, c: 0.15 } }, 1500);
  const p = (await h.s.config()).momento.pesos;
  assert.ok(p.c > 0.5 && p.a >= 0.1, JSON.stringify(p));
  assert.ok(Math.abs(p.a + p.c - 1) < 0.01);
  // Se calcula una vez al día (con lo de hasta ayer): lo de hoy no lo cambia.
  await sumar(h.s, 'rpm-a-giro', 200);
  assert.deepStrictEqual((await h.s.config()).momento.pesos, p);
});

test('declara ganadora con 95% tres días seguidos y datos suficientes: desde ahí la ven todos', async () => {
  const h = nuevo();
  let ganoEl = null;
  for (let i = 0; i < 25 && !ganoEl; i++) {
    await dia(h, { momento: { a: 0.11, c: 0.15 }, correo: { a: 0.16, b: 0.16 } }, 500);
    const c = await h.s.config();
    if (c.momento.ganador) ganoEl = h.reloj.dia;
  }
  const c = await h.s.config();
  assert.strictEqual(c.momento.ganador, 'c');
  assert.deepStrictEqual(c.momento.pesos, { c: 1 });
  assert.strictEqual(c.correo.ganador, null, 'iguales: no gana ninguna');
  const r = await h.s.resumen();
  const m = r.pruebas.find(x => x.clave === 'momento');
  assert.strictEqual(m.estado, 'decidida');
  assert.match(m.texto, /^Ganó C \(reseñas o 20 s\) el \d+-[a-z]{3} con \d+% de seguridad: ahora la ven todos/);
  assert.ok(!/100%/.test(m.texto), 'nunca dice 100%');
  assert.ok(m.versiones.every(v => v.n >= 800), 'con al menos 800 por versión');
  // Las últimas tres cuentas antes de ganar, con la misma líder y 95% o más.
  const ult = m.historial.slice(-3);
  assert.ok(ult.every(e => e.lider === 'c' && e.seguridad >= 0.95));
});

test('freno: la que junta más correos pero vende claramente menos que la de antes no gana', async () => {
  // Ya con datos: b junta más correos, pero de 600 visitas vende 3 y la a vende 30.
  const datos = { pruebas: { correo: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 90, ventas: 30 }, b: { n: 600, correos: 130, ventas: 3 } } }, evaluaciones: [] } } };
  const s = RP.servicio({ load: async () => datos, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  const c = await s.config();
  assert.strictEqual(c.correo.pesos.b, 0.1, 'queda en el piso');
  const r = (await s.resumen()).pruebas.find(x => x.clave === 'correo');
  assert.strictEqual(r.versiones.find(v => v.version === 'b').frenada, true);
  assert.strictEqual(r.lider.version, 'a', 'la frenada no puede ir ganando');
  assert.match(r.texto, /Frenada por dejar menos ventas: B \(arriba\)\./);
  assert.strictEqual(r.versiones.find(v => v.version === 'b').probMejor, 0, 'no compite');
  // Con pocas ventas no frena: la suerte no puede dejar fuera a una versión buena.
  const pocas = { pruebas: { correo: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 90, ventas: 6 }, b: { n: 600, correos: 130, ventas: 0 } } }, evaluaciones: [] } } };
  const s2 = RP.servicio({ load: async () => pocas, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  assert.ok((await s2.config()).correo.pesos.b > 0.5, 'con 6 ventas en la de antes todavía no se frena');
  // En la del minuto después del precio el freno va en las dos: la de antes (abrir la ruleta encima) interrumpe a quien
  // mira la banda. Si junta más correos pero vende claramente menos, tampoco gana.
  assert.strictEqual(RP.PRUEBAS.interes.frenoParejo, true);
  const corta = { pruebas: { interes: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 40, ventas: 3 }, b: { n: 600, correos: 25, ventas: 30 } } }, evaluaciones: [] } } };
  const s3 = RP.servicio({ load: async () => corta, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  assert.strictEqual((await s3.config()).interes.pesos.a, 0.1, 'la de antes queda en el piso');
  const ri = (await s3.resumen()).pruebas.find(x => x.clave === 'interes');
  assert.deepStrictEqual([ri.lider.version, ri.versiones.find(v => v.version === 'a').frenada], ['b', true]);
  assert.match(ri.texto, /Frenada por dejar menos ventas: A \(se abre\)\./);
  // En las demás, la de antes nunca se frena: es contra la que se compara.
  const alReves = { pruebas: { aviso: { inicio: '2026-12-01', dias: { '2026-12-20': { a: { n: 600, correos: 40, ventas: 3 }, b: { n: 600, correos: 25, ventas: 30 } } }, evaluaciones: [] } } };
  const s4 = RP.servicio({ load: async () => alReves, save: async () => {}, hoy: () => '2026-12-23', esperaGuardarMs: 1 });
  assert.ok((await s4.config()).aviso.pesos.a > 0.5);
});

test('el resumen explica en palabras cómo va cada prueba', async () => {
  const h = nuevo();
  const r0 = await h.s.resumen();
  assert.strictEqual(r0.ok, true);
  assert.deepStrictEqual(r0.pruebas.map(p => p.clave), ['momento', 'correo', 'aviso', 'diseno', 'interes', 'reloj', 'usar', 'afuera', 'dedo']);
  assert.match(r0.pruebas[0].texto, /^Arrancó el 23-dic\. Reparte parejo hasta que cada versión tenga 150 visitantes nuevos \(la que menos lleva va en 0\)\.$/);
  assert.match(r0.pruebas[1].texto, /^Arrancó el 23-dic\. Reparte parejo hasta que cada versión tenga 150 personas que vieron la ruleta /);
  assert.match(r0.pruebas[1].mide, /correos por cada 100 que ven la ruleta/);
  for (let i = 0; i < 2; i++) await dia(h, { correo: { a: 0.16, b: 0.19 } }, 800);
  const av = (await h.s.resumen()).pruebas.find(p => p.clave === 'aviso');
  assert.strictEqual(av.mide, 'correos por cada 100 que ven el aviso');
  assert.match(av.texto, /^Arrancó el 23-dic\. Reparte parejo hasta que cada versión tenga 300 personas que vieron el aviso de abajo /);
  const m = (await h.s.resumen()).pruebas.find(p => p.clave === 'correo');
  assert.strictEqual(m.estado, 'aprendiendo');
  assert.match(m.texto, /^Va ganando B \(arriba\): [\d,]+ correos por cada 100 que ven la ruleta, contra [\d,]+ de la de antes\. Seguridad: \d+%/);
  const b = m.versiones.find(v => v.version === 'b');
  assert.ok(b.correosPor100 > 15 && b.reparto > 0.5 && b.probMejor > 0.5, JSON.stringify(b));
});

// El dueño, 30-dic-2026: «armar las cuatro» (sacar la c y la d del correo y la b del momento).
test('sacar una versión: deja de repartir ese mismo día, lo juntado por las otras sigue y sus marcas se botan', async () => {
  const hoy = '2026-12-30', datos = { pruebas: { correo: { inicio: '2026-12-27', dias: { [hoy]: { a: { n: 4, correos: 1, ventas: 0 }, b: { n: 3, correos: 1, ventas: 0 }, c: { n: 5, correos: 0, ventas: 0, tiran: 2 }, d: { n: 2, correos: 0, ventas: 0 } } },
    evaluaciones: [{ fecha: hoy, pMejor: { a: 0.25, b: 0.25, c: 0.25, d: 0.25 }, pesos: { a: 0.25, b: 0.25, c: 0.25, d: 0.25 }, lider: 'a', seguridad: 0.25, minN: 0, arrancando: true }] } } };
  const s = RP.servicio({ load: async () => datos, save: async () => {}, hoy: () => hoy, esperaGuardarMs: 1 });
  assert.deepStrictEqual((await s.config()).correo.pesos, { a: 0.5, b: 0.5 }, 'su parte va a las que quedan desde ya');
  assert.strictEqual(await s.anotarEvento('accion:rpc-c-giro', false), false, 'de quien quedó con la página abierta: no suma');
  await sumar(s, 'rpc-b', 2); await sumar(s, 'rpc-b-giro', 1);
  const v = (await s.resumen()).pruebas.find(x => x.clave === 'correo').versiones;
  assert.deepStrictEqual(v.map(x => [x.version, x.n, x.correos]), [['a', 4, 1], ['b', 5, 2]]);
  assert.ok(v.every(x => !('giraron' in x)), 'ya ninguna gira antes de dejar su correo');
  await s.guardarYa();
});

test('servidor: rutas, eventos aparte de la conducta y ventas por los dos caminos', () => {
  assert.match(SERVER, /const pruebasRuleta = pruebasRuleta_\.servicio\(\{\n\s+load: persist\.load, save: persist\.save, hoy: \(\) => diaChileStr\(0\),/);
  // La página pide el reparto (sin cuentas, en caché 5 minutos).
  assert.match(SERVER, /app\.get\('\/ruleta\/pruebas', async \(req, res\) => \{\n\s+try \{ res\.set\('Cache-Control', 'public, max-age=300'\); res\.json\(await pruebasRuleta\.config\(\)\); \}/);
  // Solo lectura con la clave de métricas, y en /admin/ruleta para el panel.
  const i = SERVER.indexOf("app.get('/admin/metricas/ruleta-pruebas'");
  assert.ok(i > 0 && SERVER.slice(i, i + 200).includes('if (!claveMetricasOk(req, res)) return;'));
  assert.ok(SERVER.includes("try { pruebas = corriendo(await pruebasRuleta.resumen()); pruebasCorreos = corriendo(await pruebasRuleta.resumen('correos')); pruebasTienda = corriendo(await tiendaAprende()); }"), 'al panel, solo las que corren');
  // Sus eventos no gastan claves de la conducta ni van al recorrido de la visita.
  assert.match(SERVER, /if \(pruebasRuleta_\.esEvento\(req\.body\?\.ev\)\) \{\n\s+pruebasRuleta\.anotarEvento\(req\.body\?\.ev, !!req\.body\?\.esOwner\)[^\n]*\n\s+return res\.sendStatus\(204\);\n\s+\}\n\s+metrics\.registrarEvento/);
  // Ventas: success.html y el aviso de Mercado Pago (las marcas viajan aparte en la metadata).
  assert.ok(SERVER.includes('metrics.registrarConversion(sinMarcasDePrueba(req.body?.acciones), req.body?.orden, !!req.body?.esOwner);'));
  assert.ok(SERVER.includes('pruebasRuleta.anotarVenta(req.body?.acciones, req.body?.orden, !!req.body?.esOwner)'));
  assert.ok(SERVER.includes("pruebas_ruleta: Array.isArray(acciones) ? acciones.filter(a => /-cli(-ig)?$/.test(a) && pruebasRuleta_.esEvento(a)).join(',').slice(0, 400) : '',"));
  assert.ok(SERVER.includes("pruebasRuleta.anotarVenta(accionesMP.concat((meta.pruebas_ruleta || '').split(',').filter(Boolean)), info.id, false)"));
  // Netlify ya pasa /ruleta/* y /track/* al servidor.
  const netlify = leer('netlify.toml');
  assert.ok(netlify.includes('from = "/ruleta/*"') && netlify.includes('from = "/track/*"'));
});

// ── La tienda ──
function tienda({ guardado = null, conf = null, busca = '', sesion = {} } = {}) {
  const i = HTML.indexOf('  // ── La ruleta aprende sola (pedido del dueño, 23-dic-2026) ──');
  const j = HTML.indexOf('\n  })();\n', i);
  assert.ok(i > 0 && j > i, 'falta el bloque de las pruebas');
  const ls = guardado ? { 'deus-ruleta-prueba': JSON.stringify(guardado) } : {};
  const ss = Object.assign({}, sesion), enviados = [], pedidos = [];
  const ctx = vm.createContext({
    window: {}, ls, ss, enviados, pedidos, base: '', ESPERA_MS: 3000, URLSearchParams, location: { search: busca },
    localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    sessionStorage: { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); } },
    fetch: url => { pedidos.push(url); return { then: f => { const r = f({ ok: !!conf, json: () => conf }); return { then: g => { g(conf); return { catch: () => {} }; }, catch: () => {} }; } }; },
    evento: n => enviados.push(n),
    Math, JSON, Date, Number,
  });
  vm.runInContext(HTML.slice(i, j + '\n  })();\n'.length), ctx);
  return { ls, ss, enviados, pedidos, run: c => vm.runInContext(c, ctx), prueba: () => JSON.parse(ls['deus-ruleta-prueba'] || '{}') };
}

test('tienda: le toca una versión con el reparto de hoy, siempre la misma, y entra una sola vez', () => {
  const t = tienda({ conf: { momento: { pesos: { a: 0, b: 0, c: 1 }, ganador: null }, correo: { pesos: { a: 1, b: 0 }, ganador: null } } });
  assert.deepStrictEqual(t.pedidos, ['/ruleta/pruebas']);
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("entrarPrueba('correo')"), 'a');
  assert.deepStrictEqual(t.enviados, ['rpm-c', 'rpc-a'], 'una vez por persona');
  assert.strictEqual(t.ss['deus-ev-accion:rpm-c-cli'], '1', 'la marca para que su compra cuente');
  assert.strictEqual(t.ss['deus-ev-accion:rpc-a-cli'], '1');
  // Si cambia el reparto, quien ya estaba sigue viendo la suya.
  t.run("confPrueba = { momento: { pesos: { a: 1, b: 0, c: 0 } }, correo: { pesos: { a: 0, b: 1 } } }");
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'c');
  assert.strictEqual(t.run("versionPrueba('correo')"), 'a');
  // Dejó su correo: suma a su versión en las dos pruebas, una sola vez.
  t.run('giroPrueba(); giroPrueba();');
  assert.deepStrictEqual(t.enviados, ['rpm-c', 'rpc-a', 'rpm-c-giro', 'rpc-a-giro']);
});

test('tienda: en otra visita pone la marca de sus pruebas; con ganadora, la ven todos y no se cuenta', () => {
  // La del momento se decidió sola el 2-ene-2027 (ganó la a, con su g en la página): la que corre aquí es la del diseño.
  const t = tienda({ guardado: { v: { momento: 'c', diseno: 'c' }, en: { momento: 1, diseno: 1 } } });
  assert.strictEqual(t.ss['deus-ev-accion:rpd-c-cli'], '1');
  assert.ok(!('deus-ev-accion:rpm-c-cli' in t.ss), 'el momento ya se decidió: su compra no suma a la que perdió');
  assert.ok(!('deus-ev-accion:rpc-a-cli' in t.ss) && !('deus-ev-accion:rpc-b-cli' in t.ss), 'no entró a la del correo');
  assert.strictEqual(t.run("versionPrueba('correo')"), 'a', 'decidida: la que ganó, aunque no llegue el reparto');
  assert.strictEqual(t.run("versionPrueba('interes')"), null, 'sin entrar a una que corre, la de antes');
  const g = tienda({ guardado: { v: { momento: 'a' }, en: { momento: 1 } }, conf: { momento: { pesos: { c: 1 }, ganador: 'c' }, correo: { pesos: { a: 0.5, b: 0.5 }, ganador: null } } });
  assert.strictEqual(g.run("entrarPrueba('momento')"), 'c', 'la ganadora, aunque antes le tocara otra');
  g.run('giroPrueba()');
  assert.deepStrictEqual(g.enviados, [], 'decidida: ya no cuenta');
  // Sin respuesta del servidor: reparto parejo en las que corren; en las decididas, siempre la que ganó y sin contar.
  const sinConf = tienda();
  assert.ok(['a', 'b'].includes(sinConf.run("entrarPrueba('interes')")));
  const yaDecididas = ['correo', 'aviso', 'reloj', 'usar'];
  assert.deepStrictEqual(yaDecididas.map(k => sinConf.run("entrarPrueba('" + k + "')")), yaDecididas.map(k => YA_ELEGIDAS[k]));
  assert.strictEqual(sinConf.run("entrarPrueba('momento')"), RP.PRUEBAS.momento.decidida.version, 'la que se decidió sola, igual');
  assert.deepStrictEqual(sinConf.enviados.length, 1);
  // Quien traía guardada la prueba retirada entra a la nueva sin arrastrar nada.
  const viejo = tienda({ guardado: { v: { momento: 'c', mensaje: 'b' }, en: { momento: 1, mensaje: 1 } }, conf: { momento: { pesos: { c: 1 }, ganador: null }, correo: { pesos: { a: 1 }, ganador: null } } });
  assert.strictEqual(viejo.run("entrarPrueba('correo')"), 'a');
  viejo.run('giroPrueba()');
  assert.deepStrictEqual(viejo.enviados, ['rpc-a', 'rpm-c-giro', 'rpc-a-giro']);
  // Para mirar una versión sin que cuente: /?ruleta=correo:b.
  const mira = tienda({ busca: '?ruleta=correo:b,momento:z' });
  assert.strictEqual(mira.run("entrarPrueba('correo')"), 'b');
  mira.run('giroPrueba()');
  assert.deepStrictEqual(mira.enviados, []);
  assert.strictEqual(mira.run("ganadorPrueba('momento')"), 'a', 'una versión que no existe no hace nada: queda la que ganó');
});

// El dueño, 30-dic-2026: «armar las cuatro». Quien tenía la b del momento o la c o la d del correo entra de nuevo a
// una de las que quedan, como persona nueva (como la b del formulario, 28-dic-2026), y lo de antes no suma.
test('tienda: quien tenía una versión que se sacó entra de nuevo, como persona nueva', () => {
  const conf = { momento: { pesos: { a: 1, c: 0 }, ganador: null }, correo: { pesos: { a: 0, b: 1 }, ganador: null } };
  const t = tienda({ guardado: { v: { momento: 'b', correo: 'c' }, en: { momento: 1, correo: 1 }, tiro: 1 }, conf });
  assert.ok(!('deus-ev-accion:rpm-b-cli' in t.ss) && !('deus-ev-accion:rpc-c-cli' in t.ss), 'sin marca de la que se sacó');
  assert.strictEqual(t.run("versionPrueba('correo')"), null, 'mientras no entre, ve la de antes');
  assert.strictEqual(t.run("entrarPrueba('correo')"), 'b');
  assert.strictEqual(t.run("entrarPrueba('momento')"), 'a');
  assert.deepStrictEqual(t.enviados, ['rpc-b', 'rpm-a'], 'cuenta como persona nueva en las dos');
  assert.ok(!('tiro' in t.prueba()), 'lo que giró en la c ya no cuenta');
  t.run('giroPrueba()');
  assert.deepStrictEqual(t.enviados.slice(2), ['rpm-a-giro', 'rpc-b-giro']);
  // Y ya no se pueden mirar: /?ruleta=correo:c no hace nada (queda la que ganó: la a en las dos; el momento se decidió
  // solo el 2-ene-2027).
  assert.strictEqual(tienda({ busca: '?ruleta=correo:c,momento:b' }).run("ganadorPrueba('correo') + ganadorPrueba('momento')"), 'aa');
});

// Las dos pruebas nuevas del 30-dic-2026: qué dice el aviso de abajo y qué pasa al minuto de ver el precio.
test('tienda: el aviso de abajo y el minuto después del precio se reparten antes de verse y entran al verse', () => {
  const t = tienda({ conf: { momento: { pesos: { a: 1 }, ganador: null }, aviso: { pesos: { a: 0, b: 1 }, ganador: null }, interes: { pesos: { a: 1, b: 0 }, ganador: null } } });
  assert.strictEqual(t.run("asignarPrueba('aviso')"), 'b');
  assert.strictEqual(t.run("asignarPrueba('aviso')"), 'b');
  assert.deepStrictEqual(t.enviados, [], 'pintarlo no lo hace entrar');
  assert.strictEqual(t.prueba().v.aviso, 'b', 'queda guardada: la ve siempre igual');
  assert.strictEqual(t.run("entrarPrueba('aviso')"), 'b');
  assert.strictEqual(t.run("entrarPrueba('aviso')"), 'b');
  assert.strictEqual(t.run("asignarPrueba('interes')"), 'a');
  t.run("entrarPrueba('interes'); giroPrueba(); giroPrueba();");
  assert.deepStrictEqual(t.enviados, ['rpa-b', 'rpi-a', 'rpa-b-giro', 'rpi-a-giro']);
  assert.strictEqual(tienda({ busca: '?ruleta=interes:b' }).run("asignarPrueba('interes')"), 'b', 'se puede mirar sin que cuente');
  // El aviso dice lo mismo para todos (cerrada por el dueño el 30-dic-2026).
  const ta = HTML.slice(HTML.indexOf('  function textoAbajo(pr) {'), HTML.indexOf('  // Lo que falta de verdad para el cierre del sorteo'));
  assert.ok(ta.includes("innerHTML = 'Gana una de las 3 <em>DEUS Band <span>gratis</span></em>';") && ta.includes("textContent = 'Participar';"));
  assert.ok(!/giro gratis/i.test(HTML.replace(/^\s*(\/\/|\/\*).*$/gm, '')), 'el dueño: «queda raro giro gratis»');
  assert.deepStrictEqual(RP.PRUEBAS.aviso.elegida, { version: 'a', fecha: '2026-12-30' });
  assert.ok(HTML.includes("      if (!antes) evento(w ? 'espera-vista' : 'ruleta-abajo-vista');") && !HTML.includes("entrarPrueba('aviso')"));
  // El minuto después del precio: b ilumina la pestaña y gasta la misma única reaparición que abrir la ruleta.
  assert.ok(HTML.includes('      if (visible >= INTERES_MS && vioPrecio() && momentoInteres()) clearInterval(t);'));
  const mi = HTML.slice(HTML.indexOf('  function iluminarPestana() {'), HTML.indexOf('  document.addEventListener(\'mouseout\''));
  assert.ok(mi.includes("var ok = asignarPrueba('interes') === 'b' ? iluminarPestana() : window.ruletaSegundaOportunidad('interes');\n    if (ok) entrarPrueba('interes');"));
  assert.ok(mi.includes("localStorage.setItem(CLAVE_2DA, '1');") && mi.includes("tab.classList.add('llama');") && mi.includes("evento('ruleta-brilla');"));
  assert.ok(mi.includes("if (!sinCorreoAun(e) || localStorage.getItem(CLAVE_2DA) || localStorage.getItem('deus-ruleta-aplicado')) return false;"));
  assert.ok(mi.includes("if (capa || otraVentanaAbierta() || !tab || tab.hidden || tab.style.display === 'none') return false;"), 'no se ilumina con otra ventana abierta: espera, como la ruleta');
  // La luz anima solo la opacidad y, con movimiento reducido, queda prendida y quieta (.rl-flota * sin animación).
  assert.ok(HTML.includes('.rl-flota.gira.llama .rl-flota-brillo{opacity:.9;animation:rlLlama 1.1s ease-in-out 8 alternate;}') && HTML.includes('@keyframes rlLlama{from{opacity:.2;}to{opacity:1;}}'));
  assert.ok(HTML.includes('@media (prefers-reduced-motion: reduce){.rl-flota *{animation:none!important;}}'));
});

// Los cuatro diseños del aviso (el dueño, 30-dic-2026: «ruleta asomada celeste, neón celeste con la banda asomada y las
// mismas pero en rosado, testeemos esos 4»).
test('tienda: el diseño del aviso entra al verlo, cuenta el toque una vez y aparte el correo', () => {
  const d = RP.PRUEBAS.diseno;
  assert.deepStrictEqual([Object.keys(d.versiones), d.prefijo, d.frenoParejo, d.sinAntes], [['a', 'c'], 'rpd', true, true]);
  assert.deepStrictEqual(RP.leerEvento('accion:rpd-c-giro'), { prueba: 'diseno', version: 'c', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpd-a-tira'), { prueba: 'diseno', version: 'a', que: 'tira' });
  // La b y la d (la banda asomada) se sacaron el 2-ene-2027: sus eventos se botan y quien las tenía entra de nuevo.
  for (const ev of ['accion:rpd-b', 'accion:rpd-d-giro', 'accion:rpd-b-tira']) assert.ok(RP.leerEvento(ev) === null && RP.esEvento(ev), ev);
  const vieja = tienda({ guardado: { v: { diseno: 'b' }, en: { diseno: 1 } }, conf: { momento: { pesos: { a: 1 }, ganador: null }, diseno: { pesos: { a: 0, b: 1, c: 1, d: 1 }, ganador: null } } });
  assert.strictEqual(vieja.run("entrarPrueba('diseno')"), 'c', 'la b no vuelve a salir aunque el servidor le deje peso');
  assert.deepStrictEqual(vieja.enviados, ['rpd-c'], 'entra como persona nueva');
  const t = tienda({ conf: { momento: { pesos: { a: 1 }, ganador: null }, diseno: { pesos: { a: 0, c: 1 }, ganador: null } } });
  assert.strictEqual(t.run("asignarPrueba('diseno')"), 'c');
  t.run('tocoAviso()'); assert.deepStrictEqual(t.enviados, [], 'sin haberlo visto no cuenta');
  t.run("entrarPrueba('diseno'); tocoAviso(); tocoAviso(); giroPrueba(); giroPrueba();");
  assert.deepStrictEqual(t.enviados, ['rpd-c', 'rpd-c-giro', 'rpd-c-tira']);
  assert.strictEqual(tienda({ busca: '?ruleta=diseno:a' }).run("asignarPrueba('diseno')"), 'a');
  const ta = HTML.slice(HTML.indexOf('  var DISENOS = '), HTML.indexOf('  // Lo que falta de verdad para el cierre del sorteo'));
  assert.ok(ta.includes("{ a: 'con-ruleta', b: 'con-banda', c: 'con-ruleta rosa', d: 'con-banda rosa' }"));
  assert.ok(HTML.includes("if (!antes && !w && !porGuardar(e)) entrarPrueba('diseno');"), 'no el de su compra ni el de su premio');
  assert.ok(HTML.includes("        if (abajo.classList.contains('asoma')) tocoAviso();\n        window.abrirRuleta('abajo');"), 'la ✕ no es un toque');
});

test('el resumen del diseño habla de cuántos lo tocaron, sin una «de antes»', async () => {
  const h = nuevo();
  for (const [v, n, toca] of [['a', 300, 6], ['c', 300, 20]]) { await sumar(h.s, 'rpd-' + v, n); await sumar(h.s, 'rpd-' + v + '-giro', toca); await sumar(h.s, 'rpd-' + v + '-tira', 3); }
  h.reloj.dia = sig(h.reloj.dia); await h.s.config();
  const p = (await h.s.resumen()).pruebas.find(x => x.clave === 'diseno');
  assert.match(p.texto, /^Va ganando C \(ruleta rosada\): tocaron el aviso 20 de 300 personas\. Seguridad: \d+%/);
  assert.deepStrictEqual([p.versiones[1].correos, p.versiones[1].dejaron, p.paso], [20, 3, 'tocaron el aviso']);
});

test('tienda: se abre sola a los 3 s (a) o al bajar a las reseñas o a los 20 s (c)', () => {
  const t = tienda();
  const toca = (ms, v) => t.run('tocaAbrirSola(' + ms + ', ' + JSON.stringify(v) + ')');
  assert.strictEqual(toca(2800, 'a'), false);
  assert.strictEqual(toca(3000, 'a'), true);
  assert.strictEqual(toca(3000, null), true, 'sin prueba, la de antes');
  assert.strictEqual(toca(15000, 'c'), false);
  assert.strictEqual(toca(20000, 'c'), true);
  t.ss['deus-ev-hito:reviews'] = '1';
  assert.strictEqual(toca(3000, 'c'), true, 'llegó a las reseñas');
  assert.strictEqual(toca(2000, 'c'), false, 'pero nunca antes de los 3 s');
  // El temporizador entra a la prueba a los 3 s y espera lo de su versión.
  assert.ok(HTML.includes("      if (!vMomento) vMomento = entrarPrueba('momento') || 'a';\n      if (!vDedo) vDedo = entrarPrueba('dedo') || 'a';\n      if (!tocaAbrirSola(esperaVisible, vMomento)) return;"));
});

test('tienda: la c y la d ya no se reparten, y quien ya giró sin dejar su correo sigue con su premio por guardar', () => {
  // El servidor ya no las manda: aunque un reparto viejo las traiga, le toca la a o la b.
  const t = tienda({ conf: { momento: { pesos: { a: 1 }, ganador: null }, correo: { pesos: { c: 1, d: 1 }, ganador: null } } });
  assert.ok(['a', 'b'].includes(t.run("entrarPrueba('correo')")));
  // Lo que ganó queda guardado hasta que vence su boleto; mientras tanto no gira de nuevo (pantallaGuardar no mira la versión).
  const luego = new Date(Date.now() + 1000).toISOString(), antes = new Date(Date.now() - 1000).toISOString();
  const pg = e => t.run('porGuardar(' + JSON.stringify(e) + ')');
  assert.deepStrictEqual([pg({ estado: 'gano', premio: { id: 'p10' }, boleto: 'x', hasta: luego }), pg({ estado: 'gano', premio: { id: 'p10' }, boleto: 'x', hasta: antes }), pg({ estado: 'gano', premio: { id: 'p10' }, hasta: luego }), pg({ estado: 'giro', premio: { id: 'p10' }, boleto: 'x', hasta: luego })], [true, false, false, false]);
  assert.deepStrictEqual(['visto', 'gano', 'giro', undefined].map(estado => t.run('sinCorreoAun(' + JSON.stringify({ estado }) + ')')), [true, true, false, false]);
  assert.ok(HTML.includes('    if (porGuardar(previo)) return pantallaGuardar();'));
});

test('tienda: en la versión b la casilla del correo va arriba, bajo el título, y la ruleta gira debajo; en la c, gira antes', () => {
  const i = HTML.indexOf('  function pantallaInicio(segunda, sinPrueba, conCorreo) {');
  const fn = HTML.slice(i, HTML.indexOf('\n  }\n', i));
  // Quien vuelve a girar porque se le venció el premio ve la misma, sin contar de nuevo.
  assert.ok(fn.includes("var suya = sinPrueba ? versionPrueba('correo') : entrarPrueba('correo'), arriba = suya === 'b', despues = (suya === 'c' || suya === 'd') && !conCorreo;"));
  // La c dice de entrada que después le pide su correo, y no muestra la casilla hasta que giró.
  assert.ok(fn.includes("'<b>Premio seguro.</b> Gira, mira qué ganaste y guárdalo con tu correo.'"));
  assert.match(fn, /var form = despues \? '<div class="rl-form"><div class="rl-err" id="rl-err" role="alert"><\/div><button type="button" class="rl-btn" id="rl-btn">Girar gratis<\/button><\/div>'/);
  assert.ok(fn.indexOf('if (porGuardar(previo)) return pantallaGuardar();') > 0, 'quien ya giró no gira de nuevo');
  const g = HTML.slice(HTML.indexOf('  function pantallaGuardar(recien) {'), HTML.indexOf('  // «¿Quisiste decir'));
  assert.ok(g.includes('¿A qué correo te lo mandamos?') && g.includes('Guardar mi premio') && g.includes('No, gracias'));
  assert.ok(!/\.focus\(/.test(g), 'no abre el teclado sola: que alcance a ver lo que ganó');
  // Cambia solo el lugar: los textos, la cuenta del sorteo, la ruleta y el botón son los mismos.
  assert.ok(fn.includes(": arriba ? texto + form + cuenta + rueda(rot) : cuenta + texto + rueda(rot) + form) +"));
  assert.strictEqual(fn.split('id="rl-email"').length, 2, 'una sola casilla');
  assert.ok(fn.includes("card.classList.toggle('arriba', arriba);"));
  // Al girar se baja el teclado: con la casilla arriba taparía la ruleta.
  assert.ok(HTML.includes("inp.readOnly = true;\n    inp.blur();"));
  // Un correo nuevo suma a su versión.
  assert.ok(HTML.includes('    if (!d.yaGiro) giroPrueba();'));
});

// ── El panel y la IA DEUS ──
test('panel: «🎯 La ruleta aprende» muestra cada prueba con sus versiones', async () => {
  assert.ok(PANEL.indexOf('id="chartCorreos"') < PANEL.indexOf('id="ru-aprende"') && PANEL.indexOf('id="ru-aprende"') < PANEL.indexOf('id="t-ru-mom"'));
  assert.ok(PANEL.includes('    pintarRuletaAprende(ruleta.pruebas);\n'));
  const extraer = nombre => {
    const i = PANEL.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
    let prof = 0;
    for (let k = PANEL.indexOf('{', i); k < PANEL.length; k++) {
      if (PANEL[k] === '{') prof++;
      else if (PANEL[k] === '}' && --prof === 0) return PANEL.slice(i, k + 1);
    }
    return '';
  };
  const els = {};
  const ctx = vm.createContext({ els, document: { getElementById: id => (els[id] = els[id] || { id, style: {}, textContent: '', innerHTML: '' }) } });
  vm.runInContext(PANEL.match(/var RU_AP_ESTADO = \{[^}]+\};/)[0] + '\n' + ['esc', 'num0', 'fmtPct', 'pintarRuletaAprende'].map(extraer).join('\n'), ctx);
  const h = nuevo();
  for (let i = 0; i < 2; i++) await dia(h, { momento: { a: 0.11, c: 0.15 }, correo: { a: 0.16, b: 0.19 } }, 900);
  await sumar(h.s, 'rpu-b', 20); await sumar(h.s, 'rpu-b-giro', 8); await sumar(h.s, 'rpu-b-tira', 5);
  ctx.r = await h.s.resumen();
  vm.runInContext('pintarRuletaAprende(r)', ctx);
  const html = els['ru-aprende-pruebas'].innerHTML;
  assert.strictEqual((html.match(/class="ru-ap"/g) || []).length, 9);
  assert.strictEqual((html.match(/class="ru-ap-v[ "]/g) || []).length, 19, 'una fila por versión: 2 + 2 + 2 + 2 + 2 + 3 + 2 + 2 + 2');
  // La de «Usarlo ahora» se lee sola: cuántos abren la compra y cuántos dejan su correo.
  assert.ok(html.includes('20 entraron · 5 dejaron su correo · 8 abrieron la compra con su premio · 0 ventas') && html.includes('40 <small>de 100</small>'));
  assert.ok(!html.includes('giraron'), 'ya ninguna gira antes de dejar su correo');
  assert.ok(html.includes('Qué dice el aviso de abajo') && html.includes('<b>B (1 giro gratis)</b>') && html.includes('<b>B (se ilumina la pestaña)</b>'));
  assert.ok(html.includes('Cuándo se abre la ruleta al entrar') && html.includes('Aprendiendo'));
  assert.ok(html.includes('<b>C (reseñas o 20 s)</b>') && html.includes('<b>B (arriba)</b>'));
  assert.ok(html.includes('Dónde va el contador del sorteo') && html.includes('<b>C (en la etiqueta)</b>'));
  assert.match(html, /<span class="ru-ap-num">[\d,]+ <small>c\/100<\/small><\/span>/);
  assert.match(html, /entraron · [\d.]+ correos · [\d.]+ ventas? · recibe hoy \d+% de las visitas · \d+% de ser la mejor/);
  assert.ok(html.includes('✓ va ganando'));
  assert.strictEqual(els['ru-aprende-empty'].style.display, 'none');
  assert.strictEqual(els['ru-aprende-nota'].textContent, '9 pruebas corriendo');
  assert.strictEqual(els['ru-aprende'].hidden, false);
  // El dueño, 1-ene-2027: «saca todas las decididas del dashboard». La que se decide sale sola, y sin ninguna corriendo se
  // va la tarjeta entera. Los resultados no se borran: siguen en el resumen de siempre.
  ctx.r.pruebas.forEach((p, i) => { if (i > 1) p.estado = 'decidida'; });
  vm.runInContext('pintarRuletaAprende(r)', ctx);
  assert.strictEqual((els['ru-aprende-pruebas'].innerHTML.match(/class="ru-ap"/g) || []).length, 2);
  assert.strictEqual(els['ru-aprende-nota'].textContent, '2 pruebas corriendo');
  assert.ok(!/decidida|ganó</i.test(els['ru-aprende-pruebas'].innerHTML));
  const solo = RP.corriendo(ctx.r);
  assert.deepStrictEqual([solo.pruebas.length, solo.decididas, ctx.r.pruebas.length], [2, 7, 9]);
  ctx.r.pruebas.forEach(p => { p.estado = 'decidida'; });
  vm.runInContext('pintarRuletaAprende(r)', ctx);
  assert.strictEqual(els['ru-aprende'].hidden, true);
  // Sin datos todavía: el aviso.
  vm.runInContext('pintarRuletaAprende(null)', ctx);
  assert.strictEqual(els['ru-aprende-empty'].style.display, 'block');
  assert.strictEqual(els['ru-aprende-pruebas'].innerHTML, '');
});

test('IA DEUS: lee las pruebas con ruleta_aprende', async () => {
  const src = leer('services/asistente.js');
  assert.match(src, /name: 'ruleta_aprende'/);
  assert.match(SERVER, /pruebasRuleta: \(\) => pruebasRuleta\.resumen\(\),/);
  const a = require('../services/asistente');
  const datos = { 'asistente.json': { revisiones: { dia: '2026-12-23', horas: [9, 13] } } };
  const st = { load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
  const h = nuevo();
  await dia(h, { momento: { a: 0.11, c: 0.15 } }, 600);
  const llamadas = [];
  const respuestas = [
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'tu_r', name: 'ruleta_aprende', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Va arrancando.' }] },
  ];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-23T15:00:00Z'), configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => { llamadas.push(JSON.parse(JSON.stringify(params))); const x = respuestas.shift(); if (!x) throw new Error('no esperaba otra llamada'); return x; },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: Date.parse('2026-12-23T15:00:00Z') }),
    pruebasRuleta: () => h.s.resumen(),
  });
  await asis.mensaje('¿Cómo van las pruebas de la ruleta?');
  await asis.esperar();
  assert.ok(llamadas[0].tools.some(t => t.name === 'ruleta_aprende'));
  const res = JSON.parse(llamadas[1].messages.at(-1).content[0].content);
  assert.deepStrictEqual(res.pruebas.map(p => p.clave), ['momento', 'correo', 'aviso', 'diseno', 'interes', 'reloj', 'usar', 'afuera', 'dedo']);
  assert.match(res.nota, /Con menos de 150 por versión todavía es suerte/);
});

test('las que eligió el dueño (30-dic-2026): el contador abajo y «Usarlo ahora» quedan para todos desde ese día', async () => {
  // «dejémosla abajo no más» y «usarlo ahora, déjalo, es mejor».
  assert.deepStrictEqual(RP.PRUEBAS.reloj.elegida, { version: 'b', fecha: '2026-12-30' });
  assert.deepStrictEqual(RP.PRUEBAS.usar.elegida, { version: 'b', fecha: '2026-12-30' });
  const antes = RP.configDe(RP.normalizar(null, '2026-12-29'));
  assert.strictEqual(antes.reloj.ganador, null, 'antes de ese día sigue la prueba');
  const c = RP.configDe(RP.normalizar(null, '2026-12-30'));
  assert.deepStrictEqual(c.reloj, { pesos: { b: 1 }, ganador: 'b' });
  assert.deepStrictEqual(c.usar, { pesos: { b: 1 }, ganador: 'b' });
  assert.strictEqual(c.correo.ganador, null, 'las demás siguen aprendiendo');
  assert.strictEqual(c.momento.ganador, null);
  // Un servidor que arrancó el 29 la aplica en la cuenta del día 30, sin reiniciarse, con la seguridad que llevaba.
  const h = nuevo('2026-12-29');
  await dia(h, { reloj: { a: 0.16, b: 0.18, c: 0.14 } }, 1200);
  h.reloj.dia = '2026-12-30';
  const cfg = await h.s.config();
  assert.strictEqual(cfg.reloj.ganador, 'b');
  const r = (await h.s.resumen()).pruebas.find(p => p.clave === 'reloj');
  assert.strictEqual(r.estado, 'decidida');
  assert.ok(r.ganador.porElDueno && typeof r.ganador.seguridad === 'number', JSON.stringify(r.ganador));
  // Sin llegar al 95% no se dice un %: lo que juntó cada versión, en personas (el dueño: «no por %, por gente»).
  assert.ok(r.ganador.seguridad < 0.95);
  assert.match(r.texto, /^La eligió el dueño el 30-dic: B \(abajo\)\. Ahora la ven todos \(Abajo de todo, antes de «No, gracias»\)\. Hasta ese día: A \(sobre la ruleta\), dejaron su correo \d+ de \d+ personas y compraron \d+; B \(abajo\), dejaron su correo \d+ de \d+ y compraron \d+; C \(en la etiqueta\), dejaron su correo \d+ de \d+ y compraron \d+\.$/);
  // Una que ya ganó sola no se pisa.
  const ya = RP.normalizar({ pruebas: { usar: { ganador: { version: 'a', fecha: '2026-12-28', seguridad: 0.97 } } } }, '2026-12-30');
  assert.strictEqual(RP.configDe(ya).usar.ganador, 'a');
});

test('el correo de la ruleta lo cerró el dueño el 30-dic-2026 con la A (abajo), y con 95% el panel sí dice el %', () => {
  // «esas cosas que no venden nada, sácalas» y «dale las 3»: arriba juntaba lo mismo y vendía la mitad.
  assert.deepStrictEqual(CORREO_ELEGIDA, { version: 'a', fecha: '2026-12-30' });
  RP.PRUEBAS.correo.elegida = CORREO_ELEGIDA;
  try {
    assert.strictEqual(RP.configDe(RP.normalizar(null, '2026-12-29')).correo.ganador, null);
    const st = RP.normalizar(null, '2026-12-29');
    st.pruebas.correo.dias['2026-12-28'] = { a: { n: 586, correos: 111, ventas: 8 }, b: { n: 537, correos: 111, ventas: 4 } };
    RP.evaluar(st, '2026-12-30', {});
    assert.deepStrictEqual(RP.configDe(st).correo, { pesos: { a: 1 }, ganador: 'a' });
    const t = RP.resumenDe(st, '2026-12-30').pruebas.find(x => x.clave === 'correo').texto;
    assert.match(t, /^La eligió el dueño el 30-dic: A \(abajo\)\. Ahora la ven todos \(Abajo de la ruleta \(la de antes\)\)\. Hasta ese día: A \(abajo\), dejaron su correo 111 de 586 personas y compraron 8; B \(arriba\), dejaron su correo 111 de 537 y compraron 4\.$/);
    // Con 95% o más sí lo dice, sin las cuentas.
    const seg = RP.normalizar({ pruebas: { usar: { ganador: { version: 'b', fecha: '2026-12-30', seguridad: 0.96, porElDueno: true } } } }, '2026-12-30');
    assert.match(RP.resumenDe(seg, '2026-12-30').pruebas.find(x => x.clave === 'usar').texto, /^La eligió el dueño el 30-dic: B \(usarlo ahora\), con 96% de ser la mejor\. Ahora la ven todos \([^)]*\)\.$/);
  } finally { delete RP.PRUEBAS.correo.elegida; }
  // La ruleta: la ganadora manda sobre la versión que la persona ya tenía guardada.
  assert.ok(HTML.includes('function asignarPrueba(t) {\n    var g = ganadorPrueba(t); if (g) return g;'));
});
