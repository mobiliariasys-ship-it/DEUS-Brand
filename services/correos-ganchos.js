'use strict';
// Ganchos de los correos de la ruleta (pedido del dueño, 25-dic-2026: «que los recordatorios
// tengan un sistema más complejo de entrega, más estratégico, con distintos ganchos de texto», y
// «las primeras palabras son importantes ya que son las que salen en la notificación»).
//
// Cada correo (rec1, rec2, resc1, resc2) tiene varias versiones de asunto + línea de vista previa.
// La versión «a» es la de antes. Al mandar, elegir() sortea una según el reparto del día del motor
// de pruebas (services/ruleta-pruebas.js, familia «correos»): la que junta más clics por cada 100
// enviados sale más, ninguna baja de 10%, y con 95% de seguridad tres días seguidos queda sola.
// El link del correo lleva &g=<versión> y la tienda cuenta el clic (y la compra) a esa versión.
//
// Reglas de los asuntos (las del dueño):
//  - El gancho va en las primeras 4-5 palabras: la notificación del celular corta el asunto a
//    unos 35-40 caracteres. El número fuerte (el premio o el precio final) va temprano.
//  - Un emoji al principio que adelante el gancho.
//  - La vista previa sigue al asunto, no lo repite: el plazo y un segundo beneficio.
//  - Solo promesas reales de la tienda: envío gratis a todo Chile (1 a 2 días), 2 correas
//    incluidas, app Da Halo gratis sin mensualidad ($0 al mes), batería de unos 20 días, garantía
//    de 6 meses, 10 días de satisfacción, 3 cuotas sin interés, +1.000 usuarios.

const ETAPAS = { rec1: 'cr1', rec2: 'cr2', resc1: 'cs1', resc2: 'cs2' };

const money = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');

// ── Datos comunes que usan los ganchos ──
// oferta: el premio en corto («$10.000 OFF», «10% OFF», «2 correas extra + 5% OFF»).
// correas: las que trae la caja; con el premio de las correas, 4 (las 2 de siempre + las 2 del premio).
// final: el precio de la DEUS Band con el premio (solo si el premio descuenta plata).
function ofertaDe(premio, precio) {
  const p = premio || {};
  const descuento = (p.tipo === 'descuento' ? (p.monto ? p.monto : Math.ceil(precio * (p.pct || 0) / 100)) : 0)
    + (p.pctExtra ? Math.ceil(precio * p.pctExtra / 100) : 0);
  let oferta;
  if (p.tipo === 'correa') oferta = '2 correas extra' + (p.pctExtra ? ' + ' + p.pctExtra + '% OFF' : '');
  else if (p.tipo === 'tapones') oferta = 'Tapones de regalo' + (p.pctExtra ? ' + ' + p.pctExtra + '% OFF' : '');
  else oferta = p.etiqueta || 'tu premio';
  return { oferta, final: descuento > 0 ? money(precio - descuento) : null, mejorado: !!(p.mejoradoDe || p.pctExtra), correas: p.tipo === 'correa' ? '4 correas' : '2 correas' };
}
function horaChile(t) {
  return new Date(t).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
}
function cuandoChile(t, ahora) {
  const dia = x => new Date(x).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  return dia(t) === dia(ahora) ? 'hoy' : 'mañana';
}

// ── Las versiones ──
// Cada una: (c) => { asunto, previa }. «a» devuelve null: el correo usa su asunto de siempre.
// c (recordatorios): { oferta, final, mejorado, horas, vence, cuando, hora }
// c (rescates): { oferta, final, cuando } (el código vence a las 12:00)
const GANCHOS = {
  rec1: {
    a: () => null,
    b: c => ({
      asunto: `🚚 ${c.oferta} + envío gratis${c.correas === '4 correas' ? '' : ' + 2 correas'}`,
      previa: `${c.mejorado ? 'Te mejoramos tu premio. ' : ''}Tu código vence ${c.cuando} a las ${c.hora}. Llega en 1 a 2 días a todo Chile.`,
    }),
    c: c => ({
      asunto: c.final ? `💰 Tu DEUS Band a ${c.final} + envío gratis` : `💰 ${c.oferta} en tu DEUS Band + envío gratis`,
      previa: `${c.mejorado ? 'Te mejoramos tu premio. ' : ''}Con ${c.correas} incluidas y 3 cuotas sin interés. Vence ${c.cuando} a las ${c.hora}.`,
    }),
    d: c => ({
      asunto: `💸 $0 al mes, para siempre · ${c.oferta}`,
      previa: `La app Da Halo es gratis en iOS y Android, sin suscripción. Tu ${c.oferta} vence ${c.cuando} a las ${c.hora}.`,
    }),
  },
  rec2: {
    a: () => null,
    b: c => ({
      asunto: c.final ? `⏰ ${c.horas} h: tu DEUS Band a ${c.final}` : `⏰ ${c.horas} h para usar tu ${c.oferta}`,
      previa: `Último aviso: vence ${c.cuando} a las ${c.hora}. Envío gratis y ${c.correas} incluidas.`,
    }),
    c: c => ({
      asunto: `🔥 Último aviso: ${c.oferta} + envío gratis`,
      previa: `Te quedan ${c.horas} ${c.horas === 1 ? 'hora' : 'horas'}: vence ${c.cuando} a las ${c.hora}. Después el código deja de servir.`,
    }),
    d: c => ({
      asunto: `⏰ Vence ${c.cuando}: ${c.oferta}${c.correas === '4 correas' ? '' : ' + 2 correas'}`,
      previa: `Quedan ${c.horas} ${c.horas === 1 ? 'hora' : 'horas'}. Silicona deportiva + nylon, envío gratis a todo Chile.`,
    }),
  },
  resc1: {
    a: () => null,
    b: c => ({
      asunto: `🛡️ ${c.oferta} + 10 días para probarla`,
      previa: `6 meses de garantía y sin mensualidad. Tu código vale hasta ${c.cuando} a las 12:00.`,
    }),
    c: c => ({
      asunto: c.final ? `💰 Tu DEUS Band a ${c.final} hasta ${c.cuando}` : `💰 ${c.oferta} en tu DEUS Band hasta ${c.cuando}`,
      previa: `Te guardamos un descuento hasta ${c.cuando} a las 12:00. Envío gratis y 3 cuotas sin interés.`,
    }),
    d: c => ({
      asunto: `🚚 ${c.oferta} + envío gratis en 1-2 días`,
      previa: `Te guardamos este descuento hasta ${c.cuando} a las 12:00. Incluye ${c.correas}.`,
    }),
  },
  resc2: {
    a: () => null,
    b: c => ({
      asunto: `⭐ +1.000 en Chile ya la usan: ${c.oferta}`,
      previa: `Último aviso: tu descuento vence ${c.cuando} a las 12:00. Envío gratis en 1 a 2 días.`,
    }),
    c: c => ({
      asunto: c.final ? `🚨 Último aviso: DEUS Band a ${c.final}` : `🚨 Último aviso: ${c.oferta} en tu DEUS Band`,
      previa: `Vence ${c.cuando} a las 12:00. Después el código deja de servir. Envío gratis y 3 cuotas sin interés.`,
    }),
    d: c => ({
      asunto: `🔋 20 días sin cargarla · ${c.oferta}`,
      previa: `Tu descuento vence ${c.cuando} a las 12:00. Envío gratis y ${c.correas} incluidas.`,
    }),
  },
};

// Contexto para los recordatorios (un solo código; con dos códigos el correo usa su asunto de antes).
function contextoRecordatorio({ codigos, vence, horasQuedan }, precio, ahora = Date.now()) {
  const c0 = (codigos || [])[0] || {};
  const fv = Date.parse(vence || c0.vence) || ahora;
  return { ...ofertaDe(c0.premio, precio), horas: Math.max(1, Number(horasQuedan) || 1), vence: fv, cuando: cuandoChile(fv, ahora), hora: horaChile(fv) };
}
// Contexto para los rescates: el descuento del rescate y cuándo vence (siempre a las 12:00).
function contextoRescate({ premio, vence }, precio, ahora = Date.now()) {
  const fv = Date.parse(vence) || ahora;
  return { ...ofertaDe(premio, precio), cuando: cuandoChile(fv, ahora) };
}

// ── El motor (services/ruleta-pruebas.js) lo conecta el servidor al arrancar ──
let motor = null;
function conectar(m) { motor = m; }

// Sortea la versión de la etapa según el reparto de hoy (o la que ganó). Sin motor: «a».
async function elegir(etapa, azar = Math.random) {
  const vs = Object.keys(GANCHOS[etapa] || {});
  if (!vs.length || !motor) return 'a';
  let conf = null;
  try { conf = (await motor.config())[etapa]; } catch (e) { return 'a'; }
  if (!conf) return 'a';
  if (conf.ganador && vs.includes(conf.ganador)) return conf.ganador;
  const peso = v => { const n = Number(conf.pesos && conf.pesos[v]); return n > 0 ? n : 0; };
  const tot = vs.reduce((s, v) => s + peso(v), 0);
  let r = azar() * (tot || vs.length);
  for (const v of vs) { r -= tot ? peso(v) : 1; if (r < 0) return v; }
  return vs[vs.length - 1];
}
// El asunto y la vista previa de la versión (null en «a»: el correo usa los de siempre).
function texto(etapa, version, contexto) {
  const f = GANCHOS[etapa] && GANCHOS[etapa][version];
  return f ? f(contexto) : null;
}
// Un correo enviado con esa versión: suma a «enviados» en el motor.
function anotarEnvio(etapa, version) {
  if (!motor || !ETAPAS[etapa] || !(GANCHOS[etapa] || {})[version]) return;
  motor.anotarEvento('accion:' + ETAPAS[etapa] + '-' + version, false).catch(e => console.error('[correos-ganchos] envío:', e.message));
}
// La vista previa escondida del correo, con relleno para que el cliente de correo no siga
// mostrando el texto del cuerpo después de ella.
function htmlPrevia(previa) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(previa)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>`;
}

module.exports = { ETAPAS, GANCHOS, ofertaDe, contextoRecordatorio, contextoRescate, conectar, elegir, texto, anotarEnvio, htmlPrevia };
