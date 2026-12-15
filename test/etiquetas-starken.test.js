'use strict';
// Los N° de seguimiento de TODOS los envíos de Starken, solos (pedido del
// dueño, 5-dic-2026). El correo «Solicitud creada» trae los N° sin decir de
// quién es cada uno; los nombres están en el PDF de etiquetas. Cuida que:
//  - Claude lea cada etiqueta y solo se anote un N° que esté en el correo;
//  - el envío salga en Pedidos y en la IA (buscar_pedido / envios_starken);
//  - un pedido con solo el nombre («Tomás») calce por nombre y comuna;
//  - nada de RUT, teléfono ni dirección, ni el PDF guardado después;
//  - si la lectura falla, se reintente y al final se le avise a la IA.
// Todo inventado. La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const et = require('../services/etiquetas-starken');
const envios = require('../services/envios-starken');
const pedidosPanel = require('../services/pedidos-panel');
const buscarPedido = require('../services/buscar-pedido');

const T = Date.parse('2026-12-04T16:30:00Z');
const PDF = Buffer.from('%PDF-1.4\n% etiquetas inventadas\n').toString('base64');
const CORREO = 'Hola,\nTu solicitud fue creada con éxito\nN° de orden de flete:\nN°&nbsp;111222333\nN° 111222444\nN° 111222555\nPara completar el proceso…';

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos && datos[k] != null ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = v == null ? v : JSON.parse(JSON.stringify(v)); }
  };
}
// Como contesta Claude con salida estructurada: razonamiento y el JSON en el texto.
const respuesta = etiquetas => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: JSON.stringify({ etiquetas }) }] });
const ETIQUETAS = [
  { of: '111222333', destinatario: 'TOMAS SIN', comuna: 'CHILLAN', emision: '04/12/2026', entrega: '10/12/2026', rut: '11.111.111-1', telefono: '999999999' },
  { of: '111222444', destinatario: 'ANA MARIA DE LA FUENTE', comuna: 'PROVIDENCIA', emision: '04/12/2026', entrega: '10/12/2026' },
  { of: '111222555', destinatario: 'JUANA PRUEBA', comuna: 'TEMUCO', emision: '04/12/2026', entrega: '11/12/2026' },
  { of: '999888777', destinatario: 'NO ESTA EN EL CORREO', comuna: 'X', emision: '04/12/2026' },  // inventado por la IA: se descarta
  { of: '111222333', destinatario: 'REPETIDO', comuna: 'X' }
];
function armar({ respuestas = [respuesta(ETIQUETAS)] } = {}) {
  const st = almacen();
  const pedidos = [];
  const novedades = [];
  const servicio = envios.servicio({ load: st.load, save: st.save, ahora: () => T });
  const lector = et.crearLector({
    load: st.load, save: st.save, modelo: 'modelo-x', ahora: () => T,
    crear: async params => { pedidos.push(JSON.parse(JSON.stringify(params))); const r = respuestas.shift(); if (r instanceof Error) throw r; if (!r) throw new Error('no esperaba otra llamada'); return r; },
    agregarFilas: f => servicio.agregarEtiquetas(f),
    novedad: n => novedades.push(n)
  });
  return { st, pedidos, novedades, servicio, lector };
}

test('saca del correo los N° de orden de flete', () => {
  assert.deepStrictEqual(et.ofsDelCorreo(CORREO), ['111222333', '111222444', '111222555']);
  assert.deepStrictEqual(et.ofsDelCorreo('sin números'), []);
  assert.strictEqual(et.nombrePropio('ANA MARIA DE LA FUENTE'), 'Ana Maria de la Fuente');
});

test('Claude lee el PDF, se anota solo lo que está en el correo y el PDF no queda guardado', async () => {
  const h = armar();
  const r = await h.lector.recibir({ id: 'msg123abc', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF });
  assert.deepStrictEqual(r, { ok: true, enCola: 1, ofsEnElCorreo: 3 });
  await h.lector.procesar();

  const p = h.pedidos[0];
  assert.strictEqual(p.model, 'modelo-x');
  assert.strictEqual(p.tool_choice, undefined, 'con Claude Opus 5.5 forzar una herramienta da 400');
  assert.strictEqual(p.tools, undefined);
  assert.deepStrictEqual(p.output_config, { format: { type: 'json_schema', schema: et.ESQUEMA } });
  assert.ok(p.max_tokens >= 16000, 'el razonamiento siempre va: espacio de sobra');
  assert.deepStrictEqual(p.messages[0].content[0], { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF } });
  assert.match(p.messages[0].content[1].text, /111222333, 111222444, 111222555/);
  assert.match(p.messages[0].content[1].text, /No anotes RUT, teléfonos/);

  const guardado = h.st.datos['envios-starken.json'];
  assert.deepStrictEqual(guardado.filas.map(f => f.of).sort(), ['111222333', '111222444', '111222555'], 'el N° que no está en el correo y el repetido no entran');
  const tomas = guardado.filas.find(f => f.of === '111222333');
  assert.deepStrictEqual(tomas, { of: '111222333', cliente: 'Tomas Sin', emision: '2026-12-04', entrega: '2026-12-10', comuna: 'Chillan', etiqueta: true });
  assert.strictEqual(guardado.actualizado, null, 'no se hace pasar por el Dashboard (que trae el estado real)');
  const todo = JSON.stringify(h.st.datos);
  assert.ok(!todo.includes('11.111.111-1') && !todo.includes('999999999'), 'nada de RUT ni teléfono');
  assert.strictEqual(h.st.datos['starken-etiqueta-msg123abc.json'], null, 'el PDF se borra después de leerlo');

  assert.strictEqual(h.novedades.length, 1);
  assert.match(h.novedades[0].texto, /Anoté 3 envíos nuevos de Starken/);
  const e = await h.lector.estado();
  assert.strictEqual(e.tandasLeidas, 1);
  assert.strictEqual(e.enviosAnotados, 3);
  assert.strictEqual(e.esperando, 0);

  // El mismo correo otra vez (el script lo reenvía): no se vuelve a leer.
  assert.deepStrictEqual(await h.lector.recibir({ id: 'msg123abc', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF }), { ok: true, duplicado: true });
});

test('la IA y Pedidos encuentran el N°; un pedido con solo el nombre calza por la comuna', async () => {
  const h = armar();
  await h.lector.recibir({ id: 'msg123abc', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF });
  await h.lector.procesar();

  const b = await h.servicio.buscar('tomas');
  assert.strictEqual(b.total, 1);
  const f = b.envios[0];
  assert.strictEqual(f.of, '111222333');
  assert.strictEqual(f.destino, 'Chillan');
  assert.strictEqual(f.entregaEstimada, '2026-12-10');
  assert.strictEqual(f.soloEtiqueta, true);
  assert.match(f.estado, /sale de la etiqueta/);
  assert.ok(!('diasAtraso' in f), 'sin estado real no se inventa un atraso');
  assert.ok(b.etiquetas && b.etiquetas.total === 3);

  // El pedido de la web dice solo «Tomás» (sin apellido): calza por el nombre y la comuna.
  const pedidos = [
    { created_at: '2026-12-03T18:47:00Z', customer: { name: 'Tomás' }, shipping: { address: { commune: 'Chillán' }, carrier: 'Starken' }, total: 64160, status: 'approved', preference_id: 'p1', pagado: true },
    { created_at: '2026-12-03T19:00:00Z', customer: { name: 'Tomás' }, shipping: { address: { commune: 'Ñuñoa' }, carrier: 'Starken' }, total: 64160, status: 'approved', preference_id: 'p2' }
  ];
  const ventas = [{ fecha: '2026-12-03T18:48:00Z', total: 64160, preference_id: 'p1', orden: 'p1' }, { fecha: '2026-12-03T19:01:00Z', total: 64160, preference_id: 'p2', orden: 'p2' }];
  const lista = pedidosPanel.armar(pedidos, ventas, 15, h.servicio.filasEnMemoria());
  const chillan = lista.find(p => p.id === 'p1'), nunoa = lista.find(p => p.id === 'p2');
  assert.strictEqual(chillan.pagado, true);
  assert.deepStrictEqual(chillan.enStarken, { of: '111222333', estado: null, emision: '2026-12-04', entrega: '2026-12-10' });
  assert.strictEqual(chillan.enviado, true);
  assert.ok(!nunoa.enStarken, 'otro Tomás en otra comuna no se lleva ese envío');

  const r = buscarPedido.buscar(pedidos, 'tomas', { envios: h.servicio.filasEnMemoria(), ventasDesde: () => ventas, ahora: T });
  const fila = r.pedidos.find(p => p.comuna === 'Chillán');
  assert.strictEqual(fila.estado, 'enviado (su etiqueta de Starken ya está emitida)');
  assert.strictEqual(fila.starken.of, '111222333');
  assert.strictEqual(fila.starken.entregaEstimada, '2026-12-10');
});

test('un nombre completo calza aunque en Starken vaya más corto, y el marcador después trae el estado real', async () => {
  const h = armar();
  await h.lector.recibir({ id: 'msg123abc', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF });
  await h.lector.procesar();
  assert.strictEqual(envios.mismoEnvio({ nombre: 'Ana María de la Fuente Rojas', comuna: 'Santiago' }, { cliente: 'Ana Maria de la Fuente', comuna: 'Providencia' }), true);
  assert.strictEqual(envios.mismoEnvio({ nombre: 'Ana', comuna: 'Santiago' }, { cliente: 'Ana Maria de la Fuente', comuna: 'Providencia' }), false);
  // El marcador del Historial trae el estado: se suma a lo de la etiqueta.
  await h.servicio.guardar([{ of: '111222444', emision: '04-12-2026', cliente: 'Ana Fuente', estado: 'En tránsito', alerta: '' }]);
  const b = await h.servicio.buscar('111222444');
  assert.strictEqual(b.envios[0].estado, 'Tránsito');
  assert.strictEqual(b.envios[0].cliente, 'Ana Fuente', 'el nombre como sale en su dashboard');
  assert.strictEqual(b.envios[0].entregaEstimada, '2026-12-10');
  assert.ok(!b.envios[0].soloEtiqueta);
});

test('si la lectura falla se reintenta; a los 5 intentos se le avisa a la IA; sin clave de la IA espera', async () => {
  const sinClave = Object.assign(new Error('sin_configurar'), { codigo: 'sin_configurar' });
  const h = armar({ respuestas: [sinClave, new Error('500'), new Error('500'), new Error('500'), new Error('500'), new Error('500')] });
  await h.lector.recibir({ id: 'msgFALLA1', fecha: '2026-11-20T12:00:00Z', texto: CORREO, pdf: PDF });
  await h.lector.procesar();
  assert.strictEqual((await h.lector.estado()).esperando, 1, 'sin la clave de la IA no cuenta como intento');
  for (let i = 0; i < 4; i++) await h.lector.procesar();
  assert.strictEqual((await h.lector.estado()).esperando, 1);
  assert.strictEqual(h.novedades.length, 0);
  await h.lector.procesar();
  const e = await h.lector.estado();
  assert.strictEqual(e.esperando, 0);
  assert.strictEqual(e.noSePudieron, 1);
  assert.match(h.novedades[0].texto, /No pude leer las etiquetas/);
  assert.strictEqual(h.st.datos['starken-etiqueta-msgFALLA1.json'], null);
});

test('lo que espera sobrevive a un reinicio del servidor; lo que no es un PDF se rechaza', async () => {
  const h = armar();
  const lector2 = () => et.crearLector({ load: h.st.load, save: h.st.save, modelo: 'm', ahora: () => T, crear: async () => respuesta(ETIQUETAS.slice(0, 1)), agregarFilas: f => h.servicio.agregarEtiquetas(f) });
  // Llega y el servidor se reinicia antes de leerlo (se simula sin procesar).
  const a = lector2();
  const orig = global.setImmediate; global.setImmediate = () => {};
  try { await a.recibir({ id: 'msgREINICIO', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF }); } finally { global.setImmediate = orig; }
  const b = lector2();
  await b.procesar();
  assert.strictEqual((await b.estado()).tandasLeidas, 1);
  assert.ok(h.st.datos['envios-starken.json'].filas.some(f => f.of === '111222333'));

  await assert.rejects(b.recibir({ id: 'msgNOPDF1', texto: CORREO, pdf: Buffer.from('hola, esto no es un pdf').toString('base64') }), /no es un PDF/);
  await assert.rejects(b.recibir({ id: 'x', pdf: PDF }), /id del correo/);
  await assert.rejects(b.recibir({ id: 'msgSINPDF', pdf: '' }), /Falta el PDF/);
});

test('el servidor recibe los PDF con la clave del panel y el script de Gmail no trae la clave', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const ruta = server.slice(server.indexOf("app.post('/admin/starken/etiquetas'"));
  assert.match(ruta.slice(0, 200), /clavePanelOk\(req, res\)/);
  assert.match(server, /agregarFilas: async filas => \{\n    const r = await enviosStarken\.agregarEtiquetas\(filas\);/);
  assert.match(server, /etiquetasStarken_\.iniciar\(etiquetasStarken\)/);
  const gs = fs.readFileSync(path.join(__dirname, '..', 'automatizacion', 'gmail-etiquetas-starken.gs'), 'utf8');
  assert.match(gs, /CLAVE: 'PON_AQUI_TU_STOCK_KEY'/, 'la clave la pone el dueño en su Gmail, nunca en el repositorio');
  assert.match(gs, /URL: 'https:\/\/deus-band\.onrender\.com\/admin\/starken\/etiquetas'/);
  assert.match(gs, /subject:"Solicitud creada" has:attachment/);
  assert.match(gs, /DIAS_PRIMERA_VEZ: 150/);
  assert.ok(!/var CONFIG =/.test(gs), 'CONFIG con otro nombre: puede ir en el mismo proyecto que los otros scripts');
  // La métrica de solo lectura (con la clave de métricas): cantidades, sin nombres ni N°.
  const met = server.slice(server.indexOf("app.get('/admin/metricas/envios'"));
  assert.match(met.slice(0, 120), /claveMetricasOk\(req, res\)/);
  assert.match(met.slice(0, 1200), /lecturaDeEtiquetas: await etiquetasStarken\.estado\(\)/);
});

test('si la API rechaza la salida estructurada, pide el JSON en el texto; y entiende la respuesta', async () => {
  const rechazo = Object.assign(new Error('400 output_config.format: not supported'), { status: 400 });
  const h = armar({ respuestas: [rechazo, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Aquí van:\n' + JSON.stringify({ etiquetas: ETIQUETAS.slice(0, 2) }) }] }] });
  await h.lector.recibir({ id: 'msgSINFORMATO', fecha: '2026-12-04T16:05:56Z', texto: CORREO, pdf: PDF });
  await h.lector.procesar();
  assert.strictEqual(h.pedidos.length, 2);
  assert.strictEqual(h.pedidos[1].output_config, undefined);
  assert.match(h.pedidos[1].messages[0].content[1].text, /Responde SOLO con un JSON/);
  assert.deepStrictEqual(h.st.datos['envios-starken.json'].filas.map(f => f.of).sort(), ['111222333', '111222444']);
  assert.throws(() => et.jsonDe({ stop_reason: 'refusal', content: [] }), /no quiso/);
  assert.throws(() => et.jsonDe({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"etiq' }] }), /cortada/);
  assert.throws(() => et.jsonDe({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'no puedo' }] }), /no devolvió/);
});
