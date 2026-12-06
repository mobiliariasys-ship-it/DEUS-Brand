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

const ARCHIVO = 'ideas-anuncios.json';
const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TANDAS = 60;            // 3 al día: unos 20 días
const MAX_IDEAS = 6;
const MAX_IMAGENES = 4;           // por idea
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
  const imagenes = (Array.isArray(i.imagenes) ? i.imagenes : []).slice(0, MAX_IMAGENES).map((im, k) => {
    const url = urlSegura(im && im.url);
    if (!url) throw new ErrorIdeas('La imagen ' + (k + 1) + ' de la idea ' + n + ' no trae un link https válido.');
    const creditos = Number(im.creditos);
    if (!Number.isFinite(creditos) || creditos < 0 || creditos > 100) throw new ErrorIdeas('La imagen ' + (k + 1) + ' de la idea ' + n + ' no dice cuántos créditos costó.');
    const posicion = texto(im.posicion, 80);
    return { url, creditos: redondo(creditos), modelo: texto(im.modelo, 60), ...(posicion ? { posicion } : {}) };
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
    imagenes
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
    const gastado = redondo(st.tandas.filter(x => t - Date.parse(x.fecha) < SEMANA_MS).reduce((s, x) => s + (x.creditos || 0), 0));
    return { tope, gastadoSemana: gastado, quedan: redondo(Math.max(0, tope - gastado)) };
  }

  // Llega una tanda de la tarea programada.
  const recibir = cuerpo => enSerie(() => recibirYa(cuerpo));
  async function recibirYa(cuerpo) {
    await cargar();
    const b = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
    const ideasIn = Array.isArray(b.ideas) ? b.ideas : [];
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
      im.calificacion = { gusta: b.gusta, estrellas: e, ...(et !== null && idea.textoEnImagen ? { texto: et } : {}), ...(nota ? { nota } : {}), fecha: new Date(ahora()).toISOString() };
    }
    await guardar();
    return { ok: true, calificacion: im.calificacion || null, resumen: resumen() };
  }

  const posicionDe = x => x.im.posicion || x.i.posicion || '';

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
      conTexto: grupo(cal.filter(x => x.i.textoEnImagen)),
      sinTexto: grupo(cal.filter(x => !x.i.textoEnImagen)),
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
      textoEnImagen: x.i.textoEnImagen || undefined, tipografia: x.i.tipografia || undefined,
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
    const pendientes = st.pedidos.filter(x => x.estado === 'pendiente');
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
  const pedidosPendientes = () => (st.pedidos || []).filter(x => x.estado === 'pendiente')
    .map(x => ({ id: x.id, fecha: x.fecha, descripcion: x.descripcion, posicion: x.posicion || undefined, formato: x.formato, cantidad: x.cantidad, porque: x.porque || undefined }));

  // Imágenes para que la IA DEUS las mire (con su calificación y la nota del
  // dueño): las de la última tanda, las que faltan por calificar, las mejores o
  // las peores calificadas. Hasta 6.
  async function imagenesParaVer(cuales = 'ultima_tanda', cantidad = 4) {
    await cargar();
    const n = Math.max(1, Math.min(6, Math.floor(Number(cantidad) || 4)));
    let lista = imagenes();
    if (cuales === 'ultima_tanda') lista = lista.filter(x => st.tandas[0] && x.t.id === st.tandas[0].id);
    else if (cuales === 'sin_calificar') lista = lista.filter(x => !x.im.calificacion);
    else if (cuales === 'mejor_calificadas') lista = lista.filter(x => x.im.calificacion && x.im.calificacion.estrellas >= 4).sort((a, b) => b.im.calificacion.estrellas - a.im.calificacion.estrellas);
    else if (cuales === 'peor_calificadas') lista = lista.filter(x => x.im.calificacion && x.im.calificacion.estrellas && x.im.calificacion.estrellas <= 3).sort((a, b) => a.im.calificacion.estrellas - b.im.calificacion.estrellas);
    else throw new ErrorIdeas('No sé cuáles imágenes son «' + cuales + '».');
    return lista.slice(0, n).map(x => ({
      url: x.im.url, idea: x.i.titulo, formato: x.i.formato, posicion: posicionDe(x) || undefined, prompt: String(x.i.prompt || '').slice(0, 400),
      textoEnImagen: x.i.textoEnImagen || undefined, tipografia: x.i.tipografia || undefined,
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
    return { presupuesto: presupuesto(), tandas: st.tandas.slice(0, n), calificaciones: resumen(), estrellas: ESTRELLAS };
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
          calificaciones: i.imagenes.filter(im => im.calificacion).map(im => ({ estrellas: im.calificacion.estrellas, gusta: im.calificacion.gusta, ...(im.calificacion.texto ? { texto: im.calificacion.texto } : {}), ...(im.calificacion.nota ? { nota: im.calificacion.nota } : {}) }))
        }))
      })),
      calificaciones: paraAprender(false),
      pedidosDeImagenes: { pendientes: pedidosPendientes(), hechosRecientes: (st.pedidos || []).filter(x => x.estado === 'hecho').slice(-5).map(x => ({ id: x.id, descripcion: x.descripcion, tanda: x.tanda })) }
    };
  }

  return { recibir, calificar, pedirImagenes, imagenesParaVer, paraLaTarea, paraLaBiblioteca, estado, paraLaIA };
}

// ── Biblioteca de Meta (pedido del dueño, 6-dic-2026) ──
const POR_TANDA_BIBLIOTECA = 8;
const MAX_PEDIDOS_PENDIENTES = 6;
const MAX_MEJORES = 4;
const PEDIDOS_NUEVOS = [
  'Biblioteca de Meta (6-dic-2026): además de los anuncios con gasto, mira las fotos guardadas en la cuenta de Meta, de campañas activas y pasadas: curl -sS https://deusbrand.cl/admin/metricas/imagenes-meta → «mejores» (las que más vendieron en toda la historia de la cuenta, con sus números) y «paraMirar» (una parte distinta en cada tanda, hasta pasar por todas). Baja cada una con curl -sS -o <archivo> https://deusbrand.cl<imagen> y mírala con Read.',
  'Saca al menos 1 de las 3 ideas de la biblioteca (por ejemplo, reaprovechar una foto vieja que vendió, o un ángulo que se usó antes y se dejó de lado) y en basadoEn pon «Biblioteca Meta: <nombre o fecha de la foto>». En el POST agrega "bibliotecaMirada": <cuántas fotos de la biblioteca miraste>.',
  'Calificaciones del dueño: lee calificaciones.comoUsarlas antes de escribir los prompts (la posición de la banda en la muñeca es lo que más mira).',
  'Pedidos de imágenes (pedidosDeImagenes): los pidió el dueño a través de la IA DEUS. Hazlos PRIMERO en esta tanda, cada uno como una de tus ideas, con la descripción, posición, formato y cantidad que dice (cuentan dentro de las 6 imágenes; si no caben todos, los más antiguos primero y el resto queda para la tanda siguiente). En el POST pon en esa idea "pedido": <id del pedido>.',
  'Textos y letras (pedido del dueño, 6-dic-2026): en al menos 2 de las 6 imágenes pon un texto corto y llamativo escrito en la imagen (2 a 5 palabras, en español, en MAYÚSCULAS, bien escrito y con tildes), con letra estilo Eurostile Bold Extended: ancha, gruesa, geométrica y de esquinas cuadradas (en el prompt descríbela así, además del nombre). Puedes probar otras letras llamativas en alguna, pero la principal es esa. Textos nuevos, no los mismos de siempre: un beneficio concreto, una pregunta que pique o un dato fuerte. Revisa que el texto salga bien escrito; si sale con errores, rehazla una vez o cambia esa imagen por una sin texto. En el POST pon en esa idea "textoEnImagen" (el texto tal cual) y "tipografia" (la letra).',
  'Tipografía de tus fotos de Meta: al mirar la biblioteca y los anuncios con gasto, fíjate en las fotos que llevan texto: qué letra usan (estilo, grosor, ancho), mayúsculas o no, color, dónde va y cuánto texto, y cómo vendieron esas comparadas con las sin texto. Escríbelo en el POST en "tipografias" (en pocas líneas, con los números) y úsalo en tus prompts.',
  'Referencia de letra y orden que le gusta al dueño (6-dic-2026): un anuncio de autos con titular de 2 líneas en letra ancha y gruesa tipo Eurostile Extended (una línea fina arriba y otra gruesa abajo), un subtítulo en mayúsculas muy espaciadas dentro de un marco, fondo de noche con luces en movimiento y reflejos, el precio grande y un sello con un beneficio. Úsalo como guía de orden y estilo (sin copiar su marca); si pones un precio «antes» tachado, que sea un precio real que la tienda haya cobrado.',
  'Tendencias nuevas (pedido del dueño, 6-dic-2026): estate atento a lo que está empezando a sonar AHORA (lanzamientos de juegos, películas y series, eventos de tecnología, deportes, música, memes y estéticas que están subiendo en Instagram y TikTok, fechas comerciales) y súbete a la ola mientras sube, no cuando ya pasó. Busca en internet qué es tendencia esta semana antes de elegir. El estilo GTA 6 fue solo un ejemplo del dueño de cómo aprovechar una ola: ya salió y su boom pasó, así que no lo repitas ni lo uses de plantilla. Como mucho 1 idea de tendencia por tanda, y solo si hay una clara que calce con el público de la tienda; si no hay ninguna, no la fuerces. Toma la estética, los colores y la vibra, NUNCA logos, personajes, nombres ni marcas de otros (Meta rechaza anuncios con marcas ajenas y es un riesgo legal). En basadoEn pon «Tendencia: <cuál y por qué ahora>».'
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
