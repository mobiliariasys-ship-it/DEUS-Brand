'use strict';
// Recomendaciones de la IA en el panel (pedido del dueño, 2-dic-2026).
// Cuida tres cosas: que a la IA solo le lleguen números agregados (nada de
// datos de clientes), que las cuentas calcen con las del panel, y que no se
// gaste de más (un análisis a la vez, sin repetir por doble clic y con tope
// diario). La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const r = require('../services/recomendaciones');

// 15-jun-2026 a las 14:30 de Chile (UTC-4 en invierno).
const AHORA = Date.parse('2026-06-15T18:30:00Z');
const HOY = '2026-06-15';
const dias = r.diasHasta(HOY, 30);

// Todo inventado. Los "datos de clientes" están para comprobar que NO salen.
function datos({ adsOk = true } = {}) {
  const conductaPorDia = {}, conversionPorDia = {};
  for (const f of dias) {
    conductaPorDia[f] = { 'co:1abrio': 10, 'co:5pago': 1, 'fuente:instagram': 60, 'hito:precio': 80, 'fuente:<b>x</b>': 5 };
    conversionPorDia[f] = { __n: 1, 'fuente:instagram': 1 };
  }
  const snap = {
    visitantesEnVivo: 3,
    vistasHoy: 50,
    ultimos30: dias.map(f => ({ fecha: f, vistas: f === HOY ? 50 : 100 })),
    ventas30: dias.map(f => ({ fecha: f, ventas: f === HOY ? 2 : 1, monto: f === HOY ? 137980 : 68990 })),
    ventas: {
      hoy: { count: 2, monto: 137980 }, ayerHastaAhora: { count: 1, monto: 68990 }, total: { count: 30, monto: 2069700 },
      ultimas: [{ nombre: 'Cliente Inventado', email: 'inventado@ejemplo.cl', telefono: '+56900000000' }]
    },
    vistasHora: { hoy: [], ayer: new Array(24).fill(10) },
    tickets: [{ nombre: 'Cliente Inventado', email: 'inventado@ejemplo.cl', instagram: '@inventado' }],
    conducta: { 'accion:girar': 200, 'hito:precio': 1000, 'accion:raro': 10 },
    conductaPorDia,
    conversionAccion: { 'accion:girar': 20, 'hito:precio': 50 },
    conversionPorDia,
    ventasPorMomento: { horas: new Array(24).fill(1), dias: [1, 2, 3, 4, 5, 6, 7] },
    ventasPorMetodo: { flow: 20, mercadopago: 10 },
    ventasRecientes: [{ f: '2026-06-15T15:00:00Z', m: 68990, me: 'flow' }],
    fallosChat: { [HOY]: { n: 1, motivo: 'mi correo es inventado@ejemplo.cl' } },
    ticketPromedio: 68990, tiempoPromedioSeg: 95
  };
  const personas = [
    { fecha: '2026-06-15T15:00:00Z', email: 'a.inventado@ejemplo.cl' },          // hoy 11:00
    { fecha: '2026-06-14T15:00:00Z', email: 'b.inventado@ejemplo.cl' },          // ayer 11:00 (antes de las 14:30)
    { fecha: '2026-06-14T20:00:00Z', email: 'c.inventado@ejemplo.cl' },          // ayer 16:00 (después)
    { fecha: '2026-06-15T16:00:00Z', email: 'B.Inventado@ejemplo.cl' },          // b otra vez: no suma
    { fecha: '2026-06-15T16:00:00Z', email: 'manual@ejemplo.cl', manual: true }  // generado a mano: no suma
  ];
  const utilidad = {
    adsOk, adsError: adsOk ? '' : 'Falta el token de Meta',
    filas: dias.map(f => ({
      fecha: f, pedidos: 1, pedidosExternos: 0, ingresos: 68990, costoBandas: 18000, costoEnvios: 4500, pasarela: 2201,
      cargosML: 0, ads: adsOk ? 10000 : 0, utilidad: adsOk ? 34289 : 44289, ruleta: 3000, comprasMeta: 1,
      ruletaDetalle: [{ email: 'd.inventado@ejemplo.cl', premio: '5% OFF' }]
    })),
    costos: { banda: 18000, envio: 4500, pasarela: 0.0319, iva: 0.19 }
  };
  const campañas = [
    { id: '1', name: 'Campaña A', status: 'ACTIVE', daily_budget: '20000',
      insights: { spend: '70000', impressions: '50000', frequency: '1.8', linkClicks: '900', linkCtr: '1.8', cpcLink: '77.7', resultados: 7, costoPorResultado: 10000 } },
    { id: '2', name: 'Vieja', status: 'PAUSED', insights: { spend: '0' } }
  ];
  const ruleta = { porPremio: { p5: { etiqueta: '5% OFF', giros: 100, usados: 10 } } };
  return { snap, personas, utilidad, campañas, ruleta, stock: 40, precio: 68990, ahoraMs: AHORA };
}

test('a la IA no le llega ningún dato de clientes: ni correos, ni nombres, ni textos sueltos', () => {
  const json = JSON.stringify(r.armarResumen(datos()));
  assert.ok(!json.includes('@'), 'ningún correo');
  assert.ok(!/inventado/i.test(json), 'ningún nombre ni correo inventado');
  assert.ok(!json.includes('+569'), 'ningún teléfono');
  assert.ok(!json.includes('<'), 'ninguna clave rara de conducta');
  assert.ok(!json.includes('mi correo es'), 'nada de lo que escribió un cliente en el chat');
});

test('hoy se compara con ayer a esta misma hora, con la misma cuenta del panel', () => {
  const h = r.armarResumen(datos()).hoy;
  assert.strictEqual(h.visitas, 50);
  assert.strictEqual(h.visitasAyerAEstaHora, 145, '14 horas de 10 más media hora');
  assert.strictEqual(h.visitasAyerDiaCompleto, 100);
  assert.strictEqual(h.ventasWeb, 2);
  assert.strictEqual(h.ventasAyerAEstaHora, 1);
  assert.strictEqual(h.conversionPct, 4);
  assert.strictEqual(h.conversionPromedio7DiasPct, 1);
  assert.strictEqual(h.correosRuleta, 1, 'el correo repetido y el manual no suman');
  assert.strictEqual(h.correosRuletaAyerAEstaHora, 1, 'el de las 16:00 de ayer todavía no cuenta');
  assert.strictEqual(h.abrieronCheckout, 10);
  assert.strictEqual(h.gastoAnunciosConIva, 10000);
  assert.strictEqual(h.utilidad, 34289);
});

test('la semana: 7 días completos (hasta ayer) contra los 7 anteriores', () => {
  const s = r.armarResumen(datos()).semana;
  const u7 = s.ultimos7DiasCompletos, p7 = s.los7Anteriores;
  assert.deepStrictEqual([u7.desde, u7.hasta, p7.desde, p7.hasta], ['2026-06-08', '2026-06-14', '2026-06-01', '2026-06-07']);
  assert.strictEqual(u7.visitas, 700);
  assert.strictEqual(u7.ventasWeb, 7);
  assert.strictEqual(u7.conversionPct, 1);
  assert.strictEqual(u7.correosRuleta, 2);
  assert.strictEqual(u7.gastoAnunciosConIva, 70000);
  assert.strictEqual(u7.utilidad, 240023);
  assert.strictEqual(u7.costoPorVentaAnuncios, 10000);
  assert.strictEqual(u7.retornoAnuncios, 6.9);
});

test('checkout, origen y qué lleva a comprar van con los nombres del panel', () => {
  const x = r.armarResumen(datos());
  assert.deepStrictEqual(x.checkout.ultimos7DiasCompletos, { 'Abrió el checkout': 70, 'Pagó': 7 });
  assert.deepStrictEqual(Object.keys(x.checkout.ultimos7DiasCompletos), ['Abrió el checkout', 'Pagó']);
  assert.deepStrictEqual(x.origen.sesionesPorFuenteUltimos7Dias, { instagram: 420 });
  assert.strictEqual(x.origen.comprasRastreadasUltimos7Dias, 7);
  assert.deepStrictEqual(x.queLlevaAComprar.map(q => [q.que, q.pct]), [['Giró el 360°', 10], ['1 · Vio el precio', 5]],
    'ordenado por %, y sin las acciones con menos de 30 sesiones');
  assert.strictEqual(x.ultimos30Dias.length, 30);
  assert.strictEqual(x.ultimos30Dias[29].fecha, HOY);
});

test('anuncios, utilidad de 30 días y ruleta', () => {
  const x = r.armarResumen(datos());
  assert.deepStrictEqual(x.anunciosMeta7Dias.map(c => c.campaña), ['Campaña A'], 'la pausada sin gasto no va');
  assert.strictEqual(x.anunciosMeta7Dias[0].gastoSinIva, 70000);
  assert.strictEqual(x.anunciosMeta7Dias[0].costoPorCompra, 10000);
  assert.strictEqual(x.utilidad30Dias.utilidad, 34289 * 30);
  assert.strictEqual(x.utilidad30Dias.anunciosConIva, 300000);
  assert.strictEqual(x.costos.pasarelaPct, 3.19);
  assert.deepStrictEqual(x.ruleta.premios, [{ premio: '5% OFF', salio: 100, loUsaronParaComprar: 10, usoPct: 10 }]);
  assert.strictEqual(x.ruleta.correosNuevos30Dias, 3);
});

test('sin datos de Meta: lo avisa y no calcula retorno ni costo por venta con gasto cero', () => {
  const x = r.armarResumen(datos({ adsOk: false }));
  assert.strictEqual(x.utilidad30Dias.metaConDatos, false);
  assert.match(x.utilidad30Dias.avisoMeta, /token de Meta/);
  assert.strictEqual(x.semana.ultimos7DiasCompletos.costoPorVentaAnuncios, null);
  assert.strictEqual(x.semana.ultimos7DiasCompletos.retornoAnuncios, null);
  assert.strictEqual(x.hoy.gastoAnunciosConIva, null);
});

// ── La llamada a Claude (simulada) ──
function apiFalsa(respuesta) {
  const llamadas = [];
  return { llamadas, beta: { messages: { create: async p => { llamadas.push(p); return typeof respuesta === 'function' ? respuesta(p) : respuesta; } } } };
}
const SALIDA = {
  resumen: 'Hoy vas mejor que ayer a esta hora.',
  recomendaciones: [{ prioridad: 'alta', tema: 'checkout', titulo: 'Revisa el paso del envío', dato: '70 abrieron, 7 pagaron', accion: 'Prueba el cotizador', comoMedir: 'Mira el embudo en 7 días' }]
};

test('pide el análisis con salida en JSON, esfuerzo alto y respaldo si el modelo declina', async () => {
  const api = apiFalsa({ stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 9000, output_tokens: 3000 },
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(SALIDA) }] });
  const res = await r.llamarClaude({ hoy: { visitas: 1 } }, '¿Por qué bajó?', api);
  const p = api.llamadas[0];
  assert.strictEqual(p.model, r.MODELO);
  assert.strictEqual(p.output_config.effort, 'high');
  assert.strictEqual(p.output_config.format.type, 'json_schema');
  assert.deepStrictEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.strictEqual(p.fallbacks, 'default');
  assert.ok(!('thinking' in p) && !('temperature' in p), 'nada que el modelo rechace');
  assert.match(p.messages[0].content, /«¿Por qué bajó\?»/);
  assert.strictEqual(res.resumen, SALIDA.resumen);
  assert.strictEqual(res.recomendaciones[0].titulo, 'Revisa el paso del envío');
  assert.deepStrictEqual(res.tokens, { entrada: 9000, salida: 3000 });
});

test('si la IA declina, se corta o responde raro, vuelve un error y no una tarjeta rota', async () => {
  assert.deepStrictEqual(await r.llamarClaude({}, '', apiFalsa({ stop_reason: 'refusal', content: [] })), { error: 'rechazado' });
  assert.deepStrictEqual(await r.llamarClaude({}, '', apiFalsa({ stop_reason: 'max_tokens', content: [] })), { error: 'incompleto' });
  assert.deepStrictEqual(await r.llamarClaude({}, '', apiFalsa({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'hola' }] })), { error: 'formato' });
  assert.deepStrictEqual(await r.llamarClaude({}, '', null), { error: 'sin_configurar' });
  const v = r.validarSalida({ resumen: 'x', recomendaciones: [{ prioridad: 'urgente', titulo: 't' }, { titulo: '' }] });
  assert.strictEqual(v.recomendaciones.length, 1);
  assert.strictEqual(v.recomendaciones[0].prioridad, 'media');
});

test('si la API no acepta el respaldo, pide igual sin él; los errores se explican en simple', async () => {
  const Anthropic = require('@anthropic-ai/sdk');
  const como = (Clase, message) => Object.assign(Object.create(Clase.prototype), { message });
  const llamadas = [];
  const api = {
    beta: { messages: { create: async p => { llamadas.push(['beta', p]); throw como(Anthropic.BadRequestError, 'fallbacks: no permitido'); } } },
    messages: { create: async p => { llamadas.push(['normal', p]);
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(SALIDA) }], usage: {} }; } }
  };
  const res = await r.llamarClaude({}, '', api);
  assert.strictEqual(res.resumen, SALIDA.resumen);
  assert.deepStrictEqual(llamadas.map(x => x[0]), ['beta', 'normal']);
  assert.ok(!('fallbacks' in llamadas[1][1]) && !('betas' in llamadas[1][1]));
  assert.match(r.mensajeDeError(como(Anthropic.AuthenticationError, 'x')), /no es válida/);
  assert.match(r.mensajeDeError(como(Anthropic.BadRequestError, 'Your credit balance is too low')), /rechazó el pedido: Your credit balance is too low/);
  assert.match(r.mensajeDeError(como(Anthropic.RateLimitError, 'x')), /ocupada/);
  assert.match(r.mensajeDeError(new Error('otra cosa')), /No se pudo hablar con la IA/);
});

// ── El servicio: un análisis a la vez, sin repetir y con tope ──
function servicioDePrueba({ maxDia = 3, resultado, conPausa = false } = {}) {
  let t = AHORA, guardado = null, llamadas = 0, soltar = null;
  const s = r.crearServicio({
    load: async () => guardado, save: async (k, v) => { guardado = JSON.parse(JSON.stringify(v)); },
    ahora: () => t, maxDia,
    llamar: async () => {
      llamadas++;
      if (conPausa) await new Promise(res => { soltar = res; }); // la IA "pensando" hasta que la prueba la suelte
      if (resultado instanceof Error) throw resultado;
      return resultado || { ...SALIDA, modelo: 'claude-opus-5-5', tokens: {} };
    }
  });
  return { s, avanzar: ms => { t += ms; }, llamadas: () => llamadas, guardado: () => guardado, soltar: () => soltar && soltar() };
}
const juntarDatos = async () => ({ hoy: {} });

test('pedir responde al tiro "pensando" y después deja el análisis guardado', async () => {
  const p = servicioDePrueba({ conPausa: true });
  const st = await p.s.pedir({ juntarDatos, pregunta: '  ¿y   la ruleta? ' });
  assert.strictEqual(st.estado, 'pensando');
  const otra = await p.s.pedir({ juntarDatos });
  assert.strictEqual(otra.estado, 'pensando', 'mientras piensa no arranca otro');
  assert.strictEqual(p.guardado().uso.n, 1, 'el contador del día se guarda al tiro');
  p.soltar();
  await p.s.esperar();
  assert.strictEqual(p.llamadas(), 1);
  const fin = await p.s.estado();
  assert.strictEqual(fin.estado, 'libre');
  assert.strictEqual(fin.ultimo.resumen, SALIDA.resumen);
  assert.strictEqual(fin.ultimo.pregunta, '¿y la ruleta?');
  assert.strictEqual(fin.usadosHoy, 1);
  assert.strictEqual(p.guardado().ultimo.resumen, SALIDA.resumen, 'queda guardado para el próximo deploy');
});

test('un doble clic no paga dos veces, y el tope diario corta', async () => {
  const p = servicioDePrueba({ maxDia: 2 });
  await p.s.pedir({ juntarDatos }); await p.s.esperar();
  p.avanzar(30 * 1000);
  const rep = await p.s.pedir({ juntarDatos });
  assert.strictEqual(rep.repetido, true);
  assert.strictEqual(p.llamadas(), 1);
  p.avanzar(3 * 60 * 1000);
  await p.s.pedir({ juntarDatos }); await p.s.esperar();
  assert.strictEqual(p.llamadas(), 2);
  p.avanzar(3 * 60 * 1000);
  const tope = await p.s.pedir({ juntarDatos });
  assert.strictEqual(tope.error.codigo, 'tope');
  assert.strictEqual(p.llamadas(), 2);
  p.avanzar(24 * 3600 * 1000);
  await p.s.pedir({ juntarDatos }); await p.s.esperar();
  assert.strictEqual(p.llamadas(), 3, 'al día siguiente se puede de nuevo');
});

test('sin la clave de la IA no cuenta para el tope; si falla, avisa sin borrar el último análisis', async () => {
  const sin = servicioDePrueba({ resultado: { error: 'sin_configurar' } });
  await sin.s.pedir({ juntarDatos }); await sin.s.esperar();
  const st = await sin.s.estado();
  assert.strictEqual(st.error.codigo, 'sin_configurar');
  assert.match(st.error.mensaje, /ANTHROPIC_API_KEY/);
  assert.strictEqual(st.usadosHoy, 0);

  const p = servicioDePrueba();
  await p.s.pedir({ juntarDatos }); await p.s.esperar();
  const malo = r.crearServicio({ load: async () => p.guardado(), save: async () => {}, ahora: () => AHORA + 10 * 60000,
    llamar: async () => { throw new Error('se cayó la red'); } });
  await malo.pedir({ juntarDatos }); await malo.esperar();
  const st2 = await malo.estado();
  assert.strictEqual(st2.error.codigo, 'fallo');
  assert.strictEqual(st2.usadosHoy, 1, 'la llamada que no volvió no cuenta: queda solo la que sí se hizo');
  assert.strictEqual(st2.ultimo.resumen, SALIDA.resumen, 'el último análisis sigue a la vista');
});

// ── El panel y el servidor ──
const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};
function montar() {
  const els = {};
  const ctx = vm.createContext({ els, document: { getElementById: id => (els[id] = els[id] || { innerHTML: '', textContent: '', id }) } });
  vm.runInContext(HTML.match(/var IA_TEMAS = \{[^}]*\};/)[0] + '\nvar iaUlt = null;\n' +
    ['esc', 'fechaCortaIA', 'haceCuantoIA', 'htmlIA', 'pintarIA'].map(extraer).join('\n'), ctx);
  return { els, run: c => vm.runInContext(c, ctx) };
}

test('el panel muestra la sección al final (pedido del dueño, 3-dic-2026), con atajo al final del menú', () => {
  const pos = s => HTML.indexOf(s);
  assert.ok(pos('<section id="sec-sorteo"') < pos('<section id="sec-ia">'), 'después de la última sección');
  assert.ok(!HTML.slice(pos('<section id="sec-ia">') + 20).includes('<section'), 'es la última');
  assert.ok(pos("irA('sec-sorteo',this)") < pos("irA('sec-ia',this)"), 'atajo "IA" al final del menú');
  assert.match(HTML, /cargarUtilMensual\(\); cargarIA\(\);/, 'carga el último análisis al abrir el panel');
});

test('lo que escribe la IA se muestra como texto, nunca como HTML', () => {
  const h = montar();
  h.run(`pintarIA({ estado: 'libre', usadosHoy: 1, maxDia: 10, ultimo: { fecha: new Date().toISOString(), pregunta: '<i>x</i>',
    resumen: '<b>ojo</b>', recomendaciones: [{ prioridad: 'alta', tema: 'anuncios', titulo: '<img src=x onerror=alert(1)>', dato: 'd', accion: 'a', comoMedir: 'm' }] } })`);
  const res = h.els['ia-res'].innerHTML;
  assert.ok(!res.includes('<img') && !res.includes('<b>ojo') && !res.includes('<i>x'), 'todo escapado');
  assert.ok(res.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(res, /class="ia-rec alta"/);
  assert.match(res, /📣 Anuncios/);
  assert.strictEqual(h.els['ia-uso'].textContent, '1 de 10 hoy');
});

test('mientras piensa el botón se bloquea, y un error no borra el último análisis', () => {
  const h = montar();
  h.run(`pintarIA({ estado: 'libre', ultimo: { fecha: new Date().toISOString(), resumen: 'r', recomendaciones: [{ prioridad: 'media', tema: 'otro', titulo: 'Título guardado' }] } })`);
  h.run(`pintarIA({ estado: 'pensando' })`);
  assert.strictEqual(h.els['ia-btn'].disabled, true);
  assert.strictEqual(h.els['ia-btn'].textContent, 'Analizando…');
  assert.match(h.els['ia-estado'].innerHTML, /Leyendo tus números/);
  assert.match(h.els['ia-res'].innerHTML, /Título guardado/, 'el análisis anterior sigue a la vista');
  h.run(`pintarIA({ error: { mensaje: 'No se pudo conectar' } })`);
  assert.strictEqual(h.els['ia-btn'].disabled, false);
  assert.match(h.els['ia-estado'].textContent, /No se pudo conectar/);
  assert.match(h.els['ia-res'].innerHTML, /Título guardado/);
});

test('las rutas del servidor piden la clave del panel', () => {
  assert.match(SERVER, /app\.get\('\/admin\/recomendaciones', async \(req, res\) => \{\s*if \(!clavePanelOk\(req, res\)\) return;/);
  assert.match(SERVER, /app\.post\('\/admin\/recomendaciones', async \(req, res\) => \{\s*if \(!clavePanelOk\(req, res\)\) return;/);
});
