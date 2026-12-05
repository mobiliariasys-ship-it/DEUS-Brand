'use strict';
// Vigía de correos (pedido del dueño, 5-dic-2026: «que me avise la IA del
// dashboard cuando se estanquen los correos, que esté vinculado a Resend y
// que la IA y Resend se entiendan»).
//
// Cada 10 minutos mira lo que respondió Resend (services/cupo-correos.js: lo
// que salió, lo que rechazó, la cuota, las entregas en Gmail) y cómo van las
// tandas de la ruleta (recordatorios y rescate). Cuando algo se estanca le deja
// a la IA DEUS una novedad urgente: la despierta y ella le avisa al dueño (con
// su aviso al celular), con el dato de Resend y lo que propone. Cuando se
// destraba, otra novedad, no urgente. Un aviso por problema hasta que se
// arregla; si sigue estancado, lo recuerda cada 4 horas.
//
// Qué cuenta como estancado:
//  - tanda: 10 o más recordatorios o rescates de la ruleta esperando su turno a
//    Gmail por más de 1 hora (la vuelta de a poco después del freno). Solo de
//    9:00 a 22:00, que es cuando salen; con el freno puesto no (el freno ya
//    avisa).
//  - errores: Resend rechazó 3 o más correos en la última hora (sin contar la
//    cuota ni direcciones mal escritas).
//  - cuota: Resend dijo que se acabó la cuota.
//  - gmail: de los últimos correos a Gmail (10 o más), un 25 % o más sin
//    entregar, antes de que salte el freno (a la mitad).
//  - ventas: correos de venta en cola hace más de 30 minutos.
//
// Sin correos ni nombres de clientes: solo cantidades y lo que dijo Resend.

const HORA_MS = 60 * 60 * 1000;
const MIN_TANDA = 10;
const PACIENCIA_TANDA_MS = HORA_MS;
const MIN_ERRORES = 3;
const GMAIL_MIN_TOTAL = 10;
const GMAIL_AVISO = 0.25;
const PACIENCIA_VENTAS_MS = 30 * 60 * 1000;
const RECORDAR_MS = 4 * HORA_MS;
const HORARIO = [9, 22];                 // el de los recordatorios y el rescate
const ARCHIVO = 'vigia-correos.json';

function horaChile(t) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hourCycle: 'h23' }).format(new Date(t)));
}
function hhmm(iso) {
  return new Date(iso).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
}
function diaSemana(iso) {
  return new Date(iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long' });
}

// Lo que está estancado ahora, con su texto para la IA. `datos`:
//  { resumen: cupo.resumen(), recordatoriosEsperan, rescateEsperan }
// recordatoriosEsperan = null: no hay una vuelta reciente de los recordatorios
// (de noche, o el servidor recién despertó): la tanda no se mira.
function problemas(datos, t) {
  const r = datos.resumen || {};
  const f = r.frenoGmail || null;
  const frenoPuesto = !!(f && f.activo);
  const out = {};

  const esperan = (Number(datos.recordatoriosEsperan) || 0) + (Number(datos.rescateEsperan) || 0);
  const h = horaChile(t);
  const enHorario = h >= HORARIO[0] && h < HORARIO[1];
  if (datos.recordatoriosEsperan != null && !frenoPuesto && esperan >= MIN_TANDA) {
    const ra = f && f.rampa;
    const tope = ra
      ? 'Gmail recién volvió a entregar y el marketing masivo a Gmail sale como mucho ' + ra.porHora + ' por hora (' + ra.enLaHora + ' en la última hora); ' +
        (ra.luego ? 'el ' + diaSemana(ra.sube) + ' a las ' + hhmm(ra.sube) + ' sube a ' + ra.luego + ' por hora.' : 'el ' + diaSemana(ra.sube) + ' a las ' + hhmm(ra.sube) + ' queda sin tope.')
      : 'Resend no los está aceptando a tiempo.';
    out.tanda = {
      enHorario,
      texto: 'Correos estancados: ' + esperan + ' de la ruleta esperan su turno a Gmail (' + (Number(datos.recordatoriosEsperan) || 0) + ' recordatorios, ' + (Number(datos.rescateEsperan) || 0) + ' rescates). ' + tope +
        ' El premio de cada giro, el carrito abandonado, los de venta y los de otros correos (Hotmail, iCloud…) salen normal. Para que salgan más rápido hay que subir ese tope (lo cambia Claude Code con el OK del dueño): a más velocidad, más riesgo de que Gmail vuelva a retener.',
      resuelto: 'Se destrabaron los correos de la ruleta: ya no hay recordatorios ni rescates esperando su turno a Gmail.'
    };
  }

  const errores = Number(r.erroresUltimaHora) || 0;
  if (errores >= MIN_ERRORES) {
    const u = r.ultimoError || {};
    out.errores = {
      texto: 'Resend rechazó ' + errores + ' correos en la última hora' + (u.status ? ' (el último: ' + u.status + (u.nombre ? ' ' + u.nombre : '') + (u.mensaje ? ': ' + String(u.mensaje).slice(0, 160) : '') + ')' : '') + '. Los de venta quedan en cola y se reintentan solos; los de la ruleta esperan la próxima vuelta. Si sigue, revisar el estado en resend.com.',
      resuelto: 'Resend volvió a aceptar los correos: ningún rechazo en la última hora.'
    };
  }

  if (r.resendSinCupoAhora) {
    out.cuota = {
      texto: 'Resend dice que se acabó la cuota de correos: la ruleta y las promos esperan para no quitarle correos a las ventas, que tienen prioridad. Revisar el plan en resend.com.',
      resuelto: 'Resend tiene cuota otra vez: la ruleta y las promos vuelven a salir.'
    };
  }

  const g = f && f.gmail;
  if (!frenoPuesto && g && g.total >= GMAIL_MIN_TOTAL && g.sinEntregar / g.total >= GMAIL_AVISO) {
    out.gmail = {
      texto: 'Gmail empieza a retener los correos de la tienda: ' + g.sinEntregar + ' de los últimos ' + g.total + ' sin entregar (' + Math.round(100 * g.sinEntregar / g.total) + ' %), según Resend. Si llega a la mitad, el freno pausa solo el marketing a Gmail para que pasen los de las ventas.',
      resuelto: 'Gmail volvió a entregar bien: de los últimos ' + (g ? g.total : 0) + ' correos a Gmail, menos de un 25 % sin entregar.'
    };
  }

  const cola = r.colaVentas || {};
  if (cola.pendientes > 0 && cola.masAntiguo && t - Date.parse(cola.masAntiguo) >= PACIENCIA_VENTAS_MS) {
    const u = r.ultimoError || {};
    out.ventas = {
      texto: cola.pendientes + (cola.pendientes === 1 ? ' correo de venta lleva' : ' correos de venta llevan') + ' más de 30 minutos en cola: Resend no los acepta' + (u.status ? ' (' + u.status + (u.mensaje ? ': ' + String(u.mensaje).slice(0, 120) : '') + ')' : '') + '. Se reintentan solos cada 10 minutos; los datos de la venta están en el panel.',
      resuelto: 'Salieron los correos de venta que estaban en cola.'
    };
  }
  return out;
}

function crearVigia({ leer, novedad, load, save, ahora = () => Date.now() }) {
  let st = null;
  async function cargar() {
    if (!st) {
      const d = load ? await Promise.resolve(load(ARCHIVO, null)).catch(() => null) : null;
      st = d && typeof d === 'object' && d.casos ? d : { casos: {} };
    }
    return st;
  }
  const guardar = () => (save ? Promise.resolve(save(ARCHIVO, st)).catch(e => console.error('[vigia-correos] guardar:', e.message)) : Promise.resolve());

  async function revisar() {
    await cargar();
    const t = ahora();
    const datos = await leer();
    const ahoraHay = problemas(datos, t);
    const h = horaChile(t);
    const tandaAlDia = datos.recordatoriosEsperan != null && h >= HORARIO[0] && h < HORARIO[1];
    const avisos = [];
    for (const [k, p] of Object.entries(ahoraHay)) {
      const c = st.casos[k] || (st.casos[k] = { desde: new Date(t).toISOString(), avisado: null });
      if (k === 'tanda') {
        if (!p.enHorario) continue;                       // de noche no salen: ni avisa ni se destraba
        if (t - Date.parse(c.desde) < PACIENCIA_TANDA_MS) continue;
      }
      if (!c.avisado) { avisos.push({ tipo: 'correos', alta: true, texto: p.texto }); c.avisado = new Date(t).toISOString(); c.resuelto = p.resuelto; }
      else if (t - Date.parse(c.avisado) >= RECORDAR_MS) { avisos.push({ tipo: 'correos', alta: true, texto: 'Siguen estancados: ' + p.texto }); c.avisado = new Date(t).toISOString(); c.resuelto = p.resuelto; }
    }
    for (const [k, c] of Object.entries(st.casos)) {
      if (ahoraHay[k]) continue;
      if (k === 'tanda' && !tandaAlDia) continue;       // sin una vuelta reciente no se sabe si se destrabó
      if (c.avisado) avisos.push({ tipo: 'correos', alta: false, texto: c.resuelto || 'Se destrabaron los correos.' });
      delete st.casos[k];
    }
    await guardar();
    for (const a of avisos) {
      try { await novedad(a); } catch (e) { console.error('[vigia-correos] novedad:', e.message); }
    }
    return avisos;
  }

  // Para la IA (ver_estado_correos) y el panel: qué está estancado y desde cuándo.
  async function estado() {
    await cargar();
    return Object.fromEntries(Object.entries(st.casos).map(([k, c]) => [k, { desde: c.desde, avisado: c.avisado }]));
  }

  return { revisar, estado };
}

function iniciar(vigia, cadaMs = 10 * 60 * 1000) {
  const vuelta = () => vigia.revisar().catch(e => console.error('[vigia-correos]', e.message));
  setTimeout(vuelta, 3 * 60 * 1000).unref();
  setInterval(vuelta, cadaMs).unref();
}

module.exports = { crearVigia, problemas, iniciar, MIN_TANDA, MIN_ERRORES, GMAIL_AVISO, ARCHIVO };
