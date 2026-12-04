'use strict';
// Mapa de clics y scroll del panel (pedido del dueño, 4-dic-2026: "que la IA
// del dashboard estudie mis movimientos de clics y de scroll para ver dónde más
// paso en el celular y en el escritorio, me recomiende cómo reestructurar y te
// envíe la información a ti para optimizar el diseño"). Cuida que:
//  - el panel mida, por aparato, solo cuentas (nunca textos ni datos de clientes);
//  - el servidor bote lo que no corresponde y resuma lo útil para la IA;
//  - la IA lo use para recomendar y deje pedidos de diseño a Claude Code;
//  - Claude Code los pueda leer (GET /admin/metricas/panel) y sepa que debe hacerlo.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const u = require('../services/uso-panel');
const a = require('../services/asistente');

const RAIZ = path.join(__dirname, '..');
const ADMIN = fs.readFileSync(path.join(RAIZ, 'admin.html'), 'utf8');
const SRV = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const T0 = Date.parse('2026-12-04T16:05:00Z');

test('el mapa solo guarda cuentas válidas: bota textos, nombres y claves raras, y pone techo', () => {
  const m = u.normalizarMapa({
    el: { 'sec-pedidos>verPedido': 4, 'sec-graficos>#chartConv': 2, 'sec-pedidos>Juan Pérez': 3, 'sec-x>a b': 1, 'sec-ads>irA:sec-ads': 999999 },
    muerto: { top: 3, 'Juan Pérez': 1 },
    rabia: { 'sec-ads': 1 },
    tercio: { arriba: 2, medio: 5, abajo: 9, izquierda: 1 },
    scroll: { pant10: 85, vueltas: 2, otra: 5 },
    prof: { 3: 1, 9: 2, 10: 4 },
    ses: { n: 2, seg: 300, clic1n: 2, clic1seg: 20, clic1pant10: 30, ip: 1 },
    ruta: { 'sec-ruleta>sec-graficos': 2, 'sec-ruleta>Juan': 1 },
    pasa: { 'sec-cascada': 3 }, llega: { 'sec-ruleta': 1 },
    secreto: { x: 1 }
  });
  assert.deepStrictEqual(m.el, { 'sec-pedidos>verPedido': 4, 'sec-graficos>#chartConv': 2, 'sec-ads>irA:sec-ads': 5000 });
  assert.deepStrictEqual(m.muerto, { top: 3 });
  assert.deepStrictEqual(m.tercio, { arriba: 2, medio: 5, abajo: 9 });
  assert.deepStrictEqual(m.scroll, { pant10: 85, vueltas: 2 });
  assert.deepStrictEqual(m.prof, { 3: 1, 9: 2 });
  assert.deepStrictEqual(Object.keys(m.ses).sort(), ['clic1n', 'clic1pant10', 'clic1seg', 'n', 'seg']);
  assert.deepStrictEqual(m.ruta, { 'sec-ruleta>sec-graficos': 2 });
  assert.ok(!('secreto' in m));
  const muchos = {};
  for (let i = 0; i < 80; i++) muchos['sec-a>f' + i] = 1;
  assert.strictEqual(Object.keys(u.normalizarMapa({ el: muchos }).el).length, 60, 'máximo 60 por grupo');
  // Un día con solo mapa (sin secciones) también entra.
  assert.deepStrictEqual(u.normalizar({ '2026-12-04': { m: { muerto: { top: 1 } } } }), { '2026-12-04': { s: {}, m: { muerto: { top: 1 } } } });
  assert.deepStrictEqual(u.normalizarNombres({ top: 'Dashboard', 'sec-utilmes': 'Por mes', 'sec-x': '<img src=x onerror=alert(1)>', 'Juan Pérez': 'x' }), { top: 'Dashboard', 'sec-utilmes': 'Por mes' });
});

test('el resumen por aparato: promedios por visita, zona de la pantalla, lo que más toca, lo que pasa de largo y los recorridos', () => {
  const r = u.resumir({
    movil: {
      actualizado: 'x', nombres: { top: 'Dashboard', 'sec-pedidos': 'Pedidos', 'sec-cascada': 'Cascada' },
      dias: {
        '2026-12-04': { s: { 'sec-pedidos': { n: 2 } }, m: {
          ses: { n: 2, seg: 600, clic1n: 2, clic1seg: 30, clic1pant10: 120 },
          scroll: { pant10: 160, vueltas: 6 }, prof: { 2: 1, 8: 1 },
          tercio: { arriba: 1, medio: 4, abajo: 5 },
          el: { 'sec-pedidos>verPedido': 7, 'top>abrirIA': 2 }, muerto: { top: 3 }, rabia: { 'sec-pedidos': 1 },
          pasa: { 'sec-cascada': 4 }, llega: { 'sec-pedidos': 2 }, ruta: { 'top>sec-pedidos': 2 }
        } },
        '2026-12-03': { s: { 'sec-pedidos': { c: 1 } }, m: { ses: { n: 2, seg: 120 }, prof: { 5: 2 } } },
        '2026-11-01': { s: {}, m: { ses: { n: 50 } } }   // más de 14 días: no cuenta
      }
    }
  }, T0);
  const m = r.movil.mapa;
  assert.strictEqual(m.sesiones, 4);
  assert.strictEqual(m.minutosPorSesion, 3);
  assert.strictEqual(m.segundosHastaElPrimerClic, 15);
  assert.strictEqual(m.pantallasQueBajaAntesDelPrimerClic, 6);
  assert.strictEqual(m.pantallasQueBajaPorSesion, 4);
  assert.strictEqual(m.vueltasBuscandoPorSesion, 1.5);
  assert.deepStrictEqual(m.hastaDondeLlega, { 'menos del 40% de la página': '25%', 'del 40 al 70%': '50%', 'más del 70%': '25%' });
  assert.deepStrictEqual(m.clicsPorZonaDeLaPantalla, { arriba: '10%', medio: '40%', abajo: '50%' });
  assert.deepStrictEqual(m.controlesQueMasToca[0], { seccion: 'Pedidos', control: 'verPedido', clics: 7 });
  assert.deepStrictEqual(m.clicsQueNoHacenNada, [{ seccion: 'Dashboard', clics: 3 }]);
  assert.deepStrictEqual(m.clicsRepetidosDeFrustracion, [{ seccion: 'Pedidos', veces: 1 }]);
  assert.deepStrictEqual(m.seccionesQuePasaDeLargo, [{ seccion: 'Cascada', veces: 4 }]);
  assert.deepStrictEqual(m.seccionesALasQueLlegaScrolleando, [{ seccion: 'Pedidos', veces: 2 }]);
  assert.deepStrictEqual(m.deUnaSeccionAOtra, [{ de: 'Dashboard', a: 'Pedidos', veces: 2 }]);
  assert.strictEqual(r.movil.secciones[0].nombre, 'Pedidos');
  assert.match(r.nota, /vueltasBuscando/);
  assert.match(r.nota, /Con menos de 3 sesiones/);
});

test('el servicio guarda los nombres del menú por aparato', async () => {
  const base = {};
  const s = u.servicio({ load: async (k, f) => base[k] || f, save: async (k, d) => { base[k] = d; }, ahora: () => T0 });
  await s.guardar('pc', { '2026-12-04': { s: { top: { v: 30 } }, m: { ses: { n: 1, seg: 30 } } } }, { top: 'Dashboard', 'sec-ads': 'Ads' });
  assert.deepStrictEqual(base[u.CLAVE].pc.nombres, { top: 'Dashboard', 'sec-ads': 'Ads' });
  const r = await s.resumen();
  assert.strictEqual(r.pc.secciones[0].nombre, 'Dashboard');
  assert.strictEqual(r.pc.mapa.sesiones, 1);
});

test('el panel mide clics y scroll sin leer textos: el control va por su función o su id', () => {
  for (const g of ["marcarMapa('el'", "marcarMapa('muerto'", "marcarMapa('rabia'", "marcarMapa('tercio'", "marcarMapa('scroll','vueltas')", "marcarMapa('scroll','pant10'", "marcarMapa('pasa'", "marcarMapa('llega'", "marcarMapa('ruta'", "marcarMapa('prof'", "marcarMapa('ses','n')"]) {
    assert.ok(ADMIN.includes(g), g);
  }
  const acc = ADMIN.slice(ADMIN.indexOf('function accionUso(t){'), ADMIN.indexOf('function accionUso(t){') + 900);
  assert.ok(acc.length > 100);
  assert.ok(!/textContent|innerText|innerHTML|\.value\b/.test(acc), 'nunca lee el texto de lo que se toca');
  assert.match(ADMIN, /dias:USO\.dias,nombres:nombresUso\(\)/, 'manda los nombres del menú');
  assert.match(ADMIN, /if\(el!==raiz\) return;/, 'solo el scroll de la página (el menú se mueve solo)');
  assert.match(ADMIN, /if\(t-SCR\.salto<2000\) return;/, 'saltar con el menú no cuenta como scroll del dueño');
  assert.match(ADMIN, /📐 Lo que le pidió a Claude Code para el panel/);
});

// ── La IA: recomienda y le deja pedidos a Claude Code ──
const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
function armarIA(respuestas, st) {
  const datos = st || {};
  const pedidos = [];
  const asis = a.crearAsistente({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => T0, configurado: () => true, horas: [], horaLectura: null, web: false,
    crear: async p => { pedidos.push(JSON.parse(JSON.stringify(p))); const r = respuestas.shift(); if (!r) throw new Error('no esperaba otra llamada'); return r; },
    juntarDatos: async () => a.armarDatos({ resumen: {}, usoPanel: { movil: { diasConUso: 5, mapa: { sesiones: 9, pantallasQueBajaAntesDelPrimerClic: 6 } } } })
  });
  return { asis, pedidos, datos };
}
const PEDIDO = { titulo: 'Subir Pedidos al principio en el celular', detalle: 'En el celular, poner la sección Pedidos justo bajo el Dashboard.', dato: 'En el celular baja 6 pantallas antes de su primer clic, casi siempre en Pedidos.', aparato: 'movil', prioridad: 'alta' };

test('la IA deja un pedido de diseño para Claude Code; se ve en el panel, en su contexto y en lo que lee Claude Code', async () => {
  const h = armarIA([conHerramientas(usar('pedir_cambio_panel', PEDIDO)), texto('Le pedí a Claude Code subir Pedidos en el celular.'), texto('Ok.')]);
  await h.asis.mensaje('¿cómo ordenarías el panel en el celular?');
  await h.asis.esperar();
  const res = JSON.parse(h.pedidos[1].messages.at(-1).content[0].content);
  assert.match(res.nota, /guardado para Claude Code/);
  const st = await h.asis.estado();
  assert.strictEqual(st.disenos.length, 1);
  assert.deepStrictEqual({ ...st.disenos[0], id: 0, fecha: '' }, { id: 0, fecha: '', titulo: PEDIDO.titulo, detalle: PEDIDO.detalle, dato: PEDIDO.dato, aparato: 'movil', prioridad: 'alta' });
  const pd = await h.asis.pedidosDiseno();
  assert.strictEqual(pd.pendientes.length, 1);
  assert.strictEqual(pd.pendientes[0].estado, 'pendiente');
  // En el turno siguiente la IA ve sus pedidos pendientes (para no repetirlos).
  await h.asis.mensaje('gracias');
  await h.asis.esperar();
  const ctx = h.pedidos[2].messages.at(-1).content.map(c => c.text || '').join('\n');
  assert.match(ctx, /Tus pedidos de diseño del panel para Claude Code, todavía pendientes/);
  assert.match(ctx, /\(04-12, movil, alta\) «Subir Pedidos al principio en el celular»/);
  // El dueño lo descarta desde el panel (×).
  await h.asis.borrarMemoria(st.disenos[0].id);
  assert.strictEqual((await h.asis.estado()).disenos.length, 0);
  assert.strictEqual((await h.asis.pedidosDiseno()).cerradosRecientes[0].estado, 'descartado');
});

test('pedir_cambio_panel valida: sin dato no va, no se repite, y la IA cierra los que se hicieron', async () => {
  const h = armarIA([
    conHerramientas(usar('pedir_cambio_panel', { titulo: 'Algo', detalle: 'Mover algo.' }, 'sin-dato'), usar('pedir_cambio_panel', PEDIDO, 'ok'), usar('pedir_cambio_panel', { ...PEDIDO, titulo: PEDIDO.titulo.toUpperCase() }, 'repetido')),
    texto('Listo.')
  ]);
  await h.asis.mensaje('mejora el panel');
  await h.asis.esperar();
  const res = h.pedidos[1].messages.at(-1).content;
  assert.strictEqual(res[0].is_error, true);
  assert.match(res[0].content, /el dato de usoDelPanel que lo respalda/);
  assert.ok(!res[1].is_error);
  assert.strictEqual(res[2].is_error, true);
  assert.match(res[2].content, /Ya está pedido/);
  const id = (await h.asis.estado()).disenos[0].id;
  const h2 = armarIA([conHerramientas(usar('pedir_cambio_panel', { cerrar: id, estado: 'hecho' })), texto('Cerrado.')], h.datos);
  await h2.asis.mensaje('ya se hizo lo de Pedidos');
  await h2.asis.esperar();
  assert.strictEqual((await h2.asis.estado()).disenos.length, 0);
  assert.strictEqual((await h2.asis.pedidosDiseno()).cerradosRecientes[0].estado, 'hecho');
});

test('la IA sabe estudiar el mapa y Claude Code sabe dónde leerlo', () => {
  assert.match(a.SISTEMA, /su «mapa» de clics y scroll/);
  assert.match(a.SISTEMA, /recomiéndale cómo reestructurar el panel, siempre con el dato y separando celular de PC/);
  assert.match(a.SISTEMA, /al alcance del pulgar/);
  assert.match(a.SISTEMA, /déjale el pedido a Claude Code \(quien programa la web y el panel\) con pedir_cambio_panel/);
  assert.ok(a.HERRAMIENTAS.some(t => t.name === 'pedir_cambio_panel'));
  assert.match(SRV, /app\.get\('\/admin\/metricas\/panel', async \(req, res\) => \{\n  if \(!claveMetricasOk\(req, res\)\) return;/);
  assert.match(SRV, /pedidosDeLaIA: await asistente\.pedidosDiseno\(\)/);
  assert.match(SRV, /usoPanel\.guardar\(req\.body && req\.body\.dispositivo, req\.body && req\.body\.dias, req\.body && req\.body\.nombres\)/);
  const claude = fs.readFileSync(path.join(RAIZ, 'CLAUDE.md'), 'utf8');
  assert.match(claude, /## Diseño del panel: mirá cómo lo usa el dueño ANTES de tocar admin\.html/);
  assert.match(claude, /curl -sS https:\/\/deusbrand\.cl\/admin\/metricas\/panel/);
});
