'use strict';
// Cuándo llega un envío de Starken (pedido del dueño, 12-dic-2026: «que le diga
// una actualización breve del estado… y en cuánto llegará según los tiempos de
// envío del promedio según la zona, sabiendo que salen desde Calera de Tango
// hacia todo Chile: mientras más lejos más se demora, pero no necesariamente»).
//
// El plazo de la zona sale de, en este orden:
// 1. Lo que de verdad demoraron los envíos ya entregados a esa comuna (o, si
//    hay pocos, a esa región). Se mide desde la emisión hasta el día en que el
//    estado se vio «Entregado», y solo cuenta si la lectura anterior (sin
//    entregar) fue a lo más 1 día hábil antes: si no, no se sabe el día.
//    Así sale que Antofagasta (en avión) puede llegar antes que un pueblo del Maule.
// 2. El plazo que promete la tienda por región (routes/shipping.js, el mismo
//    del checkout), saliendo de Calera de Tango (Región Metropolitana).
// Aparte va la «fecha normal de entrega» que Starken imprime en la etiqueta.
// Después manda el estado de la última lectura: en Destino ya está en la
// sucursal de su ciudad y en Reparto llega ese mismo día.
//
// Todo en fechas de Chile «AAAA-MM-DD» y días hábiles (lunes a viernes, sin
// los feriados de abajo).

const { CHILE } = require('./comunas-chile');

const DIA = 86400000;
const MIN_ENTREGAS = 4;      // envíos entregados para usar el promedio real de una zona
const MAX_HUECO = 1;         // días hábiles entre la lectura sin entregar y la entregada
// Una lectura que se puso al día: muchos «Entregado» de golpe y la mitad había salido hace más de una semana. No llegaron
// ese día, así que no se sabe cuánto demoraron. Pasó a fines de diciembre de 2026, al empezar a leerse el Historial: 177 de una
// vez, con 9 días hábiles de mediana, y el chat se los decía a los clientes como el plazo de su zona.
const DE_GOLPE = 12, DE_GOLPE_DIAS = 5;

// Plazo en días hábiles desde la emisión, por región (= routes/shipping.js;
// test/llegada-starken.test.js cuida que no se separen).
const PLAZO_REGION = {
  'metropolitana': [1, 2], 'valparaiso': [1, 2], 'ohiggins': [1, 2],
  'maule': [2, 3], 'nuble': [2, 3], 'biobio': [2, 3], 'la araucania': [2, 3], 'los rios': [2, 3], 'los lagos': [2, 3],
  'coquimbo': [2, 3], 'atacama': [2, 3], 'antofagasta': [2, 3],
  'tarapaca': [3, 4], 'arica y parinacota': [3, 4],
  'aysen': [3, 5], 'magallanes': [3, 5]
};
// Islas y pueblos aislados: suelen tardar más que la capital de su región
// (sin datos propios todavía, se suman 2 días hábiles a lo que diga la región).
const LEJOS = new Set(['isla de pascua', 'juan fernandez', 'cabo de hornos', 'antartica', 'tortel', 'cochrane',
  'o higgins', 'chile chico', 'lago verde', 'guaitecas', 'chaiten', 'futaleufu', 'palena', 'hualaihue',
  'ollague', 'colchane', 'general lagos', 'camarones', 'putre', 'porvenir', 'primavera', 'timaukel']);

// Feriados nacionales (no cuentan como días hábiles). Los fijos de cada año y
// los que cambian de fecha que ya se saben.
const FERIADOS_FIJOS = new Set(['01-01', '05-01', '05-21', '07-16', '08-15', '09-18', '09-19', '11-01', '12-08', '12-25']);
const FERIADOS = new Set(['2026-04-03', '2026-06-29', '2026-10-12', '2027-03-26']);

const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const claveRegion = r => String(r || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\s]/g, '').trim();

const utc = iso => Date.parse(iso + 'T00:00:00Z');
const isoDe = t => new Date(t).toISOString().slice(0, 10);
const esFecha = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
function esHabil(t) {
  const d = new Date(t), w = d.getUTCDay();
  if (w === 0 || w === 6) return false;
  const iso = isoDe(t);
  return !FERIADOS_FIJOS.has(iso.slice(5)) && !FERIADOS.has(iso);
}
/** n días hábiles después de «iso» (con n = 0, el mismo día si es hábil o el hábil siguiente). */
function sumarHabiles(iso, n) {
  let t = utc(iso);
  if (n <= 0) { while (!esHabil(t)) t += DIA; return isoDe(t); }
  let k = 0;
  while (k < n) { t += DIA; if (esHabil(t)) k++; }
  return isoDe(t);
}
/** Días hábiles después de «desde» hasta «hasta» inclusive (0 si es el mismo día o antes). */
function habilesEntre(desde, hasta) {
  let n = 0;
  for (let t = utc(desde) + DIA; t <= utc(hasta) && n < 400; t += DIA) if (esHabil(t)) n++;
  return n;
}

// Comuna (como viene en la etiqueta: «VIÑA DEL MAR», «Santiago Centro») → su región.
const COMUNAS = new Map();
for (const [region, comunas] of Object.entries(CHILE)) for (const c of comunas) COMUNAS.set(norm(c), { comuna: c, region });
const COMUNAS_LARGO = [...COMUNAS.keys()].sort((a, b) => b.length - a.length);
function zona(comuna) {
  const n = norm(comuna);
  if (!n) return null;
  if (COMUNAS.has(n)) return COMUNAS.get(n);
  const k = COMUNAS_LARGO.find(c => (' ' + n + ' ').includes(' ' + c + ' '));
  return k ? COMUNAS.get(k) : null;
}

const mediana = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const cuantil = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]; };

/**
 * Lo que demoraron de verdad los envíos ya entregados, por comuna y por región.
 * @param {Array} filas  las guardadas en services/envios-starken.js
 */
// Los entregados con su día conocido: la zona y los días hábiles desde que se emitió la etiqueta.
function medidas(filas) {
  const out = [];
  for (const f of Array.isArray(filas) ? filas : []) {
    if (!f || f.estado !== 'Entregado' || !esFecha(f.emision) || !esFecha(f.entregado) || !esFecha(f.sinEntregarVisto)) continue;
    if (f.entregado < f.emision || habilesEntre(f.sinEntregarVisto, f.entregado) > MAX_HUECO) continue;
    const z = zona(f.comuna);
    if (z) out.push({ z, d: Math.max(1, habilesEntre(f.emision, f.entregado)), dia: f.entregado });
  }
  const porDia = {};
  for (const x of out) (porDia[x.dia] = porDia[x.dia] || []).push(x.d);
  return out.filter(x => porDia[x.dia].length < DE_GOLPE || mediana(porDia[x.dia]) <= DE_GOLPE_DIAS);
}
/** Cuántos llegaron en 1, 2, 3 o más días hábiles, en Santiago y en regiones: para compararlo con lo que promete la tienda. Solo cuentas. */
function demoraReal(filas) {
  const m = medidas(filas), cuenta = xs => ({ entregas: xs.length, en1: xs.filter(d => d <= 1).length, en2: xs.filter(d => d <= 2).length, en3: xs.filter(d => d <= 3).length, mediana: xs.length ? mediana(xs) : null, maximo: xs.length ? Math.max(...xs) : null });
  const rm = m.filter(x => x.z.region === 'Metropolitana').map(x => x.d), reg = m.filter(x => x.z.region !== 'Metropolitana').map(x => x.d);
  return { santiago: cuenta(rm), regiones: cuenta(reg), todos: cuenta(rm.concat(reg)) };
}
function plazosReales(filas) {
  const porComuna = {}, porRegion = {};
  for (const { z, d } of medidas(filas)) {
    (porComuna[z.comuna] = porComuna[z.comuna] || []).push(d);
    (porRegion[z.region] = porRegion[z.region] || []).push(d);
  }
  const resumir = o => Object.fromEntries(Object.entries(o).map(([k, xs]) => [k, {
    entregas: xs.length, mediana: mediana(xs), desde: cuantil(xs, 0.25), hasta: cuantil(xs, 0.75), maximo: Math.max(...xs)
  }]));
  return { porComuna: resumir(porComuna), porRegion: resumir(porRegion) };
}

const textoPlazo = (a, b) => a === b ? a + ' día' + (a === 1 ? '' : 's') + ' hábil' + (a === 1 ? '' : 'es') : a + ' a ' + b + ' días hábiles';

/** El plazo de una zona: { desde, hasta, texto, fuente }. */
function plazoZona(z, reales) {
  const r = reales || { porComuna: {}, porRegion: {} };
  const deComuna = z && r.porComuna[z.comuna], deRegion = z && r.porRegion[z.region];
  const real = deComuna && deComuna.entregas >= MIN_ENTREGAS ? ['comuna', z.comuna, deComuna]
    : deRegion && deRegion.entregas >= MIN_ENTREGAS ? ['region', z.region, deRegion] : null;
  if (real) {
    const [, nombre, s] = real;
    return { desde: s.desde, hasta: Math.max(s.desde, s.hasta), texto: textoPlazo(s.desde, Math.max(s.desde, s.hasta)),
      fuente: 'lo que demoraron de verdad ' + s.entregas + ' envíos ya entregados a ' + nombre + ' (la mitad llegó en ' + String(s.mediana).replace('.', ',') + ' días hábiles o menos)' };
  }
  const base = z && PLAZO_REGION[claveRegion(z.region)];
  if (!base) return { desde: 1, hasta: 3, texto: textoPlazo(1, 3), fuente: 'plazo general de Starken desde Calera de Tango (no sé la comuna de destino)' };
  const extra = LEJOS.has(norm(z.comuna)) ? 2 : 0;
  return { desde: base[0] + extra, hasta: base[1] + extra, texto: textoPlazo(base[0] + extra, base[1] + extra),
    fuente: 'plazo normal de Starken desde Calera de Tango a ' + (z.region === 'Metropolitana' ? 'la Región Metropolitana' : 'la región de ' + z.region) + (extra ? ' (+2 días: ' + z.comuna + ' es un lugar aislado)' : '') +
      '; todavía no hay suficientes entregas medidas a esa zona' };
}

const SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function diaTexto(iso, hoy) {
  if (iso === hoy) return 'hoy';
  if (iso === isoDe(utc(hoy) + DIA)) return 'mañana';
  const d = new Date(utc(iso));
  return SEMANA[d.getUTCDay()] + ' ' + d.getUTCDate() + '-' + MESES[d.getUTCMonth()];
}
// «hoy», «mañana» o «el lun 14-dic».
const elDia = (iso, hoy) => { const t = diaTexto(iso, hoy); return t === 'hoy' || t === 'mañana' ? t : 'el ' + t; };
const maxIso = (a, b) => (a > b ? a : b);

// Qué quiere decir cada estado, para contárselo al cliente.
const SIGNIFICA = {
  'Origen': 'Starken lo recibió en su sucursal de origen (sale de Calera de Tango) y está por salir',
  'Tránsito': 'va en camino a la ciudad de destino',
  'Destino': 'ya llegó a la sucursal de Starken de su ciudad y sale a reparto',
  'Reparto': 'va en el camión de reparto: se entrega ese mismo día',
  'Entregado': 'ya fue entregado',
  'Contacto/Término': 'Starken no lo pudo entregar (nadie en casa, un problema con la dirección o se venció el plazo de retiro): hay que coordinar con Starken',
  'Anulado': 'la orden de flete se anuló'
};

/**
 * La llegada estimada de un envío.
 * @param {object} f  { estado, emision, comuna, entrega (fecha de la etiqueta), estadoDia (día de la lectura del estado), entregado }
 * @param {object} o  { hoy: 'AAAA-MM-DD' en Chile, reales: plazosReales(filas) }
 */
function estimar(f, { hoy, reales } = {}) {
  const z = zona(f.comuna);
  const out = {};
  if (z) out.destino = z.comuna + ', ' + (z.region === 'Metropolitana' ? 'Región Metropolitana' : z.region);
  if (f.estado && SIGNIFICA[f.estado]) out.significa = SIGNIFICA[f.estado];
  if (f.estado === 'Entregado') { if (esFecha(f.entregado)) out.entregadoA = 'lo más tarde ' + elDia(f.entregado, hoy); return out; }
  if (f.estado === 'Anulado') return out;
  const plazo = plazoZona(z, reales);
  out.plazoZona = plazo.texto + ' desde que se emite (' + plazo.fuente + ')';
  if (esFecha(f.entrega)) out.segunStarken = 'la etiqueta dice entrega normal ' + elDia(f.entrega, hoy);
  if (f.estado === 'Contacto/Término') { out.estimada = 'sin fecha hasta que se coordine con Starken'; return out; }
  if (!esFecha(f.emision) || !esFecha(hoy)) return out;

  let desde = sumarHabiles(f.emision, plazo.desde), hasta = sumarHabiles(f.emision, plazo.hasta);
  // Sin entregas medidas, la fecha de la etiqueta (la de Starken para ese envío) también cuenta.
  if (esFecha(f.entrega) && !/de verdad/.test(plazo.fuente)) { if (f.entrega < desde) desde = f.entrega; if (f.entrega > hasta) hasta = f.entrega; }
  const venceZona = hasta;
  // Lo que se sabe del estado (y de qué día es esa lectura).
  const leido = esFecha(f.estadoDia) ? f.estadoDia : null;
  // En reparto se entrega ese día, aunque sea sábado.
  if (leido && f.estado === 'Reparto') desde = hasta = leido;
  else if (leido && f.estado === 'Destino') { desde = sumarHabiles(leido, 0); hasta = sumarHabiles(leido, 1); }
  else if (leido && f.estado === 'Tránsito') { desde = maxIso(desde, sumarHabiles(leido, 1)); hasta = maxIso(hasta, sumarHabiles(leido, 2)); }
  // Todavía en origen: le falta todo el viaje desde ese día.
  else if (leido && f.estado === 'Origen') { desde = maxIso(desde, sumarHabiles(leido, plazo.desde)); hasta = maxIso(hasta, sumarHabiles(leido, plazo.hasta)); }

  const proximo = sumarHabiles(hoy, 0);
  if (hasta < hoy && !f.estado) {
    // Sin el estado de Starken (solo la etiqueta) no se sabe si ya se entregó.
    out.estimada = 'ya debería haber llegado (el plazo de su zona venció el ' + diaTexto(hasta, hoy) + ')';
    out.ojo = 'no tengo su estado en Starken: lo más probable es que ya esté entregado. Para confirmarlo, el seguimiento de Starken o que el dueño toque el marcador en el Historial';
    return out;
  }
  if (hasta < hoy) {
    // Ya debía haber llegado.
    if (leido && leido < hoy) out.ojo = 'con el estado del ' + diaTexto(leido, hoy) + ' ya debía haber llegado: puede que ya esté entregado. Antes de responder, mira el seguimiento de Starken o pídele al dueño que actualice el dashboard y toque el marcador';
    else out.ojo = 'va atrasado: ya pasó el plazo normal de su zona';
    const atrasado = { 'Reparto': [0, 0], 'Destino': [0, 1], 'Tránsito': [1, 2] }[f.estado] || [1, 3];
    desde = sumarHabiles(hoy, atrasado[0]); hasta = sumarHabiles(hoy, atrasado[1]);
  } else if (desde < proximo && !(f.estado === 'Reparto' && desde === hoy)) desde = proximo;
  if (hasta < desde) hasta = desde;
  if (!out.ojo && venceZona < hoy) out.ojo = 'va atrasado: el plazo normal de su zona venció ' + elDia(venceZona, hoy);
  out.llegaDesde = desde;
  out.llegaHasta = hasta;
  out.estimada = desde === hasta ? elDia(desde, hoy) : 'entre ' + elDia(desde, hoy) + ' y ' + elDia(hasta, hoy);
  return out;
}

// El mismo link que arma la página de Starken para «Compartir seguimiento».
const linkSeguimiento = of => 'https://starken.cl/seguimiento?codigo=' + encodeURIComponent(String(of || '').replace(/\D/g, ''));

module.exports = { estimar, plazoZona, plazosReales, demoraReal, zona, sumarHabiles, habilesEntre, esHabil, linkSeguimiento, PLAZO_REGION, SIGNIFICA, MIN_ENTREGAS };
