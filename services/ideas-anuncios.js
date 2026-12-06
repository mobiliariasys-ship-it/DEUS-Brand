'use strict';
// Ideas de anuncios con imágenes de Higgsfield (pedido del dueño, 5-dic-2026:
// «que la IA analice las fotos de las campañas y haga ideas ella sola ocupando
// Higgsfield»). Eligió: ideas + imágenes solas (sin videos), tope de 1.000
// créditos de Higgsfield por semana y 3 tandas al día.
//
// Quién hace qué:
//  - Una tarea programada de Claude (3 veces al día, con la cuenta de Meta Ads y
//    la de Higgsfield del dueño conectadas) mira los anuncios de Meta (fotos y
//    resultados), escribe las ideas y genera sus imágenes en Higgsfield. Antes
//    pregunta cuánto queda del tope (GET /admin/metricas/ideas-anuncios) y al
//    final manda la tanda (POST /admin/ideas-anuncios, misma clave de métricas).
//  - Aquí se guardan las tandas, se lleva la cuenta de los créditos de los
//    últimos 7 días y se le avisa a la IA DEUS. El panel las muestra en «🎨
//    Ideas de anuncios» y la IA DEUS las lee con su herramienta ideas_anuncios.
// Nada de esto publica ni cambia anuncios en Meta: el dueño decide cuáles sube.
// Sin datos de clientes: solo nombres de anuncios, números y las imágenes.
//
// Calificaciones (pedido del dueño, 6-dic-2026): cada imagen se califica en el
// panel o en el chat de la IA DEUS, estilo Tinder: desliza a la derecha si le
// gusta, a la izquierda si no, y le pone de 1 a 5 estrellas según cómo quedó
// puesta la DEUS Band en la muñeca (ver ESTRELLAS). La tarea programada las lee
// en paraLaTarea() para imitar las de 5 y no repetir las mal puestas, y así va
// aprendiendo a poner la banda bien en distintas posiciones de la muñeca: cada
// idea dice en qué posición sale (posicion) y el resumen las compara.
//
// Videos y carruseles (pedido del dueño, 6-dic-2026: «1 al día con un conjunto
// de imágenes que seleccione de las que me haga, para que sepa que puedo
// mandar a hacer videos con sus ideas»; y «que piense las fotos y los formatos,
// que también haga carruseles»):
//  - Otra tarea programada («Video del día DEUS») lee paraElVideo() (GET
//    /admin/metricas/video-del-dia): si toca hoy, elige 2 o 3 imágenes bien
//    calificadas, hace un video corto de deporte en Higgsfield, le monta los
//    textos con automatizacion/video-textos.js (palabra por palabra, cifras en
//    dorado, precio al final) y lo manda con el mismo POST de las tandas, como
//    {video: {...}}. Los créditos cuentan en el mismo tope semanal.
//  - El dueño (en el panel) o la IA DEUS (pedir_imagenes con tipo "video")
//    pueden pedir un video con una idea: sale en la próxima vuelta del video.
//  - Una idea puede ser un carrusel (carrusel: true): sus imágenes son las
//    láminas en orden, cada una con su texto. Como mucho 1 carrusel al día.

const ARCHIVO = 'ideas-anuncios.json';
const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TANDAS = 60;            // 3 al día: unos 20 días
const MAX_IDEAS = 6;
const MAX_IMAGENES = 4;           // por idea
const MAX_LAMINAS = 5;            // por carrusel
const MAX_VIDEOS = 30;            // guardados (1 al día: un mes)
const MAX_VIDEOS_DIA = 2;         // el del día y, si el dueño pidió otro, ese
const MAX_CREDITOS_VIDEO = 250;
const RESERVA_VIDEO = 100;        // si quedan menos créditos que esto, no hay video
const MAX_PEDIDOS_VIDEO = 3;
const TZ = 'America/Santiago';
const diaChile = t => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const FORMATOS = ['1:1', '4:5', '9:16'];
// Qué significa cada estrella, en palabras del dueño (6-dic-2026): se fija
// sobre todo en la posición en que sale la banda en la muñeca.
const ESTRELLAS = {
  5: 'Perfecta: la DEUS Band está bien puesta y la imagen no necesita nada más.',
  4: 'La banda está bien puesta en la muñeca, pero le falta algo para quedar perfecta.',
  3: 'La DEUS Band está mal puesta en la muñeca.',
  2: 'La DEUS Band está mal puesta en la muñeca.',
  1: 'La DEUS Band está mal puesta en la muñeca.'
};

class ErrorIdeas extends Error {}

function numeroEnv(v, porDefecto) {
  if (v === undefined || v === null || String(v).trim() === '') return porDefecto;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : porDefecto;
}
const topeSemanal = () => numeroEnv(process.env.IDEAS_TOPE_SEMANAL, 1000);

// Texto limpio y corto (sin etiquetas ni caracteres de control).
function texto(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').trim().slice(0, max);
}
// Solo links https comunes (los de Higgsfield): nada de javascript:, comillas ni espacios.
function urlSegura(v) {
  const s = String(v || '').trim();
  if (s.length > 1500 || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?\/[^\s"'<>\\]*$/i.test(s)) return '';
  return s;
}
const redondo = n => Math.round(n * 100) / 100;

function limpiarIdea(i, n) {
  if (!i || typeof i !== 'object') throw new ErrorIdeas('La idea ' + n + ' no es válida.');
  const titulo = texto(i.titulo, 120);
  if (!titulo) throw new ErrorIdeas('La idea ' + n + ' no trae título.');
  // Un carrusel trae sus láminas en orden (hasta 5); una idea normal, hasta 4 versiones.
  const carrusel = i.carrusel === true;
  const imagenes = (Array.isArray(i.imagenes) ? i.imagenes : []).slice(0, carrusel ? MAX_LAMINAS : MAX_IMAGENES).map((im, k) => {
    const url = urlSegura(im && im.url);
    if (!url) throw new ErrorIdeas('La imagen ' + (k + 1) + ' de la idea ' + n + ' no trae un link https válido.');
    const creditos = Number(im.creditos);
    if (!Number.isFinite(creditos) || creditos < 0 || creditos > 100) throw new ErrorIdeas('La imagen ' + (k + 1) + ' de la idea ' + n + ' no dice cuántos créditos costó.');
    const posicion = texto(im.posicion, 80);
    // El texto escrito en esa imagen, si es distinto al de la idea (cada lámina de un carrusel lleva el suyo).
    const textoIm = texto(im.textoEnImagen, 60);
    return { url, creditos: redondo(creditos), modelo: texto(im.modelo, 60), ...(posicion ? { posicion } : {}), ...(textoIm ? { textoEnImagen: textoIm } : {}) };
  });
  return {
    titulo,
    porque: texto(i.porque, 700),
    basadoEn: texto(i.basadoEn, 200),
    texto: texto(i.texto, 700),
    titular: texto(i.titular, 120),
    formato: FORMATOS.includes(i.formato) ? i.formato : '4:5',
    // Cómo sale la banda en la muñeca (de frente, de perfil, puño cerrado...):
    // así se ve qué posiciones le salen bien y cuáles hay que practicar.
    posicion: texto(i.posicion, 80),
    prompt: texto(i.prompt, 2500),
    // El id del pedido de imágenes de la IA DEUS que cumple esta idea, si es uno.
    ...(Number.isInteger(i.pedido) && i.pedido > 0 ? { pedido: i.pedido } : {}),
    // El texto que va escrito en la imagen y con qué letra (pedido del dueño,
    // 6-dic-2026: textos llamativos, sobre todo estilo Eurostile Bold Extended).
    ...(texto(i.textoEnImagen, 60) ? { textoEnImagen: texto(i.textoEnImagen, 60) } : {}),
    ...(texto(i.tipografia, 80) ? { tipografia: texto(i.tipografia, 80) } : {}),
    ...(carrusel && imagenes.length >= 2 ? { carrusel: true } : {}),
    imagenes
  };
}

// El video que manda la tarea «Video del día» (ya con los textos montados).
function limpiarVideo(v) {
  if (!v || typeof v !== 'object') throw new ErrorIdeas('El video no es válido.');
  const url = urlSegura(v.url);
  if (!url) throw new ErrorIdeas('El video no trae un link https válido.');
  const titulo = texto(v.titulo, 120);
  if (!titulo) throw new ErrorIdeas('El video no trae título.');
  const creditos = Number(v.creditos);
  if (!Number.isFinite(creditos) || creditos < 0 || creditos > MAX_CREDITOS_VIDEO) throw new ErrorIdeas('El video no dice cuántos créditos costó (máximo ' + MAX_CREDITOS_VIDEO + ').');
  const guion = (Array.isArray(v.guion) ? v.guion : String(v.guion || '').split('\n')).map(x => texto(x, 80)).filter(Boolean).slice(0, 8);
  const imagenes = (Array.isArray(v.imagenes) ? v.imagenes : []).map(im => urlSegura(im && typeof im === 'object' ? im.url : im)).filter(Boolean).slice(0, 6);
  const mosaico = urlSegura(v.mosaico);
  const duracion = Number(v.duracion);
  return {
    titulo,
    porque: texto(v.porque, 700),
    escena: texto(v.escena, 80),
    guion,
    texto: texto(v.texto, 700),
    titular: texto(v.titular, 120),
    formato: FORMATOS.includes(v.formato) ? v.formato : '9:16',
    ...(Number.isFinite(duracion) && duracion > 0 ? { duracion: Math.min(60, Math.round(duracion)) } : {}),
    creditos: redondo(creditos),
    modelo: texto(v.modelo, 60),
    url,
    ...(mosaico ? { mosaico } : {}),
    imagenes,
    ...(texto(v.tipografia, 80) ? { tipografia: texto(v.tipografia, 80) } : {}),
    prompt: texto(v.prompt, 2500),
    ...(Number.isInteger(v.pedido) && v.pedido > 0 ? { pedido: v.pedido } : {})
  };
}

function crearIdeas({ load, save, novedad = async () => {}, ahora = () => Date.now() } = {}) {
  let st = { tandas: [] };
  // Siempre desde la base, sin copia en memoria entre pedidos: en un deploy de
  // Render conviven un rato el servidor viejo y el nuevo, y con la copia el
  // nuevo se quedó sin la tanda que recibió el viejo justo en ese momento
  // (5-dic-2026, 22:13); peor, su próximo guardado la habría borrado de la base.
  async function cargar() {
    const g = await Promise.resolve(load(ARCHIVO, null));
    st = g && Array.isArray(g.tandas) ? g : { tandas: [] };
    return st;
  }
  const guardar = () => Promise.resolve(save(ARCHIVO, st));
  // De a uno: al deslizar rápido llegan varias calificaciones casi juntas y,
  // si se leyeran y guardaran a la vez, la segunda borraría la primera.
  let cola = Promise.resolve();
  function enSerie(fn) {
    const p = cola.then(() => fn());
    cola = p.catch(() => {});
    return p;
  }

  // Créditos de Higgsfield gastados en los últimos 7 días y cuánto queda del tope.
  function presupuesto(t = ahora()) {
    const tope = topeSemanal();
    // Imágenes y videos salen del mismo tope.
    const gastado = redondo(st.tandas.concat(st.videos || []).filter(x => t - Date.parse(x.fecha) < SEMANA_MS).reduce((s, x) => s + (x.creditos || 0), 0));
    return { tope, gastadoSemana: gastado, quedan: redondo(Math.max(0, tope - gastado)) };
  }

  // Llega una tanda de la tarea programada.
  const recibir = cuerpo => enSerie(() => recibirYa(cuerpo));
  async function recibirYa(cuerpo) {
    await cargar();
    const b = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
    const ideasIn = Array.isArray(b.ideas) ? b.ideas : [];
    if (!ideasIn.length && b.video) return recibirVideoYa(b.video);
    if (!ideasIn.length) throw new ErrorIdeas('La tanda no trae ideas.');
    if (ideasIn.length > MAX_IDEAS) throw new ErrorIdeas('Como mucho ' + MAX_IDEAS + ' ideas por tanda.');
    const ideas = ideasIn.map((i, k) => limpiarIdea(i, k + 1));
    const t = ahora();
    const creditos = redondo(ideas.reduce((s, i) => s + i.imagenes.reduce((a, im) => a + im.creditos, 0), 0));
    const antes = presupuesto(t);
    const tanda = {
      id: 't' + t.toString(36),
      fecha: new Date(t).toISOString(),
      analisis: texto(b.analisis, 3000),
      anuncios: Math.max(0, Math.min(500, Math.floor(Number(b.anuncios) || 0))),
      ideas,
      creditos,
      // Qué letras y textos llevan las fotos de Meta que más vendieron.
      ...(texto(b.tipografias, 1200) ? { tipografias: texto(b.tipografias, 1200) } : {}),
      // Cuántas fotos de la biblioteca de Meta miró la tarea para esta tanda.
      ...(Number(b.bibliotecaMirada) > 0 ? { bibliotecaMirada: Math.min(100, Math.floor(Number(b.bibliotecaMirada))) } : {}),
      ...(creditos > antes.quedan ? { pasoTope: true } : {})
    };
    // Cuántas tandas llegaron en total (las guardadas tienen tope): con esto
    // cada tanda mira una parte distinta de la biblioteca de Meta.
    st.recibidas = (Number.isInteger(st.recibidas) ? st.recibidas : st.tandas.length) + 1;
    st.tandas.unshift(tanda);
    st.tandas = st.tandas.slice(0, MAX_TANDAS);
    // Los pedidos de imágenes de la IA DEUS que esta tanda cumplió.
    const cumplidos = [];
    for (const i of ideas) {
      const pe = i.pedido && (st.pedidos || []).find(x => x.id === i.pedido && x.estado === 'pendiente');
      if (pe && i.imagenes.length) { pe.estado = 'hecho'; pe.tanda = tanda.id; pe.cerrado = tanda.fecha; cumplidos.push(pe); }
    }
    await guardar();
    const p = presupuesto(t);
    const nImg = ideas.reduce((s, i) => s + i.imagenes.length, 0);
    try {
      await novedad({
        tipo: 'anuncios',
        texto: 'Llegaron ' + ideas.length + ' ideas nuevas de anuncios' + (nImg ? ' con ' + nImg + ' imágenes de Higgsfield (' + creditos + ' créditos; van ' + p.gastadoSemana + ' de ' + p.tope + ' en 7 días)' : '') +
          ': ' + ideas.map(i => '«' + i.titulo + '»').join(', ') + '. Están en el panel, en «🎨 Ideas de anuncios»' + (nImg ? ', y en tu chat para que las califique deslizando' : '') + '. Míralas con ideas_anuncios y dile al dueño cuál probarías primero y por qué.' +
          (cumplidos.length ? ' Trae lo que pediste con pedir_imagenes: ' + cumplidos.map(x => '#' + x.id + ' «' + x.descripcion.slice(0, 60) + '»').join(', ') + '. Míralas con ver_imagenes y cuéntale al dueño.' : '')
      });
    } catch (e) { /* sin IA */ }
    return { ok: true, id: tanda.id, ideas: ideas.length, imagenes: nImg, creditos, presupuesto: p, ...(tanda.pasoTope ? { aviso: 'Esta tanda pasó el tope semanal.' } : {}) };
  }

  // Llega el video del día (o uno que pidió el dueño), ya con sus textos.
  async function recibirVideoYa(cuerpo) {
    const v = limpiarVideo(cuerpo);
    const t = ahora();
    const antes = presupuesto(t);
    const video = { id: 'v' + t.toString(36), fecha: new Date(t).toISOString(), ...v, ...(v.creditos > antes.quedan ? { pasoTope: true } : {}) };
    st.videos = [video].concat(Array.isArray(st.videos) ? st.videos : []).slice(0, MAX_VIDEOS);
    let cumplido = null;
    const pendientes = (st.pedidos || []).filter(x => x.tipo === 'video' && x.estado === 'pendiente');
    // El pedido que dice cumplir (si es uno).
    const pe = v.pedido ? pendientes.find(x => x.id === v.pedido) : null;
    if (pe) { pe.estado = 'hecho'; pe.video = video.id; pe.cerrado = video.fecha; cumplido = pe; }
    await guardar();
    const p = presupuesto(t);
    try {
      await novedad({
        tipo: 'anuncios',
        texto: 'Llegó ' + (cumplido ? 'el video que pidió el dueño (#' + cumplido.id + ')' : 'el video del día') + ': «' + video.titulo + '»' + (video.escena ? ', en ' + video.escena : '') + ' (' + video.creditos + ' créditos; van ' + p.gastadoSemana + ' de ' + p.tope + ' en 7 días). ' +
          (video.guion.length ? 'Sus textos: ' + video.guion.map(x => '«' + x + '»').join(' → ') + '. ' : '') +
          'Está en el panel, en «🎨 Ideas de anuncios», para verlo y descargarlo. Mira sus cuadros con ver_imagenes (cuales "videos") y dile al dueño qué te parece y dónde lo probarías (historias o reels).'
      });
    } catch (e) { /* sin IA */ }
    return { ok: true, id: video.id, video: true, creditos: video.creditos, presupuesto: p, ...(cumplido ? { pedido: cumplido.id } : {}), ...(video.pasoTope ? { aviso: 'Este video pasó el tope semanal.' } : {}) };
  }

  // Todas las imágenes guardadas, la más nueva primero, con su calificación.
  function imagenes() {
    const out = [];
    st.tandas.forEach(t => (t.ideas || []).forEach((i, ii) => (i.imagenes || []).forEach((im, k) => out.push({ t, i, ii, im, k }))));
    return out;
  }

  // El dueño califica una imagen: gusta (derecha) o no (izquierda), estrellas
  // de 1 a 5 (opcionales) y una nota corta (opcional). gusta: null la borra
  // (el botón de deshacer).
  const calificar = cuerpo => enSerie(() => calificarYa(cuerpo));
  async function calificarYa(cuerpo) {
    await cargar();
    const b = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
    // Un video se califica igual (me gusta o no, estrellas de 1 a 5 y una nota).
    if (b.video) {
      const v = (st.videos || []).find(x => x.id === String(b.video));
      if (!v) throw new ErrorIdeas('No encontré ese video (puede que ya sea muy antiguo).');
      if (b.gusta === null) delete v.calificacion;
      else {
        if (typeof b.gusta !== 'boolean') throw new ErrorIdeas('Falta decir si te gusta o no.');
        const e = b.estrellas == null || b.estrellas === '' ? null : Number(b.estrellas);
        if (e !== null && !(Number.isInteger(e) && e >= 1 && e <= 5)) throw new ErrorIdeas('Las estrellas van de 1 a 5.');
        const nota = texto(b.nota, 200);
        v.calificacion = { gusta: b.gusta, estrellas: e, ...(nota ? { nota } : {}), fecha: new Date(ahora()).toISOString() };
      }
      await guardar();
      return { ok: true, calificacion: v.calificacion || null };
    }
    const tanda = st.tandas.find(t => t.id === String(b.tanda || ''));
    const idea = tanda && Number.isInteger(b.idea) ? tanda.ideas[b.idea] : null;
    const im = idea && Number.isInteger(b.imagen) ? idea.imagenes[b.imagen] : null;
    if (!im) throw new ErrorIdeas('No encontré esa imagen (puede que ya sea muy antigua).');
    if (b.gusta === null) delete im.calificacion;
    else {
      if (typeof b.gusta !== 'boolean') throw new ErrorIdeas('Falta decir si te gusta o no.');
      const e = b.estrellas == null || b.estrellas === '' ? null : Number(b.estrellas);
      if (e !== null && !(Number.isInteger(e) && e >= 1 && e <= 5)) throw new ErrorIdeas('Las estrellas van de 1 a 5.');
      // Cómo quedó el texto escrito en la imagen (pedido del dueño, 6-dic-2026):
      // aparte de la banda, y solo si la imagen lleva texto.
      const et = b.texto == null || b.texto === '' ? null : Number(b.texto);
      if (et !== null && !(Number.isInteger(et) && et >= 1 && et <= 5)) throw new ErrorIdeas('Las estrellas del texto van de 1 a 5.');
      const nota = texto(b.nota, 200);
      im.calificacion = { gusta: b.gusta, estrellas: e, ...(et !== null && (im.textoEnImagen || idea.textoEnImagen) ? { texto: et } : {}), ...(nota ? { nota } : {}), fecha: new Date(ahora()).toISOString() };
    }
    await guardar();
    return { ok: true, calificacion: im.calificacion || null, resumen: resumen() };
  }

  const posicionDe = x => x.im.posicion || x.i.posicion || '';
  // El texto escrito en esa imagen: el suyo (lámina de carrusel) o el de la idea.
  const textoDe = x => x.im.textoEnImagen || x.i.textoEnImagen || '';

  // Cómo le va en cada posición de la muñeca (solo las que tienen estrellas).
  function porPosicion(cal) {
    const m = {};
    cal.filter(x => x.im.calificacion.estrellas && posicionDe(x)).forEach(x => {
      const k = posicionDe(x).toLowerCase();
      const g = m[k] || (m[k] = { posicion: posicionDe(x), calificadas: 0, suma: 0, bienPuestas: 0 });
      g.calificadas++; g.suma += x.im.calificacion.estrellas;
      if (x.im.calificacion.estrellas >= 4) g.bienPuestas++;
    });
    return Object.values(m).map(g => ({ posicion: g.posicion, calificadas: g.calificadas, promedioEstrellas: redondo(g.suma / g.calificadas), bienPuestas: g.bienPuestas }))
      .sort((a, b) => b.promedioEstrellas - a.promedioEstrellas || b.calificadas - a.calificadas).slice(0, 12);
  }

  // Con texto escrito o sin texto, y por tipografía: qué le gusta más al dueño
  // (estrellas de la banda) y cómo quedó el texto (sus estrellas aparte).
  function porTexto(cal) {
    const grupo = l => {
      const e = l.filter(x => x.im.calificacion.estrellas), t = l.filter(x => x.im.calificacion.texto);
      const prom = (v, f) => redondo(v.reduce((s, x) => s + f(x), 0) / v.length);
      return {
        calificadas: e.length,
        ...(e.length ? { promedioEstrellas: prom(e, x => x.im.calificacion.estrellas), gustan: e.filter(x => x.im.calificacion.gusta).length } : {}),
        ...(t.length ? { textoCalificado: t.length, promedioTexto: prom(t, x => x.im.calificacion.texto), textoBien: Math.round(100 * t.filter(x => x.im.calificacion.texto >= 4).length / t.length) } : {})
      };
    };
    const m = {};
    cal.filter(x => x.i.tipografia).forEach(x => { const k = x.i.tipografia.toLowerCase(); (m[k] || (m[k] = { tipografia: x.i.tipografia, l: [] })).l.push(x); });
    return {
      conTexto: grupo(cal.filter(textoDe)),
      sinTexto: grupo(cal.filter(x => !textoDe(x))),
      porTipografia: Object.values(m).map(g => ({ tipografia: g.tipografia, ...grupo(g.l) }))
        .sort((a, b) => (b.promedioTexto || 0) - (a.promedioTexto || 0) || (b.promedioEstrellas || 0) - (a.promedioEstrellas || 0) || b.calificadas - a.calificadas).slice(0, 8)
    };
  }

  // Cuántas van, cuántas faltan y qué aprendió (para el panel y la IA DEUS).
  function resumen() {
    const todas = imagenes();
    const cal = todas.filter(x => x.im.calificacion);
    const conE = cal.filter(x => x.im.calificacion.estrellas);
    const porEstrellas = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    conE.forEach(x => { porEstrellas[x.im.calificacion.estrellas]++; });
    return {
      calificadas: cal.length,
      pendientes: todas.length - cal.length,
      gustan: cal.filter(x => x.im.calificacion.gusta).length,
      noGustan: cal.filter(x => !x.im.calificacion.gusta).length,
      porEstrellas,
      promedioEstrellas: conE.length ? redondo(conE.reduce((s, x) => s + x.im.calificacion.estrellas, 0) / conE.length) : null,
      bienPuesta: conE.length ? Math.round(100 * conE.filter(x => x.im.calificacion.estrellas >= 4).length / conE.length) : null,
      porPosicion: porPosicion(cal),
      textos: porTexto(cal)
    };
  }

  // Ejemplos para aprender: las de 5 (imitar), las de 4 (casi) y las mal puestas
  // (no repetir), las calificadas más recientes primero.
  function ejemplos(conPrompt) {
    const cal = imagenes().filter(x => x.im.calificacion)
      .sort((a, b) => String(b.im.calificacion.fecha).localeCompare(String(a.im.calificacion.fecha)));
    const uno = x => ({
      idea: x.i.titulo, formato: x.i.formato, modelo: x.im.modelo || undefined, posicion: posicionDe(x) || undefined,
      textoEnImagen: textoDe(x) || undefined, tipografia: x.i.tipografia || undefined, ...(x.i.carrusel ? { carrusel: 'lámina ' + (x.k + 1) + ' de ' + x.i.imagenes.length } : {}),
      estrellas: x.im.calificacion.estrellas, gusta: x.im.calificacion.gusta,
      ...(x.im.calificacion.texto ? { estrellasTexto: x.im.calificacion.texto } : {}),
      ...(x.im.calificacion.nota ? { nota: x.im.calificacion.nota } : {}),
      ...(conPrompt ? { prompt: String(x.i.prompt || '').slice(0, 700), url: x.im.url } : {})
    });
    const e = n => x => x.im.calificacion.estrellas === n;
    return {
      perfectas: cal.filter(e(5)).slice(0, 4).map(uno),
      lesFaltaAlgo: cal.filter(e(4)).slice(0, 4).map(uno),
      malPuestas: cal.filter(x => x.im.calificacion.estrellas && x.im.calificacion.estrellas <= 3).slice(0, 5).map(uno),
      noLeGustaron: cal.filter(x => !x.im.calificacion.gusta && !x.im.calificacion.estrellas).slice(0, 3).map(uno)
    };
  }

  // Cómo usar las calificaciones, para la tarea que genera las imágenes. Va en
  // la respuesta que la tarea ya lee al empezar cada tanda (así llega aunque sus
  // instrucciones guardadas no lo digan).
  const COMO_USARLAS = [
    'Antes de escribir los prompts, usa estas calificaciones del dueño: es como aprendes a poner bien la DEUS Band en la muñeca.',
    'perfectas (5 estrellas): imítalas. Importa la url de una con media_import_url y súmala como referencia (role "image_references") de cómo va puesta la banda, además de la foto real del producto.',
    'lesFaltaAlgo (4 estrellas): la banda está bien puesta; corrige lo que dice su nota.',
    'malPuestas (1 a 3 estrellas) y noLeGustaron: no repitas esa posición ni ese prompt de esa forma; lee la nota.',
    'porPosicion: cada tanda usa posiciones de la muñeca distintas (de frente, de perfil, puño cerrado, brazo en alto, mano en el volante...). Repite una que salga bien y practica al menos una que salga mal o no se haya probado, apoyándote en las perfectas.',
    'En cada prompt describe con precisión cómo va puesta la banda en esa posición. Mientras no haya calificaciones: ajustada justo arriba del hueso de la muñeca (no sobre la mano ni suelta), con el módulo centrado arriba de la muñeca y la correa plana contra la piel.',
    'Al revisar cada imagen, rehaz una vez la que tenga la banda mal puesta (suelta, sobre la mano, torcida o flotando).',
    'textos: compara las imágenes con texto escrito y sin texto, y cada tipografía (porTipografia): usa más la letra y el tipo de texto que sacan más estrellas.',
    'estrellasTexto (aparte de las de la banda): cómo quedó el texto escrito en la imagen. 5 = perfecto (bien escrito, con la letra pedida y se lee de un vistazo), 4 = bien pero le falta algo (lee la nota), 1 a 3 = mal (con errores, con otra letra o no se lee). Repite los textos y letras de 5; si una letra o un largo de texto sale mal seguido, cámbialo.',
    'En el POST agrega a cada idea el campo "posicion" (cómo sale la banda en la muñeca, en pocas palabras); si sus 2 imágenes salen en posiciones distintas, ponle "posicion" también a cada imagen.'
  ];

  function paraAprender(conPrompt) {
    return {
      ...(conPrompt ? { comoUsarlas: COMO_USARLAS } : {}),
      queSignificaCadaEstrella: ESTRELLAS,
      fijateEn: 'La posición en que sale la DEUS Band en la muñeca: es lo que más mira el dueño al calificar. Prueba distintas posiciones (de frente, de perfil, puño cerrado, brazo en alto...) y apóyate en las que ya salieron con 5 estrellas.',
      ...resumen(),
      ...ejemplos(conPrompt)
    };
  }

  // Para la tarea programada: cuánto queda y qué ideas ya se dieron (para no repetirlas).
  async function paraLaTarea() {
    await cargar();
    return {
      presupuesto: presupuesto(),
      porTanda: { ideas: 3, versiones: 2, formatos: FORMATOS },
      recientes: st.tandas.slice(0, 12).map(x => ({ fecha: x.fecha, ideas: x.ideas.map(i => i.titulo) })),
      // Lo nuevo que pidió el dueño, para la tarea (sus instrucciones guardadas
      // solo se cambian desde la sesión despachador, y el dueño prefirió no
      // recrearla: las novedades le llegan por aquí).
      pedidosNuevosDelDueno: PEDIDOS_NUEVOS,
      // Imágenes concretas que pidió la IA DEUS (o el dueño por ella): primero.
      pedidosDeImagenes: pedidosPendientes(),
      // Como mucho 1 carrusel al día (lo hace la primera tanda del día que pueda).
      carrusel: carruselHoy(),
      // Lo que el dueño calificó: imitar las de 5 estrellas, corregir lo que le
      // faltó a las de 4 y no repetir cómo quedó la banda en las de 1 a 3.
      calificaciones: paraAprender(true)
    };
  }

  // La IA DEUS pide imágenes concretas (el dueño se las pidió en el chat o
  // ella vio que faltan): la próxima tanda las hace primero, dentro de sus 6
  // imágenes de siempre (no gasta más créditos). cancelar: id de uno pendiente.
  const pedirImagenes = cuerpo => enSerie(() => pedirImagenesYa(cuerpo));
  async function pedirImagenesYa(cuerpo) {
    await cargar();
    const b = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
    st.pedidos = Array.isArray(st.pedidos) ? st.pedidos : [];
    if (!b.cancelar && b.tipo === 'video') return pedirVideoYa(b);
    if (b.cancelar) {
      const pe = st.pedidos.find(x => x.id === Number(b.cancelar));
      if (!pe) throw new ErrorIdeas('No hay un pedido de imágenes #' + b.cancelar + '.');
      if (pe.estado !== 'pendiente') throw new ErrorIdeas('Ese pedido ya está ' + pe.estado + '.');
      pe.estado = 'cancelado'; pe.cerrado = new Date(ahora()).toISOString();
      await guardar();
      return { ok: true, nota: 'Pedido #' + pe.id + ' cancelado.' };
    }
    const descripcion = texto(b.descripcion, 600);
    if (!descripcion) throw new ErrorIdeas('Falta describir qué imagen hacer.');
    const pendientes = st.pedidos.filter(x => x.estado === 'pendiente' && x.tipo !== 'video');
    if (pendientes.length >= MAX_PEDIDOS_PENDIENTES) throw new ErrorIdeas('Ya hay ' + MAX_PEDIDOS_PENDIENTES + ' pedidos de imágenes esperando la próxima tanda: espera a que salgan o cancela alguno.');
    const cantidad = Math.max(1, Math.min(MAX_IMAGENES, Math.floor(Number(b.cantidad) || 2)));
    const pe = {
      id: (st.pedidos.reduce((m, x) => Math.max(m, x.id || 0), 0)) + 1,
      fecha: new Date(ahora()).toISOString(),
      descripcion,
      posicion: texto(b.posicion, 80),
      formato: FORMATOS.includes(b.formato) ? b.formato : '4:5',
      cantidad,
      porque: texto(b.porque, 300),
      estado: 'pendiente'
    };
    st.pedidos.push(pe);
    st.pedidos = st.pedidos.slice(-40);
    await guardar();
    const enCola = pendientes.reduce((n, x) => n + x.cantidad, 0) + cantidad;
    return { ok: true, id: pe.id, nota: 'Pedido #' + pe.id + ' guardado: la próxima tanda (8:40, 14:40 o 19:40 de Chile) lo hace primero' + (enCola > 6 ? '; hay ' + enCola + ' imágenes pedidas y cada tanda hace 6, así que una parte sale en la tanda siguiente' : '') + '. Llegan al Tinder del chat para que el dueño las califique.' };
  }
  const pedidosPendientes = () => (st.pedidos || []).filter(x => x.estado === 'pendiente' && x.tipo !== 'video')
    .map(x => ({ id: x.id, fecha: x.fecha, descripcion: x.descripcion, posicion: x.posicion || undefined, formato: x.formato, cantidad: x.cantidad, porque: x.porque || undefined }));

  // El dueño (desde el panel, con una idea) o la IA DEUS piden un video: sale
  // en la próxima vuelta de la tarea «Video del día».
  async function pedirVideoYa(b) {
    const pendientes = st.pedidos.filter(x => x.tipo === 'video' && x.estado === 'pendiente');
    if (pendientes.length >= MAX_PEDIDOS_VIDEO) throw new ErrorIdeas('Ya hay ' + MAX_PEDIDOS_VIDEO + ' videos pedidos esperando: espera a que salgan o cancela alguno.');
    // Con una idea de una tanda: el video parte de sus imágenes.
    let ref = null;
    if (b.tanda) {
      const tanda = st.tandas.find(t => t.id === String(b.tanda));
      const idea = tanda && Number.isInteger(b.idea) ? tanda.ideas[b.idea] : null;
      if (!idea) throw new ErrorIdeas('No encontré esa idea (puede que ya sea muy antigua).');
      if (pendientes.some(x => x.ref && x.ref.tanda === tanda.id && x.ref.idea === b.idea)) throw new ErrorIdeas('Ya pediste un video con esa idea: sale en la próxima vuelta.');
      ref = { tanda: tanda.id, idea: b.idea, titulo: idea.titulo };
    }
    const descripcion = texto(b.descripcion, 600) || (ref ? 'Video con la idea «' + ref.titulo + '»' : '');
    if (!descripcion) throw new ErrorIdeas('Falta decir de qué hacer el video.');
    const pe = {
      id: (st.pedidos.reduce((m, x) => Math.max(m, x.id || 0), 0)) + 1,
      tipo: 'video',
      fecha: new Date(ahora()).toISOString(),
      descripcion,
      ...(ref ? { ref } : {}),
      escena: texto(b.escena, 80),
      porque: texto(b.porque, 300),
      estado: 'pendiente'
    };
    st.pedidos.push(pe);
    st.pedidos = st.pedidos.slice(-40);
    await guardar();
    return { ok: true, id: pe.id, nota: 'Video #' + pe.id + ' pedido: sale en la próxima vuelta del video del día (16:50 o 21:50 de Chile; como mucho 2 videos al día, el del día y uno pedido). Llega al panel, en «🎨 Ideas de anuncios».' };
  }
  const pedidosVideo = () => (st.pedidos || []).filter(x => x.tipo === 'video' && x.estado === 'pendiente').map(x => {
    const tanda = x.ref && st.tandas.find(t => t.id === x.ref.tanda);
    const idea = tanda && tanda.ideas[x.ref.idea];
    return {
      id: x.id, fecha: x.fecha, descripcion: x.descripcion, escena: x.escena || undefined, porque: x.porque || undefined, ...(x.ref ? { ref: x.ref } : {}),
      ...(idea ? { idea: { titulo: idea.titulo, porque: idea.porque, titular: idea.titular, textoEnImagen: idea.textoEnImagen || undefined, imagenes: idea.imagenes.map(im => im.url) } } : {})
    };
  });

  // ¿Ya llegó un carrusel hoy (hora de Chile)?
  function carruselHoy(t = ahora()) {
    const hoy = diaChile(t);
    const hecho = st.tandas.some(x => diaChile(Date.parse(x.fecha)) === hoy && x.ideas.some(i => i.carrusel));
    return {
      tocaHoy: !hecho,
      ...(hecho ? { razon: 'Ya llegó el carrusel de hoy.' } : {}),
      recientes: st.tandas.flatMap(x => x.ideas.filter(i => i.carrusel).map(i => ({ fecha: x.fecha, titulo: i.titulo, laminas: i.imagenes.map(im => im.textoEnImagen || '') }))).slice(0, 4)
    };
  }

  // Para la tarea «Video del día»: si toca, con qué imágenes y cómo hacerlo.
  async function paraElVideo() {
    await cargar();
    const t = ahora(), hoy = diaChile(t), p = presupuesto(t);
    const videos = st.videos || [];
    const hoyN = videos.filter(v => diaChile(Date.parse(v.fecha)) === hoy).length;
    const pedidos = pedidosVideo();
    let tocaHoy = true, razon = '';
    if (p.quedan < RESERVA_VIDEO) { tocaHoy = false; razon = 'Quedan ' + p.quedan + ' créditos en el tope de 7 días: no alcanza para un video.'; }
    else if (hoyN >= MAX_VIDEOS_DIA) { tocaHoy = false; razon = 'Ya salieron ' + hoyN + ' videos hoy.'; }
    else if (hoyN >= 1 && !pedidos.length) { tocaHoy = false; razon = 'Ya salió el video de hoy y no hay videos pedidos.'; }
    // Las imágenes que ya salieron en un video no se repiten.
    const usadas = new Set(videos.flatMap(v => v.imagenes || []));
    const nota = x => x.im.calificacion || {};
    const sugeridas = imagenes().filter(x => !usadas.has(x.im.url) && (nota(x).gusta || nota(x).estrellas >= 4))
      .sort((a, b) => (nota(b).estrellas || 0) - (nota(a).estrellas || 0) || String(b.t.fecha).localeCompare(String(a.t.fecha)));
    const lista = sugeridas.length >= 2 ? sugeridas : sugeridas.concat(imagenes().filter(x => !usadas.has(x.im.url) && !x.im.calificacion));
    return {
      hoy, videosHoy: hoyN, tocaHoy, ...(razon ? { razon } : {}),
      presupuesto: p,
      pedidosDeVideo: pedidos,
      imagenesSugeridas: lista.slice(0, 8).map(x => ({
        url: x.im.url, idea: x.i.titulo, formato: x.i.formato, posicion: posicionDe(x) || undefined, textoEnImagen: textoDe(x) || undefined,
        prompt: String(x.i.prompt || '').slice(0, 300),
        calificacion: x.im.calificacion ? { gusta: x.im.calificacion.gusta, estrellas: x.im.calificacion.estrellas, ...(x.im.calificacion.nota ? { nota: x.im.calificacion.nota } : {}) } : null
      })),
      ...(sugeridas.length < 2 ? { notaImagenes: 'Todavía hay pocas imágenes que le gustaron al dueño sin usar en un video: van también las más nuevas sin calificar.' } : {}),
      recientes: videos.slice(0, 6).map(v => ({ fecha: v.fecha, titulo: v.titulo, escena: v.escena, guion: v.guion, calificacion: v.calificacion || null })),
      comoHacerlo: COMO_VIDEO
    };
  }

  // Imágenes para que la IA DEUS las mire (con su calificación y la nota del
  // dueño): las de la última tanda, las que faltan por calificar, las mejores o
  // las peores calificadas. Hasta 6.
  async function imagenesParaVer(cuales = 'ultima_tanda', cantidad = 4) {
    await cargar();
    const n = Math.max(1, Math.min(6, Math.floor(Number(cantidad) || 4)));
    let lista = imagenes();
    // Los videos se miran por su mosaico: 6 cuadros del video ya con sus textos.
    if (cuales === 'videos') {
      return (st.videos || []).filter(v => v.mosaico).slice(0, n).map(v => ({
        url: v.mosaico, idea: 'Video: ' + v.titulo, formato: v.formato, escena: v.escena || undefined, guion: v.guion, fecha: v.fecha,
        nota: 'Mosaico de 6 cuadros del video, en orden (izquierda a derecha, arriba a abajo).',
        calificacion: v.calificacion ? { estrellas: v.calificacion.estrellas, gusta: v.calificacion.gusta, ...(v.calificacion.nota ? { nota: v.calificacion.nota } : {}) } : null
      }));
    }
    if (cuales === 'ultima_tanda') lista = lista.filter(x => st.tandas[0] && x.t.id === st.tandas[0].id);
    else if (cuales === 'sin_calificar') lista = lista.filter(x => !x.im.calificacion);
    else if (cuales === 'mejor_calificadas') lista = lista.filter(x => x.im.calificacion && x.im.calificacion.estrellas >= 4).sort((a, b) => b.im.calificacion.estrellas - a.im.calificacion.estrellas);
    else if (cuales === 'peor_calificadas') lista = lista.filter(x => x.im.calificacion && x.im.calificacion.estrellas && x.im.calificacion.estrellas <= 3).sort((a, b) => a.im.calificacion.estrellas - b.im.calificacion.estrellas);
    else throw new ErrorIdeas('No sé cuáles imágenes son «' + cuales + '».');
    return lista.slice(0, n).map(x => ({
      url: x.im.url, idea: x.i.titulo, formato: x.i.formato, posicion: posicionDe(x) || undefined, prompt: String(x.i.prompt || '').slice(0, 400),
      textoEnImagen: textoDe(x) || undefined, tipografia: x.i.tipografia || undefined, ...(x.i.carrusel ? { carrusel: 'lámina ' + (x.k + 1) + ' de ' + x.i.imagenes.length } : {}),
      fecha: x.t.fecha, ...(x.i.pedido ? { pedido: x.i.pedido } : {}),
      calificacion: x.im.calificacion ? { estrellas: x.im.calificacion.estrellas, gusta: x.im.calificacion.gusta, ...(x.im.calificacion.texto ? { texto: x.im.calificacion.texto } : {}), ...(x.im.calificacion.nota ? { nota: x.im.calificacion.nota } : {}) } : null
    }));
  }

  // Las fotos de la biblioteca de Meta para esta tanda: las que más vendieron y
  // una parte distinta del resto cada vez, hasta pasar por todas.
  async function paraLaBiblioteca(bib, n = POR_TANDA_BIBLIOTECA) {
    await cargar();
    const vuelta = Number.isInteger(st.recibidas) ? st.recibidas : st.tandas.length;
    return { ...elegirDeBiblioteca((bib && bib.imagenes) || [], vuelta, n), ...(bib && bib.errorResultados ? { avisoResultados: 'Meta no entregó los resultados históricos: ' + bib.errorResultados } : {}) };
  }

  // Para el panel: las tandas completas, la más nueva primero.
  async function estado(n = 30) {
    await cargar();
    return { presupuesto: presupuesto(), tandas: st.tandas.slice(0, n), videos: (st.videos || []).slice(0, 10), pedidosDeVideo: pedidosVideo(), pedidosDeImagenes: pedidosPendientes(), calificaciones: resumen(), estrellas: ESTRELLAS };
  }

  // Para la IA DEUS: las últimas tandas, sin los prompts largos.
  async function paraLaIA(n = 3) {
    await cargar();
    return {
      presupuesto: presupuesto(),
      tandas: st.tandas.slice(0, n).map(x => ({
        fecha: x.fecha, anunciosMirados: x.anuncios, analisis: x.analisis, creditos: x.creditos, tipografias: x.tipografias || undefined,
        ideas: x.ideas.map(i => ({
          titulo: i.titulo, porque: i.porque, basadoEn: i.basadoEn, texto: i.texto, titular: i.titular, formato: i.formato, imagenes: i.imagenes.length,
          textoEnImagen: i.textoEnImagen || undefined, tipografia: i.tipografia || undefined,
          ...(i.carrusel ? { carrusel: true, laminas: i.imagenes.map(im => im.textoEnImagen || '') } : {}),
          calificaciones: i.imagenes.filter(im => im.calificacion).map(im => ({ estrellas: im.calificacion.estrellas, gusta: im.calificacion.gusta, ...(im.calificacion.texto ? { texto: im.calificacion.texto } : {}), ...(im.calificacion.nota ? { nota: im.calificacion.nota } : {}) }))
        }))
      })),
      calificaciones: paraAprender(false),
      pedidosDeImagenes: { pendientes: pedidosPendientes(), hechosRecientes: (st.pedidos || []).filter(x => x.estado === 'hecho' && x.tipo !== 'video').slice(-5).map(x => ({ id: x.id, descripcion: x.descripcion, tanda: x.tanda })) },
      videos: {
        recientes: (st.videos || []).slice(0, 3).map(v => ({ fecha: v.fecha, titulo: v.titulo, porque: v.porque, escena: v.escena, guion: v.guion, texto: v.texto, creditos: v.creditos, ...(v.pedido ? { pedido: v.pedido } : {}), calificacion: v.calificacion || null })),
        pedidosPendientes: pedidosVideo().map(x => ({ id: x.id, descripcion: x.descripcion, ...(x.idea ? { idea: x.idea.titulo } : {}) })),
        comoFunciona: '1 video al día (16:50 de Chile), de 2 o 3 imágenes bien calificadas, con los textos montados. Si el dueño o tú piden uno (pedir_imagenes con tipo "video"), sale en la próxima vuelta (16:50 o 21:50), como mucho 2 al día.'
      }
    };
  }

  return { recibir, calificar, pedirImagenes, imagenesParaVer, paraLaTarea, paraElVideo, paraLaBiblioteca, estado, paraLaIA };
}

// ── Biblioteca de Meta (pedido del dueño, 6-dic-2026) ──
const POR_TANDA_BIBLIOTECA = 8;
const MAX_PEDIDOS_PENDIENTES = 6;
const MAX_MEJORES = 4;
const PEDIDOS_NUEVOS = [
  'Biblioteca de Meta (6-dic-2026): además de los anuncios con gasto, mira las fotos guardadas en la cuenta de Meta, de campañas activas y pasadas: curl -sS https://deusbrand.cl/admin/metricas/imagenes-meta → «mejores» (las que más vendieron en toda la historia de la cuenta, con sus números) y «paraMirar» (una parte distinta en cada tanda, hasta pasar por todas). Baja cada una con curl -sS -o <archivo> https://deusbrand.cl<imagen> y mírala con Read.',
  'Saca al menos 1 de las 3 ideas de la biblioteca (por ejemplo, reaprovechar una foto vieja que vendió, o un ángulo que se usó antes y se dejó de lado) y en basadoEn pon «Biblioteca Meta: <nombre o fecha de la foto>». En el POST agrega "bibliotecaMirada": <cuántas fotos de la biblioteca miraste>.',
  'Calificaciones del dueño: lee calificaciones.comoUsarlas antes de escribir los prompts (la posición de la banda en la muñeca es lo que más mira).',
  'Pedidos de imágenes (pedidosDeImagenes): los pidió el dueño desde el panel («🖼 Pedir imágenes»). Hazlos PRIMERO en esta tanda, cada uno como una de tus ideas, con la descripción, posición, formato y cantidad que dice (cuentan dentro de las 6 imágenes; si no caben todos, los más antiguos primero y el resto queda para la tanda siguiente). En el POST pon en esa idea "pedido": <id del pedido>.',
  'Textos y letras (pedido del dueño, 6-dic-2026): en al menos 2 de las 6 imágenes pon un texto corto y llamativo escrito en la imagen (2 a 5 palabras, en español, en MAYÚSCULAS, bien escrito y con tildes), con letra estilo Eurostile Bold Extended: ancha, gruesa, geométrica y de esquinas cuadradas (en el prompt descríbela así, además del nombre). Puedes probar otras letras llamativas en alguna, pero la principal es esa. Textos nuevos, no los mismos de siempre: un beneficio concreto, una pregunta que pique o un dato fuerte. Revisa que el texto salga bien escrito; si sale con errores, rehazla una vez o cambia esa imagen por una sin texto. En el POST pon en esa idea "textoEnImagen" (el texto tal cual) y "tipografia" (la letra).',
  'Tipografía de tus fotos de Meta: al mirar la biblioteca y los anuncios con gasto, fíjate en las fotos que llevan texto: qué letra usan (estilo, grosor, ancho), mayúsculas o no, color, dónde va y cuánto texto, y cómo vendieron esas comparadas con las sin texto. Escríbelo en el POST en "tipografias" (en pocas líneas, con los números) y úsalo en tus prompts.',
  'Referencia de letra y orden que le gusta al dueño (6-dic-2026): un anuncio de autos con titular de 2 líneas en letra ancha y gruesa tipo Eurostile Extended (una línea fina arriba y otra gruesa abajo), un subtítulo en mayúsculas muy espaciadas dentro de un marco, fondo de noche con luces en movimiento y reflejos, el precio grande y un sello con un beneficio. Úsalo como guía de orden y estilo (sin copiar su marca); si pones un precio «antes» tachado, que sea un precio real que la tienda haya cobrado.',
  'Tendencias nuevas (pedido del dueño, 6-dic-2026): estate atento a lo que está empezando a sonar AHORA (lanzamientos de juegos, películas y series, eventos de tecnología, deportes, música, memes y estéticas que están subiendo en Instagram y TikTok, fechas comerciales) y súbete a la ola mientras sube, no cuando ya pasó. Busca en internet qué es tendencia esta semana antes de elegir. El estilo GTA 6 fue solo un ejemplo del dueño de cómo aprovechar una ola: ya salió y su boom pasó, así que no lo repitas ni lo uses de plantilla. Como mucho 1 idea de tendencia por tanda, y solo si hay una clara que calce con el público de la tienda; si no hay ninguna, no la fuerces. Toma la estética, los colores y la vibra, NUNCA logos, personajes, nombres ni marcas de otros (Meta rechaza anuncios con marcas ajenas y es un riesgo legal). En basadoEn pon «Tendencia: <cuál y por qué ahora>».'
];

// Para la tanda de imágenes: carruseles, números dorados y formatos.
PEDIDOS_NUEVOS.push(
  'Carruseles (pedido del dueño, 6-dic-2026: «que piense las fotos y los formatos, que también haga carruseles»): cuando carrusel.tocaHoy sea true, una de tus 3 ideas es un carrusel de 3 láminas que cuentan una historia en orden: 1) gancho (la escena y una frase que pique), 2) el beneficio con el dato (un número fuerte), 3) el cierre con el precio $68.990 y envío gratis. Las 3 con la misma persona, luz, colores y estilo de letra, como hechas por un diseñador, en 4:5 o 1:1. Ese día la tanda queda así: el carrusel (3 imágenes) + una idea con 2 versiones + una idea con 1 versión = 6 imágenes, igual que siempre. En el POST pon en esa idea "carrusel": true, las láminas en orden en "imagenes" y en cada imagen su "textoEnImagen". Si carrusel.tocaHoy es false, no hagas carrusel.',
  'Números dorados (pedido del dueño, 6-dic-2026, «que no abuse y que sea asertivo y coherente»): cuando una imagen lleve una cifra fuerte (precio $68.990, 20 días de batería, $0 al mes, 6 meses de garantía, 2 correas), puedes ponerla en dorado metálico (#D4AF37, con brillo sutil y sombra oscura para que se lea), grande, y el resto del texto en blanco. Como mucho 2 de las 6 imágenes por tanda y una sola cifra dorada por imagen; nunca todo el texto dorado ni en fotos donde no calce (por ejemplo, de noche con luces doradas). Piensa como diseñador: una sola cosa grande, márgenes amplios, el texto sin tapar la banda, que es la protagonista. Si la usas, en "tipografia" agrega «+ cifra dorada».',
  'Escenarios creativos que mandó el dueño (6-dic-2026: «que sea creativo en los anuncios»): 1) ciudad de noche estilo Miami: rascacielos con neón azul y morado, calle de noche, autos, la persona con la banda tapándose del flash o levantando la mano; 2) concierto: escenario con pantallas rojas y naranjas, láseres verdes y humo, el público con las manos y los celulares arriba y en primer plano una muñeca en alto con la DEUS Band; 3) casino de noche: luces rojas y doradas, dados, cartas y un 777 en pantallas, con un texto como «MEJORA TU SUERTE Y TU SALUD»; 4) la banda sola flotando y girando en cámara lenta sobre un fondo desenfocado (una bodega, un gimnasio vacío), mostrando la perforación y el grabado DEUSBAND. Usa como mucho 1 de estos por tanda, junto a tus ideas de siempre, y fíjate en las calificaciones para saber cuál repetir. Toma solo el ambiente: nunca logos de discotecas, casinos, artistas ni edificios conocidos, ni caras de famosos. Con el casino, cuidado: que no parezca un anuncio de apuestas (sin fichas apostadas, sin dinero, sin «gana plata»), porque Meta restringe los anuncios de juegos de azar; la «suerte» es solo un guiño. En basadoEn pon «Escenario del dueño: <cuál>».',
  'Formatos: piensa qué formato le sirve a cada idea, no los alternes por alternar: 4:5 para el feed (lo que más se ve en Instagram), 9:16 para historias y reels (deja libre el 15% de arriba y el 20% de abajo, donde Instagram pone sus botones), 1:1 si es para ambos y carrusel cuando la idea necesite más de una imagen para contarse. En "porque" di en media frase por qué elegiste ese formato.'
);

// Cómo hacer el video del día (para la tarea «Video del día DEUS»; va en
// paraElVideo() porque su prompt guardado solo se cambia desde su despachador).
const COMO_VIDEO = [
  'Si tocaHoy es false, termina ahí sin gastar nada (di la razon en una línea).',
  'Qué video: si hay pedidosDeVideo, haz el más antiguo (con su idea y sus imágenes, si trae) y en el POST pon "pedido": <su id>. Si no, elige tú 2 o 3 imágenes de imagenesSugeridas que cuenten una historia juntas: las mejor calificadas, con la banda bien puesta y de la misma escena o vibra. Bájalas (curl -sS -o) y míralas con Read antes de decidir. Mira también «recientes» para no repetir la escena ni los textos de los últimos días.',
  'La escena: deporte real donde se usa la banda, con gente de Chile: gimnasio (pesas, cuerda, remo, funcional), trekking en cerro o sendero, trote por la ciudad o la costa, bici. Cambia de escena cada día. El dueño mandó de referencia un anuncio de otro producto (un aromatizante de auto): toma SOLO su forma, nunca su contenido. Esa forma es: cámara en primera persona (POV) mostrando el producto en uso, tomas cortas de 2 a 3 segundos, texto que aparece palabra por palabra con la palabra clave más grande y el precio al final.',
  'Formatos de video para ir probando (cambia de un día a otro y mira cuál califica mejor el dueño en «recientes»): a) POV de deporte (el de arriba); b) la banda sola flotando y girando en 360° en cámara lenta, con fondo desenfocado (una bodega, un gimnasio vacío o una calle de noche), acercándose a la perforación y al grabado DEUSBAND del módulo, y al final cae dentro de su caja y la caja se cierra (idea del dueño, sacada de un anuncio de gorros: toma solo la forma); c) de noche: un concierto con láseres y la muñeca en alto, o una ciudad estilo Miami con neón. Nunca logos ni marcas ajenas, y nada de «edición limitada», fechas de lanzamiento ni cifras que no sean reales.',
  'Generación (Higgsfield): model "seedance_2_5", 9:16, 10 segundos, 720p, con audio ambiente y sin voz ni música con letra (generate_audio true). Cotiza con estimate_video_cost (unos 70 créditos) y no pases «quedan» del presupuesto. Importa con media_import_url las imágenes elegidas y la foto real de la banda de su color (https://deusbrand.cl/img/hero-bandas2/<negra|rosada|gris>-silicona-1200.webp) y pásalas como referencias (mode "omni_reference", role "image_references"); si una de las elegidas sirve de primer cuadro, ponla con role "start_image".',
  'El prompt (en inglés): 3 tomas de unos 3 segundos en la misma escena y con la misma persona, por ejemplo 1) POV looking down at the wrist with the band while ..., 2) medium shot in motion ..., 3) close-up of the wrist at rest ... . Describe la banda tal cual: "perforated silicone strap with round holes and a slim rectangular black module with the word DEUSBAND engraved on its lower edge; same proportions, no screen, no buttons", ajustada justo arriba del hueso de la muñeca. Termina con "No text, no captions, no subtitles, no logos, no watermark": los textos los montas tú después, bien escritos.',
  'Revisa el clip: bájalo y saca 6 cuadros (ffmpeg -i clip.mp4 -vf "fps=6/10,scale=360:-1,tile=3x2" -frames:v 1 cuadros.jpg) y míralos con Read. Si la banda se deforma, cambia de forma, desaparece o salen letras raras, rehazlo UNA vez (y suma esos créditos).',
  'El guion: 4 frases cortas en español de Chile, en MAYÚSCULAS y con tildes, de 2 a 4 palabras cada una: 1) gancho POV (por ejemplo «POV: TU PRIMER CERRO DEL AÑO»), 2) un beneficio en uso, 3) un dato fuerte (por ejemplo «20 DÍAS SIN CARGARLA» o «$0 AL MES»), y al final el cierre con el precio. Solo las promesas permitidas de la tienda. En cada frase marca en "clave" la palabra que va más grande. Las cifras salen en dorado solas (el script lo hace): no pongas más de una cifra por frase, para no abusar del dorado.',
  'Montar los textos: baja la letra y el script: curl -sS -o Michroma-Regular.ttf https://raw.githubusercontent.com/google/fonts/main/ofl/michroma/Michroma-Regular.ttf y curl -sS -o video-textos.js https://deusbrand.cl/admin/metricas/video-del-dia/video-textos.js . Escribe plan.json: {"entrada": "clip.mp4", "salida": "final.mp4", "fuentes": ".", "frases": [{"desde": 0, "hasta": 2.2, "texto": "POV: TU PRIMER CERRO DEL AÑO", "clave": "CERRO"}, ...], "cierre": {"desde": 7.6, "precio": "$68.990", "linea": "ENVÍO GRATIS · 2 CORREAS"}} (cada frase de unos 2 segundos, el cierre en los últimos 2,4) y corre node video-textos.js plan.json. Te deja final.mp4 y final-mosaico.jpg: mira el mosaico con Read (textos bien escritos, que se lean y que no tapen la banda) y corrige el plan si hace falta.',
  'Subir el video a Higgsfield para que tenga un link: media_upload (filename "final.mp4", content_type "video/mp4"), después curl -sS -X PUT -H "Content-Type: video/mp4" -H "If-None-Match: *" --data-binary @final.mp4 "<upload_url>" y media_confirm (type "video", media_id). Lo mismo con final-mosaico.jpg (content_type "image/jpeg", type "image"). Usa los "url" que te entrega (https://...cloudfront.net/...).',
  'Mándalo (un solo POST, JSON en UTF-8, la misma ruta de las tandas): curl -sS -X POST -H "Content-Type: application/json" --data-binary @video.json https://deusbrand.cl/admin/ideas-anuncios con {"video": {"titulo": "...", "porque": "<por qué este video, con el dato de las calificaciones o de los anuncios>", "escena": "trekking", "guion": ["POV: ...", "...", "...", "$68.990 · ENVÍO GRATIS"], "texto": "<texto principal para Meta, máx. 3 frases>", "titular": "<máx. 6 palabras>", "formato": "9:16", "duracion": 10, "creditos": <todo lo gastado, rehechos incluidos>, "modelo": "seedance_2_5", "url": "<url del video final>", "mosaico": "<url del mosaico>", "imagenes": ["<url de cada imagen que elegiste>"], "tipografia": "Michroma (estilo Eurostile Extended) + cifras doradas", "prompt": "<resumen en español de lo que pediste>"}}. Si era un pedido, agrega "pedido": <id>.',
  'Nunca crees, cambies ni publiques anuncios en Meta: el dueño elige qué sube. Si algo falla (Higgsfield sin créditos, el servidor no responde), no insistas más de 2 veces y termina con un resumen corto. Si salió bien, termina con una línea: el título, la escena y los créditos gastados.'
];

const publica = i => ({
  hash: i.hash, nombre: i.nombre, ancho: i.ancho, alto: i.alto, creada: i.creada,
  resultados: i.resultados || null,
  imagen: '/admin/metricas/imagenes-meta/' + i.hash + '/imagen'
});

// Las que más vendieron (o, si ninguna tiene compras, las de mejor CTR con
// gasto) más `n` del resto, empezando donde quedó la tanda anterior.
function elegirDeBiblioteca(imagenes, vuelta, n = POR_TANDA_BIBLIOTECA) {
  const todas = imagenes.filter(i => i && /^[0-9a-f]{32}$/.test(String(i.hash || '')));
  const conCompras = todas.filter(i => i.resultados && i.resultados.compras > 0)
    .sort((a, b) => b.resultados.compras - a.resultados.compras || (a.resultados.costoPorCompra || 0) - (b.resultados.costoPorCompra || 0));
  const mejores = (conCompras.length ? conCompras : todas.filter(i => i.resultados && i.resultados.gasto > 0 && i.resultados.ctr != null)
    .sort((a, b) => b.resultados.ctr - a.resultados.ctr)).slice(0, MAX_MEJORES);
  const resto = todas.filter(i => !mejores.includes(i));
  const k = Math.max(0, Math.min(n, resto.length));
  const desde = resto.length ? ((Math.max(0, Math.floor(vuelta) || 0) * k) % resto.length) : 0;
  const paraMirar = Array.from({ length: k }, (_, j) => resto[(desde + j) % resto.length]);
  return {
    total: todas.length,
    conResultados: todas.filter(i => i.resultados).length,
    vuelta,
    mejores: mejores.map(publica),
    paraMirar: paraMirar.map(publica),
    nota: 'resultados = lo que lograron en toda la vida de la cuenta los anuncios que usaron esa foto (conOtrasFotos: en cuántos de esos anuncios iba junto a otras fotos, así que los números son compartidos). Sin resultados = nunca tuvo gasto.'
  };
}

// Las fotos de la biblioteca de Meta para que la IA DEUS las MIRE (pedido del
// dueño, 6-dic-2026): las que más vendieron u otras, distintas cada vez. Las
// baja el servidor y van en base64 (los links de Meta vencen y la ruta del
// servidor pide clave). Con tope de peso para no pasarse del límite de la API.
const MAX_BYTES_FOTO_IA = 2.5 * 1024 * 1024, MAX_BYTES_FOTOS_IA = 6 * 1024 * 1024;
async function fotosMetaParaVer({ cuales, cantidad, biblioteca, bajar, vuelta = 0 }) {
  if (cuales !== 'meta_mas_vendieron' && cuales !== 'meta_otras') throw new ErrorIdeas('No sé cuáles fotos de Meta son «' + cuales + '».');
  const n = Math.max(1, Math.min(6, Math.floor(Number(cantidad) || 4)));
  const bib = await biblioteca();
  const sel = elegirDeBiblioteca((bib && bib.imagenes) || [], vuelta, n);
  const lista = (cuales === 'meta_mas_vendieron' ? sel.mejores : sel.paraMirar).slice(0, n);
  const bajadas = await Promise.all(lista.map(f => Promise.resolve().then(() => bajar(f.hash)).catch(() => null)));
  const out = [];
  let total = 0;
  lista.forEach((f, k) => {
    const b = bajadas[k];
    if (!b || !Buffer.isBuffer(b.datos) || !/^image\/(jpeg|png|webp|gif)$/.test(String(b.tipo || ''))) return;
    if (b.datos.length > MAX_BYTES_FOTO_IA || total + b.datos.length > MAX_BYTES_FOTOS_IA) return;
    total += b.datos.length;
    out.push({ base64: b.datos.toString('base64'), tipo: b.tipo, idea: 'Foto de Meta: ' + String(f.nombre || f.hash.slice(0, 8)).slice(0, 80), creada: f.creada, resultados: f.resultados || null });
  });
  return out;
}

module.exports = { crearIdeas, elegirDeBiblioteca, fotosMetaParaVer, ErrorIdeas, ARCHIVO, ESTRELLAS, POR_TANDA_BIBLIOTECA, FORMATOS, MAX_IDEAS, MAX_IMAGENES, topeSemanal, urlSegura };
