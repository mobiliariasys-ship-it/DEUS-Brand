// Conversions API de Meta (CAPI): dispara el evento Purchase desde el SERVIDOR
// cuando el pago se confirma por webhook. Garantiza que Meta cuente TODAS las
// ventas, aunque el cliente NO vuelva a success.html (el píxel del navegador
// solo se dispara si el cliente aterriza en esa página; muchos pagos se
// aprueban sin que el cliente regrese → esas ventas nunca llegaban al píxel).
//
// El servidor es la ÚNICA fuente del Purchase: success.html ya no lo dispara.
//
// Desde el 23-dic-2026 (pedido del dueño: «que el píxel aprenda al 100») manda
// también el Lead de la ruleta y, por POST /track/meta, el ViewContent, el
// AddToCart y el InitiateCheckout que emite el navegador, con su mismo
// event_id (Meta cuenta uno). Cada evento dice qué se miró o se compró (el
// color, cuántos) y lleva los datos de la persona en el formato del píxel.
// Una orden pagada = un correo de "pago confirmado" = un Purchase, porque los
// tres salen del mismo bloque del webhook.
//
// Idempotencia: los medios de pago avisan el mismo pago más de una vez
// (MercadoPago manda 'payment.created' y 'payment.updated', y los retornos de
// Webpay/Flow están montados en GET y POST, así que un refresh del navegador
// los reejecuta). Sin guarda, cada aviso mandaba otro Purchase y Meta contaba
// compras que no existían. Por eso se lleva registro DURABLE de qué órdenes ya
// se reportaron, en el mismo Postgres del ledger: si la orden ya está, no se
// vuelve a enviar, venga por el camino que venga y las veces que venga.
//
// Variables de entorno en Render:
//   META_CAPI_TOKEN = token de Conversions API. Events Manager → tu píxel →
//                     Configuración → Conversions API → "Generar token de
//                     acceso". Es SECRETO, no se comparte ni se sube al repo.
//   META_PIXEL_ID   = opcional; por defecto el píxel de DEUS.
//
// Sin META_CAPI_TOKEN el módulo no hace nada (log y sigue): es inerte hasta que
// se configure el token, así que desplegarlo no cambia el comportamiento actual.
const https = require('https');
const crypto = require('crypto');
const net = require('net');
const persist = require('./persist');

const PIXEL_ID = (process.env.META_PIXEL_ID || '2086346891978245').trim();
// Versión de la API de Meta. v21.0 venció como Marketing API en sep-2025;
// Meta igual atendía las llamadas subiéndolas a la versión más vieja viva
// (v24.0), que venció el 10-nov-2026: ese día el panel quedó en "Meta no
// respondió" y sin gasto. Mantener igual en meta-ads.js y meta-capi.js, y
// subirla antes de que venza (developers.facebook.com/docs/graph-api/changelog/versions).
const API_VERSION = 'v26.0';

// Meta exige los identificadores del usuario hasheados en SHA-256, en minúsculas
// y sin espacios, para poder emparejar la compra con la persona sin exponer el dato.
function sha256(v) {
  return crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
}

// Comuna y región (ct/st): Meta las normaliza distinto que el resto de los
// campos — borra dígitos, ESPACIOS, paréntesis, puntos y guiones, pero CONSERVA
// las tildes y la ñ. Es la regla que implementan sus propios SDKs oficiales
// (city.replace(/[0-9\s().-]/g, '') en el de Node, idéntico en el de Python) y
// la misma que aplica el fbevents.js del píxel del navegador — por eso estos
// mismos campos rinden 100% de cobertura en AddPaymentInfo y solo 26,7% en
// Purchase.
//
// Importa mucho acá: la mitad de las comunas de la Región Metropolitana lleva
// espacio ("Puente Alto", "Las Condes", "Estación Central"), así que mandarlas
// con el espacio adentro produce un hash que no calza con nada. Y borrarles la
// tilde rompe las otras ("Ñuñoa", "Peñalolén", "Maipú"): entre los dos motivos
// se caía el 47% de las comunas del país y el 63% de las de la RM.
//
// Los nombres (fn/ln) NO pasan por acá: Meta solo les hace trim + minúsculas,
// conservando la tilde, así que "José" viaja como "josé" con sha256() a secas.
function sha256Ubicacion(v) {
  return sha256(String(v).replace(/[0-9\s().-]/g, ''));
}

// Identificadores que ya llegan cifrados (64 caracteres hexadecimales): el del
// visitante (deus-vid, al azar: el píxel no lo vuelve a cifrar) y el correo, el
// teléfono o el RUT que el navegador cifra antes de mandarlos a /track/meta.
const HASH = /^[0-9a-f]{64}$/;
function hashListo(v) { return typeof v === 'string' && HASH.test(v) ? v : ''; }

// Teléfono como lo arma el píxel del navegador (actualizarPixelMatching en
// index.html): con el 56 de Chile delante. Meta lo pide con código de país y
// casi todos escriben «9 1234 5678» sin el +56: así cifrado no calzaba con nada.
function telefonoMeta(v) {
  let t = String(v || '').replace(/[^0-9]/g, '');
  if (t.startsWith('0056')) t = t.slice(2);
  if (t.length === 9) t = '56' + t;          // celular (9…) o fijo (2…, 32…)
  else if (t.length === 8) t = '569' + t;    // celular escrito sin el 9
  return t;
}

// Arma el evento tal como lo recibe Meta, sin mandarlo (lo usan enviarEvento y
// las pruebas). Devuelve null sin event_id.
//
// eventId tiene que ser EL MISMO que usa el píxel del navegador para ese mismo
// hecho. Meta deduplica por (event_name, event_id): si no calzan, el evento se
// cuenta dos veces y el embudo queda inflado.
function armarEvento(nombreEvento, { eventId, valor, email, phone, sourceUrl, clientIp, clientUa, fbp, fbc, nombre, rut, comuna, region, contentName, emHash, phHash, xid, vid, vidOrigen, contenido, orden } = {}) {
  if (!eventId) return null;
  const userData = {};
  if (email) userData.em = [sha256(email)];
  else if (hashListo(emHash)) userData.em = [emHash];
  const tel = telefonoMeta(phone);
  if (tel) userData.ph = [sha256(tel)];
  else if (hashListo(phHash)) userData.ph = [phHash];
  // Identificadores estables de la PERSONA (a diferencia del event_id, que es
  // por hecho): el RUT, que ya se pide para la boleta, y el id del visitante que
  // usa el píxel antes de que escriba su RUT (deus-vid; vidOrigen es el del
  // navegador de Instagram cuando siguió en Safari). Con los dos, Meta une su
  // visita y su carrito con la compra (23-dic-2026).
  const ext = [];
  if (rut) { const r = String(rut).replace(/[^0-9kK]/g, ''); if (r) ext.push(sha256(r)); }
  for (const v of [xid, vid, vidOrigen]) { const h = hashListo(v); if (h && !ext.includes(h)) ext.push(h); }
  if (ext.length) userData.external_id = ext;
  // Nombre, comuna y región: son los datos que llevan a AddPaymentInfo a
  // 9.3/10 de Event Match Quality. El píxel del navegador ya los manda, pero
  // solo cuando el cliente completa el flujo en su navegador; mandándolos
  // también desde el servidor la cobertura deja de depender de eso.
  if (nombre) {
    const partes = String(nombre).trim().split(/\s+/).filter(Boolean);
    if (partes[0]) userData.fn = [sha256(partes[0])];
    if (partes.length > 1) userData.ln = [sha256(partes.slice(1).join(' '))];
  }
  if (comuna) userData.ct = [sha256Ubicacion(comuna)];
  if (region) userData.st = [sha256Ubicacion(region)];
  userData.country = [sha256('cl')]; // la tienda solo vende en Chile
  // IP y navegador del cliente: van SIN hashear. Mejoran mucho el emparejamiento
  // (Event Match Quality) y la atribución. Se capturan cuando el cliente inicia
  // el pago desde su navegador (no en el webhook, donde la IP es la de la pasarela).
  // Solo una IP de verdad: si el servidor no la supo, Meta rechazaría el evento entero.
  if (clientIp && net.isIP(String(clientIp))) userData.client_ip_address = String(clientIp);
  if (clientUa) userData.client_user_agent = String(clientUa);
  // Cookies del píxel de Facebook: emparejan la compra con la sesión que vio el ad.
  if (fbp) userData.fbp = String(fbp);
  if (fbc) userData.fbc = String(fbc);

  // Qué se compró (23-dic-2026): el color de cada banda (o tapones y correas),
  // cuántos y la orden, con los mismos códigos que el navegador. Así Meta
  // aprende qué color le vende a quién. valor null = evento sin monto (el Lead).
  const customData = {};
  if (valor !== null) { customData.value = Number(valor) || 0; customData.currency = 'CLP'; }
  customData.content_name = contentName || 'DEUS Band';
  if (contenido && Array.isArray(contenido.ids) && contenido.ids.length) {
    customData.content_ids = contenido.ids;
    customData.content_type = 'product';
    customData.contents = contenido.contents;
    customData.num_items = contenido.n;
  }
  if (orden) customData.order_id = String(orden);
  return {
    event_name: nombreEvento,
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,               // mismo id que el píxel del navegador → dedup
    action_source: 'website',
    event_source_url: sourceUrl || 'https://deusbrand.cl/',
    user_data: userData,
    custom_data: customData
  };
}

// Envía un evento a Meta por la Conversions API. Nunca lanza: registra el
// resultado y resuelve un booleano, para no interferir con el flujo que lo
// llamó (el webhook del pago, o la creación de la orden) si Meta falla.
function enviarEvento(nombreEvento, datos) {
  return new Promise(resolve => {
    const token = (process.env.META_CAPI_TOKEN || '').trim();
    if (!token) { console.log('[capi] META_CAPI_TOKEN no configurado — se omite el envío a Meta'); return resolve(false); }
    const evento = armarEvento(nombreEvento, datos);
    if (!evento) { console.log('[capi] ' + nombreEvento + ' sin event_id — se omite'); return resolve(false); }
    const eventId = evento.event_id;
    const valor = evento.custom_data.value;
    const body = JSON.stringify({ data: [evento] });

    const opts = {
      hostname: 'graph.facebook.com',
      path: `/${API_VERSION}/${PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    };
    const req = https.request(opts, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        // Los del navegador son cientos al día: solo se anotan si fallan.
        if (res.statusCode === 200) { if (!EVENTOS_NAVEGADOR[nombreEvento]) console.log('[capi]', nombreEvento, 'enviado a Meta — event_id', eventId, '· valor', valor); }
        else console.error('[capi] Meta respondió', res.statusCode, raw.substring(0, 250));
        resolve(res.statusCode === 200);
      });
    });
    req.on('error', e => { console.error('[capi] Error de red:', e.message); resolve(false); });
    req.setTimeout(8000, () => { req.destroy(); console.error('[capi] Timeout'); resolve(false); });
    req.write(body);
    req.end();
  });
}

// Órdenes cuyo Purchase ya se le reportó a Meta. Vive en el mismo almacén
// durable que el ledger (Postgres), así que sobrevive a los deploys de Render:
// un reintento de webhook al día siguiente tampoco vuelve a contar la venta.
const REPORTADAS_FILE = 'meta-purchases.json';
const MAX_RECORDADAS = 5000;   // se conservan las más recientes; de sobra
let reportadas = null;
let cargaEnCurso = null;

function cargarReportadas() {
  if (reportadas) return Promise.resolve(reportadas);
  if (!cargaEnCurso) {
    cargaEnCurso = persist.load(REPORTADAS_FILE, [])
      .then(a => { reportadas = new Set(Array.isArray(a) ? a : []); return reportadas; })
      .catch(e => {
        // Si no se puede leer, arrancamos vacío: preferimos arriesgar un
        // duplicado puntual antes que dejar de reportar ventas reales.
        console.error('[capi] No se pudo leer el registro de órdenes reportadas:', e.message);
        reportadas = new Set();
        return reportadas;
      });
  }
  return cargaEnCurso;
}

// Purchase: se dispara desde el webhook del medio de pago, cuando la venta ya
// está confirmada, y SOLO una vez por orden. El event_id sigue siendo
// 'purchase-<orden>'.
function enviarPurchase(datos) {
  if (!datos || !datos.orden) { console.log('[capi] sin id de orden — se omite'); return Promise.resolve(false); }
  const orden = String(datos.orden);
  return cargarReportadas().then(set => {
    if (set.has(orden)) {
      console.log('[capi] Purchase ya reportado para la orden', orden, '— se omite (idempotencia)');
      return false;
    }
    // Se marca ANTES de enviar: si dos avisos del mismo pago entran casi a la
    // vez, el segundo ya la encuentra marcada y no duplica.
    set.add(orden);
    const lista = [...set];
    persist.save(REPORTADAS_FILE, lista.slice(-MAX_RECORDADAS))
      .catch(e => console.error('[capi] Error guardando órdenes reportadas:', e.message));
    // La orden va también como order_id (23-dic-2026): Meta la usa para no
    // contar dos veces la misma compra y para cruzarla con lo que se vendió.
    return enviarEvento('Purchase', Object.assign({}, datos, { eventId: 'purchase-' + orden, orden }));
  });
}

// AddPaymentInfo: se dispara al crear la orden en la pasarela, que es el mismo
// momento en que el cliente aprieta "pagar" y el navegador emite su propio
// AddPaymentInfo. El id lo genera el navegador y viaja en el cuerpo del pedido
// (campo apiEventId) justamente para que ambos lados coincidan y Meta deduplique.
//
// Por qué existe: el navegador registraba ~36 de estos por semana contra ~83
// Purchase, cuando por definición no puede haber más compras que pagos
// iniciados. Desde el servidor la cobertura no depende del navegador del
// cliente, y el evento viaja con el mismo emparejamiento que el Purchase
// (nombre, comuna, región, RUT), no solo con IP y user agent.
function enviarAddPaymentInfo(datos) {
  if (!datos || !datos.eventId) { console.log('[capi] AddPaymentInfo sin event_id del navegador — se omite'); return Promise.resolve(false); }
  return enviarEvento('AddPaymentInfo', datos);
}

// Productos con el mismo código en todos los eventos, del navegador y del
// servidor: el color de la banda, o los tapones y las correas.
const PRODUCTOS = ['negra', 'gris', 'rosada', 'tapones', 'correas'];

// Qué se compró en un pedido (Purchase y AddPaymentInfo): cuántas bandas de
// cada color, y los tapones y correas pagados (el regalo no cuenta).
function contenidoDe(p) {
  if (!p) return null;
  const cuenta = {};
  const sumar = (id, q) => { if (PRODUCTOS.includes(id) && q > 0) cuenta[id] = (cuenta[id] || 0) + q; };
  const cant = Math.max(0, Math.min(50, Math.floor(Number(p.cantidad) || 0)));
  const correas = Array.isArray(p.correas) ? p.correas.filter(Boolean).length
    : (typeof p.correas === 'string' ? p.correas.split(',').filter(Boolean).length : 0);
  if (p.soloTapones) sumar('tapones', cant || 1);
  else if (p.soloCorreas) sumar('correas', correas || 1);
  else {
    const colores = Array.isArray(p.colores) && p.colores.length ? p.colores : (p.color ? Array(cant || 1).fill(p.color) : []);
    colores.slice(0, 50).forEach(c => sumar(String(c), 1));
    if (p.tapones) sumar('tapones', 1);
    if (correas) sumar('correas', correas);
  }
  const ids = Object.keys(cuenta);
  if (!ids.length) return null;
  return { ids, contents: ids.map(id => ({ id, quantity: cuenta[id] })), n: ids.reduce((a, id) => a + cuenta[id], 0) };
}

// Lead de la ruleta (23-dic-2026): el navegador lo manda con event_id
// 'lead-<código>' solo la primera vez que un correo gira; el servidor manda el
// mismo con el correo cifrado, así Meta lo recibe aunque el píxel no cargue.
function enviarLead(datos) {
  if (!datos || !datos.codigo) return Promise.resolve(false);
  // Las cookies llegan del navegador: solo pasan con el formato de Meta.
  const fbp = FBP_OK.test(String(datos.fbp || '')) ? String(datos.fbp) : '';
  const fbc = FBC_OK.test(String(datos.fbc || '')) ? String(datos.fbc) : '';
  return enviarEvento('Lead', Object.assign({}, datos, { fbp, fbc, eventId: 'lead-' + datos.codigo, valor: null, contentName: 'Ruleta' }));
}

// Eventos del embudo que el navegador manda también por POST /track/meta, con
// el mismo event_id que su píxel (23-dic-2026, pedido del dueño: «que el píxel
// aprenda al 100»). Si el píxel no llega (bloqueador, Safari, el navegador de
// Instagram) Meta igual lo recibe; si llegan los dos, cuenta uno. Es una ruta
// pública: solo pasa lo que tiene la forma exacta de un evento de la tienda.
const EVENTOS_NAVEGADOR = { ViewContent: 'vc', AddToCart: 'atc', InitiateCheckout: 'ic' };
const ID_NAVEGADOR = /^(vc|atc|ic)-[a-z0-9]{6,12}-[0-9a-f]{16}$/;
const FBP_OK = /^fb\.\d\.\d{10,13}\.\d{5,25}$/;
const FBC_OK = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{8,1000}$/;

function contenidoDelNavegador(ids, contents) {
  const lista = (Array.isArray(ids) ? ids : []).map(String).filter(id => PRODUCTOS.includes(id));
  const unicos = [...new Set(lista)].slice(0, 5);
  if (!unicos.length) return null;
  const items = (Array.isArray(contents) ? contents : []).slice(0, 5)
    .filter(c => c && unicos.includes(String(c.id)))
    .map(c => {
      const q = Math.floor(Number(c.quantity));
      const it = { id: String(c.id), quantity: q >= 1 && q <= 50 ? q : 1 };
      const pr = Number(c.item_price);
      if (Number.isFinite(pr) && pr >= 0 && pr <= 1000000) it.item_price = Math.round(pr);
      return it;
    });
  const contents_ = items.length ? items : unicos.map(id => ({ id, quantity: 1 }));
  return { ids: unicos, contents: contents_, n: contents_.reduce((a, c) => a + c.quantity, 0) };
}

// El nombre que pone el navegador: «DEUS Band», o los tapones o las correas
// cuando es lo único que se mira.
function nombreDe(ids) {
  const l = Array.isArray(ids) ? ids.map(String) : [];
  if (l.length === 1 && l[0] === 'tapones') return 'Tapones de oído DEUS';
  if (l.length === 1 && l[0] === 'correas') return 'Correas DEUS';
  return 'DEUS Band';
}

function eventoDelNavegador(b, { ip, ua } = {}) {
  if (!b || typeof b !== 'object' || b.esOwner) return null;
  const prefijo = EVENTOS_NAVEGADOR[b.ev];
  if (!prefijo || typeof b.id !== 'string' || !ID_NAVEGADOR.test(b.id) || !b.id.startsWith(prefijo + '-')) return null;
  const valor = Number(b.valor);
  if (!Number.isFinite(valor) || valor < 0 || valor > 5000000) return null;
  const url = typeof b.url === 'string' && /^https:\/\/(www\.)?deusbrand\.cl\//.test(b.url) ? b.url.slice(0, 500) : '';
  return {
    ev: b.ev, eventId: b.id, valor: Math.round(valor), contenido: contenidoDelNavegador(b.ids, b.contents),
    contentName: nombreDe(b.ids),
    emHash: hashListo(b.em), phHash: hashListo(b.ph), xid: hashListo(b.xid), vid: hashListo(b.vid),
    fbp: FBP_OK.test(String(b.fbp || '')) ? String(b.fbp) : '',
    fbc: FBC_OK.test(String(b.fbc || '')) ? String(b.fbc) : '',
    clientIp: ip ? String(ip) : '', clientUa: String(ua || '').slice(0, 400), sourceUrl: url
  };
}

// El mismo evento no sale dos veces (el navegador puede reintentar el envío).
const recientes = new Set();
function enviarDelNavegador(d) {
  if (!d || !d.eventId || recientes.has(d.eventId)) return Promise.resolve(false);
  recientes.add(d.eventId);
  if (recientes.size > 5000) recientes.delete(recientes.values().next().value);
  return enviarEvento(d.ev, d);
}

module.exports = { enviarPurchase, enviarAddPaymentInfo, enviarLead, eventoDelNavegador, enviarDelNavegador, contenidoDe, armarEvento, telefonoMeta, hashListo };
