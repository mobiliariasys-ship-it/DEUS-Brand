'use strict';
// La IA DEUS busca en el «Dashboard de envíos» de Starken (pedido del dueño,
// 4-dic-2026: «que los busque en el dashboard de envíos, así sé rápido en qué
// estado está y cuántos días de atraso lleva»). El marcador DEUS → Starken,
// tocado en starken.cl/historial, lee la tabla del dashboard y la manda por
// envios-starken.html a /admin/envios-starken; la IA la consulta con
// envios_starken (y buscar_pedido también la mira). Datos inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const e = require('../services/envios-starken');
const a = require('../services/asistente');

const RAIZ = path.join(__dirname, '..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
// Viernes 4-dic-2026, 15:40 en Chile.
const AHORA = Date.parse('2026-12-04T18:40:00Z');

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
// Como las manda envios-starken.html (lo que leyó el marcador del dashboard).
const DASHBOARD = [
  { of: '900000101', emision: '02-12-2026', cliente: 'Tomás Herrera', estado: 'Origen', monto: '$5.930', alerta: '⚠ Sin moverse: 2 días en Origen' },
  { of: '900000102', emision: '02-12-2026', cliente: 'Juan Morales', estado: 'Origen', monto: '$5.020', alerta: '⚠ Sin moverse: 2 días en Origen' },
  { of: '900000103', emision: '27-11-2026', cliente: 'Pablo Rojas Rojas', estado: 'Destino', monto: '$4.160', alerta: '⚠ Atrasado: 7 días sin entregarse' },
  { of: '900000104', emision: '04-12-2026', cliente: 'Fernanda Núñez', estado: 'Tránsito', monto: '$5.020', alerta: '' },
  { of: '900000105', emision: '20-11-2026', cliente: 'Andrés Bravo', estado: 'Entregado', monto: '$4.160', alerta: '' }
];

test('limpia lo que llega: N° OF, fecha, estado del dashboard, monto y alerta; descarta lo que no es un envío', () => {
  const f = e.normalizarFilas([
    { of: 'OF-900000101', emision: '02-12-2026', cliente: '  Tomás   Herrera ', estado: 'En sucursal de origen', monto: '$5.930', alerta: '⚠ Sin moverse: 2 días en Origen', rut: '11.111.111-1', telefono: '+56 9 0000 0000' },
    { of: '12', cliente: 'x', estado: 'Origen' },
    null, 'basura'
  ]);
  assert.deepStrictEqual(f, [{ of: '900000101', emision: '2026-12-02', cliente: 'Tomás Herrera', estado: 'Origen', monto: 5930, alerta: 'Sin moverse: 2 días en Origen' }]);
  assert.ok(!JSON.stringify(f).includes('11.111.111') && !JSON.stringify(f).includes('+56'), 'solo las columnas del dashboard');
  // Los nombres de estado de Starken caen en los del dashboard.
  for (const [s, c] of [['En tránsito', 'Tránsito'], ['En sucursal de destino', 'Destino'], ['En reparto', 'Reparto'], ['Entregado', 'Entregado'],
    ['Contacto/Termino', 'Contacto/Término'], ['No entregado', 'Contacto/Término'], ['Anulado', 'Anulado']]) assert.strictEqual(e.estadoCanon(s), c, s);
  assert.strictEqual(e.fechaISO('2/12/26'), '2026-12-02');
  assert.strictEqual(e.fechaISO('2026-12-02'), '2026-12-02');
  assert.strictEqual(e.fechaISO('31-02-2026'), '', 'fecha imposible');
  assert.throws(() => e.normalizarFilas('x'), e.ErrorEnvios);
});

test('días desde la emisión y días de atraso (hábiles, pasado el plazo normal de 3 días hábiles)', () => {
  // Emitido el viernes 27-nov: el plazo vence el miércoles 2-dic; el viernes 4 lleva 2 días hábiles de atraso.
  assert.deepStrictEqual(e.dias({ emision: '2026-11-27', estado: 'Destino' }, AHORA), { diasDesdeEmision: 7, diasHabiles: 5, debiaLlegar: '2026-12-02', diasAtraso: 2 });
  // Emitido el miércoles 2-dic: todavía en plazo (vence el lunes 7).
  assert.deepStrictEqual(e.dias({ emision: '2026-12-02', estado: 'Origen' }, AHORA), { diasDesdeEmision: 2, diasHabiles: 2, debiaLlegar: '2026-12-07', diasAtraso: 0 });
  // Entregado: sin atraso que contar.
  assert.strictEqual(e.dias({ emision: '2026-11-20', estado: 'Entregado' }, AHORA).diasAtraso, undefined);
  assert.deepStrictEqual(e.dias({ estado: 'Origen' }, AHORA), {}, 'sin fecha no inventa días');
  // El día se cuenta en Chile: a las 22:00 del 4-dic en Chile ya es 5-dic en UTC.
  assert.strictEqual(e.hoyChile(Date.parse('2026-12-05T01:00:00Z')), '2026-12-04');
});

test('guarda el dashboard y busca por nombre (una parte, sin tildes) o por N° OF', async () => {
  const st = almacen();
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  const r = await s.guardar(DASHBOARD);
  assert.deepStrictEqual(r, { ok: true, recibidos: 5, sinEntregar: 4, entregados: 1, conAlerta: 3, guardados: 5 });
  for (const q of ['juan morales', 'MORALES', 'mora', 'Moralés']) {
    const b = await s.buscar(q);
    assert.strictEqual(b.total, 1, q);
    assert.strictEqual(b.envios[0].of, '900000102', q);
  }
  const juan = (await s.buscar('juan morales')).envios[0];
  assert.strictEqual(juan.estado, 'Origen');
  assert.strictEqual(juan.diasDesdeEmision, 2);
  assert.strictEqual(juan.alerta, 'Sin moverse: 2 días en Origen');
  const pablo = (await s.buscar('900000103')).envios[0];
  assert.strictEqual(pablo.cliente, 'Pablo Rojas Rojas');
  assert.strictEqual(pablo.diasAtraso, 2);
  assert.strictEqual((await s.buscar('fernanda nunez')).total, 1, 'sin tildes');
  assert.strictEqual((await s.buscar('ana')).total, 0, '«ana» no encuentra a «Fernanda»: cada palabra es el comienzo de una del nombre');
  // Un segundo nombre que en Starken no está: aproximado. Con dos palabras no se afloja.
  const aprox = await s.buscar('Juan Pablo Morales');
  assert.deepStrictEqual([aprox.total, aprox.aproximado, aprox.envios[0].of], [1, true, '900000102']);
  assert.strictEqual((await s.buscar('juan morales')).aproximado, undefined, 'exacto');
  assert.strictEqual((await s.buscar('juan soto')).total, 0, 'con dos palabras tienen que calzar las dos');
  assert.strictEqual((await s.buscar('pedro ignacio morales')).total, 0, 'calza 1 de 3: no alcanza');
  assert.strictEqual((await s.buscar('pedro morales')).total, 0);
  await assert.rejects(s.buscar('ab'), e.ErrorEnvios);
  // Queda guardado para después de un reinicio.
  const otro = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  assert.strictEqual((await otro.buscar('herrera')).total, 1);
});

test('al ponerlo al día se actualiza el estado; el resumen cuenta solo lo del último dashboard', async () => {
  const st = almacen();
  let ahora = AHORA - 26 * 3600000;
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => ahora });
  await s.guardar(DASHBOARD.concat([{ of: '900000002', emision: '10-11-2026', cliente: 'Viejo Envío', estado: 'Destino', alerta: '' }]));
  ahora = AHORA;
  await s.guardar([
    Object.assign({}, DASHBOARD[2], { estado: 'Entregado', alerta: '' }),
    DASHBOARD[0], DASHBOARD[1], DASHBOARD[3], DASHBOARD[4]
  ]);
  const pablo = (await s.buscar('pablo rojas')).envios[0];
  assert.strictEqual(pablo.estado, 'Entregado');
  assert.strictEqual(pablo.alerta, null, 'la alerta vieja se borra');
  assert.strictEqual(pablo.diasAtraso, undefined);
  // El que ya no sale en el dashboard se puede buscar, pero no cuenta como sin entregar.
  assert.strictEqual((await s.buscar('viejo envio')).total, 1);
  const res = await s.resumen();
  assert.strictEqual(res.total, 5);
  assert.deepStrictEqual(res.porEstado, { Origen: 2, Entregado: 2, 'Tránsito': 1 });
  assert.strictEqual(res.sinEntregar, 3);
  assert.deepStrictEqual(res.atrasados.map(x => x.of).sort(), ['900000101', '900000102'], 'los con alerta, aunque estén en plazo');
  assert.strictEqual(res.horasDesde, 0);
});

// 12-dic-2026 (el dueño: «que se actualicen bien los entregados o no
// entregados, algunos de esos ya fueron entregados»): el dashboard sin
// actualizar volvía a traer «Destino ⚠ Atrasado» de envíos ya entregados.
test('un envío entregado no vuelve atrás con un dashboard viejo, y entregado no tiene alerta', async () => {
  const st = almacen();
  let ahora = AHORA - 26 * 3600000;
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => ahora });
  await s.guardar([Object.assign({}, DASHBOARD[2], { estado: 'Entregado', alerta: '' }), DASHBOARD[0]]);
  ahora = AHORA;
  // El dashboard, sin actualizar: Pablo «en Destino» y atrasado.
  await s.guardar([DASHBOARD[2], DASHBOARD[0]]);
  const pablo = (await s.buscar('pablo rojas')).envios[0];
  assert.strictEqual(pablo.estado, 'Entregado');
  assert.strictEqual(pablo.alerta, null);
  assert.strictEqual(pablo.diasAtraso, undefined);
  const res = await s.resumen();
  assert.deepStrictEqual(res.atrasados.map(x => x.of), ['900000101'], 'Pablo ya no sale como atrasado');
  assert.strictEqual(res.sinEntregar, 1);
  // Uno que llega entregado pero con la alerta vieja pegada: la alerta no corre.
  await s.guardar([{ of: '900000106', emision: '23-11-2026', cliente: 'Rosa Lagos', estado: 'Entregado', alerta: '⚠ Atrasado: 18 días sin entregarse' }]);
  assert.strictEqual((await s.buscar('rosa lagos')).envios[0].alerta, null);
  assert.strictEqual(st.datos[e.CLAVE].filas.find(f => f.of === '900000106').alerta, undefined);
  // Los que no están terminados sí se mueven en cualquier sentido (un reparto fallido vuelve a destino).
  await s.guardar([Object.assign({}, DASHBOARD[0], { estado: 'Reparto' })]);
  await s.guardar([Object.assign({}, DASHBOARD[0], { estado: 'Destino' })]);
  assert.strictEqual((await s.buscar('tomas herrera')).envios[0].estado, 'Destino');
});

test('los envíos de hace más de 150 días se borran y nunca se guardan más de 3000', async () => {
  const st = almacen();
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  await s.guardar([{ of: '900000001', emision: '01-06-2026', cliente: 'Muy Viejo', estado: 'Entregado' }, DASHBOARD[0]]);
  assert.deepStrictEqual(st.datos[e.CLAVE].filas.map(f => f.of), ['900000101']);
  await assert.rejects(s.guardar([{ of: '1', cliente: 'nada' }]), /No encontré envíos/);
});

// ── En el servidor ──

test('server.js recibe el dashboard con la clave del panel y se lo pasa a la IA', () => {
  const server = leer('server.js');
  assert.match(server, /const enviosStarken = enviosStarken_\.servicio\(\{ load: persist\.load, save: persist\.save \}\);/);
  const i = server.indexOf("app.post('/admin/envios-starken'");
  assert.ok(i > 0, 'falta la ruta');
  assert.match(server.slice(i, i + 200), /if \(!clavePanelOk\(req, res\)\) return;/);
  assert.match(server, /buscarEnvios: texto => enviosStarken\.buscar\(texto\),/);
  assert.match(server, /resumenEnvios: async \(\) => \(\{ \.\.\.\(await enviosStarken\.resumen\(\)\), lecturaDeEtiquetas: await etiquetasStarken\.estado\(\)/);
  // Netlify pasa /admin/* al servidor.
  assert.match(leer('netlify.toml'), /from = "\/admin\/\*"/);
});

test('envios-starken.html guarda con la clave del panel, sin dejar los nombres en el historial', () => {
  const html = leer('envios-starken.html');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /var CLAVE = 'deus-admin-key';/, 'la misma clave que guarda admin.html');
  assert.match(html, /fetch\('\/admin\/envios-starken\?clave=' \+ encodeURIComponent\(clave\)/);
  assert.match(html, /history\.replaceState\(null, '', location\.pathname \+ location\.search\)/);
  assert.match(html, /var o = \{ of: r\[0\], emision: r\[1\], cliente: r\[2\], estado: r\[3\], monto: r\[4\] \};/, 'el mismo orden que arma el marcador');
  assert.match(html, /if \(r\[6\] === 1\) o\.alDia = true;/);
  assert.match(html, /body: JSON\.stringify\(\{ filas: filas, haceMin: haceMin \}\)/);
  assert.match(leer('server.js'), /enviosStarken\.guardar\(b\.filas, \{ haceMin: b\.haceMin \}\)/);
});

// ── El marcador en starken.cl/historial ──

const marcador = () => leer('starken.html').match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
const funcion = (codigo, nombre) => {
  const i = codigo.search(new RegExp('function ' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = codigo.indexOf('{', i); k < codigo.length; k++) {
    if (codigo[k] === '{') prof++;
    else if (codigo[k] === '}' && --prof === 0) return codigo.slice(i, k + 1);
  }
};

test('en el Historial el marcador lee el dashboard y abre envios-starken.html (antes de buscar datos de un pedido)', () => {
  const codigo = marcador();
  const i = codigo.indexOf("if (/historial/i.test(location.pathname)) { pasarHistorial(true); return; }");
  assert.ok(i > 0, 'reconoce el Historial');
  assert.ok(i < codigo.indexOf('no encontré datos'), 'no pide los datos de un pedido en el Historial');
  const f = funcion(codigo, 'pasarHistorial');
  assert.match(f, /window\.open\(url, '_blank'\)/);
  assert.match(f, /var url = 'https:\/\/deusbrand\.cl\/envios-starken\.html#d=' \+ b;/);
  assert.match(f, /return \[f\.of, f\.emision \|\| '', f\.cliente \|\| '', f\.estado \|\| '', f\.monto \|\| '', f\.alerta === undefined \? null : f\.alerta, f\.vivo \? 1 : 0\];/);
  assert.match(f, /var datos = \{ v: 2, a: hace, f: /, 'manda hace cuántos minutos se actualizó el dashboard');
  assert.match(f, /norm\(cand\[i\]\.textContent\) === 'dashboard de envios'/, 'si está cerrado, abre el dashboard');
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(codigo), 'el marcador no manda nada por su cuenta');
  // Instalado (sin comentarios ni sangrías) sigue siendo JavaScript válido.
  const instalado = codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s+/gm, '');
  assert.doesNotThrow(() => new Function(instalado));
  assert.match(leer('starken.html'), /en Starken → <b>Historial<\/b>, toca el marcador/, 'las instrucciones lo explican');
});

test('el encabezado del dashboard dice qué columna es cada cosa', () => {
  const codigo = marcador();
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const COLS = new Function('return ' + /var COLS = (\[[\s\S]*?\]\]);/.exec(codigo)[1])();
  const mapear = new Function('COLS', 'norm', 'return ' + funcion(codigo, 'mapear'))(COLS, norm);
  assert.deepStrictEqual(mapear(['N° OF', 'EMISIÓN', 'DÍAS', 'CLIENTE', 'ESTADO', 'MONTO', 'ALERTA']), { of: 0, emision: 1, cliente: 3, estado: 4, monto: 5, alerta: 6 });
  assert.strictEqual(mapear(['Producto', 'Precio']), null, 'otra tabla no sirve');
});

test('en el Historial el estado de hoy (la tabla de Starken) gana al del dashboard sin actualizar', () => {
  const codigo = marcador();
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const fabrica = new Function('norm', 'var envios = {}, cuantos = 0;' + funcion(codigo, 'sumar') + funcion(codigo, 'canon') + funcion(codigo, 'alDia') +
    'return function (filas) { filas.forEach(sumar); var l = []; for (var n in envios) l.push(alDia(envios[n])); return l; };');
  const armarLista = filas => fabrica(norm)(filas);
  const porOf = l => Object.fromEntries(l.map(f => [f.of, f]));
  // Primero el dashboard y después la tabla de Starken (sin columna de alerta, sin nombres)…
  const dash = [
    { of: '900000103', emision: '27-11-2026', cliente: 'Pablo Rojas', estado: 'Destino', monto: '$2.970', alerta: '⚠ Atrasado: 14 días sin entregarse' },
    { of: '900000101', emision: '02-12-2026', cliente: 'Tomás Herrera', estado: 'Origen', monto: '$5.930', alerta: '⚠ Atrasado: 9 días sin entregarse' },
    { of: '900000102', emision: '02-12-2026', cliente: 'Juan Morales', estado: 'Origen', monto: '$5.020', alerta: '⚠ Atrasado: 9 días sin entregarse' }
  ];
  const starken = [
    { of: '900000103', estado: 'ENTREGADO' },
    { of: '900000101', estado: 'EN REPARTO' },
    { of: '900000102', estado: 'En sucursal de origen' }
  ];
  for (const filas of [dash.concat(starken), starken.concat(dash)].map(x => x.map(f => Object.assign({}, f)))) {
    const l = porOf(armarLista(filas));
    assert.strictEqual(l['900000103'].estado, 'ENTREGADO', 'entregado, aunque el dashboard diga Destino');
    assert.strictEqual(l['900000103'].alerta, '', 'sin la alerta de atraso');
    assert.strictEqual(l['900000103'].cliente, 'Pablo Rojas', 'el nombre sigue siendo el del dashboard');
    assert.strictEqual(l['900000101'].estado, 'EN REPARTO');
    assert.strictEqual(l['900000101'].alerta, '', 'la alerta era del estado viejo');
    assert.strictEqual(l['900000102'].estado, 'Origen', 'mismo estado: queda el del dashboard');
    assert.strictEqual(l['900000102'].alerta, '⚠ Atrasado: 9 días sin entregarse', 'y su alerta sigue');
  }
  // Solo el dashboard (sin la tabla de Starken a la vista): queda como está, salvo un entregado con alerta.
  const solo = porOf(armarLista([Object.assign({}, dash[0]), { of: '900000105', cliente: 'Andrés Bravo', estado: 'Entregado', alerta: '⚠ Atrasado: 3 días' }]));
  assert.strictEqual(solo['900000103'].estado, 'Destino');
  assert.strictEqual(solo['900000103'].alerta, '⚠ Atrasado: 14 días sin entregarse');
  assert.strictEqual(solo['900000105'].alerta, '');
  assert.match(funcion(codigo, 'pasarHistorial'), /for \(var n in envios\) lista\.push\(alDia\(envios\[n\]\)\);/);
});

// ── Los estados, solos (27-dic-2026, el dueño: «pedirle su reseña… pero solo cuando le llegue la banda a su casa») ──
// La tabla del Historial de Starken tiene «Estado de pago» al lado de «Seguimiento», que es el del envío (revisado en su código).
const HISTORIAL = ['', 'N° OF', 'Fecha emisión', 'Destinatario', 'Estado de pago', 'Seguimiento', 'Monto', 'Acciones', ''];

test('el «Estado de pago» de Starken no es el estado del envío: ni en el marcador, ni en el servidor, ni lo que ya quedó guardado', async () => {
  const codigo = marcador();
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const COLS = new Function('return ' + /var COLS = (\[[\s\S]*?\]\]);/.exec(codigo)[1])();
  const mapear = new Function('COLS', 'norm', 'return ' + funcion(codigo, 'mapear'))(COLS, norm);
  assert.deepStrictEqual(mapear(HISTORIAL), { of: 1, emision: 2, cliente: 3, estado: 5, monto: 6 });
  for (const t of ['Pagado', 'PAGADA', 'Por pagar', 'Contado', 'Pendiente de pago']) assert.strictEqual(e.estadoCanon(t), '', t);
  for (const [t, c] of [['Emitido', 'Origen'], ['Transito', 'Tránsito'], ['En Reparto', 'Reparto'], ['Destino', 'Destino'], ['Entregado', 'Entregado']]) assert.strictEqual(e.estadoCanon(t), c, t);
  const st = almacen();
  st.datos['envios-starken.json'] = { actualizado: '2026-12-03T10:00:00.000Z', filas: [{ of: '900000101', cliente: 'Tomás Herrera', emision: '2026-12-02', estado: 'Pagado' }, { of: '900000102', cliente: 'Juan Morales', emision: '2026-12-02', estado: 'Entregado' }] };
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  assert.deepStrictEqual((await s.cuentaPorEstado(30)).porEstado, { 'sin estado': 1, Entregado: 1 });
});

test('el script del Chrome del dueño lee el Historial: N°, fecha, destinatario y en qué va; nada más', () => {
  const u = leer('deus-starken.user.js');
  const plano = funcion(u, 'plano'), norm = funcion(u, 'norm');
  const [columnas, filasDe, siguiente] = new Function(norm + plano + funcion(u, 'columnas') + funcion(u, 'filasDe') + funcion(u, 'siguiente') + 'return [columnas, filasDe, siguiente];')();
  const celdas = l => l.map(t => ({ textContent: t }));
  const doc = (titulos, filas) => ({ querySelectorAll: q => (q === '.ant-table-thead th' ? celdas(titulos) : q === '.ant-table-tbody > tr.ant-table-row' ? filas.map(f => ({ children: celdas(f) })) : []) });
  const d = doc(HISTORIAL, [['', '285356930', '24-12-2026', ' Persona  Uno ', 'PAGADO', 'Entregado', '$5.930', 'Descargar Etiqueta', ''], ['', '285356931', '24-12-2026', 'Persona Dos', 'POR PAGAR', 'En Reparto', '$5.930', '', ''], ['', 'x', '', '', '', '', '', '', '']]);
  const c = columnas(d);
  assert.deepStrictEqual([c.of, c.emision, c.cliente, c.estado], [1, 2, 3, 5]);
  assert.deepStrictEqual(filasDe(d, c), [{ of: '285356930', emision: '24-12-2026', cliente: 'Persona Uno', estado: 'Entregado', alDia: true }, { of: '285356931', emision: '24-12-2026', cliente: 'Persona Dos', estado: 'En Reparto', alDia: true }]);
  assert.strictEqual(columnas(doc(HISTORIAL.filter(x => x !== 'Seguimiento'), [])).estado, -1, 'sin «Seguimiento» no inventa: no toma el estado de pago');
  const li = (cls, dis) => ({ querySelector: () => ({ className: cls, getAttribute: () => String(!!dis), querySelector: () => 'boton' }) });
  assert.deepStrictEqual([siguiente(li('ant-pagination-next')), siguiente(li('ant-pagination-next ant-pagination-disabled', true)), siguiente({ querySelector: () => null })], ['boton', null, null]);
  // Tiene versión nueva (Tampermonkey lo actualiza solo), no corre dentro del cuadro escondido y no pide permisos nuevos.
  const v = /@version\s+([\d.]+)/.exec(u)[1];
  assert.ok(v.split('.').map(Number)[1] >= 1 && u.includes("var VERSION = '" + v + "'"), v);
  assert.match(u, /if \(window\.top !== window\.self\) return;/);
  assert.deepStrictEqual(u.match(/@(grant|connect)\s+\S+/g).map(x => x.split(/\s+/)[1]), ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest', 'deusbrand.cl']);
  assert.ok(!/gateway|api\.starken/.test(u), 'solo lee la página que el dueño ve con su cuenta');
  assert.match(u, /if \(\/cart\|checkout\|\\\/error\\\/pay\/i\.test\(location\.pathname\)\) return;/, 'nunca pagando');
  assert.doesNotThrow(() => new Function(u));
});

test('queda anotado cómo le fue leyendo solo, sin nombres, y los entregados quedan con su día', async () => {
  const st = almacen();
  let t = AHORA;
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => t });
  await s.anotarLectura({ v: '1.1.0', motivo: 'sin-sesion', detalle: '' }, null);
  assert.deepStrictEqual((await s.cuentaPorEstado(30)).soloDesdeElChrome, { cuando: '2026-12-04T18:40:00.000Z', ok: false, version: '1.1.0', motivo: 'sin-sesion', detalle: '', ultimaBuena: null });
  const r = await s.guardar([{ of: '900000101', emision: '02-12-2026', cliente: 'Tomás Herrera', estado: 'Entregado', alDia: true }, { of: '900000102', emision: '02-12-2026', cliente: 'Juan Morales', estado: 'Transito', alDia: true }], { haceMin: 0 });
  await s.anotarLectura({ v: '1.1.0', paginas: 1 }, r);
  const c = await s.cuentaPorEstado(30);
  assert.deepStrictEqual(c.porEstado, { Entregado: 1, 'Tránsito': 1 });
  assert.deepStrictEqual([c.soloDesdeElChrome.ok, c.soloDesdeElChrome.leidos, c.soloDesdeElChrome.entregados, c.soloDesdeElChrome.paginas], [true, 2, 1, 1]);
  assert.ok(!/Herrera|Morales/.test(JSON.stringify(c)));
  assert.strictEqual(s.filasEnMemoria().find(f => f.of === '900000101').entregado, '2026-12-04');
  t += 3 * 86400000;
  await s.guardar([{ of: '900000101', emision: '02-12-2026', cliente: 'Tomás Herrera', estado: 'Entregado', alDia: true }], { haceMin: 0 });
  assert.strictEqual(s.filasEnMemoria().find(f => f.of === '900000101').entregado, '2026-12-04', 'el día es el primero en que se vio');
  assert.match(leer('server.js'), /if \(solo && Array\.isArray\(b\.filas\) && !b\.filas\.length\) return res\.json\(await enviosStarken\.anotarLectura\(solo, null\)\);/);
});

// ── En la IA ──

const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
async function conDashboard() {
  const st = almacen();
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  await s.guardar(DASHBOARD);
  return s;
}
function armar({ respuestas = [], ...extra } = {}) {
  const st = almacen();
  st.datos['asistente.json'] = { revisiones: { dia: '2026-12-04', horas: [9, 13] } };
  const llamadas = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => AHORA, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => {
      llamadas.push(JSON.parse(JSON.stringify(params)));
      const r = respuestas.shift();
      if (!r) throw new Error('la prueba no esperaba otra llamada');
      return r;
    },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: AHORA }),
    ...extra
  });
  return { asis, st, llamadas };
}
const resultado = (h, n = 1) => JSON.parse(h.llamadas[n].messages.at(-1).content[0].content);

test('envios_starken: la IA encuentra al cliente con su estado y días de atraso, y no lo guarda', async () => {
  const s = await conDashboard();
  const h = armar({
    buscarEnvios: q => s.buscar(q), resumenEnvios: () => s.resumen(),
    respuestas: [conHerramientas(usar('envios_starken', { texto: 'Juan Pablo Morales' })), texto('Está en Starken como Juan Morales, en Origen.')]
  });
  await h.asis.mensaje('¿cómo va el envío de Juan Pablo Morales?');
  await h.asis.esperar();
  // En Starken está como «Juan Morales» (sin el Pablo): lo encuentra igual, avisando que es aproximado.
  const juan = resultado(h);
  assert.strictEqual(juan.envios[0].of, '900000102');
  assert.strictEqual(juan.envios[0].estado, 'Origen');
  assert.match(juan.nota, /calzan en todas las palabras menos una/);

  const h2 = armar({
    buscarEnvios: q => s.buscar(q), resumenEnvios: () => s.resumen(),
    respuestas: [conHerramientas(usar('envios_starken', { texto: 'pablo rojas' })), texto('Va en Destino con 2 días de atraso.')]
  });
  await h2.asis.mensaje('¿y el de pablo rojas?');
  await h2.asis.esperar();
  const r = resultado(h2);
  assert.strictEqual(r.envios[0].estado, 'Destino');
  assert.strictEqual(r.envios[0].diasDesdeEmision, 7);
  assert.strictEqual(r.envios[0].diasAtraso, 2);
  assert.strictEqual(r.envios[0].debiaLlegar, '2026-12-02');
  assert.match(r.nota, /no lo guardes en tu memoria/);
  assert.match(r.nota, /plazo normal de Starken de 3 días hábiles/);
  assert.ok(!JSON.stringify(h2.st.datos['asistente.json'].memoria || []).includes('Rodney'), 'no queda en su memoria');
});

// 12-dic-2026 (el dueño: «que le diga una actualización breve del estado… y en
// cuánto llegará según la zona, sabiendo que salen desde Calera de Tango»).
test('envios_starken: cada envío va con su llegada estimada y el link de seguimiento, y la IA arma la actualización breve', async () => {
  const st = almacen();
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => AHORA });
  await s.agregarEtiquetas([{ of: '900000103', cliente: 'Pablo Rojas Rojas', comuna: 'CONCEPCION', emision: '27/11/2026', entrega: '01/12/2026' }]);
  await s.guardar(DASHBOARD, { haceMin: 2 * 1440 });
  const h = armar({
    buscarEnvios: q => s.buscar(q), resumenEnvios: () => s.resumen(),
    respuestas: [conHerramientas(usar('envios_starken', { texto: 'pablo rojas' })), texto('Al 2 dic iba en la sucursal de Concepción.')]
  });
  await h.asis.mensaje('¿en qué va el pedido de pablo rojas?');
  await h.asis.esperar();
  const r = resultado(h);
  const pablo = r.envios[0];
  assert.strictEqual(pablo.llegada.destino, 'Concepción, Biobío');
  assert.match(pablo.llegada.significa, /sucursal de Starken de su ciudad/);
  assert.match(pablo.llegada.plazoZona, /Calera de Tango/);
  assert.strictEqual(pablo.llegada.segunStarken, 'la etiqueta dice entrega normal el mar 1-dic');
  assert.match(pablo.llegada.ojo, /ya debía haber llegado: puede que ya esté entregado/, 'su estado es de hace 2 días');
  assert.strictEqual(pablo.seguimiento, 'https://starken.cl/seguimiento?codigo=900000103');
  assert.match(r.nota, /los estados son de cuando se actualizó su dashboard/);
  assert.match(r.nota, /«↻ Actualizar»/);
  // El prompt le pide la actualización breve para el cliente, sin inventar movimientos.
  const sistema = JSON.stringify(h.llamadas[0].system);
  assert.match(sistema, /actualización breve que pueda reenviarle al cliente/);
  assert.match(sistema, /Nunca inventes horas, sucursales ni movimientos/);
});

test('envios_starken sin texto: el resumen con los atrasados; sin datos, cómo cargarlos', async () => {
  const s = await conDashboard();
  const h = armar({
    buscarEnvios: q => s.buscar(q), resumenEnvios: () => s.resumen(),
    respuestas: [conHerramientas(usar('envios_starken', {})), texto('Hay 3 para revisar.')]
  });
  await h.asis.mensaje('¿qué envíos van atrasados?');
  await h.asis.esperar();
  const r = resultado(h);
  assert.strictEqual(r.sinEntregar, 4);
  assert.strictEqual(r.atrasados[0].cliente, 'Pablo Rojas Rojas', 'el más atrasado primero');

  const vacio = armar({ respuestas: [conHerramientas(usar('envios_starken', { texto: 'morales' })), texto('Primero carga el dashboard.')] });
  await vacio.asis.mensaje('¿cómo va el envío de morales?');
  await vacio.asis.esperar();
  assert.match(resultado(vacio).nota, /script de etiquetas de su Gmail .*marcador «DEUS → Starken» en Starken → Historial/);
});

test('buscar_pedido también mira el dashboard: si compró por otro lado, igual aparece su envío', async () => {
  const s = await conDashboard();
  const h = armar({
    buscarPedidos: async () => ({ total: 0, pedidos: [] }),
    buscarEnvios: q => s.buscar(q),
    respuestas: [conHerramientas(usar('buscar_pedido', { texto: 'morales' })), texto('Está en Starken, en Origen.')]
  });
  await h.asis.mensaje('busca a morales');
  await h.asis.esperar();
  const r = resultado(h);
  assert.deepStrictEqual(r.pedidos, []);
  assert.strictEqual(r.enStarken[0].of, '900000102');
  assert.match(r.nota, /No está en los pedidos de la web/);
});

test('las instrucciones de la IA le dicen cuándo usar envios_starken', () => {
  const tool = a.HERRAMIENTAS.find(x => x.name === 'envios_starken');
  assert.ok(tool, 'la herramienta existe');
  assert.match(tool.description, /No trae RUT, teléfono ni dirección/);
  assert.match(tool.description, /no lo guardes en tu memoria/);
  assert.match(leer('services', 'asistente.js'), /cuántos días de atraso lleva, búscalo con envios_starken/);
});

// ── Pedidos pagados que ya salen despachados en Starken (4-dic-2026) ──
// El dueño: la IA le recordaba a cada rato «10 pedidos pagados sin enviar»
// que ya había mandado (solo no tocó «Avisar al cliente»).

const pp = require('../services/pedidos-panel');
const bp = require('../services/buscar-pedido');
const pedidoWeb = (nombre, fecha, extra = {}) => ({
  preference_id: 'pref-' + nombre.toLowerCase().replace(/[^a-z]+/g, ''), created_at: fecha, status: 'paid', color: 'negra', total: 68990,
  customer: { name: nombre, email: 'x@ejemplo.cl' }, shipping: { carrier: 'Starken', address: { commune: 'Ñuñoa', region: '13|Metropolitana', address: 'Calle Inventada 123' } }, ...extra
});

test('mismo cliente: el nombre de Starken suele ir más corto, pero tienen que calzar nombre y apellido', () => {
  assert.ok(e.mismoCliente('Juan Pablo Morales Rojas', 'Juan Morales'));
  assert.ok(e.mismoCliente('Fernanda Núñez', 'FERNANDA NUNEZ SOTO'));
  assert.ok(e.mismoCliente('María de la Fuente', 'Maria Fuente'), 'sin las partículas');
  assert.ok(!e.mismoCliente('Juan Morales', 'Juan Soto'));
  assert.ok(!e.mismoCliente('Juan', 'Juan Morales'), 'con una sola palabra no alcanza');
  assert.ok(!e.mismoCliente('Ana Rojas', 'Mariana Rojas'));
});

test('cruza cada pedido pagado con su envío: mismo cliente, emitido desde el día del pedido, un envío por pedido', () => {
  const filas = [
    { of: '900000201', cliente: 'Juan Morales', emision: '2026-12-02', estado: 'Origen' },
    { of: '900000202', cliente: 'Fernanda Núñez', emision: '2026-11-20', estado: 'Entregado' },
    { of: '900000203', cliente: 'Andrés Bravo', emision: '2026-12-03', estado: 'Anulado' }
  ];
  const r = e.cruzarPedidos([
    { nombre: 'Juan Pablo Morales', fecha: '2026-12-01T22:00:00Z' },   // emitido al día siguiente → sí
    { nombre: 'Juan Pablo Morales', fecha: '2026-12-02T13:00:00Z' },   // segunda compra: el envío ya es del primero
    { nombre: 'Fernanda Núñez', fecha: '2026-12-01T15:00:00Z' },       // el envío es de antes del pedido → no
    { nombre: 'Andrés Bravo', fecha: '2026-12-01T15:00:00Z' },         // anulado → no
    { nombre: 'Pedro Soto', fecha: 'x' }
  ], filas);
  assert.deepStrictEqual(r.map(f => f && f.of), ['900000201', null, null, null, null]);
  // Pedido a las 22:30 del 1-dic en Chile (ya 2-dic en UTC): un envío del 1-dic también sirve.
  assert.strictEqual(e.cruzarPedidos([{ nombre: 'Juan Morales', fecha: '2026-12-02T01:30:00Z' }], [{ of: '900000204', cliente: 'Juan Morales', emision: '2026-12-01', estado: 'Origen' }])[0].of, '900000204');
  // Más de 21 días después ya no es de ese pedido.
  assert.strictEqual(e.cruzarPedidos([{ nombre: 'Juan Morales', fecha: '2026-10-01T15:00:00Z' }], filas)[0], null);
});

test('el panel ya no cuenta como «por enviar» los que salen despachados en Starken', () => {
  const pedidos = [
    pedidoWeb('Juan Pablo Morales', '2026-11-29T14:00:00Z'),
    pedidoWeb('Fernanda Núñez', '2026-12-03T14:00:00Z')
  ];
  const sin = pp.armar(pedidos, []);
  assert.strictEqual(sin.filter(p => p.pagado && !p.enviado).length, 2);
  const con = pp.armar(pedidos, [], 15, [{ of: '900000201', cliente: 'Juan Morales', emision: '2026-12-01', estado: 'Tránsito' }]);
  const juan = con.find(p => p.nombre === 'Juan Pablo Morales');
  assert.strictEqual(juan.enviado, true);
  assert.strictEqual(juan.starken, null, 'sin el botón para llenar Starken otra vez');
  assert.deepStrictEqual(juan.enStarken, { of: '900000201', estado: 'Tránsito', emision: '2026-12-01' });
  assert.strictEqual(con.filter(p => p.pagado && !p.enviado).length, 1, 'queda solo el que de verdad falta');
  // Lo que ve la IA.
  const d = a.armarDatos({ pedidos: con, ahoraMs: AHORA });
  assert.strictEqual(d.operacion.pagadosSinEnviar, 1);
  assert.strictEqual(d.operacion.despachadosSegunStarken, 1);
  // Y el panel lo muestra con el estado de Starken.
  // (desde el 5-dic-2026, con el N° de seguimiento a la vista, no solo al pasar el mouse)
  assert.match(leer('admin.html'), /: p\.enStarken \? '<span class="ped-of" title="N° de seguimiento de Starken[^\n]*🚚 ' \+ esc\(p\.enStarken\.estado \|\| 'Starken'\) \+ ' · <b>' \+ esc\(p\.enStarken\.of \|\| ''\) \+ '<\/b><\/span>'/);
  const server = leer('server.js');
  assert.strictEqual((server.match(/pedidosPanel\.armar\(pedidos, metrics\.ventasDesde\(pedidosPanel\.ventasDesdeParaCruzar\(pedidos\)\), 15, enviosStarken\.filasEnMemoria\(\)\)/g) || []).length, 2, 'el panel y la IA');
  assert.match(server, /buscarPedido_\.buscar\(pedidos, texto, \{ ventasDesde: metrics\.ventasDesde, envios: enviosStarken\.filasEnMemoria\(\) \}\)/);
  assert.match(server, /await enviosStarken\.precargar\(\)/);
});

test('buscar_pedido dice «enviado» con el N° OF si sale en Starken', () => {
  const pedidos = [pedidoWeb('Juan Pablo Morales', '2026-11-29T14:00:00Z')];
  const r = bp.buscar(pedidos, 'morales', { ahora: AHORA, envios: [{ of: '900000201', cliente: 'Juan Morales', emision: '2026-12-01', estado: 'Destino' }] });
  assert.match(r.pedidos[0].estado, /^enviado/);
  assert.deepStrictEqual(r.pedidos[0].starken, { of: '900000201', estado: 'Destino', emision: '2026-12-01' });
  assert.strictEqual(r.pedidos[0].horasEsperando, undefined);
  assert.strictEqual(bp.buscar(pedidos, 'morales', { ahora: AHORA }).pedidos[0].estado, 'pagado, falta enviarlo', 'sin el dashboard, como antes');
});

test('la IA no repite el recordatorio de los pedidos sin enviar el mismo día', async () => {
  const datos = { operacion: { pagadosSinEnviar: 10, despachadosSegunStarken: 0 } };
  const h = armar({
    juntarDatos: async () => datos,
    respuestas: [
      conHerramientas(usar('ver_numeros', {}, 'a')), texto('Hay 10 pedidos pagados sin enviar; el más antiguo lleva 118 horas.'),
      conHerramientas(usar('ver_numeros', {}, 'b')), texto('Todo tranquilo.')
    ]
  });
  await h.asis.mensaje('¿cómo vamos?');
  await h.asis.esperar();
  assert.strictEqual(resultado(h).operacion.yaSeLoRecordaste, undefined, 'la primera vez no hay aviso');
  assert.strictEqual(h.st.datos['asistente.json'].recordoEnvios.n, 10, 'se anota que se lo dijo');
  await h.asis.mensaje('¿y ahora?');
  await h.asis.esperar();
  assert.match(resultado(h, 3).operacion.yaSeLoRecordaste, /ya le recordaste los pedidos sin enviar \(eran 10\)\. No se lo repitas hoy/);
  // La regla en sus instrucciones.
  const fuente = leer('services', 'asistente.js');
  assert.match(fuente, /no se los recuerdes en cada revisión ni al final de otras respuestas\. Como mucho una vez al día/);
  assert.match(fuente, /sin pedirle que toque «Avisar al cliente» en cada uno/);
});

test('el marcador lee todas las páginas del historial (Starken muestra de a 10)', () => {
  // 19-dic-2026, el dueño: «cuando actualizo solo me salen 11 envíos». La tabla
  // de Starken es de antd, 10 por página: el marcador vuelve a la 1 y toca
  // «siguiente» hasta la última, leyendo cada una, antes de mandarlos.
  const m = leer('starken.html');
  assert.match(m, /function paginar\(listo\)/);
  assert.match(m, /buscar\('\.ant-pagination-next', habilitado\)/);
  assert.match(m, /\.ant-pagination-item-1/, 'parte en la página 1');
  assert.match(m, /tocar\(sig, function \(\) \{ leer\(\); paso\(\); \}\)/, 'lee cada página');
  assert.match(m, /paginar\(function \(paginas\) \{[\s\S]*?enviarHistorial\(lista, paginas\)/, 'manda después de la última');
});

test('la sección «Envíos» del panel trae todos los guardados, no solo el último marcador', async () => {
  // 19-dic-2026, el dueño: su Dashboard de envíos de Starken, al actualizar,
  // se queda con el último mes. El panel muestra todo lo guardado: los del
  // marcador con su estado y los que solo vienen de la etiqueta, sin estado.
  const st = almacen();
  let t = AHORA - 2 * 86400000;
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => t });
  await s.guardar(DASHBOARD);
  t = AHORA;
  await s.guardar([DASHBOARD[0]]);
  await s.agregarEtiquetas([{ of: '900000200', cliente: 'Solo Etiqueta', comuna: 'Temuco', emision: '03-12-2026', entrega: '07-12-2026' }]);
  const l = await s.listado();
  assert.strictEqual(l.total, 6);
  assert.deepStrictEqual(l.filas.map(f => f.of), ['900000104', '900000200', '900000102', '900000101', '900000103', '900000105'], 'del más nuevo al más viejo');
  const por = Object.fromEntries(l.filas.map(f => [f.of, f]));
  assert.deepStrictEqual(por['900000200'], { of: '900000200', emision: '2026-12-03', cliente: 'Solo Etiqueta', comuna: 'Temuco', entrega: '2026-12-07', dias: 1 }, 'sin estado: solo la etiqueta');
  assert.strictEqual(por['900000101'].ultimo, true, 'salió en el último marcador');
  assert.strictEqual(por['900000102'].ultimo, undefined, 'su estado es del marcador anterior');
  assert.strictEqual(por['900000102'].estadoAl, '2026-12-02');
  assert.strictEqual(por['900000103'].estado, 'Destino');
  assert.ok(por['900000103'].atraso > 0 && /Atrasado/.test(por['900000103'].alerta));
  assert.strictEqual(por['900000105'].alerta, undefined, 'entregado no tiene alerta');
  assert.strictEqual(por['900000105'].monto, 4160);
  // En el servidor, con la clave del panel; en el panel, al abrir la sección.
  const srv = leer('server.js');
  assert.match(srv, /app\.get\('\/admin\/envios-starken', async \(req, res\) => \{\n  if \(!clavePanelOk\(req, res\)\) return;[\s\S]*?enviosStarken\.listado\(\)/);
  const panel = leer('admin.html');
  assert.match(panel, /<section id="sec-envios" class="plegable cerrada">/);
  assert.match(panel, /onclick="irA\('sec-envios',this\)"><span class="ico">🚛<\/span> Envíos<\/button>/);
  assert.match(panel, /if\(!cerrar && id==='sec-envios'\) envAlDia\(\);/, 'se piden al abrir la sección');
  assert.match(panel, /fetch\(BASE\+'\/admin\/envios-starken\?clave='\+encodeURIComponent\(clave\)/);
  assert.match(panel, /placeholder="Buscar OF o cliente…"/);
});
