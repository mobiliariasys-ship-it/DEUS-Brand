'use strict';
// «¿Qué te faltó?» (pedido del dueño, 30-dic-2026: «sacarle más provecho a los correos enviando a todos los correos
// que tenemos almacenados sin contar a los que nos hayan comprado»; aprobó armarlo con «arma los dos»). Un correo,
// una vez por persona, con una sola pregunta y seis respuestas de un toque. Al responder, su 10% por 48 horas, solo
// con su correo (como el 11:11).
//
// A quién: los mismos del correo 11:11 (promo.audiencia: quien dejó su correo en la ruleta o en un pago y no compró),
// sin quien se dio de baja, quien está pagando, los correos del dueño y los de respaldo de la tienda. Quien dejó su
// correo hace menos de 4 días o tiene un código vigente espera: le están llegando su premio, los dos recordatorios y
// el rescate, que termina al tercer día. La lista queda fija al apretar «Enviar»: quien deja su correo después no la
// recibe (es una vuelta, no un correo automático).
//
// Cómo sale: NADA sale hasta que el dueño aprieta «Enviar» en el panel (Ruleta → «📣 Correos a todos»). Desde ahí, de
// 9:00 a 22:00, de a 20 cada 10 minutos, hasta 500 al día mientras no hayan salido 500 y después 1.000 al día, los más
// nuevos primero. Si Gmail está reteniendo los correos de la tienda, los de Gmail esperan su turno (frenadoPara).
//
// La respuesta: cada correo lleva un número al azar de esa persona, nunca su correo. Va después del «#» de
// opinion.html: no llega al servidor al abrir el link (así un revisor de enlaces no responde por ella) y la página la
// manda por POST /ruleta/opinion. Puede cambiarla o escribir más; el código se crea una sola vez.

const crypto = require('crypto');
const { validarCorreo, partesChile } = require('./ruleta');
const promo = require('./promo');
const correo_ = require('./correo');

const ARCHIVO = 'que-falto.json';
const CAMPANA = 'que-falto';
const PREMIO = 'p10';
const VIGENCIA_MS = 48 * 3600 * 1000;
const ESPERA_MS = 4 * 86400000;
const PRIMER_TRAMO = 500;      // hasta 500 al día mientras no hayan salido 500…
const POR_DIA = 1000;          // …y después 1.000
const POR_VUELTA = 20;         // cada 10 minutos: unos 120 por hora, repartidos en el día
const PAUSA_MS = 600;          // Resend acepta 2 por segundo
const MAX_FALLOS = 3;          // si a una persona le falla 3 veces, se deja
const MAX_FALLOS_SEGUIDOS = 5; // en una vuelta: Resend no está enviando
const TEXTO_MAX = 500;
// Las seis respuestas, en el orden del correo. El texto es el mismo del botón.
const RESPUESTAS = {
  precio: '💸 El precio',
  sirve: '🤷 No sé si me sirve',
  envio: '📦 El envío',
  confianza: '🤨 No confío todavía',
  despues: '⏳ La compro más adelante',
  otra: '💬 Otra cosa',
};
const ORDEN = Object.keys(RESPUESTAS);
const PRUEBA = /^prueba-[A-Za-z0-9_-]{6,16}$/;

const diaChile = t => { const p = partesChile(t); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
const idNuevo = () => crypto.randomBytes(9).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const esCuota = r => /quota/i.test(String((r && r.cuerpo) || ''));
const esGmail = e => /@(gmail|googlemail)\.com$/i.test(String(e || ''));
const limpio = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

class ErrorFalto extends Error {}

/**
 * Quiénes, de la que dejó su correo más reciente a la más antigua.
 * @param {object} fuentes  las del correo 11:11 (server.js → fuentesPromo)
 * @returns {{ listos: Array<{email, clave, fecha, origenes}>, esperan: Array }}
 */
function audiencia(fuentes = {}, { enviados = {}, bajas = [], propios = [], inicio = null, ahora = Date.now() } = {}) {
  const fuera = new Set([...Object.keys(enviados), ...bajas]);
  for (const e of propios) { const v = validarCorreo(e); if (v.ok) fuera.add(v.clave); }
  const vigentes = new Set();
  for (const p of fuentes.personasRuleta || []) {
    if (!p || p.estado !== 'vigente') continue;
    const v = validarCorreo(p.email);
    if (v.ok) vigentes.add(v.clave);
  }
  const corte = inicio ? Date.parse(inicio) : Infinity, listos = [], esperan = [];
  for (const p of promo.audiencia({ ...fuentes, ahora, yaEnviados: fuera })) {
    const f = p.fecha ? Date.parse(p.fecha) || 0 : 0;
    if (f >= corte || !correo_.delCliente(p.email)) continue; // llegó después de «Enviar» · correo de respaldo de la tienda
    (vigentes.has(p.clave) || ahora - f < ESPERA_MS ? esperan : listos).push(p);
  }
  return { listos, esperan };
}

/**
 * @param {object} o
 * @param {Function} o.load, o.save   services/persist.js
 * @param {object}   o.ruleta         ruleta.servicio(): generar() y bajas()
 * @param {Function} o.enviar         ({ email, id }) → { ok, status, cuerpo }  (email.enviarQueFalto)
 * @param {Function} o.fuentes        () → Promise de las fuentes del 11:11
 * @param {Function} [o.propios]      () → los correos del dueño (no les llega)
 * @param {Function} [o.frenadoPara]  (correo) → true si ese correo tiene que esperar (Gmail los retiene)
 * @param {Function} [o.enHorario]    (t) → true de 9:00 a 22:00 de Chile
 */
function crear({ load, save, ruleta, enviar, fuentes, propios = () => [], frenadoPara = () => false, enHorario = () => true,
  ahora = () => Date.now(), esperar = ms => new Promise(r => setTimeout(r, ms)) }) {
  let st = null, cargando = null, corriendo = null, ultima = null, cola = Promise.resolve();
  const porId = new Map();

  function cargar() {
    if (st) return Promise.resolve(st);
    if (!cargando) {
      cargando = Promise.resolve().then(() => load(ARCHIVO, null)).catch(() => null).then(g => {
        st = g && g.enviados ? g : { inicio: null, pausa: false, terminado: null, dias: {}, enviados: {}, respuestas: {}, fallidos: {} };
        for (const k of ['dias', 'enviados', 'respuestas', 'fallidos']) st[k] = st[k] || {};
        porId.clear();
        for (const [k, x] of Object.entries(st.enviados)) if (x && x.i) porId.set(x.i, k);
        return st;
      });
    }
    return cargando;
  }
  const guardar = () => Promise.resolve().then(() => save(ARCHIVO, st)).catch(e => console.error('[que-falto] Error guardando:', e.message));
  const bajasDe = async () => (ruleta && typeof ruleta.bajas === 'function' ? ruleta.bajas() : []);
  const salidos = () => Object.keys(st.enviados).length;

  // Cuántos pueden salir hoy: 500 mientras no hayan salido 500 antes de hoy, después 1.000.
  function topeHoy(t) {
    const hoy = diaChile(t);
    const antes = Object.entries(st.dias).reduce((n, [d, v]) => n + (d < hoy ? Number(v) || 0 : 0), 0);
    return antes < PRIMER_TRAMO ? PRIMER_TRAMO : POR_DIA;
  }

  async function revisar() {
    if (corriendo) return corriendo;
    corriendo = (async () => {
      await cargar();
      const t = ahora(), hoy = diaChile(t);
      if (!st.inicio) return { enviados: 0, motivo: 'sin empezar' };
      if (st.pausa) return { enviados: 0, motivo: 'en pausa' };
      if (st.terminado) return { enviados: 0, motivo: 'terminado' };
      if (!enHorario(t)) return { enviados: 0, motivo: 'fuera de horario' };
      const cupo = Math.min(POR_VUELTA, Math.max(0, topeHoy(t) - (st.dias[hoy] || 0)));
      if (!cupo) return { enviados: 0, motivo: 'listo el tope de hoy' };
      const { listos, esperan } = audiencia(await fuentes(), { enviados: st.enviados, bajas: await bajasDe(), propios: propios(), inicio: st.inicio, ahora: t });
      const lote = [];
      let frenados = 0;
      for (const p of listos) {
        if (lote.length >= cupo) break;
        if ((st.fallidos[p.clave] || 0) >= MAX_FALLOS) continue;
        if (frenadoPara(p.email)) { frenados++; continue; }
        lote.push(p);
      }
      const quedan = listos.filter(p => (st.fallidos[p.clave] || 0) < MAX_FALLOS).length;
      if (!quedan && !esperan.length) {
        st.terminado = new Date(t).toISOString();
        await guardar();
        return (ultima = { t: st.terminado, enviados: 0, frenados: 0, motivo: 'terminado', listos: 0, esperan: 0 });
      }
      // Quedan anotados ANTES de mandarlos: si el servidor se reinicia a mitad, a nadie le llega dos veces.
      for (const p of lote) {
        const i = idNuevo();
        st.enviados[p.clave] = { i, e: p.email, t: new Date(t).toISOString() };
        porId.set(i, p.clave);
      }
      if (lote.length) await guardar();
      let enviados = 0, seguidos = 0, motivo = null, j = 0;
      for (; j < lote.length; j++) {
        const p = lote[j], x = st.enviados[p.clave];
        let r;
        try {
          r = await enviar({ email: p.email, id: x.i });
          if (r && !r.ok && r.status === 429 && !esCuota(r)) { await esperar(2000); r = await enviar({ email: p.email, id: x.i }); }
        } catch (e) { r = { ok: false, status: 0, cuerpo: e.message }; }
        if (r && r.ok) { enviados++; seguidos = 0; delete st.fallidos[p.clave]; await esperar(PAUSA_MS); continue; }
        delete st.enviados[p.clave]; porId.delete(x.i);
        if (esCuota(r) || (r && r.status === 429)) { motivo = 'Resend no tiene cupo ahora: sigue en la próxima vuelta.'; j++; break; }
        st.fallidos[p.clave] = (st.fallidos[p.clave] || 0) + 1;
        if (++seguidos >= MAX_FALLOS_SEGUIDOS) { motivo = 'Resend no está enviando (' + ((r && r.status) || 'sin respuesta') + '): ' + limpio(r && r.cuerpo, 140); j++; break; }
        await esperar(PAUSA_MS);
      }
      for (; j < lote.length; j++) { const x = st.enviados[lote[j].clave]; if (x) porId.delete(x.i); delete st.enviados[lote[j].clave]; } // no alcanzaron a salir
      st.dias[hoy] = (st.dias[hoy] || 0) + enviados;
      await guardar();
      return (ultima = { t: new Date(t).toISOString(), enviados, frenados, motivo, listos: Math.max(0, quedan - enviados), esperan: esperan.length });
    })().finally(() => { corriendo = null; });
    return corriendo;
  }

  // La respuesta de la página, de a una: un doble toque no crea dos códigos.
  async function responderUna({ i, r, texto } = {}) {
    await cargar();
    const id = String(i || '').slice(0, 24);
    const resp = r == null || r === '' ? null : String(r);
    if (resp !== null && !Object.prototype.hasOwnProperty.call(RESPUESTAS, resp)) throw new ErrorFalto('Esa respuesta no existe.');
    const nota = texto == null ? null : limpio(texto, TEXTO_MAX);
    if (PRUEBA.test(id)) return { ok: true, prueba: true, r: resp, codigo: null, vence: new Date(ahora() + VIGENCIA_MS).toISOString() };
    const clave = porId.get(id);
    if (!clave || !st.enviados[clave]) return null;
    const antes = Object.prototype.hasOwnProperty.call(st.respuestas, id) ? st.respuestas[id] : null;
    if (!resp && !nota && !(antes && antes.r)) throw new ErrorFalto('Toca la respuesta que más se acerque.');
    const t = new Date(ahora()).toISOString();
    const x = antes || (st.respuestas[id] = { t, n: 0 });
    if (resp && resp !== x.r) { x.r = resp; x.n++; x.u = t; }
    if (nota !== null) { if (nota) x.texto = nota; else delete x.texto; x.u = t; }
    if (!x.codigo) {
      try {
        const c = await ruleta.generar(PREMIO, { email: st.enviados[clave].e, vigenciaMs: VIGENCIA_MS, campana: CAMPANA });
        x.codigo = c.codigo; x.vence = new Date(c.vence).toISOString();
      } catch (e) { console.error('[que-falto] código:', e.message); } // la respuesta cuenta igual
    }
    await guardar();
    return { ok: true, r: x.r || null, codigo: x.codigo || null, vence: x.vence || null };
  }
  function responder(datos) { return (cola = cola.catch(() => {}).then(() => responderUna(datos || {}))); }

  // Solo cuentas, nunca un correo. textos: las líneas que escribieron (para el panel y la IA DEUS, no para métricas).
  async function estado({ textos = 0 } = {}) {
    await cargar();
    const t = ahora(), hoy = diaChile(t), lista = Object.values(st.respuestas);
    const porRespuesta = Object.fromEntries(ORDEN.map(k => [k, 0]));
    for (const x of lista) if (x && x.r && porRespuesta[x.r] != null) porRespuesta[x.r]++;
    const o = {
      inicio: st.inicio, pausa: !!st.pausa, terminado: st.terminado || null,
      enviados: salidos(), hoy: st.dias[hoy] || 0, topeHoy: st.inicio ? topeHoy(t) : PRIMER_TRAMO,
      respondieron: lista.filter(x => x && (x.r || x.texto)).length, porRespuesta,
      escribieron: lista.filter(x => x && x.texto).length, cambiaron: lista.filter(x => x && x.n > 1).length,
      codigos: lista.filter(x => x && x.codigo).length, ultimaVuelta: ultima,
    };
    if (textos > 0) {
      o.textos = lista.filter(x => x && x.texto).sort((a, b) => String(b.u || b.t).localeCompare(String(a.u || a.t))).slice(0, textos)
        .map(x => ({ r: x.r || null, texto: x.texto, fecha: x.u || x.t }));
    }
    return o;
  }

  // Cuántos y cómo va. fuentes: las del 11:11 (también dice cuántos compraron con su 10%).
  async function vistaPrevia(f, opciones = {}) {
    await cargar();
    const t = ahora();
    const { listos, esperan } = audiencia(f || {}, { enviados: st.enviados, bajas: await bajasDe(), propios: propios(), inicio: st.inicio, ahora: t });
    const porOrigen = { ruleta: 0, checkout: 0 };
    for (const p of listos) for (const o of p.origenes || []) if (porOrigen[o] != null) porOrigen[o]++;
    const compraron = ((f && f.personasRuleta) || []).filter(p => p && p.campana === CAMPANA && p.estado === 'usado').length;
    return { ...(await estado(opciones)), quienes: listos.length + esperan.length, listos: listos.length, esperan: esperan.length,
      gmail: listos.filter(p => esGmail(p.email)).length, porOrigen, compraron };
  }

  async function iniciar() {
    await cargar();
    if (!st.inicio) st.inicio = new Date(ahora()).toISOString();
    st.pausa = false;
    await guardar();
    revisar().catch(e => console.error('[que-falto]', e.message));
    return estado();
  }
  async function pausar(si) {
    await cargar();
    if (!st.inicio) return estado();
    st.pausa = !!si;
    await guardar();
    if (!si) revisar().catch(e => console.error('[que-falto]', e.message));
    return estado();
  }
  // Al dueño, para que lo vea en su correo: la página responde de muestra y no crea ningún código.
  async function prueba(email) {
    const id = 'prueba-' + idNuevo().slice(0, 10);
    return enviar({ email, id, prueba: true });
  }

  return { revisar, responder, estado, vistaPrevia, iniciar, pausar, prueba };
}

let unico = null;
function servicio(deps) { if (!unico && deps) unico = crear(deps); return unico; }
// Cada 10 minutos (sale solo si el dueño ya apretó «Enviar»).
function iniciarVueltas(s) {
  const vuelta = () => s.revisar().catch(e => console.error('[que-falto]', e.message));
  setTimeout(vuelta, 2 * 60 * 1000).unref();
  setInterval(vuelta, 10 * 60 * 1000).unref();
}

module.exports = { audiencia, crear, servicio, iniciarVueltas, ErrorFalto, RESPUESTAS, ORDEN, CAMPANA, PREMIO, VIGENCIA_MS, ESPERA_MS, PRIMER_TRAMO, POR_DIA, POR_VUELTA, ARCHIVO };
