const https = require('https');
const nodemailer = require('nodemailer');
const { CORREAS, normalizarCorreas, CORREA_PREMIO } = require('./precio');
const datosEnvio = require('./datos-envio');

const money = n => '$' + (n || 0).toLocaleString('es-CL');

// A quién le llegan los pedidos
function destinatario() {
  return process.env.MAIL_TO || process.env.GMAIL_USER;
}

// ── Correos de venta primero (pedido del dueño, 4-dic-2026) ──
// Resend acepta 2 llamadas por segundo. La ruleta, los recordatorios y el
// rescate mandan en tanda a casi ese ritmo: un correo de venta que caía en ese
// momento recibía un 429 y se perdía, porque no se reintentaba. Ahora:
//  · Todas las llamadas a Resend hacen fila, una cada 550 ms como mucho, y los
//    correos de venta se adelantan a los de marketing.
//  · Un correo de venta se reintenta al momento (a los 1,5 s, 4 s y 9 s) si
//    Resend responde 429 por ritmo, un error 5xx o no responde.
//  · Si igual no sale, queda en cola y se reintenta cada 10 minutos por 3 días
//    (services/cupo-correos.js), y el dueño recibe un aviso al celular.
//  · El marketing no sale por el Gmail del dueño ni entra a la cola.
const cupoCorreos = require('./cupo-correos');
let cupo = cupoCorreos.servicio();
let llamarResend = (...a) => llamarResendHttps(...a);
let getResend = ruta => resendGetHttps(ruta);
let dormir = ms => new Promise(r => setTimeout(r, ms));
let gmailEnviar = (...a) => enviarViaGmail(...a);
let ESPACIO_MS = 550;
const REINTENTOS_VENTA = [1500, 4000, 9000];
const filaResend = { venta: [], marketing: [] };
let ultimaLlamada = 0, atendiendo = false;
function turnoResend(clase) {
  return new Promise(resolve => {
    filaResend[clase === 'venta' ? 'venta' : 'marketing'].push(resolve); // 'masivo' y 'carrito' no se adelantan a las ventas
    atenderFila();
  });
}
function atenderFila() {
  if (atendiendo) return;
  const siguiente = filaResend.venta.shift() || filaResend.marketing.shift();
  if (!siguiente) return;
  atendiendo = true;
  const espera = Math.max(0, ultimaLlamada + ESPACIO_MS - Date.now());
  const pasar = () => { ultimaLlamada = Date.now(); atendiendo = false; siguiente(); atenderFila(); };
  if (espera) setTimeout(pasar, espera); else pasar();
}
const esTransitorio = r => !!r && !r.ok && !/^Falta /.test(String(r.cuerpo || '')) &&
  (r.status === 0 || r.status >= 500 || (r.status === 429 && !cupoCorreos.esSinCupo(r)));

// ── Envío por Resend (HTTPS — funciona en Render) ──
// `to` opcional: si no se indica, va al dueño (destinatario()).
function enviarViaResend(subject, html, attachments, to, cabeceras, clase) {
  return resendDetallado(subject, html, attachments, to, cabeceras, clase).then(r => r.ok);
}

// Igual que enviarViaResend, pero dice QUÉ respondió Resend ({ ok, status,
// cuerpo, id }). `clase`: 'venta' (por defecto: pedidos, pagos, confirmación
// y envío), 'marketing' (el premio de la ruleta), 'masivo' (recordatorios,
// rescate, 11:11) o 'carrito' (carrito abandonado: como el masivo, pero no
// espera la vuelta de a poco a Gmail). Los de venta pasan primero y se
// reintentan al momento.
async function resendDetallado(subject, html, attachments, to, cabeceras, clase = 'venta') {
  if (!process.env.RESEND_API_KEY) return llamarResend(subject, html, attachments, to, cabeceras); // sin Resend no hay fila ni cupo
  const marketing = clase === 'marketing' || clase === 'masivo' || clase === 'carrito';
  if (marketing) {
    const p = await cupo.puedeMarketing(to, clase !== 'marketing', { sinRampa: clase === 'carrito' });
    if (!p.ok) return { ok: false, status: 429, cuerpo: p.motivo };
  }
  let r;
  for (let i = 0; ; i++) {
    await turnoResend(clase);
    r = await llamarResend(subject, html, attachments, to, cabeceras, marketing ? (process.env.MAIL_FROM_MARKETING || undefined) : undefined);
    if (marketing || !esTransitorio(r) || i >= REINTENTOS_VENTA.length) break;
    console.warn('[email] Resend respondió ' + r.status + ' a un correo de venta: reintento en ' + REINTENTOS_VENTA[i] / 1000 + ' s');
    await dormir(REINTENTOS_VENTA[i]);
  }
  try { await cupo.registrar(marketing ? 'marketing' : 'venta', r, { alDueno: !to }); } catch (e) { console.error('[email] registrar:', e.message); }
  return r;
}

// La llamada a Resend tal cual ({ ok, status, cuerpo, id }): el correo 11:11 y
// los recordatorios usan el status para detenerse cuando se acaba la cuota del
// día (429) en vez de seguir generando códigos que no llegan.
// `cabeceras` opcional: la baja de un clic de los correos de la ruleta (services/baja.js).
// `from` opcional: MAIL_FROM_MARKETING para la ruleta y las promos, si se
// configuró un subdominio aparte (así su reputación en Gmail no arrastra a los
// correos de las ventas).
function llamarResendHttps(subject, html, attachments, to, cabeceras, from) {
  return new Promise(resolve => {
    const key = process.env.RESEND_API_KEY;
    const dest = to || destinatario();
    if (!key || !dest) return resolve({ ok: false, status: 0, cuerpo: 'Falta RESEND_API_KEY o destinatario' });

    const body = {
      from: from || process.env.MAIL_FROM || 'DEUS Band <onboarding@resend.dev>',
      to: [dest],
      subject,
      html
    };
    if (cabeceras) body.headers = cabeceras;
    // Reply-To: como wellness@ no tiene bandeja, las respuestas del cliente
    // se dirigen a un buzón real (por defecto, el Gmail del dueño).
    const replyTo = process.env.MAIL_REPLY_TO || process.env.GMAIL_USER;
    if (replyTo) body.reply_to = replyTo;
    if (attachments && attachments.length) body.attachments = attachments;
    const payload = JSON.stringify(body);

    const req = https.request({
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log('[email] Enviado vía Resend');
          let id = '';
          try { id = String(JSON.parse(raw).id || ''); } catch (e) { /* sin id */ }
          resolve({ ok: true, status: res.statusCode, cuerpo: '', id });
        } else {
          console.error('[email] Resend error', res.statusCode, raw.substring(0, 250));
          resolve({ ok: false, status: res.statusCode, cuerpo: raw.substring(0, 400) });
        }
      });
    });
    req.on('error', e => { console.error('[email] Resend req error', e.message); resolve({ ok: false, status: 0, cuerpo: e.message }); });
    req.setTimeout(10000, () => { req.destroy(); resolve({ ok: false, status: 0, cuerpo: 'timeout' }); });
    req.write(payload);
    req.end();
  });
}

// ── Respaldo: Gmail SMTP (sirve en local; en Render suele estar bloqueado) ──
function getTransport() {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000
  });
}

async function enviarViaGmail(subject, html, to, cabeceras) {
  const t = getTransport();
  if (!t) return false;
  try {
    const replyTo = process.env.MAIL_REPLY_TO || process.env.GMAIL_USER;
    await t.sendMail({ from: `"DEUS Band" <${process.env.GMAIL_USER}>`, to: to || destinatario(), subject, html, replyTo, ...(cabeceras ? { headers: cabeceras } : {}) });
    console.log('[email] Enviado vía Gmail');
    return true;
  } catch (e) { console.error('[email] Gmail error', e.message); return false; }
}

// `to` opcional (por defecto, el dueño). Al cliente: siempre desde DEUS, por
// Resend. Al dueño: por su propio Gmail si ese camino funciona, si no Resend.
// `clase`: 'venta' (por defecto), 'marketing' o 'masivo'. Un correo de venta que
// no sale queda en cola (se reintenta solo) y avisa al dueño.
async function enviarCorreo(subject, html, attachments, to, cabeceras, clase = 'venta') {
  // Los avisos al dueño salen por su propio Gmail cuando ese camino funciona
  // (4-dic-2026: Gmail retenía los correos del dominio y al dueño no le llegaba
  // ninguna venta; de Gmail a Gmail no hay reputación que cuidar). Si falla, o
  // el aviso trae fotos, va por Resend como siempre. AVISOS_POR_GMAIL=0 lo apaga.
  if (!to && clase === 'venta' && !(attachments && attachments.length) && process.env.AVISOS_POR_GMAIL !== '0' &&
      process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD && (await estadoSmtp()).ok &&
      await gmailEnviar(subject, html, undefined, cabeceras)) {
    cupo.ventaPorOtroLado('gmail', true).catch(() => {});
    return true;
  }
  const r = await resendDetallado(subject, html, attachments, to, cabeceras, clase);
  if (r.ok) return true;
  if (clase === 'marketing' || clase === 'masivo' || clase === 'carrito') return false;
  // El Gmail del dueño solo le escribe al dueño: a un cliente, nunca (lo pidió
  // el dueño, 4-dic-2026: lo que recibe el cliente sale siempre de DEUS). Si
  // Resend falla, el correo del cliente queda en cola y se reintenta por Resend.
  if (!to && await gmailEnviar(subject, html, undefined, cabeceras)) { cupo.ventaPorOtroLado('gmail', true).catch(() => {}); return true; }
  console.log('[email] No se pudo enviar (configura RESEND_API_KEY en Render)');
  if (process.env.RESEND_API_KEY && (to || destinatario())) {
    try {
      const pendientes = await cupo.encolar({ subject, html, attachments, to, cabeceras });
      avisarFallaVenta(r, pendientes, !to);
    } catch (e) { console.error('[email] cola:', e.message); }
  }
  return false;
}

// Quién se entera cuando un correo de venta no sale (server.js: aviso al
// celular del dueño y novedad para la IA). Uno cada 30 minutos como mucho.
const alFallarVentaCbs = [];
let ultimoAvisoFalla = 0;
function alFallarVenta(cb) { if (typeof cb === 'function') alFallarVentaCbs.push(cb); }
function avisarFallaVenta(r, pendientes, alDueno) {
  const t = Date.now();
  if (t - ultimoAvisoFalla < 30 * 60 * 1000) return;
  ultimoAvisoFalla = t;
  const e = cupoCorreos.errorPublico(r, t);
  const info = { pendientes, alDueno, status: e.status, motivo: e.nombre || e.mensaje || 'Resend no respondió' };
  for (const cb of alFallarVentaCbs) { try { cb(info); } catch (err) { console.error('[email] alFallarVenta:', err.message); } }
}

// La cola de correos de venta que no salieron: cada 10 minutos, por 3 días.
// Los del dueño llegan con "⏰ Atrasado" adelante para que se note.
function reintentarCola() {
  return cupo.reintentar(async item => {
    const asunto = item.to ? item.subject : '⏰ Atrasado · ' + item.subject;
    const r = await resendDetallado(asunto, item.html, item.attachments || null, item.to || undefined, item.cabeceras || undefined, 'venta');
    if (r.ok) return r;
    if (!item.to && await gmailEnviar(asunto, item.html, undefined, item.cabeceras || undefined)) return { ok: true }; // al cliente, solo por Resend
    return r;
  });
}
let timerCola = null;
function iniciarCorreos() {
  if (timerCola) return;
  const vuelta = () => {
    reintentarCola().catch(e => console.error('[email] cola:', e.message));
    panoramaEntregas().catch(e => console.error('[email] panorama:', e.message));
  };
  timerCola = setInterval(vuelta, 10 * 60 * 1000);
  if (timerCola.unref) timerCola.unref();
  const t0 = setTimeout(() => {
    vuelta();
    estadoSmtp().catch(() => {});
    probarCorreoDueno().catch(e => console.error('[email] prueba:', e.message));
  }, 60 * 1000);
  if (t0.unref) t0.unref();
}

// Prueba al arrancar: si en 24 horas no salió ningún correo de venta (y no se
// probó en el día), le manda al dueño un correo corto y anota qué respondió
// Resend y, 30 s después, qué pasó con ese correo (entregado, rebotado...).
async function probarCorreoDueno() {
  if (!process.env.RESEND_API_KEY || !destinatario()) return null;
  const antes = await cupo.prueba();
  if (antes && antes.fecha && Date.now() - Date.parse(antes.fecha) < 24 * 60 * 60 * 1000) return antes;
  const res = await cupo.resumen();
  if (res.ultimas24h.ventas > 0) return null;
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;max-width:560px">' +
    '<p><b>✅ Los correos de venta te están llegando.</b></p>' +
    '<p>El servidor de DEUS manda esta prueba cuando pasa un día sin correos de venta (una vez al día como mucho), para confirmar que te llegan los avisos de pedidos y pagos. No hay que hacer nada.</p></div>';
  const r = await resendDetallado('✅ Prueba: los correos de venta te llegan — DEUS Band', html, null, undefined, undefined, 'venta');
  let p = await cupo.prueba({ fecha: new Date().toISOString(), aceptadaPorResend: !!r.ok, status: r.status, error: r.ok ? null : cupoCorreos.errorPublico(r, Date.now()), estado: null });
  if (r.ok && r.id) {
    await dormir(30 * 1000);
    await turnoResend('marketing');
    const g = await getResend('/emails/' + encodeURIComponent(r.id));
    p = await cupo.prueba({ estado: g.ok ? String((g.json && g.json.last_event) || 'sin dato')
      : (g.status === 401 || g.status === 403) ? 'la clave de Resend solo permite enviar: el estado se ve en resend.com' : 'Resend no respondió (' + g.status + ')' });
  }
  return p;
}

// Lecturas a la API de Resend (estado del dominio y de un correo).
function resendGetHttps(ruta) {
  return new Promise(resolve => {
    const key = process.env.RESEND_API_KEY;
    if (!key) return resolve({ ok: false, status: 0, json: null });
    const req = https.request({ hostname: 'api.resend.com', path: ruta, method: 'GET', headers: { Authorization: `Bearer ${key}` } }, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (e) { /* no es JSON */ }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json });
      });
    });
    req.on('error', () => resolve({ ok: false, status: 0, json: null }));
    req.setTimeout(10000, () => { req.destroy(); resolve({ ok: false, status: 0, json: null }); });
    req.end();
  });
}

// Lo que hay de verdad en el DNS, visto desde Render: cada registro que pide
// Resend (firma DKIM y SPF/MX del subdominio de envío), el DMARC y quién sirve
// el dominio. Si un cambio de DNS (p. ej. el paso a Cloudflare) dejó alguno
// fuera, Gmail retrasa o rechaza los correos aunque Resend diga "Sent".
let dnsRes = null;
const resolverDns = () => dnsRes || require('dns').promises;
function conTope(p, ms) {
  let t;
  const tope = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('sin respuesta'), { code: 'ETIMEOUT' })), ms); });
  return Promise.race([p, tope]).finally(() => clearTimeout(t));
}
const normalTxt = v => String(v || '').replace(/["\s]/g, '').toLowerCase();
const normalHost = v => String(v || '').trim().replace(/\.$/, '').toLowerCase();
const errorDns = e => (e && (e.code === 'ENOTFOUND' || e.code === 'ENODATA')) ? 'falta' : 'error DNS (' + ((e && (e.code || e.message)) || '?') + ')';
async function enDns(dom, rec) {
  const r = resolverDns();
  const nombre = String(rec.name || '').trim().replace(/\.$/, '');
  const fqdn = !nombre || nombre === '@' ? dom : (nombre.toLowerCase().endsWith('.' + dom) || nombre.toLowerCase() === dom ? nombre : nombre + '.' + dom);
  const tipo = String(rec.type || '').toUpperCase();
  try {
    if (tipo === 'TXT') {
      const txt = (await conTope(r.resolveTxt(fqdn), 5000)).map(partes => [].concat(partes).join(''));
      if (!txt.length) return 'falta';
      const esperado = normalTxt(rec.value);
      if (esperado.startsWith('v=spf1')) { // basta con que el SPF incluya lo mismo
        const incluye = (esperado.match(/include:[^\s~?+]+?(?=include:|[~?+-]all|$)/g) || []);
        const spf = txt.map(normalTxt).filter(v => v.startsWith('v=spf1'));
        if (!spf.length) return 'falta';
        return spf.some(v => incluye.every(i => v.includes(i))) ? 'coincide' : 'distinto';
      }
      return txt.some(v => normalTxt(v).includes(esperado)) ? 'coincide' : 'distinto';
    }
    if (tipo === 'MX') {
      const mx = await conTope(r.resolveMx(fqdn), 5000);
      if (!mx.length) return 'falta';
      return mx.some(m => rec.parecido ? rec.parecido.test(normalHost(m.exchange)) : normalHost(m.exchange) === normalHost(rec.value)) ? 'coincide' : 'distinto';
    }
    if (tipo === 'CNAME') {
      const c = await conTope(r.resolveCname(fqdn), 5000);
      if (!c.length) return 'falta';
      return c.some(v => normalHost(v) === normalHost(rec.value)) ? 'coincide' : 'distinto';
    }
    return 'sin revisar';
  } catch (e) { return errorDns(e); }
}
async function dmarcDns(dom) {
  try {
    const txt = (await conTope(resolverDns().resolveTxt('_dmarc.' + dom), 5000)).map(p => [].concat(p).join(''));
    const d = txt.find(v => /^\s*v=DMARC1/i.test(v));
    if (!d) return 'falta';
    const p = /(?:^|;)\s*p\s*=\s*([a-z]+)/i.exec(d);
    return 'p=' + (p ? p[1].toLowerCase() : '?');
  } catch (e) { return errorDns(e); }
}
async function servidoresDns(dom) {
  try { return (await conTope(resolverDns().resolveNs(dom), 5000)).map(normalHost).sort(); }
  catch (e) { return errorDns(e); }
}
// Los registros de siempre de Resend, por si la clave no deja leer el dominio.
const REGISTROS_RESEND = [
  { record: 'DKIM', type: 'TXT', name: 'resend._domainkey', value: 'p=' },
  { record: 'SPF', type: 'MX', name: 'send', parecido: /amazonses\.com$/ },
  { record: 'SPF', type: 'TXT', name: 'send', value: 'v=spf1 include:amazonses.com ~all' }
];
async function revisarDns(dom, registros) {
  const lista = registros && registros.length ? registros : REGISTROS_RESEND;
  const enDnsLista = [];
  for (const rec of lista) enDnsLista.push(await enDns(dom, rec));
  return { enDns: enDnsLista, dmarc: await dmarcDns(dom), servidores: await servidoresDns(dom) };
}

// ¿El dominio del remitente sigue verificado en Resend? (DKIM, SPF, MX). Si
// un cambio de DNS borró esos registros, Gmail retrasa o rechaza los correos.
let dominioCache = null, dominioHora = 0;
const dominioRemitente = () => ((/@([^>\s]+)/.exec(process.env.MAIL_FROM || '') || [])[1] || '').toLowerCase() || null;
async function estadoDominio() {
  if (dominioCache && Date.now() - dominioHora < 10 * 60 * 1000) return dominioCache;
  const dom = dominioRemitente();
  let out;
  if (!process.env.RESEND_API_KEY) out = { dominio: dom, nota: 'Falta RESEND_API_KEY' };
  else {
    await turnoResend('marketing');
    const l = await getResend('/domains');
    let crudos = null;
    if (!l.ok) {
      out = { dominio: dom, nota: (l.status === 401 || l.status === 403) ? 'La clave de Resend solo permite enviar: el estado del dominio se ve en resend.com → Domains. Abajo, lo que hay en el DNS.' : 'Resend no respondió (' + l.status + ')' };
    } else {
      const d = ((l.json && l.json.data) || []).find(x => String(x.name || '').toLowerCase() === dom);
      if (!d) out = { dominio: dom, nota: dom ? 'El dominio del remitente no está en la cuenta de Resend' : 'MAIL_FROM no tiene dominio propio (sale desde resend.dev)' };
      else {
        await turnoResend('marketing');
        const det = await getResend('/domains/' + encodeURIComponent(d.id));
        crudos = det.ok ? ((det.json && det.json.records) || []) : [];
        out = { dominio: dom, estado: d.status || (det.json && det.json.status) || null, region: d.region || (det.json && det.json.region) || null };
      }
    }
    if (dom) {
      const usar = crudos && crudos.length ? crudos : REGISTROS_RESEND;
      const dns = await revisarDns(dom, usar);
      // Sin el valor de cada registro (está en resend.com → Domains): solo si
      // Resend lo da por bueno y si de verdad está en el DNS.
      out.registros = usar.map((x, i) => ({ registro: x.record || null, tipo: x.type || null, nombre: x.name || null, ...(crudos && crudos.length ? { estado: x.status || null } : {}), enDns: dns.enDns[i] }));
      out.dmarc = dns.dmarc;
      out.servidoresDns = dns.servidores;
    }
  }
  dominioCache = out;
  dominioHora = Date.now();
  return out;
}

// ¿Llegaron los últimos correos de venta? Resend dice "sent" mientras sigue
// intentando entregarlo y "delivered" cuando el servidor del destinatario
// (Gmail) lo aceptó: uno que se queda en "sent" NO ha llegado. (4-dic-2026:
// los avisos de las ventas quedaban en "sent" y al dueño no le llegaba nada.)
const estadosEntrega = new Map();
const ESTADOS_FINALES = new Set(['delivered', 'bounced', 'complained', 'opened', 'clicked', 'failed', 'canceled', 'suppressed']);
async function revisarEntregas(n = 8) {
  const estados = {};
  let sinPermiso = false;
  if (!process.env.RESEND_API_KEY) return { estados, sinPermiso };
  for (const v of await cupo.ventasPorRevisar(n)) {
    const previo = estadosEntrega.get(v.id);
    if (previo && (ESTADOS_FINALES.has(previo.estado) || Date.now() - previo.t < 2 * 60 * 1000)) { estados[v.id] = previo.estado; continue; }
    await turnoResend('marketing');
    const g = await getResend('/emails/' + encodeURIComponent(v.id));
    if (g.status === 401 || g.status === 403) { sinPermiso = true; break; }
    const estado = g.ok ? String((g.json && g.json.last_event) || 'sin dato').slice(0, 40) : 'Resend no respondió (' + g.status + ')';
    estadosEntrega.set(v.id, { estado, t: Date.now() });
    estados[v.id] = estado;
  }
  while (estadosEntrega.size > 50) estadosEntrega.delete(estadosEntrega.keys().next().value);
  return { estados, sinPermiso };
}

// Panorama de los últimos 100 correos de la cuenta (ventas y marketing): en
// qué estado quedó cada uno, cuántos iban al dueño y cómo le va a cada
// proveedor (Gmail, Microsoft...). Solo cuentas: ni correos ni asuntos.
let panoramaCache = null, panoramaHora = 0;
const contar = (o, set) => Object.entries(o || {}).reduce((n, [k, v]) => n + (set.has(k) ? v : 0), 0);
const ENTREGADOS = new Set(['delivered', 'opened', 'clicked', 'complained']);
const SIN_ENTREGAR = new Set(['sent', 'delivery_delayed', 'queued']);
const proveedorDe = cupoCorreos.proveedorDe;
const fechaResend = v => Date.parse(String(v || '').trim().replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
async function panoramaEntregas() {
  if (panoramaCache && Date.now() - panoramaHora < 2 * 60 * 1000) return panoramaCache;
  if (!process.env.RESEND_API_KEY) return null;
  await turnoResend('marketing');
  const g = await getResend('/emails?limit=100');
  let out;
  if (!g.ok) out = { nota: 'Resend no dejó listar los correos (' + g.status + ')' };
  else {
    const lista = Array.isArray(g.json && g.json.data) ? g.json.data : [];
    const dueno = String(destinatario() || '').toLowerCase();
    const sumar = (o, k) => { o[k] = (o[k] || 0) + 1; };
    const porEstado = {}, alDueno = {}, porProveedor = {};
    let desde = null, masAntiguoSinEntregar = null;
    for (const e of lista) {
      const est = String((e && e.last_event) || 'sin dato').slice(0, 40);
      const t = fechaResend(e && e.created_at);
      if (Number.isFinite(t) && (desde === null || t < desde)) desde = t;
      sumar(porEstado, est);
      const tos = [].concat((e && e.to) || []).map(x => String(x).toLowerCase());
      if (dueno && tos.includes(dueno)) sumar(alDueno, est);
      const prov = proveedorDe(tos[0]);
      sumar(porProveedor[prov] = porProveedor[prov] || {}, est);
      if (SIN_ENTREGAR.has(est) && Number.isFinite(t) && Date.now() - t > 10 * 60 * 1000 && (masAntiguoSinEntregar === null || t < masAntiguoSinEntregar)) masAntiguoSinEntregar = t;
    }
    out = {
      revisados: lista.length,
      desde: desde === null ? null : new Date(desde).toISOString(),
      porEstado, alDueno, porProveedor,
      sinEntregarMasAntiguo: masAntiguoSinEntregar === null ? null : new Date(masAntiguoSinEntregar).toISOString()
    };
    const gm = porProveedor.gmail || {};
    try {
      const f = await cupo.ajustarFreno({ total: Object.values(gm).reduce((a, b) => a + b, 0), sin: contar(gm, SIN_ENTREGAR) });
      if (f.cambio) avisarFreno(f);
    } catch (e) { console.error('[email] freno:', e.message); }
  }
  panoramaCache = out;
  panoramaHora = Date.now();
  return out;
}
// Quién se entera cuando el freno por Gmail se pone o se suelta (server.js).
const alFrenoGmailCbs = [];
function alFrenoGmail(cb) { if (typeof cb === 'function') alFrenoGmailCbs.push(cb); }
function avisarFreno(f) {
  console.log('[email] freno por Gmail:', f.activo ? 'puesto' : 'suelto', JSON.stringify(f.gmail));
  for (const cb of alFrenoGmailCbs) { try { cb(f); } catch (e) { console.error('[email] alFrenoGmail:', e.message); } }
}
// ¿El marketing a este correo espera por el freno de Gmail? (premio de la ruleta)
const frenadoPara = correo => cupo.frenoActivo() && proveedorDe(correo) === 'gmail';
// Para el rescate y los recordatorios: ¿este correo espera su turno? Por el
// freno o porque ya salieron los de esta hora de la vuelta de a poco a Gmail.
const esperaGmailPara = correo => frenadoPara(correo) || cupo.rampaLlena(correo);
// El premio de un giro nuevo, con el freno puesto y un correo de Gmail: no se
// manda (el código ya sale en la pantalla con «Copiar») y se suma a los
// frenados. Cada correo que Gmail retiene le sigue bajando la reputación al
// dominio (pedido del dueño, 4-dic-2026). Devuelve true si no hay que mandarlo.
function premioEnPausa(correo) {
  if (!frenadoPara(correo)) return false;
  Promise.resolve().then(() => cupo.anotarFrenado()).catch(e => console.error('[email] anotarFrenado:', e.message));
  return true;
}

// En palabras, qué está pasando con los correos (para el dueño y la IA).
function diagnosticoCorreos(res, dominio, ent, pan) {
  const d = [];
  if (pan && pan.porProveedor) {
    for (const [prov, est] of Object.entries(pan.porProveedor)) {
      const total = Object.values(est).reduce((a, b) => a + b, 0);
      const ok = contar(est, ENTREGADOS), sin = contar(est, SIN_ENTREGAR);
      if (total >= 5 && sin / total >= 0.5) {
        d.push('De los últimos ' + total + ' correos a ' + (prov === 'otros' ? 'otros proveedores' : prov === 'gmail' ? 'Gmail' : prov) + ', ' + sin + ' siguen sin entregarse ("Sent" o "Delivery delayed") y solo ' + ok + ' se entregaron: ' +
          (prov === 'gmail' ? 'Gmail los está reteniendo. No es el cupo de Resend ni el DNS (la firma DKIM y el SPF están bien): es la reputación del dominio en Gmail, que baja cuando se manda mucho correo de promoción o la gente lo marca como spam.' : 'ese proveedor los está reteniendo.'));
      }
    }
    const dOk = contar(pan.alDueno, ENTREGADOS), dSin = contar(pan.alDueno, SIN_ENTREGAR);
    if (dSin) d.push('Al dueño: ' + dSin + ' correo(s) sin entregar y ' + dOk + ' entregado(s) entre los últimos ' + pan.revisados + '.');
  }
  // Solo los que firman y autorizan el envío (DKIM y SPF); los de recibir
  // correo o de seguimiento de clics son opcionales.
  const malos = ((dominio && dominio.registros) || []).filter(r => /^(DKIM|SPF)$/i.test(r.registro || '') && r.enDns && r.enDns !== 'coincide' && r.enDns !== 'sin revisar');
  for (const r of malos) {
    d.push((r.enDns === 'falta' ? 'Falta en el DNS' : 'Está distinto en el DNS') + ' el registro ' + [r.registro, r.tipo, r.nombre].filter(Boolean).join(' ') +
      ' que pide Resend: sin él Gmail retrasa o rechaza los correos aunque Resend diga "Sent". Cópialo tal cual desde resend.com → Domains al DNS del dominio (en Cloudflare, como "DNS only").');
  }
  if (dominio && dominio.estado && dominio.estado !== 'verified') d.push('El dominio ' + dominio.dominio + ' no está verificado en Resend (estado: ' + dominio.estado + ').');
  if (dominio && dominio.dmarc === 'falta') d.push('Falta el registro DMARC: Gmail lo pide y sin él confía menos en el dominio. En Cloudflare → DNS, agrega un TXT de nombre _dmarc con el valor v=DMARC1; p=none; (no cambia nada de lo que se manda).');
  const ventas = (res.ultimosCorreosDeVenta || []).filter(v => v.entrega);
  const hace = v => (Date.now() - Date.parse(v.fecha)) / 60000;
  const trabados = ventas.filter(v => (v.entrega === 'sent' || v.entrega === 'delivery_delayed' || v.entrega === 'queued') && hace(v) > 10);
  const rebotes = ventas.filter(v => v.entrega === 'bounced' || v.entrega === 'suppressed' || v.entrega === 'failed');
  if (trabados.length) {
    const alDueno = trabados.filter(v => v.dueno).length;
    d.push(trabados.length + ' de los últimos ' + ventas.length + ' correos de venta llevan más de 10 minutos sin entregarse (' + alDueno + ' al dueño): Resend los aceptó ("Sent") pero el servidor del destinatario (Gmail) no los recibe todavía.');
  }
  if (rebotes.length) d.push(rebotes.length + ' correo(s) de venta rebotaron o Resend no los mandó (' + rebotes.filter(v => v.dueno).length + ' al dueño). Si es el del dueño, revisa en resend.com → Suppressions que su correo no esté bloqueado.');
  if (ent && ent.sinPermiso) d.push('La clave de Resend solo permite enviar: el estado de cada correo (Sent/Delivered) se ve en resend.com → Emails.');
  if (res.colaVentas && res.colaVentas.pendientes) d.push(res.colaVentas.pendientes + ' correo(s) de venta en cola: se reintentan solos cada 10 minutos.');
  if (!d.length && ventas.length && ventas.every(v => ESTADOS_FINALES.has(v.entrega) && !rebotes.includes(v))) d.push('Los últimos correos de venta se entregaron bien.');
  return d;
}

// ¿El respaldo por el Gmail del dueño funciona desde el servidor? (Render
// suele bloquear SMTP.) Se prueba la conexión sin mandar nada, cada 30 min.
let smtpCache = null, smtpHora = 0;
let verificarSmtp = async () => {
  const t = getTransport();
  if (!t) return { ok: false, error: 'sin GMAIL_USER o GMAIL_APP_PASSWORD' };
  try { await t.verify(); return { ok: true }; }
  catch (e) { return { ok: false, error: (String(e.code || '') + ' ' + String(e.message || '')).replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[correo]').trim().slice(0, 120) }; }
  finally { try { t.close(); } catch (e) { /* nada */ } }
};
async function estadoSmtp() {
  if (smtpCache && Date.now() - smtpHora < 30 * 60 * 1000) return smtpCache;
  smtpCache = { ...(await verificarSmtp()), revisado: new Date().toISOString() };
  smtpHora = Date.now();
  return smtpCache;
}
let contarPush = async () => { try { const e = await require('./avisos-push').cuantas(); return e; } catch (e) { return null; } };

// Para /admin/metricas/correos: cuentas y estados, sin correos de clientes.
async function saludCorreos() {
  const dest = String(destinatario() || '');
  const panorama = await panoramaEntregas();
  const ent = await revisarEntregas();
  const res = await cupo.resumen(ent.estados);
  const dominio = await estadoDominio();
  const smtp = (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) ? await estadoSmtp() : null;
  const push = await contarPush();
  const diagnostico = diagnosticoCorreos(res, dominio, ent, panorama);
  if (push === 0) diagnostico.push('El aviso de ventas al celular no está activado en ningún aparato: es el camino que no depende del correo. En el panel, toca «🔔 Activar aviso de ventas» (en iPhone, primero Safari → Compartir → «Agregar a inicio» y abrir el panel desde ese ícono).');
  if (smtp && !smtp.ok && /EAUTH|535/.test(smtp.error || '')) diagnostico.push('El Gmail de respaldo no entra: Google rechaza la contraseña de aplicación (GMAIL_APP_PASSWORD en Render). Con una nueva (cuenta de Google → Seguridad → Contraseñas de aplicaciones), los avisos al dueño salen por su propio Gmail, que no depende de la reputación del dominio.');
  return {
    diagnostico,
    ...res,
    panorama,
    resendConfigurado: !!process.env.RESEND_API_KEY,
    gmailDeRespaldo: !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
    gmailSmtpDesdeServidor: smtp,
    avisosAlDuenoPorGmail: !!(smtp && smtp.ok && process.env.AVISOS_POR_GMAIL !== '0'),
    avisosPushAlDueno: { suscripciones: push },
    avisosAlDueno: dest ? dest.replace(/^(.{3}).*(@.*)$/, '$1***$2') : null,
    // Adónde llega lo que responde un cliente a un correo de DEUS (wellness@ no
    // tiene bandeja): MAIL_REPLY_TO o, si no está, el Gmail del dueño.
    respuestasDeClientesA: (() => { const r = String(process.env.MAIL_REPLY_TO || process.env.GMAIL_USER || ''); return r ? r.replace(/^(.{3}).*(@.*)$/, '$1***$2') : null; })(),
    remitente: dominioRemitente() || 'resend.dev',
    dominio
  };
}

// Para tests: reemplaza la red, las esperas y el cupo.
function _probar(o = {}) {
  if (o.llamar) llamarResend = o.llamar;
  if (o.get) getResend = o.get;
  if (o.dormir) dormir = o.dormir;
  if (o.cupo) cupo = o.cupo;
  if (o.espacio !== undefined) ESPACIO_MS = o.espacio;
  if (o.dns !== undefined) dnsRes = o.dns;
  if (o.smtp) verificarSmtp = o.smtp;
  gmailEnviar = o.gmail || ((...a) => enviarViaGmail(...a));
  contarPush = o.push || (async () => null);
  smtpCache = null;
  ultimoAvisoFalla = 0;
  dominioCache = null;
  panoramaCache = null;
  estadosEntrega.clear();
}

// ── Correo: nueva reseña para aprobar ──
async function enviarResena(review) {
  const estrellas = '★'.repeat(Math.max(1, Math.min(5, Number(review.rating) || 5)));
  // Lo que escribe la persona nunca entra como HTML.
  const limpio = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ig = limpio((review.instagram || '').replace(/^@/, ''));
  const fotos = Array.isArray(review.photos) ? review.photos : [];
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eee">
      <div style="background:#080808;color:#fff;padding:20px 24px">
        <h2 style="margin:0;letter-spacing:2px">DEUS BAND — NUEVA RESEÑA (por aprobar)</h2>
      </div>
      <div style="padding:24px;font-size:14px">
        <p style="font-size:20px;color:#e9c46a;margin:0 0 10px">${estrellas}</p>
        <table style="width:100%;border-collapse:collapse">
          <tr><td style="padding:6px 0;color:#888">Nombre</td><td style="text-align:right"><b>${limpio(review.name) || '—'}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Instagram</td><td style="text-align:right"><b>${ig ? '@' + ig : '—'}</b></td></tr>
        </table>
        <h3 style="margin:20px 0 8px">Comentario</h3>
        <p style="background:#f7f7f7;padding:14px;border-radius:8px;line-height:1.6">${limpio(review.comment)}</p>
        <p style="color:#888;margin-top:16px">📷 Fotos adjuntas: <b>${fotos.length}</b></p>
        ${review.enPanel
          ? `<p style="margin-top:20px;padding-top:14px;border-top:2px solid #080808;font-size:13px;color:#555">✅ Compra verificada: la mandó desde el correo que le llega después de recibir su banda.</p>
        <p style="margin:0"><a href="https://deusbrand.cl/admin#sec-resenas" style="display:inline-block;background:#080808;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:14px;font-weight:bold">Verla en el panel para publicarla</a></p>`
          : `<p style="margin-top:20px;padding-top:14px;border-top:2px solid #080808;font-size:13px;color:#555">
          Si la apruebas, responde este correo o avísame para publicarla en la web.
        </p>`}
      </div>
    </div>`;
  const attachments = fotos.slice(0, 4).map((f, i) => ({
    filename: f.filename || ('resena-foto-' + (i + 1) + '.jpg'),
    content: (f.base64 || '').replace(/^data:image\/\w+;base64,/, '')
  })).filter(a => a.content);
  await enviarCorreo(`⭐ Nueva reseña por aprobar${ig ? ' — @' + ig : ''}`, html, attachments);
}

// ── Diagnóstico ──
async function diagnostico() {
  const info = {
    resend_configurado: !!process.env.RESEND_API_KEY,
    gmail_user: process.env.GMAIL_USER || null,
    destinatario: destinatario() || null
  };
  try {
    const ok = await enviarViaResend('✅ Prueba DEUS (Resend)', '<p>Si ves esto, el correo por Resend funciona.</p>');
    info.resend = ok ? 'ENVIADO OK' : 'FALLÓ (revisa RESEND_API_KEY)';
  } catch (e) { info.resend = 'ERROR: ' + e.message; }
  return info;
}

// Primera fila de los correos al dueño: el color de la banda. Gmail arma la
// vista previa de la bandeja (y el aviso del celular) con el primer texto del
// correo, así que el color se ve sin abrirlo. Antes lo primero era el
// encabezado y el color quedaba a mitad del correo.
function filaColor(pedido) {
  const color = (pedido?.color || '').toString().trim();
  const texto = color ? 'Color: ' + color.toUpperCase() : (pedido?.soloTapones ? 'Solo tapones · sin banda' : (pedido?.soloCorreas ? 'Solo correas · sin banda' : ''));
  return texto
    ? `<div style="background:#f4f4f4;border-bottom:1px solid #e2e2e2;color:#111;padding:10px 24px;font-size:16px;font-weight:bold">${texto}</div>`
    : '';
}

// ── WhatsApp del cliente en los correos al dueño (pedido del dueño, 2-dic-2026) ──
// El teléfono como lo escribió el cliente → el número para wa.me (código de
// país, sin + ni espacios). Lo normal en Chile: "+56 9 1234 5678",
// "912345678" o "9 1234 5678" → 56912345678. Un número de 8 dígitos es un
// celular antiguo sin el 9. Si ya trae otro código de país, se deja tal cual.
// Si no parece un teléfono, '' (y el correo no muestra el botón).
function numeroWhatsApp(telefono) {
  const n = String(telefono || '').replace(/\D/g, '').replace(/^00/, '');
  if (n.startsWith('56') && n.length === 11) return n;
  if (n.length === 9 && n.startsWith('9')) return '56' + n;
  if (n.length === 8) return '569' + n;
  if (n.length >= 10 && n.length <= 15 && !n.startsWith('0')) return n;
  return '';
}
// Link wa.me con un mensaje ya escrito (el dueño lo puede cambiar antes de mandarlo).
function linkWhatsApp(telefono, mensaje) {
  const n = numeroWhatsApp(telefono);
  if (!n) return '';
  return 'https://wa.me/' + n + (mensaje ? '?text=' + encodeURIComponent(mensaje) : '');
}
// Link del correo de pedido nuevo (pedido del dueño, 5-dic-2026): pasa por
// deusbrand.cl/wa.html, que saluda con «buenos días», «buenas tardes» o «buenas
// noches» según la hora en que el dueño toca el link (no la del correo) y abre
// el chat. El teléfono y el nombre van después del «#»: no llegan al servidor.
function linkWhatsAppPedido(telefono, nombre) {
  const n = numeroWhatsApp(telefono);
  if (!n) return '';
  const p = new URLSearchParams({ tel: n });
  if (nombre) p.set('nombre', nombre);
  return SITIO + '/wa.html#' + p.toString();
}
// El nombre de pila como para saludar: «nicolle» o «NICOLLE» → «Nicolle».
function nombreParaSaludo(nombre) {
  const p = primerNombre(nombre);
  if (p !== p.toLowerCase() && p !== p.toUpperCase()) return p;
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}
const hrefSeguro = url => String(url).replace(/&/g, '&amp;').replace(/"/g, '%22');
function botonWhatsApp(telefono, mensaje, url = linkWhatsApp(telefono, mensaje), texto = 'Escribirle por WhatsApp') {
  return url ? `<p style="margin:14px 0 4px"><a href="${hrefSeguro(url)}" style="background:#25d366;color:#fff;padding:11px 18px;border-radius:7px;text-decoration:none;font-weight:bold;display:inline-block">💬 ${texto}</a></p>` : '';
}
// Comprar con pocos datos (26-dic-2026, services/datos-envio.js): lo que todavía falta para despachar.
// Solo los pedidos que se crearon así llevan clave; a los demás no les cambia nada.
const porCompletar = pedido => (pedido?.claveDatos ? datosEnvio.faltantes(pedido) : []);
// El correo del cliente o, si lo escribió mal, lo que puso: el dueño lo puede corregir.
const correoVisible = (correo, pedido) => correo || (pedido?.correoMalEscrito ? pedido.correoMalEscrito + ' (mal escrito)' : '');
// El teléfono en la tabla: tocarlo también abre el chat de WhatsApp.
function telefonoConWhatsApp(telefono, mensaje, url = linkWhatsApp(telefono, mensaje)) {
  const texto = String(telefono || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  return url ? `<a href="${hrefSeguro(url)}" style="color:#0a7d2c;text-decoration:underline">${texto}</a>` : (texto || '—');
}
const primerNombre = nombre => String(nombre || '').trim().split(/\s+/)[0] || '';

// ── Botón "Llenar en Starken" en el correo de pago confirmado (2-dic-2026) ──
// Abre la pre-emisión de Starken con los datos del pedido en el link; el
// marcador "DEUS → Starken" (deusbrand.cl/starken.html) los pone en el
// formulario. Solo si el envío es por Starken. Ver services/starken-datos.js.
function botonStarken(pedido) {
  const carrier = String(pedido?.shipping?.carrier || '');
  if (carrier && !/starken/i.test(carrier)) return '';
  const url = require('./starken-datos').linkStarken(pedido);
  if (!url) return '';
  return `<p style="margin:16px 0 4px"><a href="${url}" style="background:#00843d;color:#fff;padding:11px 18px;border-radius:7px;text-decoration:none;font-weight:bold;display:inline-block">📦 Llenar en Starken</a></p>
        <p style="margin:0;font-size:11px;color:#999">Abre Starken y toca el marcador "DEUS → Starken" en cada paso. ¿Primera vez? Instálalo en ${SITIO}/starken.html</p>`;
}

// ── Correo: nuevo pedido ──
async function enviarPedidoNuevo(pedido) {
  const dir = pedido.shipping.address || {};
  const linkWa = linkWhatsAppPedido(pedido.customer?.phone, nombreParaSaludo(pedido.customer?.name));
  const falta = porCompletar(pedido);
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eee">
      ${filaColor(pedido)}
      <div style="background:#080808;color:#fff;padding:20px 24px">
        <h2 style="margin:0;letter-spacing:2px">DEUS BAND — NUEVO PEDIDO</h2>
        <p style="margin:6px 0 0;color:#bbb;font-size:13px">Estado: PENDIENTE DE PAGO · ${pedido.method || 'MercadoPago'}</p>
      </div>
      ${falta.length ? `<div style="background:#fff8e6;border-bottom:1px solid #f0d48a;color:#5c4400;padding:12px 24px;font-size:14px;line-height:1.5">📱 Va a pagar sin dejar su ${datosEnvio.describir(falta)}. Si paga, la tienda se lo pide sola y te llega otro correo con todo para despachar.</div>` : ''}
      <div style="padding:24px">
        <h3 style="margin:0 0 12px">Quien recibe</h3>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0;color:#888">Nombre</td><td style="text-align:right"><b>${pedido.customer?.name || '—'}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">RUT</td><td style="text-align:right"><b>${pedido.customer?.rut || '—'}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Correo</td><td style="text-align:right"><b>${correoVisible(pedido.customer?.email, pedido) || '—'}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Teléfono</td><td style="text-align:right"><b>${telefonoConWhatsApp(pedido.customer?.phone, null, linkWa)}</b></td></tr>
        </table>
        ${botonWhatsApp(pedido.customer?.phone, null, linkWa)}
        <h3 style="margin:20px 0 12px">Producto</h3>
        <p>${pedido.product || 'DEUS Band'} — ${money(pedido.product_price)}</p>
        <p style="margin-top:6px"><b>Color elegido: ${(pedido.color || '—').toUpperCase()}</b></p>
        ${pedido.regaloTapones ? '<p style="margin-top:6px;color:#0a7d2c"><b>🎁 + Tapones de oído DEUS GRATIS (regalo)</b></p>' : ''}
        ${CORREA_PREMIO[pedido.correaPremio] ? `<p style="margin-top:6px;color:#183a73"><b>🎡 + ${CORREA_PREMIO[pedido.correaPremio].nombre}</b></p>` : ''}
        ${pedido.descuento ? `<p style="margin-top:6px;color:#0a7d2c"><b>🎡 Premio ruleta ${pedido.codigoPremio || ''}: −${money(pedido.descuento)}</b></p>` : ''}
        <h3 style="margin:20px 0 12px">Envío</h3>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0;color:#888">Empresa</td><td style="text-align:right"><b>${pedido.shipping.carrier || '—'}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Costo envío</td><td style="text-align:right">${(!pedido.shipping.cost || pedido.shipping.cost == 0) ? '<b>GRATIS (lanzamiento — paga la tienda)</b>' : money(pedido.shipping.cost)}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Región</td><td style="text-align:right">${dir.region || '—'}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Comuna</td><td style="text-align:right">${dir.commune || '—'}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Dirección</td><td style="text-align:right">${dir.address || '—'}</td></tr>
        </table>
        <div style="margin-top:20px;padding-top:16px;border-top:2px solid #080808;display:flex;justify-content:space-between">
          <b style="font-size:16px">TOTAL</b>
          <b style="font-size:16px">${money(pedido.total)}</b>
        </div>
        <p style="margin-top:24px;font-size:12px;color:#999">
          ID: ${pedido.preference_id}<br>
          Fecha: ${new Date(pedido.created_at).toLocaleString('es-CL')}<br><br>
          ⚠️ Confirma que el pago esté aprobado antes de despachar.
        </p>
      </div>
    </div>`;
  // Asunto único por pedido: si se repite el asunto, Gmail agrupa los correos en un solo hilo
  const refPedido = String(pedido.preference_id || Date.now()).slice(-6);
  await enviarCorreo(`🛒 Nuevo pedido ${pedido.soloCorreas ? 'de correas solas (sin banda)' : 'DEUS Band'}${(!pedido.soloCorreas && (normalizarCorreas(pedido.correas).length || pedido.correaPremio)) ? ' + correas' : ''}${pedido.regaloTapones ? ' + 🎁 tapones' : ''} — ${pedido.customer?.name || dir.commune || pedido.customer?.phone || pedido.customer?.email || 'sin nombre'} (${money(pedido.total)}) #${refPedido}`, html);
}

// ── Correo: pago confirmado ──
// pedido (opcional): trae los datos completos de despacho del comprador.
// completos: el segundo correo de una compra que se pagó con pocos datos, cuando el cliente llenó lo que
// faltaba (routes/datos.js).
async function enviarPagoConfirmado(payment, pedido, { completos = false } = {}) {
  const c = pedido?.customer || {};
  const dir = pedido?.shipping?.address || {};
  const correoCliente = correoVisible(c.email || payment.payer?.email, pedido) || '—';
  const fila = (label, val) => val
    ? `<tr><td style="padding:6px 0;color:#888">${label}</td><td style="text-align:right"><b>${val}</b></td></tr>`
    : '';
  const envioCosto = pedido?.shipping?.cost;
  const correas = normalizarCorreas(pedido?.correas);
  // Lo que hay que meter en el paquete además de la banda: las correas extra
  // pagadas y las 2 correas extra del premio de la ruleta.
  const correaPremio = CORREA_PREMIO[pedido?.correaPremio] || null;
  const incluir = correas.map(k => CORREAS[k].nombre).concat(correaPremio ? [correaPremio.nombre] : []);
  const colorWa = pedido?.color ? ' ' + String(pedido.color).toLowerCase() : '';
  const mensajeWa = `Hola ${primerNombre(c.name)}, te escribo de DEUS Band: tu pago está confirmado y ya estamos preparando el envío de tu DEUS Band${colorWa}.`.replace('Hola ,', 'Hola,');
  // El pedido se perdió (reinicio del servidor entre el Pagar y la
  // confirmación, ver services/pedidos-pasarela.js): la plata entró, pero no
  // hay dirección ni color. Se dice primero y con el correo para escribirle.
  const perdido = !pedido || !!pedido.sinDatosEnvio;
  // Pagó con pocos datos: se dice qué falta y el WhatsApp (o el correo, si dejó solo eso) va con el mensaje y el
  // link ya escritos.
  const falta = perdido ? [] : porCompletar(pedido);
  const faltanDatos = perdido || falta.length > 0, despachable = datosEnvio.sePuedeDespachar(falta);
  const pedirWa = falta.length ? datosEnvio.mensajeWhatsApp(pedido) : '';
  const avisoFaltan = falta.length ? `
      <div style="background:#fff8e6;border-bottom:3px solid #e0a800;color:#5c4400;padding:14px 24px;font-size:15px;line-height:1.5">
        <b>📱 FALTA SU ${datosEnvio.describir(falta).toUpperCase()}</b><br>
        Pagó sin dejar su ${datosEnvio.describir(falta)}. La tienda ya se lo está pidiendo: si lo llena, te llega otro correo con todo para despachar. Si pasa un rato y no llega, escríbele con el botón: el mensaje va listo, con el link para completarlo.${despachable ? ' Con lo demás ya puedes despacharlo: si Starken te pide un teléfono, pon el tuyo.' : ''}
        ${botonWhatsApp(c.phone, pedirWa, undefined, 'Pedirle los datos') || (datosEnvio.linkCorreo(pedido) ? `<p style="margin:14px 0 4px"><a href="${hrefSeguro(datosEnvio.linkCorreo(pedido))}" style="background:#1b2837;color:#fff;padding:11px 18px;border-radius:7px;text-decoration:none;font-weight:bold;display:inline-block">✉️ Pedirle los datos por correo</a></p>` : '')}
      </div>` : perdido ? `
      <div style="background:#fff1f0;border-bottom:3px solid #d93025;color:#7a1712;padding:14px 24px;font-size:15px;line-height:1.5">
        <b>⚠️ FALTAN LOS DATOS DE ENVÍO</b><br>
        El pago entró, pero el pedido se perdió en un reinicio del servidor: no hay dirección, color ni teléfono.
        ${correoCliente !== '—' ? `Escríbele a <b>${correoCliente}</b> para pedirle su dirección y el color antes de despachar.` : 'Busca el correo del cliente en Flow o Webpay para pedirle su dirección y el color.'}
      </div>` : '';
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eee">
      ${avisoFaltan}${perdido ? '' : filaColor(pedido)}
      <div style="background:#0a7d2c;color:#fff;padding:20px 24px">
        <h2 style="margin:0">${completos && !faltanDatos ? '📦 LLEGARON SUS DATOS — DESPACHAR' : `✅ PAGO CONFIRMADO — ${perdido || !despachable ? 'PEDIR DATOS DE ENVÍO' : 'DESPACHAR'}`}</h2>
      </div>
      ${pedido?.regaloTapones ? '<div style="background:#fff4d6;border-bottom:2px solid #e0a800;color:#5c4400;padding:12px 24px;font-size:15px;font-weight:bold">🎁 REGALO: + TAPONES DE OÍDO GRATIS — INCLUIR EN EL PAQUETE</div>' : ''}
      ${incluir.length ? `<div style="background:#e8f1ff;border-bottom:2px solid #2f6fd6;color:#183a73;padding:12px 24px;font-size:15px;font-weight:bold">➕ INCLUIR EN EL PAQUETE: ${incluir.map(n => n.toUpperCase()).join(' + ')}</div>` : ''}
      <div style="padding:24px;font-size:14px">
        <h3 style="margin:0 0 12px">Quien recibe</h3>
        <table style="width:100%;border-collapse:collapse">
          ${fila('Nombre', c.name)}
          ${fila('RUT', c.rut)}
          ${fila('Correo', correoCliente)}
          ${c.phone ? fila('Teléfono', telefonoConWhatsApp(c.phone, pedirWa || mensajeWa)) : ''}
        </table>
        ${falta.length ? '' : botonWhatsApp(c.phone, mensajeWa)}

        <h3 style="margin:20px 0 12px">Producto</h3>
        <table style="width:100%;border-collapse:collapse">
          ${fila('Detalle', pedido?.product || 'DEUS Band')}
          ${fila('Color', (pedido?.color || '').toString().toUpperCase())}
          ${pedido?.cantidad && !pedido?.soloCorreas ? fila('Cantidad', pedido.cantidad) : ''}
          ${pedido?.tapones ? fila('Extra', 'Tapones de oído DEUS') : ''}
          ${correas.map(k => fila('Extra', CORREAS[k].nombre + ' (' + CORREAS[k].detalle.toLowerCase() + ')')).join('')}
          ${correaPremio ? fila('🎡 Premio', correaPremio.nombre + ' (' + correaPremio.detalle + ')') : ''}
          ${pedido?.regaloTapones ? fila('🎁 Regalo', '+ Tapones de oído DEUS GRATIS — INCLUIR EN EL PAQUETE') : ''}
          ${pedido?.descuento ? fila('🎡 Descuento', 'Premio ruleta ' + (pedido.codigoPremio || '') + ': −' + money(pedido.descuento)) : ''}
        </table>

        <h3 style="margin:20px 0 12px">Dirección de envío</h3>
        <table style="width:100%;border-collapse:collapse">
          ${fila('Empresa', pedido?.shipping?.carrier)}
          ${fila('Región', dir.region)}
          ${fila('Comuna', dir.commune)}
          ${fila('Dirección', dir.address)}
          ${fila('Costo envío', (envioCosto === 0) ? 'GRATIS' : (envioCosto ? money(envioCosto) : ''))}
        </table>
        ${despachable ? botonStarken(pedido) : ''}

        <div style="margin-top:20px;padding-top:16px;border-top:2px solid #0a7d2c;display:flex;justify-content:space-between">
          <b style="font-size:16px">TOTAL PAGADO</b>
          <b style="font-size:16px">${money(payment.transaction_amount)}</b>
        </div>
        <p style="margin-top:14px;font-size:12px;color:#999">ID de pago: ${payment.id}${pedido?.method ? ' · ' + pedido.method : ''}</p>
        <p style="margin-top:14px;color:#0a7d2c"><b>${despachable ? 'Pago aprobado — ya puedes coordinar el envío.' : 'Pago aprobado — espera sus datos para despachar.'}</b></p>
      </div>
    </div>`;
  // Asunto único por pago para que Gmail no junte pagos distintos en un mismo hilo
  const refPago = String(payment.id || Date.now()).slice(-8);
  const nombre = c.name ? ` — ${c.name}` : (falta.length && (c.phone || c.email) ? ` — ${c.phone || c.email}` : '');
  await enviarCorreo(`${faltanDatos ? (perdido || !despachable ? '⚠️ FALTAN DATOS DE ENVÍO · ' : '📱 Falta su teléfono · ') : (completos ? '📦 Llegaron sus datos, a despachar · ' : '')}✅ Pago confirmado DEUS Band${incluir.length ? ' + ➕ CORREAS' : ''}${pedido?.regaloTapones ? ' + 🎁 TAPONES GRATIS' : ''}${nombre} (${money(payment.transaction_amount)}) #${refPago}`, html);
}

// ── Correo AL CLIENTE: su compra fue recibida ──
// datos: { email, name, monto, id, color, carrier, address }
// completar: el link para dejar lo que falta (compró con pocos datos); pide: qué falta, en palabras.
async function enviarConfirmacionCliente(datos) {
  const email = (datos.email || '').trim();
  // Sin correo válido no hay a quién escribir (ej: Webpay no entrega el email del comprador)
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.log('[email] Cliente sin correo válido, no se envía confirmación:', email || '(vacío)');
    return false;
  }
  const nombre = (datos.name || '').trim().split(' ')[0]; // vacío si compró sin dejarlo
  const dir = datos.address || {};
  const lugar = [dir.address, dir.commune, dir.region].filter(Boolean).join(', ');
  const correas = normalizarCorreas(datos.correas);
  const correaPremio = CORREA_PREMIO[datos.correaPremio] || null;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;color:#fff;padding:28px 24px;text-align:center">
        <img src="https://deusbrand.cl/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;line-height:100%;outline:none;text-decoration:none;">
      </div>
      <div style="padding:32px 28px;color:#222;font-size:15px;line-height:1.6">
        <div style="text-align:center;font-size:40px;margin-bottom:8px">✅</div>
        <h2 style="text-align:center;margin:0 0 20px;font-size:20px;color:#0a7d2c">¡Tu compra fue recibida!</h2>
        <p>Hola${nombre ? ` <b>${nombre}</b>` : ''},</p>
        <p>Recibimos tu compra correctamente y ${datos.completar ? 'en cuanto tengamos tus datos preparamos' : 'ya estamos preparando'} ${datos.soloCorreas ? 'tus <b>correas DEUS</b>' : 'tu <b>DEUS Band</b>' + (correas.length ? ' con tus <b>correas extra</b>' : '')}${datos.regaloTapones ? ' y tus <b>tapones de oído de regalo</b>' : ''}. <b>Pronto haremos tu envío</b>.</p>
        ${datos.completar ? `<div style="margin:18px 0 0;background:#fff8e6;border:1px solid #f0d48a;border-radius:10px;padding:18px 16px;color:#5c4400;text-align:center">
          <b style="font-size:16px">Solo falta tu ${datos.pide || 'dirección'} para enviártelo</b><br>Si ya lo completaste al terminar tu compra, no tienes que hacer nada.
          <p style="margin:14px 0 0"><a href="${hrefSeguro(datos.completar)}" style="display:inline-block;background:#1b2837;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;font-size:15px">Completar mis datos</a></p>
        </div>` : ''}
        ${datos.faltanDatos ? `<div style="margin:18px 0 0;background:#fff8e6;border:1px solid #f0d48a;border-radius:10px;padding:14px 16px;color:#5c4400">
          <b>Para despacharte necesitamos confirmar tus datos.</b><br>Responde este correo con tu dirección (calle, número, comuna y región), tu teléfono y el color de tu DEUS Band. Apenas los tengamos, sale tu envío.
        </div>` : ''}
        ${datos.regaloTapones ? `<div style="margin:18px 0 0;background:#eef8f1;border:1px solid #b9e0c5;border-radius:10px;padding:14px 16px;text-align:center">
          <div style="font-size:24px;line-height:1;margin-bottom:6px">🎁</div>
          <b style="color:#0a7d2c;font-size:16px">+ Tapones de oído DEUS GRATIS</b>
          <div style="font-size:13px;color:#3d6b4b;margin-top:4px">Son tu regalo por tu compra. Van en el mismo paquete que tu DEUS Band, no tienes que hacer nada más.</div>
        </div>` : ''}
        <div style="background:#f7f7f7;border-radius:10px;padding:18px 20px;margin:22px 0">
          <table style="width:100%;border-collapse:collapse;font-size:14px">
            ${datos.soloCorreas ? '' : `<tr><td style="padding:5px 0;color:#888">Producto</td><td style="text-align:right"><b>DEUS Band${datos.color ? ' — ' + String(datos.color).toUpperCase() : ''}</b></td></tr>`}
            ${correas.map(k => `<tr><td style="padding:5px 0;color:#888">${datos.soloCorreas ? 'Producto' : 'Extra'}</td><td style="text-align:right"><b>${CORREAS[k].nombre}</b></td></tr>`).join('')}
            ${correaPremio ? `<tr><td style="padding:5px 0;color:#888">🎡 Premio</td><td style="text-align:right"><b>${correaPremio.nombre.replace(' (premio ruleta)', '')}</b> <span style="display:inline-block;background:#0a7d2c;color:#ffffff;font-size:11px;font-weight:bold;border-radius:4px;padding:2px 6px">GRATIS</span></td></tr>` : ''}
            ${datos.descuento ? `<tr><td style="padding:5px 0;color:#888">🎡 Premio ruleta</td><td style="text-align:right;color:#0a7d2c"><b>−${money(datos.descuento)}</b></td></tr>` : ''}
            ${datos.regaloTapones ? `<tr><td style="padding:5px 0;color:#888">🎁 Regalo</td><td style="text-align:right"><b>+ Tapones de oído DEUS</b> <span style="display:inline-block;background:#0a7d2c;color:#ffffff;font-size:11px;font-weight:bold;letter-spacing:1px;border-radius:10px;padding:2px 8px;margin-left:4px">GRATIS</span></td></tr>` : ''}
            ${datos.carrier ? `<tr><td style="padding:5px 0;color:#888">Envío</td><td style="text-align:right">${datos.carrier}</td></tr>` : ''}
            ${lugar ? `<tr><td style="padding:5px 0;color:#888">Dirección</td><td style="text-align:right">${lugar}</td></tr>` : ''}
            <tr><td style="padding:10px 0 0;color:#888;border-top:1px solid #e2e2e2">Total pagado</td><td style="text-align:right;padding-top:10px;border-top:1px solid #e2e2e2"><b style="font-size:16px">${money(datos.monto)}</b></td></tr>
          </table>
        </div>
        <p style="margin:22px 0 6px">El envío llega en <b>1 a 3 días hábiles</b>.</p>
        <p style="margin-top:26px;color:#555">Gracias por confiar en DEUS. ✨</p>
      </div>
      <div style="background:#f0f0f0;padding:16px 24px;text-align:center;color:#999;font-size:12px">
        DEUS Band · deusbrand.cl${datos.id ? ' · Pedido ' + String(datos.id).slice(-8) : ''}
      </div>
    </div>`;
  const ok = await enviarCorreo(datos.completar ? `📦 Falta tu ${datos.pide || 'dirección'} para enviarte tu ${datos.soloCorreas ? 'pedido' : 'DEUS Band'}`
    : `✅ Recibimos tu compra — DEUS Band${datos.regaloTapones ? ' + tapones de oído gratis' : ''}`, html, null, email);
  console.log(ok ? '[email] Confirmación enviada al cliente: ' + email : '[email] No se pudo enviar confirmación al cliente: ' + email);
  return ok;
}

// ── Correo AL CLIENTE: su pedido fue despachado (con n° de seguimiento) ──
// datos: { email, name, tracking, carrier, color }
async function enviarEnvioDespachado(datos) {
  const email = (datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.log('[email] Envío: cliente sin correo válido, no se avisa:', email || '(vacío)');
    return false;
  }
  const nombre = (datos.name || '').trim().split(' ')[0] || 'Hola';
  const tracking = (datos.tracking || '').toString().trim();
  const carrier = (datos.carrier || 'la transportadora').toString().trim();
  // Link de seguimiento según la empresa
  const carrierLow = carrier.toLowerCase();
  let trackUrl = '';
  if (/chilexpress/.test(carrierLow)) trackUrl = 'https://www.chilexpress.cl/seguimiento-en-linea';
  else if (/starken/.test(carrierLow)) trackUrl = 'https://www.starken.cl/seguimiento';
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;color:#fff;padding:28px 24px;text-align:center">
        <img src="https://deusbrand.cl/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;line-height:100%;outline:none;text-decoration:none;">
      </div>
      <div style="padding:32px 28px;color:#222;font-size:15px;line-height:1.6">
        <div style="text-align:center;font-size:40px;margin-bottom:8px">📦</div>
        <h2 style="text-align:center;margin:0 0 20px;font-size:20px;color:#0a7d2c">¡Tu DEUS Band ya fue enviada!</h2>
        <p>Hola <b>${nombre}</b>,</p>
        <p>Tu pedido ya está en camino con <b>${carrier}</b>. Puedes seguir tu envío con este número de orden:</p>
        <div style="background:#f7f7f7;border:1px dashed #cfcfcf;border-radius:10px;padding:18px 20px;margin:22px 0;text-align:center">
          <div style="color:#888;font-size:12px;letter-spacing:2px;text-transform:uppercase;margin-bottom:6px">N° de seguimiento</div>
          <div style="font-size:22px;font-weight:bold;letter-spacing:1px;color:#080808">${tracking || '—'}</div>
          ${datos.color ? `<div style="margin-top:10px;color:#888;font-size:13px">DEUS Band — ${String(datos.color).toUpperCase()}</div>` : ''}
        </div>
        ${trackUrl ? `<p style="text-align:center;margin:0 0 22px"><a href="${trackUrl}" style="display:inline-block;background:#080808;color:#fff;text-decoration:none;padding:12px 26px;border-radius:8px;font-size:14px">Seguir mi envío</a></p>` : ''}
        <p style="margin:0 0 6px">El envío llega en <b>1 a 3 días hábiles</b>.</p>
        <p style="margin-top:26px;color:#555">Gracias por confiar en DEUS. ✨</p>
      </div>
      <div style="background:#f0f0f0;padding:16px 24px;text-align:center;color:#999;font-size:12px">
        DEUS Band · deusbrand.cl
      </div>
    </div>`;
  const ok = await enviarCorreo(`📦 Tu DEUS Band va en camino — N° ${tracking}`, html, null, email);
  console.log(ok ? '[email] Aviso de envío enviado al cliente: ' + email : '[email] No se pudo avisar el envío al cliente: ' + email);
  return ok;
}

// ── Correo AL CLIENTE: pedirle su reseña, cuando la banda ya le llegó ──
// Pedido del dueño (27-dic-2026): «solo cuando le llegue la banda a su casa, agradeciendo por su compra y con la
// opción de enviar una foto en el correo». Lo manda services/pedir-resena.js. La foto: con el botón (resena.html)
// o respondiendo el correo, que le llega al dueño (reply_to). Las estrellas abren la página ya marcadas.
const asuntoPedirResena = nombre => `🖤 ${nombre ? nombre + ', ¿cómo' : '¿Cómo'} te ha ido con tu DEUS Band?`;
// antiguo (30-dic-2026): la vuelta a los compradores de antes de que existiera este correo (services/pedir-resena.js).
function htmlPedirResena({ email, nombre, color, link, antiguo }) {
  const n = String(nombre || '').replace(/[<>&"]/g, '').slice(0, 30);
  const c = /rosad/i.test(color || '') ? 'rosada' : /gris/i.test(color || '') && !/negr/i.test(color || '') ? 'gris' : 'negra';
  const estrella = e => `<a href="${link}&e=${e}" style="display:inline-block;padding:4px 5px;font-size:36px;line-height:1;color:#e2b04a;text-decoration:none" title="${e} de 5">★</a>`;
  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">Gracias por tu compra. Cuéntanos en un minuto y mándanos tu foto 📷</div>
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;padding:22px 24px 18px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
      </div>
      <img src="${SITIO}/img/correo-banda-${c}.jpg" alt="Tu DEUS Band" width="600" style="display:block;width:100%;height:auto;border:0">
      <div style="padding:26px 24px 24px;text-align:center;color:#222">
        <h1 style="font-size:25px;line-height:1.25;margin:0 0 10px;color:#111">¡Gracias por tu compra${n ? ', ' + n : ''}! 🖤</h1>
        <p style="font-size:15.5px;color:#444;line-height:1.55;margin:0 0 16px">${antiguo ? 'Ya llevas un tiempo' : 'Ya llevas unos días'} con tu DEUS Band.<br><b style="color:#111">¿Cómo te ha ido con ella?</b></p>
        <div style="margin:0 0 4px;white-space:nowrap">${[1, 2, 3, 4, 5].map(estrella).join('')}</div>
        <p style="font-size:12.5px;color:#666;margin:0 0 20px">Toca las estrellas que le das</p>
        <a href="${link}" style="display:block;background:#111111;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;border-radius:12px;padding:17px 14px">📷 Enviar mi foto y mi opinión</a>
        <p style="font-size:14px;color:#555;line-height:1.55;margin:16px 0 0">Te toma un minuto. Tu foto usándola ayuda a otras personas a decidirse.</p>
        <div style="background:#f7f7f7;border-radius:12px;padding:14px 16px;margin:20px 0 0;font-size:14px;color:#444;line-height:1.55">✉️ <b>¿Te acomoda más por correo?</b><br>Responde este correo con tu foto y listo.</div>
        <p style="font-size:13.5px;color:#666;line-height:1.55;margin:18px 0 0">¿Algo no anda como esperabas? <a href="https://wa.me/56979777870?text=${encodeURIComponent('Hola, ya me llegó mi DEUS Band y necesito ayuda')}" style="color:#0a7d2c;font-weight:bold">Escríbenos por WhatsApp</a> y lo vemos.</p>
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque compraste en deusbrand.cl.${pieBaja(email, 'correos como este')}<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
}
async function enviarPedirResena(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !datos.link) return { ok: false, status: 0, cuerpo: 'faltan datos' };
  // Su nombre solo si de verdad es un nombre: «CAMILA» → «Camila»; «+569…» o «.» → sin nombre.
  const n = nombreParaSaludo(datos.nombre), nombre = /^[a-záéíóúñü'-]{2,20}$/i.test(n) ? n : '';
  const asunto = (datos.prueba ? '[Prueba] ' : '') + asuntoPedirResena(nombre);
  return resendDetallado(asunto, htmlPedirResena({ ...datos, nombre, email }), null, email, require('./baja').cabeceras(email), datos.prueba ? 'marketing' : 'masivo');
}

// ── Correo AL DUEÑO: alguien canjeó un ticket del sorteo mensual ──
async function enviarTicketSorteo(t) {
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #eee">
      <div style="background:#20160a;color:#e7cf9c;padding:18px 22px">
        <h2 style="margin:0;letter-spacing:1px">🎟️ NUEVO TICKET — Sorteo mensual</h2>
      </div>
      <div style="padding:22px;font-size:14px">
        <table style="width:100%;border-collapse:collapse">
          <tr><td style="padding:7px 0;color:#888">N° de ticket</td><td style="text-align:right"><b>${t.numero ? '#' + String(t.numero).padStart(4, '0') : '—'}</b></td></tr>
          <tr><td style="padding:7px 0;color:#888">Nombre</td><td style="text-align:right"><b>${(t.nombre||'—').replace(/</g,'&lt;')}</b></td></tr>
          <tr><td style="padding:7px 0;color:#888">Instagram</td><td style="text-align:right"><b>${(t.instagram||'—').replace(/</g,'&lt;')}</b></td></tr>
          <tr><td style="padding:7px 0;color:#888">N° de orden de envío</td><td style="text-align:right"><b>${(t.orden||'—').replace(/</g,'&lt;')}</b></td></tr>
        </table>
        <p style="margin-top:16px;font-size:12px;color:#999">Fecha: ${new Date(t.fecha||Date.now()).toLocaleString('es-CL')}<br>Guarda este correo: es tu registro de participantes del mes.</p>
      </div>
    </div>`;
  await enviarCorreo(`🎟️ Ticket sorteo — ${t.nombre || 'sin nombre'} (orden ${t.orden || '—'})`, html);
}

// ── Aviso al dueño cuando NO se pudo iniciar un pago ──────────────────────
// Se dispara cuando la pasarela (Flow, Webpay o MercadoPago) rechaza o no
// responde al crear el pago: el cliente ve "No pudimos conectar" y se va sin
// comprar. Antes esto solo se veía en los logs de Render, así que las ventas
// perdidas pasaban inadvertidas hasta que alguien reclamaba.
//
// Antirrepetición: el front reintenta hasta 4 veces seguidas, y sin esto
// llegarían 4 correos idénticos por un mismo intento. Se manda como máximo
// uno por combinación medio+cliente cada VENTANA_AVISO.
const ultimoAvisoFallo = new Map();
const VENTANA_AVISO = 5 * 60 * 1000; // 5 minutos

async function enviarPagoFallido(datos) {
  const c = datos.cliente || {};
  const clave = (datos.metodo || '?') + '|' + (c.email || c.phone || 'anonimo');
  const ahora = Date.now();
  const previo = ultimoAvisoFallo.get(clave);
  if (previo && (ahora - previo) < VENTANA_AVISO) return; // ya avisado recién
  ultimoAvisoFallo.set(clave, ahora);
  // Limpieza para que el Map no crezca indefinidamente
  if (ultimoAvisoFallo.size > 200) {
    for (const [k, t] of ultimoAvisoFallo) if (ahora - t > VENTANA_AVISO) ultimoAvisoFallo.delete(k);
  }

  const esc = s => String(s == null ? '—' : s).replace(/</g, '&lt;');
  const dir = datos.direccion || {};
  const wa = linkWhatsApp(c.phone);
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eee">
      <div style="background:#4a1010;color:#fff;padding:20px 24px">
        <h2 style="margin:0;letter-spacing:1px">⚠️ PAGO FALLIDO — venta en riesgo</h2>
        <p style="margin:6px 0 0;color:#f0b8b8;font-size:13px">El cliente NO pudo pagar con ${esc(datos.metodo)}. No se le cobró nada.</p>
      </div>
      <div style="padding:24px">
        <div style="background:#fff6f6;border-left:3px solid #c0392b;padding:12px 14px;margin-bottom:18px;font-size:13px">
          <b>Motivo técnico:</b><br><span style="color:#a33">${esc(datos.error)}</span>
        </div>
        <h3 style="margin:0 0 12px">Contacta al cliente para rescatar la venta</h3>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0;color:#888">Nombre</td><td style="text-align:right"><b>${esc(c.name)}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Teléfono</td><td style="text-align:right"><b>${esc(c.phone)}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Correo</td><td style="text-align:right"><b>${esc(c.email)}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">RUT</td><td style="text-align:right">${esc(c.rut)}</td></tr>
        </table>
        ${wa ? `<p style="margin:16px 0"><a href="${wa}" style="background:#25d366;color:#fff;padding:11px 18px;border-radius:7px;text-decoration:none;font-weight:bold;display:inline-block">Escribirle por WhatsApp</a></p>` : ''}
        <h3 style="margin:20px 0 12px">Pedido que intentó hacer</h3>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0;color:#888">Producto</td><td style="text-align:right"><b>${esc(datos.producto)}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Monto</td><td style="text-align:right"><b>${money(datos.monto)}</b></td></tr>
          <tr><td style="padding:6px 0;color:#888">Color</td><td style="text-align:right">${esc(datos.color)}</td></tr>
          <tr><td style="padding:6px 0;color:#888">Destino</td><td style="text-align:right">${esc(dir.commune)}, ${esc(dir.region)}</td></tr>
        </table>
        <p style="margin-top:18px;font-size:12px;color:#999">
          Fecha: ${new Date().toLocaleString('es-CL')}<br>
          Si te llegan varios de estos seguidos con el mismo motivo, revisa las credenciales de la pasarela en Render (Environment) — puede estar fallándole a TODOS los clientes.
        </p>
      </div>
    </div>`;
  await enviarCorreo(`⚠️ Pago fallido (${datos.metodo}) — ${c.name || 'cliente'} · ${money(datos.monto)}`, html);
}

// ── Correo AL CLIENTE: su premio de la ruleta "Gira y gana" ──
// datos: { email, codigo, premio: { id, etiqueta, tipo, monto?, pct? }, vence (ISO) }
// Los botones abren deusbrand.cl con el código ya puesto (?premio=CODIGO), así
// no tiene que copiarlo; con la correa, cada color tiene su botón.
const SITIO = 'https://deusbrand.cl';
// Pie de los correos de la ruleta con el link para darse de baja (3-dic-2026).
// Sin link (falta el secreto) vuelve al "responde BAJA" de antes.
function pieBaja(email, que) {
  const l = require('./baja').link(email);
  return l
    ? `<br><a href="${l}" style="color:#999;text-decoration:underline">Darte de baja</a> si no quieres recibir más ${que || 'correos de la ruleta'}.`
    : `<br>Si no quieres recibir más ${que || 'correos como este'}, responde con la palabra BAJA.`;
}
// Marca de qué correo vino cada clic (&c=…): la tienda la anota al llegar
// (accion:correo-<tipo>) y el panel cuenta los clics de cada correo.
// &g=<versión> (25-dic-2026): con qué gancho salió el correo (services/correos-ganchos.js).
const marca = (tipo, g) => '&c=' + tipo + (g ? '&g=' + g : '');
async function enviarPremioRuleta(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return false;
  if (datos.otro && datos.otro.codigo) return enviarDosPremiosRuleta(datos, email);
  const { precioBanda } = require('./precio');
  const premio = datos.premio || {};
  const codigo = String(datos.codigo || '');
  const link = (extra) => `${SITIO}/?premio=${encodeURIComponent(codigo)}${extra || ''}${marca('premio')}`;
  const titulo = premio.tipo === 'correa' ? '2 correas extra'
    : premio.tipo === 'tapones' ? 'Tapones de oído'
    : premio.etiqueta;
  // "viernes 6 de noviembre a las 15:42" (hora de Chile).
  const fv = new Date(datos.vence);
  const vence = fv.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
    + ' a las ' + fv.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const precio = precioBanda();
  const descuento = premio.monto ? premio.monto : (premio.pct ? Math.ceil(precio * premio.pct / 100) : 0);
  const check = (texto) => `<tr><td style="padding:9px 0;width:30px;vertical-align:middle"><span style="display:inline-block;width:22px;height:22px;border-radius:11px;background:#0a7d2c;color:#ffffff;font-weight:bold;font-size:13px;line-height:22px;text-align:center">✓</span></td><td style="padding:9px 0;font-size:14px;color:#222;text-align:left">${texto}</td></tr>`;
  const beneficios = (premio.tipo === 'correa'
    ? check('<b>2 correas extra</b> de regalo: silicona negra + tela negra o gris')
    : premio.tipo === 'tapones'
      ? check('<b>Tapones de oído DEUS</b> de regalo con tu banda')
      : check(`<b>${premio.monto ? money(premio.monto) + ' de descuento' : premio.pct + '% de descuento'}</b> en tu DEUS Band`))
    + check('<b>Envío gratis</b> a todo Chile, llega en 1 a 2 días');
  const lead = premio.tipo === 'correa'
    ? 'Tu DEUS Band llega con <b>4 correas</b>: las 2 de siempre más 2 extra, una de silicona negra y una de tela del color que elijas.'
    : premio.tipo === 'tapones'
      ? 'Tus tapones de oído DEUS van de regalo en el mismo paquete que tu banda.'
      : 'Este es tu premio. El botón de abajo abre la tienda con tu código ya aplicado.';
  // Las correas: el color de la de tela (negra o gris) se elige en la web al usar
  // el código, no acá (pedido del dueño: elegir en dos lugares confundía). La foto
  // muestra solo las 2 del premio: con la gris al lado parecían 3 (el dueño, 31-dic-2026).
  const medio = premio.tipo === 'correa'
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eeeeee;border-radius:10px;margin:0 0 18px"><tr>
         <td style="padding:10px 6px 10px 12px;width:84px;text-align:center"><img src="${SITIO}/img/correa-silicona.webp" alt="" height="64" style="height:64px;border:0"> <img src="${SITIO}/img/correa-nylon-negra.webp" alt="" height="64" style="height:64px;border:0"></td>
         <td style="padding:10px 12px 10px 4px;text-align:left;font-size:13.5px;color:#444;line-height:1.45"><b style="color:#111">Silicona negra + tela negra o gris:</b> el color de la de tela lo eliges en la web cuando uses tu código.</td>
       </tr></table>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eeeeee;border-radius:10px;margin:0 0 18px"><tr>
         <td style="padding:10px;width:88px"><img src="${SITIO}/img/thumb-negra.webp" alt="DEUS Band" width="78" height="78" style="width:78px;height:78px;border-radius:8px;display:block;border:0"></td>
         <td style="padding:10px 10px 10px 4px;text-align:left"><b style="font-size:15px;color:#111">DEUS Band</b><br>
           ${descuento ? `<s style="color:#999;font-size:13px">${money(precio)}</s> <b style="font-size:20px;color:#111">${money(precio - descuento)}</b>` : `<b style="font-size:20px;color:#111">${money(precio)}</b>`}<br>
           <span style="font-size:12px;color:#0a7d2c;font-weight:bold">Envío gratis · 3 cuotas sin interés</span></td>
       </tr></table>`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;padding:24px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
      </div>
      <div style="padding:28px 24px 24px;text-align:center;color:#222">
        <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#b0812f;font-weight:bold">Ganaste en la ruleta</div>
        <h1 style="font-size:25px;line-height:1.2;margin:8px 0 6px;color:#111">${titulo} + envío gratis</h1>
        <p style="font-size:14.5px;color:#555;line-height:1.5;margin:0 0 16px">${lead}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f7;border-radius:10px;margin:0 0 16px"><tr><td style="padding:4px 14px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${beneficios}</table>
        </td></tr></table>
        <div style="border:2px dashed #d9b46c;background:#fbf6ec;border-radius:10px;padding:12px;margin:0 0 16px">
          <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#888">Tu código</div>
          <div style="font-size:27px;font-weight:bold;letter-spacing:4px;color:#111;margin-top:4px">${codigo}</div>
        </div>
        ${medio}
        <a href="${link()}" style="display:block;background:#111111;color:#e7cf9c;text-decoration:none;font-weight:bold;letter-spacing:1.5px;font-size:14px;text-transform:uppercase;border-radius:10px;padding:16px">${premio.tipo === 'descuento' ? 'Usar mi descuento' : 'Usar mi premio'}</a>
        <p style="font-size:12.5px;color:#888;margin:14px 0 0;line-height:1.5">Tu código vence el <b>${vence}</b>. Un solo uso, en una compra hecha con <b>este mismo correo</b>.</p>
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque giraste la ruleta en deusbrand.cl.${pieBaja(email)}<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
  const asunto = `🎁 Ganaste en la ruleta DEUS: ${premio.tipo === 'descuento' ? titulo : titulo.toLowerCase()} + envío gratis`;
  const ok = await enviarCorreo(asunto, html, null, email, require('./baja').cabeceras(email), 'marketing');
  console.log(ok ? '[email] Premio de la ruleta enviado: ' + email : '[email] No se pudo enviar el premio de la ruleta: ' + email);
  return ok;
}

// "Otra oportunidad de lanzamiento" (20-nov-2026): los DOS códigos en un
// correo, cada uno con su botón, para que elija cuál usar. Usar uno anula el
// otro y los dos vencen juntos. datos: lo de enviarPremioRuleta + otro: { codigo, premio, vence }.
// Desde el 23-dic-2026 (giro de regalo, pedido del dueño: «que se tome automáticamente el que sea
// mejor»), si los dos son descuentos va solo el que más descuenta; con la correa o los tapones, elige.
async function enviarDosPremiosRuleta(datos, email) {
  const { precioBanda } = require('./precio');
  const precio = precioBanda();
  const fv = new Date(datos.otro.vence || datos.vence);
  const vence = fv.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
    + ' a las ' + fv.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const titulo = p => p.tipo === 'correa' ? '2 correas extra' : p.tipo === 'tapones' ? 'Tapones de oído' : p.etiqueta;
  const tarjeta = (x, n) => {
    const p = x.premio || {};
    const codigo = String(x.codigo || '');
    const d = p.monto ? p.monto : (p.pct ? Math.ceil(precio * p.pct / 100) : 0);
    const detalle = p.tipo === 'correa' ? 'Tu DEUS Band con <b>4 correas</b>: las 2 de siempre + 2 extra, silicona negra y tela negra o gris (la eliges en la web).'
      : p.tipo === 'tapones' ? '<b>Tapones de oído DEUS</b> de regalo en el mismo paquete que tu banda.'
      : `DEUS Band a <s style="color:#999">${money(precio)}</s> <b style="color:#111;font-size:16px">${money(precio - d)}</b>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e6dcc6;border-radius:12px;margin:0 0 14px"><tr><td style="padding:14px 16px;text-align:left">
          <div style="font-size:10.5px;letter-spacing:1.5px;text-transform:uppercase;color:#b0812f;font-weight:bold">${n}</div>
          <div style="font-size:21px;font-weight:bold;color:#111;margin:4px 0">${titulo(p)} + envío gratis</div>
          <div style="font-size:13.5px;color:#555;line-height:1.45;margin:0 0 10px">${detalle}</div>
          <div style="border:2px dashed #d9b46c;background:#fbf6ec;border-radius:8px;padding:8px 10px;margin:0 0 10px;text-align:center"><div style="font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#888">Código</div><div style="font-size:22px;font-weight:bold;letter-spacing:3px;color:#111;margin-top:2px">${codigo}</div></div>
          <a href="${SITIO}/?premio=${encodeURIComponent(codigo)}${marca('premio2')}" style="display:block;background:#111111;color:#e7cf9c;text-decoration:none;font-weight:bold;letter-spacing:1.2px;font-size:13px;text-transform:uppercase;border-radius:9px;padding:14px;text-align:center">Usar este premio</a>
        </td></tr></table>`;
  };
  const ahorro = p => p && p.tipo === 'descuento' ? (p.monto ? p.monto : (p.pct ? Math.ceil(precio * p.pct / 100) : 0)) : 0;
  const soloMejor = (datos.premio || {}).tipo === 'descuento' && (datos.otro.premio || {}).tipo === 'descuento';
  const [mejor, otro] = ahorro(datos.otro.premio) > ahorro(datos.premio) ? [datos.otro, datos] : [datos, datos.otro];
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;padding:24px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
      </div>
      <div style="padding:28px 24px 24px;text-align:center;color:#222">
        <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#b0812f;font-weight:bold">Tus 2 premios de la ruleta</div>
        ${soloMejor ? `<h1 style="font-size:25px;line-height:1.2;margin:8px 0 6px;color:#111">Te dejamos el mejor</h1>
        <p style="font-size:14.5px;color:#555;line-height:1.5;margin:0 0 18px">Ganaste dos premios y te quedas con el que más descuenta (el otro era ${titulo(otro.premio || {})}). Si llevas varias bandas, al pagar se usa solo el que más te descuente.</p>
        ${tarjeta(mejor, 'Tu premio')}
        <p style="font-size:12.5px;color:#888;margin:4px 0 0;line-height:1.5">Vence el <b>${vence}</b>. Un código por compra, hecha con <b>este mismo correo</b>.</p>`
        : `<h1 style="font-size:25px;line-height:1.2;margin:8px 0 6px;color:#111">Elige tu premio</h1>
        <p style="font-size:14.5px;color:#555;line-height:1.5;margin:0 0 18px">Lanzaste dos veces y estos son tus dos premios. Usa el que más te guste: <b>al usar uno, el otro se anula</b>.</p>
        ${tarjeta(datos, '1er lanzamiento')}
        ${tarjeta(datos.otro, '2º lanzamiento')}
        <p style="font-size:12.5px;color:#888;margin:4px 0 0;line-height:1.5">Los dos vencen el <b>${vence}</b>. Un código por compra, hecha con <b>este mismo correo</b>.</p>`}
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque giraste la ruleta en deusbrand.cl.${pieBaja(email)}<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
  const asunto = soloMejor
    ? `🎁 Te dejamos el mejor de tus 2 premios: ${titulo(mejor.premio || {})} + envío gratis`
    : `🎁 Tus 2 premios de la ruleta DEUS: elige ${titulo(datos.premio || {})} o ${titulo(datos.otro.premio || {})}`;
  const ok = await enviarCorreo(asunto, html, null, email, require('./baja').cabeceras(email), 'marketing');
  console.log(ok ? '[email] Dos premios de la ruleta enviados: ' + email : '[email] No se pudieron enviar los dos premios de la ruleta: ' + email);
  return ok;
}

// Recordatorio de la ruleta (pedido del dueño, 21-nov-2026): a quien no compró,
// 5 horas después de que se le generó el código (al otro día si fue de noche).
// Le recuerda que su código vence y le cuenta la mejora: el descuento sube a
// $10.000 OFF (hasta el 23-dic-2026, a 10% OFF), o a la correa / los tapones
// se les suma un 10% OFF (la hace services/ruleta.js). datos: { email, vence,
// codigos: [{ codigo, premio, antes, vence }] } (dos códigos si lanzó dos
// veces: sube solo uno, o ninguno si ya tiene el $10.000, y el correo dice
// cuántos mejoró). El asunto dice de qué se trata y el pie
// cómo darse de baja (art. 28 B, Ley 19.496). Solo por Resend: devuelve
// { ok, status, cuerpo } para detenerse si se acaba la cuota del día.
function textoMejora(c) {
  const p = c.premio || {}, a = c.antes || {};
  const nombre = x => x.tipo === 'correa' ? '2 correas extra' : x.tipo === 'tapones' ? 'tapones de oído de regalo' : x.etiqueta;
  if (p.mejoradoDe) return { titulo: `Tu premio sube a ${p.etiqueta}`, corto: `de ${a.etiqueta} pasa a ${p.etiqueta}` };
  if (p.pctExtra) return { titulo: `${a.tipo === 'tapones' ? 'Tapones de oído' : '2 correas extra'} + ${p.pctExtra}% OFF`, corto: `a tus ${nombre(a)} les sumamos un ${p.pctExtra}% de descuento` };
  return { titulo: `${p.etiqueta} + envío gratis`, corto: '' };
}
function asuntoRecordatorioRuleta(codigos, vez, horasQuedan) {
  const lista = codigos || [];
  if (vez === 2) {
    const h = Math.max(1, Number(horasQuedan) || 1);
    return `🚨🔥 Último aviso: ${lista.length > 1 ? 'tus códigos DEUS vencen' : 'tu código DEUS vence'} en ${h} ${h === 1 ? 'hora' : 'horas'}`;
  }
  if (lista.length > 1) {
    const mejorados = lista.filter(c => c.premio && (c.premio.mejoradoDe || c.premio.pctExtra));
    if (!mejorados.length) return '🔥 Tus códigos DEUS vencen pronto ⏰';
    if (mejorados.length > 1) return '🔥🎁 Tus códigos DEUS vencen pronto: te mejoramos los premios ⏰';
    const m = mejorados[0].premio;
    return m.mejoradoDe ? `🔥🎁 Tus códigos DEUS vencen pronto: te subimos uno a ${m.etiqueta} ⏰`
      : '🔥🎁 Tus códigos DEUS vencen pronto: te mejoramos uno ⏰';
  }
  const p = (lista[0] && lista[0].premio) || {}, a = (lista[0] && lista[0].antes) || {};
  if (p.mejoradoDe) return `🔥🎁 Te subimos el premio a ${p.etiqueta} · tu código vence pronto ⏰`;
  if (p.pctExtra) return a.tipo === 'tapones'
    ? `🔥💸 +${p.pctExtra}% OFF a tus tapones de regalo · vencen pronto ⏰`
    : `🔥💸 +${p.pctExtra}% OFF a tus 2 correas extra · vence pronto ⏰`;
  return `🔥🎁 No pierdas tu ${p.etiqueta || 'premio'} · tu código DEUS vence pronto ⏰`;
}
// Diseño de los correos de la ruleta (27-dic-2026, el dueño: «mira ese correo fome y poco
// llamativo»): los colores de la tienda (azul pizarra y el celeste de la marca), la foto de la
// banda con sus 2 correas, el premio en el título, el precio final en grande y un solo botón que
// dice lo que gana. Lo usan los 2 recordatorios y los 2 rescates. La vista previa escondida lleva
// relleno (htmlPrevia) para que en la notificación no se cuele el texto del cuerpo: antes salía
// «⏰ Tu código vence… ⏰ Último aviso: quedan 5 horas Último aviso Tus premios vencen hoy…».
const ESTILO_PREMIO = { fondo: '#0f1823', caja: '#16212d', tarjeta: '#1f2d3d', borde: '#26364a', texto: '#f3f8fc', suave: '#aebccb', tenue: '#7d8b9a', celeste: '#7cc8f0', tinta: '#0e1a26' };
const celeste = t => `<span style="color:${ESTILO_PREMIO.celeste}">${String(t).replace(/ /g, '&nbsp;')}</span>`; // «$10.000 OFF» no se corta
// «hoy a las 18:00», «esta noche a las 00:06» (vence pasada la medianoche, en menos de 12 horas)
// o «mañana a las 14:00». null si no es ninguna: el correo dice la fecha entera. Antes decía
// «vence el lunes 28 de diciembre a las 00:06» un domingo en la tarde, y sonaba a mañana.
function cuandoVence(vence, ahora = Date.now()) {
  const fv = new Date(vence).getTime();
  if (!(fv > ahora)) return null;
  const dia = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const hora = new Date(fv).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const h = Number(hora.slice(0, 2));
  if (dia(fv) === dia(ahora)) { const c = h >= 20 ? 'esta noche' : 'hoy'; return { corto: c, largo: c + ' a las ' + hora }; }
  if (dia(fv) === dia(ahora + 864e5)) {
    const c = h < 5 && fv - ahora < 12 * 36e5 ? 'esta noche' : 'mañana';
    return { corto: c, largo: c + ' a las ' + hora };
  }
  return null;
}
function nombrePremio(p) {
  p = p || {};
  if (p.tipo === 'correa') return '2 correas extra' + (p.pctExtra ? ' + ' + p.pctExtra + '% OFF' : '');
  if (p.tipo === 'tapones') return 'tapones de regalo' + (p.pctExtra ? ' + ' + p.pctExtra + '% OFF' : '');
  return p.etiqueta || 'premio';
}
// Misma cuenta que descuentoPremio() en services/precio.js (1 banda).
function descuentoDe(p, precio) {
  p = p || {};
  return (p.tipo === 'descuento' ? (p.monto ? p.monto : Math.ceil(precio * (p.pct || 0) / 100)) : 0)
    + (p.pctExtra ? Math.ceil(precio * p.pctExtra / 100) : 0);
}
// o: { previa, barra, antetitulo, titulo, lead, precio, descuento, regalo, boton, link, codigo,
// otro (un segundo premio, opcional), letraChica, email, que (para el pie de baja) }.
function htmlCorreoPremio(o) {
  const E = ESTILO_PREMIO;
  const tile = (ico, a, b) => `<td width="33%" style="padding:4px;text-align:center;vertical-align:top"><div style="background:${E.tarjeta};border-radius:10px;padding:11px 4px;color:#dfe9f3;font-size:12.5px;line-height:1.35">${ico}<br><b>${a}</b><br><span style="color:${E.suave}">${b}</span></div></td>`;
  const precioHtml = o.descuento > 0
    ? `<s style="color:${E.tenue};font-size:18px">${money(o.precio)}</s>&nbsp;&nbsp;<b style="color:${E.texto};font-size:40px;letter-spacing:-.5px">${money(o.precio - o.descuento)}</b>`
    : `<b style="color:${E.texto};font-size:40px;letter-spacing:-.5px">${money(o.precio)}</b>`;
  return `
    ${require('./correos-ganchos').htmlPrevia(o.previa)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${E.fondo}" style="background:${E.fondo}"><tr><td align="center" style="padding:0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${E.caja}" style="max-width:600px;background:${E.caja};font-family:Arial,Helvetica,sans-serif">
      <tr><td bgcolor="${E.celeste}" style="background:${E.celeste};color:${E.tinta};text-align:center;font-size:13px;font-weight:bold;letter-spacing:.6px;text-transform:uppercase;padding:10px 14px">${o.barra}</td></tr>
      <tr><td style="text-align:center;padding:22px 24px 4px"><img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="150" style="width:150px;max-width:60%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none"></td></tr>
      <tr><td style="text-align:center;padding:14px 26px 18px">
        <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:${E.celeste};font-weight:bold">${o.antetitulo}</div>
        <h1 style="font-size:30px;line-height:1.15;font-weight:bold;color:${E.texto};margin:10px 0 10px">${o.titulo}</h1>
        <p style="font-size:14.5px;color:${E.suave};line-height:1.5;margin:0">${o.lead}</p>
      </td></tr>
      <tr><td style="padding:0"><img src="${SITIO}/img/correo-banda-negra.jpg" alt="DEUS Band negra con sus 2 correas" width="600" style="display:block;width:100%;height:auto;border:0"></td></tr>
      <tr><td style="text-align:center;padding:22px 24px 4px">
        <div style="font-size:13px;color:${E.suave};letter-spacing:1px">DEUS BAND · CON TU PREMIO</div>
        <div style="margin:6px 0 0">${precioHtml}</div>
        ${o.regalo ? `<div style="font-size:14px;color:${E.celeste};font-weight:bold;margin:4px 0 0">${o.regalo}</div>` : ''}
        <div style="font-size:13px;color:${E.suave};margin:4px 0 0">o en 3 cuotas sin interés</div>
      </td></tr>
      <tr><td style="padding:12px 20px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${tile('🚚', 'Envío gratis', '1 a 2 días')}${tile('⌚', '2 correas', 'incluidas')}${tile('📱', 'App gratis', 'sin mensualidad')}
      </tr></table></td></tr>
      <tr><td style="padding:18px 24px 8px"><a href="${o.link}" style="display:block;background:${E.celeste};color:${E.tinta};text-decoration:none;text-align:center;font-weight:bold;font-size:16px;letter-spacing:1px;text-transform:uppercase;padding:17px 10px;border-radius:12px">${o.boton} →</a></td></tr>
      <tr><td style="text-align:center;padding:8px 24px 4px"><div style="display:inline-block;border:2px dashed #3d5a75;border-radius:9px;padding:7px 18px"><span style="font-size:11px;letter-spacing:1.5px;color:${E.suave}">TU CÓDIGO&nbsp;</span><b style="font-size:17px;letter-spacing:2px;color:${E.texto}">${o.codigo}</b></div></td></tr>
      ${o.otro ? `<tr><td style="padding:12px 24px 0">${o.otro}</td></tr>` : ''}
      <tr><td style="text-align:center;padding:16px 24px 22px;font-size:13px;color:${E.suave};line-height:1.6">+1.000 personas en Chile ya la usan<br>Garantía de 6 meses · 10 días para probarla</td></tr>
      <tr><td style="border-top:1px solid ${E.borde};padding:14px 20px 18px;font-size:11.5px;color:${E.tenue};text-align:center;line-height:1.6">${o.letraChica}<br>Recibiste este correo porque giraste la ruleta en deusbrand.cl.${pieBaja(o.email, o.que)}<br>DEUS Brand · Santiago, Chile</td></tr>
    </table></td></tr></table>`;
}
function htmlRecordatorioRuleta({ codigos, vence, vez, horasQuedan, email, gancho }) {
  const { precioBanda } = require('./precio');
  const precio = precioBanda();
  const lista = codigos || [];
  const fv = new Date(vence || (lista[0] && lista[0].vence));
  const venceTxt = fv.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
    + ' a las ' + fv.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const cuando = cuandoVence(fv);
  const dos = lista.length > 1;
  const ultimo = vez === 2;
  const h = Math.max(1, Number(horasQuedan) || 1);
  const quedan = h + (h === 1 ? ' hora' : ' horas');
  const linkDe = c => `${SITIO}/?premio=${encodeURIComponent(String(c.codigo || ''))}${marca(ultimo ? 'rec2' : 'rec1', gancho && gancho.version)}`;
  // El premio que más descuenta va grande; con dos códigos, el otro en una línea.
  const orden = lista.map(c => ({ c, d: descuentoDe(c.premio, precio) })).sort((x, y) => y.d - x.d);
  const top = orden[0] || { c: {}, d: 0 }, segundo = orden[1];
  const p = top.c.premio || {}, a = top.c.antes || {};
  const uno = lista[0] ? textoMejora(lista[0]) : { corto: '' };
  // Con dos códigos sube solo uno (o ninguno si ya tiene el $10.000): el correo
  // dice cuántos mejoró, sin prometer de más.
  const nMejorados = lista.filter(c => c.premio && (c.premio.mejoradoDe || c.premio.pctExtra)).length;
  const mejorado = nMejorados > 0;
  const lead = ultimo
    ? `Te quedan <b>${quedan}</b> para usar ${dos ? 'tus premios' : 'tu premio'}${mejorado ? (dos ? (nMejorados > 1 ? ' mejorados' : ', uno ya mejorado') : ' mejorado') : ''}. Después ${dos ? 'los códigos dejan' : 'el código deja'} de servir.`
    : dos
    ? 'Todavía no usas tus premios y tus códigos vencen pronto.' + (mejorado ? ` Para que no los pierdas, <b>${nMejorados > 1 ? 'te los mejoramos' : 'te mejoramos uno'}</b>.` : '') + ' Usa el que más te guste: al usar uno, el otro se anula.'
    : 'Todavía no usas tu premio y tu código vence pronto.' + (uno.corto ? ` Para que no lo pierdas, <b>${uno.corto}</b>.` : ' Úsalo antes de que se pierda.');
  const previa = dos ? (mejorado ? (nMejorados > 1 ? 'Te mejoramos tus premios.' : 'Te mejoramos uno de tus premios.') : '') : (uno.corto ? 'Te mejoramos tu premio.' : '');
  const titulo = ultimo
    ? `Tu ${celeste(nombrePremio(p))}<br>se vence ${cuando ? cuando.corto : 'en ' + quedan}`
    : dos && nMejorados > 1 ? 'Te mejoramos tus premios'
    : dos && mejorado ? 'Te mejoramos uno de tus premios'
    : p.mejoradoDe ? `Tu premio sube a ${celeste(p.etiqueta)}`
    : p.pctExtra ? `Le sumamos ${celeste(p.pctExtra + '% OFF')} ${a.tipo === 'tapones' ? 'a tus tapones de regalo' : 'a tus 2 correas extra'}`
    : `Tu ${celeste(nombrePremio(p))} te está esperando`;
  const od = segundo ? segundo.d : 0;
  const otro = segundo ? `<div style="background:${ESTILO_PREMIO.tarjeta};border-radius:10px;padding:12px 14px;font-size:13px;color:${ESTILO_PREMIO.suave};line-height:1.55;text-align:left">Tu otro premio: <b style="color:${ESTILO_PREMIO.texto}">${nombrePremio(segundo.c.premio)}</b>${od > 0 ? ' (DEUS Band a ' + money(precio - od) + ')' : ''} · código <b style="color:${ESTILO_PREMIO.texto};letter-spacing:1px">${String(segundo.c.codigo || '')}</b><br><a href="${linkDe(segundo.c)}" style="color:${ESTILO_PREMIO.celeste};font-weight:bold;text-decoration:none">Usar este →</a></div>` : '';
  return htmlCorreoPremio({
    previa: gancho && gancho.previa ? gancho.previa : `⏰ ${dos ? 'Tus códigos vencen' : 'Tu código vence'} ${cuando ? cuando.largo : 'el ' + venceTxt}. ${previa}`.trim(),
    barra: ultimo ? `⏰ Vence ${cuando ? cuando.largo : 'en ' + quedan}` : `⏰ ${dos ? 'Tus códigos vencen' : 'Tu código vence'} ${cuando ? cuando.largo : 'el ' + venceTxt}`,
    antetitulo: ultimo ? 'Último aviso' : 'Recordatorio de tu premio',
    titulo, lead, precio, descuento: top.d,
    regalo: p.tipo === 'correa' ? '+ 2 correas extra de regalo (silicona + tela negra o gris)' : p.tipo === 'tapones' ? '+ tapones de oído de regalo' : '',
    boton: p.tipo === 'descuento' && !p.pctExtra ? (p.monto ? 'Usar mis ' : 'Usar mi ') + p.etiqueta : 'Usar mi premio',
    link: linkDe(top.c), codigo: String(top.c.codigo || ''), otro,
    letraChica: `${dos ? 'Los dos vencen' : 'Tu código vence'} el <b>${venceTxt}</b>${cuando ? ' (' + cuando.corto + ')' : ''}. Un solo uso, en una compra hecha con <b>este mismo correo</b>.${dos ? ' Al usar uno, el otro se anula.' : ''}`,
    email, que: 'correos como este',
  });
}
async function enviarRecordatorioRuleta(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, status: 0, cuerpo: 'correo inválido' };
  // Los correos aprenden (25-dic-2026): con un solo código, el asunto y la vista previa salen de
  // la versión que toca hoy (services/correos-ganchos.js); con dos códigos, los de siempre.
  const ganchos = require('./correos-ganchos');
  const etapa = datos.vez === 2 ? 'rec2' : 'rec1';
  const uno = (datos.codigos || []).length === 1;
  const version = uno ? await ganchos.elegir(etapa) : null;
  const t = version ? ganchos.texto(etapa, version, ganchos.contextoRecordatorio(datos, require('./precio').precioBanda())) : null;
  const asunto = t ? t.asunto : asuntoRecordatorioRuleta(datos.codigos, datos.vez, datos.horasQuedan);
  const r = await resendDetallado(asunto, htmlRecordatorioRuleta({ ...datos, email, gancho: version ? { version, previa: t && t.previa } : null }), null, email,
    require('./baja').cabeceras(email), 'masivo');
  if (r.ok && version) ganchos.anotarEnvio(etapa, version);
  console.log(r.ok ? '[email] Recordatorio de la ruleta enviado: ' + email + (version ? ' (gancho ' + etapa + '-' + version + ')' : '') : '[email] No se pudo enviar el recordatorio de la ruleta: ' + email);
  return r;
}

// Correo "11:11" (pedido del dueño, 11-nov-2026): a quien dejó su correo y no
// compró, 10% OFF por 24 horas. Lo manda services/promo.js, de a uno.
// El asunto es lo que se ve en la notificación del celular: parte con la
// varita (pedido del dueño) y dice de qué se trata, como pide el art. 28 B de
// la Ley 19.496 para los correos promocionales; el pie da cómo darse de baja.
// Solo por Resend: devuelve { ok, status, cuerpo } para que el envío masivo
// sepa si se acabó la cuota del día.
const ASUNTO_1111 = '🪄 ¿Estabas buscando una DEUS Band? Tu 10% del 11:11 ✨ solo por 24 horas';
function html1111({ codigo, vence, email }) {
  const { precioBanda } = require('./precio');
  const precio = precioBanda();
  const descuento = Math.ceil(precio * 10 / 100); // igual que descuentoPremio()
  const link = `${SITIO}/?premio=${encodeURIComponent(codigo)}${marca('promo')}`;
  const fv = new Date(vence);
  const venceTxt = fv.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
    + ' a las ' + fv.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const check = (texto) => `<tr><td style="padding:8px 0;width:30px;vertical-align:middle"><span style="display:inline-block;width:22px;height:22px;border-radius:11px;background:#0a7d2c;color:#ffffff;font-weight:bold;font-size:13px;line-height:22px;text-align:center">✓</span></td><td style="padding:8px 0;font-size:14.5px;color:#222;text-align:left;vertical-align:middle">${texto}</td></tr>`;
  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">✨ Pide un deseo: 10% OFF en tu DEUS Band. Tu código vence en 24 horas.</div>
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#fff4d6;border-bottom:1px solid #f0d58a;color:#7a5200;padding:11px 16px;text-align:center;font-size:13.5px;font-weight:bold">⚠️ Aviso: tu 10% de descuento vence en 24 horas</div>
      <div style="background:#080808;padding:22px 24px 18px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
        <div style="margin-top:14px;font-size:12px;letter-spacing:3px;color:#e7cf9c;font-weight:bold">🪄 11:11 · PIDE UN DESEO ✨</div>
      </div>
      <div style="padding:26px 24px 24px;text-align:center;color:#222">
        <h1 style="font-size:25px;line-height:1.2;margin:0 0 10px;color:#111">¿Estabas buscando una DEUS Band?</h1>
        <p style="font-size:15px;color:#444;line-height:1.55;margin:0 0 18px">Hoy es 11.11, y a las 11:11 se piden deseos ✨. Si el tuyo era tu DEUS Band, acá te dejamos un <b>10% de descuento</b> para tu compra. Válido solo por <b>24 horas</b>.</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f7;border-radius:10px;margin:0 0 16px"><tr><td style="padding:4px 14px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${check('<b>10% de descuento</b> en tu DEUS Band')}
            ${check('<b>Envío gratis</b> a todo Chile, llega en 1 a 2 días')}
            ${check('<b>3 cuotas sin interés</b>')}
          </table>
        </td></tr></table>
        <div style="border:2px dashed #d9b46c;background:#fbf6ec;border-radius:10px;padding:12px;margin:0 0 16px">
          <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#888">Tu código mágico 🪄</div>
          <div style="font-size:27px;font-weight:bold;letter-spacing:4px;color:#111;margin-top:4px">${codigo}</div>
        </div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eeeeee;border-radius:10px;margin:0 0 18px"><tr>
          <td style="padding:10px;width:88px"><img src="${SITIO}/img/thumb-negra.webp" alt="DEUS Band" width="78" height="78" style="width:78px;height:78px;border-radius:8px;display:block;border:0"></td>
          <td style="padding:10px 10px 10px 4px;text-align:left"><b style="font-size:15px;color:#111">DEUS Band</b><br>
            <s style="color:#999;font-size:13px">${money(precio)}</s> <b style="font-size:20px;color:#111">${money(precio - descuento)}</b><br>
            <span style="font-size:12px;color:#0a7d2c;font-weight:bold">Envío gratis · 3 cuotas sin interés</span></td>
        </tr></table>
        <a href="${link}" style="display:block;background:#111111;color:#e7cf9c;text-decoration:none;font-weight:bold;letter-spacing:1.5px;font-size:14px;text-transform:uppercase;border-radius:10px;padding:16px">🪄 Usar mi 10% ahora</a>
        <p style="font-size:12.5px;color:#888;margin:14px 0 0;line-height:1.5">Tu código vence el <b>${venceTxt}</b>, 24 horas después de este correo. Un solo uso, en una compra hecha con <b>este mismo correo</b>.</p>
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque dejaste tu correo en deusbrand.cl.${pieBaja(email, 'promociones')}<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
}
async function enviarPromo1111(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, status: 0, cuerpo: 'correo inválido' };
  return resendDetallado(ASUNTO_1111, html1111({ ...datos, email }), null, email, require('./baja').cabeceras(email), 'masivo');
}

// ── Rescate de la ruleta (pedido del dueño, 3-dic-2026) ──────────────────────
// A quien se le venció el premio sin recibir recordatorio: un descuento nuevo en
// dos correos, en la tarde (vez 1) y el último aviso 7 horas después (vez 2).
// Ver services/rescate.js. El botón abre la tienda con el descuento aplicado.
// El texto sale del premio del rescate (rescate.js → PREMIO): 10% OFF hasta el
// 5-dic-2026, $10.000 OFF desde ahí.
function ofertaRescate() {
  const { premioPorId } = require('./ruleta');
  const { precioBanda } = require('./precio');
  const p = premioPorId(require('./rescate').PREMIO);
  const precio = precioBanda();
  const monto = p.monto ? p.monto : Math.ceil(precio * p.pct / 100); // igual que descuentoPremio()
  const cifra = p.monto ? money(p.monto) : p.pct + '%';
  return { precio, monto, cifra, desc: 'descuento de ' + cifra, corto: cifra + ' OFF' };
}
function asuntoRescate(vez, vence, enviado = Date.now()) {
  const o = ofertaRescate();
  const dia = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const cuando = dia(vence) === dia(enviado) ? 'hoy' : 'mañana';
  return vez === 2
    ? `🚨🔥 Último aviso: tu ${o.desc} en la DEUS Band vence ${cuando} a las 12:00`
    : `🎁 Te guardamos ${o.corto} en tu DEUS Band (hasta ${cuando} a mediodía)`;
}
function htmlRescate({ codigo, vence, email, vez, gancho }, enviado = Date.now()) {
  const o = ofertaRescate();
  const ultimo = vez === 2;
  const link = `${SITIO}/?premio=${encodeURIComponent(codigo)}${marca(ultimo ? 'resc2' : 'resc1', gancho && gancho.version)}`;
  const fv = new Date(vence);
  const dia = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const cuando = dia(fv) === dia(enviado) ? 'hoy' : 'mañana';
  const horas = Math.max(1, Math.round((fv - enviado) / 3600000));
  const lead = ultimo
    ? `Tu <b>${o.desc}</b> en la DEUS Band vence <b>${cuando} a las 12:00</b>. Después de esa hora el código deja de servir.`
    : `Hace unos días giraste la ruleta en deusbrand.cl y tu premio venció sin que alcanzaras a usarlo. Para que no te quedes sin nada, te dejamos un <b>${o.desc}</b> en tu DEUS Band hasta <b>${cuando} a las 12:00</b>.`;
  return htmlCorreoPremio({
    previa: gancho && gancho.previa ? gancho.previa : (ultimo ? 'Último aviso: tu ' + o.desc + ' vence ' + cuando + ' a las 12:00.' : 'Te dejamos un ' + o.desc + ' en tu DEUS Band, con envío gratis y 3 cuotas sin interés.'),
    barra: ultimo ? `⏰ Último aviso: quedan ${horas} ${horas === 1 ? 'hora' : 'horas'}` : `🎁 Tu ${o.desc} vale hasta ${cuando} a las 12:00`,
    antetitulo: ultimo ? 'Último aviso' : 'Te guardamos un descuento',
    titulo: ultimo ? `Tu ${celeste(o.corto)}<br>vence ${cuando} a las 12:00` : `Te guardamos ${celeste(o.corto)} en tu DEUS Band`,
    lead, precio: o.precio, descuento: o.monto,
    boton: (o.cifra.startsWith('$') ? 'Usar mis ' : 'Usar mi ') + o.corto,
    link, codigo: String(codigo || ''),
    letraChica: 'El botón abre la tienda con el descuento ya aplicado. Un solo uso, en una compra hecha con <b>este mismo correo</b>.',
    email, que: 'correos de la ruleta',
  });
}
async function enviarRescate(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, status: 0, cuerpo: 'correo inválido' };
  const vez = datos.vez === 2 ? 2 : 1;
  // Los correos aprenden (25-dic-2026): el asunto y la vista previa de la versión que toca hoy.
  const ganchos = require('./correos-ganchos');
  const etapa = vez === 2 ? 'resc2' : 'resc1';
  const version = await ganchos.elegir(etapa);
  const premio = require('./ruleta').premioPorId(require('./rescate').PREMIO);
  const t = ganchos.texto(etapa, version, ganchos.contextoRescate({ premio, vence: datos.vence }, require('./precio').precioBanda()));
  const r = await resendDetallado(t ? t.asunto : asuntoRescate(vez, datos.vence), htmlRescate({ ...datos, email, vez, gancho: { version, previa: t && t.previa } }), null, email, require('./baja').cabeceras(email), 'masivo');
  if (r.ok) ganchos.anotarEnvio(etapa, version);
  console.log(r.ok ? `[email] Rescate ${vez} enviado: ${email} (gancho ${etapa}-${version})` : `[email] No se pudo enviar el rescate ${vez}: ${email}`);
  return r;
}

// ── «¿Qué te faltó?» (pedido del dueño, 30-dic-2026; services/que-falto.js) ──
// Una sola pregunta y seis respuestas de un toque, a quien dejó su correo y no compró. Al responder, su 10% por 48
// horas. Cada botón abre opinion.html con, después del «#», el número de esa persona (nunca su correo) y su
// respuesta. Reglas del dueño para el asunto: el gancho y el premio en las primeras palabras, emoji al principio y
// una vista previa que sigue al asunto sin repetirlo.
const ASUNTO_QUE_FALTO = '🤔 ¿Qué te faltó? Te regalamos 10% OFF';
const PREVIA_QUE_FALTO = 'Toca una respuesta y tu descuento queda listo por 48 horas.';
function htmlQueFalto({ email, id }) {
  const { RESPUESTAS, ORDEN } = require('./que-falto');
  const boton = k => `<a href="${SITIO}/opinion.html#i=${encodeURIComponent(id)}&r=${k}" style="display:block;margin:0 0 10px;padding:15px 16px;border:1.5px solid #d6d6dc;border-radius:12px;background:#ffffff;color:#111111;text-decoration:none;font-size:16.5px;font-weight:bold;line-height:1.2;text-align:left">${RESPUESTAS[k]}</a>`;
  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${PREVIA_QUE_FALTO}</div>
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;padding:22px 24px 18px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
      </div>
      <div style="padding:26px 22px 22px;color:#222">
        <h1 style="font-size:25px;line-height:1.25;margin:0 0 10px;color:#111;text-align:center">¿Qué te faltó para tu DEUS Band?</h1>
        <p style="font-size:15.5px;color:#444;line-height:1.55;margin:0 0 18px;text-align:center">Dejaste tu correo en deusbrand.cl y todavía no te llevas la tuya. Queremos saber por qué, para mejorar.<br><b style="color:#111">Toca la que más se acerque:</b></p>
        ${ORDEN.map(boton).join('\n        ')}
        <div style="background:#fbf6ec;border:1px solid #f0dfb8;border-radius:12px;padding:13px 15px;margin:8px 0 0;font-size:14.5px;color:#5c4210;line-height:1.5;text-align:center">🎁 Al responder te damos un <b>10% de descuento</b> en tu DEUS Band, por 48 horas.</div>
        <p style="font-size:13.5px;color:#666;line-height:1.55;margin:16px 0 0;text-align:center">¿Prefieres contarlo con tus palabras? Responde este correo: lo leemos.</p>
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque dejaste tu correo en deusbrand.cl.${pieBaja(email, 'correos como este')}<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
}
async function enviarQueFalto(datos) {
  const email = (datos && datos.email || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !datos.id) return { ok: false, status: 0, cuerpo: 'faltan datos' };
  const asunto = (datos.prueba ? '[Prueba] ' : '') + ASUNTO_QUE_FALTO;
  // La prueba al dueño sale como el premio de la ruleta (no espera el freno de Gmail ni cuenta como venta).
  return resendDetallado(asunto, htmlQueFalto({ email, id: datos.id }), null, email, require('./baja').cabeceras(email), datos.prueba ? 'marketing' : 'masivo');
}

// ── Ganador del sorteo mensual de una DEUS Band ───────────────────────────
// Lo manda el panel al sortear (POST /admin/ruleta/sortear). El ganador
// RESPONDE este correo con sus datos (llega al correo de respuesta de la
// tienda): así se confirma que el correo es suyo antes de despachar. Al dueño
// le llega una copia para tener el registro.
async function enviarGanadorSorteo(datos) {
  const email = (datos && datos.email || '').trim(), n = Number(datos && datos.bandas) || 1, varias = n > 1;
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return false;
  const { nombreMes } = require('./ruleta');
  const mes = nombreMes(datos.mes);
  const fp = new Date(datos.plazo);
  const plazo = fp.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
  const dato = (texto) => `<tr><td style="padding:7px 0;width:26px;vertical-align:top;color:#b0812f;font-weight:bold">•</td><td style="padding:7px 0;font-size:14px;color:#222;text-align:left">${texto}</td></tr>`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eee">
      <div style="background:#080808;padding:24px;text-align:center">
        <img src="${SITIO}/img/logo-email.png" alt="DEUS BRAND" width="190" style="width:190px;max-width:72%;height:auto;display:inline-block;border:0;outline:none;text-decoration:none;">
      </div>
      <div style="padding:28px 24px 24px;text-align:center;color:#222">
        <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#b0812f;font-weight:bold">Sorteo de ${mes}</div>
        <h1 style="font-size:25px;line-height:1.2;margin:8px 0 6px;color:#111">¡Ganaste ${varias ? n + ' DEUS Band' : 'una DEUS Band'}!</h1>
        <p style="font-size:14.5px;color:#555;line-height:1.5;margin:0 0 18px">${varias ? `Saliste en el sorteo de ${mes} y, como eres cliente, te llevas <b>${n} DEUS Band</b> en vez de una: para ti y para regalar. Van gratis y con envío gratis.` : `Saliste sorteado entre todas las personas que participaron en deusbrand.cl en ${mes}. La banda es gratis y te la mandamos con envío gratis.`}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eeeeee;border-radius:10px;margin:0 0 18px"><tr>
          <td style="padding:10px;width:88px"><img src="${SITIO}/img/thumb-negra.webp" alt="DEUS Band" width="78" height="78" style="width:78px;height:78px;border-radius:8px;display:block;border:0"></td>
          <td style="padding:10px 10px 10px 4px;text-align:left"><b style="font-size:15px;color:#111">${varias ? n + ' DEUS Band' : 'DEUS Band'}</b><br><b style="font-size:20px;color:#0a7d2c">GRATIS</b><br><span style="font-size:12px;color:#0a7d2c;font-weight:bold">Envío gratis a todo Chile</span></td>
        </tr></table>
        <div style="background:#f7f7f7;border-radius:10px;padding:14px 16px;margin:0 0 16px;text-align:left">
          <div style="font-size:14px;color:#111;font-weight:bold;margin-bottom:4px">Para mandárte${varias ? 'las' : 'la'}, responde este correo con:</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${dato('Tu nombre y apellido')}
            ${dato('Tu RUT')}
            ${dato('Dirección de despacho: calle, número, depto, comuna y región')}
            ${dato('Un teléfono de contacto')}
            ${dato(varias ? `El color de cada una de tus ${n} bandas` : 'El color de banda que quieres')}
          </table>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.5;margin:0">Tienes hasta el <b>${plazo}</b> para responder. Si no alcanzas, sorteamos otro ganador.</p>
      </div>
      <div style="border-top:1px solid #eee;padding:14px 20px 18px;font-size:11.5px;color:#999;text-align:center;line-height:1.6">
        Recibiste este correo porque ${varias ? 'eres cliente de deusbrand.cl y participaste en su sorteo de' : 'dejaste tu correo en la ruleta de deusbrand.cl en'} ${mes}.<br>Bases del sorteo: ${SITIO}/bases-sorteo.html<br>DEUS Brand · Santiago, Chile
      </div>
    </div>`;
  const ok = await enviarCorreo(`🎁 ¡Ganaste ${varias ? n + ' DEUS Band' : 'una DEUS Band'} en el sorteo de ${mes}!`, html, null, email);
  console.log(ok ? '[email] Ganador del sorteo avisado: ' + email : '[email] No se pudo avisar al ganador del sorteo: ' + email);
  // Copia para el dueño (va a su correo de siempre).
  enviarCorreo(`🎁 Ganador del sorteo de ${mes}: ${email}`, `<p style="font-family:Arial,sans-serif;font-size:14px">Ganador del sorteo de <b>${mes}</b>: <b>${email.replace(/</g, '&lt;')}</b>.<br>${varias ? `Es cliente (compra ${String(datos.orden || '').replace(/[^\w-]/g, '')}): se lleva <b>${n} DEUS Band</b>.<br>` : ''}${ok ? 'Ya le llegó el correo para reclamar' : '⚠️ El correo al ganador NO salió: escríbele a mano'}. Tiene hasta el ${plazo} para responder.</p>` + html)
    .catch(e => console.error('[email] copia del ganador del sorteo:', e.message));
  return ok;
}

module.exports = { enviarPedirResena, htmlPedirResena, asuntoPedirResena, enviarQueFalto, htmlQueFalto, ASUNTO_QUE_FALTO, PREVIA_QUE_FALTO, alFrenoGmail, frenadoPara, esperaGmailPara, premioEnPausa, enviarCorreo, enviarPedidoNuevo, enviarPagoConfirmado, enviarConfirmacionCliente, enviarEnvioDespachado, enviarTicketSorteo, enviarResena, enviarPagoFallido, enviarPremioRuleta, enviarPromo1111, ASUNTO_1111, html1111, enviarRecordatorioRuleta, asuntoRecordatorioRuleta, htmlRecordatorioRuleta, enviarRescate, asuntoRescate, htmlRescate, enviarGanadorSorteo, numeroWhatsApp, linkWhatsApp, linkWhatsAppPedido, nombreParaSaludo, diagnostico, saludCorreos, iniciarCorreos, alFallarVenta, reintentarCola, probarCorreoDueno, _probar };
