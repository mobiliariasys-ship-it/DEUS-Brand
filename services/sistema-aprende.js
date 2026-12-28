'use strict';
// El sistema aprende en conjunto (pedido del dueño, 28-dic-2026: «creemos un conjunto de análisis como el que
// está, que identifica las mejoras de cada uno, pero mejor, con un mejor motor de aprendizaje de cambios en
// conjunto de nuestro sistema para tratar de unificar los datos e identificar cambios positivos para optimizar la
// absorción de datos y subir el % de conversión de ventas»; aprobó las dos partes: «dale arma las dos»).
//
// Parte 1, con las fichas por persona (services/fichas.js):
//  - Todo en la misma moneda: ventas y contactos por cada 1.000 personas, también en las pruebas de la ruleta
//    (que hasta ahora se miden en correos).
//  - El embudo de cada 1.000 personas, partiendo por Instagram (bajan hasta la compra, la abren, escriben sus
//    datos, aprietan pagar, compran) y cuántas dejan su correo o su contacto.
//  - Cada prueba comparando gente parecida: de dónde llegó (Meta, Google o el resto) y si entró por el navegador
//    de Instagram, Facebook o TikTok, que convierten muy distinto. Si por suerte a una versión le tocó más gente
//    de Instagram, no sale perjudicada. Cada grupo se suaviza hacia lo de su gente para que un grupo chico no
//    haga ruido.
//  - Combinaciones: avisa si una versión va mejor con una de otra prueba y peor con la otra (se estorban).
//  - Cuánto antes decide comparando gente parecida (la varianza que se ahorra), medido con los datos.
// Por ahora no cambia cómo deciden las pruebas: es una segunda mirada. Cuando haya semanas de fichas, se compara.
//
// Parte 2, la bitácora con números (services/datos/cambios.json y los eventos de cada día de metrics.js):
// cada día con cambios en la tienda, el checkout, la ruleta o los correos se mide en el paso que debía mover,
// TODOS JUNTOS en un mismo modelo: el nivel de cada día es el de antes más lo que movió cada día con cambios, y
// descuenta cuánta gente llegó de Meta y de Google, el gasto en Meta, el día de la semana y las fechas
// (services/calendario-ventas.js). Lo que se mueve solo de un día a otro (la suerte) se mide con los mismos datos
// y agranda la duda. Con cambios casi todos los días, muchas veces no alcanza para separarlos: ahí dice que no se
// nota, en vez de adivinar.

const { PRUEBAS } = require('./ruleta-pruebas');
const { BITS, versionesDe } = require('./fichas');

const { APP, CORREO_RULETA, CONTACTO_CHECKOUT, COMPRO } = BITS;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MIN_VERSION = 30;      // personas por versión para empezar a comparar
const SEGURO = 0.95;         // «va ganando», como en el motor de las pruebas
// Dos pruebas «se estorban» solo con 99% en los dos lados: con 14 pruebas hay 91 pares y con 90% saldrían una o
// dos falsas alarmas siempre (simulado con 54.000 fichas al azar: 3).
const SEGURO_COMBINACION = 0.99;
const MIN_COMBINACION = 40;  // personas en cada cruce de dos versiones
const FUENTES_META = new Set(['ig', 'fb', 'an', 'th', 'ad', 'instagram', 'facebook']);

// ── Números ──
function generador(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function semillaDe(texto) { let h = 2166136261; for (const c of String(texto)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function normal(r) { const u = r() || 1e-12, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function gamma(r, k) {
  if (k < 1) return gamma(r, k + 1) * Math.pow(r() || 1e-12, 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(r), v0 = 1 + c * x;
    if (v0 <= 0) continue;
    const v = v0 * v0 * v0, u = r() || 1e-12;
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function beta(r, a, b) { const x = gamma(r, a), y = gamma(r, b); return x + y > 0 ? x / (x + y) : a / (a + b); }
// Probabilidad de que una normal estándar quede bajo z (Abramowitz y Stegun 7.1.26, error < 2e-7).
function fi(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const e = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z / 2);
  return z >= 0 ? 1 - e / 2 : e / 2;
}
// La t de Student con nu grados de libertad (aproximación de Wallace): el ruido de cada día se estima con los
// mismos ~44 días, y con pocos días esa estimación también tiene suerte.
const ft = (t, nu) => fi(t * (1 - 1 / (4 * nu)) / Math.sqrt(1 + t * t / (2 * nu)));
const logit = p => Math.log(p / (1 - p));
const sigma = x => 1 / (1 + Math.exp(-x));

// Álgebra para matrices chicas (hasta unas 60 columnas): Cholesky.
function cholesky(A) {
  const n = A.length, L = A.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (s <= 1e-12) s = 1e-12; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
  }
  return L;
}
function resolver(L, b) {
  const n = L.length, y = new Float64Array(n), x = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
  for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
  return x;
}
function inversa(L) {
  const n = L.length, inv = [];
  for (let j = 0; j < n; j++) { const e = new Float64Array(n); e[j] = 1; inv.push(resolver(L, e)); }
  return inv; // simétrica: inv[j] es la columna j
}

// Regresión logística con priors normales y sobre-dispersión (cuasi-binomial): filas { y, n }, X filas de
// columnas, priors [{ m, sd }]. Devuelve los coeficientes, su covarianza y cuánto más ruido hay que el de la suerte
// pura (phi: 1 = solo suerte; 2 = el doble de varianza).
function ajustarLogit(filas, X, priors, { vueltas = 4, iter = 40 } = {}) {
  const p = priors.length, N = filas.length;
  const beta_ = Float64Array.from(priors.map(q => q.m));
  const D = priors.map(q => 1 / (q.sd * q.sd));
  let phi = 1, cov = null, df = 0;
  const armar = () => {
    const A = Array.from({ length: p }, () => new Float64Array(p)), g = new Float64Array(p), XtWX = Array.from({ length: p }, () => new Float64Array(p));
    let pearson = 0;
    for (let i = 0; i < N; i++) {
      const xi = X[i]; let eta = 0;
      for (let j = 0; j < p; j++) eta += xi[j] * beta_[j];
      const mu = sigma(eta), n = filas[i].n, w = n * mu * (1 - mu), res = filas[i].y - n * mu;
      pearson += w > 0 ? res * res / w : 0;
      for (let j = 0; j < p; j++) {
        if (!xi[j]) continue;
        g[j] += xi[j] * res / phi;
        for (let k = 0; k <= j; k++) if (xi[k]) XtWX[j][k] += xi[j] * xi[k] * w;
      }
    }
    for (let j = 0; j < p; j++) for (let k = 0; k <= j; k++) { XtWX[k][j] = XtWX[j][k]; A[j][k] = A[k][j] = XtWX[j][k] / phi + (j === k ? D[j] : 0); }
    for (let j = 0; j < p; j++) g[j] -= (beta_[j] - priors[j].m) * D[j];
    return { A, g, XtWX, pearson };
  };
  for (let v = 0; v < vueltas; v++) {
    for (let it = 0; it < iter; it++) {
      const { A, g } = armar();
      const paso = resolver(cholesky(A), g);
      let max = 0;
      for (let j = 0; j < p; j++) { const d = Math.max(-5, Math.min(5, paso[j])); beta_[j] += d; max = Math.max(max, Math.abs(d)); }
      if (max < 1e-9) break;
    }
    const { A, XtWX, pearson } = armar();
    cov = inversa(cholesky(A));
    df = 0;
    for (let j = 0; j < p; j++) for (let k = 0; k < p; k++) df += cov[k][j] * XtWX[k][j] / phi;
    const nuevo = Math.max(1, pearson / Math.max(1, N - df));
    if (Math.abs(nuevo - phi) < 0.01) { phi = nuevo; break; }
    phi = nuevo;
  }
  const { A } = armar();
  cov = inversa(cholesky(A));
  return { beta: Array.from(beta_), cov, phi, df };
}

// ── Textos ──
const miles = n => Math.round(n).toLocaleString('es-CL');
function decimal(x, d = 1) {
  const r = Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
  return (Object.is(r, -0) ? 0 : r).toFixed(r % 1 === 0 ? 0 : d).replace('.', ',');
}
const conSigno = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + decimal(Math.abs(x), d);
const pct = x => Math.min(99, Math.round(100 * x)) + '%';
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaCorta = f => Number(f.slice(8, 10)) + '-' + MESES[Number(f.slice(5, 7)) - 1];
function sumarDias(dia, n) {
  const t = Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
const diaSemana = f => new Date(f + 'T12:00:00Z').getUTCDay();

// ══ Parte 1: las fichas ══
const estratoDe = x => (x.f === 'i' || x.f === 'f' ? 'meta' : x.f === 'g' ? 'google' : 'resto') + (x.b & APP ? '-app' : '');
const NOMBRE_ESTRATO = { meta: 'Meta en Safari o Chrome', 'meta-app': 'Meta en su navegador', google: 'Google', 'google-app': 'Google en una app', resto: 'el resto', 'resto-app': 'el resto en una app' };
const SALIDAS = {
  ventas: x => (x.b & COMPRO ? 1 : 0),
  contactos: x => (x.b & (CORREO_RULETA | CONTACTO_CHECKOUT) ? 1 : 0),
  pagar: x => (x.p >= 4 ? 1 : 0),
};

// Compara las versiones de una prueba con gente parecida. cel[v][estrato] = { n, y }. Cada grupo de cada versión
// se suaviza hacia lo de su gente (con el peso de 2 personas) y se pondera por cuánta gente de ese grupo entró a
// la prueba. Devuelve la tasa de cada versión, la probabilidad de que cada una sea la mejor y cuánta varianza se
// ahorra comparando así (ahorro: 0,1 = decide con 10% menos gente).
function compararVersiones(cel, versiones, rng, M) {
  const est = new Set();
  for (const v of versiones) for (const s of Object.keys(cel[v] || {})) est.add(s);
  const estratos = [...est];
  let N = 0, Y = 0;
  const Ns = {}, Ys = {};
  for (const s of estratos) {
    Ns[s] = 0; Ys[s] = 0;
    for (const v of versiones) { const c = (cel[v] || {})[s]; if (c) { Ns[s] += c.n; Ys[s] += c.y; } }
    N += Ns[s]; Y += Ys[s];
  }
  if (!N) return null;
  const q = {}, w = {};
  for (const s of estratos) { q[s] = (Ys[s] + 0.5) / (Ns[s] + 1); w[s] = Ns[s] / N; }
  const qT = (Y + 0.5) / (N + 1);
  let dentro = 0;
  for (const s of estratos) dentro += w[s] * q[s] * (1 - q[s]);
  const ahorro = Math.max(0, 1 - dentro / (qT * (1 - qT)));
  const K = 2, gana = {}, suma = {}, draws = {};
  for (const v of versiones) { gana[v] = 0; suma[v] = 0; draws[v] = new Float64Array(M); }
  for (let m = 0; m < M; m++) {
    let mejor = null, max = -1;
    for (const v of versiones) {
      let t = 0;
      for (const s of estratos) {
        const c = (cel[v] || {})[s] || { n: 0, y: 0 };
        t += w[s] * beta(rng, c.y + K * q[s], c.n - c.y + K * (1 - q[s]));
      }
      draws[v][m] = t; suma[v] += t;
      if (t > max) { max = t; mejor = v; }
    }
    gana[mejor]++;
  }
  const out = {};
  for (const v of versiones) {
    const d = Float64Array.from(draws[v]).sort();
    out[v] = { tasa: suma[v] / M, bajo: d[Math.floor(0.05 * M)], alto: d[Math.floor(0.95 * M)], pMejor: gana[v] / M };
  }
  return { versiones: out, ahorro };
}

// Las fichas en números. pruebas: las definiciones de services/ruleta-pruebas.js.
function analizarFichas(fichas, { pruebas = PRUEBAS, M = 800, semilla = 'fichas' } = {}) {
  const lista = Array.isArray(fichas) ? fichas : [];
  const rng = generador(semillaDe(semilla + lista.length));
  const porPrefijo = {};
  for (const [k, d] of Object.entries(pruebas)) if (d.familia !== 'correos') porPrefijo[d.prefijo] = k;
  const grupos = { instagram: nuevoGrupo(), resto: nuevoGrupo(), todos: nuevoGrupo() };
  const conCorreo = { n: 0, y: 0 }, sinCorreo = { n: 0, y: 0 };
  const celdas = {}, pares = {};
  let desde = null, hasta = null;
  for (const x of lista) {
    if (!x) continue;
    if (x.d && (!desde || x.d < desde)) desde = x.d;
    if (x.d && (!hasta || x.d > hasta)) hasta = x.d;
    sumarGrupo(grupos.todos, x);
    sumarGrupo(x.f === 'i' ? grupos.instagram : grupos.resto, x);
    const compro = x.b & COMPRO ? 1 : 0;
    if (x.b & CORREO_RULETA) { conCorreo.n++; conCorreo.y += compro; } else { sinCorreo.n++; sinCorreo.y += compro; }
    if (!x.v) continue;
    const vs = versionesDe(x.v), s = estratoDe(x), mias = [];
    for (const [pf, v] of Object.entries(vs)) {
      const k = porPrefijo[pf];
      if (!k || !(v in pruebas[k].versiones)) continue;
      mias.push([k, v]);
      const c = ((celdas[k] = celdas[k] || {})[v] = celdas[k][v] || {});
      const e = c[s] = c[s] || { n: 0, ventas: 0, contactos: 0, pagar: 0 };
      e.n++; e.ventas += compro; e.contactos += SALIDAS.contactos(x); e.pagar += SALIDAS.pagar(x);
    }
    for (let i = 0; i < mias.length; i++) for (let j = i + 1; j < mias.length; j++) {
      const [a, b] = mias[i][0] < mias[j][0] ? [mias[i], mias[j]] : [mias[j], mias[i]];
      const t = (pares[a[0] + '|' + b[0]] = pares[a[0] + '|' + b[0]] || {});
      const c = t[a[1] + b[1]] = t[a[1] + b[1]] || { n: 0, ventas: 0, contactos: 0 };
      c.n++; c.ventas += compro; c.contactos += SALIDAS.contactos(x);
    }
  }
  const embudo = Object.entries(grupos).map(([clave, g]) => ({ clave, nombre: { instagram: 'Instagram', resto: 'El resto', todos: 'Todos' }[clave], ...cerrarGrupo(g) }));
  const resultado = {
    personas: lista.length, desde, hasta,
    embudo, valorContacto: valorContacto(conCorreo, sinCorreo),
    pruebas: [], combinaciones: null, rapidez: null,
  };
  const ahorros = [];
  for (const [k, d] of Object.entries(pruebas)) {
    if (d.familia === 'correos' || !celdas[k]) continue;
    const r = analizarPrueba(k, d, celdas[k], rng, M);
    if (r.ahorroVentas !== null) ahorros.push(r.ahorroVentas);
    resultado.pruebas.push(r);
  }
  resultado.combinaciones = combinaciones(pares, celdas, pruebas);
  ahorros.sort((a, b) => a - b);
  resultado.rapidez = ahorros.length
    ? { ahorro: ahorros[Math.floor(ahorros.length / 2)], pruebas: ahorros.length,
        texto: textoRapidez(ahorros[Math.floor(ahorros.length / 2)], ahorros.length) }
    : { ahorro: null, pruebas: 0, texto: 'Cuánto antes decide comparando gente parecida se mide cuando cada prueba tenga 100 personas por versión y algunas ventas.' };
  resultado.texto = textoFichas(resultado);
  return resultado;
}
function nuevoGrupo() { return { n: 0, caja: 0, abren: 0, datos: 0, pagar: 0, compran: 0, correoRuleta: 0, contactoCheckout: 0, contacto: 0, vuelven: 0 }; }
function sumarGrupo(g, x) {
  g.n++;
  if (x.p >= 1) g.caja++;
  if (x.p >= 2) g.abren++;
  if (x.p >= 3) g.datos++;
  if (x.p >= 4) g.pagar++;
  if (x.b & COMPRO) g.compran++;
  if (x.b & CORREO_RULETA) g.correoRuleta++;
  if (x.b & CONTACTO_CHECKOUT) g.contactoCheckout++;
  if (x.b & (CORREO_RULETA | CONTACTO_CHECKOUT)) g.contacto++;
  if (x.s >= 2) g.vuelven++;
}
function cerrarGrupo(g) {
  const pm = k => (g.n ? Math.round(1000 * g[k] / g.n) : 0);
  return { personas: g.n, cuentas: { ...g }, porMil: { caja: pm('caja'), abren: pm('abren'), datos: pm('datos'), pagar: pm('pagar'), compran: g.n ? Math.round(10000 * g.compran / g.n) / 10 : 0, correoRuleta: pm('correoRuleta'), contactoCheckout: pm('contactoCheckout'), contacto: pm('contacto'), vuelven: pm('vuelven') } };
}
function valorContacto(con, sin) {
  const texto = con.n < 30 || sin.n < 30
    ? 'Cuántas compras trae un correo de la ruleta se ve cuando haya más fichas.'
    : `De ${miles(con.n)} personas que dejaron su correo en la ruleta compraron ${miles(con.y)} (${decimal(100 * con.y / con.n)} de cada 100); de ${miles(sin.n)} que no lo dejaron, ${miles(sin.y)} (${decimal(100 * sin.y / sin.n)} de cada 100). Quien deja su correo ya venía más interesado: la diferencia no es todo mérito del correo.`;
  return { conCorreo: { personas: con.n, compraron: con.y }, sinCorreo: { personas: sin.n, compraron: sin.y }, texto };
}

function analizarPrueba(k, d, cel, rng, M) {
  const versiones = Object.keys(d.versiones).filter(v => cel[v]);
  const ruleta = !d.familia || d.familia === 'ruleta';
  const mide = ruleta ? 'contactos' : 'ventas';
  const filas = versiones.map(v => {
    const t = { n: 0, ventas: 0, contactos: 0, pagar: 0 };
    for (const e of Object.values(cel[v])) for (const c of Object.keys(t)) t[c] += e[c];
    return { version: v, corto: (d.cortos || {})[v] || v.toUpperCase(), personas: t.n, ventas: t.ventas, contactos: t.contactos, pagar: t.pagar,
             porMil: { ventas: t.n ? Math.round(10000 * t.ventas / t.n) / 10 : 0, contactos: t.n ? Math.round(1000 * t.contactos / t.n) : 0 } };
  });
  const minN = filas.length ? Math.min(...filas.map(f => f.personas)) : 0;
  const out = { clave: k, prefijo: d.prefijo, familia: d.familia || 'ruleta', nombre: d.nombre, mide, personas: filas.reduce((s, f) => s + f.personas, 0), versiones: filas, ahorroVentas: null };
  if (versiones.length < 2 || minN < MIN_VERSION) {
    out.estado = 'poco-dato';
    out.texto = versiones.length < 2
      ? `${d.nombre}: por ahora solo hay fichas de una versión.`
      : `${d.nombre}: van ${miles(out.personas)} personas; para comparar hacen falta ${MIN_VERSION} por versión (la que menos lleva va en ${minN}).`;
    return out;
  }
  for (const salida of ['ventas', 'contactos']) {
    const c = {};
    for (const v of versiones) { c[v] = {}; for (const [s, e] of Object.entries(cel[v])) c[v][s] = { n: e.n, y: e[salida] }; }
    const r = compararVersiones(c, versiones, rng, M);
    if (!r) continue;
    for (const f of filas) {
      const x = r.versiones[f.version];
      (f.ajustado = f.ajustado || {})[salida] = { porMil: Math.round(10000 * x.tasa) / 10, bajo: Math.round(10000 * x.bajo) / 10, alto: Math.round(10000 * x.alto) / 10 };
      (f.pMejor = f.pMejor || {})[salida] = Math.round(1000 * x.pMejor) / 1000;
    }
    if (salida === 'ventas' && filas.reduce((s, f) => s + f.ventas, 0) >= 5) out.ahorroVentas = Math.round(1000 * r.ahorro) / 1000;
  }
  const lider = filas.reduce((m, f) => ((f.pMejor || {})[mide] > ((m.pMejor || {})[mide] || -1) ? f : m), filas[0]);
  out.lider = lider.version;
  out.seguridad = (lider.pMejor || {})[mide] || 0;
  out.estado = out.seguridad >= SEGURO ? 'va-ganando' : 'comparando';
  out.texto = textoPrueba(d, filas, lider, mide, out.seguridad);
  return out;
}
function textoPrueba(d, filas, lider, mide, seg) {
  const cuenta = f => mide === 'ventas'
    ? `compraron ${miles(f.ventas)} de ${miles(f.personas)} (${decimal(f.ajustado.ventas.porMil)} por cada 1.000)`
    : `dejaron su correo o su contacto ${miles(f.contactos)} de ${miles(f.personas)} (${decimal(f.ajustado.contactos.porMil, 0)} por cada 1.000)`;
  const otros = filas.filter(f => f !== lider).map(f => `con ${f.corto}, ${cuenta(f)}`).join('; ');
  const extra = mide === 'contactos' && filas.some(f => f.ventas)
    ? ` En ventas: ${filas.map(f => `${f.corto} ${decimal(f.ajustado.ventas.porMil)}`).join(', ')} por cada 1.000.` : '';
  const que = seg >= SEGURO ? 'Va ganando' : 'Por ahora adelante';
  return `${d.nombre}: ${que} ${lider.corto}, comparando gente parecida: ${cuenta(lider)}; ${otros}. Seguridad ${pct(seg)}.${extra}`;
}
function textoRapidez(ahorro, n) {
  if (ahorro < 0.03) return `Comparar gente parecida casi no acelera las pruebas (en ${n === 1 ? 'la prueba con datos' : 'las ' + n + ' pruebas con datos'}, la duda baja menos de 3%): su valor es que no se deja engañar si a una versión le tocó más gente de Instagram.`;
  return `Comparando gente parecida, la duda baja ${pct(ahorro)}: decide con ${pct(ahorro)} menos gente (${n === 1 ? 'en la prueba con datos' : 'la mitad de las ' + n + ' pruebas con datos'}).`;
}

// Combinaciones: con las dos versiones con más gente de cada prueba, ¿la que conviene de una cambia según la
// versión de la otra? Solo se dice si es así con 99% de seguridad en los dos lados.
function combinaciones(pares, celdas, pruebas) {
  let revisadas = 0, conDato = 0;
  const sePisan = [];
  const principales = k => Object.entries(celdas[k] || {})
    .map(([v, e]) => [v, Object.values(e).reduce((s, x) => s + x.n, 0)]).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]).sort();
  for (const [par, t] of Object.entries(pares)) {
    const [ka, kb] = par.split('|');
    const va = principales(ka), vb = principales(kb);
    if (va.length < 2 || vb.length < 2) continue;
    revisadas++;
    const salida = (!pruebas[ka].familia && !pruebas[kb].familia) ? 'contactos' : 'ventas';
    const c = (a, b) => t[a + b] || { n: 0, ventas: 0, contactos: 0 };
    const cel = [[c(va[0], vb[0]), c(va[1], vb[0])], [c(va[0], vb[1]), c(va[1], vb[1])]];
    const total = cel.flat().reduce((s, x) => s + x[salida], 0);
    if (cel.flat().some(x => x.n < MIN_COMBINACION) || total < 10) continue;
    conDato++;
    const N = cel.flat().reduce((s, x) => s + x.n, 0), q = (total + 0.5) / (N + 1);
    // Con la normal (de las Beta de cada cruce): más precisa que sortear en las colas de 99%.
    const mv = x => { const a = x[salida] + 2 * q, b = x.n - x[salida] + 2 * (1 - q), t = a + b; return [a / t, a * b / (t * t * (t + 1))]; };
    const gana = fila => { const [m0, v0] = mv(fila[0]), [m1, v1] = mv(fila[1]); return fi((m0 - m1) / Math.sqrt(v0 + v1)); };
    const a0 = gana(cel[0]), a1 = gana(cel[1]);
    if ((a0 >= SEGURO_COMBINACION && a1 <= 1 - SEGURO_COMBINACION) || (a0 <= 1 - SEGURO_COMBINACION && a1 >= SEGURO_COMBINACION)) {
      const da = pruebas[ka], db = pruebas[kb], ca = v => (da.cortos || {})[v] || v.toUpperCase(), cb = v => (db.cortos || {})[v] || v.toUpperCase();
      const [conB0, conB1] = a0 >= SEGURO_COMBINACION ? [va[0], va[1]] : [va[1], va[0]];
      sePisan.push({ a: ka, b: kb, salida, seguridad: Math.round(1000 * Math.min(Math.max(a0, 1 - a0), Math.max(a1, 1 - a1))) / 1000,
        texto: `«${da.nombre}» y «${db.nombre}» se estorban: con ${cb(vb[0])} ${salida === 'ventas' ? 'vende más' : 'junta más contactos'} ${ca(conB0)}, y con ${cb(vb[1])}, ${ca(conB1)}.` });
    }
  }
  const texto = sePisan.length ? sePisan.map(x => x.texto).join(' ')
    : conDato ? `Revisé ${conDato} ${conDato === 1 ? 'par' : 'pares'} de pruebas con datos: ninguna se estorba con otra.`
    : 'Para ver si dos pruebas se estorban hacen falta unas 40 personas en cada cruce de sus versiones: todavía no.';
  return { revisadas, conDato, sePisan, texto };
}

function textoFichas(r) {
  if (r.personas < 50) return `Las fichas empezaron a juntarse${r.desde ? ' el ' + fechaCorta(r.desde) : ''}: van ${miles(r.personas)} personas. Las primeras lecturas salen con unos días de datos.`;
  const ig = r.embudo.find(g => g.clave === 'instagram'), todos = r.embudo.find(g => g.clave === 'todos');
  const linea = (g, quien) => `De cada 1.000 personas que llegan ${quien}, ${miles(g.porMil.caja)} bajan hasta la compra, ${miles(g.porMil.abren)} la abren, ${miles(g.porMil.datos)} escriben sus datos, ${miles(g.porMil.pagar)} aprietan pagar y ${decimal(g.porMil.compran)} compran; ${miles(g.porMil.contacto)} dejan su correo o su contacto.`;
  return [
    ig && ig.personas >= 50 ? linea(ig, 'por Instagram') : null,
    linea(todos, ig && ig.personas >= 50 ? 'por todas partes' : 'a la tienda'),
  ].filter(Boolean).join(' ');
}

// ══ Parte 2: la bitácora con números ══
// Los días completos con sus cuentas (de metrics.conductaPorDia). gasto: { fecha: $ } de Meta (si se tiene para
// todos los días); calendario(fecha): el factor de las fechas de services/calendario-ventas.js (1 = un día normal).
function diasDeConducta(conducta, { hoy, gasto = null, calendario = null } = {}) {
  return Object.keys(conducta || {}).filter(f => FECHA.test(f) && (!hoy || f < hoy)).sort().map(fecha => {
    const x = conducta[fecha] || {}, n = k => Math.max(0, Number(x[k]) || 0);
    let visitas = 0, meta = 0, google = 0;
    for (const [k, v] of Object.entries(x)) {
      if (!k.startsWith('fuente:')) continue;
      const c = Math.max(0, Number(v) || 0), f = k.slice(7);
      visitas += c;
      if (FUENTES_META.has(f)) meta += c; else if (f === 'google' || f === 'buscador') google += c;
    }
    let cal = 1;
    try { cal = calendario ? Number(calendario(fecha)) || 1 : 1; } catch (e) { cal = 1; }
    const d = { fecha, visitas, meta, google, precio: n('hito:precio'), abrio: n('co:1abrio'), datos: n('co:2datos'), pagar: n('co:4pago'), ventas: n('co:5pago'), contactos: n('accion:ruleta-giro'), calendario: cal };
    if (gasto && gasto[fecha] !== undefined && gasto[fecha] !== null) d.gasto = Math.max(0, Number(gasto[fecha]) || 0);
    return d;
  }).filter(d => d.visitas > 0);
}

// Qué mide cada número del embudo diario. por: de cada cuántos se dice. cortes: días en que cambió cómo se cuenta
// (el 27-dic-2026 «hito:precio» pasó a contar quién baja hasta la caja de compra, no quién ve el precio).
const METRICAS = {
  ventas: { num: 'ventas', den: 'visitas', por: 1000, nombre: 'ventas por cada 1.000 visitas', corto: 'las ventas' },
  precio: { num: 'precio', den: 'visitas', por: 1000, nombre: 'bajan hasta la compra, de cada 1.000 visitas', corto: 'los que bajan hasta la compra', cortes: ['2026-12-27'] },
  abrio: { num: 'abrio', den: 'visitas', por: 1000, nombre: 'abren la compra, de cada 1.000 visitas', corto: 'los que abren la compra' },
  pagar: { num: 'pagar', den: 'abrio', por: 100, nombre: 'aprietan pagar, de cada 100 que abren la compra', corto: 'los que aprietan pagar' },
  cierre: { num: 'ventas', den: 'pagar', por: 100, nombre: 'pagan, de cada 100 que aprietan pagar', corto: 'los que terminan de pagar' },
  contactos: { num: 'contactos', den: 'visitas', por: 1000, nombre: 'dejan su correo en la ruleta, de cada 1.000 visitas', corto: 'los correos de la ruleta' },
};
// El paso que debía mover cada parte (además de las ventas, que se miran siempre).
const DE_AREA = { tienda: ['precio', 'abrio'], checkout: ['pagar', 'cierre'], ruleta: ['contactos', 'abrio'], correos: [] };
const AREAS_MEDIDAS = Object.keys(DE_AREA);
const NOMBRE_AREA = { tienda: 'tienda', checkout: 'checkout', ruleta: 'ruleta', correos: 'correos' };
// Cuánto puede mover un día con cambios, antes de ver los datos (±50%). Simulado con los días reales: sin ningún
// efecto, dice «subió» o «bajó» en 1 de cada 1.000 días; con 0,2 no detectaba ni una caída de 40%.
const TAU = 0.5;
const SEGURO_BITACORA = 0.95;
// De una semana a la otra se mira en las dos direcciones a la vez: con 95% saldría una falsa alarma en 1 de cada
// 10 semanas (simulado). Con 99%, en 1 de cada 50.
const SEGURO_SEMANA = 0.99;
const MIN_DESPUES = 3;

// El modelo de una métrica con todos los días con cambios juntos.
function modeloMetrica(clave, dias, diasCambio, { tau = TAU } = {}) {
  const m = METRICAS[clave];
  const filas = dias.filter(d => d[m.den] > 0).map(d => ({ fecha: d.fecha, y: Math.min(d[m.num], d[m.den]), n: d[m.den], d }));
  if (filas.length < 10) return null;
  const Y = filas.reduce((s, f) => s + f.y, 0), N = filas.reduce((s, f) => s + f.n, 0);
  if (Y < 5) return null;
  const media = k => filas.reduce((s, f) => s + k(f.d), 0) / filas.length;
  const metaM = media(d => d.meta / d.visitas), googleM = media(d => d.google / d.visitas);
  const conGasto = filas.every(f => f.d.gasto !== undefined);
  const gastoM = conGasto ? media(d => Math.log(1 + d.gasto)) : 0, calM = media(d => Math.log(d.calendario || 1));
  const cortes = (m.cortes || []).filter(c => filas.some(f => f.fecha < c) && filas.some(f => f.fecha >= c));
  const primero = filas[0].fecha, ultimo = filas[filas.length - 1].fecha;
  const cambios = diasCambio.filter(c => c > primero && c <= ultimo && !cortes.includes(c));
  const priors = [{ m: logit((Y + 0.5) / (N + 1)), sd: 10 }, { m: 0, sd: 4 }, { m: 0, sd: 4 }];
  if (conGasto) priors.push({ m: 0, sd: 1 });
  for (let w = 1; w <= 6; w++) priors.push({ m: 0, sd: 0.3 });
  priors.push({ m: 0, sd: 1 });
  for (let i = 0; i < cortes.length; i++) priors.push({ m: 0, sd: 3 });
  const desdeCambios = priors.length;
  for (let i = 0; i < cambios.length; i++) priors.push({ m: 0, sd: tau });
  const escalon = (f, c) => (f < c ? 0 : f === c ? 0.5 : 1);
  const X = filas.map(f => {
    const d = f.d, x = [1, d.meta / d.visitas - metaM, d.google / d.visitas - googleM];
    if (conGasto) x.push(Math.log(1 + d.gasto) - gastoM);
    const w = diaSemana(f.fecha);
    for (let k = 1; k <= 6; k++) x.push(w === k ? 1 : 0);
    x.push(Math.log(d.calendario || 1) - calM);
    for (const c of cortes) x.push(f.fecha >= c ? 1 : 0);
    for (const c of cambios) x.push(escalon(f.fecha, c));
    return x;
  });
  const ajuste = ajustarLogit(filas, X, priors);
  const nu = Math.max(3, filas.length - ajuste.df);
  const efectos = {};
  cambios.forEach((c, i) => {
    const j = desdeCambios + i, delta = ajuste.beta[j], sd = Math.sqrt(Math.max(1e-12, ajuste.cov[j][j]));
    const antes = filas.filter(f => f.fecha < c && f.fecha >= sumarDias(c, -7)), despues = filas.filter(f => f.fecha > c && f.fecha <= sumarDias(c, 7));
    const tasa = l => { const y = l.reduce((s, f) => s + f.y, 0), n = l.reduce((s, f) => s + f.n, 0); return n ? y / n : null; };
    const p0 = tasa(antes) || (Y + 0.5) / (N + 1), base = Math.min(0.999, Math.max(0.0005, p0));
    const aPor = p => Math.round(10 * m.por * p) / 10;
    const ef = (delta_) => aPor(sigma(logit(base) + delta_) - base);
    // ¿Sigue ahí una semana después, comparado con la semana de antes? Lo que movieron todos los días con cambios
    // entre 6 días antes y 6 después. Un pico de un solo día se lee como una subida y una bajada al día siguiente:
    // sumadas, no queda nada.
    const semana = cambios.map((x, k) => (x >= sumarDias(c, -6) && x <= sumarDias(c, 6) ? desdeCambios + k : -1)).filter(k => k >= 0);
    let dSem = 0, vSem = 0;
    for (const a of semana) { dSem += ajuste.beta[a]; for (const b of semana) vSem += ajuste.cov[a][b]; }
    efectos[c] = {
      efecto: ef(delta), bajo: ef(delta - 1.645 * sd), alto: ef(delta + 1.645 * sd),
      semanaDespues: { efecto: ef(dSem), seguridad: Math.round(1000 * ft(dSem / Math.sqrt(Math.max(1e-12, vSem)), nu)) / 1000, conOtrosDias: semana.length - 1 },
      antes: tasa(antes) === null ? null : aPor(tasa(antes)), despues: tasa(despues) === null ? null : aPor(tasa(despues)),
      base: aPor(base), conCambio: aPor(sigma(logit(base) + delta)),
      seguridad: Math.round(1000 * ft(delta / sd, nu)) / 1000, diasDespues: filas.filter(f => f.fecha > c).length,
    };
  });
  return { clave, filas: filas.length, desde: primero, hasta: ultimo, ruido: Math.round(100 * ajuste.phi) / 100, conGasto, cortes, efectos };
}

// El nivel de cada semana (de lunes a domingo), descontando lo de afuera: la mezcla de Meta y Google, el gasto,
// el día de la semana y las fechas. Con cambios casi todos los días, la semana es la unidad que las ventas
// alcanzan a medir: un día con ~8 ventas no se puede separar del de al lado.
const lunesDe = f => sumarDias(f, -((diaSemana(f) + 6) % 7));
function semanasMetrica(clave, dias) {
  const m = METRICAS[clave];
  const filas = dias.filter(d => d[m.den] > 0).map(d => ({ fecha: d.fecha, y: Math.min(d[m.num], d[m.den]), n: d[m.den], d }));
  if (filas.length < 10) return null;
  const Y = filas.reduce((s, f) => s + f.y, 0), N = filas.reduce((s, f) => s + f.n, 0);
  if (Y < 5) return null;
  const semanas = [...new Set(filas.map(f => lunesDe(f.fecha)))].sort();
  const media = k => filas.reduce((s, f) => s + k(f.d), 0) / filas.length;
  const metaM = media(d => d.meta / d.visitas), googleM = media(d => d.google / d.visitas);
  const conGasto = filas.every(f => f.d.gasto !== undefined);
  const gastoM = conGasto ? media(d => Math.log(1 + d.gasto)) : 0, calM = media(d => Math.log(d.calendario || 1));
  const cortes = (m.cortes || []).filter(c => filas.some(f => f.fecha < c) && filas.some(f => f.fecha >= c));
  const l0 = logit((Y + 0.5) / (N + 1));
  const priors = semanas.map(() => ({ m: l0, sd: 1.5 }));
  priors.push({ m: 0, sd: 4 }, { m: 0, sd: 4 });
  if (conGasto) priors.push({ m: 0, sd: 1 });
  const desdeDia = priors.length;
  for (let w = 1; w <= 6; w++) priors.push({ m: 0, sd: 0.3 });
  priors.push({ m: 0, sd: 1 });
  for (let i = 0; i < cortes.length; i++) priors.push({ m: 0, sd: 3 });
  const X = filas.map(f => {
    const d = f.d, x = semanas.map(w => (w === lunesDe(f.fecha) ? 1 : 0));
    x.push(d.meta / d.visitas - metaM, d.google / d.visitas - googleM);
    if (conGasto) x.push(Math.log(1 + d.gasto) - gastoM);
    const w = diaSemana(f.fecha);
    for (let k = 1; k <= 6; k++) x.push(w === k ? 1 : 0);
    x.push(Math.log(d.calendario || 1) - calM);
    for (const c of cortes) x.push(f.fecha >= c ? 1 : 0);
    return x;
  });
  const a = ajustarLogit(filas, X, priors);
  const nu = Math.max(3, filas.length - a.df);
  const p = priors.length, aPor = x => Math.round(10 * m.por * x) / 10;
  // El nivel de una semana es su intercepto más el promedio de los días de la semana (y lo de después del corte,
  // si la semana ya quedó después): así se compara una semana completa con otra.
  const vector = i => {
    const c = new Float64Array(p); c[i] = 1;
    for (let k = 0; k < 6; k++) c[desdeDia + k] = 1 / 7;
    cortes.forEach((corte, j) => { if (semanas[i] >= lunesDe(corte) && semanas[i] >= corte) c[p - cortes.length + j] = 1; });
    return c;
  };
  const media_ = c => c.reduce((s, x, j) => s + x * a.beta[j], 0);
  const varianza = (c1, c2) => { let v = 0; for (let j = 0; j < p; j++) for (let k = 0; k < p; k++) v += c1[j] * a.cov[j][k] * c2[k]; return v; };
  const out = semanas.map((w, i) => {
    const c = vector(i), eta = media_(c), sd = Math.sqrt(Math.max(1e-12, varianza(c, c)));
    const suyas = filas.filter(f => lunesDe(f.fecha) === w);
    const crudo = suyas.reduce((s, f) => s + f.y, 0) / suyas.reduce((s, f) => s + f.n, 0);
    const r = { lunes: w, dias: suyas.length, nivel: aPor(sigma(eta)), bajo: aPor(sigma(eta - 1.645 * sd)), alto: aPor(sigma(eta + 1.645 * sd)), crudo: aPor(crudo), eta, c };
    return r;
  });
  for (let i = 1; i < out.length; i++) {
    const c = out[i].c.map((x, j) => x - out[i - 1].c[j]);
    const sd = Math.sqrt(Math.max(1e-12, varianza(c, c)));
    out[i].frenteAnterior = { seguridad: Math.round(1000 * ft((out[i].eta - out[i - 1].eta) / sd, nu)) / 1000 };
  }
  return { clave, ruido: Math.round(100 * a.phi) / 100, conGasto, semanas: out.map(({ eta, c, ...r }) => r) };
}

function veredictoDe(e) {
  if (!e) return 'sin-dato';
  if (e.diasDespues < MIN_DESPUES) return 'pronto';
  const sem = e.semanaDespues ? e.semanaDespues.seguridad : e.seguridad;
  if (e.seguridad >= SEGURO_BITACORA && sem >= SEGURO_BITACORA) return 'subio';
  if (e.seguridad <= 1 - SEGURO_BITACORA && sem <= 1 - SEGURO_BITACORA) return 'bajo';
  return 'no-se-nota';
}
function textoMetrica(clave, e, v) {
  const m = METRICAS[clave], u = m.por === 1000 ? 'por cada 1.000 visitas' : m.por === 100 && clave === 'pagar' ? 'de cada 100 que abren la compra' : 'de cada 100 que aprietan pagar';
  if (v === 'pronto') return `${m.corto}: todavía es pronto (${e.diasDespues === 1 ? 'hay 1 día' : 'hay ' + e.diasDespues + ' días'} completos después; hacen falta ${MIN_DESPUES})`;
  if (v === 'subio' || v === 'bajo') return `${m.corto} ${v === 'subio' ? 'subieron' : 'bajaron'}: de ${decimal(e.base)} a ${decimal(e.conCambio)} ${u} (seguridad ${pct(v === 'subio' ? e.seguridad : 1 - e.seguridad)})`;
  return `${m.corto}: no se nota (entre ${conSigno(e.bajo)} y ${conSigno(e.alto)} ${u})`;
}

// cambios: las entradas de services/datos/cambios.json. hoy: el día de hoy en Chile (no se mide: no ha terminado).
function bitacora(dias, cambios, { hoy = null, tau = TAU } = {}) {
  const lista = (Array.isArray(dias) ? dias : []).filter(d => d && FECHA.test(d.fecha) && (!hoy || d.fecha < hoy));
  const porDia = {};
  let sinMedir = 0;
  for (const c of Array.isArray(cambios) ? cambios : []) {
    if (!c || !FECHA.test(c.fecha || '')) continue;
    if (!AREAS_MEDIDAS.includes(c.area)) { sinMedir++; continue; }
    const g = porDia[c.fecha] = porDia[c.fecha] || { fecha: c.fecha, areas: {}, cambios: [] };
    g.areas[c.area] = (g.areas[c.area] || 0) + 1;
    g.cambios.push({ area: c.area, cambio: String(c.cambio || '').slice(0, 400) });
  }
  const diasCambio = Object.keys(porDia).sort();
  const modelos = {};
  for (const k of Object.keys(METRICAS)) modelos[k] = lista.length ? modeloMetrica(k, lista, diasCambio, { tau }) : null;
  const primero = lista.length ? lista[0].fecha : null, ultimo = lista.length ? lista[lista.length - 1].fecha : null;
  const semanas = lista.length ? armarSemanas(lista, porDia) : [];
  const salida = [];
  for (const fecha of diasCambio) {
    const g = porDia[fecha], n = g.cambios.length;
    const metricas = ['ventas', ...new Set(Object.keys(g.areas).flatMap(a => DE_AREA[a] || []))];
    const r = { fecha, n, areas: g.areas, cambios: g.cambios, metricas: {} };
    if (!primero || fecha <= primero) { r.veredicto = 'sin-dato'; r.texto = `${fechaCorta(fecha)}: no hay días de antes con datos para comparar.`; salida.push(r); continue; }
    for (const k of metricas) {
      const mod = modelos[k];
      const e = mod && mod.efectos[fecha];
      if (k === 'precio' && (METRICAS.precio.cortes || []).includes(fecha)) { r.metricas[k] = { veredicto: 'no-se-puede', texto: 'ese día cambió cómo se cuenta quién baja hasta la compra: no se puede comparar con antes' }; continue; }
      if (!e) {
        const pronto = ultimo && fecha >= ultimo;
        r.metricas[k] = { veredicto: pronto ? 'pronto' : 'sin-dato', texto: pronto ? `${METRICAS[k].corto}: todavía es pronto (todavía no hay días completos después)` : `${METRICAS[k].corto}: sin datos suficientes` };
        continue;
      }
      const v = veredictoDe(e);
      r.metricas[k] = { ...e, veredicto: v, texto: textoMetrica(k, e, v) };
    }
    r.veredicto = r.metricas.ventas ? r.metricas.ventas.veredicto : 'sin-dato';
    const areas = Object.entries(g.areas).map(([a, c]) => `${NOMBRE_AREA[a]} ${c}`).join(', ');
    const pasos = metricas.slice(1).map(k => r.metricas[k]).filter(x => x && (x.veredicto === 'subio' || x.veredicto === 'bajo')).map(x => x.texto);
    r.texto = `${fechaCorta(fecha)} (${n === 1 ? '1 cambio' : n + ' cambios'}: ${areas}): ${r.metricas.ventas ? r.metricas.ventas.texto : 'sin datos de ventas'}${pasos.length ? '. ' + pasos.join('. ') : ''}.`;
    salida.push(r);
  }
  const subieron = salida.filter(x => x.veredicto === 'subio'), bajaron = salida.filter(x => x.veredicto === 'bajo');
  const medidos = salida.filter(x => ['subio', 'bajo', 'no-se-nota'].includes(x.veredicto));
  const ruido = modelos.ventas ? modelos.ventas.ruido : null;
  const texto = !medidos.length
    ? 'Todavía no hay días con cambios que se puedan medir con días de antes y de después.'
    : `De ${medidos.length} días con cambios que ya se pueden medir, las ventas subieron después de ${subieron.length === 1 ? '1' : subieron.length} (${subieron.length ? subieron.map(x => fechaCorta(x.fecha)).join(', ') : 'ninguno'}), bajaron después de ${bajaron.length} (${bajaron.length ? bajaron.map(x => fechaCorta(x.fecha)).join(', ') : 'ninguno'}) y en ${medidos.length - subieron.length - bajaron.length} no se nota.${ruido && ruido >= 1.5 ? ` De un día a otro las ventas se mueven ${decimal(ruido)} veces más de lo que daría la pura suerte: por eso cuesta separar un cambio de otro.` : ''}`;
  return {
    desde: primero, hasta: ultimo, diasConDatos: lista.length, diasConCambios: diasCambio.length, cambiosSinMedir: sinMedir,
    metodo: 'Todos los días con cambios se miden juntos en un mismo modelo: el nivel de cada día es el de antes más lo que movió cada día con cambios, descontando cuánta gente llegó de Meta y de Google, el gasto en Meta, el día de la semana y las fechas como Navidad. Lo que se mueve solo de un día a otro se mide con los mismos datos y agranda la duda. Solo se dice «subió» o «bajó» con 95% de seguridad; si no, «no se nota». Los cambios del mismo día van juntos: con datos por día no se pueden separar.',
    modelos: Object.fromEntries(Object.entries(modelos).filter(([, v]) => v).map(([k, v]) => [k, { filas: v.filas, desde: v.desde, hasta: v.hasta, ruido: v.ruido, conGasto: v.conGasto, cortes: v.cortes }])),
    semanas,
    dias: salida.reverse(),
    senales: salida.flatMap(x => Object.entries(x.metricas).filter(([k, e]) => k !== 'ventas' && (e.veredicto === 'subio' || e.veredicto === 'bajo'))
      .map(([k, e]) => ({ fecha: x.fecha, metrica: k, veredicto: e.veredicto, texto: `${fechaCorta(x.fecha)}: ${e.texto}` }))),
    subieron: subieron.map(x => x.fecha), bajaron: bajaron.map(x => x.fecha),
    texto: [textoSemanas(semanas), texto].filter(Boolean).join(' '),
  };
}

// Las semanas con sus niveles y los cambios que se hicieron en cada una.
const DE_SEMANA = ['ventas', 'abrio', 'pagar', 'contactos'];
function armarSemanas(lista, porDia) {
  const por = {};
  for (const k of DE_SEMANA) { const r = semanasMetrica(k, lista); if (r) for (const w of r.semanas) (por[w.lunes] = por[w.lunes] || {})[k] = w; }
  return Object.keys(por).sort().map(lunes => {
    const domingo = sumarDias(lunes, 6), areas = {};
    let n = 0;
    for (const [f, g] of Object.entries(porDia)) if (f >= lunes && f <= domingo) for (const [a, c] of Object.entries(g.areas)) { areas[a] = (areas[a] || 0) + c; n += c; }
    const metricas = {};
    for (const [k, w] of Object.entries(por[lunes])) {
      const s = w.frenteAnterior ? w.frenteAnterior.seguridad : null;
      metricas[k] = { ...w, veredicto: s === null ? 'primera' : s >= SEGURO_SEMANA ? 'subio' : s <= 1 - SEGURO_SEMANA ? 'bajo' : 'no-se-nota' };
    }
    return { lunes, cambios: n, areas, metricas, veredicto: metricas.ventas ? metricas.ventas.veredicto : 'sin-dato' };
  });
}
function textoSemanas(semanas) {
  const conVentas = semanas.filter(w => w.metricas.ventas);
  if (conVentas.length < 2) return '';
  const lista = conVentas.map(w => `${fechaCorta(w.lunes)} ${decimal(w.metricas.ventas.nivel)}`).join(' · ');
  const movidas = conVentas.filter(w => w.veredicto === 'subio' || w.veredicto === 'bajo');
  const notas = movidas.map(w => `la del ${fechaCorta(w.lunes)} ${w.veredicto === 'subio' ? 'subió' : 'bajó'} frente a la anterior (seguridad ${pct(w.veredicto === 'subio' ? w.metricas.ventas.frenteAnterior.seguridad : 1 - w.metricas.ventas.frenteAnterior.seguridad)}; esa semana hubo ${w.cambios} ${w.cambios === 1 ? 'cambio' : 'cambios'})`);
  return `Descontando lo de afuera, de cada 1.000 visitas compraron por semana (desde el lunes): ${lista}. ${notas.length ? 'De una semana a otra, ' + notas.join('; ') + '.' : 'De una semana a la siguiente, ningún cambio alcanza 99% de seguridad.'}`;
}

// Todo junto, para el panel, la IA DEUS y /admin/metricas/sistema-aprende.
function resumen({ fichas = [], dias = [], cambios = [], hoy = null, pruebas = PRUEBAS, M = 800 } = {}) {
  const f = analizarFichas(fichas, { pruebas, M, semilla: 'fichas' + (hoy || '') });
  const b = bitacora(dias, cambios, { hoy });
  return { hoy, fichas: f, bitacora: b, texto: [f.texto, b.texto].filter(Boolean).join(' ') };
}

// Lo mismo, corto, para la IA DEUS (herramienta sistema_aprende): los textos y los números que importan.
function paraLaIA(r) {
  if (!r) return null;
  const f = r.fichas || {}, b = r.bitacora || {};
  return {
    hoy: r.hoy,
    comoLeerlo: 'Las fichas son una por persona (anónimas): sirven para comparar las versiones de cada prueba con gente parecida y en la misma moneda (ventas y contactos por cada 1.000 personas). La bitácora mide cada día con cambios en el paso que debía mover, todos juntos en un mismo modelo. Explícaselo al dueño en personas, partiendo por Instagram. «No se nota» no es «no sirvió»: con ~8 ventas al día y cambios casi a diario, un día no se separa del otro.',
    fichas: {
      personas: f.personas, desde: f.desde, texto: f.texto,
      embudo: (f.embudo || []).map(g => ({ quien: g.nombre, personas: g.personas, porMil: g.porMil })),
      valorContacto: f.valorContacto && f.valorContacto.texto,
      pruebas: (f.pruebas || []).map(p => ({ prueba: p.nombre, estado: p.estado, mide: p.mide, texto: p.texto })),
      combinaciones: f.combinaciones && f.combinaciones.texto,
      rapidez: f.rapidez && f.rapidez.texto,
    },
    bitacora: {
      texto: b.texto, metodo: b.metodo,
      semanas: (b.semanas || []).map(w => ({ semana: w.lunes, cambios: w.cambios, ventasPorMil: w.metricas.ventas && w.metricas.ventas.nivel, veredicto: w.veredicto })),
      dias: (b.dias || []).slice(0, 20).map(d => ({ fecha: d.fecha, cambios: d.n, veredicto: d.veredicto, texto: d.texto })),
      senales: (b.senales || []).map(x => x.texto),
    },
  };
}

module.exports = {
  paraLaIA,
  METRICAS, DE_AREA, TAU, MIN_VERSION, SEGURO, SEGURO_COMBINACION, SEGURO_BITACORA, SEGURO_SEMANA,
  generador, beta, fi, ajustarLogit, compararVersiones, analizarFichas, diasDeConducta, bitacora, modeloMetrica, semanasMetrica, lunesDe, resumen, estratoDe, NOMBRE_ESTRATO,
};
