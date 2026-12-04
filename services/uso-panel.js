'use strict';
// Cómo usa el dueño su panel (pedido del dueño, 4-dic-2026: "que se vaya
// modificando sola según cómo me muevo, lo que más ocupo y más clickeo").
//
// El panel (admin.html) cuenta en cada aparato, por día y por sección: saltos
// desde el menú (n), aperturas de secciones plegadas (a), clics dentro (c) y
// segundos mirándola (v). Con eso se adapta solo (atajos, secciones que parten
// abiertas, orden del menú en el celular) y manda el resumen acá para que la
// IA DEUS lo lea y proponga mejoras del panel.
//
// Solo viajan ids de sección y cuentas: nada de textos, clientes ni montos.

const CLAVE = 'uso-panel.json';
const DISPOSITIVOS = ['movil', 'pc'];
const MAX_DIAS = 21;
const MAX_SECCIONES = 40;
const CAMPOS = ['n', 'a', 'c', 'v'];
const TOPE = { n: 500, a: 500, c: 5000, v: 86400 };
const ID_OK = /^[a-z0-9-]{1,30}$/;
const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86400000;

// Lo que manda el panel → solo días, ids y números válidos (lo demás se bota).
function normalizar(dias) {
  const out = {};
  if (!dias || typeof dias !== 'object') return out;
  const fechas = Object.keys(dias).filter(d => DIA_OK.test(d)).sort().slice(-MAX_DIAS);
  for (const f of fechas) {
    const s = dias[f] && dias[f].s;
    if (!s || typeof s !== 'object') continue;
    const dia = {};
    for (const id of Object.keys(s).filter(x => ID_OK.test(x)).slice(0, MAX_SECCIONES)) {
      const v = {};
      for (const k of CAMPOS) {
        const n = Math.floor(Number(s[id] && s[id][k]));
        if (Number.isFinite(n) && n > 0) v[k] = Math.min(TOPE[k], n);
      }
      if (Object.keys(v).length) dia[id] = v;
    }
    if (Object.keys(dia).length) out[f] = { s: dia };
  }
  return out;
}

// Puntaje de uso: saltar a una sección pesa más que pasar por ella.
const puntaje = t => (t.n || 0) * 3 + (t.a || 0) * 2 + (t.c || 0) + (t.v || 0) / 30;

// Lo que lee la IA: por aparato, cada sección con sus totales de los últimos
// 14 días, de la más usada a la menos, y cuántos días se abrió el panel.
function resumir(estado, ahoraMs) {
  const desde = new Date((ahoraMs || Date.now()) - 14 * DIA_MS).toISOString().slice(0, 10);
  const out = {
    nota: 'Cómo usa el dueño este panel, últimos 14 días, por aparato. n = veces que saltó a la sección desde el menú o un atajo, a = veces que la abrió (plegadas), c = clics dentro, minutos = tiempo mirándola. Sirve para proponer mejoras del panel: qué subir, qué sobra, qué le cuesta encontrar.'
  };
  for (const disp of DISPOSITIVOS) {
    const e = estado && estado[disp];
    if (!e || !e.dias) continue;
    const tot = {};
    let diasConUso = 0;
    for (const [f, d] of Object.entries(e.dias)) {
      if (f < desde) continue;
      diasConUso++;
      for (const [id, v] of Object.entries(d.s || {})) {
        const t = tot[id] || (tot[id] = { n: 0, a: 0, c: 0, v: 0 });
        for (const k of CAMPOS) t[k] += v[k] || 0;
      }
    }
    if (!diasConUso) continue;
    out[disp] = {
      actualizado: e.actualizado || null,
      diasConUso,
      secciones: Object.entries(tot)
        .sort((x, y) => puntaje(y[1]) - puntaje(x[1]))
        .map(([id, t]) => ({ id, n: t.n, a: t.a, c: t.c, minutos: Math.round(t.v / 6) / 10 }))
    };
  }
  return out;
}

function servicio({ load, save, ahora = () => Date.now() } = {}) {
  let estado = null;
  async function cargar() {
    if (!estado) estado = (await load(CLAVE, null)) || {};
    return estado;
  }
  return {
    async guardar(dispositivo, dias) {
      if (!DISPOSITIVOS.includes(dispositivo)) throw new Error('dispositivo debe ser movil o pc');
      const e = await cargar();
      e[dispositivo] = { actualizado: new Date(ahora()).toISOString(), dias: normalizar(dias) };
      await save(CLAVE, e);
      return { ok: true };
    },
    async resumen() {
      return resumir(await cargar(), ahora());
    }
  };
}

module.exports = { normalizar, resumir, puntaje, servicio, CLAVE };
