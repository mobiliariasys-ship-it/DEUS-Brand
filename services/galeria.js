// «De la pega a la Patagonia»: las fotos de la tienda que van justo debajo de las reseñas, en su propia sección
// (index.html, #llevala). El dueño las publica todas juntas desde el panel (admin.html → Reseñas → «Fotos en la web»;
// pedido suyo, 31-dic-2026: «un sistema para que pueda ponerlas todas a la vez»).
//
// No son reseñas: no llevan nombre, estrellas ni lugar de un cliente, solo un título y una frase cierta de la banda. Las
// hechas con IA quedan marcadas y la sección lo dice a la vista. Una foto de IA nunca va como si fuera de un comprador.
//
// Se guardan con persist.js: la lista en una clave y cada foto subida en la suya, como las reseñas. Las que ya vienen
// listas (services/datos/galeria-lista.json) son archivos de img/llevala/ y no pasan por la base.
const crypto = require('crypto');
const { leerFoto, ErrorResena } = require('./resenas');
const LISTAS = require('./datos/galeria-lista.json');

const CLAVE = 'galeria.json';
const claveFoto = id => `galeria-foto-${id}.json`;
const ID_OK = /^[a-f0-9]{12}$/;
const MAX_FOTOS = 40;
const MAX_CACHE = 24 * 1024 * 1024; // por peso, igual que las reseñas

const limpiar = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

function crearServicio({ load, save, listas = LISTAS, maxCache = MAX_CACHE }) {
  let fotos = [];
  const cache = new Map();
  let peso = 0;

  async function init() {
    const v = await load(CLAVE, null);
    fotos = v && Array.isArray(v.fotos) ? v.fotos : [];
  }
  // Se guarda la lista nueva y recién después se usa: si la base falla, la tienda sigue con la anterior.
  async function guardar(nueva) { await save(CLAVE, { fotos: nueva }); fotos = nueva; }

  const publica = f => ({ id: f.id, titulo: f.titulo, texto: f.texto, ia: !!f.ia, foto: f.src || `/galeria/foto/${f.id}` });
  const publicas = () => fotos.filter(f => f.visible).map(publica);
  // Las que vienen listas y todavía no se publican.
  const porPublicar = () => listas.filter(l => !fotos.some(f => f.clave === l.clave));
  const panel = () => ({ fotos: fotos.map(f => ({ ...publica(f), visible: !!f.visible })), listas: porPublicar(), max: MAX_FOTOS });

  function hayLugar(n) {
    if (fotos.length + n > MAX_FOTOS) throw new ErrorResena(`Caben hasta ${MAX_FOTOS} fotos. Borra algunas primero.`);
  }
  function nueva(d, extra) {
    const titulo = limpiar(d.titulo, 40);
    if (!titulo) throw new ErrorResena('A una foto le falta el título.');
    return { id: crypto.randomBytes(6).toString('hex'), titulo, texto: limpiar(d.texto, 80), ia: d.ia !== false, visible: true, ...extra, creada: new Date().toISOString() };
  }

  // Varias de las que vienen listas, de una sola vez: o entran todas o ninguna.
  async function publicarListas(pedidas) {
    if (!Array.isArray(pedidas) || !pedidas.length) throw new ErrorResena('Marca al menos una foto.');
    const disponibles = new Map(porPublicar().map(l => [l.clave, l])), van = [];
    for (const p of pedidas.slice(0, MAX_FOTOS)) {
      const l = disponibles.get(String(p && p.clave));
      if (!l) continue; // ya estaba publicada (dos toques seguidos) o no existe
      disponibles.delete(l.clave);
      van.push(nueva({ titulo: p.titulo == null ? l.titulo : p.titulo, texto: p.texto == null ? l.texto : p.texto, ia: l.ia }, { clave: l.clave, src: l.foto }));
    }
    hayLugar(van.length);
    if (van.length) await guardar([...fotos, ...van]);
    return van.map(publica);
  }

  // Una foto subida desde el celular. El panel manda varias, una tras otra.
  async function subir(d) {
    hayLugar(1);
    const x = d || {}, r = nueva(x, {}), f = leerFoto(x.foto);
    await save(claveFoto(r.id), { tipo: f.tipo, datos: f.buf.toString('base64') });
    await guardar([...fotos, r]);
    recordar(r.id, f);
    return publica(r);
  }

  async function cambiar(id, d) {
    const x = d || {}, f = fotos.find(y => y.id === id);
    if (!f) return null;
    const r = { ...f };
    if (x.titulo != null) { r.titulo = limpiar(x.titulo, 40); if (!r.titulo) throw new ErrorResena('Falta el título.'); }
    if (x.texto != null) r.texto = limpiar(x.texto, 80);
    if (x.visible != null) r.visible = !!x.visible;
    await guardar(fotos.map(y => (y.id === id ? r : y)));
    return { ...publica(r), visible: r.visible };
  }

  async function borrar(id) {
    const f = fotos.find(y => y.id === id);
    if (!f) return false;
    await guardar(fotos.filter(y => y.id !== id));
    if (!f.src) { olvidar(id); await save(claveFoto(id), null); } // persist.js no borra claves: se vacía
    return true;
  }

  function olvidar(id) { const f = cache.get(id); if (f) { cache.delete(id); peso -= f.buf.length; } }
  function recordar(id, f) {
    olvidar(id); cache.set(id, f); peso += f.buf.length;
    for (const k of cache.keys()) { if (peso <= maxCache || k === id) break; olvidar(k); }
  }
  // Las ocultas solo se entregan al panel.
  async function foto(id, { incluirOcultas = false } = {}) {
    if (!ID_OK.test(String(id || ''))) return null;
    const f = fotos.find(y => y.id === id);
    if (!f || f.src || (!f.visible && !incluirOcultas)) return null;
    if (cache.has(id)) return cache.get(id);
    const g = await load(claveFoto(id), null);
    if (!g || !g.datos) return null;
    const r = { tipo: g.tipo, buf: Buffer.from(g.datos, 'base64') };
    recordar(id, r);
    return r;
  }

  return { init, publicas, panel, publicarListas, subir, cambiar, borrar, foto };
}

const persist = require('./persist');
module.exports = { ...crearServicio({ load: persist.load, save: persist.save }), crearServicio, MAX_FOTOS };
