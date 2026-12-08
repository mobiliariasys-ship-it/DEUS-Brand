'use strict';
// IA DEUS optimizada para imágenes y para el negocio (pedido del dueño,
// 6-dic-2026: «que quede lo mejor optimizada para generación de imágenes y
// análisis económico»; eligió «ver y pedir imágenes», «potenciar ventas con
// cambios en la web para un negocio rentable a mediano plazo y sostenible» y
// «más en plata y revisiones»; y que estudie qué le gusta al visitante y las
// tendencias del nicho). Cuida que:
//  - la IA MIRE las imágenes (le llegan como imágenes, no como links);
//  - pueda pedir imágenes a la tarea y dejarle a Claude Code pedidos de la web;
//  - piense más cuando se habla de plata, ventas, la web o imágenes, y en las
//    revisiones, sin pasarse en lo demás;
//  - una imagen que no carga no la deje sin responder.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const a = require('../services/asistente');

const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const CLAUDE_MD = fs.readFileSync(path.join(__dirname, '..', 'CLAUDE.md'), 'utf8');
const T0 = Date.parse('2026-12-06T16:05:00Z');
const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });

function armarIA(respuestas, { st, verImagenes, pedirImagenes } = {}) {
  const datos = st || {};
  const pedidos = [];
  const asis = a.crearAsistente({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => T0, configurado: () => true, horas: [], horaLectura: null, web: false,
    crear: async p => {
      pedidos.push(JSON.parse(JSON.stringify(p)));
      const r = respuestas.shift();
      if (!r) throw new Error('no esperaba otra llamada');
      if (r instanceof Error) throw r;
      return r;
    },
    juntarDatos: async () => a.armarDatos({ resumen: {} }),
    ...(verImagenes ? { verImagenes } : {}),
    ...(pedirImagenes ? { pedirImagenes } : {})
  });
  return { asis, pedidos, datos };
}

const IMAGENES = [
  { url: 'https://cdn.ejemplo.com/1.png', idea: 'Puño cerrado', formato: '4:5', posicion: 'puño cerrado', prompt: 'Foto…', fecha: '2026-12-06T11:40:00Z', calificacion: { estrellas: 5, gusta: true } },
  { url: 'https://cdn.ejemplo.com/2.png', idea: 'De perfil', formato: '1:1', prompt: 'Foto…', fecha: '2026-12-06T11:40:00Z', calificacion: { estrellas: 2, gusta: false, nota: 'La banda queda salida' } },
  { url: 'javascript:alert(1)', idea: 'Mala', formato: '1:1', prompt: '', fecha: '', calificacion: null }
];

test('ver_imagenes: la IA recibe las imágenes de verdad, con su calificación', async () => {
  const pedidas = [];
  const h = armarIA([conHerramientas(usar('ver_imagenes', { cuales: 'peor_calificadas', cantidad: 3 })), texto('La de perfil tiene la banda suelta.')], {
    verImagenes: async (cuales, n) => { pedidas.push([cuales, n]); return IMAGENES; }
  });
  await h.asis.mensaje('¿por qué quedó mal la de perfil?');
  await h.asis.esperar();
  assert.deepStrictEqual(pedidas, [['peor_calificadas', 3]]);
  const res = h.pedidos[1].messages.at(-1).content[0];
  assert.strictEqual(res.type, 'tool_result');
  assert.ok(Array.isArray(res.content), 'van bloques, no un JSON con links');
  const imgs = res.content.filter(b => b.type === 'image');
  assert.deepStrictEqual(imgs.map(b => b.source), [{ type: 'url', url: 'https://cdn.ejemplo.com/1.png' }, { type: 'url', url: 'https://cdn.ejemplo.com/2.png' }], 'solo links https');
  const meta = JSON.parse(res.content[0].text);
  assert.deepStrictEqual(meta.imagenes.map(x => [x.n, x.idea, x.calificacion && x.calificacion.estrellas]), [[1, 'Puño cerrado', 5], [2, 'De perfil', 2]]);
  assert.ok(!JSON.stringify(meta).includes('cdn.ejemplo.com'), 'el link no se repite como texto');
  assert.match(meta.nota, /5 perfecta, 4 bien puesta pero le falta algo, 1 a 3 la banda mal puesta/);
});

test('pedir_imagenes: le encarga imágenes a la tarea (máximo 3 por mensaje)', async () => {
  const recibidos = [];
  const pedido = { descripcion: 'Banda negra colgando de un gancho, fondo de concreto', posicion: 'colgando', formato: '1:1', cantidad: 2, porque: 'El dueño la pidió' };
  const h = armarIA([conHerramientas(usar('pedir_imagenes', pedido, 'a'), usar('pedir_imagenes', pedido, 'b'), usar('pedir_imagenes', pedido, 'c'), usar('pedir_imagenes', pedido, 'd')), texto('Listo, llegan en la próxima tanda.')], {
    pedirImagenes: async b => { recibidos.push(b); return { ok: true, id: recibidos.length, nota: 'la próxima tanda lo hace primero' }; }
  });
  await h.asis.mensaje('hazme fotos de la banda colgando');
  await h.asis.esperar();
  assert.strictEqual(recibidos.length, 3);
  assert.deepStrictEqual(recibidos[0], { ...pedido, cancelar: undefined });
  const res = h.pedidos[1].messages.at(-1).content;
  assert.ok(!res[0].is_error && !res[2].is_error);
  assert.strictEqual(res[3].is_error, true);
  assert.match(res[3].content, /Máximo 3 pedidos de imágenes por mensaje/);
});

const WEB = { titulo: 'Envío gratis junto al precio', detalle: 'En la primera pantalla, bajo el precio, decir «Envío gratis a todo Chile».', dato: 'El 62% de los que abren el checkout se va en el paso del envío.', impacto: 'Conversión del checkout de 19% a 22%, sin tocar el precio.', area: 'checkout', prioridad: 'alta' };

test('pedir_cambio_web: Claude Code recibe el pedido con su dato e impacto; se valida, se ve y se cierra', async () => {
  const h = armarIA([
    conHerramientas(usar('pedir_cambio_web', { titulo: 'Algo', detalle: 'Cambiar algo.', dato: 'Un dato.' }, 'sin-impacto'), usar('pedir_cambio_web', WEB, 'ok'), usar('pedir_cambio_web', { ...WEB, titulo: WEB.titulo.toUpperCase() }, 'repetido')),
    texto('Le dejé a Claude Code mostrar el envío gratis junto al precio.'),
    texto('Ok.')
  ]);
  await h.asis.mensaje('¿qué cambiarías en la web para vender más?');
  await h.asis.esperar();
  const res = h.pedidos[1].messages.at(-1).content;
  assert.strictEqual(res[0].is_error, true);
  assert.match(res[0].content, /qué número debería mover/);
  assert.match(JSON.parse(res[1].content).nota, /guardado para Claude Code/);
  assert.match(res[2].content, /Ya está pedido/);
  const pw = await h.asis.pedidosWeb();
  assert.strictEqual(pw.pendientes.length, 1);
  assert.deepStrictEqual({ ...pw.pendientes[0], id: 0, fecha: '' }, { id: 0, fecha: '', ...WEB, estado: 'pendiente', cerrado: undefined });
  assert.strictEqual((await h.asis.estado()).cambiosWeb.length, 1);
  // En el turno siguiente lo ve en su contexto, para no repetirlo.
  await h.asis.mensaje('gracias');
  await h.asis.esperar();
  const ctx = h.pedidos[2].messages.at(-1).content.map(c => c.text || '').join('\n');
  assert.match(ctx, /Tus pedidos de cambios en la web para Claude Code, todavía pendientes/);
  assert.match(ctx, /\(06-12, checkout, alta\) «Envío gratis junto al precio» → Conversión del checkout de 19% a 22%/);
  // La IA lo cierra cuando se hizo.
  const id = pw.pendientes[0].id;
  const h2 = armarIA([conHerramientas(usar('pedir_cambio_web', { cerrar: id, estado: 'hecho' })), texto('Cerrado.')], { st: h.datos });
  await h2.asis.mensaje('ya se hizo lo del envío');
  await h2.asis.esperar();
  const pw2 = await h2.asis.pedidosWeb();
  assert.deepStrictEqual([pw2.pendientes.length, pw2.cerradosRecientes[0].estado], [0, 'hecho']);
});

test('el dueño puede descartar un pedido de la web desde el panel', async () => {
  const h = armarIA([conHerramientas(usar('pedir_cambio_web', WEB)), texto('Listo.')]);
  await h.asis.mensaje('mejora el checkout');
  await h.asis.esperar();
  const id = (await h.asis.pedidosWeb()).pendientes[0].id;
  await h.asis.borrarMemoria(id);
  const pw = await h.asis.pedidosWeb();
  assert.deepStrictEqual([pw.pendientes.length, pw.cerradosRecientes[0].estado], [0, 'descartado']);
});

test('piensa más en plata, ventas, la web, imágenes y revisiones (con esfuerzo medio como tope, para gastar un 80% menos)', async () => {
  // El dueño pidió que la IA del panel gaste un 80% menos (8-dic-2026): lo que
  // antes era xhigh/high ahora es medium, y lo demás low.
  assert.strictEqual(a.esfuerzoDe('revision', ''), 'medium');
  assert.strictEqual(a.esfuerzoDe('lectura', ''), 'medium');
  assert.strictEqual(a.esfuerzoDe('evento', '¿cuánto vendí?'), 'low');
  for (const t of ['¿cuánto vendí hoy?', '¿es rentable el negocio?', 'mira esta imagen', 'qué cambio en la web', '¿conviene subir el precio?']) assert.strictEqual(a.esfuerzoDe('chat', t), 'medium', t);
  for (const t of ['hola', 'gracias', '¿llegó el pedido de Ñuñoa?']) assert.strictEqual(a.esfuerzoDe('chat', t), 'low', t);
  assert.ok(a.TOKENS_POR_ESFUERZO.xhigh > a.TOKENS_POR_ESFUERZO.high && a.TOKENS_POR_ESFUERZO.high > a.TOKENS_POR_ESFUERZO.medium);

  const h = armarIA([texto('Vas en 3 ventas.'), texto('¡De nada!')]);
  await h.asis.mensaje('¿cómo van las ventas hoy?');
  await h.asis.esperar();
  assert.deepStrictEqual([h.pedidos[0].output_config.effort, h.pedidos[0].max_tokens], ['medium', a.TOKENS_POR_ESFUERZO.medium]);
  await h.asis.mensaje('gracias');
  await h.asis.esperar();
  assert.deepStrictEqual([h.pedidos[1].output_config.effort, h.pedidos[1].max_tokens], ['low', a.TOKENS_POR_ESFUERZO.low], 'solo cuenta lo que escribió desde la última respuesta');
});

test('crearMensaje va con streaming, con respaldo de modelo, y sin respaldo si la API no lo acepta', async () => {
  const llamadas = [];
  const sdk = nombre => ({ stream: body => { llamadas.push([nombre, body]); return { finalMessage: async () => ({ id: nombre }) }; } });
  const r = await a.crearMensaje({ model: 'm', max_tokens: 48000 }, { beta: { messages: sdk('beta') }, messages: sdk('normal') });
  assert.strictEqual(r.id, 'beta');
  assert.deepStrictEqual(llamadas[0][1], { model: 'm', max_tokens: 48000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });

  // Un 400 al respaldo: se pide igual sin él.
  const malo = new Anthropic.BadRequestError(400, { error: { message: 'fallbacks no' } }, 'fallbacks no', new Headers());
  const conError = { beta: { messages: { stream: () => ({ finalMessage: async () => { throw malo; } }) } }, messages: sdk('normal') };
  const r2 = await a.crearMensaje({ model: 'm', max_tokens: 100 }, conError);
  assert.strictEqual(r2.id, 'normal');
  assert.deepStrictEqual(llamadas.at(-1)[1], { model: 'm', max_tokens: 100 });

  // Sin stream en el SDK: va sin él y con un tope que no exige streaming.
  const sinStream = { beta: { messages: { create: async b => ({ id: 'create', b }) } } };
  const r3 = await a.crearMensaje({ model: 'm', max_tokens: 48000 }, sinStream);
  assert.strictEqual(r3.b.max_tokens, 21000);
});

test('si una imagen no se puede cargar, la IA contesta igual sin ella', async () => {
  const err = Object.assign(new Error('Unable to download the image from url'), { status: 400 });
  const h = armarIA([conHerramientas(usar('ver_imagenes', { cuales: 'ultima_tanda' })), err, texto('No pude ver una imagen, pero…')], {
    verImagenes: async () => IMAGENES.slice(0, 1)
  });
  await h.asis.mensaje('mira la última tanda de imágenes');
  await h.asis.esperar();
  assert.strictEqual(h.pedidos.length, 3);
  const ultimo = JSON.stringify(h.pedidos[2].messages);
  assert.ok(!ultimo.includes('"type":"url"'), 'sin el link de la imagen');
  assert.match(ultimo, /Aquí iba una imagen que no se pudo cargar/);
  assert.strictEqual(a.sinImagenesPorLink([{ role: 'user', content: [{ type: 'text', text: 'hola' }] }]), null);
});

test('la IA sabe el norte del negocio, qué mirar del visitante y las tendencias; Claude Code sabe dónde leer sus pedidos', () => {
  assert.match(a.SISTEMA, /El norte del negocio \(lo pidió el dueño el 6-dic-2026\): vender más con cambios en la web/);
  assert.match(a.SISTEMA, /punto de equilibrio/);
  assert.match(a.SISTEMA, /Una venta que deja menos de lo que costó traerla no es crecimiento/);
  assert.match(a.SISTEMA, /Qué le gusta al visitante/);
  assert.match(a.SISTEMA, /«queLlevaAComprar»/);
  assert.match(a.SISTEMA, /no confundas interés con causa/);
  assert.match(a.SISTEMA, /atrevidas e interesantes \(la banda colgando/);
  assert.match(a.SISTEMA, /siempre con razonamiento sólido/);
  assert.match(a.SISTEMA, /Tendencias del nicho: con web_search/);
  assert.match(a.SISTEMA, /Con ver_imagenes MIRAS las imágenes de verdad/);
  assert.match(a.SISTEMA, /Para la tienda \(la página, el checkout, la ruleta, los correos o los envíos\) usa pedir_cambio_web/);
  assert.ok(!/Tú no generas imágenes/.test(a.SISTEMA));
  for (const n of ['ver_imagenes', 'pedir_imagenes', 'pedir_cambio_web']) assert.ok(a.HERRAMIENTAS.some(t => t.name === n), n);
  assert.match(a.TEMAS_LECTURA.domingo, /fotos atrevidas que paran el scroll/);
  // El servidor conecta todo y Claude Code lee los pedidos antes de tocar la web.
  assert.match(SRV, /: ideasAnuncios\.imagenesParaVer\(cuales, cantidad\)/);
  assert.match(SRV, /pedirImagenes: cuerpo => ideasAnuncios\.pedirImagenes\(cuerpo\)/);
  assert.match(SRV, /app\.get\('\/admin\/metricas\/pedidos-web', async \(req, res\) => \{\n  if \(!claveMetricasOk\(req, res\)\) return;/);
  assert.match(CLAUDE_MD, /curl -sS https:\/\/deusbrand\.cl\/admin\/metricas\/pedidos-web/);
});

test('el panel muestra lo que la IA le pidió a Claude Code para la tienda, y se puede descartar', () => {
  const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  const i = ADMIN.indexOf('🛒 Lo que le pidió a Claude Code para la tienda');
  assert.ok(i > 0);
  const bloque = ADMIN.slice(i, i + 900);
  assert.match(bloque, /esc\(p\.titulo\)/);
  assert.match(bloque, /esc\(p\.impacto\)/);
  assert.match(bloque, /borrarMemIA\(' \+ Number\(p\.id\) \+ '\)/);
});

test('ver_imagenes también trae las fotos de Meta (base64), máximo 2 veces por turno', async () => {
  const pedidas = [];
  const fotos = [
    { base64: Buffer.from('jpg').toString('base64'), tipo: 'image/jpeg', idea: 'Foto de Meta: negra 4x5', creada: '2026-05-01', resultados: { compras: 34, gasto: 158000, costoPorCompra: 4652, ctr: 2.1 } },
    { base64: 'xxx', tipo: 'text/html', idea: 'mala' }
  ];
  const h = armarIA([
    conHerramientas(usar('ver_imagenes', { cuales: 'meta_mas_vendieron' }, 'a'), usar('ver_imagenes', { cuales: 'meta_otras' }, 'b'), usar('ver_imagenes', { cuales: 'meta_otras' }, 'c')),
    texto('Las que más vendieron llevan texto blanco en letra ancha.')
  ], { verImagenes: async (cuales, n) => { pedidas.push(cuales); return fotos; } });
  await h.asis.mensaje('¿qué letra usan mis fotos de Meta que más vendieron?');
  await h.asis.esperar();
  assert.deepStrictEqual(pedidas, ['meta_mas_vendieron', 'meta_otras']);
  const res = h.pedidos[1].messages.at(-1).content;
  const imgs = res[0].content.filter(b => b.type === 'image');
  assert.deepStrictEqual(imgs.map(b => b.source), [{ type: 'base64', media_type: 'image/jpeg', data: fotos[0].base64 }], 'solo imágenes de verdad');
  const meta = JSON.parse(res[0].content[0].text);
  assert.deepStrictEqual(meta.imagenes, [{ n: 1, idea: 'Foto de Meta: negra 4x5', creada: '2026-05-01', resultados: fotos[0].resultados }]);
  assert.match(meta.nota, /Fíjate en su tipografía y sus textos/);
  assert.strictEqual(res[2].is_error, true);
  assert.match(res[2].content, /Ya miraste fotos de Meta 2 veces/);
});

test('si falla una foto de una herramienta se quita, pero no las que mandó el dueño', () => {
  const delDueno = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } };
  const msgs = [
    { role: 'user', content: [delDueno, { type: 'text', text: 'mira' }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBB' } }] }] }
  ];
  const l = a.sinImagenesPorLink(msgs);
  assert.deepStrictEqual(l[0].content[0], delDueno);
  assert.deepStrictEqual(l[1].content[0].content, [{ type: 'text', text: '(Aquí iba una imagen que no se pudo cargar.)' }]);
});

test('la IA sabe de letras, tendencias, productos y competencia', () => {
  assert.match(a.SISTEMA, /letra estilo Eurostile Bold Extended \(ancha, gruesa, geométrica, de esquinas cuadradas\)/);
  assert.match(a.SISTEMA, /«calificaciones\.textos»/);
  assert.match(a.SISTEMA, /Fotos de sus anuncios en Meta: con ver_imagenes \(meta_mas_vendieron o meta_otras\)/);
  assert.match(a.SISTEMA, /Tendencias nuevas \(pedido del dueño, 6-dic-2026\): estate atento a lo que está empezando a sonar AHORA/);
  assert.match(a.SISTEMA, /El estilo GTA 6 fue solo un ejemplo del dueño de cómo aprovechar una ola: ya salió y su boom pasó; no lo propongas como tendencia/);
  assert.match(a.SISTEMA, /cuánto le queda a la ola/);
  assert.match(a.SISTEMA, /el dueño le pone estrellas aparte a cómo quedó el texto/);
  assert.match(a.SISTEMA, /nunca logos, personajes, nombres ni marcas de otros/);
  assert.match(a.SISTEMA, /Cuando el dueño te mande la captura de un anuncio que le gustó/);
  assert.match(a.SISTEMA, /Un precio «antes» tachado solo puede ser un precio real que la tienda cobró/);
  assert.match(a.SISTEMA, /Productos y competencia \(pedido del dueño, 6-dic-2026; tu lectura de los martes\)/);
  assert.match(a.SISTEMA, /Nunca compres, encargues ni publiques nada: el dueño decide/);
  assert.match(a.TEMAS_LECTURA.martes, /Competencia y productos nuevos \(revisión semanal pedida por el dueño\)/);
  assert.match(a.TEMAS_LECTURA.domingo, /tendencias nuevas que están empezando a subir/);
  assert.ok(!/GTA/.test(a.TEMAS_LECTURA.domingo));
  const ver = a.HERRAMIENTAS.find(t => t.name === 'ver_imagenes');
  assert.deepStrictEqual(ver.input_schema.properties.cuales.enum.filter(x => /^meta_/.test(x)), ['meta_mas_vendieron', 'meta_otras']);
  assert.match(SRV, /fotosMetaParaVer\(\{ cuales, cantidad, biblioteca: \(\) => metaAds\.bibliotecaConResultados\(\), bajar: h => metaAds\.imagenBiblioteca\(h\)/);
});
