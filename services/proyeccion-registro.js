'use strict';
// Efectividad de la proyección con días reales (pedido del dueño, 23-dic-2026: «pon un % de
// efectividad del sistema a medida que vayan pasando los días»).
//
// La proyección de cada día se guarda en tres momentos: al empezar el día (antes de las 6),
// a mediodía (de 12 a 14) y a las 6 de la tarde (de 18 a 20). Al día siguiente se compara con
// lo que de verdad se vendió en la web. La toma la hace el servidor solo (cada 10 minutos
// revisa si toca), así no depende de que alguien abra el panel. Si el servidor estuvo caído
// toda una ventana, ese día queda sin esa toma: nunca se guarda una de la tarde como si fuera
// «al empezar el día», que es la que de verdad pone a prueba el pronóstico.
//
// Efectividad = 100% menos el error: cuánto se alejó lo proyectado de lo vendido, dividido por
// lo vendido (si proyectó 10 y se vendieron 8, erró 2 de 8: 75%). Se suma sobre los días, para
// que un día de 1 venta no pese lo mismo que uno de 12.
//
// Solo números del día: nada de clientes.

const ARCHIVO = 'proyecciones.json';
const DIAS_GUARDADOS = 180;
const TOMAS = [
  { clave: 'inicio', nombre: 'al empezar el día', desde: 0, hasta: 6 },
  { clave: 'mediodia', nombre: 'a mediodía', desde: 12, hasta: 14 },
  { clave: 'tarde', nombre: 'a las 6 de la tarde', desde: 18, hasta: 20 },
];
const CORTOS_DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const tomaDeLaHora = h => TOMAS.find(t => h >= t.desde && h < t.hasta) || null;
const efe = (err, base) => (base > 0 ? Math.max(0, 1 - err / base) : null);
const r3 = x => (x == null ? null : Math.round(x * 1000) / 1000);
const fechaCorta = f => { const d = new Date(f + 'T12:00:00Z'); return CORTOS_DIA[d.getUTCDay()] + ' ' + d.getUTCDate() + '-' + MESES[d.getUTCMonth()]; };

/**
 * @param registro { dias: { 'AAAA-MM-DD': { inicio?, mediodia?, tarde? } } } (lo guardado)
 * @param reales   [{ fecha, pedidos }] lo vendido en la web cada día
 * @param hoy      'AAAA-MM-DD': hoy no se cuenta (el día no terminó)
 */
function efectividad(registro, reales, { hoy } = {}) {
  const real = {};
  for (const d of reales || []) if (d && d.fecha) real[d.fecha] = Number(d.pedidos) || 0;
  const reg = (registro && registro.dias) || {};
  const fechas = Object.keys(reg).filter(f => f in real && (!hoy || f < hoy)).sort();
  const porToma = {};
  for (const t of TOMAS) {
    let err = 0, base = 0, n = 0, dentro = 0;
    for (const f of fechas) {
      const x = reg[f][t.clave];
      if (!x) continue;
      const v = real[f];
      err += Math.abs(v - x.exacto); base += Math.max(v, 1); n++;
      if (v >= x.min && v <= x.max) dentro++;
    }
    porToma[t.clave] = { nombre: t.nombre, dias: n, efectividad: n ? r3(efe(err, base)) : null, dentroDelRango: dentro };
  }
  // La cifra principal es la de lo proyectado al empezar el día (el pronóstico de verdad); si
  // esa toma no está ningún día, la primera que haya.
  const principal = TOMAS.map(t => t.clave).find(k => porToma[k].dias) || null;
  // Cómo se va moviendo la efectividad a medida que se suman días.
  const evolucion = [];
  let err = 0, base = 0;
  for (const f of fechas) {
    const x = principal && reg[f][principal];
    if (!x) continue;
    err += Math.abs(real[f] - x.exacto); base += Math.max(real[f], 1);
    evolucion.push({ fecha: f, efectividad: r3(efe(err, base)) });
  }
  // Los últimos 14 días, del más nuevo al más viejo, con cada toma.
  const ultimos = fechas.slice(-14).reverse().map(f => {
    const v = real[f], o = { fecha: f, nombre: fechaCorta(f), real: v };
    for (const t of TOMAS) {
      const x = reg[f][t.clave];
      if (x) o[t.clave] = { proyectado: x.exacto, min: x.min, max: x.max, efectividad: r3(efe(Math.abs(v - x.exacto), Math.max(v, 1))) };
    }
    return o;
  });
  // Lo que ya se guardó hoy: el día no terminó, se compara mañana (y deja ver que el registro anda).
  const deHoy = hoy && reg[hoy] ? TOMAS.filter(t => reg[hoy][t.clave]).map(t => {
    const x = reg[hoy][t.clave];
    return { toma: t.clave, nombre: t.nombre, proyectado: x.exacto, min: x.min, max: x.max };
  }) : [];
  return {
    efectividad: principal ? porToma[principal].efectividad : null,
    dias: principal ? porToma[principal].dias : 0,
    dentroDelRango: principal ? porToma[principal].dentroDelRango : 0,
    toma: principal, nombreToma: principal ? porToma[principal].nombre : null,
    desde: fechas.length ? fechas[0] : null,
    porToma, evolucion, ultimos, hoy: deHoy,
  };
}

function servicio({ load, save }) {
  let cache = null;
  async function leer() {
    if (!cache) {
      const r = await load(ARCHIVO, null);
      cache = r && typeof r === 'object' && r.dias && typeof r.dias === 'object' ? r : { dias: {} };
    }
    return cache;
  }
  // ¿Toca guardar la toma de esta hora y todavía no está?
  async function falta(fecha, hora) {
    const t = tomaDeLaHora(hora);
    if (!t) return false;
    const reg = await leer();
    return !(reg.dias[fecha] && reg.dias[fecha][t.clave]);
  }
  // Guarda la proyección `r` (lo que devuelve proyeccion.calcular) si es hora de una toma y
  // esa toma de ese día no está. Devuelve true si guardó.
  async function anotar(r) {
    if (!r || !r.ok || !r.fecha || !r.hoy || !r.hoy.ventas) return false;
    const t = tomaDeLaHora(Number(r.hora));
    if (!t) return false;
    const reg = await leer();
    const d = reg.dias[r.fecha] = reg.dias[r.fecha] || {};
    if (d[t.clave]) return false;
    const v = r.hoy.ventas;
    d[t.clave] = { hora: r.hora, exacto: v.exacto, probable: v.probable, min: v.min, max: v.max, llevaba: r.hoy.llevas ? r.hoy.llevas.ventas : 0 };
    // Las piezas para aprender de sus errores (lo esperado para el día sin su corrección y el ritmo).
    const pz = r.hoy.piezas;
    if (pz) for (const k of ['previa', 'correccion', 'av', 'resto', 'ritmo']) if (Number.isFinite(Number(pz[k]))) d[t.clave][k] = Number(pz[k]);
    const fechas = Object.keys(reg.dias).sort();
    while (fechas.length > DIAS_GUARDADOS) delete reg.dias[fechas.shift()];
    await save(ARCHIVO, reg);
    return true;
  }
  return { leer, falta, anotar };
}

// Lo que el modelo usa para aprender de sus errores (services/proyeccion.js), de cada día
// terminado: lo que esperaba para el día al empezarlo, sin su propia corrección (si la toma es
// de antes de este cambio, lo que proyectó), y las piezas del ritmo de mediodía y de las 6.
function paraAprender(registro, reales, { hoy } = {}) {
  const real = new Map((Array.isArray(reales) ? reales : []).filter(d => d && d.fecha).map(d => [d.fecha, Number(d.pedidos) || 0]));
  const dias = registro && registro.dias ? registro.dias : {};
  const nivel = [], ritmo = [];
  for (const fecha of Object.keys(dias).sort()) {
    if (fecha === hoy || !real.has(fecha)) continue;
    const g = dias[fecha], r = real.get(fecha), ini = g.inicio;
    if (ini) {
      const base = ini.previa != null ? ini.previa / (ini.correccion || 1) : ini.exacto;
      if (base > 0) nivel.push({ fecha, real: r, base: Math.round(base * 1000) / 1000 });
    }
    for (const t of ['mediodia', 'tarde']) {
      const x = g[t];
      if (x && x.resto != null && x.ritmo != null && x.av != null) ritmo.push({ fecha, toma: t, real: r, llevaba: x.llevaba || 0, resto: x.resto, ritmo: x.ritmo, av: x.av });
    }
  }
  return { nivel, ritmo };
}

module.exports = { servicio, efectividad, paraAprender, tomaDeLaHora, TOMAS, ARCHIVO, DIAS_GUARDADOS };
