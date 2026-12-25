'use strict';
// La ruleta aprende sola (pedido del dueño, 23-dic-2026: «que se retroalimente para darme mejores
// resultados en absorción de datos»; las dos pruebas las aprobó ese mismo día: «dale hacelo»).
//
// Corren dos pruebas a la vez. A cada visitante le toca al azar una versión de cada una y siempre
// ve esa misma (la página la guarda en su navegador):
//  - momento: cuándo se abre sola la ruleta al entrar. a = a los 3 s (la de antes), b = a los
//    10 s, c = al bajar a las reseñas (la primera sección que no se ve al entrar: el precio ya
//    está en la primera pantalla) o a los 20 s. Se mide en correos por cada 100 visitantes nuevos
//    (los que todavía no la han visto y se quedan al menos 3 s): si se abre más tarde la ven menos
//    personas, y lo que importa son los correos en total.
//  - mensaje: a = el giro de regalo es sorpresa (la de antes), b = se anuncia antes de pedir el
//    correo («🎁 2 giros gratis»). Se mide en correos por cada 100 que ven la ruleta.
//
// Cada día reparte las visitas nuevas según la probabilidad de que cada versión sea la mejor
// (muestreo de Thompson con lo juntado hasta ayer), sin bajar ninguna de 10%. Antes de tener 150
// por versión reparte parejo. Cuando una es la mejor con 95% de seguridad tres días seguidos, y
// cada versión tiene al menos 800, queda para todos. Freno: si una deja claramente menos ventas
// que la de antes (95% de seguridad, con 500 por versión y 8 ventas en la de antes, para que la
// suerte no la frene), queda en el piso y no puede ganar, aunque junte más correos. Se revisa cada
// día: si con más datos deja de vender menos, vuelve a competir.
//
// La página cuenta en /track/event, una vez por persona: rpm-<v> (entró a la prueba del momento) y
// rpm-<v>-giro (dejó su correo); en cada visita de alguien de la prueba, rpm-<v>-cli, para que su
// compra lo lleve entre sus acciones. Lo mismo con rpx- para la del mensaje. Solo cuentas: nada
// de clientes.

const ARCHIVO = 'ruleta-pruebas.json';
const PISO = 0.10;
const SORTEOS = 4000;
const SEGURIDAD = 0.95;
const DIAS_SEGUIDOS = 3;
const FRENO = 0.95;
const FRENO_MIN = 500;
const FRENO_VENTAS_MIN = 8;
const ORDENES_GUARDADAS = 500;
const DIAS_GUARDADOS = 120;
const EVALUACIONES_GUARDADAS = 60;

const PRUEBAS = {
  momento: {
    nombre: 'Cuándo se abre la ruleta al entrar',
    prefijo: 'rpm',
    mide: 'correos por cada 100 visitantes nuevos',
    quienes: 'visitantes nuevos',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'A los 3 segundos (la de antes)',
      b: 'A los 10 segundos',
      c: 'Al bajar a las reseñas o a los 20 segundos',
    },
    cortos: { a: 'A (3 s)', b: 'B (10 s)', c: 'C (reseñas o 20 s)' },
  },
  mensaje: {
    nombre: 'Anunciar el giro de regalo antes de pedir el correo',
    prefijo: 'rpx',
    mide: 'correos por cada 100 que ven la ruleta',
    quienes: 'personas que vieron la ruleta',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'Sorpresa después del primer giro (la de antes)',
      b: '«🎁 2 giros gratis» desde el principio',
    },
    cortos: { a: 'A (sorpresa)', b: 'B (2 giros gratis)' },
  },
  // ── Los correos aprenden (pedido del dueño, 25-dic-2026: «un sistema de aprendizaje de correos
  // para que se autoalimenten de información y aprendan solos»). Cada correo de la ruleta prueba
  // ganchos distintos en su asunto y su línea de vista previa (services/correos-ganchos.js): lo
  // que se ve en la notificación del celular. Mismo motor que la ruleta: «n» = correos enviados
  // (los anota el servidor al mandarlos), «correos» = clics (la tienda al llegar desde el correo)
  // y ventas = compras de quien llegó desde ese correo. a = el asunto de antes.
  rec1: {
    familia: 'correos', exito: 'clics',
    nombre: 'Recordatorio 1 (5 h después de girar)',
    prefijo: 'cr1',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Te subimos el premio… vence pronto»)', b: 'Beneficio: premio + envío gratis + 2 correas', c: 'Precio final con el premio', d: 'Sin mensualidad' },
    cortos: { a: 'A (antes)', b: 'B (envío + correas)', c: 'C (precio final)', d: 'D ($0 al mes)' },
  },
  rec2: {
    familia: 'correos', exito: 'clics',
    nombre: 'Recordatorio 2 (6 h antes de vencer)',
    prefijo: 'cr2',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Último aviso: tu código vence en …»)', b: 'Horas que quedan + precio final', c: 'Último aviso + envío gratis', d: 'Vence hoy + 2 correas incluidas' },
    cortos: { a: 'A (antes)', b: 'B (horas + precio)', c: 'C (último aviso)', d: 'D (2 correas)' },
  },
  resc1: {
    familia: 'correos', exito: 'clics',
    nombre: 'Rescate 1 (al vencer el premio)',
    prefijo: 'cs1',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Te guardamos … en tu DEUS Band»)', b: 'Sin riesgo: 10 días para probarla', c: 'Precio final hasta mañana', d: 'Envío gratis en 1 a 2 días' },
    cortos: { a: 'A (antes)', b: 'B (10 días para probarla)', c: 'C (precio final)', d: 'D (envío gratis)' },
  },
  resc2: {
    familia: 'correos', exito: 'clics',
    nombre: 'Rescate 2 (último aviso del descuento)',
    prefijo: 'cs2',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Último aviso: tu descuento … vence»)', b: 'Prueba social: +1.000 en Chile', c: 'Último aviso con el precio final', d: 'Batería de 20 días' },
    cortos: { a: 'A (antes)', b: 'B (+1.000 en Chile)', c: 'C (precio final)', d: 'D (20 días de batería)' },
  },
};
// Familias: «ruleta» (las dos de la página) y «correos» (las de los correos de la ruleta).
const familiaDe = k => PRUEBAS[k].familia || 'ruleta';

const EVENTO = new RegExp('^accion:(' + Object.keys(PRUEBAS).map(k => PRUEBAS[k].prefijo).join('|') + ')-([a-z])(?:-(giro|cli))?$');
const r3 = x => Math.round(x * 1000) / 1000;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaCorta = f => { const d = new Date(f + 'T12:00:00Z'); return d.getUTCDate() + '-' + MESES[d.getUTCMonth()]; };
const por100 = (x, n) => (n > 0 ? Math.round(1000 * x / n) / 10 : null);
const coma = x => (x == null ? '—' : String(x).replace('.', ','));
// Nunca dice 100%: con datos reales siempre queda algo de duda.
const pct = x => Math.min(99, Math.round(100 * x)) + '%';

function hoyChile() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}

// ¿Es un evento de estas pruebas? { prueba, version, que: 'entra' | 'giro' | 'cli' } o null.
function leerEvento(ev) {
  const m = EVENTO.exec(String(ev || '').trim().toLowerCase());
  if (!m) return null;
  const prueba = Object.keys(PRUEBAS).find(k => PRUEBAS[k].prefijo === m[1]);
  if (!prueba || !(m[2] in PRUEBAS[prueba].versiones)) return null;
  return { prueba, version: m[2], que: m[3] || 'entra' };
}
const esEvento = ev => !!leerEvento(ev);

// ── Muestreo de Thompson ──
// Generador con semilla (mulberry32): el reparto de un día no cambia cada vez que se pide.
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
function semillaDe(txt) {
  let h = 2166136261;
  for (const ch of String(txt)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function normal(r) {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
// Gamma(k) con k >= 1 (Marsaglia y Tsang).
function gamma(k, r) {
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { x = normal(r); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = r();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function beta(a, b, r) { const x = gamma(a, r), y = gamma(b, r); return x / (x + y); }
const forma = (exitos, n) => [1 + exitos, 1 + Math.max(0, Math.max(n, exitos) - exitos)];

// Probabilidad de que cada versión sea la que más convierte. lista: [{ v, exitos, n }].
function probMejor(lista, semilla) {
  const r = generador(semilla);
  const gana = {};
  for (const x of lista) gana[x.v] = 0;
  const formas = lista.map(x => forma(x.exitos, x.n));
  for (let i = 0; i < SORTEOS; i++) {
    let mejor = null, max = -1;
    for (let j = 0; j < lista.length; j++) {
      const s = beta(formas[j][0], formas[j][1], r);
      if (s > max) { max = s; mejor = lista[j].v; }
    }
    gana[mejor]++;
  }
  const out = {};
  for (const x of lista) out[x.v] = r3(gana[x.v] / SORTEOS);
  return out;
}
// Probabilidad de que x convierta menos que a.
function probPeor(x, a, semilla) {
  const r = generador(semilla), fx = forma(x.exitos, x.n), fa = forma(a.exitos, a.n);
  let peor = 0;
  for (let i = 0; i < SORTEOS; i++) if (beta(fx[0], fx[1], r) < beta(fa[0], fa[1], r)) peor++;
  return r3(peor / SORTEOS);
}

// ── Estado ──
function vacio(hoy) {
  const pruebas = {};
  for (const k of Object.keys(PRUEBAS)) pruebas[k] = { inicio: hoy, dias: {}, evaluaciones: [], ganador: null };
  return { pruebas, ordenes: [] };
}
function normalizar(g, hoy) {
  const st = vacio(hoy);
  if (!g || typeof g !== 'object') return st;
  if (Array.isArray(g.ordenes)) st.ordenes = g.ordenes.filter(x => typeof x === 'string').slice(-ORDENES_GUARDADAS);
  for (const k of Object.keys(PRUEBAS)) {
    const p = g.pruebas && g.pruebas[k];
    if (!p || typeof p !== 'object') continue;
    if (typeof p.inicio === 'string') st.pruebas[k].inicio = p.inicio;
    if (p.dias && typeof p.dias === 'object') st.pruebas[k].dias = p.dias;
    if (Array.isArray(p.evaluaciones)) st.pruebas[k].evaluaciones = p.evaluaciones.slice(-EVALUACIONES_GUARDADAS);
    if (p.ganador && p.ganador.version in PRUEBAS[k].versiones) st.pruebas[k].ganador = p.ganador;
  }
  return st;
}
function cuenta(st, prueba, version, fecha) {
  const dias = st.pruebas[prueba].dias;
  if (!dias[fecha]) {
    dias[fecha] = {};
    const fechas = Object.keys(dias).sort();
    while (fechas.length > DIAS_GUARDADOS) delete dias[fechas.shift()];
  }
  return dias[fecha][version] || (dias[fecha][version] = { n: 0, correos: 0, ventas: 0 });
}
// Lo juntado por versión: todo, o solo los días antes de `hasta` (ayer y antes).
function totales(st, prueba, hasta) {
  const t = {};
  for (const v of Object.keys(PRUEBAS[prueba].versiones)) t[v] = { n: 0, correos: 0, ventas: 0 };
  for (const [f, d] of Object.entries(st.pruebas[prueba].dias || {})) {
    if (hasta && f >= hasta) continue;
    for (const v of Object.keys(t)) {
      const x = d && d[v];
      if (!x) continue;
      t[v].n += Number(x.n) || 0; t[v].correos += Number(x.correos) || 0; t[v].ventas += Number(x.ventas) || 0;
    }
  }
  return t;
}
function pesosParejos(versiones) {
  const p = {};
  for (const v of versiones) p[v] = r3(1 / versiones.length);
  return p;
}
// Reparto: cada una con su piso de 10% y el resto según la probabilidad de ser la mejor. Las
// frenadas se quedan en el piso.
function pesosDe(versiones, pm, frenadas) {
  const libres = versiones.filter(v => !frenadas[v]);
  const resto = 1 - PISO * versiones.length;
  const tot = libres.reduce((s, v) => s + (pm[v] || 0), 0);
  const p = {};
  for (const v of versiones) p[v] = r3(PISO + (frenadas[v] ? 0 : resto * (tot > 0 ? (pm[v] || 0) / tot : 1 / libres.length)));
  return p;
}
// Freno: versiones que dejan claramente menos ventas que la de antes (a).
function frenadasDe(t, semilla) {
  const fr = {};
  const a = t.a;
  for (const v of Object.keys(t)) {
    if (v === 'a' || t[v].n < FRENO_MIN || a.n < FRENO_MIN || a.ventas < FRENO_VENTAS_MIN) continue;
    const p = probPeor({ exitos: t[v].ventas, n: t[v].n }, { exitos: a.ventas, n: a.n }, semilla + 7);
    if (p >= FRENO) fr[v] = p;
  }
  return fr;
}

// Probabilidad de ser la mejor entre las que pueden ganar (las frenadas quedan en 0).
function probEntreLibres(versiones, t, frenadas, semilla) {
  const libres = versiones.filter(v => !frenadas[v]);
  const pm = probMejor(libres.map(v => ({ v, exitos: t[v].correos, n: t[v].n })), semilla);
  for (const v of versiones) if (!(v in pm)) pm[v] = 0;
  return pm;
}

// La cuenta del día: una vez por día y por prueba, con lo juntado hasta ayer. Devuelve true si
// cambió algo (para guardarlo).
function evaluar(st, hoy) {
  let cambio = false;
  for (const k of Object.keys(PRUEBAS)) {
    const def = PRUEBAS[k], p = st.pruebas[k], versiones = Object.keys(def.versiones);
    if (p.ganador) continue;
    const ult = p.evaluaciones[p.evaluaciones.length - 1];
    if (ult && ult.fecha === hoy) continue;
    const t = totales(st, k, hoy);
    const semilla = semillaDe(k + hoy);
    const frenadas = frenadasDe(t, semilla);
    const pm = probEntreLibres(versiones, t, frenadas, semilla);
    const minN = Math.min(...versiones.map(v => t[v].n));
    const arrancando = minN < def.arranque;
    const pesos = arrancando ? pesosParejos(versiones) : pesosDe(versiones, pm, frenadas);
    const libres = versiones.filter(v => !frenadas[v]);
    const lider = libres.reduce((m, v) => (pm[v] > pm[m] ? v : m), libres[0]);
    const ev = { fecha: hoy, pMejor: pm, pesos, lider, seguridad: pm[lider], minN, arrancando };
    if (Object.keys(frenadas).length) ev.frenadas = frenadas;
    p.evaluaciones.push(ev);
    while (p.evaluaciones.length > EVALUACIONES_GUARDADAS) p.evaluaciones.shift();
    // ¿Ganó? La misma, con 95% o más, en las últimas tres cuentas, y con datos suficientes.
    const ultimas = p.evaluaciones.slice(-DIAS_SEGUIDOS);
    if (!arrancando && minN >= def.decidir && ultimas.length === DIAS_SEGUIDOS &&
        ultimas.every(e => e.lider === lider && e.seguridad >= SEGURIDAD && !e.arrancando)) {
      p.ganador = { version: lider, fecha: hoy, seguridad: pm[lider] };
    }
    cambio = true;
  }
  return cambio;
}

// Lo que pide la página: el reparto de hoy y, si ya hay, la que ganó.
function configDe(st) {
  const out = {};
  for (const k of Object.keys(PRUEBAS)) {
    const p = st.pruebas[k], versiones = Object.keys(PRUEBAS[k].versiones);
    const ult = p.evaluaciones[p.evaluaciones.length - 1];
    out[k] = { pesos: p.ganador ? { [p.ganador.version]: 1 } : (ult ? ult.pesos : pesosParejos(versiones)), ganador: p.ganador ? p.ganador.version : null };
  }
  return out;
}

// Para el panel y la IA DEUS: cada prueba con sus versiones, lo que va juntando (con hoy), el
// reparto de hoy, cuál va ganando y en palabras.
function resumenDe(st, hoy, familia = 'ruleta') {
  const pruebas = Object.keys(PRUEBAS).filter(k => familiaDe(k) === familia).map(k => {
    const def = PRUEBAS[k], p = st.pruebas[k], versiones = Object.keys(def.versiones);
    const t = totales(st, k, null);
    const ult = p.evaluaciones[p.evaluaciones.length - 1] || null;
    const pesos = configDe(st)[k].pesos;
    // La probabilidad de ser la mejor con todo lo de hoy incluido (la del reparto usa hasta ayer),
    // entre las que pueden ganar.
    const frenadas = (ult && ult.frenadas) || {};
    const pm = probEntreLibres(versiones, t, frenadas, semillaDe('ahora' + k + hoy));
    const minN = Math.min(...versiones.map(v => t[v].n));
    const estado = p.ganador ? 'decidida' : minN < def.arranque ? 'arrancando' : 'aprendiendo';
    const lista = versiones.map(v => ({
      version: v, nombre: def.versiones[v], corto: def.cortos[v],
      n: t[v].n, correos: t[v].correos, correosPor100: por100(t[v].correos, t[v].n),
      ...(def.exito === 'clics' ? { enviados: t[v].n, clics: t[v].correos, clicsPor100: por100(t[v].correos, t[v].n) } : {}),
      ventas: t[v].ventas, ventasPor100: por100(t[v].ventas, t[v].n),
      probMejor: pm[v], reparto: pesos[v] || 0, frenada: !!frenadas[v],
    }));
    const libres = versiones.filter(v => !frenadas[v]);
    const lider = libres.reduce((m, v) => (pm[v] > pm[m] ? v : m), libres[0]);
    const L = lista.find(x => x.version === lider), A = lista.find(x => x.version === 'a');
    let texto;
    if (p.ganador) {
      texto = `Ganó ${def.cortos[p.ganador.version]} el ${fechaCorta(p.ganador.fecha)} con ${pct(p.ganador.seguridad)} de seguridad: ahora la ven todos (${def.versiones[p.ganador.version]}).`;
    } else if (estado === 'arrancando') {
      texto = `Arrancó el ${fechaCorta(p.inicio)}. Reparte parejo hasta que cada versión tenga ${def.arranque} ${def.quienes} (la que menos lleva va en ${minN}).`;
    } else if (lider === 'a') {
      texto = `Por ahora gana la de antes: ${coma(A.correosPor100)} ${def.mide}. Seguridad: ${pct(pm.a)} (para quedar hace falta ${pct(SEGURIDAD)} tres días seguidos).`;
    } else {
      texto = `Va ganando ${def.cortos[lider]}: ${coma(L.correosPor100)} ${def.mide}, contra ${coma(A.correosPor100)} de la de antes. Seguridad: ${pct(pm[lider])} (para quedar hace falta ${pct(SEGURIDAD)} tres días seguidos).`;
    }
    const fr = versiones.filter(v => frenadas[v]);
    if (fr.length) texto += ' Frenada' + (fr.length > 1 ? 's' : '') + ' por dejar menos ventas: ' + fr.map(v => def.cortos[v]).join(', ') + '.';
    return {
      clave: k, familia: familiaDe(k), nombre: def.nombre, mide: def.mide, quienes: def.quienes, inicio: p.inicio, estado, texto,
      ganador: p.ganador ? { ...p.ganador, nombre: def.versiones[p.ganador.version] } : null,
      lider: { version: lider, nombre: def.versiones[lider], seguridad: pm[lider] },
      versiones: lista,
      historial: p.evaluaciones.slice(-14).map(e => ({ fecha: e.fecha, reparto: e.pesos, lider: e.lider, seguridad: e.seguridad })),
    };
  });
  if (familia === 'correos') {
    return {
      ok: true,
      explicacion: 'Los correos de la ruleta aprenden solos (pedido del dueño, 25-dic-2026). Cada correo (recordatorio 1 y 2, rescate 1 y 2) prueba ganchos distintos en el asunto ' +
        'y la línea de vista previa, que es lo que se ve en la notificación. Se mide en clics por cada 100 enviados; cada día el gancho que va ganando sale más (ninguno baja de 10%) ' +
        'y con 95% de seguridad tres días seguidos queda para todos. Si uno deja claramente menos ventas que el de antes, no gana. A = el asunto de antes.',
      pruebas,
    };
  }
  return {
    ok: true,
    explicacion: 'Dos pruebas de la ruleta que se ajustan solas (pedido del dueño, 23-dic-2026). A cada visitante le toca una versión de cada una. ' +
      'Cada día la que va ganando recibe más visitas (ninguna baja de 10%); cuando una es la mejor con 95% de seguridad tres días seguidos y con datos suficientes, queda para todos. ' +
      'Si una deja claramente menos ventas que la de antes, no gana. «Seguridad» = probabilidad de que sea la mejor con lo juntado hasta ahora.',
    pruebas,
  };
}

// Guarda a los 5 s del último cambio (no en cada evento): si el servidor se reinicia, se pierden
// como mucho esos segundos.
function servicio({ load, save, hoy = hoyChile, esperaGuardarMs = 5000 } = {}) {
  let estado = null, cargando = null, timer = null;
  async function leer() {
    if (estado) return estado;
    if (!cargando) cargando = (async () => { estado = normalizar(await load(ARCHIVO, null), hoy()); return estado; })();
    return cargando;
  }
  async function guardarYa() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (estado) await save(ARCHIVO, estado);
  }
  function guardarLuego() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; save(ARCHIVO, estado).catch(e => console.error('[ruleta-pruebas] guardar:', e.message)); }, esperaGuardarMs);
    if (timer.unref) timer.unref();
  }
  // Un evento de la página (/track/event). Devuelve true si era de estas pruebas.
  async function anotarEvento(ev, esOwner) {
    const x = leerEvento(ev);
    if (!x) return false;
    if (esOwner || x.que === 'cli') return true;
    const st = await leer();
    const c = cuenta(st, x.prueba, x.version, hoy());
    if (x.que === 'entra') c.n++; else c.correos++;
    guardarLuego();
    return true;
  }
  // Una compra con las acciones de su visita (success.html o el aviso de la pasarela): suma una
  // venta a la versión que traiga cada prueba. Una vez por orden.
  async function anotarVenta(acciones, orden, esOwner) {
    if (esOwner || !Array.isArray(acciones)) return false;
    const marcas = acciones.map(leerEvento).filter(x => x && x.que === 'cli');
    if (!marcas.length) return false;
    const st = await leer();
    const ord = String(orden || '').trim();
    if (ord) {
      if (st.ordenes.includes(ord)) return false;
      st.ordenes.push(ord);
      while (st.ordenes.length > ORDENES_GUARDADAS) st.ordenes.shift();
    }
    const vistas = new Set();
    for (const m of marcas) {
      if (vistas.has(m.prueba + m.version)) continue;
      vistas.add(m.prueba + m.version);
      cuenta(st, m.prueba, m.version, hoy()).ventas++;
    }
    guardarLuego();
    return true;
  }
  async function alDia() {
    const st = await leer();
    if (evaluar(st, hoy())) guardarLuego();
    return st;
  }
  async function config() { return configDe(await alDia()); }
  async function resumen(familia) { return resumenDe(await alDia(), hoy(), familia); }
  return { leer, anotarEvento, anotarVenta, config, resumen, guardarYa };
}

module.exports = {
  PRUEBAS, PISO, SEGURIDAD, DIAS_SEGUIDOS, ARCHIVO, familiaDe,
  leerEvento, esEvento, probMejor, probPeor, pesosDe, evaluar, configDe, resumenDe, totales, normalizar, vacio, servicio,
};
