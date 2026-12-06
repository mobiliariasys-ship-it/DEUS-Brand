'use strict';
// Rescate de la ruleta (pedido del dueño, 3-dic-2026): a quien se le venció el
// premio sin comprar le llegan dos correos con un descuento nuevo (10% OFF
// hasta el 5-dic-2026; desde ahí $10.000 OFF, porque el 10% pasó a ser el
// premio que más sale en la ruleta y el rescate tiene que ser mejor):
//  1) en la tarde: solo, todos los días a las 14:00 (o cuando el dueño aprieta
//     "Enviar" en el panel);
//  2) 7 horas después, a quien todavía no compró: el último aviso, en la noche,
//     que es cuando más se compra desde el celular. Nunca después de las 22:00:
//     si la 7ª hora cae más tarde, sale a las 21:30; si el primero salió muy
//     tarde, el último aviso sale al otro día a las 10:00.
// La primera vuelta (el 3-dic) le llega a todos los que no compraron y no lo
// habían recibido; desde ahí, cada día, a los del día: a quienes se les venció
// el premio ese día (antes tuvieron sus dos recordatorios). A quien giró ese
// mismo día no: su premio sigue vigente.
// El código ($10.000 OFF, solo para su correo) vence al mediodía del día
// siguiente: la noche para decidirse y la mañana para quien abre tarde.
//
// Una vez por persona. Se saca a quien compró (las mismas fuentes que el
// recordatorio y el correo 11:11), a quien está pagando, a quien se dio de
// baja y a quien tiene un premio vigente (a ese le llegan los recordatorios).
const { validarCorreo, partesChile, instanteChile } = require('./ruleta');
const { compradores } = require('./recordatorios');

const CAMPANA = 'rescate';
const PREMIO = 'd10000';   // $10.000 OFF (pedido del dueño, 5-dic-2026)
const ARCHIVO = 'rescate-ruleta.json';
const SEGUNDO_MS = 7 * 60 * 60 * 1000;   // el último aviso, 7 horas después
const MINIMO_ENTRE_MS = 3 * 60 * 60 * 1000;
const PAUSA_MS = 600;                     // Resend acepta 2 por segundo
const MAX_FALLOS_SEGUIDOS = 3;
const DIA_MS = 24 * 60 * 60 * 1000;
const HORA_DIARIA = 14;          // la vuelta diaria sale a las 14:00 de Chile…
const HASTA_HORA = 16;           // …o hasta las 16:00 si el servidor estaba dormido (si no, al otro día)
const HASTA_REINTENTO = 21;      // los de Gmail que esperaron su turno se reintentan ese día hasta las 21:00
const diaChile = t => { const p = partesChile(t); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };

// Mediodía del día siguiente (hora de Chile): cuándo vence el código.
function venceRescate(t) {
  const m = partesChile(t + DIA_MS);
  return instanteChile(m.y, m.mo, m.d, 12);
}
// Cuándo sale el último aviso de un rescate cuyo primer correo salió en t1.
function momentoSegundo(t1) {
  const p = partesChile(t1);
  const tope = instanteChile(p.y, p.mo, p.d, 21) + 30 * 60 * 1000; // 21:30 del mismo día
  const t = Math.min(t1 + SEGUNDO_MS, tope);
  if (t - t1 >= MINIMO_ENTRE_MS) return t;
  const q = partesChile(t1 + DIA_MS);
  return instanteChile(q.y, q.mo, q.d, 10);                        // al otro día, 10:00
}

// A quiénes: una fila por persona (su último giro de la ruleta).
//  fuentes: { personasRuleta, pedidos, intentos, correosCompradores } (las del correo 11:11)
function audiencia(fuentes = {}, { bajas = [], yaRescatados = [], ahora = Date.now() } = {}) {
  const clave = e => { const v = validarCorreo(e); return v.ok ? v : null; };
  const { compraron, pagando } = compradores(fuentes, ahora);
  const fuera = new Set([...bajas, ...yaRescatados, ...pagando]);
  const porPersona = new Map();
  for (const p of fuentes.personasRuleta || []) {
    const v = p && clave(p.email);
    if (!v) continue;
    const g = porPersona.get(v.clave) || { email: v.envio, clave: v.clave, ultimo: null, vigente: false, compro: false };
    if (p.estado === 'usado') g.compro = true;
    if (p.estado === 'vigente') g.vigente = true;          // cualquier código vigente (también los del panel)
    if (!p.manual && (!g.ultimo || p.fecha > g.ultimo.fecha)) g.ultimo = p;
    porPersona.set(v.clave, g);
  }
  const lista = [];
  for (const g of porPersona.values()) {
    const u = g.ultimo;
    if (!u || g.compro || g.vigente || compraron.has(g.clave) || fuera.has(g.clave)) continue;
    if (u.estado !== 'vencido') continue;                   // 'anulado' = usó el otro código del par
    lista.push({ email: g.email, clave: g.clave, fecha: u.fecha });
  }
  return lista.sort((a, b) => (a.fecha < b.fecha ? 1 : -1)); // los más recientes primero
}

function crearRescate({ load, save, ruleta, enviar, ahora = () => Date.now(), esperar = ms => new Promise(r => setTimeout(r, ms)), frenadoPara = () => false }) {
  let estado = null, trabajo = null, revisando = false;
  async function cargar() {
    if (!estado) {
      const g = await Promise.resolve(load(ARCHIVO, null));
      estado = (g && g.enviados) ? g : { enviados: {} };
    }
    return estado;
  }
  const guardar = () => Promise.resolve(save(ARCHIVO, estado)).catch(e => console.error('[rescate] Error guardando:', e.message));
  const bajasDe = async () => (ruleta && typeof ruleta.bajas === 'function' ? ruleta.bajas() : []);

  function publico() {
    const filas = Object.values(estado ? estado.enviados : {});
    const base = { primeros: filas.length, segundos: filas.filter(f => f.t2).length, segundosPendientes: filas.filter(f => !f.t2 && !f.sinSegundo).length,
      ultimoDiario: (estado && estado.ultimoDiario) || null,
      // Los de Gmail que hoy esperan su turno (freno o vuelta de a poco): los mira el vigía de correos.
      esperanTurno: estado && estado.esperan && estado.esperan.dia === diaChile(ahora()) ? (estado.esperan.claves || []).length : 0 };
    if (!trabajo) return { estado: 'sin-envio', ...base };
    const { total, enviados, fallidos, motivo, inicio, fin } = trabajo;
    return { estado: trabajo.estado, totalEnvio: total, enviados, fallidos, frenados: trabajo.frenados || 0, motivo, inicio, fin, ...base };
  }

  async function vistaPrevia(fuentes) {
    await cargar();
    const lista = audiencia(fuentes, { bajas: await bajasDe(), yaRescatados: Object.keys(estado.enviados), ahora: ahora() });
    return { ...publico(), total: lista.length };
  }

  async function correr(cola) {
    let seguidos = 0;
    const esperan = [];
    for (const p of cola) {
      // Freno por Gmail o su vuelta de a poco (services/cupo-correos.js): sin
      // código ni correo; espera su turno y se reintenta en las vueltas
      // siguientes del mismo día (revisarDiario) o en la de otro día.
      if (frenadoPara(p.email)) { trabajo.frenados = (trabajo.frenados || 0) + 1; esperan.push(p.clave); continue; }
      const t1 = ahora(), vence = venceRescate(t1);
      let r;
      try {
        const c = await ruleta.generar(PREMIO, { email: p.email, vigenciaMs: vence - t1, campana: CAMPANA });
        r = await enviar({ email: p.email, codigo: c.codigo, vence: c.vence, vez: 1 });
        if (r && r.ok) {
          estado.enviados[p.clave] = { email: p.email, codigo: c.codigo, vence: c.vence, t1: new Date(t1).toISOString(), segundo: new Date(momentoSegundo(t1)).toISOString(), t2: null };
          await guardar();
        }
      } catch (e) { r = { ok: false, cuerpo: e.message }; }
      if (r && r.ok) { trabajo.enviados++; seguidos = 0; }
      else {
        trabajo.fallidos++; seguidos++;
        if (seguidos >= MAX_FALLOS_SEGUIDOS) { trabajo.estado = 'detenido'; trabajo.motivo = String((r && r.cuerpo) || 'Resend no responde').slice(0, 200); break; }
      }
      await esperar(PAUSA_MS);
    }
    if (trabajo.estado === 'enviando') trabajo.estado = 'listo';
    if (trabajo.frenados && !trabajo.motivo) trabajo.motivo = trabajo.frenados + ' a Gmail esperan su turno: Gmail está reteniendo los correos de la tienda o recién vuelve a entregar, y el marketing a Gmail sale de a poco. Se reintentan solos hasta las 21:00 (si no, en la vuelta de mañana).';
    trabajo.fin = new Date(ahora()).toISOString();
    estado.esperan = esperan.length ? { dia: diaChile(ahora()), claves: esperan } : null;
    await guardar();
  }

  // El dueño aprieta "Enviar": salen los primeros correos, de a uno.
  async function iniciar(fuentes, { maximo, solo } = {}) {
    await cargar();
    if (trabajo && trabajo.estado === 'enviando') return publico();
    let lista = audiencia(fuentes, { bajas: await bajasDe(), yaRescatados: Object.keys(estado.enviados), ahora: ahora() });
    if (Array.isArray(solo)) { const s = new Set(solo); lista = lista.filter(p => s.has(p.clave)); }
    const n = Number(maximo);
    if (Number.isInteger(n) && n > 0) lista = lista.slice(0, n);
    trabajo = { estado: 'enviando', total: lista.length, enviados: 0, fallidos: 0, motivo: '', inicio: new Date(ahora()).toISOString(), fin: null };
    correr(lista).catch(e => { trabajo.estado = 'detenido'; trabajo.motivo = e.message; });
    return publico();
  }

  // Cada vuelta: el último aviso a quien le toca y todavía no compró.
  async function revisarSegundos(fuentes) {
    await cargar();
    if (revisando) return 0;
    revisando = true;
    let n = 0;
    try {
      const t = ahora();
      const { compraron, pagando } = compradores(fuentes, t);
      const bajas = new Set(await bajasDe());
      const usados = new Set((fuentes.personasRuleta || []).filter(p => p.estado === 'usado').map(p => p.codigo));
      for (const [k, f] of Object.entries(estado.enviados)) {
        if (f.t2 || f.sinSegundo || t < Date.parse(f.segundo)) continue;
        if (t > Date.parse(f.vence) - 60 * 60 * 1000 || compraron.has(k) || bajas.has(k) || usados.has(f.codigo)) { f.sinSegundo = true; await guardar(); continue; }
        if (pagando.has(k)) continue;                       // puede estar pagando: se espera a la próxima vuelta
        if (frenadoPara(f.email)) continue;                 // freno por Gmail: se espera a que vuelva a entregar
        const r = await enviar({ email: f.email, codigo: f.codigo, vence: f.vence, vez: 2 });
        if (r && r.ok) { f.t2 = new Date(ahora()).toISOString(); n++; await guardar(); }
        await esperar(PAUSA_MS);
      }
    } finally { revisando = false; }
    return n;
  }

  // La vuelta diaria (3-dic-2026): a las 14:00, sola, una vez por día.
  async function revisarDiario(fuentes) {
    await cargar();
    const t = ahora(), h = partesChile(t).h, hoy = diaChile(t);
    if (trabajo && trabajo.estado === 'enviando') return false;
    // Ya salió la de hoy: los de Gmail que esperaron su turno (freno o vuelta
    // de a poco) se reintentan en cada vuelta hasta las 21:00, solo ellos.
    if (estado.ultimoDiario === hoy) {
      const e = estado.esperan;
      if (!e || e.dia !== hoy || !e.claves || !e.claves.length || h < HORA_DIARIA || h >= HASTA_REINTENTO) return false;
      if (e.claves.every(c => frenadoPara(c))) return false;   // todos siguen esperando: no hay a quién mandar
      await iniciar(fuentes, { solo: e.claves });
      return true;
    }
    if (h < HORA_DIARIA || h >= HASTA_HORA) return false;
    estado.ultimoDiario = hoy;
    await guardar();
    await iniciar(fuentes);
    console.log('[rescate] Vuelta diaria:', trabajo ? trabajo.total : 0, 'correos');
    return true;
  }

  async function estadoActual() { await cargar(); return publico(); }
  return { vistaPrevia, iniciar, revisarSegundos, revisarDiario, estado: estadoActual };
}

let unico = null;
function rescate() {
  if (!unico) {
    const persist = require('./persist');
    const { enviarRescate } = require('./email');
    unico = crearRescate({ load: persist.load, save: persist.save, ruleta: require('./ruleta').servicio(), enviar: enviarRescate, frenadoPara: correo => require('./email').esperaGmailPara(correo) });
  }
  return unico;
}
// Cada 10 minutos: la vuelta diaria (a las 14:00) y los últimos avisos que tocan.
function iniciar(fuentes) {
  const vuelta = () => Promise.resolve(fuentes())
    .then(async f => { await rescate().revisarDiario(f); await rescate().revisarSegundos(f); })
    .catch(e => console.error('[rescate]', e.message));
  setTimeout(vuelta, 90 * 1000).unref();
  setInterval(vuelta, 10 * 60 * 1000).unref();
}

module.exports = { audiencia, crearRescate, rescate, iniciar, venceRescate, momentoSegundo, CAMPANA, PREMIO, SEGUNDO_MS, HORA_DIARIA, HASTA_REINTENTO };
