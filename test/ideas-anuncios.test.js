'use strict';
// Ideas de anuncios con imágenes de Higgsfield (pedido del dueño, 5-dic-2026:
// «que la IA analice las fotos de las campañas y haga ideas ella sola ocupando
// Higgsfield»; eligió ideas + imágenes solas, tope de 1.000 créditos por semana
// y 3 tandas al día). Cuida que:
//  - solo entren tandas bien formadas, con links https (nada de javascript:);
//  - se lleve la cuenta de los créditos de los últimos 7 días contra el tope;
//  - la IA DEUS reciba la novedad y pueda leerlas, y el panel las muestre sin
//    abrirle la puerta a HTML ajeno;
//  - las rutas pidan la clave que corresponde.
// Los links e ideas son inventados: estas pruebas no gastan créditos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ia = require('../services/ideas-anuncios');

const DIA = 24 * 60 * 60 * 1000;
function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const img = (n, creditos = 0.75) => ({ url: 'https://cdn.ejemplo.com/higgsfield/' + n + '.png', creditos, modelo: 'gpt_image_2_6' });
const idea = (titulo, imagenes = [img(1), img(2)]) => ({
  titulo, porque: 'El anuncio de la banda negra tiene el mejor CTR (2,1%).', basadoEn: 'Anuncio «Negra 4:5»',
  texto: 'Sin suscripción, para siempre.', titular: 'Mide tu recuperación', formato: '4:5', prompt: 'Foto de producto…', imagenes
});

function armar(t0 = Date.parse('2026-12-05T18:00:00Z')) {
  const st = almacen();
  const reloj = { t: t0 };
  const novedades = [];
  const ideas = ia.crearIdeas({ load: st.load, save: st.save, ahora: () => reloj.t, novedad: async n => { novedades.push(n); } });
  return { st, reloj, novedades, ideas };
}

test('una tanda bien formada se guarda, suma sus créditos y le avisa a la IA DEUS', async () => {
  delete process.env.IDEAS_TOPE_SEMANAL;
  const h = armar();
  const r = await h.ideas.recibir({ analisis: 'El negro rinde mejor que el rosado.', anuncios: 7, ideas: [idea('Negra al gimnasio'), idea('Sin mensualidad', [img(3)])] });
  assert.deepStrictEqual([r.ok, r.ideas, r.imagenes, r.creditos], [true, 2, 3, 2.25]);
  assert.deepStrictEqual(r.presupuesto, { tope: 1000, gastadoSemana: 2.25, quedan: 997.75 });
  const guardada = h.st.datos[ia.ARCHIVO].tandas[0];
  assert.strictEqual(guardada.anuncios, 7);
  assert.strictEqual(guardada.ideas[0].imagenes[0].url, 'https://cdn.ejemplo.com/higgsfield/1.png');
  assert.strictEqual(h.novedades.length, 1);
  assert.strictEqual(h.novedades[0].tipo, 'anuncios');
  assert.match(h.novedades[0].texto, /2 ideas nuevas de anuncios con 3 imágenes de Higgsfield \(2\.25 créditos; van 2\.25 de 1000 en 7 días\): «Negra al gimnasio», «Sin mensualidad»/);
  assert.match(h.novedades[0].texto, /ideas_anuncios/);

  // La tarea programada ve cuánto queda y qué ideas ya se dieron.
  const tarea = await h.ideas.paraLaTarea();
  assert.strictEqual(tarea.presupuesto.quedan, 997.75);
  assert.deepStrictEqual(tarea.recientes[0].ideas, ['Negra al gimnasio', 'Sin mensualidad']);
  assert.deepStrictEqual(tarea.porTanda, { ideas: 3, versiones: 2, formatos: ['1:1', '4:5', '9:16'] });
  // La IA DEUS, sin los prompts largos.
  const paraIA = await h.ideas.paraLaIA();
  assert.strictEqual(paraIA.tandas[0].ideas[0].imagenes, 2);
  assert.ok(!('prompt' in paraIA.tandas[0].ideas[0]));
});

test('los créditos se cuentan de los últimos 7 días y se marca la tanda que pasa el tope', async () => {
  process.env.IDEAS_TOPE_SEMANAL = '3';
  try {
    const h = armar();
    await h.ideas.recibir({ ideas: [idea('Uno', [img(1, 2)])] });
    const r = await h.ideas.recibir({ ideas: [idea('Dos', [img(2, 2)])] });
    assert.strictEqual(r.aviso, 'Esta tanda pasó el tope semanal.');
    assert.strictEqual(h.st.datos[ia.ARCHIVO].tandas[0].pasoTope, true);
    assert.deepStrictEqual((await h.ideas.paraLaTarea()).presupuesto, { tope: 3, gastadoSemana: 4, quedan: 0 });
    h.reloj.t += 7 * DIA + 1000;
    assert.deepStrictEqual((await h.ideas.paraLaTarea()).presupuesto, { tope: 3, gastadoSemana: 0, quedan: 3 }, 'pasada una semana se liberan');
  } finally { delete process.env.IDEAS_TOPE_SEMANAL; }
});

test('con dos servidores a la vez (deploy de Render) ninguno pierde la tanda del otro', async () => {
  const st = almacen();
  const reloj = { t: Date.parse('2026-12-06T01:13:00Z') };
  const viejo = ia.crearIdeas({ load: st.load, save: st.save, ahora: () => reloj.t });
  const nuevo = ia.crearIdeas({ load: st.load, save: st.save, ahora: () => reloj.t });
  await viejo.recibir({ ideas: [idea('Primera')] });
  assert.strictEqual((await nuevo.estado()).tandas.length, 1, 'el nuevo ya leyó lo que había');
  reloj.t += 60 * 1000;
  await viejo.recibir({ ideas: [idea('Llegó al viejo durante el deploy')] });
  const vistas = await nuevo.paraLaTarea();
  assert.deepStrictEqual(vistas.recientes.map(r => r.ideas[0]), ['Llegó al viejo durante el deploy', 'Primera'], 'el nuevo ve la tanda que recibió el viejo');
  reloj.t += 60 * 1000;
  await nuevo.recibir({ ideas: [idea('Tercera')] });
  assert.deepStrictEqual(st.datos[ia.ARCHIVO].tandas.map(x => x.ideas[0].titulo), ['Tercera', 'Llegó al viejo durante el deploy', 'Primera'], 'guardar en el nuevo no borra la del viejo');
});

test('solo entran tandas bien formadas y links https de verdad', async () => {
  const h = armar();
  await assert.rejects(h.ideas.recibir({}), /no trae ideas/);
  await assert.rejects(h.ideas.recibir({ ideas: Array(7).fill(idea('x')) }), /Como mucho 6 ideas/);
  await assert.rejects(h.ideas.recibir({ ideas: [{ porque: 'sin título' }] }), /no trae título/);
  for (const url of ['javascript:alert(1)', 'http://cdn.ejemplo.com/a.png', 'https://cdn.ejemplo.com/a.png" onerror="x', 'https://cdn ejemplo.com/a.png', '']) {
    await assert.rejects(h.ideas.recibir({ ideas: [idea('x', [{ url, creditos: 1 }])] }), /link https válido/, url);
  }
  await assert.rejects(h.ideas.recibir({ ideas: [idea('x', [{ url: 'https://cdn.ejemplo.com/a.png' }])] }), /cuántos créditos/);
  // El texto llega limpio y corto; un formato raro queda en 4:5.
  const r = await h.ideas.recibir({ ideas: [{ ...idea('<b>Título</b>'), formato: '16:9', texto: 'x'.repeat(2000) }] });
  const guardada = h.st.datos[ia.ARCHIVO].tandas[0].ideas[0];
  assert.strictEqual(r.ok, true);
  assert.strictEqual(guardada.titulo, 'bTítulo/b');
  assert.strictEqual(guardada.formato, '4:5');
  assert.strictEqual(guardada.texto.length, 700);
  assert.ok(!JSON.stringify(h.st.datos).includes('<'), 'nada de etiquetas guardadas');
});

test('el servidor: la tarea usa la clave de métricas, el panel la suya, y la IA DEUS tiene su herramienta', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const ruta = (metodo, r) => {
    const i = server.indexOf("app." + metodo + "('" + r + "'");
    assert.ok(i > 0, metodo + ' ' + r);
    return server.slice(i, i + 300);
  };
  assert.match(ruta('get', '/admin/metricas/ideas-anuncios'), /claveMetricasOk\(req, res\)/);
  assert.match(ruta('post', '/admin/ideas-anuncios'), /claveMetricasOk\(req, res\)/);
  assert.match(ruta('get', '/admin/ideas-anuncios'), /clavePanelOk\(req, res\)/);
  assert.match(server, /ideasAnuncios: \(\) => ideasAnuncios\.paraLaIA\(\)/);

  const asis = fs.readFileSync(path.join(__dirname, '..', 'services', 'asistente.js'), 'utf8');
  assert.match(asis, /name: 'ideas_anuncios'/);
  assert.match(asis, /if \(nombre === 'ideas_anuncios'\)/);
  assert.match(asis, /Ads, Ideas de anuncios, Canales/);
});

test('la IA DEUS lee las tandas con ideas_anuncios', async () => {
  const a = require('../services/asistente');
  const st = almacen();
  const llamadas = [];
  let vuelta = 0;
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-05T18:00:00Z'), configurado: () => true, horas: [], horaLectura: null, imagenes: true,
    juntarDatos: async () => ({}),
    ideasAnuncios: async () => ({ presupuesto: { tope: 1000, gastadoSemana: 4.5, quedan: 995.5 }, tandas: [{ fecha: '2026-12-05T17:00:00Z', ideas: [{ titulo: 'Negra al gimnasio' }] }] }),
    crear: async params => {
      llamadas.push(params);
      vuelta++;
      if (vuelta === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'ideas_anuncios', input: {} }] };
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Probaría «Negra al gimnasio».' }] };
    }
  });
  await asis.mensaje('¿qué ideas de anuncios llegaron?');
  await asis.esperar();
  const resultado = JSON.stringify(llamadas[1].messages);
  assert.match(resultado, /Negra al gimnasio/);
  assert.match(resultado, /Ideas de anuncios/);
  assert.ok(llamadas[0].tools.some(t => t.name === 'ideas_anuncios'));
});

test('el panel tiene la sección, la carga con su clave y pinta sin abrirle la puerta a HTML ajeno', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(html, /<section id="sec-ideas" class="plegable cerrada">/);
  assert.match(html, /onclick="irA\('sec-ideas',this\)"/);
  assert.match(html, /fetch\(BASE\+'\/admin\/ideas-anuncios\?clave='\+encodeURIComponent\(clave\)\)/);
  assert.match(html, /cargarIdeasAnuncios\(\); cargarResenasPanel\(\);/);

  const fn = nombre => {
    const i = html.indexOf('function ' + nombre + '(');
    let n = 0, j = html.indexOf('{', i);
    for (let k = j; k < html.length; k++) { if (html[k] === '{') n++; else if (html[k] === '}' && --n === 0) return html.slice(i, k + 1); }
    throw new Error(nombre);
  };
  const caja = { innerHTML: '' };
  const ctx = { document: { getElementById: () => caja }, ideasAnuncios: [], VIDEOS: { lista: [], pedidos: [] } };
  vm.runInNewContext(['esc', 'escA', 'urlImagenIdea', 'chipCalif', 'pintarIdeasAnuncios'].map(fn).join('\n'), ctx);
  ctx.pintarIdeasAnuncios([{ fecha: '2026-12-05T18:00:00Z', anuncios: 5, creditos: 1.5, analisis: 'Vio <script>x</script>',
    ideas: [{ titulo: 'Negra <img src=x onerror=alert(1)>', porque: 'Porque sí', texto: 'Texto', titular: 'Titular', formato: '4:5', prompt: 'p',
      imagenes: [{ url: 'https://cdn.ejemplo.com/1.png' }, { url: 'javascript:alert(1)' }] }] }]);
  assert.match(caja.innerHTML, /<img src="https:\/\/cdn\.ejemplo\.com\/1\.png"/);
  assert.ok(!caja.innerHTML.includes('javascript:'), 'un link raro no se pinta');
  assert.ok(!caja.innerHTML.includes('<script>') && !caja.innerHTML.includes('<img src=x'), 'el texto va escapado');
  assert.match(caja.innerHTML, /Copiar texto/);
  assert.match(caja.innerHTML, /🎬 Pedir video/);
  ctx.pintarIdeasAnuncios([]);
  assert.match(caja.innerHTML, /Todavía no llega ninguna tanda/);
});

test('el servidor entrega los anuncios con gasto, sus números y la imagen de cada uno (videos: su portada)', async () => {
  process.env.META_ADS_ACCESS_TOKEN = 'token-de-prueba';
  process.env.META_AD_ACCOUNT_ID = 'act_prueba';
  const meta = require('../services/meta-ads');
  const orig = global.fetch;
  const pedidas = [];
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  global.fetch = async url => {
    const u = new URL(String(url));
    pedidas.push(u.pathname + u.search);
    const json = d => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => d });
    if (u.pathname.endsWith('/act_prueba/insights')) return json({ data: [
      { ad_id: '111', ad_name: 'Video ventas', campaign_name: 'solid', spend: '788344', impressions: '222916', ctr: '1.2812', cpc: '275.3', inline_link_clicks: '2091', frequency: '1.93', actions: [{ action_type: 'omni_purchase', value: '23' }], cost_per_action_type: [{ action_type: 'omni_purchase', value: '34276.7' }] },
      { ad_id: '222', ad_name: 'Sin gasto', spend: '0' },
      { ad_id: '333', ad_name: 'Foto', campaign_name: 'solid', spend: '194680', impressions: '66054', ctr: '0.73', cpc: '401', actions: [] }
    ] });
    assert.ok(!u.searchParams.has('ids'), 'Meta ya no acepta ?ids= desde v26.0');
    if (u.pathname.endsWith('/111')) return json({ effective_status: 'ACTIVE', creative: { id: '90001', object_type: 'VIDEO', body: 'Potencia tu rendimiento', video_id: '7001' } });
    if (u.pathname.endsWith('/333')) return json({ effective_status: 'PAUSED', creative: { id: '90003', object_type: 'SHARE', body: 'Foto', title: 'DEUS Band', image_url: 'https://scontent.ejemplo.net/foto.jpg' } });
    if (u.pathname.endsWith('/90001')) return json({ object_type: 'VIDEO', video_id: '7001', thumbnail_url: 'https://scontent.ejemplo.net/mini.jpg' });
    if (u.pathname.endsWith('/7001')) return json({ thumbnails: { data: [{ uri: 'https://scontent.ejemplo.net/chica.jpg', width: 200 }, { uri: 'https://scontent.ejemplo.net/portada.jpg', width: 1080, is_preferred: true }] } });
    if (u.hostname === 'scontent.ejemplo.net') return { ok: true, status: 200, headers: { get: k => (k === 'content-type' ? 'image/jpeg' : null) }, arrayBuffer: async () => PNG };
    throw new Error('pedido inesperado ' + u);
  };
  try {
    const lista = await meta.anunciosConCreativo(7);
    assert.deepStrictEqual(lista.map(a => [a.id, a.tipo, a.estado, a.creativo]), [['111', 'video', 'ACTIVE', '90001'], ['333', 'imagen', 'PAUSED', '90003']], 'solo los con gasto, el que más gastó primero');
    assert.deepStrictEqual([lista[0].gasto, lista[0].ctr, lista[0].cpc, lista[0].compras, lista[0].costoPorCompra, lista[0].frecuencia], [788344, 1.28, 275, 23, 34277, 1.93]);
    assert.strictEqual(lista[1].compras, 0);
    assert.strictEqual(lista[1].costoPorCompra, null);
    const img = await meta.imagenCreativo('90001');
    assert.strictEqual(img.tipo, 'image/jpeg');
    assert.ok(pedidas.some(p => p.includes('/portada.jpg')), 'del video trae la portada grande');
    await assert.rejects(meta.imagenCreativo('../act_prueba'), /Creativo inválido/);
  } finally { global.fetch = orig; }
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const r of ['/admin/metricas/creativos', '/admin/metricas/creativos/:id/imagen']) {
    const i = server.indexOf("app.get('" + r + "'");
    assert.ok(i > 0 && /claveMetricasOk\(req, res\)/.test(server.slice(i, i + 200)), r);
  }
});

// Calificaciones estilo Tinder (pedido del dueño, 6-dic-2026): → me gusta,
// ← no me gusta, y estrellas según cómo quedó puesta la banda en la muñeca
// (5 perfecta, 4 bien puesta pero le falta algo, 1 a 3 mal puesta). La tarea
// las lee para ir poniendo bien la banda en distintas posiciones.
test('el dueño califica cada imagen y la tarea aprende qué imitar y qué no repetir', async () => {
  const h = armar();
  const conPos = (titulo, posicion, imagenes) => ({ ...idea(titulo, imagenes), posicion, prompt: 'Prompt de «' + titulo + '»' });
  const r = await h.ideas.recibir({ ideas: [conPos('Puño cerrado', 'puño cerrado', [img(1), img(2)]), conPos('De perfil', 'de perfil', [img(3), { ...img(4), posicion: 'brazo en alto' }])] });

  // Al deslizar rápido llegan juntas: ninguna pisa a la otra.
  await Promise.all([
    h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 0, gusta: true, estrellas: 5 }),
    h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 1, gusta: true, estrellas: 4, nota: 'Le falta luz en la pantalla' }),
    h.ideas.calificar({ tanda: r.id, idea: 1, imagen: 0, gusta: false, estrellas: 2, nota: 'La banda flota <b>sobre</b> la muñeca' }),
    h.ideas.calificar({ tanda: r.id, idea: 1, imagen: 1, gusta: false })
  ]);
  const guardada = h.st.datos[ia.ARCHIVO].tandas[0];
  assert.deepStrictEqual(guardada.ideas.flatMap(i => i.imagenes.map(im => im.calificacion && [im.calificacion.gusta, im.calificacion.estrellas])), [[true, 5], [true, 4], [false, 2], [false, null]]);
  assert.strictEqual(guardada.ideas[1].imagenes[0].calificacion.nota, 'La banda flota bsobre/b la muñeca', 'la nota va sin etiquetas');

  const t = (await h.ideas.paraLaTarea()).calificaciones;
  assert.match(t.queSignificaCadaEstrella[5], /Perfecta/);
  assert.match(t.queSignificaCadaEstrella[4], /bien puesta.*le falta algo/);
  assert.match(t.queSignificaCadaEstrella[2], /mal puesta en la muñeca/);
  assert.match(t.fijateEn, /posición/);
  // Las instrucciones para usarlas van en la misma respuesta que la tarea ya lee.
  assert.match(t.comoUsarlas.join(' '), /image_references/);
  assert.match(t.comoUsarlas.join(' '), /"posicion"/);
  assert.deepStrictEqual([t.calificadas, t.pendientes, t.gustan, t.noGustan, t.promedioEstrellas, t.bienPuesta], [4, 0, 2, 2, 3.67, 67]);
  assert.deepStrictEqual(t.porEstrellas, { 1: 0, 2: 1, 3: 0, 4: 1, 5: 1 });
  assert.deepStrictEqual(t.porPosicion.map(p => [p.posicion, p.promedioEstrellas]), [['puño cerrado', 4.5], ['de perfil', 2]]);
  assert.strictEqual(t.perfectas[0].prompt, 'Prompt de «Puño cerrado»');
  assert.strictEqual(t.perfectas[0].url, 'https://cdn.ejemplo.com/higgsfield/1.png');
  assert.strictEqual(t.lesFaltaAlgo[0].nota, 'Le falta luz en la pantalla');
  assert.strictEqual(t.malPuestas[0].posicion, 'de perfil');
  assert.strictEqual(t.noLeGustaron[0].posicion, 'brazo en alto', 'la posición de la imagen manda sobre la de la idea');

  // La IA DEUS ve el resumen, sin los prompts.
  const paraIA = await h.ideas.paraLaIA();
  assert.strictEqual(paraIA.calificaciones.calificadas, 4);
  assert.ok(!JSON.stringify(paraIA).includes('Prompt de'), 'sin prompts largos');
  assert.strictEqual(paraIA.calificaciones.comoUsarlas, undefined);
  assert.deepStrictEqual(paraIA.tandas[0].ideas[0].calificaciones.map(c => c.estrellas), [5, 4]);

  // El panel recibe cuántas faltan y qué significa cada estrella.
  const panel = await h.ideas.estado();
  assert.strictEqual(panel.calificaciones.pendientes, 0);
  assert.match(panel.estrellas[4], /le falta algo/);

  // Deshacer (gusta: null) la deja otra vez pendiente.
  await h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 0, gusta: null });
  assert.strictEqual(h.st.datos[ia.ARCHIVO].tandas[0].ideas[0].imagenes[0].calificacion, undefined);
  assert.strictEqual((await h.ideas.estado()).calificaciones.pendientes, 1);
});

test('una calificación rara no se guarda', async () => {
  const h = armar();
  const r = await h.ideas.recibir({ ideas: [idea('Negra')] });
  const mal = async (cuerpo, re) => { await assert.rejects(h.ideas.calificar(cuerpo), e => e instanceof ia.ErrorIdeas && re.test(e.message)); };
  await mal({ tanda: r.id, idea: 0, imagen: 0, gusta: true, estrellas: 6 }, /de 1 a 5/);
  await mal({ tanda: r.id, idea: 0, imagen: 0, gusta: true, estrellas: 2.5 }, /de 1 a 5/);
  await mal({ tanda: r.id, idea: 0, imagen: 0, gusta: 'sí' }, /si te gusta/);
  await mal({ tanda: r.id, idea: 0, imagen: 9, gusta: true }, /No encontré/);
  await mal({ tanda: 'otra', idea: 0, imagen: 0, gusta: true }, /No encontré/);
  await mal({ tanda: r.id, idea: '0', imagen: 0, gusta: true }, /No encontré/);
  assert.ok(!h.st.datos[ia.ARCHIVO].tandas[0].ideas[0].imagenes.some(im => im.calificacion));
});

test('el panel y el chat de la IA tienen el mazo para calificar, con la clave del panel', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const i = server.indexOf("app.post('/admin/ideas-anuncios/calificar'");
  assert.ok(i > 0, 'ruta para calificar');
  assert.match(server.slice(i, i + 200), /clavePanelOk\(req, res\)/);

  const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(html, /<div id="ideas-calif"><\/div>/);
  assert.match(html, /<div class="ia-calif" id="ia-calif" hidden><\/div>/);
  assert.match(html, /html \+= califBurbujaIA\(\);/, 'las imágenes por calificar salen en el chat');
  assert.match(html, /\/admin\/ideas-anuncios\/calificar\?clave='\+encodeURIComponent\(clave\)/);
  assert.match(html, /aria-label="No me gusta"/);
  assert.match(html, /aria-label="Me gusta"/);
  assert.match(html, /¿Cómo quedó puesta la banda en la muñeca\?/);

  const asis = fs.readFileSync(path.join(__dirname, '..', 'services', 'asistente.js'), 'utf8');
  assert.match(asis, /5 = perfecta, 4 = bien puesta pero le falta algo, 1 a 3 = la banda mal puesta/);
});

// Biblioteca de Meta (pedido del dueño, 6-dic-2026): «que saque ideas de las
// imágenes que están en la nube de Meta... de todas las imágenes subidas a la
// cuenta, no necesariamente de campañas activas».
test('la biblioteca de Meta trae todas las fotos de la cuenta con lo que vendió cada una', async () => {
  process.env.META_ADS_ACCESS_TOKEN = 'token-de-prueba';
  process.env.META_AD_ACCOUNT_ID = 'act_prueba';
  const meta = require('../services/meta-ads');
  const H = c => c.repeat(32);
  const orig = global.fetch;
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 1, 2]);
  let vencido = true;
  global.fetch = async url => {
    const u = new URL(String(url));
    const json = d => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => d });
    if (u.pathname.endsWith('/act_prueba/adimages')) {
      if (!u.searchParams.get('after')) return json({ data: [
        { hash: H('a'), name: 'IMG_8202.jpeg', url: 'https://scontent.ejemplo.net/a.jpg?v=' + (vencido ? 1 : 2), width: 1080, height: 1350, created_time: '2026-09-01T10:00:00-0300', status: 'ACTIVE' },
        { hash: H('b'), name: 'untitled', url: 'https://scontent.ejemplo.net/b.jpg', created_time: '2026-08-01T10:00:00-0300' }
      ], paging: { next: 'https://graph.facebook.com/v26.0/act_prueba/adimages?after=X' } });
      return json({ data: [{ hash: H('c'), name: 'collage', url: 'https://scontent.ejemplo.net/c.jpg', created_time: '2026-10-01T10:00:00-0300' }, { hash: 'malo', name: 'x' }] });
    }
    if (u.pathname.endsWith('/act_prueba/insights')) {
      assert.strictEqual(u.searchParams.get('date_preset'), 'maximum', 'toda la vida de la cuenta');
      return json({ data: [
        { ad_id: '1', spend: '100000', impressions: '50000', inline_link_clicks: '500', actions: [{ action_type: 'omni_purchase', value: '4' }] },
        { ad_id: '2', spend: '30000', impressions: '10000', inline_link_clicks: '50', actions: [] },
        { ad_id: '3', spend: '0' }
      ] });
    }
    if (u.pathname.endsWith('/act_prueba/ads')) return json({ data: [
      { id: '1', creative: { object_story_spec: { link_data: { image_hash: H('a') } } } },
      { id: '2', creative: { asset_feed_spec: { images: [{ hash: H('a') }, { hash: H('c') }] } } },
      { id: '3', creative: { image_hash: H('b') } }
    ] });
    if (u.hostname === 'scontent.ejemplo.net') {
      if (u.pathname === '/a.jpg' && u.searchParams.get('v') === '1') return { ok: false, status: 403, headers: { get: () => null } };
      return { ok: true, status: 200, headers: { get: k => (k === 'content-type' ? 'image/jpeg' : null) }, arrayBuffer: async () => JPG };
    }
    throw new Error('pedido inesperado ' + u);
  };
  try {
    const bib = await meta.bibliotecaConResultados({ forzar: true });
    assert.deepStrictEqual(bib.imagenes.map(i => i.hash), [H('b'), H('a'), H('c')], 'todas las páginas, de la más antigua a la más nueva, sin hashes raros');
    const a = bib.imagenes.find(i => i.hash === H('a'));
    assert.deepStrictEqual(a.resultados, { anuncios: 2, gasto: 130000, compras: 4, costoPorCompra: 32500, ctr: 0.92, conOtrasFotos: 1 });
    assert.strictEqual(bib.imagenes.find(i => i.hash === H('b')).resultados, null, 'nunca tuvo gasto');
    assert.strictEqual(bib.imagenes.find(i => i.hash === H('c')).resultados.conOtrasFotos, 1);
    // El link de Meta venció: pide la lista de nuevo y la trae igual.
    vencido = false;
    const img = await meta.imagenBiblioteca(H('a'));
    assert.strictEqual(img.tipo, 'image/jpeg');
    await assert.rejects(meta.imagenBiblioteca('../x'), /Imagen inválida/);
    await assert.rejects(meta.imagenBiblioteca(H('f')), /no está en la cuenta/);
  } finally { global.fetch = orig; }
});

test('cada tanda mira las fotos que más vendieron y una parte distinta del resto', async () => {
  const H = n => n.toString(16).padStart(32, '0');
  const imgs = Array.from({ length: 20 }, (_, i) => ({ hash: H(i + 1), nombre: 'foto ' + (i + 1), resultados: null }));
  imgs[5].resultados = { compras: 3, costoPorCompra: 20000, gasto: 60000, ctr: 1 };
  imgs[9].resultados = { compras: 9, costoPorCompra: 15000, gasto: 135000, ctr: 1.2 };
  imgs[12].resultados = { compras: 0, costoPorCompra: null, gasto: 9000, ctr: 2 };
  const e0 = ia.elegirDeBiblioteca(imgs, 0, 8);
  assert.deepStrictEqual(e0.mejores.map(i => i.nombre), ['foto 10', 'foto 6'], 'primero las que más vendieron');
  assert.strictEqual(e0.paraMirar.length, 8);
  assert.ok(!e0.paraMirar.some(i => i.nombre === 'foto 10'), 'sin repetir las mejores');
  assert.strictEqual(e0.mejores[0].imagen, '/admin/metricas/imagenes-meta/' + H(10) + '/imagen');
  assert.ok(!('url' in e0.mejores[0]), 'el link de Meta no sale: la imagen la entrega el servidor');
  const e1 = ia.elegirDeBiblioteca(imgs, 1, 8);
  const vistas = new Set(e0.paraMirar.map(i => i.hash));
  assert.ok(!e1.paraMirar.some(i => vistas.has(i.hash)), 'la tanda siguiente mira otras');
  const e2 = ia.elegirDeBiblioteca(imgs, 2, 8);
  assert.strictEqual(new Set([...e0.paraMirar, ...e1.paraMirar, ...e2.paraMirar].map(i => i.hash)).size, 18, 'en 3 tandas pasa por las 18 restantes');
  // Sin compras en ninguna: las de mejor CTR con gasto.
  const sinVentas = imgs.map(i => ({ ...i, resultados: i.resultados && { ...i.resultados, compras: 0 } }));
  assert.deepStrictEqual(ia.elegirDeBiblioteca(sinVentas, 0, 8).mejores.map(i => i.nombre), ['foto 13', 'foto 10', 'foto 6']);
  assert.deepStrictEqual(ia.elegirDeBiblioteca([], 3, 8).paraMirar, []);

  // La vuelta sale de cuántas tandas llegaron, y la tarea recibe el pedido.
  const h = armar();
  await h.ideas.recibir({ ideas: [idea('Una')], bibliotecaMirada: 10 });
  await h.ideas.recibir({ ideas: [idea('Dos')] });
  assert.strictEqual(h.st.datos[ia.ARCHIVO].recibidas, 2);
  assert.strictEqual(h.st.datos[ia.ARCHIVO].tandas[1].bibliotecaMirada, 10);
  const b = await h.ideas.paraLaBiblioteca({ imagenes: imgs, errorResultados: 'sin permiso' }, 8);
  assert.strictEqual(b.vuelta, 2);
  assert.match(b.avisoResultados, /sin permiso/);
  const tarea = await h.ideas.paraLaTarea();
  assert.match(tarea.pedidosNuevosDelDueno.join(' '), /admin\/metricas\/imagenes-meta/);
  assert.match(tarea.pedidosNuevosDelDueno.join(' '), /Biblioteca Meta/);
  assert.match(tarea.pedidosNuevosDelDueno.join(' '), /comoUsarlas/);

  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const r of ['/admin/metricas/imagenes-meta', '/admin/metricas/imagenes-meta/:hash/imagen']) {
    const i = server.indexOf("app.get('" + r + "'");
    assert.ok(i > 0 && /claveMetricasOk\(req, res\)/.test(server.slice(i, i + 200)), r);
  }
});

// ── La IA DEUS pide imágenes y las mira (pedido del dueño, 6-dic-2026:
// «ver y pedir imágenes») ──
test('la IA DEUS pide imágenes: la próxima tanda las hace primero y quedan hechas', async () => {
  const h = armar();
  const r1 = await h.ideas.pedirImagenes({ descripcion: 'Banda rosada <b>colgando</b> de un gancho, fondo negro', posicion: 'colgando', formato: '1:1', cantidad: 9, porque: 'El dueño la pidió' });
  assert.strictEqual(r1.ok, true);
  assert.match(r1.nota, /la próxima tanda \(8:40, 14:40 o 19:40 de Chile\) lo hace primero/);
  const r2 = await h.ideas.pedirImagenes({ descripcion: 'Puño cerrado con la banda negra', formato: 'raro' });
  const tarea = await h.ideas.paraLaTarea();
  assert.deepStrictEqual(tarea.pedidosDeImagenes.map(p => [p.id, p.formato, p.cantidad]), [[r1.id, '1:1', 4], [r2.id, '4:5', 2]]);
  assert.strictEqual(tarea.pedidosDeImagenes[0].descripcion, 'Banda rosada bcolgando/b de un gancho, fondo negro', 'sin etiquetas');
  assert.ok(tarea.pedidosNuevosDelDueno.some(t => /pedidosDeImagenes/.test(t) && /PRIMERO/.test(t)));

  // Sin descripción no va; con 6 pendientes, no entra otro.
  await assert.rejects(h.ideas.pedirImagenes({ descripcion: '  ' }), ia.ErrorIdeas);
  for (let k = 0; k < 4; k++) await h.ideas.pedirImagenes({ descripcion: 'Otra ' + k });
  await assert.rejects(h.ideas.pedirImagenes({ descripcion: 'La séptima' }), /Ya hay 6 pedidos/);
  // Cancelar uno libera lugar.
  assert.strictEqual((await h.ideas.pedirImagenes({ cancelar: r2.id })).ok, true);
  await assert.rejects(h.ideas.pedirImagenes({ cancelar: r2.id }), /ya está cancelado/);
  assert.strictEqual((await h.ideas.paraLaTarea()).pedidosDeImagenes.length, 5);

  // La tanda trae la idea con "pedido": queda hecho y la IA recibe el aviso.
  const t = await h.ideas.recibir({ ideas: [{ ...idea('Rosada colgando'), pedido: r1.id }, idea('Otra cosa')] });
  assert.ok(!(await h.ideas.paraLaTarea()).pedidosDeImagenes.some(p => p.id === r1.id));
  const deLaIA = await h.ideas.paraLaIA();
  assert.deepStrictEqual(deLaIA.pedidosDeImagenes.hechosRecientes.map(p => [p.id, p.tanda]), [[r1.id, t.id]]);
  assert.match(h.novedades.at(-1).texto, new RegExp('Trae lo que pediste con pedir_imagenes: #' + r1.id + ' «Banda rosada'));
  assert.match(h.novedades.at(-1).texto, /ver_imagenes/);
});

test('la IA DEUS mira las imágenes: la última tanda, sin calificar, las mejores o las peores', async () => {
  const h = armar();
  const t1 = await h.ideas.recibir({ ideas: [idea('Vieja', [img(1), img(2)])] });
  h.reloj.t += 1000;
  const t2 = await h.ideas.recibir({ ideas: [{ ...idea('Nueva', [img(3), img(4)]), posicion: 'puño cerrado' }] });
  await h.ideas.calificar({ tanda: t1.id, idea: 0, imagen: 0, gusta: true, estrellas: 5 });
  await h.ideas.calificar({ tanda: t1.id, idea: 0, imagen: 1, gusta: false, estrellas: 2, nota: 'La banda queda salida' });
  await h.ideas.calificar({ tanda: t2.id, idea: 0, imagen: 0, gusta: true, estrellas: 4 });
  const urls = l => l.map(x => x.url.replace(/.*\//, ''));
  assert.deepStrictEqual(urls(await h.ideas.imagenesParaVer('ultima_tanda')), ['3.png', '4.png']);
  assert.deepStrictEqual(urls(await h.ideas.imagenesParaVer('sin_calificar')), ['4.png']);
  assert.deepStrictEqual(urls(await h.ideas.imagenesParaVer('mejor_calificadas')), ['1.png', '3.png']);
  const peores = await h.ideas.imagenesParaVer('peor_calificadas');
  assert.deepStrictEqual(urls(peores), ['2.png']);
  assert.deepStrictEqual(peores[0].calificacion, { estrellas: 2, gusta: false, nota: 'La banda queda salida' });
  assert.strictEqual((await h.ideas.imagenesParaVer('ultima_tanda', 1))[0].posicion, 'puño cerrado');
  assert.strictEqual((await h.ideas.imagenesParaVer('ultima_tanda', 99)).length, 2);
  await assert.rejects(h.ideas.imagenesParaVer('todas'), ia.ErrorIdeas);
});

// ── Textos, letras y tendencias (pedido del dueño, 6-dic-2026: «textos nuevos
// llamativos con letra estilo Eurostile Bold Extended», «analiza las letras de
// las fotos de Meta» y «atento a las tendencias nuevas»: GTA 6 fue solo un
// ejemplo y ya pasó) ──
test('la tarea anota el texto y la letra de cada imagen, y se aprende cuáles gustan', async () => {
  const h = armar();
  const r = await h.ideas.recibir({
    tipografias: 'Las 3 fotos de Meta que más vendieron llevan texto blanco en mayúsculas, letra ancha.',
    ideas: [
      { ...idea('Con texto', [img(1), img(2)]), textoEnImagen: 'MIDE TU SUEÑO', tipografia: 'Eurostile Bold Extended' },
      { ...idea('Sin texto', [img(3)]), tipografia: '   ' }
    ]
  });
  const g = h.st.datos[ia.ARCHIVO].tandas[0];
  assert.strictEqual(g.tipografias, 'Las 3 fotos de Meta que más vendieron llevan texto blanco en mayúsculas, letra ancha.');
  assert.deepStrictEqual([g.ideas[0].textoEnImagen, g.ideas[0].tipografia], ['MIDE TU SUEÑO', 'Eurostile Bold Extended']);
  assert.ok(!('tipografia' in g.ideas[1]) && !('textoEnImagen' in g.ideas[1]));
  await h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 0, gusta: true, estrellas: 5 });
  await h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 1, gusta: true, estrellas: 4 });
  await h.ideas.calificar({ tanda: r.id, idea: 1, imagen: 0, gusta: false, estrellas: 2 });
  const t = (await h.ideas.estado()).calificaciones.textos;
  assert.deepStrictEqual(t.conTexto, { calificadas: 2, promedioEstrellas: 4.5, gustan: 2 });
  assert.deepStrictEqual(t.sinTexto, { calificadas: 1, promedioEstrellas: 2, gustan: 0 });
  assert.deepStrictEqual(t.porTipografia, [{ tipografia: 'Eurostile Bold Extended', calificadas: 2, promedioEstrellas: 4.5, gustan: 2 }]);
  const deLaIA = await h.ideas.paraLaIA();
  assert.strictEqual(deLaIA.tandas[0].tipografias.slice(0, 13), 'Las 3 fotos d');
  assert.strictEqual(deLaIA.tandas[0].ideas[0].textoEnImagen, 'MIDE TU SUEÑO');
  assert.strictEqual((await h.ideas.imagenesParaVer('mejor_calificadas'))[0].tipografia, 'Eurostile Bold Extended');
  const tarea = await h.ideas.paraLaTarea();
  assert.strictEqual(tarea.calificaciones.perfectas[0].textoEnImagen, 'MIDE TU SUEÑO');
  const pn = tarea.pedidosNuevosDelDueno.join('\n');
  assert.match(pn, /Eurostile Bold Extended: ancha, gruesa, geométrica y de esquinas cuadradas/);
  assert.match(pn, /"textoEnImagen".*"tipografia"/);
  assert.match(pn, /"tipografias"/);
  assert.match(pn, /Tendencias nuevas \(pedido del dueño, 6-dic-2026\): estate atento a lo que está empezando a sonar AHORA/);
  assert.match(pn, /El estilo GTA 6 fue solo un ejemplo del dueño.*ya salió y su boom pasó, así que no lo repitas/);
  assert.match(pn, /Como mucho 1 idea de tendencia por tanda, y solo si hay una clara/);
  assert.ok(!/al menos 1 idea montada/.test(pn));
  assert.match(pn, /NUNCA logos, personajes, nombres ni marcas de otros/);
  assert.match(pn, /precio «antes» tachado, que sea un precio real/);
  assert.ok(tarea.calificaciones.comoUsarlas.some(x => /porTipografia/.test(x)));
});

test('la IA DEUS mira las fotos de Meta: las que más vendieron u otras, livianas y en base64', async () => {
  const foto = (n, compras) => ({ hash: String(n).padStart(32, 'a'), nombre: 'foto ' + n, creada: '2026-0' + n + '-01', resultados: compras == null ? null : { compras, gasto: 1000 * compras, ctr: 1 } });
  const imagenes = [foto(1, 30), foto(2, 5), foto(3, null), foto(4, 12), foto(5, null), foto(6, null)];
  const datosDe = {
    [foto(1).hash]: { tipo: 'image/jpeg', datos: Buffer.from('jpg1') },
    [foto(2).hash]: { tipo: 'image/jpeg', datos: Buffer.alloc(3 * 1024 * 1024) },   // muy pesada
    [foto(4).hash]: { tipo: 'text/html', datos: Buffer.from('<html>') },            // no es imagen
    [foto(3).hash]: { tipo: 'image/png', datos: Buffer.from('png3') },
    [foto(5).hash]: { tipo: 'image/webp', datos: Buffer.from('webp5') }
  };
  const bajar = async h => { if (!datosDe[h]) throw new Error('Meta no entregó la imagen'); return datosDe[h]; };
  const biblioteca = async () => ({ imagenes });
  const mejores = await ia.fotosMetaParaVer({ cuales: 'meta_mas_vendieron', cantidad: 4, biblioteca, bajar });
  assert.deepStrictEqual(mejores.map(x => x.idea), ['Foto de Meta: foto 1'], 'se saltan la pesada y la que no es imagen');
  assert.deepStrictEqual([mejores[0].base64, mejores[0].tipo, mejores[0].resultados.compras], [Buffer.from('jpg1').toString('base64'), 'image/jpeg', 30]);
  const otras = await ia.fotosMetaParaVer({ cuales: 'meta_otras', cantidad: 3, biblioteca, bajar, vuelta: 0 });
  assert.deepStrictEqual(otras.map(x => x.idea), ['Foto de Meta: foto 3', 'Foto de Meta: foto 5'], 'la que falla al bajar no corta las demás');
  await assert.rejects(ia.fotosMetaParaVer({ cuales: 'todas', biblioteca, bajar }), ia.ErrorIdeas);
});

test('el panel muestra el texto y la letra que lleva cada imagen, escapados', () => {
  const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(ADMIN, /if\(i\.textoEnImagen\) h\+='<p style="font-size:\.75rem">🔤 En la imagen: «'\+esc\(i\.textoEnImagen\)\+'»'\+\(i\.tipografia\?' · letra '\+esc\(i\.tipografia\):''\)\+'<\/p>';/);
});

test('el dueño califica aparte cómo quedó el texto, y la tarea aprende qué letra sale bien', async () => {
  const h = armar();
  const r = await h.ideas.recibir({ ideas: [
    { ...idea('Con texto', [img(1), img(2)]), textoEnImagen: 'DUERME MEJOR', tipografia: 'Eurostile Bold Extended' },
    { ...idea('Otra letra', [img(3)]), textoEnImagen: 'SIN MENSUALIDAD', tipografia: 'Script' },
    idea('Sin texto', [img(4)])
  ] });
  await h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 0, gusta: true, estrellas: 5, texto: 5 });
  await h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 1, gusta: true, estrellas: 4, texto: 4, nota: 'Le falta contraste al texto' });
  await h.ideas.calificar({ tanda: r.id, idea: 1, imagen: 0, gusta: false, estrellas: null, texto: 2, nota: 'Dice MENSUALIDA' });
  // Sin texto en la imagen, las estrellas del texto no se guardan.
  await h.ideas.calificar({ tanda: r.id, idea: 2, imagen: 0, gusta: true, estrellas: 5, texto: 3 });
  await assert.rejects(h.ideas.calificar({ tanda: r.id, idea: 0, imagen: 0, gusta: true, texto: 9 }), /Las estrellas del texto van de 1 a 5/);
  const g = h.st.datos[ia.ARCHIVO].tandas[0];
  assert.deepStrictEqual(g.ideas.flatMap(i => i.imagenes.map(im => im.calificacion.texto)), [5, 4, 2, undefined]);
  const t = (await h.ideas.estado()).calificaciones.textos;
  assert.deepStrictEqual(t.conTexto, { calificadas: 2, promedioEstrellas: 4.5, gustan: 2, textoCalificado: 3, promedioTexto: 3.67, textoBien: 67 });
  assert.deepStrictEqual(t.porTipografia.map(x => [x.tipografia, x.promedioTexto, x.textoBien]), [['Eurostile Bold Extended', 4.5, 100], ['Script', 2, 0]]);
  const tarea = await h.ideas.paraLaTarea();
  assert.strictEqual(tarea.calificaciones.perfectas[0].estrellasTexto, 5);
  assert.ok(tarea.calificaciones.comoUsarlas.some(x => /estrellasTexto \(aparte de las de la banda\)/.test(x)));
  assert.strictEqual((await h.ideas.imagenesParaVer('mejor_calificadas'))[0].calificacion.texto, 5);
  assert.deepStrictEqual((await h.ideas.paraLaIA()).tandas[0].ideas[1].calificaciones, [{ estrellas: null, gusta: false, texto: 2, nota: 'Dice MENSUALIDA' }]);
});

test('el mazo muestra el texto y la letra, y pide estrellas del texto solo si la imagen lleva texto', () => {
  const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(ADMIN, /texto:im\.textoEnImagen\|\|i\.textoEnImagen\|\|'', tipografia:i\.tipografia\|\|''/);
  assert.match(ADMIN, /\(c\.texto\?'<span class="calif-txt">🔤 «'\+esc\(c\.texto\)\+'»'\+\(c\.tipografia\?' · '\+esc\(c\.tipografia\):''\)/);
  assert.match(ADMIN, /\(c\.texto\?'<div class="calif-est txt" role="radiogroup" aria-label="Cómo quedó el texto: letra, bien escrito y que se lea"><span class="calif-lbl">Texto<\/span>'/);
  assert.match(ADMIN, /querySelectorAll\('\.calif-est:not\(\.txt\) button'\)/, 'las estrellas de la banda no apagan las del texto');
  assert.match(ADMIN, /texto:c\.texto&&CALIF\.estTxt\?CALIF\.estTxt:null/);
  assert.match(ADMIN, /texto:h\.antes\.texto\|\|null/, 'deshacer devuelve también las estrellas del texto');
  assert.match(ADMIN, /function estrellasTextoCalif\(n\)/);
});

test('mientras se califica en la sección, el botón flotante de la IA se esconde (y vuelve al cerrar)', () => {
  const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(ADMIN, /html\.calif-abierto \.ia-fab\{opacity:0;visibility:hidden;pointer-events:none;/);
  assert.match(ADMIN, /CALIF\.donde=donde; CALIF\.hechas=\[\];\n    vigilarFabCalif\(donde==='panel'\);/);
  assert.match(ADMIN, /var d=CALIF\.donde; CALIF\.donde=null;\n    vigilarFabCalif\(false\);/);
  assert.match(ADMIN, /new IntersectionObserver\(function\(es\)\{ raiz\.classList\.toggle\('calif-abierto'/);
});

// Pedido del dueño (6-dic-2026): la generación de imágenes sale de la IA DEUS y
// va por su plan (tarea de Claude Code); él las pide desde el panel.
test('por defecto la IA DEUS no tiene las herramientas de imágenes ni la despiertan las tandas', async () => {
  const a = require('../services/asistente');
  const st = almacen();
  const llamadas = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-05T18:00:00Z'), configurado: () => true, horas: [], horaLectura: null,
    juntarDatos: async () => ({}),
    crear: async params => { llamadas.push(params); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Pídela en el panel, en «🖼 Pedir imágenes».' }] }; }
  });
  assert.strictEqual(await asis.novedad({ tipo: 'anuncios', alta: true, texto: 'Llegaron 3 ideas nuevas de anuncios.' }), false);
  await asis.mensaje('hazme una imagen con la banda rosada');
  await asis.esperar();
  const nombres = llamadas[0].tools.map(x => x.name);
  for (const n of ['ideas_anuncios', 'ver_imagenes', 'pedir_imagenes']) assert.ok(!nombres.includes(n), n);
  assert.ok(!/Con pedir_imagenes le encargas|Con ver_imagenes MIRAS/.test(llamadas[0].system[0].text), 'sin las instrucciones de imágenes');
  assert.match(llamadas[0].system[0].text, /Pedir imágenes/);
});

test('el dueño pide imágenes desde el panel y la tarea las ve en pedidosDeImagenes', async () => {
  const st = almacen();
  const ideas = ia.crearIdeas({ load: st.load, save: st.save, novedad: async () => {} });
  const r = await ideas.pedirImagenes({ descripcion: 'Mujer trotando de noche con la banda rosada', posicion: 'puño cerrado', formato: '9:16', cantidad: 2, porque: 'Lo pidió el dueño desde el panel.' });
  assert.ok(r.ok !== false);
  const panel = await ideas.estado();
  assert.strictEqual(panel.pedidosDeImagenes.length, 1);
  assert.strictEqual(panel.pedidosDeImagenes[0].formato, '9:16');
  const tarea = await ideas.paraLaTarea();
  assert.strictEqual(tarea.pedidosDeImagenes[0].descripcion, 'Mujer trotando de noche con la banda rosada');
});

test('los vistazos a novedades van con el modelo principal (sus mensajes son los mejor calificados), sin avisar rutina, y el resumen de estrellas cuenta por tipo y modelo', async () => {
  const a = require('../services/asistente');
  const st = almacen();
  const llamadas = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-05T18:00:00Z'), configurado: () => true, horas: [23], horaLectura: null,
    juntarDatos: async () => ({}),
    crear: async params => { llamadas.push(params); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Revisa la pasarela: tercer error de pago hoy.' }] }; }
  });
  await asis.novedad({ tipo: 'pago', alta: true, texto: 'Error al pagar con Webpay (3 hoy).' });
  await asis.esperar();
  assert.strictEqual(llamadas[0].model, a.MODELO_EVENTOS);
  assert.match(llamadas[0].messages.at(-1).content.at(-1).text || JSON.stringify(llamadas[0].messages.at(-1)), /rutina/);
  await asis.mensaje('¿cómo vamos?');
  await asis.esperar();
  assert.strictEqual(llamadas[1].model, a.MODELO, 'el chat sigue con el modelo principal');
  const c = await asis.calificaciones();
  assert.strictEqual(a.MODELO_EVENTOS, a.MODELO, 'Haiku se probó y se volvió atrás (6-dic-2026)');
  assert.strictEqual(c.porModelo[a.MODELO].mensajes, 2);
  assert.strictEqual(c.porTipo.evento.mensajes, 1);
  assert.strictEqual(c.porTipo.chat.mensajes, 1);
});
