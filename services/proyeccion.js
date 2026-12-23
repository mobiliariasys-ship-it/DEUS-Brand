'use strict';
// Proyección multifactorial de las ventas del día (pedido del dueño, 23-dic-2026: «un
// sistema de proyecciones multifactorial de ventas diarias según las métricas de Meta Ads
// en las campañas de visitas a la web, que mezcle los datos de Meta Ads y el dashboard»; y
// el mismo día: «que tenga poder de análisis complejo para analizar fechas… que sea
// multifactorial»).
//
// Cálculo puro (sin red ni archivos): el servidor le pasa los números y esto devuelve la
// proyección. La venta se arma por etapas, para ver en cuál se gana o se pierde:
//
//   gasto en Meta ──► visitas desde Instagram/Facebook   visitas = a · gasto^b
//                     (+ las visitas de otras fuentes, el promedio de los últimos 14 días)
//   × tendencia de los anuncios (si los últimos días traen menos visitas por peso: fatiga)
//   × rendimiento de los anuncios HOY (visitas por peso contra lo normal a esta hora)
//   visitas totales ──► ventas                             ventas = visitas · conversión
//   × día de la semana  × FECHAS (services/calendario-ventas.js: regalos, corte de envío,
//     feriados, fines de semana largos, sueldo, Black Friday… cada una con sus partes, que
//     pueden tirar para lados distintos el mismo día)
//   y, durante el día, la intención de compra (checkouts abiertos) y el ritmo: lo vendido
//   hasta ahora contra lo que a esa hora se suele llevar (perfil de ventas por hora).
//   Tope: el stock.
//
// Las fechas parten de un SUPUESTO y se corrigen con lo que de verdad se vendió en días
// iguales (aprenderCalendario, con la historia larga de ventas y gasto, desde junio-2026).
// El día de la semana también sale de ahí. El rango sale de lo que el mismo modelo erró en
// los días anteriores (cada día proyectado solo con lo que se sabía antes de ese día).

const calendario = require('./calendario-ventas');

const DIA_MS = 86400000;
const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const CORTOS_DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const num = x => (Number.isFinite(Number(x)) ? Number(x) : 0);
const redondear = (x, d = 0) => { const k = 10 ** d; return Math.round(x * k) / k; };
const entre = (x, a, b) => Math.min(b, Math.max(a, x));
const diaSemana = fecha => new Date(fecha + 'T12:00:00Z').getUTCDay();
const sumarDias = (fecha, n) => new Date(Date.parse(fecha + 'T12:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);

// Parte del total del día que ya pasó a la hora h (0 a 24, con decimales), según el
// perfil de 24 horas. Con medio punto en cada hora para que ninguna quede en cero.
function avanceDelDia(horas, h) {
  const p = Array.from({ length: 24 }, (_, i) => num(horas && horas[i]) + 0.5);
  const total = p.reduce((s, x) => s + x, 0);
  const hh = entre(h, 0, 24), ent = Math.floor(hh);
  let hecho = 0;
  for (let i = 0; i < ent && i < 24; i++) hecho += p[i];
  if (ent < 24) hecho += p[ent] * (hh - ent);
  return hecho / total;
}

function cuantil(lista, q) {
  if (!lista.length) return null;
  const s = [...lista].sort((x, y) => x - y);
  const pos = (s.length - 1) * q, i = Math.floor(pos);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (pos - i);
}

// ── Las fechas, aprendidas de la historia larga ─────────────────────────────
// Cada día: ventas ≈ nivel · (gasto + G0)^b · díaSemana · Π (supuesto · corrección) de sus
// grupos de fechas. El nivel es lo que se vendía por peso en las 4 semanas anteriores, ya sin
// el efecto de las fechas (así una temporada de regalos no sube la vara). La corrección de
// cada grupo es lo vendido en sus días dividido por lo esperado sin ella (suma contra suma: un
// promedio de razones tira para abajo con días de pocas ventas), empujada hacia «el supuesto
// estaba bien» como si el supuesto valiera K_GRUPO días de datos.
const K_GRUPO = 4;
const K_DDS = 2;
const G0 = 15000;   // venta orgánica: como si hubiera $15.000 de anuncios aunque estén apagados

// Vendido sobre esperado en n días, con k días «como se esperaba» encima.
function razon(vendido, esperado, n, k) {
  if (!n || esperado <= 0) return 1;
  const media = esperado / n;
  return entre((vendido + k * media) / (esperado + k * media), 0.3, 3);
}

function aprenderCalendario(historia, { b = 0.85, eventos = [], vueltas = 4 } = {}) {
  const todos = (historia || []).map(d => ({ fecha: d.fecha, pedidos: num(d.pedidos), gasto: num(d.gasto) }))
    .filter(d => d.fecha).sort((x, y) => (x.fecha < y.fecha ? -1 : 1));
  const i0 = todos.findIndex(d => d.pedidos > 0 || d.gasto > 0);
  const dias = (i0 < 0 ? [] : todos.slice(i0)).map(d => Object.assign(d, {
    grupos: calendario.gruposDelDia(d.fecha, { eventos }), w: diaSemana(d.fecha), s: Math.pow(d.gasto + G0, b),
  }));
  const corr = {}, info = {};   // info[clave]: n días, sp vendido, sb esperado sin su corrección
  for (const d of dias) for (const g of d.grupos) {
    corr[g.clave] = 1;
    if (!info[g.clave]) info[g.clave] = { clave: g.clave, nombre: g.grupo || g.nombre, icono: g.icono, prior: g.prior, n: 0, sp: 0, sb: 0, z: {}, desde: d.fecha, hasta: d.fecha };
    info[g.clave].hasta = d.fecha;
  }
  let dds = new Array(7).fill(1);
  const multCal = d => d.grupos.reduce((m, g) => m * g.prior * (corr[g.clave] || 1), 1);
  // Días que sirven: con anuncios corriendo como siempre (un día con los anuncios apagados o
  // a medias no dice nada de las fechas) y con 10 días válidos en las 4 semanas anteriores.
  for (let i = 0; i < dias.length; i++) {
    const v = dias.slice(Math.max(0, i - 28), i).map(x => x.gasto).sort((x, y) => x - y);
    const med = v.length ? v[Math.floor(v.length / 2)] : 0;
    dias[i].valido = med > 0 ? dias[i].gasto >= 0.4 * med : dias[i].pedidos > 0;
  }
  let usados = [];
  for (let vuelta = 0; vuelta < vueltas; vuelta++) {
    for (const d of dias) d.adj = d.pedidos / (dds[d.w] * multCal(d));
    usados = [];
    for (let i = 0; i < dias.length; i++) {
      const d = dias[i];
      if (!d.valido) continue;
      let sv = 0, ss = 0, n = 0;
      for (let j = Math.max(0, i - 28); j < i; j++) if (dias[j].valido) { sv += dias[j].adj; ss += dias[j].s; n++; }
      if (n < 10 || ss <= 0) continue;
      d.pred = (sv / ss) * d.s * dds[d.w] * multCal(d);
      usados.push(d);
    }
    // Cada grupo: lo vendido contra lo esperado sin su propia corrección.
    for (const k of Object.keys(info)) { info[k].n = 0; info[k].sp = 0; info[k].sb = 0; info[k].z = {}; }
    for (const d of usados) for (const g of d.grupos) {
      const sin = d.pred / (corr[g.clave] || 1);
      const it = info[g.clave]; it.n++; it.sp += d.pedidos; it.sb += sin; it.z[d.fecha] = { p: d.pedidos, b: sin };
    }
    for (const k of Object.keys(info)) corr[k] = razon(info[k].sp, info[k].sb, info[k].n, K_GRUPO);
    // Día de la semana, con lo mismo (y que el promedio de los 7 días quede en 1).
    const sp = new Array(7).fill(0), sb = new Array(7).fill(0), n = new Array(7).fill(0);
    for (const d of usados) { sp[d.w] += d.pedidos; sb[d.w] += d.pred / dds[d.w]; n[d.w]++; }
    const crudo = sp.map((x, i) => razon(x, sb[i], n[i], K_DDS));
    const media = crudo.reduce((s, x) => s + x, 0) / 7;
    dds = crudo.map(x => entre(x / media, 0.5, 1.8));
  }
  const grupos = {};
  for (const [k, it] of Object.entries(info)) {
    grupos[k] = { clave: k, nombre: it.nombre, icono: it.icono, prior: it.prior, correccion: corr[k], mult: it.prior * corr[k], dias: it.n, z: it.z, sp: it.sp, sb: it.sb };
  }
  const ddsN = Array.from({ length: 7 }, (_, w) => usados.filter(d => d.w === w).length);
  // Los grupos de un día cualquiera (también futuro) con su supuesto y su corrección. `sinDia`
  // saca ese día de lo aprendido (para proyectar un día pasado sin haberlo visto).
  function delDia(fecha, { sinDia = false } = {}) {
    const gs = calendario.gruposDelDia(fecha, { eventos }).map(g => {
      const it = grupos[g.clave];
      let c = it ? it.correccion : 1, n = it ? it.dias : 0;
      if (sinDia && it && it.z[fecha]) {
        n = it.dias - 1;
        c = razon(it.sp - it.z[fecha].p, it.sb - it.z[fecha].b, n, K_GRUPO);
      }
      return Object.assign({}, g, { correccion: c, dias: n, mult: g.prior * c });
    });
    return { grupos: gs, mult: gs.reduce((m, g) => m * g.mult, 1) };
  }
  return { dds, ddsN, grupos, delDia, diasUsados: usados.length, desde: usados.length ? usados[0].fecha : null };
}

// ── Tráfico desde Meta ──────────────────────────────────────────────────────
// Visitas desde Meta según el gasto: ln(visitas) = ln(a) + b · ln(gasto), con más peso a
// los días recientes. b se empuja hacia 0,8 (rendimiento decreciente típico) cuanto menos
// haya variado el gasto: si siempre se gastó parecido, los datos no dicen qué pasaría con
// el doble, y suponer que rinde igual sería prometer de más. Después se calibra `a` para
// que las visitas de los últimos 14 días sumen lo que de verdad llegó (la regresión en
// logaritmos tira hacia abajo cuando hay días disparados).
function ajustarTrafico(dias) {
  const pts = dias.map((d, i) => ({ g: d.gasto, s: d.sesionesMeta, w: 0.94 ** (dias.length - 1 - i) }))
    .filter(p => p.g >= 1000 && p.s > 0);
  if (!pts.length) return null;
  const W = pts.reduce((s, p) => s + p.w, 0);
  const mx = pts.reduce((s, p) => s + p.w * Math.log(p.g), 0) / W;
  const my = pts.reduce((s, p) => s + p.w * Math.log(p.s), 0) / W;
  const vx = pts.reduce((s, p) => s + p.w * (Math.log(p.g) - mx) ** 2, 0) / W;
  const cxy = pts.reduce((s, p) => s + p.w * (Math.log(p.g) - mx) * (Math.log(p.s) - my), 0) / W;
  const B0 = 0.8;
  let b = B0, confianza = 0;
  if (pts.length >= 8 && vx > 0) {
    const n = pts.length * vx;            // cuánto informa el gasto que varió
    confianza = n / (n + 0.5);
    b = entre(confianza * (cxy / vx) + (1 - confianza) * B0, 0.4, 1);
  }
  let a = Math.exp(my - b * mx);
  const u = pts.slice(-14), real = u.reduce((s, p) => s + p.s, 0), mod = u.reduce((s, p) => s + a * Math.pow(p.g, b), 0);
  if (mod > 0) a *= real / mod;
  return { a, b, confianza, puntos: pts.length, gastoMax: Math.max(...pts.map(p => p.g)), gastoMin: Math.min(...pts.map(p => p.g)) };
}

function ponderado(dias, campo, n) {
  const u = dias.slice(-n);
  let s = 0, w = 0;
  u.forEach((d, i) => { const k = 0.9 ** (u.length - 1 - i); s += k * num(d[campo]); w += k; });
  return w ? s / w : 0;
}

// Promedio sin el día más alto (un día con una publicación viral no es la norma).
function promedioSinPico(lista) {
  if (!lista.length) return 0;
  const s = [...lista].sort((x, y) => x - y);
  const u = s.length >= 5 ? s.slice(0, -1) : s;
  return u.reduce((t, x) => t + x, 0) / u.length;
}

// Lo que mueve cada día pasado fuera de las visitas: día de la semana y fechas.
function efectoDelDia(cal, fecha, opciones) {
  const w = diaSemana(fecha);
  if (!cal) return 1;
  return cal.dds[w] * cal.delDia(fecha, opciones).mult;
}

// Todo lo que el modelo necesita, sacado SOLO de los días dados. La conversión se mide sin
// el efecto de las fechas ni del día de la semana (las ventas de cada día divididas por él):
// así una semana de regalos no infla la conversión de un día normal.
function ajustar(dias, cal) {
  const ult14 = dias.slice(-14);
  const trafico = ajustarTrafico(dias.slice(-42));
  const otras = promedioSinPico(ult14.map(d => Math.max(0, d.sesiones - d.sesionesMeta)));
  const metaProm = ult14.length ? ult14.reduce((s, d) => s + d.sesionesMeta, 0) / ult14.length : 0;
  const ef = d => (d.ef != null ? d.ef : 1);
  const conv = (n) => {
    const u = dias.slice(-n); let v = 0, s = 0;
    u.forEach((d, i) => { const k = 0.9 ** (u.length - 1 - i); v += k * d.pedidos / ef(d); s += k * d.sesiones; });
    return s > 0 ? v / s : 0;
  };
  const conv14 = conv(14);
  // Los 3 últimos días, con 2 días «típicos» encima para que un día raro no lo dé vuelta.
  const u3 = dias.slice(-3), v3 = u3.reduce((s, d) => s + d.pedidos / ef(d), 0), s3 = u3.reduce((s, d) => s + d.sesiones, 0);
  const sTip = ult14.length ? ult14.reduce((s, d) => s + d.sesiones, 0) / ult14.length : 0;
  const conv3 = s3 + 2 * sTip > 0 ? (v3 + 2 * sTip * conv14) / (s3 + 2 * sTip) : conv14;
  // Checkouts por visita (intención de compra) de los últimos 14 días.
  const ses14 = ult14.reduce((s, d) => s + d.sesiones, 0), ck14 = ult14.reduce((s, d) => s + d.checkouts, 0);
  const m = { trafico, otras, metaProm, conv14, conv3, gasto14: ponderado(dias, 'gasto', 14), gasto7: ponderado(dias, 'gasto', 7),
    ckPorVisita: ses14 > 0 && ck14 > 0 ? ck14 / ses14 : null };
  // Tendencia de los anuncios: visitas desde Meta de los últimos 3 días contra las que ese
  // gasto suele traer. Menos visitas por peso cada día = fatiga (la gente ya los vio).
  const t3 = dias.slice(-3).filter(d => d.gasto >= 1000 && d.sesionesMeta > 0);
  m.tendencia = trafico && t3.length ? entre(Math.exp(0.5 * t3.reduce((s, d) => s + Math.log(d.sesionesMeta / visitasMeta(m, d.gasto)), 0) / t3.length), 0.75, 1.25) : 1;
  if (cal) { m.dias = cal.dds.slice(); return m; }
  // Sin historia larga: el día de la semana sale de las últimas 8 semanas de visitas.
  const r = Array.from({ length: 7 }, () => []);
  for (const d of dias.slice(-56)) {
    const p = predecir(m, { gasto: d.gasto, conv: conv14, dia: 1, rinde: 1 });
    if (p > 0.5) r[diaSemana(d.fecha)].push((d.pedidos + 1) / (p + 1));
  }
  const crudo = r.map(x => (x.length ? (x.reduce((s, y) => s + y, 0) + 4) / (x.length + 4) : 1));
  const prom = crudo.reduce((s, x) => s + x, 0) / 7;
  m.dias = crudo.map(x => entre(x / prom, 0.6, 1.6));
  return m;
}

function visitasMeta(m, gasto) {
  if (!m.trafico) return m.metaProm;
  return gasto > 0 ? m.trafico.a * Math.pow(gasto, m.trafico.b) : 0;
}

function predecir(m, { gasto, conv, dia, rinde }) {
  return Math.max(0, (m.otras + rinde * visitasMeta(m, gasto)) * conv * dia);
}

// Cada día de los últimos `n`, proyectado solo con los días anteriores (y con el gasto
// que de verdad tuvo ese día): así se ve cuánto acierta el modelo sin hacer trampa. Las
// fechas, sin lo aprendido de ese mismo día.
function historial(dias, cal, n = 14) {
  const out = [];
  for (let i = Math.max(10, dias.length - n); i < dias.length; i++) {
    const m = ajustar(dias.slice(0, i), cal), d = dias[i];
    const dia = cal ? cal.dds[diaSemana(d.fecha)] * cal.delDia(d.fecha, { sinDia: true }).mult : m.dias[diaSemana(d.fecha)];
    const p = predecir(m, { gasto: d.gasto, conv: m.conv14, dia, rinde: 1 });
    out.push({ fecha: d.fecha, real: d.pedidos, proyectado: p, gasto: d.gasto });
  }
  return out;
}

// ── Aprende de sus errores (pedido del dueño, 23-dic-2026: «que se vaya retroalimentando») ──
// Los días para aprender: lo que proyectó para cada día antes de que empezara, contra lo que se
// vendió. Primero los días reales (lo que el servidor guardó al empezar cada día, sin su propia
// corrección: services/proyeccion-registro.js) y, para los días que no estén, la prueba hacia
// atrás. Los últimos 21: a medida que pasan los días, los reales reemplazan a la prueba.
function diasParaAprender(hist, reales) {
  const porFecha = new Map(hist.map(h => [h.fecha, { fecha: h.fecha, real: h.real, base: h.proyectado, de: 'prueba' }]));
  for (const x of Array.isArray(reales) ? reales : []) {
    if (x && x.fecha && num(x.base) > 0 && x.real != null && Number.isFinite(Number(x.real))) {
      porFecha.set(x.fecha, { fecha: x.fecha, real: num(x.real), base: num(x.base), de: 'real' });
    }
  }
  return [...porFecha.values()].sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).slice(-21);
}
// El sesgo: la mediana de lo vendido contra lo proyectado (un día de locura no lo arrastra),
// empujada hacia «sin sesgo» cuando hay pocos días.
function sesgoDe(lista) {
  if (lista.length < 4) return 1;
  return Math.exp(cuantil(lista.map(d => Math.log((d.real + 1) / (d.base + 1))), 0.5) * lista.length / (lista.length + 6));
}
// Antes de corregirse se prueba a sí mismo: rehace cada día con el sesgo que conocía hasta el
// día anterior, con 0%, 25%, 50%, 75% y 100% de la corrección, y usa la que más acierta. Si
// corregirse no habría ayudado (por más de media venta en total), no se corrige.
const FUERZAS = [0, 0.25, 0.5, 0.75, 1];
function aprenderNivel(dias) {
  const base = dias.reduce((t, d) => t + Math.max(d.real, 1), 0);
  const errores = FUERZAS.map(f => dias.reduce((t, d, i) => t + Math.abs(d.real - d.base * Math.pow(sesgoDe(dias.slice(0, i)), f)), 0));
  const iMin = errores.indexOf(Math.min(...errores));
  const mejor = errores[iMin] < errores[0] - 0.5 ? iMin : 0;
  const sesgo = sesgoDe(dias);
  return {
    mult: entre(Math.pow(sesgo, FUERZAS[mejor]), 0.8, 1.25), sesgo, fuerza: FUERZAS[mejor], dias: dias.length,
    reales: dias.filter(d => d.de === 'real').length,
    vendido: dias.reduce((t, d) => t + d.real, 0), proyectado: dias.reduce((t, d) => t + d.base, 0),
    efectividadSin: base ? Math.max(0, 1 - errores[0] / base) : null,
    efectividadCon: base ? Math.max(0, 1 - errores[mejor] / base) : null,
  };
}
// Cuánto creerle al ritmo del día: con lo que guardó a mediodía y a las 6 de la tarde (lo que
// llevaba, lo que esperaba para el resto del día y el ritmo), rehace esas proyecciones
// creyéndole al ritmo la mitad, 3/4, lo mismo, 1,5 o 2 veces, y se queda con la que más acierta
// (con 6 tomas o más, y si mejora por más de media venta; si no, lo mismo de siempre).
const CREER_RITMO = [0.5, 0.75, 1, 1.5, 2];
function aprenderRitmo(tomas) {
  const lista = (Array.isArray(tomas) ? tomas : [])
    .filter(x => x && ['real', 'llevaba', 'resto', 'ritmo', 'av'].every(k => x[k] != null && Number.isFinite(Number(x[k]))));
  const proy = (x, k) => num(x.llevaba) + num(x.resto) * Math.pow(num(x.ritmo), Math.min(1, num(x.av) * k));
  const errores = CREER_RITMO.map(k => lista.reduce((t, x) => t + Math.abs(num(x.real) - proy(x, k)), 0));
  const iMin = errores.indexOf(Math.min(...errores));
  const mejor = lista.length >= 6 && errores[iMin] < errores[2] - 0.5 ? iMin : 2;
  return { k: CREER_RITMO[mejor], tomas: lista.length, errorSin: errores[2], errorCon: errores[mejor] };
}

function rangoDesde(hist) {
  const r = hist.map(h => Math.log((h.real + 1) / (h.proyectado + 1)));
  if (r.length < 5) return { bajo: 0.7, alto: 1.35, de: 'por defecto' };
  return { bajo: entre(Math.exp(cuantil(r, 0.15)), 0.4, 1), alto: entre(Math.exp(cuantil(r, 0.85)), 1, 2.5), de: r.length + ' días' };
}

function textoAprende(n) {
  const de = n.reales ? ' (' + n.reales + (n.reales === 1 ? ' día real' : ' días reales') + (n.reales < n.dias ? ', el resto de la prueba hacia atrás' : '') + ')'
    : ' (de la prueba hacia atrás; desde mañana entran los días reales)';
  const dif = n.proyectado > 0 ? n.vendido / n.proyectado - 1 : 0;
  let t = 'En los últimos ' + n.dias + ' días proyectó ' + String(redondear(n.proyectado, 0)) + ' ventas y se vendieron ' + n.vendido + de + ': ' +
    (Math.abs(dif) < 0.03 ? 'casi justo' : (dif > 0 ? 'se quedó corto ' : 'se pasó ') + Math.round(Math.abs(dif) * 100) + '%') +
    '; en un día típico, ' + (Math.abs(n.sesgo - 1) < 0.01 ? 'sin sesgo' : pctSigno(n.sesgo)) + '. ';
  t += n.fuerza > 0
    ? 'Probó corregirse con lo que sabía cada día y así acertaba más (' + pct(n.efectividadSin, 0) + ' → ' + pct(n.efectividadCon, 0) + '): corrige ' + pctSigno(n.mult) + '.'
    : 'Probó corregirse con lo que sabía cada día y no acertaba más (' + pct(n.efectividadSin, 0) + '), así que hoy no corrige: lo vuelve a probar cada día.';
  return t;
}
function pesos(x) { return (x < 0 ? '−' : '') + '$' + Math.round(Math.abs(x)).toLocaleString('es-CL'); }
function signo(x, d = 1) { const v = redondear(x, d); return (v > 0 ? '+' : v < 0 ? '−' : '') + String(Math.abs(v)).replace('.', ','); }
function pct(x, d = 1) { return (x * 100).toFixed(d).replace('.', ',') + '%'; }
function pctSigno(m) { return signo((m - 1) * 100, 0) + '%'; }
// «sábados», pero «martes»: solo domingo y sábado cambian.
function plural(w, n) { return NOMBRES_DIA[w] + (n !== 1 && (w === 0 || w === 6) ? 's' : ''); }
function fechaCorta(fecha) { const [, mm, dd] = fecha.split('-'); return CORTOS_DIA[diaSemana(fecha)] + ' ' + Number(dd) + '-' + ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(mm) - 1]; }

// Un grupo de fechas como factor: sus partes y lo que dijeron los datos.
function textoGrupo(g) {
  const partes = g.partes.map(p => p.nombre + ' ' + signo(p.efecto * 100, 0) + '%').join(' · ');
  const asi = g.dias === 1 ? ' día así' : ' días así';
  let datos;
  if (!g.dias) datos = 'Todavía no hay días así en los datos: es el supuesto.';
  else if (Math.abs(g.correccion - 1) < 0.02) datos = 'Los datos de ' + g.dias + asi + ' lo confirman.';
  else datos = 'En ' + g.dias + asi + ' se vendió ' + Math.round(Math.abs(g.correccion - 1) * 100) + '% ' + (g.correccion > 1 ? 'más' : 'menos') +
    ' de lo supuesto: queda en ' + pctSigno(g.mult) + '.';
  return partes + '. ' + datos;
}

/**
 * @param {object} datos
 *   dias: [{ fecha, pedidos, ingresos, unidades, gasto, sesiones, sesionesMeta, checkouts, clics, impresiones }]
 *         días COMPLETOS, del más antiguo al de ayer (pedidos e ingresos de la web, gasto sin IVA)
 *   historia: [{ fecha, pedidos, gasto }] la historia larga (desde el primer día de la tienda),
 *         para aprender el efecto de las fechas y del día de la semana. Si falta, se usan `dias`.
 *   hoy:  { fecha, hora (0-24 con decimales), lo mismo que un día pero hasta ahora }
 *   horasVentas, horasGasto, horasVisitas: [24] perfil del día (ventas, gasto y visitas por hora)
 *   ctr7: CTR del enlace de los últimos 7 días (opcional; si no, de los días)
 *   stock: unidades que quedan (opcional), eventos: fechas especiales del archivo (opcional)
 *   costos: { banda, envio, pasarela, iva }
 */
function calcular(datos) {
  const dias = (datos.dias || []).map(d => ({
    fecha: d.fecha, pedidos: num(d.pedidos), ingresos: num(d.ingresos), unidades: num(d.unidades) || num(d.pedidos),
    gasto: num(d.gasto), sesiones: num(d.sesiones), sesionesMeta: num(d.sesionesMeta), checkouts: num(d.checkouts),
    clics: num(d.clics), impresiones: num(d.impresiones),
  })).filter(d => d.fecha).sort((x, y) => (x.fecha < y.fecha ? -1 : 1));
  const hoy = datos.hoy || {};
  const fechaHoy = hoy.fecha || (dias.length ? sumarDias(dias[dias.length - 1].fecha, 1) : new Date().toISOString().slice(0, 10));
  const costos = Object.assign({ banda: 17000, envio: 4000, pasarela: 0.035, iva: 0.19 }, datos.costos || {});
  const conSesiones = dias.filter(d => d.sesiones > 0);
  if (conSesiones.length < 7) {
    return { ok: false, motivo: 'Faltan días con visitas medidas (hay ' + conSesiones.length + ', se necesitan 7).' };
  }
  const base = conSesiones;
  // Las fechas y el día de la semana, de la historia larga (con 4 semanas o más de datos).
  const eventos = Array.isArray(datos.eventos) ? datos.eventos : [];
  const traf0 = ajustarTrafico(base.slice(-42));
  let cal = aprenderCalendario(datos.historia && datos.historia.length ? datos.historia : dias, { b: traf0 ? traf0.b : 0.85, eventos });
  if (cal.diasUsados < 21) cal = null;
  for (const d of base) d.ef = cal ? efectoDelDia(cal, d.fecha) : 1;
  const m = ajustar(base, cal);
  const hist = historial(base, cal, 14);
  // Lo que aprende de sus errores: el nivel (con su propia prueba), cuánto creerle al ritmo del
  // día y el ancho del rango (de cuánto se equivocó esos mismos días, ya corregido).
  const aprender = datos.aprender || {};
  const paraAprender = diasParaAprender(hist, aprender.nivel);
  const nivel = aprenderNivel(paraAprender);
  const creerRitmo = aprenderRitmo(aprender.ritmo);
  const rango = rangoDesde(paraAprender.map(d => ({ real: d.real, proyectado: d.base * nivel.mult })));
  for (const h of hist) { h.min = Math.floor(h.proyectado * rango.bajo); h.max = Math.ceil(h.proyectado * rango.alto); }
  const conVentas = hist.filter(h => h.real > 0);
  const precision = {
    dias: hist.length,
    errorMedio: conVentas.length ? conVentas.reduce((s, h) => s + Math.abs(h.real - h.proyectado) / h.real, 0) / conVentas.length : null,
    dentroDelRango: hist.length ? hist.filter(h => h.real >= h.min && h.real <= h.max).length : 0,
  };
  // Efectividad de la prueba: 100% menos el error, sumado sobre los días (la misma medida que
  // services/proyeccion-registro.js usa con los días reales).
  const baseEf = hist.reduce((s, h) => s + Math.max(h.real, 1), 0);
  precision.efectividad = baseEf > 0 ? Math.max(0, 1 - hist.reduce((s, h) => s + Math.abs(h.real - h.proyectado), 0) / baseEf) : null;

  // Plata: ticket y unidades por pedido de los últimos 14 días.
  const u14 = base.slice(-14), P14 = u14.reduce((s, d) => s + d.pedidos, 0);
  const ticket = P14 ? u14.reduce((s, d) => s + d.ingresos, 0) / P14 : 0;
  const uPorPedido = P14 ? Math.max(1, u14.reduce((s, d) => s + d.unidades, 0) / P14) : 1;
  const margen = ticket * (1 - costos.pasarela) - costos.envio - costos.banda * uPorPedido;
  const utilidadDe = (v, g) => v * margen - g * (1 + costos.iva);

  // ── Hoy ──
  const hora = entre(num(hoy.hora), 0, 24);
  const avVentas = avanceDelDia(datos.horasVentas, hora);
  const avGasto = avanceDelDia(datos.horasGasto, hora);
  const avVisitas = avanceDelDia(datos.horasVisitas || datos.horasVentas, hora);
  const gastoAhora = num(hoy.gasto), pedidosAhora = num(hoy.pedidos), metaAhora = num(hoy.sesionesMeta);
  const sesionesAhora = num(hoy.sesiones), ckAhora = num(hoy.checkouts);
  // Gasto del día completo: lo que lleva estirado según cómo suele gastar por hora, mezclado
  // con el promedio de 7 días (temprano en el día pesa más el promedio).
  const wG = entre(avGasto * 1.2, 0, 1);
  const gastoDia = avGasto > 0.04 && gastoAhora > 0 ? wG * (gastoAhora / avGasto) + (1 - wG) * m.gasto7 : m.gasto7;
  // Anuncios: la tendencia de los últimos días al empezar el día; a medida que avanza, manda lo
  // que de verdad están trayendo hoy (visitas desde Meta contra las que ese gasto suele traer).
  const w = entre(avVisitas, 0, 0.8);
  const rindeTend = Math.pow(m.tendencia, 1 - w);
  const esperadasMeta = visitasMeta(m, gastoDia) * avVisitas;
  const rindeObs = (metaAhora + 5) / (esperadasMeta + 5);
  const rinde = m.trafico ? entre(rindeTend * Math.pow(rindeObs, w), 0.5, 1.6) : 1;
  const convHoy = 0.7 * m.conv14 + 0.3 * m.conv3;
  const dowHoy = m.dias[diaSemana(fechaHoy)];
  const calHoy = cal ? cal.delDia(fechaHoy) : { grupos: [], mult: 1 };

  // La cadena, factor por factor (cada uno se mide contra el paso anterior).
  const tipico = predecir(m, { gasto: m.gasto14, conv: m.conv14, dia: 1, rinde: 1 });
  const pasos = [];
  let previo = tipico;
  const paso = (f, valor) => { pasos.push(Object.assign(f, { efecto: valor - previo })); previo = valor; return valor; };
  paso({ clave: 'gasto', icono: '💰', nombre: 'Gasto en Meta', detalle: 'Hoy va para ~' + pesos(gastoDia) + ' (sin IVA) contra ' + pesos(m.gasto14) + ' de un día típico.' },
    predecir(m, { gasto: gastoDia, conv: m.conv14, dia: 1, rinde: 1 }));
  if (m.trafico) {
    const t2 = m.tendencia * m.tendencia;   // lo que de verdad pasó (la tendencia cuenta la mitad)
    paso({ clave: 'tendencia', icono: '📉', nombre: 'Tendencia de los anuncios',
      detalle: (Math.abs(t2 - 1) < 0.01 ? 'Los últimos 3 días trajeron las visitas por peso de siempre.'
        : 'Los últimos 3 días trajeron ' + Math.round(Math.abs(t2 - 1) * 100) + '% ' + (t2 < 1 ? 'menos' : 'más') + ' visitas por peso que lo normal' +
          (t2 < 1 ? ' (los anuncios se cansan o el clic sale más caro)' : '') + '. Se cuenta la mitad, y pesa menos a medida que avanza el día.') },
      predecir(m, { gasto: gastoDia, conv: m.conv14, dia: 1, rinde: rindeTend }));
    const ctr = (c, i) => (i > 0 ? c / i : 0);
    const u7 = base.slice(-7);
    const ctr7 = datos.ctr7 != null ? num(datos.ctr7) : ctr(u7.reduce((s, d) => s + d.clics, 0), u7.reduce((s, d) => s + d.impresiones, 0));
    const ctrHoy = ctr(num(hoy.clics), num(hoy.impresiones));
    paso({ clave: 'anuncios', icono: '📣', nombre: 'Rendimiento de los anuncios hoy',
      detalle: 'Visitas desde Instagram/Facebook: ' + metaAhora + ' contra ~' + Math.round(esperadasMeta) + ' que ese gasto suele traer a esta hora' +
        (ctrHoy && ctr7 ? '; CTR del enlace ' + pct(ctrHoy) + ' (7 días: ' + pct(ctr7) + ')' : '') + '.' },
      predecir(m, { gasto: gastoDia, conv: m.conv14, dia: 1, rinde }));
  }
  paso({ clave: 'conversion', icono: '🛒', nombre: 'Conversión de los últimos 3 días',
    detalle: pct(m.conv3, 2) + ' de las visitas compran (14 días: ' + pct(m.conv14, 2) + '; sin el efecto de las fechas).' },
    predecir(m, { gasto: gastoDia, conv: convHoy, dia: 1, rinde }));
  paso({ clave: 'dia', icono: '📆', nombre: 'Día de la semana',
    detalle: 'Los ' + NOMBRES_DIA[diaSemana(fechaHoy)] + ' suelen vender ' + pctSigno(dowHoy) + ' contra el promedio' +
      (cal ? ' (de ' + cal.ddsN[diaSemana(fechaHoy)] + ' ' + plural(diaSemana(fechaHoy), cal.ddsN[diaSemana(fechaHoy)]) + ' desde el ' + fechaCorta(cal.desde).replace(/^\S+ /, '') + ').' : '.') },
    predecir(m, { gasto: gastoDia, conv: convHoy, dia: dowHoy, rinde }));
  let multAcum = dowHoy;
  for (const g of calHoy.grupos) {
    multAcum *= g.mult;
    paso({ clave: 'fecha:' + g.clave, icono: g.icono, nombre: g.nombre, tipo: 'fecha', detalle: textoGrupo(g),
      partes: g.partes.map(p => ({ nombre: p.nombre, efecto: p.efecto, detalle: p.detalle })),
      supuesto: redondear(g.prior, 3), aprendido: redondear(g.mult, 3), diasConDatos: g.dias },
    predecir(m, { gasto: gastoDia, conv: convHoy, dia: multAcum, rinde }));
  }
  if (paraAprender.length >= 4) {
    paso({ clave: 'aprende', icono: '🔁', nombre: 'Aprende de sus errores', detalle: textoAprende(nivel) }, previo * nivel.mult);
  }
  const previa = previo;
  // Intención de compra: checkouts abiertos hoy contra los que esas visitas suelen abrir.
  // Adelanta las ventas de las próximas horas (y si hay checkouts y no ventas, algo falla).
  const ckEsperados = m.ckPorVisita ? sesionesAhora * m.ckPorVisita : 0;
  const confCk = ckEsperados / (ckEsperados + 8);
  const ckMult = m.ckPorVisita && sesionesAhora > 0 ? entre(Math.exp(confCk * 0.6 * Math.log((ckAhora + 1) / (ckEsperados + 1))), 0.6, 1.6) : 1;
  // Ritmo: lo vendido contra lo esperado a esta hora; confía más en él a medida que avanza el día.
  const esperadasAhora = previa * avVentas;
  const ritmo = entre((pedidosAhora + 1) / (esperadasAhora + 1), 0.4, 2.5);
  const restoBase = previa * (1 - avVentas);
  const restoCk = restoBase * ckMult;
  paso({ clave: 'intencion', icono: '🧺', nombre: 'Intención de compra hoy',
    detalle: ckAhora + ' checkouts abiertos con ' + sesionesAhora + ' visitas; lo normal serían ~' + String(redondear(ckEsperados, 1)).replace('.', ',') + '.' },
    previa - restoBase + restoCk);
  const resto = restoCk * Math.pow(ritmo, Math.min(1, avVentas * creerRitmo.k));
  let ventas = paso({ clave: 'ritmo', icono: '⏱️', nombre: 'Ritmo de hoy',
    detalle: 'Llevas ' + pedidosAhora + ' y a esta hora se suele llevar ' + String(redondear(esperadasAhora, 1)).replace('.', ',') + '.' +
      (creerRitmo.k !== 1 ? ' De ' + creerRitmo.tomas + ' tomas guardadas a mediodía y a las 6 aprendió que le conviene creerle ' + (creerRitmo.k > 1 ? 'más' : 'menos') + ' al ritmo del día (×' + String(creerRitmo.k).replace('.', ',') + ').' : '') },
    pedidosAhora + resto);
  let minV = Math.max(pedidosAhora, Math.floor(pedidosAhora + resto * rango.bajo - 0.5 * Math.sqrt(resto)));
  let maxV = Math.ceil(pedidosAhora + resto * rango.alto + 0.5 * Math.sqrt(resto));
  // Tope: el stock que queda (en pedidos).
  const stock = datos.stock != null && Number.isFinite(Number(datos.stock)) ? Math.max(0, Number(datos.stock)) : null;
  if (stock != null) {
    const caben = pedidosAhora + stock / uPorPedido;
    if (caben < ventas + 1e-9) {
      ventas = paso({ clave: 'stock', icono: '📦', nombre: 'Stock', detalle: 'Quedan ' + stock + ' unidades: no alcanza para más ventas hoy.' }, caben);
    }
    minV = Math.min(minV, Math.floor(caben)); maxV = Math.min(maxV, Math.floor(caben));
  }
  const factores = pasos.map(f => Object.assign(f, { efecto: redondear(f.efecto, 2), texto: signo(f.efecto) + ' ventas' }))
    .sort((x, y) => Math.abs(y.efecto) - Math.abs(x.efecto));

  // ── Los próximos 7 días, con el gasto de los últimos 7 y las fechas de cada uno ──
  const g7 = m.gasto7, gMin = m.trafico ? m.trafico.gastoMin : g7, gMax = m.trafico ? m.trafico.gastoMax : g7;
  const proximos = [];
  let acumulado = 0;
  for (let k = 1; k <= 7; k++) {
    const fecha = sumarDias(fechaHoy, k);
    const c = cal ? cal.delDia(fecha) : { grupos: [], mult: 1 };
    const dow = m.dias[diaSemana(fecha)], mult = dow * c.mult;
    const rindeF = Math.pow(m.tendencia, 0.5);
    const v = predecir(m, { gasto: g7, conv: m.conv14, dia: mult, rinde: rindeF }) * nivel.mult;
    acumulado += v;
    // ¿Conviene otro gasto ese día? Se prueba la mitad, 3/4 y 1,25 veces el de siempre.
    const opciones = [0.5, 0.75, 1, 1.25].map(f => {
      const g = Math.round(g7 * f / 1000) * 1000, vv = predecir(m, { gasto: g, conv: m.conv14, dia: mult, rinde: rindeF }) * nivel.mult;
      return { gasto: g, ventas: vv, utilidad: utilidadDe(vv, g), conDatos: g >= gMin * 0.85 && g <= gMax * 1.15 };
    });
    const actual = opciones[2], mejor = opciones.reduce((x, y) => (y.utilidad > x.utilidad ? y : x));
    // Lo que mueve ese día (lo que mueve menos de un 5% no se nombra: es ruido al lado del rango).
    const razones = c.grupos.map(g => ({ icono: g.icono, nombre: g.nombre, efecto: redondear(g.mult - 1, 3) }))
      .concat([{ icono: '📆', nombre: NOMBRES_DIA[diaSemana(fecha)], efecto: redondear(dow - 1, 3) }])
      .filter(r => Math.abs(r.efecto) >= 0.05)
      .sort((x, y) => Math.abs(y.efecto) - Math.abs(x.efecto));
    proximos.push({
      fecha, nombre: fechaCorta(fecha), ventas: redondear(v, 1), min: Math.floor(v * rango.bajo), max: Math.ceil(v * rango.alto),
      utilidad: Math.round(actual.utilidad), efectoFechas: redondear(mult, 3), razones,
      // Solo en días que las fechas o el día de la semana mueven de verdad: para el día normal
      // está el simulador (y un consejo de subir el gasto todos los días sería prometer de más).
      sugerencia: Math.abs(mult - 1) >= 0.12 && mejor !== actual && (mejor.gasto < actual.gasto) === (mult < 1) && mejor.utilidad - actual.utilidad >= 10000
        ? { gasto: mejor.gasto, ganancia: Math.round(mejor.utilidad - actual.utilidad), conDatos: mejor.conDatos,
            texto: (mejor.gasto < actual.gasto ? 'Bajar' : 'Subir') + ' el gasto a ~' + pesos(mejor.gasto) + ' dejaría ~' + pesos(mejor.utilidad - actual.utilidad) + ' más de utilidad' +
              (mejor.conDatos ? '.' : ' (ojo: nunca se probó gastar ' + (mejor.gasto < actual.gasto ? 'tan poco' : 'tanto') + ').') }
        : null,
    });
  }
  const avisos = [];
  if (stock != null && acumulado > 0) {
    const porDia = (acumulado / 7) * uPorPedido;
    if (stock < porDia * 10) avisos.push('Stock: quedan ' + stock + ' unidades y se proyectan ~' + String(redondear(porDia, 1)).replace('.', ',') + ' por día: alcanza para unos ' + Math.max(0, Math.floor(stock / porDia)) + ' días.');
  }
  if (ckAhora >= 5 && pedidosAhora === 0 && hora >= 11) avisos.push('Hay ' + ckAhora + ' checkouts abiertos hoy y ninguna venta: revisa que los pagos estén funcionando.');

  // Simulador: ventas y utilidad de un día típico según el gasto (sin las fechas ni el ritmo de hoy).
  // Sin redondear: el panel recalcula con esto al mover el simulador (b redondeado a 3
  // decimales ya movía la utilidad en ~$1.000).
  const params = { otras: m.otras, metaProm: m.metaProm, a: m.trafico ? m.trafico.a : null, b: m.trafico ? m.trafico.b : null,
    conv: m.conv14 * nivel.mult, margen, iva: costos.iva };
  const tope = Math.max(2 * m.gasto14, gMax * 1.3, 10000);
  const puntos = [];
  for (let i = 0; i <= 12; i++) {
    const g = Math.round((tope * i) / 12 / 1000) * 1000;
    const v = predecir(m, { gasto: g, conv: m.conv14 * nivel.mult, dia: 1, rinde: 1 });
    puntos.push({ gasto: g, ventas: redondear(v, 1), utilidad: Math.round(utilidadDe(v, g)), conDatos: g >= gMin * 0.85 && g <= gMax * 1.15 });
  }
  // Qué cambia con $10.000 más (sin IVA) desde el gasto típico. No hay «gasto óptimo»: fuera
  // de lo que ya se probó los datos no dicen nada, y el simulador lo marca (conDatos: false).
  const v0 = predecir(m, { gasto: m.gasto14, conv: m.conv14 * nivel.mult, dia: 1, rinde: 1 });
  const v1 = predecir(m, { gasto: m.gasto14 + 10000, conv: m.conv14 * nivel.mult, dia: 1, rinde: 1 });
  const porCada10mil = { ventas: redondear(v1 - v0, 2), utilidad: Math.round(utilidadDe(v1, m.gasto14 + 10000) - utilidadDe(v0, m.gasto14)) };
  const costoPorVentaExtra = v1 > v0 ? Math.round((10000 * (1 + costos.iva)) / (v1 - v0)) : null;

  // Lo aprendido de las fechas: los grupos que ya tuvieron días en los datos.
  const aprendido = cal ? Object.values(cal.grupos).filter(g => g.dias > 0)
    .map(g => ({ clave: g.clave, icono: g.icono, nombre: g.nombre, dias: g.dias, supuesto: redondear(g.prior - 1, 3), aprendido: redondear(g.mult - 1, 3) }))
    .sort((x, y) => Math.abs(y.aprendido) - Math.abs(x.aprendido)) : [];

  return {
    ok: true,
    fecha: fechaHoy, hora: redondear(hora, 2),
    hoy: {
      ventas: { probable: Math.round(ventas), min: minV, max: maxV, exacto: redondear(ventas, 2) },
      ingresos: { probable: Math.round(ventas * ticket), min: Math.round(minV * ticket), max: Math.round(maxV * ticket) },
      utilidad: { probable: Math.round(utilidadDe(ventas, gastoDia)), min: Math.round(utilidadDe(minV, gastoDia)), max: Math.round(utilidadDe(maxV, gastoDia)) },
      llevas: { ventas: pedidosAhora, esperadasAEstaHora: redondear(esperadasAhora, 1), gasto: Math.round(gastoAhora), visitasMeta: metaAhora, visitas: sesionesAhora, checkouts: ckAhora },
      gastoEstimado: Math.round(gastoDia), diaTipico: redondear(tipico, 1), sinRitmo: redondear(previa, 1),
      efectoFechas: redondear(calHoy.mult, 3), fechas: calHoy.grupos.map(g => ({ icono: g.icono, nombre: g.nombre, efecto: redondear(g.mult - 1, 3) })),
      avanceDelDia: redondear(avVentas, 3),
      // Para el registro: con esto, mañana se puede ver cuánto se equivocó sin su corrección y
      // rehacer el ritmo creyéndole más o menos (services/proyeccion-registro.js).
      piezas: { previa: redondear(previa, 3), correccion: redondear(nivel.mult, 4), av: redondear(avVentas, 4), resto: redondear(restoCk, 3), ritmo: redondear(ritmo, 4) },
    },
    factores,
    proximos7: { dias: proximos, ventas: redondear(acumulado, 1), gastoPorDia: Math.round(g7) },
    historial: hist.map(h => ({ fecha: h.fecha, real: h.real, proyectado: redondear(h.proyectado, 1), min: h.min, max: h.max, gasto: Math.round(h.gasto) })),
    precision: { dias: precision.dias, errorMedio: precision.errorMedio == null ? null : redondear(precision.errorMedio, 3), dentroDelRango: precision.dentroDelRango,
      efectividad: precision.efectividad == null ? null : redondear(precision.efectividad, 3) },
    simulador: { puntos, porCada10mil, costoPorVentaExtra, params, gastoMinProbado: Math.round(gMin), gastoMaxProbado: Math.round(gMax), gastoTipico: Math.round(m.gasto14) },
    calendario: { aprendido, diasUsados: cal ? cal.diasUsados : 0, desde: cal ? cal.desde : null },
    aprende: {
      nivel: { correccion: redondear(nivel.mult, 3), sesgo: redondear(nivel.sesgo, 3), fuerza: nivel.fuerza, dias: nivel.dias, diasReales: nivel.reales,
        vendido: nivel.vendido, proyectado: redondear(nivel.proyectado, 1),
        efectividadSin: nivel.efectividadSin == null ? null : redondear(nivel.efectividadSin, 3),
        efectividadCon: nivel.efectividadCon == null ? null : redondear(nivel.efectividadCon, 3) },
      ritmo: { creerle: creerRitmo.k, tomas: creerRitmo.tomas },
      rango: { bajo: redondear(rango.bajo, 3), alto: redondear(rango.alto, 3), de: rango.de },
    },
    avisos,
    modelo: {
      diasUsados: base.length, desde: base[0].fecha, hasta: base[base.length - 1].fecha,
      trafico: m.trafico ? { a: m.trafico.a, b: redondear(m.trafico.b, 3), confianza: redondear(m.trafico.confianza, 2), puntos: m.trafico.puntos,
        gastoMin: Math.round(m.trafico.gastoMin), gastoMax: Math.round(m.trafico.gastoMax) } : null,
      tendenciaAnuncios: redondear(m.tendencia, 3),
      visitasOtras: redondear(m.otras, 1), conversion14: redondear(m.conv14, 5), conversion3: redondear(m.conv3, 5),
      checkoutsPorVisita: m.ckPorVisita == null ? null : redondear(m.ckPorVisita, 4),
      diaSemana: Object.fromEntries(NOMBRES_DIA.map((n, i) => [n, redondear(m.dias[i], 2)])),
      ticket: Math.round(ticket), unidadesPorPedido: redondear(uPorPedido, 2), margenPorVenta: Math.round(margen), rango,
    },
  };
}

module.exports = { calcular, avanceDelDia, ajustarTrafico, aprenderCalendario, aprenderNivel, aprenderRitmo, diasParaAprender, NOMBRES_DIA, DIA_MS };
