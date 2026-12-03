'use strict';
// Enlace para darse de baja de los correos de la ruleta (pedido del dueño,
// 3-dic-2026). Va en el pie de cada correo y en la cabecera List-Unsubscribe
// (Gmail muestra "Anular suscripción" arriba del correo). Lleva el correo y una
// firma: nadie puede dar de baja a otra persona cambiando el link. Antes el pie
// decía "responde con la palabra BAJA", pero nada procesaba esas respuestas.
const crypto = require('crypto');

const SITIO = 'https://deusbrand.cl';
// Sin secreto configurado no hay link (el pie vuelve al "responde BAJA").
const secreto = () => String(process.env.BAJA_SECRET || process.env.STOCK_KEY || '').trim();
const normal = e => String(e || '').trim().toLowerCase();
const b64u = s => Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function desdeB64u(s) {
  try { return Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch (e) { return ''; }
}

function firma(email) {
  const k = secreto();
  if (!k || !normal(email)) return '';
  return crypto.createHmac('sha256', k).update('baja:' + normal(email)).digest('hex').slice(0, 24);
}

// El link del pie (y de la cabecera). '' si no hay secreto o correo.
function link(email) {
  const f = firma(email);
  return f ? `${SITIO}/ruleta/baja?e=${b64u(normal(email))}&f=${f}` : '';
}

// Lee { e, f } de la URL. Devuelve el correo si la firma calza; si no, null.
function leer(q) {
  const email = normal(desdeB64u(q && q.e));
  const f = String((q && q.f) || '');
  const esperada = firma(email);
  if (!email || !esperada || f.length !== esperada.length) return null;
  return crypto.timingSafeEqual(Buffer.from(f), Buffer.from(esperada)) ? email : null;
}

// Cabeceras para que el cliente de correo ofrezca la baja de un clic (RFC 8058).
function cabeceras(email) {
  const l = link(email);
  return l ? { 'List-Unsubscribe': `<${l}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : null;
}

module.exports = { link, leer, firma, cabeceras };
