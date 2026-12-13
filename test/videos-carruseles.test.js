'use strict';
// Video del día y carruseles (pedido del dueño, 6-dic-2026: «1 al día con un
// conjunto de imágenes que seleccione de las que me haga, para que sepa que
// puedo mandar a hacer videos con sus ideas»; números dorados «que no abuse y
// que sea asertivo y coherente»; «que también haga carruseles»). Cuida que:
//  - salga como mucho 1 video al día (2 si el dueño pidió uno), con imágenes
//    bien calificadas que no se hayan usado, y que sus créditos cuenten en el tope;
//  - el dueño (panel) y la IA DEUS puedan pedir un video con una idea;
//  - los carruseles traigan sus láminas en orden, cada una con su texto, y
//    salga como mucho 1 al día;
//  - el script que monta los textos ponga las cifras en dorado y escape el texto;
//  - las rutas pidan la clave que corresponde y el panel no abra la puerta a HTML ajeno.
// Los links son inventados: estas pruebas no gastan créditos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ia = require('../services/ideas-anuncios');
const textos = require('../automatizacion/video-textos');

const RAIZ = path.join(__dirname, '..');
const SRV = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const ADMIN = fs.readFileSync(path.join(RAIZ, 'admin.html'), 'utf8');
const ASIS = fs.readFileSync(path.join(RAIZ, 'services', 'asistente.js'), 'utf8');
const HORA = 60 * 60 * 1000, DIA = 24 * HORA;

function armar(t0 = Date.parse('2026-12-06T15:00:00Z')) {     // 12:00 de Chile
  const datos = {};
  const reloj = { t: t0 };
  const novedades = [];
  const ideas = ia.crearIdeas({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, novedad: async n => { novedades.push(n); }
  });
  return { ideas, reloj, novedades, datos };
}
const img = (n, extra = {}) => ({ url: 'https://cdn.ejemplo.com/img/' + n + '.png', creditos: 1.25, modelo: 'gpt_image_2_6', ...extra });
const idea = (titulo, imagenes, extra = {}) => ({ titulo, porque: 'El de la banda negra vende más.', formato: '4:5', prompt: 'Foto…', imagenes, ...extra });
const video = (extra = {}) => ({
  titulo: 'Primer cerro del año', escena: 'trekking', porque: 'Las de trekking sacaron 5 estrellas.',
  guion: ['POV: TU PRIMER CERRO DEL AÑO', 'TU PULSO EN CADA SUBIDA', '20 DÍAS SIN CARGARLA', '$68.990 · ENVÍO GRATIS'],
  texto: 'Mide cada subida.', titular: 'Tu cerro, tus datos', formato: '9:16', duracion: 10, creditos: 70, modelo: 'seedance_2_5',
  url: 'https://d2.cloudfront.net/u/final.mp4', mosaico: 'https://d2.cloudfront.net/u/mosaico.jpg',
  imagenes: ['https://cdn.ejemplo.com/img/1.png', 'https://cdn.ejemplo.com/img/2.png'], ...extra
});
async function conTanda(h) {
  await h.ideas.recibir({ ideas: [idea('Trekking', [img(1), img(2)]), idea('Gimnasio', [img(3), img(4)])] });
  const tid = h.datos['ideas-anuncios.json'].tandas[0].id;
  await h.ideas.calificar({ tanda: tid, idea: 0, imagen: 0, gusta: true, estrellas: 5 });
  await h.ideas.calificar({ tanda: tid, idea: 0, imagen: 1, gusta: true, estrellas: 4 });
  await h.ideas.calificar({ tanda: tid, idea: 1, imagen: 0, gusta: false, estrellas: 2 });
  return tid;
}

test('video del día: toca 1 al día, con las imágenes mejor calificadas, y cuenta en el tope', async () => {
  const h = armar();
  await conTanda(h);
  let v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, true);
  assert.strictEqual(v.hoy, '2026-12-06');
  assert.deepStrictEqual(v.imagenesSugeridas.map(x => x.url), ['https://cdn.ejemplo.com/img/1.png', 'https://cdn.ejemplo.com/img/2.png'], 'las que le gustaron, la de 5 primero; nunca la de 2 estrellas');
  assert.ok(v.comoHacerlo.some(x => /seedance_2_5/.test(x) && /9:16/.test(x)));
  assert.ok(v.comoHacerlo.some(x => /No text, no captions/.test(x)), 'el texto lo monta el script, no el modelo');
  assert.ok(v.comoHacerlo.some(x => /video-textos\.js/.test(x) && /Michroma/.test(x)));
  assert.ok(v.comoHacerlo.some(x => /media_upload/.test(x) && /media_confirm/.test(x)));
  assert.ok(v.comoHacerlo.some(x => /aromatizante/.test(x) && /SOLO su forma/.test(x)), 'del video de referencia solo el formato');
  assert.ok(v.comoHacerlo.some(x => /Nunca crees, cambies ni publiques anuncios en Meta/.test(x)));

  const r = await h.ideas.recibir({ video: video() });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.video, true);
  assert.strictEqual(r.presupuesto.gastadoSemana, 70 + 5, 'video (70) + 4 imágenes (5)');
  assert.match(h.novedades.at(-1).texto, /video del día: «Primer cerro del año», en trekking \(70 créditos/);
  assert.match(h.novedades.at(-1).texto, /ver_imagenes \(cuales "videos"\)/);

  v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, false);
  assert.match(v.razon, /Ya salió el video de hoy/);
  assert.strictEqual(v.recientes[0].titulo, 'Primer cerro del año');
  assert.ok(!v.imagenesSugeridas.some(x => /\/(1|2)\.png$/.test(x.url)), 'las que ya salieron en un video no se repiten');

  // Al otro día (hora de Chile) vuelve a tocar.
  h.reloj.t += DIA;
  v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, true);
  assert.strictEqual(v.hoy, '2026-12-07');
});

test('el día del video es el de Chile, no el de Londres', async () => {
  const h = armar(Date.parse('2026-12-07T02:30:00Z'));         // 23:30 del 6 en Chile
  await h.ideas.recibir({ video: video() });
  h.reloj.t = Date.parse('2026-12-07T03:30:00Z');               // 00:30 del 7 en Chile
  assert.strictEqual((await h.ideas.paraElVideo()).tocaHoy, true);
});

test('un video mal armado no entra', async () => {
  const h = armar();
  await assert.rejects(h.ideas.recibir({ video: video({ url: 'javascript:alert(1)' }) }), /link https/);
  await assert.rejects(h.ideas.recibir({ video: video({ url: 'https://ok.com/a.mp4" onerror="x' }) }), /link https/);
  await assert.rejects(h.ideas.recibir({ video: video({ titulo: '' }) }), /título/);
  await assert.rejects(h.ideas.recibir({ video: video({ creditos: undefined }) }), /créditos/);
  await assert.rejects(h.ideas.recibir({ video: video({ creditos: 900 }) }), /créditos/);
  await assert.rejects(h.ideas.recibir({}), /no trae ideas/);
  const r = await h.ideas.recibir({ video: video({ mosaico: 'javascript:x', imagenes: ['https://a.com/1.png', 'ftp://b', { url: 'https://c.com/2.png' }], guion: 'UNO\nDOS' }) });
  const g = h.datos['ideas-anuncios.json'].videos[0];
  assert.ok(r.ok);
  assert.strictEqual(g.mosaico, undefined);
  assert.deepStrictEqual(g.imagenes, ['https://a.com/1.png', 'https://c.com/2.png']);
  assert.deepStrictEqual(g.guion, ['UNO', 'DOS']);
});

test('sin créditos suficientes no hay video', async () => {
  const h = armar();
  await h.ideas.recibir({ ideas: [idea('Mucho', [img(1, { creditos: 100 }), img(2, { creditos: 100 }), img(3, { creditos: 100 }), img(4, { creditos: 100 })])] });
  await h.ideas.recibir({ ideas: [idea('Más', [img(5, { creditos: 100 }), img(6, { creditos: 100 }), img(7, { creditos: 100 }), img(8, { creditos: 100 })])] });
  await h.ideas.recibir({ video: video({ creditos: 120 }) });   // ayer, otro día
  h.reloj.t += DIA;
  const v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, false);
  assert.match(v.razon, /no alcanza para un video/);
});

test('el dueño pide un video con una idea: sale aunque ya haya salido el del día, como mucho 2 al día', async () => {
  const h = armar();
  const tid = await conTanda(h);
  await h.ideas.recibir({ video: video() });
  const p = await h.ideas.pedirImagenes({ tipo: 'video', tanda: tid, idea: 1 });
  assert.strictEqual(p.ok, true);
  assert.match(p.nota, /16:50 o 21:50/);
  await assert.rejects(h.ideas.pedirImagenes({ tipo: 'video', tanda: tid, idea: 1 }), /Ya pediste un video con esa idea/);
  await assert.rejects(h.ideas.pedirImagenes({ tipo: 'video', tanda: 'nada', idea: 0 }), /No encontré esa idea/);
  await assert.rejects(h.ideas.pedirImagenes({ tipo: 'video' }), /Falta decir/);

  let v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, true, 'hay un video pedido');
  assert.strictEqual(v.pedidosDeVideo[0].id, p.id);
  assert.strictEqual(v.pedidosDeVideo[0].idea.titulo, 'Gimnasio');
  assert.deepStrictEqual(v.pedidosDeVideo[0].idea.imagenes, ['https://cdn.ejemplo.com/img/3.png', 'https://cdn.ejemplo.com/img/4.png']);
  // Los pedidos de video no se mezclan con los de imágenes de la tanda.
  assert.deepStrictEqual((await h.ideas.paraLaTarea()).pedidosDeImagenes, []);
  // En el panel: la cola, con la idea para no pedirla dos veces.
  const est = await h.ideas.estado();
  assert.deepStrictEqual(est.pedidosDeVideo[0].ref, { tanda: tid, idea: 1, titulo: 'Gimnasio' });
  assert.strictEqual(est.videos.length, 1);

  const r = await h.ideas.recibir({ video: video({ titulo: 'Gimnasio en POV', pedido: p.id }) });
  assert.strictEqual(r.pedido, p.id);
  assert.match(h.novedades.at(-1).texto, /el video que pidió el dueño \(#\d+\)/);
  v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, false);
  assert.deepStrictEqual(v.pedidosDeVideo, []);

  // Uno más pedido hoy ya no sale hoy (van 2): espera a mañana.
  await h.ideas.pedirImagenes({ tipo: 'video', descripcion: 'Uno de bici', escena: 'bici' });
  v = await h.ideas.paraElVideo();
  assert.strictEqual(v.tocaHoy, false);
  assert.match(v.razon, /Ya salieron 2 videos hoy/);
  h.reloj.t += DIA;
  assert.strictEqual((await h.ideas.paraElVideo()).tocaHoy, true);
});

test('como mucho 3 videos pedidos esperando, y se pueden cancelar', async () => {
  const h = armar();
  for (const n of [1, 2, 3]) await h.ideas.pedirImagenes({ tipo: 'video', descripcion: 'Video ' + n });
  await assert.rejects(h.ideas.pedirImagenes({ tipo: 'video', descripcion: 'Video 4' }), /Ya hay 3 videos pedidos/);
  const id = (await h.ideas.paraElVideo()).pedidosDeVideo[0].id;
  await h.ideas.pedirImagenes({ cancelar: id });
  assert.strictEqual((await h.ideas.paraElVideo()).pedidosDeVideo.length, 2);
  // Los de imágenes siguen con su propio tope.
  assert.ok((await h.ideas.pedirImagenes({ descripcion: 'Una de la rosada' })).ok);
});

test('el dueño califica el video y la tarea y la IA lo leen', async () => {
  const h = armar();
  const r = await h.ideas.recibir({ video: video() });
  const c = await h.ideas.calificar({ video: r.id, gusta: false, nota: 'Más cerca de la muñeca' });
  assert.deepStrictEqual({ gusta: c.calificacion.gusta, nota: c.calificacion.nota }, { gusta: false, nota: 'Más cerca de la muñeca' });
  await assert.rejects(h.ideas.calificar({ video: r.id, gusta: true, estrellas: 9 }), /de 1 a 5/);
  await assert.rejects(h.ideas.calificar({ video: 'v0', gusta: true }), /No encontré ese video/);
  assert.strictEqual((await h.ideas.paraElVideo()).recientes[0].calificacion.nota, 'Más cerca de la muñeca');
  const paraIA = await h.ideas.paraLaIA();
  assert.strictEqual(paraIA.videos.recientes[0].calificacion.gusta, false);
  assert.match(paraIA.videos.comoFunciona, /pedir_imagenes con tipo "video"/);
  // La IA mira el video por su mosaico.
  const vistas = await h.ideas.imagenesParaVer('videos', 3);
  assert.strictEqual(vistas[0].url, 'https://d2.cloudfront.net/u/mosaico.jpg');
  assert.match(vistas[0].idea, /^Video: Primer cerro/);
});

test('carrusel: hasta 5 láminas en orden, cada una con su texto, y 1 al día', async () => {
  const h = armar();
  let t = await h.ideas.paraLaTarea();
  assert.strictEqual(t.carrusel.tocaHoy, true);
  const laminas = [1, 2, 3, 4, 5, 6].map(n => img(n, { textoEnImagen: 'LÁMINA ' + n }));
  await h.ideas.recibir({ ideas: [idea('Historia en 3 pasos', laminas, { carrusel: true }), idea('Una sola', [img(9, { textoEnImagen: 'NO VA' })], { carrusel: true })] });
  const g = h.datos['ideas-anuncios.json'].tandas[0];
  assert.strictEqual(g.ideas[0].carrusel, true);
  assert.strictEqual(g.ideas[0].imagenes.length, 5, 'un carrusel trae hasta 5 láminas');
  assert.deepStrictEqual(g.ideas[0].imagenes.map(x => x.textoEnImagen), ['LÁMINA 1', 'LÁMINA 2', 'LÁMINA 3', 'LÁMINA 4', 'LÁMINA 5']);
  assert.strictEqual(g.ideas[1].carrusel, undefined, 'con una sola imagen no es carrusel');
  t = await h.ideas.paraLaTarea();
  assert.strictEqual(t.carrusel.tocaHoy, false);
  assert.strictEqual(t.carrusel.recientes[0].titulo, 'Historia en 3 pasos');
  // Una idea normal sigue con 4 imágenes como mucho.
  h.reloj.t += 60 * 1000;
  await h.ideas.recibir({ ideas: [idea('Normal', [1, 2, 3, 4, 5].map(n => img(n)))] });
  assert.strictEqual(h.datos['ideas-anuncios.json'].tandas[0].ideas[0].imagenes.length, 4);
  // El texto de cada lámina se califica aparte y la tarea lo aprende.
  await h.ideas.calificar({ tanda: g.id, idea: 0, imagen: 1, gusta: true, estrellas: 5, texto: 4 });
  t = await h.ideas.paraLaTarea();
  assert.strictEqual(t.calificaciones.perfectas[0].textoEnImagen, 'LÁMINA 2');
  assert.strictEqual(t.calificaciones.perfectas[0].carrusel, 'lámina 2 de 5');
  assert.strictEqual(t.calificaciones.perfectas[0].estrellasTexto, 4);
  assert.deepStrictEqual((await h.ideas.paraLaIA()).tandas[1].ideas[0].laminas, ['LÁMINA 1', 'LÁMINA 2', 'LÁMINA 3', 'LÁMINA 4', 'LÁMINA 5']);
  h.reloj.t += DIA;
  assert.strictEqual((await h.ideas.paraLaTarea()).carrusel.tocaHoy, true);
});

test('la tanda recibe lo nuevo del dueño: carruseles, números dorados sin abusar y formatos pensados', async () => {
  const t = await armar().ideas.paraLaTarea();
  const p = t.pedidosNuevosDelDueno.join('\n');
  assert.match(p, /Carruseles .*carrusel\.tocaHoy/);
  assert.match(p, /el carrusel \(3 imágenes\) \+ una idea con 2 versiones \+ una idea con 1 versión = 6 imágenes/);
  assert.match(p, /Números dorados .*#D4AF37/);
  assert.match(p, /Como mucho 2 de las 6 imágenes por tanda y una sola cifra dorada por imagen/);
  assert.match(p, /Formatos: piensa qué formato le sirve a cada idea/);
});

test('el script de textos: palabra por palabra, cifras en dorado, la clave más grande y texto escapado', () => {
  const { ass, avisos } = textos.armarASS({
    frases: [
      { desde: 0, hasta: 2, texto: 'POV: TU PRIMER {CERRO}', clave: 'cerro' },
      { desde: 2, hasta: 4, texto: '20 DÍAS Y $0', clave: '' },
      { desde: 4, hasta: 4, texto: 'MAL' }
    ],
    cierre: { desde: 7.6, precio: '$68.990', linea: 'ENVÍO GRATIS · 2 CORREAS' }
  }, 1080, 1920, 10);
  assert.match(ass, /PlayResX: 1080/);
  assert.match(ass, /Style: Base,Michroma,86,/);
  assert.ok(!/\{CERRO\}/.test(ass), 'sin llaves del texto (romperían el formato)');
  assert.match(ass, /\\fs122\\c&HFFFFFF&[^}]*\}CERRO/, 'la palabra clave va más grande');
  assert.match(ass, /\\c&H37AFD4&[^}]*\}20/, 'las cifras van en dorado #D4AF37');
  assert.match(ass, /\\c&H37AFD4&[^}]*\}\$0/);
  assert.match(ass, /\\c&HFFFFFF&[^}]*\}DÍAS/, 'lo demás en blanco');
  assert.match(ass, /\\t\(250,400,\\alpha&H00&/, 'cada palabra aparece después de la anterior');
  assert.match(ass, /\}\$68\.990/);
  assert.match(ass, /ENVÍO GRATIS · 2 CORREAS/);
  assert.ok(avisos.some(a => /frase 2 tiene 2 cifras doradas/.test(a)), 'avisa si se abusa del dorado');
  assert.ok(avisos.some(a => /frase 3 .*tiempos están mal/.test(a)));
  assert.strictEqual(textos.hora(75.456), '0:01:15.46');
});

const hayFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
test('el script deja el video a 1080 de ancho y su mosaico', { skip: !hayFfmpeg && 'sin ffmpeg' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-textos-'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=360x640:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'clip.mp4')]);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ entrada: 'clip.mp4', salida: 'final.mp4', fuentes: '.', frases: [{ desde: 0, hasta: 1.2, texto: 'POV: 20 DÍAS', clave: 'POV' }], cierre: { desde: 1.2, precio: '$68.990' } }));
  const out = execFileSync('node', [path.join(RAIZ, 'automatizacion', 'video-textos.js'), path.join(dir, 'plan.json')]).toString();
  assert.match(out, /Listo: .*final\.mp4 \(1080x1920, 2\.0 s, sin audio\)/);
  assert.ok(fs.statSync(path.join(dir, 'final-mosaico.jpg')).size > 1000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rutas: la tarea lee el video del día y el script con la clave de métricas; el panel pide videos con la suya', () => {
  const ruta = r => { const i = SRV.indexOf(r); assert.ok(i > 0, r); return SRV.slice(i, i + 420); };
  assert.match(ruta("app.get('/admin/metricas/video-del-dia',"), /claveMetricasOk[\s\S]*paraElVideo\(\)/);
  assert.match(ruta("app.get('/admin/metricas/video-del-dia/video-textos.js'"), /claveMetricasOk[\s\S]*automatizacion', 'video-textos\.js'/);
  assert.match(ruta("app.post('/admin/ideas-anuncios/pedir-video'"), /clavePanelOk/);
  assert.ok(!/app\.post\('\/admin\/ideas-anuncios\/pedir-video'[\s\S]{0,120}claveMetricasOk/.test(SRV));
  assert.match(SRV, /tipo: 'video', tanda: b\.tanda, idea: b\.idea/);
});

test('el panel muestra el video del día, los carruseles y el botón de pedir video, sin HTML ajeno', () => {
  assert.match(ADMIN, /<div id="ideas-videos"><\/div>/);
  assert.match(ADMIN, /function pintarVideosIdeas\(\)/);
  assert.match(ADMIN, /var u=urlImagenIdea\(v\.url\); if\(!u\) return '';/, 'el video solo con link https');
  assert.match(ADMIN, /<video src="'\+u\+'" preload="metadata" controls playsinline>/);
  assert.match(ADMIN, /<b>'\+esc\(v\.titulo\)\+'<\/b>'/, 'el título escapado');
  assert.match(ADMIN, /\/admin\/ideas-anuncios\/pedir-video\?clave=/);
  assert.match(ADMIN, /🎬 Pedir video/);
  assert.match(ADMIN, /JSON\.stringify\(\{ video:id, gusta:gusta, nota:nota \}\)/);
  assert.match(ADMIN, /<span class="lam-n">'\+\(j\+1\)\+'\/'\+n\+'<\/span>/, 'cada lámina con su número');
  assert.match(ADMIN, /texto:im\.textoEnImagen\|\|i\.textoEnImagen\|\|''/, 'el mazo usa el texto de cada lámina');
});

test('la IA DEUS sabe del video del día: lo pide, lo mira y lo comenta', () => {
  const a = require('../services/asistente');
  const pedir = a.HERRAMIENTAS.find(t => t.name === 'pedir_imagenes');
  assert.deepStrictEqual(pedir.input_schema.properties.tipo.enum, ['imagenes', 'video']);
  assert.ok(pedir.input_schema.properties.escena);
  assert.ok(a.HERRAMIENTAS.find(t => t.name === 'ver_imagenes').input_schema.properties.cuales.enum.includes('videos'));
  assert.ok(!/sin videos\)/.test(a.HERRAMIENTAS.find(t => t.name === 'ideas_anuncios').description));
  assert.match(ASIS, /Videos, carruseles y números dorados \(pedido del dueño, 6-dic-2026\)/);
  assert.match(ASIS, /\.\.\.\(input\.tipo === 'video' \? \{ tipo: 'video', escena: input\.escena \} : \{\}\)/);
});

test('los escenarios creativos del dueño llegan a la tanda, al video y a la IA DEUS, sin marcas ajenas', async () => {
  const h = armar();
  const p = (await h.ideas.paraLaTarea()).pedidosNuevosDelDueno.join('\n');
  assert.match(p, /Escenarios creativos que mandó el dueño/);
  assert.match(p, /estilo Miami/);
  assert.match(p, /concierto/);
  assert.match(p, /MEJORA TU SUERTE Y TU SALUD/);
  assert.match(p, /que no parezca un anuncio de apuestas/);
  assert.match(p, /nunca logos de discotecas, casinos, artistas/);
  assert.match(p, /Usa como mucho 1 de estos por tanda/);
  const v = (await h.ideas.paraElVideo()).comoHacerlo.join('\n');
  assert.match(v, /flotando y girando en 360° en cámara lenta/);
  assert.match(v, /cae dentro de su caja/);
  assert.match(v, /nada de «edición limitada»/);
  assert.match(ASIS, /Creatividad \(pedido del dueño, 6-dic-2026/);
  assert.match(ASIS, /sin que parezca un anuncio de apuestas/);
});

test('el bloque del video en el panel escapa todo y no pinta links raros', () => {
  const vm = require('vm');
  const fn = nombre => {
    const i = ADMIN.indexOf('function ' + nombre + '(');
    let n = 0;
    for (let k = ADMIN.indexOf('{', i); k < ADMIN.length; k++) { if (ADMIN[k] === '{') n++; else if (ADMIN[k] === '}' && --n === 0) return ADMIN.slice(i, k + 1); }
    throw new Error(nombre);
  };
  const caja = { innerHTML: '' };
  const ctx = { document: { getElementById: () => caja }, VIDEOS: { lista: [], pedidos: [] }, pintarHacer() {} };
  vm.runInNewContext(['esc', 'escA', 'urlImagenIdea', 'pintarVideosIdeas'].map(fn).join('\n'), ctx);
  ctx.pintarVideosIdeas();
  assert.match(caja.innerHTML, /Todavía no llega ningún video/);
  ctx.VIDEOS.lista = [
    { id: 'vabc', fecha: '2026-12-06T19:50:00Z', titulo: 'Cerro <img src=x onerror=alert(1)>', escena: 'trekking', creditos: 70, guion: ['POV: <b>X</b>'], url: 'https://d2.cloudfront.net/u/final.mp4', calificacion: { gusta: true } },
    { id: 'vmal', fecha: '2026-12-06T19:50:00Z', titulo: 'Malo', url: 'javascript:alert(1)' }
  ];
  ctx.VIDEOS.pedidos = [{ id: 3, descripcion: 'Video con la idea «<script>»' }];
  ctx.pintarVideosIdeas();
  assert.match(caja.innerHTML, /<video src="https:\/\/d2\.cloudfront\.net\/u\/final\.mp4"/);
  assert.ok(!caja.innerHTML.includes('javascript:'), 'un link raro no se pinta');
  assert.ok(!caja.innerHTML.includes('<img src=x') && !caja.innerHTML.includes('<script>') && !caja.innerHTML.includes('<b>X'), 'el texto va escapado');
  assert.match(caja.innerHTML, /⏳ En cola/);
  assert.match(caja.innerHTML, /⬇ Descargar/);
  assert.match(caja.innerHTML, /class="btn ghost on" onclick="calificarVideo\('vabc',true\)"/);
});
