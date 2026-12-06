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

const ARCHIVO = 'ideas-anuncios.json';
const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TANDAS = 60;            // 3 al día: unos 20 días
const MAX_IDEAS = 6;
const MAX_IMAGENES = 4;           // por idea
const FORMATOS = ['1:1', '4:5', '9:16'];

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
    return { url, creditos: redondo(creditos), modelo: texto(im.modelo, 60) };
  });
  return {
    titulo,
    porque: texto(i.porque, 700),
    basadoEn: texto(i.basadoEn, 200),
    texto: texto(i.texto, 700),
    titular: texto(i.titular, 120),
    formato: FORMATOS.includes(i.formato) ? i.formato : '4:5',
    prompt: texto(i.prompt, 2500),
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

  // Créditos de Higgsfield gastados en los últimos 7 días y cuánto queda del tope.
  function presupuesto(t = ahora()) {
    const tope = topeSemanal();
    const gastado = redondo(st.tandas.filter(x => t - Date.parse(x.fecha) < SEMANA_MS).reduce((s, x) => s + (x.creditos || 0), 0));
    return { tope, gastadoSemana: gastado, quedan: redondo(Math.max(0, tope - gastado)) };
  }

  // Llega una tanda de la tarea programada.
  async function recibir(cuerpo) {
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
      ...(creditos > antes.quedan ? { pasoTope: true } : {})
    };
    st.tandas.unshift(tanda);
    st.tandas = st.tandas.slice(0, MAX_TANDAS);
    await guardar();
    const p = presupuesto(t);
    const nImg = ideas.reduce((s, i) => s + i.imagenes.length, 0);
    try {
      await novedad({
        tipo: 'anuncios',
        texto: 'Llegaron ' + ideas.length + ' ideas nuevas de anuncios' + (nImg ? ' con ' + nImg + ' imágenes de Higgsfield (' + creditos + ' créditos; van ' + p.gastadoSemana + ' de ' + p.tope + ' en 7 días)' : '') +
          ': ' + ideas.map(i => '«' + i.titulo + '»').join(', ') + '. Están en el panel, en «🎨 Ideas de anuncios». Míralas con ideas_anuncios y dile al dueño cuál probarías primero y por qué.'
      });
    } catch (e) { /* sin IA */ }
    return { ok: true, id: tanda.id, ideas: ideas.length, imagenes: nImg, creditos, presupuesto: p, ...(tanda.pasoTope ? { aviso: 'Esta tanda pasó el tope semanal.' } : {}) };
  }

  // Para la tarea programada: cuánto queda y qué ideas ya se dieron (para no repetirlas).
  async function paraLaTarea() {
    await cargar();
    return {
      presupuesto: presupuesto(),
      porTanda: { ideas: 3, versiones: 2, formatos: FORMATOS },
      recientes: st.tandas.slice(0, 12).map(x => ({ fecha: x.fecha, ideas: x.ideas.map(i => i.titulo) }))
    };
  }

  // Para el panel: las tandas completas, la más nueva primero.
  async function estado(n = 30) {
    await cargar();
    return { presupuesto: presupuesto(), tandas: st.tandas.slice(0, n) };
  }

  // Para la IA DEUS: las últimas tandas, sin los prompts largos.
  async function paraLaIA(n = 3) {
    await cargar();
    return {
      presupuesto: presupuesto(),
      tandas: st.tandas.slice(0, n).map(x => ({
        fecha: x.fecha, anunciosMirados: x.anuncios, analisis: x.analisis, creditos: x.creditos,
        ideas: x.ideas.map(i => ({ titulo: i.titulo, porque: i.porque, basadoEn: i.basadoEn, texto: i.texto, titular: i.titular, formato: i.formato, imagenes: i.imagenes.length }))
      }))
    };
  }

  return { recibir, paraLaTarea, estado, paraLaIA };
}

module.exports = { crearIdeas, ErrorIdeas, ARCHIVO, FORMATOS, MAX_IDEAS, MAX_IMAGENES, topeSemanal, urlSegura };
