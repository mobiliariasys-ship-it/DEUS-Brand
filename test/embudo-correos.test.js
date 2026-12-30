'use strict';
// «📩 Embudo de correos» (pedido del dueño, 30-dic-2026: «armar las cuatro»; la cuarta, «una tarjeta en la sección Ruleta
// del panel, con este mismo recorrido semana a semana, partiendo por Instagram»). Ver services/embudo-correos.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const F = require('../services/fichas');
const E = require('../services/embudo-correos');

const B = F.BITS;
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const PANEL = leer('admin.html');
const SERVER = leer('server.js');

function servicio(hoy) {
  const guardado = {};
  const s = F.servicio({ load: async k => guardado[k] || null, save: async (k, v) => { guardado[k] = JSON.parse(JSON.stringify(v)); }, hoy: () => hoy, esperaGuardarMs: 1 });
  return { s, guardado };
}
const bits = b => Object.keys(B).filter(k => b & B[k]).sort();

test('la ficha anota cómo vio la ruleta, por qué camino dejó su correo, si se fue antes de 3 s y el aviso de abajo', async () => {
  const { s, guardado } = servicio('2026-12-31');
  const ev = async (id, ...l) => { for (const e of l) await s.evento(id, e); return (await s.lista()).find(x => x === (s._ultima = x)) && (await s.lista()); };
  await ev('aaaaaaaaaa01', 'fuente:ig', 'accion:ruleta-vista', 'accion:ruleta-vista-inicio', 'accion:ruleta-giro', 'accion:ruleta-giro-inicio');
  await ev('aaaaaaaaaa02', 'fuente:ig', 'accion:ruleta-no-sale-1', 'accion:ruleta-vista', 'accion:ruleta-vista-vuelta', 'accion:ruleta-abajo-vista');
  await ev('aaaaaaaaaa03', 'fuente:google', 'accion:ruleta-abajo-vista', 'accion:ruleta-vista', 'accion:ruleta-vista-abajo', 'accion:ruleta-giro', 'accion:ruleta-giro-abajo');
  await ev('aaaaaaaaaa04', 'fuente:ig', 'accion:ruleta-no-sale-0', 'accion:ruleta-no-sale-0-luego', 'accion:ruleta-no-visto');
  // El cupón y el checkout no son caminos: llegan con su premio o ya están comprando.
  await ev('aaaaaaaaaa05', 'fuente:ig', 'accion:ruleta-vista', 'accion:ruleta-vista-cupon', 'accion:ruleta-vista-checkout', 'accion:ruleta-giro-cupon', 'accion:ruleta-segunda-interes');
  await ev('aaaaaaaaaa06', 'fuente:ig', 'accion:ruleta-vista', 'accion:ruleta-vista-interes', 'accion:ruleta-giro-interes', 'accion:ruleta-vista-pestana', 'accion:ruleta-vista-barra', 'accion:ruleta-giro-salida');
  const por = Object.fromEntries((await s.lista()).map((x, i) => ['f' + (i + 1), bits(x.b)]));
  assert.deepStrictEqual(por, {
    f1: ['CORREO_RULETA', 'CORREO_SOLA', 'SOLA', 'VIO'],
    f2: ['AVISO', 'SE_FUE', 'VIO', 'VUELTA'],
    f3: ['AVISO', 'CORREO_ELLOS', 'CORREO_RULETA', 'ELLOS', 'TOCO_AVISO', 'VIO'],
    f4: ['SE_FUE'],
    f5: ['VIO'],
    f6: ['CORREO_VUELTA', 'ELLOS', 'VIO', 'VUELTA']
  });
  // Los bits nuevos se guardan y se leen igual (la ficha guarda b como número).
  await s.guardarYa();
  const otra = F.servicio({ load: async k => guardado[k] || null, save: async () => {}, hoy: () => '2026-12-31', esperaGuardarMs: 1 });
  assert.deepStrictEqual((await otra.lista()).map(x => bits(x.b)), Object.values(por));
  // Los de antes siguen igual.
  assert.deepStrictEqual([B.APP, B.MOVIL, B.PC, B.CORREO_RULETA, B.CONTACTO_CHECKOUT, B.COMPRO, B.COMPRO_OTRA], [1, 2, 4, 8, 16, 32, 64]);
  assert.strictEqual(new Set(Object.values(B)).size, Object.keys(B).length, 'cada bit una sola vez');
});

test('semanas de lunes a domingo, la de hoy primero; la del 31-dic va partida para que cada columna cuente a las mismas personas', () => {
  assert.deepStrictEqual(['2026-12-28', '2026-12-30', '2027-01-03', '2027-01-04', '2027-02-01'].map(E.lunesDe), ['2026-12-28', '2026-12-28', '2026-12-28', '2027-01-04', '2027-02-01']);
  assert.deepStrictEqual([E.etiqueta('2026-12-28', '2027-01-03'), E.etiqueta('2027-01-04', '2027-01-10'), E.etiqueta('2026-12-31', '2026-12-31')], ['28 dic – 3 ene', '4–10 ene', '31–31 dic']);
  assert.throws(() => E.resumen([], {}), /falta hoy/);
  // Hoy (30-dic): las fichas parten el 28 y todavía no se sabe cómo la vieron.
  const antes = [{ d: '2026-12-28', f: 'i', b: B.CORREO_RULETA, v: 'rpcb.rpma' }, { d: '2026-12-30', f: 'i', b: 0, v: 'rpca' }, { d: '2026-12-29', f: 'g', b: 0, v: '' }, { d: '2026-11-10', f: 'i', b: 0, v: '' }];
  const r0 = E.resumen(antes, { hoy: '2026-12-30' });
  assert.deepStrictEqual(r0.semanas, [{ desde: '2026-12-28', hasta: '2026-12-30', enCurso: true, completa: false, etiqueta: '28–30 dic', conDetalle: false }]);
  assert.deepStrictEqual(r0.porGrupo.instagram[0], {
    llegaron: 2, vieron: 2, vieronDe100: 100, correos: 1, correosDe100QueLaVieron: 50, correosDe100QueLlegaron: 50, compraron: 0,
    conCorreo: { personas: 1, compraron: 0 }, sinCorreo: { personas: 1, compraron: 0 }
  }, 'antes del 31-dic «vio la ruleta» sale de haber entrado a la prueba del correo, y no hay detalle');
  assert.deepStrictEqual(r0.grupos.map(g => g.clave), ['instagram', 'resto', 'todos']);
  assert.strictEqual(r0.porGrupo.todos[0].llegaron, 3);
  assert.match(r0.texto, /^Todavía son pocas personas de Instagram/);
  // El 1-ene: «31 dic – 1 ene» va primero, con detalle, y «28–30 dic» aparte, sin él.
  const ahora = antes.concat([{ d: '2026-12-31', f: 'i', b: B.VIO | B.SOLA, v: '' }, { d: '2027-01-01', f: 'i', b: B.SE_FUE, v: '' }]);
  const r1 = E.resumen(ahora, { hoy: '2027-01-01' });
  assert.deepStrictEqual(r1.semanas.map(w => [w.etiqueta, w.enCurso, w.conDetalle]), [['31 dic – 1 ene', true, true], ['28–30 dic', false, false]]);
  assert.deepStrictEqual(r1.porGrupo.instagram.map(x => [x.llegaron, !!x.detalle]), [[2, true], [2, false]]);
  // Dos semanas después: las semanas de lunes a domingo, y la vieja (ya completa) sigue partida.
  const luego = ahora.concat([{ d: '2027-01-05', f: 'i', b: 0, v: '' }, { d: '2027-01-12', f: 'g', b: 0, v: '' }]);
  const r2 = E.resumen(luego, { hoy: '2027-01-13' });
  assert.deepStrictEqual(r2.semanas.map(w => [w.etiqueta, w.completa, w.conDetalle]), [['11–13 ene', false, true], ['4–10 ene', true, true], ['31 dic – 3 ene', false, true], ['28–30 dic', false, false]]);
  // Las semanas que las fichas (45 días) ya no tienen completas no salen.
  const r3 = E.resumen(luego, { hoy: '2027-02-12' });
  assert.deepStrictEqual(r3.semanas.map(w => w.etiqueta), ['11–17 ene', '5–10 ene'], 'la más vieja parte el día de su primera ficha');
});

test('cuenta el recorrido por persona: Instagram, el resto y todos, con los correos de cada camino y las compras', () => {
  const l = [];
  const poner = (n, x) => { for (let i = 0; i < n; i++) l.push(Object.assign({ d: '2027-01-04', f: 'i', v: '' }, x)); };
  poner(300, { b: B.SE_FUE });                                   // se fueron antes de 3 s
  poner(20, { b: B.SE_FUE | B.VIO | B.VUELTA });                 // se fueron, pero volvieron y la vieron: no cuentan como idos
  poner(500, { b: B.VIO | B.SOLA | B.AVISO });                   // la vieron sola, no dejaron su correo, vieron el aviso
  poner(80, { b: B.VIO | B.SOLA | B.CORREO_SOLA | B.CORREO_RULETA });
  poner(40, { b: B.VIO | B.SOLA | B.AVISO | B.TOCO_AVISO | B.ELLOS | B.CORREO_ELLOS | B.CORREO_RULETA | B.COMPRO });
  poner(60, { b: 0 });                                           // se quedaron y no la vieron (tenían otra ventana)
  poner(50, { f: 'g', b: B.VIO | B.SOLA | B.CORREO_SOLA | B.CORREO_RULETA });
  poner(3, { b: B.COMPRO });
  const r = E.resumen(l, { hoy: '2027-01-06' });
  const ig = r.porGrupo.instagram[0];
  assert.deepStrictEqual([ig.llegaron, ig.vieron, ig.correos, ig.compraron], [1003, 640, 120, 43]);
  assert.deepStrictEqual([ig.vieronDe100, ig.correosDe100QueLaVieron, ig.correosDe100QueLlegaron], [64, 19, 12]);
  assert.deepStrictEqual([ig.conCorreo, ig.sinCorreo], [{ personas: 120, compraron: 40 }, { personas: 883, compraron: 3 }]);
  assert.deepStrictEqual(ig.detalle, {
    seFueron: 300, seFueronDe100: 30,
    caminos: [
      { clave: 'sola', nombre: 'Se abrió sola al entrar', vieron: 620, correos: 80, de100: 13 },
      { clave: 'vuelta', nombre: 'Volvió a salir más tarde', vieron: 20, correos: 0, de100: 0 },
      { clave: 'ellos', nombre: 'La abrieron ellos (pestaña o aviso de abajo)', vieron: 40, correos: 40, de100: 100 }
    ],
    aviso: { vieron: 540, tocaron: 40, de100: 7 }
  });
  assert.deepStrictEqual([r.porGrupo.resto[0].llegaron, r.porGrupo.resto[0].correos], [50, 50]);
  const todos = r.porGrupo.todos[0];
  assert.deepStrictEqual([todos.llegaron, todos.vieron, todos.correos, todos.detalle.caminos[0].vieron], [1053, 690, 170, 670]);
  // En personas y partiendo por Instagram (el dueño: «no por %, por gente»).
  assert.strictEqual(r.texto, 'Esta semana llegaron 1.003 personas por Instagram: 640 vieron la ruleta y 120 dejaron su correo (19 de cada 100 que la vieron). 300 se fueron antes de 3 s sin verla. Cuando se abre sola dejan su correo 13 de cada 100; cuando la abren ellos, 100.');
  // Con la semana anterior, la compara; un lunes temprano, cuenta la anterior.
  const r2 = E.resumen(l.concat(Array.from({ length: 40 }, () => ({ d: '2027-01-12', f: 'i', b: B.VIO | B.CORREO_RULETA, v: '' }))), { hoy: '2027-01-12' });
  assert.match(r2.texto, /^Esta semana llegaron 40 personas por Instagram: 40 vieron la ruleta y 40 dejaron su correo \(100 de cada 100 que la vieron\)\. La semana anterior fueron 19 de cada 100\./);
  const r3 = E.resumen(l.concat([{ d: '2027-01-12', f: 'i', b: 0, v: '' }]), { hoy: '2027-01-12' });
  assert.match(r3.texto, /^Del 4–10 ene llegaron 1\.003 personas por Instagram/);
  // Sin datos de contacto: solo cuentas.
  assert.ok(!/@|\+56|rut/i.test(JSON.stringify(r)));
});

test('aguanta 50.000 fichas: una sola pasada, en milisegundos', () => {
  let seed = 3; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const l = [];
  for (let i = 0; i < 50000; i++) {
    const b = (rnd() < 0.6 ? B.VIO | B.SOLA : 0) | (rnd() < 0.12 ? B.CORREO_RULETA | B.CORREO_SOLA : 0) | (rnd() < 0.25 ? B.SE_FUE : 0) | (rnd() < 0.3 ? B.AVISO : 0) | (rnd() < 0.01 ? B.COMPRO : 0);
    l.push({ d: F.sumarDias('2027-01-20', -Math.floor(rnd() * 45)), f: rnd() < 0.8 ? 'i' : 'g', b, p: 0, s: 1, v: rnd() < 0.5 ? 'rpca.rpma' : '' });
  }
  const t0 = process.hrtime.bigint();
  const r = E.resumen(l, { hoy: '2027-01-20' });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 250, ms + ' ms');
  // 6 semanas: la del 31-dic va en dos columnas.
  assert.deepStrictEqual(r.semanas.map(w => w.etiqueta), ['18–20 ene', '11–17 ene', '4–10 ene', '31 dic – 3 ene', '28–30 dic', '21–27 dic', '14–20 dic']);
  const total = r.porGrupo.todos.reduce((s, x) => s + x.llegaron, 0);
  assert.ok(total > 40000 && total <= 50000, String(total));
});

test('el panel la muestra en Ruleta, partiendo por Instagram, y el servidor la entrega a la IA y a las métricas', () => {
  // Va arriba de «La ruleta aprende», en la sección Ruleta.
  const sec = PANEL.indexOf('<section id="sec-ruleta">'), emb = PANEL.indexOf('<div class="ru-mom" id="ru-emb">'), ap = PANEL.indexOf('<div class="ru-mom" id="ru-aprende">');
  assert.ok(sec > 0 && emb > sec && ap > emb);
  assert.ok(PANEL.includes('    pintarEmbudoCorreos();\n    pintarRuletaAprende(ruleta.pruebas);\n'));
  // pintarEmbudo (sin «Correos») es el embudo de ventas del Dashboard: una función con el mismo nombre lo pisaría.
  assert.deepStrictEqual([(PANEL.match(/function pintarEmbudo\(/g) || []).length, (PANEL.match(/function pintarEmbudoCorreos\(/g) || []).length], [1, 1]);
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
  const el = id => (els[id] = els[id] || { id, style: {}, textContent: '', innerHTML: '', tHead: { innerHTML: '' }, tBodies: [{ innerHTML: '' }] });
  const ctx = vm.createContext({ els, document: { getElementById: el } });
  vm.runInContext("var embGrupo = 'instagram', ruleta = null;\n" + ['esc', 'num0', 'pintarEmbudoCorreos'].map(extraer).join('\n'), ctx);
  // Sin datos: el aviso de vacío.
  vm.runInContext('pintarEmbudoCorreos()', ctx);
  assert.strictEqual(els['ru-emb-empty'].style.display, 'block');
  const l = [];
  for (let i = 0; i < 200; i++) l.push({ d: '2027-01-05', f: i < 170 ? 'i' : 'g', b: B.VIO | B.SOLA | (i % 5 ? 0 : B.CORREO_RULETA | B.CORREO_SOLA), v: '' });
  for (let i = 0; i < 90; i++) l.push({ d: '2026-12-28', f: 'i', b: i % 3 ? 0 : B.CORREO_RULETA, v: 'rpca' });
  ctx.ruleta = { embudo: E.resumen(l, { hoy: '2027-01-06' }) };
  vm.runInContext('pintarEmbudoCorreos()', ctx);
  assert.strictEqual(els['ru-emb-empty'].style.display, 'none');
  assert.ok(els['ru-emb-g'].innerHTML.startsWith('<button type="button" class="on" onclick="pintarEmbudoCorreos(\'instagram\')">Instagram</button>'));
  assert.match(els['ru-emb-texto'].textContent, /^Esta semana llegaron 170 personas por Instagram/);
  assert.strictEqual(els['t-ru-emb'].tHead.innerHTML, '<tr><th></th><th>4–6 ene<small>va en curso</small></th><th>28–30 dic</th></tr>');
  const cuerpo = els['t-ru-emb'].tBodies[0].innerHTML;
  assert.strictEqual((cuerpo.match(/<tr/g) || []).length, 12);
  assert.ok(cuerpo.includes('<td>Llegaron</td><td><b>170</b></td><td><b>90</b></td>'));
  assert.ok(cuerpo.includes('<td>Se abrió sola al entrar</td><td><b>34 de 170</b><small>20 de 100</small></td><td><b>—</b></td>'), 'la columna de antes del 31-dic no tiene cómo la vieron');
  assert.ok(cuerpo.includes('<tr class="clave"><td>Dejaron su correo<small>de 100 que la vieron</small></td><td><b>34</b><small>20 de 100</small></td><td><b>30</b><small>33 de 100</small></td></tr>'));
  vm.runInContext("pintarEmbudoCorreos('resto')", ctx);
  assert.ok(els['ru-emb-g'].innerHTML.includes('class="on" onclick="pintarEmbudoCorreos(\'resto\')"'));
  assert.ok(els['t-ru-emb'].tBodies[0].innerHTML.includes('<td>Llegaron</td><td><b>30</b></td>'));
  // El servidor: en la respuesta de la ruleta del panel, en su ruta de métricas (solo lectura) y en la herramienta de la IA.
  assert.ok(SERVER.includes("try { embudo = await embudoCorreos(); } catch (e) { console.error('[embudo-correos]:', e.message); }"));
  assert.ok(SERVER.includes('pruebasTienda, embudo });'));
  assert.ok(/app\.get\('\/admin\/metricas\/embudo-correos', async \(req, res\) => \{\n  if \(!claveMetricasOk\(req, res\)\) return;/.test(SERVER));
  assert.ok(SERVER.includes('  embudoCorreos: () => embudoCorreos(),'));
  assert.ok(leer('services/asistente.js').includes('try { embudo = await embudoCorreos(); } catch (e) { embudo = null; }'));
});
