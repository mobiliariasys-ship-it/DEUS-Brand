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
//
// Mapa de clics y scroll (pedido del dueño, 4-dic-2026: "que la IA estudie mis
// movimientos de clics y de scroll para ver dónde más paso en el celular y en el
// escritorio, me recomiende cómo reestructurar y te envíe la información a ti
// para optimizar el diseño del dashboard"). Cada día trae además `m`, con cuentas
// por grupo: qué control se toca (sección>función), clics que no hacen nada,
// clics repetidos de frustración, en qué tercio de la pantalla, pantallas
// bajadas y vueltas (bajar y volver a subir buscando algo), hasta dónde llega
// cada visita, cuánto tarda el primer clic, qué secciones pasa de largo, a
// cuáles llega scrolleando y de cuál pasa a cuál. Lo leen la IA DEUS (en
// ver_numeros) y Claude Code (GET /admin/metricas/panel, solo lectura).

const CLAVE = 'uso-panel.json';
const DISPOSITIVOS = ['movil', 'pc'];
const MAX_DIAS = 21;
const MAX_SECCIONES = 40;
const CAMPOS = ['n', 'a', 'c', 'v'];
const TOPE = { n: 500, a: 500, c: 5000, v: 86400 };
const ID_OK = /^[a-z0-9-]{1,30}$/;
const DIA_OK = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86400000;
// Grupos del mapa: qué claves valen y el techo de cada número.
const MAPA = {
  el: { clave: /^[a-z0-9-]{1,30}>[#\w$:-]{1,60}$/i, tope: 5000 },
  muerto: { clave: ID_OK, tope: 5000 },
  rabia: { clave: ID_OK, tope: 1000 },
  tercio: { clave: /^(?:arriba|medio|abajo)$/, tope: 50000 },
  pasa: { clave: ID_OK, tope: 5000 },
  llega: { clave: ID_OK, tope: 5000 },
  ruta: { clave: /^[a-z0-9-]{1,30}>[a-z0-9-]{1,30}$/, tope: 2000 },
  scroll: { clave: /^(?:pant10|vueltas)$/, tope: 1000000 },
  prof: { clave: /^[0-9]$/, tope: 2000 },
  ses: { clave: /^(?:n|seg|clic1n|clic1seg|clic1pant10)$/, tope: 1000000 }
};
const MAX_CLAVES_GRUPO = 60;
const NOMBRE_OK = /^[\p{L}\p{N} .,&·()\/+-]{1,30}$/u;

function normalizarMapa(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  for (const [g, def] of Object.entries(MAPA)) {
    const o = m[g];
    if (!o || typeof o !== 'object') continue;
    const r = {};
    for (const k of Object.keys(o).filter(x => def.clave.test(x)).slice(0, MAX_CLAVES_GRUPO)) {
      const n = Math.floor(Number(o[k]));
      if (Number.isFinite(n) && n > 0) r[k] = Math.min(def.tope, n);
    }
    if (Object.keys(r).length) out[g] = r;
  }
  return out;
}
// Los nombres visibles de las secciones (los del menú): para que se lea «Pedidos» y no «sec-pedidos».
function normalizarNombres(n) {
  const out = {};
  if (!n || typeof n !== 'object') return out;
  for (const id of Object.keys(n).filter(x => ID_OK.test(x)).slice(0, MAX_SECCIONES)) {
    const t = String(n[id] == null ? '' : n[id]).replace(/\s+/g, ' ').trim().slice(0, 30);
    if (NOMBRE_OK.test(t)) out[id] = t;
  }
  return out;
}

// Lo que manda el panel → solo días, ids y números válidos (lo demás se bota).
function normalizar(dias) {
  const out = {};
  if (!dias || typeof dias !== 'object') return out;
  const fechas = Object.keys(dias).filter(d => DIA_OK.test(d)).sort().slice(-MAX_DIAS);
  for (const f of fechas) {
    const s = (dias[f] && dias[f].s && typeof dias[f].s === 'object') ? dias[f].s : {};
    if (!dias[f] || typeof dias[f] !== 'object') continue;
    const dia = {};
    for (const id of Object.keys(s).filter(x => ID_OK.test(x)).slice(0, MAX_SECCIONES)) {
      const v = {};
      for (const k of CAMPOS) {
        const n = Math.floor(Number(s[id] && s[id][k]));
        if (Number.isFinite(n) && n > 0) v[k] = Math.min(TOPE[k], n);
      }
      if (Object.keys(v).length) dia[id] = v;
    }
    const m = normalizarMapa(dias[f].m);
    if (Object.keys(dia).length || Object.keys(m).length) out[f] = Object.keys(m).length ? { s: dia, m } : { s: dia };
  }
  return out;
}

// Puntaje de uso: saltar a una sección pesa más que pasar por ella.
const puntaje = t => (t.n || 0) * 3 + (t.a || 0) * 2 + (t.c || 0) + (t.v || 0) / 30;

const r1 = x => Math.round(x * 10) / 10;
const pct = (x, t) => (t ? Math.round(x / t * 100) + '%' : null);

// El mapa de clics y scroll de un aparato, sumado en el período.
function resumirMapa(dias, desde, nombres) {
  const tot = {};
  for (const [f, d] of Object.entries(dias || {})) {
    if (f < desde || !d || !d.m) continue;
    for (const [g, o] of Object.entries(d.m)) {
      const t = tot[g] || (tot[g] = {});
      for (const [k, v] of Object.entries(o || {})) t[k] = (t[k] || 0) + (Number(v) || 0);
    }
  }
  if (!Object.keys(tot).length) return null;
  const nom = id => (nombres && nombres[id]) || id;
  const top = (o, n, fmt) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(fmt);
  const ses = tot.ses || {}, sc = tot.scroll || {}, ter = tot.tercio || {}, prof = tot.prof || {};
  const n = ses.n || 0;
  const clics = (ter.arriba || 0) + (ter.medio || 0) + (ter.abajo || 0);
  const visitas = Object.values(prof).reduce((a, b) => a + b, 0);
  const tramo = (a, b) => { let x = 0; for (let i = a; i < b; i++) x += prof[String(i)] || 0; return x; };
  return {
    sesiones: n,
    minutosPorSesion: n ? r1((ses.seg || 0) / 60 / n) : null,
    segundosHastaElPrimerClic: ses.clic1n ? Math.round((ses.clic1seg || 0) / ses.clic1n) : null,
    pantallasQueBajaAntesDelPrimerClic: ses.clic1n ? r1((ses.clic1pant10 || 0) / 10 / ses.clic1n) : null,
    pantallasQueBajaPorSesion: n ? r1((sc.pant10 || 0) / 10 / n) : null,
    vueltasBuscandoPorSesion: n ? r1((sc.vueltas || 0) / n) : null,
    hastaDondeLlega: visitas ? { 'menos del 40% de la página': pct(tramo(0, 4), visitas), 'del 40 al 70%': pct(tramo(4, 7), visitas), 'más del 70%': pct(tramo(7, 10), visitas) } : null,
    clicsPorZonaDeLaPantalla: clics ? { arriba: pct(ter.arriba || 0, clics), medio: pct(ter.medio || 0, clics), abajo: pct(ter.abajo || 0, clics) } : null,
    controlesQueMasToca: top(tot.el, 15, ([k, v]) => { const i = k.indexOf('>'); return { seccion: nom(k.slice(0, i)), control: k.slice(i + 1), clics: v }; }),
    clicsQueNoHacenNada: top(tot.muerto, 8, ([k, v]) => ({ seccion: nom(k), clics: v })),
    clicsRepetidosDeFrustracion: top(tot.rabia, 6, ([k, v]) => ({ seccion: nom(k), veces: v })),
    seccionesQuePasaDeLargo: top(tot.pasa, 8, ([k, v]) => ({ seccion: nom(k), veces: v })),
    seccionesALasQueLlegaScrolleando: top(tot.llega, 8, ([k, v]) => ({ seccion: nom(k), veces: v })),
    deUnaSeccionAOtra: top(tot.ruta, 12, ([k, v]) => { const [a, b] = k.split('>'); return { de: nom(a), a: nom(b), veces: v }; })
  };
}

// Lo que lee la IA: por aparato, cada sección con sus totales de los últimos
// 14 días, de la más usada a la menos, y cuántos días se abrió el panel.
function resumir(estado, ahoraMs) {
  const desde = new Date((ahoraMs || Date.now()) - 14 * DIA_MS).toISOString().slice(0, 10);
  const out = {
    nota: 'Cómo usa el dueño este panel, últimos 14 días, por aparato. En secciones: n = veces que saltó a la sección desde el menú o un atajo, a = veces que la abrió (plegadas), c = clics dentro, minutos = tiempo mirándola. En mapa (clics y scroll): controlesQueMasToca (sección y la función o id del botón), clicsPorZonaDeLaPantalla (tercio de arriba, medio o abajo), pantallasQueBaja y vueltasBuscando (bajar una pantalla o más y volver a subir: busca algo y no lo encuentra), hastaDondeLlega (cuánto de la página alcanza a ver en cada visita), segundosHastaElPrimerClic, seccionesQuePasaDeLargo (menos de 1,5 s en pantalla mientras scrollea: le estorban), seccionesALasQueLlegaScrolleando (sin usar el menú), deUnaSeccionAOtra (qué mira seguido de qué), clicsQueNoHacenNada (toca algo esperando que responda) y clicsRepetidosDeFrustracion. Con menos de 3 sesiones en un aparato, es poco para concluir.'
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
    const nombres = e.nombres || {};
    out[disp] = {
      actualizado: e.actualizado || null,
      diasConUso,
      secciones: Object.entries(tot)
        .sort((x, y) => puntaje(y[1]) - puntaje(x[1]))
        .map(([id, t]) => Object.assign({ id }, nombres[id] ? { nombre: nombres[id] } : {}, { n: t.n, a: t.a, c: t.c, minutos: Math.round(t.v / 6) / 10 }))
    };
    const mapa = resumirMapa(e.dias, desde, nombres);
    if (mapa) out[disp].mapa = mapa;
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
    async guardar(dispositivo, dias, nombres) {
      if (!DISPOSITIVOS.includes(dispositivo)) throw new Error('dispositivo debe ser movil o pc');
      const e = await cargar();
      const nom = normalizarNombres(nombres);
      e[dispositivo] = { actualizado: new Date(ahora()).toISOString(), dias: normalizar(dias) };
      if (Object.keys(nom).length) e[dispositivo].nombres = nom;
      await save(CLAVE, e);
      return { ok: true };
    },
    async resumen() {
      return resumir(await cargar(), ahora());
    }
  };
}

module.exports = { normalizar, normalizarMapa, normalizarNombres, resumir, resumirMapa, puntaje, servicio, CLAVE, MAPA };
