'use strict';
// IA DEUS, el chat del panel (pedido del dueño, 4-dic-2026). Cuida que:
//  - a la IA solo le lleguen números (nada de datos de clientes);
//  - conteste en orden aunque el dueño escriba mientras piensa;
//  - se retroalimente: memoria, seguimientos que se cierran como lección, estrellas (1 a 3);
//  - las acciones sobre Meta solo se ejecuten con el OK del dueño, una vez;
//  - las revisiones solas salgan a su hora, una vez, con aviso al celular;
//  - no gaste de más (tope diario) y el panel muestre su texto sin HTML.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const a = require('../services/asistente');

// 4-dic-2026 a las 13:05 de Chile (UTC-3 en verano).
const H1305 = Date.parse('2026-12-04T16:05:00Z');
const MIN = 60000, HORA = 60 * MIN;

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}

// Todo inventado. Los datos de clientes están para comprobar que NO salen.
const PEDIDOS = [
  { fecha: '2026-12-04T12:00:00Z', nombre: 'Juana Pérez', comuna: 'Ñuñoa', color: 'negra', total: 68990, estado: 'paid', id: 'pref-1', pagado: true, enviado: false, starken: 'https://x' },
  { fecha: '2026-12-03T12:00:00Z', nombre: 'Pedro Soto', comuna: 'Maipú', color: 'gris', total: 68990, estado: 'enviado', pagado: true, enviado: true },
  { fecha: '2026-12-04T10:00:00Z', nombre: 'Ana Rojas', comuna: 'Providencia', color: 'negra', total: 68990, estado: 'pending', pagado: false, enviado: false }
];
const CHATS = [
  { id: 'c1', inicio: '2026-12-04T15:00:00Z', ultimo: '2026-12-04T15:10:00Z', ip: '1.2.3.4', escalado: true, turnos: [{ q: 'mi correo es ana@mail.com, ¿llega a Ñuñoa?', a: 'Sí' }, { q: 'gracias', a: 'De nada' }] },
  { id: 'c2', inicio: '2026-12-01T15:00:00Z', ultimo: '2026-12-01T15:10:00Z', escalado: false, turnos: [{ q: 'hola', a: 'hola' }] }
];
const CAMPAÑAS = [
  { id: '111', name: 'Ventas DEUS', status: 'ACTIVE', daily_budget: '20000' },
  { id: '222', name: 'Retargeting', status: 'PAUSED', daily_budget: '10000' },
  { id: '333', name: 'ABO', status: 'ACTIVE' }
];
function datosTienda(ahoraMs = H1305) {
  return a.armarDatos({
    resumen: { hoy: { visitas: 120, ventasWeb: 2, vendidoWeb: 137980, conversionPct: 1.67, gastoAnunciosConIva: 15000, utilidad: 40000 }, stock: 0 },
    campañas: CAMPAÑAS, pedidos: PEDIDOS, chats: CHATS, ahoraMs
  });
}

// IA simulada: devuelve las respuestas en orden y guarda una copia de cada pedido.
function iaFalsa(respuestas) {
  const pedidos = [];
  const crear = async params => {
    pedidos.push(JSON.parse(JSON.stringify(params)));
    const r = respuestas.shift();
    if (!r) throw new Error('la prueba no esperaba otra llamada');
    return typeof r === 'function' ? r(params) : r;
  };
  return { crear, pedidos };
}
const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });

function armar({ respuestas = [], t = H1305, ...extra } = {}) {
  const reloj = { t };
  const st = almacen();
  const ia = iaFalsa(respuestas);
  const ejecutadas = [], avisos = [];
  let lecturas = 0;
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => reloj.t, crear: ia.crear, configurado: () => true, horas: [9, 13, 17, 21],
    juntarDatos: async () => { lecturas++; return datosTienda(reloj.t); },
    ejecutarAccion: async acc => { ejecutadas.push(acc); },
    avisar: async av => { avisos.push(av); },
    horaLectura: null,   // la lectura diaria de internet tiene sus pruebas (ia-lectora.test.js)
    ...extra
  });
  return { asis, reloj, st, ia, ejecutadas, avisos, lecturas: () => lecturas };
}
const ultimoMsg = st => st.mensajes[st.mensajes.length - 1];

test('a la IA solo le llegan cuentas de pedidos y chats: nada de nombres, comunas ni lo que escribió un cliente', () => {
  const d = datosTienda();
  const txt = JSON.stringify(d);
  for (const prohibido of ['Juana', 'Pedro', 'Ana Rojas', 'Ñuñoa', 'Maipú', 'ana@mail.com', '1.2.3.4', 'pref-1', 'https://x', 'gracias']) {
    assert.ok(!txt.includes(prohibido), 'no debe salir: ' + prohibido);
  }
  assert.strictEqual(d.operacion.pagadosSinEnviar, 1);
  assert.deepStrictEqual(d.operacion.pagadosSinEnviarDetalle, [{ color: 'negra', total: 68990, horasEsperando: 4 }]);
  assert.strictEqual(d.operacion.sinPagarUltimas48h, 1);
  assert.strictEqual(d.operacion.chatsDeClientesUltimas24h, 1, 'solo el chat de las últimas 24 h');
  assert.strictEqual(d.operacion.chatsQuePidieronUnaPersona24h, 1);
  assert.strictEqual(d.operacion.preguntasDeClientes24h, 2);
  assert.deepStrictEqual(d.campañasParaAcciones.lista[0], { id: '111', nombre: 'Ventas DEUS', estado: 'ACTIVE', presupuestoDiario: 20000 });
  assert.strictEqual(d.campañasParaAcciones.lista[2].presupuestoDiario, null, 'sin presupuesto de campaña (está en los conjuntos)');
});

test('el dueño escribe, la IA lee los números, guarda lo que aprendió y contesta', async () => {
  const h = armar({ respuestas: [
    conHerramientas(usar('ver_numeros'), usar('guardar_memoria', { texto: 'El dueño no quiere bajar el precio de $68.990.' })),
    texto('Vas con **2 ventas** hoy, mejor que ayer a esta hora.')
  ] });
  const r = await h.asis.mensaje('  ¿Cómo vamos? No pienso bajar el precio.  ');
  assert.strictEqual(r.estado, 'pensando', 'responde al tiro, antes de que la IA conteste');
  assert.strictEqual(ultimoMsg(r).rol, 'dueno');
  assert.strictEqual(ultimoMsg(r).texto, '¿Cómo vamos? No pienso bajar el precio.');
  await h.asis.esperar();
  const st = await h.asis.estado();
  assert.strictEqual(st.estado, 'libre');
  assert.strictEqual(ultimoMsg(st).rol, 'ia');
  assert.strictEqual(ultimoMsg(st).texto, 'Vas con **2 ventas** hoy, mejor que ayer a esta hora.');
  assert.strictEqual(st.memoria.length, 1);
  assert.match(st.memoria[0].texto, /no quiere bajar el precio/);
  assert.strictEqual(st.usadosHoy, 1, 'un turno, aunque haya llamado dos veces a la API');
  assert.strictEqual(h.lecturas(), 1);

  const [p1, p2] = h.ia.pedidos;
  assert.strictEqual(p1.model, a.MODELO);
  assert.deepStrictEqual(p1.system[0].cache_control, { type: 'ephemeral' }, 'las instrucciones van al caché');
  assert.deepStrictEqual(p1.tools.map(x => x.name), a.HERRAMIENTAS.filter(x => !a.HERRAMIENTAS_IMAGENES.has(x.name)).concat(a.herramientasWeb('chat')).map(x => x.name), 'sus herramientas (sin las de imágenes, que van por el plan desde el 6-dic-2026) y las de internet');
  const final = p1.messages[p1.messages.length - 1];
  assert.strictEqual(final.role, 'user');
  assert.match(final.content[0].text, /^\[Contexto del panel/);
  assert.match(final.content[0].text, /viernes 04-12-2026, 13:05 \(hora de Chile\)/);
  assert.match(final.content[0].text, /\[Mensajes del dueño\]\n\[04-12 13:05\] ¿Cómo vamos\?/);
  // Segunda vuelta: devuelve lo que la IA pidió (con su bloque de razonamiento intacto) y los resultados.
  assert.strictEqual(p2.messages[p2.messages.length - 2].role, 'assistant');
  assert.strictEqual(p2.messages[p2.messages.length - 2].content[0].type, 'thinking');
  const res = p2.messages[p2.messages.length - 1].content;
  assert.deepStrictEqual(res.map(x => x.tool_use_id), ['tu_ver_numeros', 'tu_guardar_memoria']);
  assert.deepStrictEqual(res[1].cache_control, { type: 'ephemeral' }, 'los números leídos van al caché');
  assert.ok(!JSON.stringify(h.ia.pedidos).includes('Juana'), 'ningún nombre de cliente viaja a la IA');
  assert.ok(!JSON.stringify(h.ia.pedidos).includes('ana@mail.com'));
});

test('si el dueño escribe mientras la IA piensa, cada respuesta queda pegada a su pregunta', async () => {
  let soltar;
  const h = armar({ respuestas: [
    () => new Promise(r => { soltar = () => r(texto('Respuesta a la primera')); }),
    texto('Respuesta a la segunda')
  ] });
  await h.asis.mensaje('primera');
  await new Promise(r => setImmediate(r));
  await h.asis.mensaje('segunda');
  soltar();
  await h.asis.esperar();
  const st = await h.asis.estado();
  assert.deepStrictEqual(st.mensajes.map(m => m.rol + ':' + m.texto), [
    'dueno:primera', 'ia:Respuesta a la primera', 'dueno:segunda', 'ia:Respuesta a la segunda'
  ]);
  const ult = h.ia.pedidos[1].messages;
  assert.match(ult[ult.length - 1].content[0].text, /segunda$/, 'el segundo turno contesta la segunda');
  assert.match(ult[ult.length - 2].content[0].text, /Respuesta a la primera/);
});

test('una herramienta que falla vuelve como error y la IA sigue', async () => {
  const h = armar({ respuestas: [
    conHerramientas(usar('borrar_memoria', { id: 999 })),
    texto('No tenía esa nota.')
  ] });
  await h.asis.mensaje('olvida lo del precio');
  await h.asis.esperar();
  const res = h.ia.pedidos[1].messages.at(-1).content[0];
  assert.strictEqual(res.is_error, true);
  assert.match(res.content, /No hay una nota #999/);
  assert.strictEqual(ultimoMsg(await h.asis.estado()).texto, 'No tenía esa nota.');
});

test('se retroalimenta: el seguimiento vencido se revisa y su resultado queda como lección en la memoria', async () => {
  const h = armar({ respuestas: [
    conHerramientas(usar('agendar_seguimiento', { que: 'Subir el premio de la ruleta a 10%', comoMedir: 'uso del premio en 3 días contra los 3 anteriores', revisarEnHoras: 72 })),
    texto('Lo dejo agendado.'),
    conHerramientas(usar('cerrar_seguimiento', { id: 2, funciono: 'si', resultado: 'El uso subió de 4% a 9%.' })),
    texto('Funcionó.')
  ] });
  await h.asis.mensaje('subí el premio a 10%');
  await h.asis.esperar();
  let st = await h.asis.estado();
  assert.strictEqual(st.seguimientos.length, 1);
  assert.strictEqual(st.seguimientos[0].id, 2, 'el #1 es el mensaje del dueño');
  assert.strictEqual(st.seguimientos[0].vencido, false);
  h.reloj.t += 73 * HORA;
  await h.asis.mensaje('¿y?');
  await h.asis.esperar();
  assert.match(h.ia.pedidos[2].messages.at(-1).content[0].text, /#2 «Subir el premio de la ruleta a 10%».*\[VENCIDO: revísalo\]/, 'la IA ve que le toca revisarlo');
  st = await h.asis.estado();
  assert.strictEqual(st.seguimientos.length, 0);
  assert.strictEqual(st.aprendidos, 1);
  assert.match(st.memoria.at(-1).texto, /^Aprendido \(07-12\): «Subir el premio de la ruleta a 10%» funcionó\. El uso subió de 4% a 9%\.$/);
});

test('las estrellas del dueño (1 a 3) le llegan a la IA en el turno siguiente', async () => {
  const h = armar({ respuestas: [texto('Te recomiendo subir el presupuesto.'), texto('Ok, otro enfoque.')] });
  await h.asis.mensaje('¿qué hago?');
  await h.asis.esperar();
  const id = ultimoMsg(await h.asis.estado()).id;
  let st = await h.asis.valorar(id, 1);
  assert.strictEqual(ultimoMsg(st).valor, 1);
  await h.asis.mensaje('otra idea');
  await h.asis.esperar();
  assert.match(h.ia.pedidos[1].messages.at(-1).content[0].text, /de 1 a 3 estrellas\):\n⭐ «Te recomiendo subir el presupuesto\.»/);
  st = await h.asis.valorar(id, '2');
  assert.strictEqual(st.mensajes.find(m => m.id === id).valor, 2, 'se puede cambiar');
  st = await h.asis.valorar(id, 2);
  assert.strictEqual(st.mensajes.find(m => m.id === id).valor, undefined, 'apretar la misma de nuevo la quita');
  st = await h.asis.valorar(id, 7);
  assert.strictEqual(st.mensajes.find(m => m.id === id).valor, undefined, 'solo de 1 a 3');
  await assert.rejects(h.asis.valorar(1, 3), /No encuentro ese mensaje/, 'solo se califican mensajes de la IA');
});

test('lo de 3 estrellas queda como guía permanente: le llega en cada turno, aunque el mensaje salga del chat, y el dueño lo puede quitar', async () => {
  const h = armar({ respuestas: [texto('**Tus ventas caen los martes** porque Meta gasta de noche: mueve el presupuesto a la tarde.'), texto('Siguiendo esa línea…')] });
  await h.asis.mensaje('¿por qué vendo menos los martes?');
  await h.asis.esperar();
  const id = ultimoMsg(await h.asis.estado()).id;
  let st = await h.asis.valorar(id, 3);
  assert.deepStrictEqual(st.joyas.map(j => [j.msgId, j.tipo, j.texto]), [[id, 'chat', 'Tus ventas caen los martes porque Meta gasta de noche: mueve el presupuesto a la tarde.']]);
  // Aunque la conversación se borre, la guía sigue.
  await h.asis.mensaje('¿y ahora?');
  await h.asis.esperar();
  const ctx = h.ia.pedidos[1].messages.at(-1).content[0].text;
  assert.match(ctx, /Lo que el dueño calificó con ⭐⭐⭐ \(muy inteligente\)\. Esta es tu vara: guíate por esto[^\n]*\n- \[04-12, chat\] «Tus ventas caen los martes/);
  assert.ok(!/estrellas\):\n⭐⭐⭐/.test(ctx), 'no se repite en la lista de calificaciones recientes');
  // Quitarle las 3 estrellas lo saca de la guía; olvidarlo desde el panel también le quita la calificación.
  st = await h.asis.valorar(id, 2);
  assert.strictEqual(st.joyas.length, 0);
  st = await h.asis.valorar(id, 3);
  st = await h.asis.borrarMemoria(st.joyas[0].id);
  assert.strictEqual(st.joyas.length, 0);
  assert.strictEqual(st.mensajes.find(m => m.id === id).valor, undefined);
});

test('las calificaciones viejas (👍/👎) pasan a estrellas', async () => {
  const h = armar();
  await h.st.save('asistente.json', { mensajes: [{ id: 1, rol: 'ia', texto: 'a', fecha: '2026-12-04T10:00:00Z', valor: 'bien' }, { id: 2, rol: 'ia', texto: 'b', fecha: '2026-12-04T10:00:00Z', valor: 'mal' }, { id: 3, rol: 'ia', texto: 'c', fecha: '2026-12-04T10:00:00Z', valor: 'raro' }] });
  const st = await h.asis.estado();
  assert.deepStrictEqual(st.mensajes.map(m => m.valor), [2, 1, undefined]);
});

async function conPropuesta(input, extra) {
  const h = armar({ respuestas: [conHerramientas(usar('proponer_accion', input)), texto('Te propongo esto.')], ...extra });
  await h.asis.mensaje('revisa los anuncios');
  await h.asis.esperar();
  return h;
}

test('la IA propone y el dueño decide: se ejecuta una sola vez y queda el seguimiento', async () => {
  const h = await conPropuesta({ tipo: 'cambiar_presupuesto', campanaId: '111', presupuestoDiario: 30000, motivo: 'Costo por venta $9.000, la mitad del promedio.' });
  let st = await h.asis.estado();
  const m = ultimoMsg(st);
  assert.strictEqual(m.texto, 'Te propongo esto.');
  assert.strictEqual(m.accion.estado, 'propuesta');
  assert.strictEqual(m.accion.texto, 'Presupuesto diario de «Ventas DEUS»: $20.000 → $30.000');
  assert.strictEqual(h.ejecutadas.length, 0, 'proponer no ejecuta nada');

  const doble = [h.asis.decidirAccion(m.accion.id, 'aprobar'), h.asis.decidirAccion(m.accion.id, 'aprobar')];
  const [r1, r2] = await Promise.allSettled(doble);
  assert.strictEqual(r1.status, 'fulfilled');
  assert.strictEqual(r2.status, 'rejected', 'un doble clic no la ejecuta dos veces');
  assert.deepStrictEqual(h.ejecutadas, [{ tipo: 'cambiar_presupuesto', campanaId: '111', presupuestoDiario: 30000 }]);
  st = await h.asis.estado();
  assert.strictEqual(st.mensajes.find(x => x.accion).accion.estado, 'hecha');
  assert.match(ultimoMsg(st).texto, /^✅ Hecho: Presupuesto diario de «Ventas DEUS»/);
  assert.strictEqual(st.seguimientos.length, 1, 'queda agendado revisar si sirvió');
  assert.match(st.seguimientos[0].que, /aprobado por el dueño/);
});

test('"No, gracias" no ejecuta nada, y una propuesta de hace más de un día ya no se puede aprobar', async () => {
  const h = await conPropuesta({ tipo: 'pausar_campana', campanaId: '111', presupuestoDiario: 0, motivo: 'Gastó $30.000 sin ventas en 3 días.' });
  const id = ultimoMsg(await h.asis.estado()).accion.id;
  const st = await h.asis.decidirAccion(id, 'rechazar');
  assert.strictEqual(st.mensajes.find(x => x.accion).accion.estado, 'rechazada');
  assert.strictEqual(h.ejecutadas.length, 0);

  const h2 = await conPropuesta({ tipo: 'activar_campana', campanaId: '222', presupuestoDiario: 0, motivo: 'Volvió el stock.' });
  const id2 = ultimoMsg(await h2.asis.estado()).accion.id;
  h2.reloj.t += 25 * HORA;
  await assert.rejects(h2.asis.decidirAccion(id2, 'aprobar'), /venció/);
  assert.strictEqual(h2.ejecutadas.length, 0);
});

test('si Meta falla, la propuesta queda como fallida y se avisa en el chat', async () => {
  const h = await conPropuesta({ tipo: 'pausar_campana', campanaId: '111', presupuestoDiario: 0, motivo: 'x' },
    { ejecutarAccion: async () => { throw new Error('token vencido'); } });
  const id = ultimoMsg(await h.asis.estado()).accion.id;
  const st = await h.asis.decidirAccion(id, 'aprobar');
  assert.strictEqual(st.mensajes.find(x => x.accion).accion.estado, 'fallo');
  assert.match(ultimoMsg(st).texto, /^⚠ No se pudo: Pausar la campaña «Ventas DEUS» — token vencido$/);
  assert.strictEqual(st.seguimientos.length, 0);
});

test('la IA puede dejar listo un ajuste de stock: con el OK del dueño queda hecho, sin seguimiento de anuncios', async () => {
  const h = await conPropuesta({ tipo: 'ajustar_stock', unidades: 20, motivo: 'El dueño dice que tiene 20 bandas en bodega.' });
  let st = await h.asis.estado();
  const m = ultimoMsg(st);
  assert.strictEqual(m.accion.texto, 'Stock de bandas: 0 → 20 unidades');
  assert.strictEqual(m.accion.estado, 'propuesta');
  assert.strictEqual(h.ejecutadas.length, 0, 'proponer no cambia el stock');
  st = await h.asis.decidirAccion(m.accion.id, 'aprobar');
  assert.deepStrictEqual(h.ejecutadas, [{ tipo: 'ajustar_stock', unidades: 20 }]);
  assert.strictEqual(ultimoMsg(st).texto, '✅ Hecho: Stock de bandas: 0 → 20 unidades.');
  assert.strictEqual(st.seguimientos.length, 0);
});

test('el ajuste de stock solo acepta un número entero razonable y distinto del actual', async () => {
  const casos = [
    [{ tipo: 'ajustar_stock', unidades: -1, motivo: 'x' }, /entero entre 0 y 5000/],
    [{ tipo: 'ajustar_stock', unidades: 5001, motivo: 'x' }, /entero entre 0 y 5000/],
    [{ tipo: 'ajustar_stock', unidades: 2.5, motivo: 'x' }, /entero entre 0 y 5000/],
    [{ tipo: 'ajustar_stock', motivo: 'x' }, /entero entre 0 y 5000/],
    [{ tipo: 'ajustar_stock', unidades: 0, motivo: 'x' }, /ya es 0/]
  ];
  for (const [input, error] of casos) {
    const h = await conPropuesta(input);
    const res = h.ia.pedidos[1].messages.at(-1).content[0];
    assert.strictEqual(res.is_error, true, JSON.stringify(input));
    assert.match(res.content, error);
    assert.ok(!ultimoMsg(await h.asis.estado()).accion);
  }
});

test('las instrucciones listan las secciones reales del panel y prohíben inventar el stock', () => {
  assert.match(a.SISTEMA, /El panel tiene 5 pestañas \(abajo en el celular, en el menú de la izquierda en el PC\): Hoy \(antes «Dashboard»/);
  assert.match(a.SISTEMA, /Utilidad \(carga sola; trae Por mes y, plegada porque nunca la mira, «De lo vendido a la utilidad»\), Ruleta, IA DEUS \(este chat\) y Más, con el resto de las secciones: Gráficos, Checkout/);
  assert.match(a.SISTEMA, /«Stock restante» de la pestaña Hoy/);
  assert.match(a.SISTEMA, /no inventes secciones/);
  assert.match(a.SISTEMA, /nunca lo inventes ni lo estimes/);
  const props = a.HERRAMIENTAS.find(x => x.name === 'proponer_accion').input_schema;
  assert.ok(props.properties.tipo.enum.includes('ajustar_stock'));
  assert.deepStrictEqual(props.required, ['tipo', 'motivo']);
});

test('las propuestas se validan contra las campañas reales', async () => {
  const casos = [
    [{ tipo: 'pausar_campana', campanaId: '999', motivo: 'x' }, /No encuentro esa campaña/],
    [{ tipo: 'pausar_campana', campanaId: '222', motivo: 'x' }, /no está activa/],
    [{ tipo: 'activar_campana', campanaId: '111', motivo: 'x' }, /no está pausada/],
    [{ tipo: 'cambiar_presupuesto', campanaId: '111', presupuestoDiario: 50000, motivo: 'x' }, /Como mucho se puede duplicar/],
    [{ tipo: 'cambiar_presupuesto', campanaId: '111', presupuestoDiario: 500, motivo: 'x' }, /entre \$1\.000/],
    [{ tipo: 'cambiar_presupuesto', campanaId: '333', presupuestoDiario: 5000, motivo: 'x' }, /conjuntos de anuncios/],
    [{ tipo: 'borrar_campana', campanaId: '111', motivo: 'x' }, /Tipo de acción desconocido/],
    [{ tipo: 'pausar_campana', campanaId: '111', motivo: '' }, /Falta el motivo/]
  ];
  for (const [input, error] of casos) {
    const h = await conPropuesta(input);
    const res = h.ia.pedidos[1].messages.at(-1).content[0];
    assert.strictEqual(res.is_error, true, JSON.stringify(input));
    assert.match(res.content, error);
    assert.strictEqual(ultimoMsg(await h.asis.estado()).accion, undefined, 'no queda ningún botón');
  }
});

test('la revisión sola sale a su hora, una vez, con aviso al celular que abre el chat', async () => {
  const h = armar({ t: H1305, respuestas: [
    conHerramientas(usar('ver_numeros')),
    texto('**Vas con 2 ventas** y $15.000 en anuncios.\nTodo en orden.')
  ] });
  assert.strictEqual(await h.asis.revisarAgenda(), true);
  await h.asis.esperar();
  assert.strictEqual(await h.asis.revisarAgenda(), false, 'no se repite');
  let st = await h.asis.estado();
  const m = ultimoMsg(st);
  assert.strictEqual(m.tipo, 'revision');
  assert.strictEqual(st.ultimaRevision, new Date(H1305).toISOString());
  assert.strictEqual(st.proximaRevision, '17:00');
  assert.match(h.ia.pedidos[0].messages.at(-1).content[0].text, /\[Revisión automática de las 13:00 — el dueño no escribió nada\]/);
  assert.strictEqual(h.ia.pedidos[0].output_config.effort, 'medium', 'las revisiones piensan con esfuerzo medio: el dueño pidió que gaste un 80% menos (8-dic-2026)');
  assert.strictEqual(h.avisos.length, 1);
  assert.deepStrictEqual(h.avisos[0], { tipo: 'ia', title: '🤖 IA DEUS · 13:00', body: 'Vas con 2 ventas y $15.000 en anuncios. Todo en orden.', tag: 'deus-ia-' + m.id, url: '/admin.html#ia' });

  // La de las 17:05 (con lo guardado de la anterior) compara con lo que vio en esa.
  const otra = armar({ t: H1305 + 4 * HORA, respuestas: [texto('Tarde tranquila.')] });
  await otra.st.save('asistente.json', JSON.parse(JSON.stringify(h.st.datos['asistente.json'])));
  assert.strictEqual(await otra.asis.revisarAgenda(), true);
  await otra.asis.esperar();
  const ctx = otra.ia.pedidos[0].messages.at(-1).content[0].text;
  assert.match(ctx, /En tu revisión anterior \(04-12 13:05\), ese día iba con: 120 visitas, 2 ventas web \(\$137\.980\), anuncios \$15\.000, utilidad \$40\.000\./);
  assert.match(otra.ia.pedidos[0].messages[otra.ia.pedidos[0].messages.length - 2].content[0].text, /^\[Tu revisión automática de las 13:05\]/);
});

test('la primera revisión del día es el informe de mejoras de todos los ámbitos, con su propio aviso', async () => {
  const h = armar({ t: Date.parse('2026-12-04T12:05:00Z'), respuestas: [texto('Ayer: 3 ventas.\n💰 Sube el precio de las correas.')] });
  assert.strictEqual(await h.asis.revisarAgenda(), true);
  await h.asis.esperar();
  const pedido = h.ia.pedidos[0].messages.at(-1).content[0].text;
  assert.match(pedido, /\[Informe diario de mejoras de las 09:00/);
  for (const ambito of ['💰 Económico', '🎨 Diseño de la web', '🧭 Panel', '📦 Operación', '🧾 Impuestos']) assert.ok(pedido.includes(ambito), ambito);
  assert.match(pedido, /No repitas mejoras que el dueño ya descartó/);
  const st = await h.asis.estado();
  const m = ultimoMsg(st);
  assert.strictEqual(m.tipo, 'revision');
  assert.strictEqual(m.informe, true);
  assert.strictEqual(h.avisos[0].title, '🤖 IA DEUS · Mejoras de hoy');
});

test('ver_numeros incluye cómo usa el dueño el panel y el IVA estimado', () => {
  const d = a.armarDatos({ resumen: {}, usoPanel: { movil: { diasConUso: 3, secciones: [{ id: 'sec-ads', n: 4 }] } }, impuestos: { meses: [{ mes: '2026-11', ivaDebitoEstimado: 1000 }] } });
  assert.strictEqual(d.usoDelPanel.movil.secciones[0].id, 'sec-ads');
  assert.strictEqual(d.impuestos.meses[0].ivaDebitoEstimado, 1000);
  assert.ok(!('usoDelPanel' in a.armarDatos({ resumen: {} })), 'sin datos no aparece');
  assert.match(a.SISTEMA, /no calcules el crédito fiscal|No calcules el crédito fiscal/);
  assert.match(a.SISTEMA, /usoDelPanel/);
});

test('si el servidor despierta tarde se ponen al día sin amontonar revisiones', async () => {
  // 11:30: la de las 9 ya pasó hace más de 2 h → se salta.
  const h = armar({ t: Date.parse('2026-12-04T14:30:00Z') });
  assert.strictEqual(await h.asis.revisarAgenda(), false);
  assert.strictEqual(h.ia.pedidos.length, 0);
  // 18:20: tocan la de 13 y la de 17 → solo se hace la de 17.
  const h2 = armar({ t: Date.parse('2026-12-04T21:20:00Z'), respuestas: [texto('ok')] });
  assert.strictEqual(await h2.asis.revisarAgenda(), true);
  await h2.asis.esperar();
  assert.strictEqual(h2.ia.pedidos.length, 1);
  assert.match(h2.ia.pedidos[0].messages.at(-1).content[0].text, /Revisión automática de las 17:00/);
  assert.strictEqual(await h2.asis.revisarAgenda(), false);
  // Sin clave de la IA no hay revisiones solas (y no se llena el chat de errores).
  const h3 = armar({ configurado: () => false });
  assert.strictEqual(await h3.asis.revisarAgenda(), false);
  // Con ASISTENTE_HORAS=no tampoco.
  assert.deepStrictEqual(a.leerHoras('no'), []);
  assert.deepStrictEqual(a.leerHoras('21, 9,13,99,9'), [9, 13, 21]);
  assert.deepStrictEqual(a.leerHoras(undefined), [9], 'por defecto, una sola revisión al día: la de las 9 (ahorro, 8-dic-2026)');
});

test('no gasta de más: tope de turnos por día, y un error se avisa sin trabarse', async () => {
  const h = armar({ maxDia: 1, respuestas: [texto('uno')] });
  await h.asis.mensaje('a');
  await h.asis.esperar();
  await h.asis.mensaje('b');
  await h.asis.esperar();
  let st = await h.asis.estado();
  assert.strictEqual(ultimoMsg(st).rol, 'aviso');
  assert.match(ultimoMsg(st).texto, /Llegué al tope de 1 turnos de hoy/);
  assert.strictEqual(h.ia.pedidos.length, 1);

  const sinClave = armar({ crear: async () => { const e = new Error('sin_configurar'); e.codigo = 'sin_configurar'; throw e; } });
  await sinClave.asis.mensaje('hola');
  await sinClave.asis.esperar();
  st = await sinClave.asis.estado();
  assert.strictEqual(ultimoMsg(st).texto, '⚠ ' + a.MENSAJES.sin_configurar);
  assert.strictEqual(st.usadosHoy, 0, 'sin clave no se gastó nada');
  assert.strictEqual(st.estado, 'libre', 'no queda trabado reintentando');
  await assert.rejects(sinClave.asis.mensaje('   '), /Escribe un mensaje/);
});

test('el panel no recibe todo de nuevo si nada cambió', async () => {
  const h = armar({ respuestas: [texto('hola')] });
  await h.asis.mensaje('hola');
  await h.asis.esperar();
  const st = await h.asis.estado();
  assert.deepStrictEqual(await h.asis.estado(st.version), { sinCambios: true, version: st.version, estado: 'libre', haciendo: null });
  const st2 = await h.asis.borrarMemoria(1).catch(e => e);
  assert.match(st2.message, /No encuentro esa nota/);
});

// ── El servidor, el aviso y el panel ──
const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

test('todas las rutas de la IA piden la clave del panel', () => {
  for (const ruta of ["get('/admin/asistente'", "post('/admin/asistente/mensaje'", "post('/admin/asistente/accion'", "post('/admin/asistente/valorar'", "post('/admin/asistente/memoria/borrar'"]) {
    const re = new RegExp('app\\.' + ruta.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + ', async \\(req, res\\) => \\{\\s*if \\(!clavePanelOk\\(req, res\\)\\) return;');
    assert.match(SERVER, re, ruta);
  }
  assert.match(SERVER, /asistente\.iniciarAgenda\(\);/, 'las revisiones solas arrancan con el servidor');
});

test('el chat reemplaza la sección del final y el botón "IA DEUS" del menú lo abre', () => {
  assert.ok(!HTML.includes('<section id="sec-ia"'), 'ya no está la sección de abajo');
  assert.ok(!/function\s+pedirIA\s*\(/.test(HTML));
  assert.match(HTML, /<button class="ia-fab" id="ia-fab" onclick="abrirIA\(\)"/);
  assert.match(HTML, /<div class="ia-panel" id="ia-panel" role="dialog"/);
  assert.match(HTML, /<button class="nav-i" onclick="abrirIA\(\)"><span class="ico">🤖<\/span> IA DEUS<\/button>/);
  assert.match(HTML, /cargarUtilMensual\(\); cargarAsistente\(\); if\(location\.hash==='#ia'\) abrirIA\(\);/);
  assert.match(HTML, /if \(e\.data && e\.data\.tipo === 'ia'\) cargarAsistente\(\);/, 'un aviso de la IA trae el mensaje nuevo');
});

test('lo que escribe la IA se muestra como texto: solo se permite la negrita', () => {
  const extraer = nombre => {
    const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
    assert.ok(i >= 0, 'falta ' + nombre);
    let prof = 0;
    for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
      if (HTML[k] === '{') prof++;
      else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
    }
  };
  const ctx = vm.createContext({});
  vm.runInContext([HTML.match(/var IA_ICONO_ACC = \{[^}]*\};/)[0], HTML.match(/var IA_ESTADO_ACC = \{[^}]*\};/)[0],
    "function urlIA(r){ return '/admin/asistente' + r + '?clave=k&x=1'; }",
    ...['esc', 'formatoIA', 'diaCL', 'horaIA', 'accionHtmlIA', 'fuentesHtmlIA', 'estrellasHtmlIA', 'imgsHtmlIA', 'msgHtmlIA'].map(extraer)].join('\n'), ctx);
  const html = vm.runInContext(`msgHtmlIA({ id: 7, rol: 'ia', texto: '**Ojo** <img src=x onerror=alert(1)>', fecha: new Date().toISOString(),
    accion: { id: 8, tipo: 'pausar_campana', texto: '<b>x</b>', motivo: '<script>', estado: 'propuesta' } })`, ctx);
  assert.ok(html.includes('<b>Ojo</b>'), 'la negrita sí');
  assert.ok(!html.includes('<img') && !html.includes('<script>') && !html.includes('<b>x</b>'), 'todo lo demás escapado');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(html, /onclick="decidirIA\(8,'aprobar',this\)">Hacerlo<\/button>/);
  for (const n of [1, 2, 3]) assert.ok(html.includes('onclick="valorarIA(7,' + n + ')"'), 'estrella ' + n);
  assert.match(html, /title="3 estrellas: Súper inteligente: que se guíe por esto">★<\/button>/);
  const dueno = vm.runInContext(`msgHtmlIA({ id: 9, rol: 'dueno', texto: '**no** <i>', fecha: new Date().toISOString() })`, ctx);
  assert.ok(dueno.includes('**no** &lt;i&gt;'), 'lo del dueño va tal cual, sin formato');
  // Sus imágenes: la guardada se ve (y se abre grande); la reciclada, con una nota.
  const conImg = vm.runInContext(`msgHtmlIA({ id: 10, rol: 'dueno', texto: '', fecha: new Date().toISOString(), imagenes: [{ id: 3, guardada: true }, { id: 1, guardada: false }] })`, ctx);
  assert.ok(conImg.includes('<img src="/admin/asistente/imagen/3?clave=k&amp;x=1"'), 'la imagen guardada, con la clave del panel');
  assert.ok(conImg.includes('target="_blank"'));
  assert.ok(conImg.includes('Imagen que ya no está guardada'));
});
