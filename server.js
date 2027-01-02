require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const { MercadoPagoConfig, Preference, Payment } = require('mercadopago');
const shippingRoutes = require('./routes/shipping');
const transbankRoutes = require('./routes/transbank');
const flowRoutes = require('./routes/flow');
const equipoRoutes = require('./routes/equipo');
const chatRoutes = require('./routes/chat');
const atletas = require('./services/atletas');
const { enviarPedidoNuevo, enviarPagoConfirmado, enviarConfirmacionCliente, enviarEnvioDespachado, enviarResena, enviarPagoFallido, enviarPremioRuleta, premioEnPausa, enviarGanadorSorteo, diagnostico, saludCorreos, iniciarCorreos, alFallarVenta, alFrenoGmail, esperaGmailPara, enviarPedirResena, enviarQueFalto, htmlQueFalto, htmlPedirResena, ASUNTO_QUE_FALTO, PREVIA_QUE_FALTO, asuntoPedirResena } = require('./services/email');
const colores_ = require('./services/colores');
const correo_ = require('./services/correo');
const datosEnvio = require('./services/datos-envio');
const lugar_ = require('./services/lugar');
const ruleta_ = require('./services/ruleta');
const promo_ = require('./services/promo');
const intentos_ = require('./services/intentos');
// Pedido #219 de la IA DEUS (6-dic-2026): por qué se cae cada pago, el correo
// que se escribe en el checkout y el pedido que se lleva a Safari/Chrome.
const motivos_ = require('./services/motivos-pago');
const correosCheckout_ = require('./services/correos-checkout');
const llevarPedido_ = require('./services/llevar-pedido');
const recordatorios_ = require('./services/recordatorios');
let recordatorios = null; // se arranca en arrancar(), con los datos ya cargados
const utilidad_ = require('./services/utilidad');
const proyeccion = require('./services/proyeccion');
const proyeccionRegistro_ = require('./services/proyeccion-registro');
const devoluciones_ = require('./services/devoluciones');
const publicidadML_ = require('./services/publicidad-ml');
const { getStock, decrementStock, setStock, fijarStock, marcarSinContar, sinContar: stockSinContar } = require('./services/stock');
const metrics = require('./services/metrics');
const persist = require('./services/persist');
// La ruleta aprende sola (pedido del dueño, 23-dic-2026): tres pruebas que se reparten solas hacia
// la versión que junta más correos (services/ruleta-pruebas.js).
const pruebasRuleta_ = require('./services/ruleta-pruebas');
const pruebasRuleta = pruebasRuleta_.servicio({
  load: persist.load, save: persist.save, hoy: () => diaChileStr(0),
  // Qué medio de pago termina pagado más veces: con eso la prueba «medios» del checkout pone uno primero.
  guias: async () => ({ medios: pruebasRuleta_.guiaMedios(await motivos_.registro().comparar()) })
});
// Una ficha anónima por persona (28-dic-2026, services/fichas.js): sus pasos, sus pruebas y su compra, para que
// services/sistema-aprende.js lo mire todo junto.
const fichas_ = require('./services/fichas');
// Los correos de la ruleta aprenden con el mismo motor (25-dic-2026, services/correos-ganchos.js).
require('./services/correos-ganchos').conectar(pruebasRuleta);
const { programarRecuperacion, marcarPagadoPorEmail } = require('./services/recovery');
const metaCapi = require('./services/meta-capi');
const metaAds = require('./services/meta-ads');
const metricasLectura = require('./services/metricas-lectura');
const recomendaciones_ = require('./services/recomendaciones');
const asistente_ = require('./services/asistente');
const chatLog = require('./services/chat-log');
const pedidosPanel = require('./services/pedidos-panel');
const avisoSeguimiento_ = require('./services/aviso-seguimiento');
const starkenPagados_ = require('./services/starken-pagados');
const buscarPedido_ = require('./services/buscar-pedido');
const enviosStarken_ = require('./services/envios-starken');
const pedirResena_ = require('./services/pedir-resena');
const envioCliente_ = require('./services/envio-cliente');
const etiquetasStarken_ = require('./services/etiquetas-starken');
const ideasAnuncios_ = require('./services/ideas-anuncios');
const rescate_ = require('./services/rescate');
const vigiaCorreos_ = require('./services/vigia-correos');
const avisosPush = require('./services/avisos-push');
const resenas = require('./services/resenas');
const galeria = require('./services/galeria'); // fotos de «De la pega a la Patagonia», bajo las reseñas
const usoPanel_ = require('./services/uso-panel');
const impuestos_ = require('./services/impuestos');
const actividad_ = require('./services/actividad');
const correos_ = require('./services/correos');
const seguridad_ = require('./services/seguridad');

// Precio AUTORITATIVO: es el que se cobra, con stock y en modo reserva. El
// sitio lo lee de /stock y muestra exactamente esto, así no puede pasar que la
// página diga un precio y la pasarela cobre otro. Ver services/precio.js.
const { precioBanda, precios, TAPONES_PRICE, UPSELL_TAPONES, CORREAS_PRICE, CORREAS, normalizarCorreas, nombreProducto, calcularMonto, llevaRegaloTapones } = require('./services/precio');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// URL pública del backend: en producción usa PUBLIC_URL; en local usa localhost.
function getBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  // Detección automática desde la petición (respeta proxys como Render/Railway)
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

// CORS: solo el dominio propio puede consumir este backend desde el navegador.
// Antes estaba en '*', o sea que cualquier página de internet podía llamar a
// estos endpoints con el navegador del cliente. ALLOWED_ORIGIN permite agregar
// otro origen (separado por comas) sin tocar el código.
const ORIGENES_OK = (process.env.ALLOWED_ORIGIN || 'https://deusbrand.cl,https://www.deusbrand.cl')
  .split(',').map(o => o.trim()).filter(Boolean);

app.use((req, res, next) => {
  const origen = req.headers.origin;
  // Sin cabecera Origin (navegación normal, Webpay volviendo del pago, curl del
  // monitor de Render) no hay nada que autorizar: CORS no aplica.
  if (origen && (ORIGENES_OK.includes(origen) || ORIGENES_OK.includes('*'))) {
    res.header('Access-Control-Allow-Origin', origen);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Cabeceras de seguridad también acá: si alguien entra directo al backend de
// Render (deus-band.onrender.com) en vez de pasar por deusbrand.cl, igual las recibe.
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Google SÍ debe indexar la tienda pública (deusbrand.cl). Solo se bloquea la
  // dirección interna de Render y los paneles/API de administración. Antes iba
  // a todo y dejó a deusbrand.cl fuera de Google desde agosto de 2026.
  const host = (req.headers.host || '').toLowerCase().split(':')[0];
  const esTiendaPublica = host === 'deusbrand.cl' || host === 'www.deusbrand.cl';
  const esPrivado = /^\/(admin|pedidos|stock|api)(\/|\.|$)/i.test(req.path);
  if (!esTiendaPublica || esPrivado) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  res.removeHeader('X-Powered-By'); // no anunciar que corre Express
  next();
});

// ── Vigilancia de seguridad (services/seguridad.js, 4-dic-2026) ──────────
// Va antes que todo lo demás: corta a las conexiones bloqueadas, cuenta los
// robots que buscan fallas, las órdenes de pago en ráfaga y los errores 5xx, y
// le avisa a la IA DEUS lo que vale la pena (ver más abajo, alAlerta).
const seguridad = seguridad_.servicio();
app.use(seguridad.middleware({ esPrivada: r => RUTA_PRIVADA.test(r) || ARCHIVO_PRIVADO.test(r) || EXT_PRIVADA.test(r) }));

// ── Freno a la fuerza bruta sobre la clave de administración ──────────────
// Los paneles (/admin/*, /pedidos, /stock/ajustar…) se autentican con ?clave=.
// Sin freno, un bot puede probar millones de combinaciones hasta acertar.
// Tras 10 intentos fallidos desde la misma IP se bloquea por 15 minutos.
// Esto NO reemplaza la verificación de cada endpoint: le pone un techo.
const intentosAdmin = new Map();
const MAX_INTENTOS_ADMIN = 10;
const BLOQUEO_ADMIN_MS = 15 * 60 * 1000;

setInterval(() => {
  const ahora = Date.now();
  for (const [ip, r] of intentosAdmin) {
    if (ahora - r.desde > BLOQUEO_ADMIN_MS) intentosAdmin.delete(ip);
  }
}, BLOQUEO_ADMIN_MS).unref();

// La IP de verdad (CF-Connecting-IP, que pone Cloudflare). Antes se usaba la
// primera del X-Forwarded-For, que la escribe el que manda la petición: con
// otra "IP" en cada intento se saltaba este freno (comprobado el 4-dic-2026).
const ipDeLaPeticion = seguridad_.ipDe;

app.use((req, res, next) => {
  const enviada = req.query.clave;
  if (enviada === undefined) return next(); // no está intentando autenticarse
  const real = (process.env.STOCK_KEY || '').trim();
  if (!real) return next();

  const ip = ipDeLaPeticion(req);
  const ahora = Date.now();
  const reg = intentosAdmin.get(ip);

  if (reg && reg.n >= MAX_INTENTOS_ADMIN && ahora - reg.desde < BLOQUEO_ADMIN_MS) {
    console.warn('[seguridad] Conexión frenada por reintentos de clave');
    seguridad.bloqueoClave(req);
    return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
  }

  if (String(enviada) !== real) {
    if (!reg || ahora - reg.desde > BLOQUEO_ADMIN_MS) intentosAdmin.set(ip, { desde: ahora, n: 1 });
    else reg.n += 1;
    if (String(enviada).trim()) seguridad.claveMala(req);
  } else if (reg) {
    intentosAdmin.delete(ip); // acertó: se limpia el contador
  }
  next();
});

app.use(express.json({ limit: '10mb' })); // límite alto: reseñas con fotos en base64
app.use(express.urlencoded({ extended: true, limit: '10mb' })); // Webpay retorna form-urlencoded

// ── Bloqueo de archivos internos ──────────────────────────────────────────
// express.static(__dirname) sirve TODA la carpeta del proyecto. Sin este filtro
// cualquiera con la URL del backend podía bajar los archivos que la aplicación
// va escribiendo en disco mientras funciona:
//   /pedidos.json       → nombre, RUT, correo, teléfono y dirección de cada compra
//   /chats.json         → todas las conversaciones del chatbot
//   /atletas-data.json  → datos de salud, claves de equipo y tokens personales
//   /tickets.json       → participantes del sorteo
// más todo el código del backend (/server.js, /services/*, /routes/*).
// El sitio no carga ningún .js ni .json local — el JavaScript del front va
// embebido dentro del HTML — así que bloquearlos no afecta a la tienda.
const RUTA_PRIVADA = /^\/(?:node_modules|services|routes|scripts|test)\//i;
const ARCHIVO_PRIVADO = /^\/(?:server\.js|package(?:-lock)?\.json|render\.yaml|netlify\.toml)$/i;
const EXT_PRIVADA = /\.(?:json|env|md|ya?ml|toml|log|db|sqlite3?|pem|key|crt|py|pyc|sh|bak|ini|conf)$/i;

app.use((req, res, next) => {
  let ruta = req.path;
  try { ruta = decodeURIComponent(ruta); } catch (e) { /* URL malformada: se evalúa tal cual */ }
  if (RUTA_PRIVADA.test(ruta) || ARCHIVO_PRIVADO.test(ruta) || EXT_PRIVADA.test(ruta)) {
    return res.status(404).send('No encontrado');
  }
  next();
});

// La portada sale en su copia liviana (services/pagina.js); mientras no está lista, index.html como siempre.
const pagina_ = require('./services/pagina');
const portada_ = pagina_.crear();
portada_.preparar();
app.get(['/', '/index.html'], portada_.entregar);

app.use(express.static(__dirname, {
  dotfiles: 'deny',  // nada que empiece con punto: .env, .git, .claude…
  setHeaders: (res, filePath) => {
    // El HTML nunca se cachea: siempre la última versión. Las fotos y las letras sí, para no pedirlas en cada visita.
    const guardar = pagina_.guardarPor(filePath, res.req && res.req.originalUrl);
    if (guardar) res.setHeader('Cache-Control', guardar);
    if (filePath.endsWith('.html')) {
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));
app.use(shippingRoutes);
app.use(transbankRoutes);
app.use(flowRoutes);
app.use(equipoRoutes);
app.use(chatRoutes);
app.use(require('./routes/datos')); // completar los datos de un pedido pagado con pocos datos

const client = new MercadoPagoConfig({
  accessToken: process.env.ACCESS_TOKEN,
  options: { timeout: 5000 }
});

// Pedidos: se guardan en disco (o en Postgres si hay DATABASE_URL) para
// sobrevivir a reinicios del servidor. Se cargan de forma async al arrancar,
// ver arranque() al final del archivo.
const pedidos = [];
function guardarPedidos() { persist.save('pedidos.json', pedidos).catch(e => console.error('[pedidos] Error guardando:', e.message)); }
// El pedido de un intento de Mercado Pago (viaja en la metadata del pago). Los que se pagaron con solo el
// teléfono se completan después (services/datos-envio.js).
const pedidoDelIntento = intento => (intento && pedidos.find(p => p.intento === intento)) || null;
datosEnvio.fuente({ buscar: async intento => pedidoDelIntento(intento), guardar: async () => guardarPedidos(), todos: async () => pedidos });

app.post('/crear-preferencia', async (req, res) => {
  const { customerName, customerRut, customerEmail, customerPhone, selectedColor, shippingCarrier, shippingCost, cantidad, tapones, correas, soloTapones, soloCorreas, acciones, colores, codigoPremio, colorPremio } = req.body;
  // La región y la comuna que escribió, con su nombre oficial si se reconocen (services/lugar.js).
  const shippingAddress = lugar_.direccion(req.body.shippingAddress);
  // Un color por unidad. El resumen legible se arma acá, nunca en el navegador.
  // Para pagar basta una forma de contactarlo, teléfono o correo (pedido del dueño, 26-dic-2026): lo demás se
  // pide después de pagar.
  const { correo: correoCliente, delCodigo, malEscrito } = await datosEnvio.correoDelPedido(customerEmail, soloCorreas ? '' : codigoPremio);
  if (!datosEnvio.telefonoUsable(customerPhone) && !correoCliente) {
    return res.status(400).json({ error: datosEnvio.FALTA_CONTACTO, campo: 'telefono' });
  }
  const coloresPedido = (soloTapones || soloCorreas) ? [] : colores_.normalizar(colores, cantidad, selectedColor);
  const colorPedido = (soloTapones || soloCorreas) ? null : colores_.resumen(coloresPedido);
  // Premio de la ruleta: lo valida el servidor (vencido, usado o inventado →
  // se le dice al cliente antes de mandarlo a pagar otro monto).
  let premio = null;
  try { if (!soloCorreas) premio = await ruleta_.servicio().premioParaCobro(codigoPremio, colorPremio, { cliente: correoCliente }); }
  catch (e) { return res.status(400).json({ error: e.message, campo: e.campo || 'codigo' }); }

  try {
    const preference = new Preference(client);

    // Una sola fuente para lo que se cobra: misma función que usan Flow y
    // Transbank, así las tres pasarelas no pueden cobrar distinto.
    const m = calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio });
    const qty = m.qty;
    // Correas solas sin ningún par elegido: no hay nada que cobrar.
    if (!(m.productos > 0)) return res.status(400).json({ error: 'Elige al menos un par de correas.', campo: 'correas' });

    // Compra de SOLO tapones (sin banda): el único ítem es el estuche de tapones.
    const items = soloTapones
      ? [
          {
            title: 'Tapones de oído DEUS',
            description: 'Tapones de oído — 3 tamaños incluidos',
            unit_price: TAPONES_PRICE,
            quantity: qty,
            currency_id: 'CLP'
          }
        ]
      : m.soloCorreas ? [] : [   // correas solas: solo los pares de abajo
          {
            title: 'DEUS Band',
            description: 'Smart Band — Monitor de salud y bienestar',
            unit_price: precioBanda(),
            quantity: qty,
            currency_id: 'CLP'
          }
        ];

    if (!soloTapones && tapones) {
      items.push({
        title: 'Tapones de oído DEUS',
        description: 'Tapones de oído — 3 tamaños incluidos',
        unit_price: UPSELL_TAPONES,
        quantity: 1,
        currency_id: 'CLP'
      });
    }

    // Correas extra: un ítem por par, con el mismo precio que suma calcularMonto.
    for (const k of m.correas) {
      items.push({
        title: CORREAS[k].nombre,
        description: CORREAS[k].detalle,
        unit_price: CORREAS_PRICE,
        quantity: 1,
        currency_id: 'CLP'
      });
    }

    // Con premio de descuento, los productos se colapsan en UNA línea al monto
    // ya rebajado (igual que hacía el código DEUSKEZ): Mercado Pago no acepta
    // un ítem de precio negativo, y repartir el descuento entre ítems podría
    // no calzar con calcularMonto() por redondeo.
    if (m.descuento > 0) {
      items.length = 0;
      items.push({
        title: nombreProducto({ qty, tapones, correas: m.correas, soloTapones, soloCorreas: m.soloCorreas, correaPremio: m.correaPremio, regaloPremio: m.regaloPremio }),
        description: `Premio de la ruleta ${premio.codigo}: -$${m.descuento.toLocaleString('es-CL')}`,
        unit_price: m.productos - m.descuento,
        quantity: 1,
        currency_id: 'CLP'
      });
    }

    if (shippingCost && shippingCost > 0) {
      items.push({
        title: `Envío ${shippingCarrier || 'estándar'}`,
        description: `Envío a ${shippingAddress?.commune || 'domicilio'}`,
        unit_price: shippingCost,
        quantity: 1,
        currency_id: 'CLP'
      });
    }

    const baseUrl = getBaseUrl(req);
    const isLocalhost = baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1');

    const totalPedido = m.total;
    // Id propio del intento (pedido #219): viaja en la metadata del pago, así
    // el webhook sabe a qué intento corresponde un rechazo y su motivo.
    const intentoMp = 'mp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const datosDelCliente = datosEnvio.preparar({
      customer: { name: customerName, rut: customerRut, email: correoCliente, phone: customerPhone },
      correoDelCodigo: delCodigo, correoMalEscrito: malEscrito,
      shipping: { carrier: shippingCarrier || 'Starken', cost: shippingCost, address: shippingAddress }
    }, intentoMp);

    const prefBody = {
      items,
      statement_descriptor: 'DEUS BAND',
      metadata: {
        intento_pago: intentoMp,
        customer_name: customerName,
        customer_rut: customerRut,
        customer_email: correoCliente,
        customer_phone: customerPhone,
        selected_color: colorPedido,
        // El detalle por unidad también viaja acá: la metadata es la fuente
        // autoritativa del despacho, y sin esto un pedido mezclado llegaría
        // al correo como '2 negra + 1 gris' sin decir cuántas de cada una.
        colores: coloresPedido.join(','),
        cantidad: qty,
        tapones: !!tapones,
        // Pares de correas extra ('negras,grises'): el webhook arma con esto
        // el correo de despacho, así que viaja con el pago y no solo en memoria.
        correas: m.correas.join(','),
        soloTapones: !!soloTapones,
        // Correas compradas sin banda (16-dic-2026): no descuentan stock de bandas.
        solo_correas: !!m.soloCorreas,
        // Regalo de la promo (tapones DEUS gratis). En snake_case porque así lo
        // devuelve MercadoPago en el webhook.
        regalo_tapones: llevaRegaloTapones({ soloTapones, soloCorreas, premio }),
        // Premio de la ruleta: el webhook marca el código como usado y arma el
        // correo de despacho con la correa del premio.
        codigo_premio: premio ? premio.codigo : '',
        correa_premio: m.correaPremio || '',
        descuento: m.descuento,
        shipping_carrier: shippingCarrier || 'Starken',
        shipping_cost: shippingCost,
        shipping_address: shippingAddress,
        // Acciones de la sesión → para atribuir la compra a la conducta aunque
        // se confirme por webhook (el cliente no vuelve a success.html).
        acciones_sesion: Array.isArray(acciones) ? sinMarcasDePrueba(acciones).join(',').slice(0, 500) : '',
        // Las marcas de las pruebas de la ruleta, aparte: en la lista de arriba, cortada a 500
        // letras, pueden quedar fuera (services/ruleta-pruebas.js). Solo las que suman la venta (-cli):
        // con siete pruebas, todas las marcas ya no cabían en 400 letras.
        pruebas_ruleta: Array.isArray(acciones) ? acciones.filter(a => /-cli(-ig)?$/.test(a) && pruebasRuleta_.esEvento(a)).join(',').slice(0, 400) : '',
        // Datos del navegador del cliente para la Conversions API de Meta.
        // El webhook los lee de aquí (ahí la IP sería la de MercadoPago, no la del cliente).
        client_ip: (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.ip || '',
        client_ua: (req.headers['user-agent'] || '').slice(0, 400),
        fbp: (req.body && req.body.fbp) || '',
        fbc: (req.body && req.body.fbc) || '',
        // El visitante (deus-vid) y, si siguió en Safari, el del navegador de
        // Instagram: el webhook se los manda a Meta junto al RUT (external_id).
        vid: metaCapi.hashListo(req.body && req.body.vid),
        vid_origen: metaCapi.hashListo(req.body && req.body.vidOrigen),
        ficha: fichas_.idValido(req.body && req.body.ficha)
      }
    };

    // MercadoPago rechaza localhost en back_urls. Solo las agregamos con URL pública.
    if (!isLocalhost) {
      prefBody.back_urls = {
        // monto: total real (producto + envío) para que el píxel reporte el valor correcto
        // y, si pagó con pocos datos, lo que hace falta para completar sus datos ahí mismo.
        success: `${baseUrl}/success.html?monto=${totalPedido}${datosEnvio.parametros(datosDelCliente)}`,
        // Sin pagar vuelve a la tienda (pedido #219): el checkout se abre con
        // sus datos, dice que no se cobró nada y ofrece el otro medio de pago.
        failure: `${baseUrl}/?pago=no&medio=mercadopago`,
        pending: `${baseUrl}/pending.html${datosEnvio.parametros(datosDelCliente).replace(/^&/, '?')}`
      };
      prefBody.auto_return = 'approved';
      prefBody.notification_url = `${baseUrl}/notificaciones`;
    }

    console.log(`[crear-preferencia] baseUrl=${baseUrl} | back_urls=${!isLocalhost}`);

    const result = await preference.create({ body: prefBody });

    // Guardar pedido
    const pedido = Object.assign({
      preference_id: result.id,
      intento: intentoMp,
      created_at: new Date().toISOString(),
      product: nombreProducto({ qty, tapones, correas: m.correas, soloTapones, soloCorreas: m.soloCorreas, correaPremio: m.correaPremio, regaloPremio: m.regaloPremio }),
      product_price: m.productos,
      cantidad: qty,
      tapones: !!tapones,
      correas: m.correas,
      soloTapones: !!soloTapones,
      soloCorreas: !!m.soloCorreas,
      regaloTapones: llevaRegaloTapones({ soloTapones, soloCorreas, premio }),
      codigoPremio: premio ? premio.codigo : null,
      correaPremio: m.correaPremio,
      descuento: m.descuento,
      color: colorPedido,
      colores: coloresPedido,
      total: totalPedido,
      status: 'pending'
    }, datosDelCliente);
    pedidos.push(pedido);
    // AddPaymentInfo a Meta desde el SERVIDOR, con el mismo event_id que acaba
    // de emitir el píxel de index.html → Meta deduplica y cuenta uno solo.
    // Acá el evento viaja con el emparejamiento completo (nombre, comuna,
    // región, RUT), no solo con la IP y el user agent como el del navegador.
    metaCapi.enviarAddPaymentInfo({
      eventId: req.body && req.body.apiEventId,
      valor: totalPedido,
      email: correoCliente, phone: customerPhone,
      nombre: customerName, rut: customerRut,
      comuna: shippingAddress && shippingAddress.commune,
      region: shippingAddress && shippingAddress.region,
      clientIp: prefBody.metadata.client_ip, clientUa: prefBody.metadata.client_ua,
      fbp: prefBody.metadata.fbp, fbc: prefBody.metadata.fbc,
      vid: prefBody.metadata.vid, vidOrigen: prefBody.metadata.vid_origen,
      contenido: metaCapi.contenidoDe(pedido)
    }).catch(e => console.error('[capi]', e.message));
    guardarPedidos();

    // Enviar correo con los datos del pedido (no bloquea la respuesta)
    enviarPedidoNuevo(pedido).catch(err => console.error('[email] Error:', err.message));

    // Si en 10 min no hay pago confirmado, correo de recuperación al cliente
    programarRecuperacion(result.id, pedido);
    // Por qué se cae cada pago (pedido #219), sin datos del cliente.
    motivos_.inicio({ orden: intentoMp, medio: 'mercadopago', ua: req.headers['user-agent'], email: correoCliente, telefono: customerPhone, primero: req.body.medioPrimero, solo: req.body.medioSolo === true });

    res.json({ id: result.id, init_point: result.init_point, orden: intentoMp });
  } catch (error) {
    console.error('Error creando preferencia:', error);
    // Aviso al dueño: el cliente se quedó sin poder pagar (venta rescatable)
    enviarPagoFallido({
      metodo: 'Mercado Pago',
      error: error.message || String(error),
      cliente: { name: customerName, rut: customerRut, email: correoCliente, phone: customerPhone },
      producto: nombreProducto({ qty: 1, tapones, correas, soloTapones, soloCorreas }),
      // Los extras (tapones, correas) tambien van en el aviso: si no, el monto
      // de la venta rescatable sale menor al que el cliente iba a pagar.
      monto: calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio }).total,
      color: colorPedido,
      direccion: shippingAddress
    }).catch(err => console.error('[email] aviso pago fallido:', err.message));
    res.status(500).json({ error: 'Error al crear la preferencia de pago' });
  }
});

// ── Ruleta "Gira y gana" ──
// El premio lo decide services/ruleta.js; el navegador solo anima la ruleta
// hasta el gajo que le devuelve esto. Contra el abuso, además de lo que hace
// el servicio (un giro por persona, códigos imposibles de adivinar):
//  - por IP: 5 giros nuevos por hora y 15 pedidos de giro en total;
//  - freno general: si en 10 minutos se piden más de 120 giros nuevos (un
//    programa inventando correos), se corta hasta que baje;
//  - validar códigos: 30 consultas por IP cada 10 min y, si se equivoca 10
//    veces seguidas, se bloquea (así no se pueden probar códigos al azar).
// La IP: ver ipCliente más abajo. Si igual se falseara, para eso existe el
// freno general.
function limitador(max, ventanaMs) {
  const m = new Map();
  const vivos = (clave, ahora) => (m.get(clave) || []).filter(t => ahora - t < ventanaMs);
  return {
    lleno(clave) { return vivos(clave, Date.now()).length >= max; },
    anotar(clave) {
      const ahora = Date.now();
      const l = vivos(clave, ahora);
      l.push(ahora);
      m.set(clave, l);
      if (m.size > 5000) for (const [k, v] of m) if (!v.some(t => ahora - t < ventanaMs)) m.delete(k);
    },
  };
}
// La IP real del visitante (services/seguridad.js: CF-Connecting-IP primero).
// Antes iba primero x-nf-client-connection-ip, de cuando Netlify estaba
// adelante; ahora la web sale directo de Render y esa cabecera la puede
// inventar cualquiera para saltarse los límites.
const ipCliente = seguridad_.ipDe;

// ── Checkout (pedido #219 de la IA DEUS y del dueño, 6-dic-2026) ──
// 1) El correo queda guardado apenas el cliente lo escribe bien en el checkout
//    (antes llegaba recién al apretar Pagar). Solo se guarda: no entra en los
//    correos masivos hasta que el dueño lo decida (services/correos-checkout.js).
const limiteCorreoCheckout = limitador(20, 60 * 60000);
app.post('/checkout/correo', (req, res) => {
  const ip = ipCliente(req);
  if (limiteCorreoCheckout.lleno(ip)) return res.status(429).json({ ok: false });
  limiteCorreoCheckout.anotar(ip);
  const b = req.body || {};
  if (!correo_.esUsable(b.email)) return res.status(400).json({ ok: false });
  correosCheckout_.registro().anotar({ email: correo_.normalizar(b.email), nombre: b.nombre });
  fichas_.anotarContacto(b.fi);
  res.json({ ok: true });
});
// 2) «Abrir en Safari/Chrome» desde el navegador de Instagram: el checkout deja
//    su pedido 2 horas en memoria y el otro navegador lo lee con el id del link
//    (services/llevar-pedido.js). Nada queda guardado.
const limiteLlevar = limitador(10, 10 * 60000);
const limiteLeerLlevar = limitador(30, 10 * 60000);
app.post('/checkout/llevar', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (limiteLlevar.lleno(ip)) return res.status(429).json({ error: 'Espera un momento y vuelve a intentar.' });
  limiteLlevar.anotar(ip);
  const datos = req.body && req.body.datos;
  if (!datos || typeof datos !== 'object') return res.status(400).json({ error: 'Faltan los datos del pedido.' });
  res.json({ id: llevarPedido_.almacen().crear(datos) });
});
app.get('/checkout/llevar/:id', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (limiteLeerLlevar.lleno(ip)) return res.status(429).json({ error: 'Espera un momento y vuelve a intentar.' });
  limiteLeerLlevar.anotar(ip);
  const datos = llevarPedido_.almacen().leer(req.params.id);
  if (!datos) return res.status(404).json({ error: 'Ese link ya venció: escribe tus datos de nuevo, por favor.' });
  res.json({ datos });
});
// 3) Volvió a la tienda sin pagar (con «atrás» o cerrando la pasarela): se
//    anota en el intento, si todavía no tenía otro resultado.
app.post('/pago/volvio', (req, res) => {
  const orden = String((req.body && req.body.orden) || '');
  if (/^(deus-\d{10,16}|mp-\d{10,16}-[a-z0-9]{1,6})$/.test(orden)) motivos_.resultado(orden, { estado: 'volvio' });
  res.json({ ok: true });
});
// Huella de la conexión para el sorteo mensual: sirve para ver si muchos
// correos participaron desde un mismo lugar, sin guardar la IP. Lleva la clave
// del panel como sal: sin ella no se puede volver de la huella a la IP.
function huellaConexion(ip) {
  if (!ip) return null;
  return require('crypto').createHash('sha256').update('sorteo|' + (process.env.STOCK_KEY || '') + '|' + ip).digest('hex').slice(0, 16);
}
const HORA = 60 * 60 * 1000, DIEZ_MIN = 10 * 60 * 1000;
const giroNuevoIp = limitador(5, HORA);
const giroPedidoIp = limitador(15, HORA);
const giroNuevoTodos = limitador(120, DIEZ_MIN);
const codigoConsultaIp = limitador(30, DIEZ_MIN);
const codigoFalloIp = limitador(10, DIEZ_MIN);
const colorIp = limitador(20, DIEZ_MIN);
const MUCHOS = 'Hiciste muchos intentos seguidos. Espera unos minutos e intenta de nuevo.';

// Primero gira, después su correo (27-dic-2026, versión c de la prueba «correo»): sortea el premio sin pedir nada y
// entrega su boleto firmado. Con él, /ruleta/girar le da a su correo el código de ese premio (services/ruleta.js).
const tiroIp = limitador(12, HORA), tiroTodos = limitador(240, DIEZ_MIN);
app.post('/ruleta/tirar', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (tiroIp.lleno(ip) || tiroTodos.lleno('todos')) return res.status(429).json({ error: MUCHOS });
  tiroIp.anotar(ip); tiroTodos.anotar('todos');
  try { res.json(ruleta_.servicio().tirar()); }
  catch (e) { console.error('[ruleta/tirar]', e.message); res.status(500).json({ error: 'No pudimos girar la ruleta. Intenta de nuevo.' }); }
});

// «Usarlo ahora» (el dueño, 27-dic-2026): ganó y va directo a comprar sin dejar su correo antes. Cambia su boleto por un
// código que sirve una vez (usarBoleto en services/ruleta.js).
// «¿Qué te faltó?» (30-dic-2026): la respuesta que manda opinion.html. Devuelve su 10% (se crea una sola vez) y nunca
// un dato de la persona. Sin el número del correo no hay nada que responder.
const opinionIp = limitador(30, DIEZ_MIN);
app.post('/ruleta/opinion', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (opinionIp.lleno(ip)) return res.status(429).json({ error: MUCHOS });
  opinionIp.anotar(ip);
  const b = req.body || {}, txt = (x, n) => (typeof x === 'string' ? x.slice(0, n) : null);
  try {
    const r = await queFalto.responder({ i: txt(b.i, 40), r: txt(b.r, 20), texto: txt(b.texto, 2000) });
    if (!r) return res.status(404).json({ error: 'Este link no está completo. Ábrelo de nuevo desde tu correo.' });
    const { precioBanda } = require('./services/precio'), precio = precioBanda();
    res.json({ ...r, precio, conDescuento: precio - Math.ceil(precio * 10 / 100) });
  } catch (e) {
    if (e instanceof queFalto_.ErrorFalto) return res.status(400).json({ error: e.message });
    console.error('[ruleta/opinion]', e.message);
    res.status(500).json({ error: 'No pudimos guardar tu respuesta. Intenta de nuevo.' });
  }
});
app.post('/ruleta/usar', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (giroPedidoIp.lleno(ip) || giroNuevoTodos.lleno('todos')) return res.status(429).json({ error: MUCHOS });
  giroPedidoIp.anotar(ip); giroNuevoTodos.anotar('todos');
  const txt = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  try { res.json(await ruleta_.servicio().usarBoleto(txt(req.body && req.body.boleto, 160), { origen: txt(req.body && req.body.origen, 20) })); }
  catch (e) {
    if (e.codigoError) return res.status(400).json({ error: e.message, tipo: e.codigoError });
    console.error('[ruleta/usar]', e.message);
    res.status(500).json({ error: 'No pudimos aplicar tu premio. Intenta de nuevo.' });
  }
});

app.post('/ruleta/girar', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const email = req.body && typeof req.body.email === 'string' ? req.body.email : '';
  if (!correo_.esUsable(email)) {
    return res.status(400).json({ error: 'Revisa tu correo: así no te podemos mandar el premio.', campo: 'email' });
  }
  const ip = ipCliente(req);
  if (giroPedidoIp.lleno(ip)) return res.status(429).json({ error: MUCHOS });
  giroPedidoIp.anotar(ip);
  if (giroNuevoIp.lleno(ip)) return res.status(429).json({ error: 'Ya giraste varias veces. Intenta más tarde.' });
  if (giroNuevoTodos.lleno('todos')) return res.status(429).json({ error: 'Mucha gente girando en este momento. Intenta en unos minutos.' });
  try {
    const origen = req.body && typeof req.body.origen === 'string' ? req.body.origen.slice(0, 20) : '';
    const boleto = req.body && typeof req.body.boleto === 'string' ? req.body.boleto.slice(0, 160) : '';
    const r = await ruleta_.servicio().girar(correo_.normalizar(email), { huella: huellaConexion(ip), origen, boleto, enCompra: !!(boleto && req.body.enCompra) });
    if (!r.yaGiro) { giroNuevoIp.anotar(ip); giroNuevoTodos.anotar('todos'); }
    // El código viaja SIEMPRE al correo del dueño; si ya había girado, también
    // sale en la pantalla (15-dic-2026: solo sirve comprando con ese correo, y
    // así no hay que esperar el correo). Con el freno por
    // Gmail puesto, el premio de un giro nuevo a Gmail no se manda (Gmail lo
    // retiene y le baja la reputación al dominio): el código ya sale en la
    // pantalla, que le pide guardarlo (correoEnPausa).
    const enPausa = !r.yaGiro && premioEnPausa(r.paraCorreo && r.paraCorreo.email);
    if (r.reenviar && !enPausa) enviarPremioRuleta(r.paraCorreo).catch(e => console.error('[ruleta] correo del premio:', e.message));
    res.json(enPausa ? { ...r.publico, correoEnPausa: true } : r.publico);
    // Ya respondido: el Lead a Meta también desde el servidor (23-dic-2026), con el mismo event_id
    // que el píxel ('lead-<código>') y el correo cifrado: solo la primera vez
    // que este correo gira, como en el navegador. El dueño no cuenta.
    if (!r.yaGiro && r.publico && r.publico.codigo && !(req.body && req.body.esOwner)) {
      metaCapi.enviarLead({
        codigo: r.publico.codigo, email: correo_.normalizar(email),
        clientIp: ip, clientUa: String(req.headers['user-agent'] || '').slice(0, 400),
        fbp: req.body.fbp, fbc: req.body.fbc, vid: req.body.vid
      }).catch(e => console.error('[capi] lead:', e.message));
    }
  } catch (e) {
    if (e.codigoError) return res.status(400).json({ error: e.message, campo: 'email', ...(e.codigoError === 'boleto' ? { tipo: 'boleto' } : {}) });
    console.error('[ruleta/girar]', e.message);
    res.status(500).json({ error: 'No pudimos girar la ruleta. Intenta de nuevo.' });
  }
});
// "Otra oportunidad de lanzamiento": quien ya giró y no ha usado su premio
// lanza una vez más; le llegan los dos códigos al correo para que elija uno.
// Se pide con el código del primer giro (ver ruleta.otroLanzamiento).
app.post('/ruleta/otra', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const email = req.body && typeof req.body.email === 'string' ? req.body.email : '';
  const codigo = req.body && typeof req.body.codigo === 'string' ? req.body.codigo : '';
  // Un solo giro por persona desde el 27-dic-2026 (pedido del dueño: «deja solo un giro, no dos»). Del 23
  // al 27-dic hubo un giro de regalo apenas terminaba el primero; quien ya tiene sus dos premios los
  // conserva (usar uno anula el otro). RULETA_OTRO=si lo vuelve a prender, junto con OTRO_LANZAMIENTO en index.html.
  if (process.env.RULETA_OTRO !== 'si') return res.status(410).json({ error: 'Es un solo giro por persona. Usa el premio que ya ganaste.', tipo: 'sin-otro' });
  if (!correo_.esUsable(email) || !codigo) return res.status(400).json({ error: 'Primero gira la ruleta con tu correo.' });
  const ip = ipCliente(req);
  if (giroPedidoIp.lleno(ip)) return res.status(429).json({ error: MUCHOS });
  giroPedidoIp.anotar(ip);
  if (giroNuevoTodos.lleno('todos')) return res.status(429).json({ error: 'Mucha gente girando en este momento. Intenta en unos minutos.' });
  try {
    const r = await ruleta_.servicio().otroLanzamiento(correo_.normalizar(email), codigo);
    if (!r.yaLanzo) giroNuevoTodos.anotar('todos');
    // Igual que en /ruleta/girar: con el freno por Gmail, los dos códigos quedan
    // solo en la pantalla.
    const enPausa = !r.yaLanzo && premioEnPausa(r.paraCorreo && r.paraCorreo.email);
    if (r.reenviar && !enPausa) enviarPremioRuleta(r.paraCorreo).catch(e => console.error('[ruleta] correo de los dos premios:', e.message));
    res.json(enPausa ? { ...r.publico, correoEnPausa: true } : r.publico);
  } catch (e) {
    if (e.codigoError) return res.status(400).json({ error: e.message, tipo: e.codigoError });
    console.error('[ruleta/otra]', e.message);
    res.status(500).json({ error: 'No pudimos lanzar la ruleta. Intenta de nuevo.' });
  }
});
// Color de la correa del premio (lo elige en la ruleta o en el correo).
app.post('/ruleta/color', async (req, res) => {
  const ip = ipCliente(req);
  if (colorIp.lleno(ip)) return res.status(429).json({ ok: false, error: MUCHOS });
  colorIp.anotar(ip);
  const ok = await ruleta_.servicio().elegirColor(req.body && req.body.codigo, req.body && req.body.color);
  res.json({ ok });
});
// El checkout valida el código antes de mostrar el descuento. Igual se vuelve
// a validar al pagar: lo que se cobra lo decide calcularMonto() del servidor.
app.get('/ruleta/codigo/:codigo', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = ipCliente(req);
  if (codigoConsultaIp.lleno(ip) || codigoFalloIp.lleno(ip)) return res.status(429).json({ ok: false, error: 'muchos', mensaje: MUCHOS });
  codigoConsultaIp.anotar(ip);
  const v = await ruleta_.servicio().validar(req.params.codigo);
  if (!v.ok && v.error === 'no-existe') codigoFalloIp.anotar(ip);
  res.json(v);
});
// Panel: cuánta gente dejó su correo en la ruleta, los correos y qué pasó
// con cada premio. Trae datos personales (correos): misma clave que /pedidos.
app.get('/admin/ruleta', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  const s = ruleta_.servicio();
  let pruebas = null;
  let pruebasCorreos = null, pruebasTienda = null;
  // Al panel van solo las que corren: la que se decide sale sola (el dueño, 1-ene-2027; ver corriendo()).
  const { corriendo } = pruebasRuleta_;
  try { pruebas = corriendo(await pruebasRuleta.resumen()); pruebasCorreos = corriendo(await pruebasRuleta.resumen('correos')); pruebasTienda = corriendo(await tiendaAprende()); } catch (e) { console.error('[ruleta-pruebas] resumen:', e.message); }
  let embudo = null;
  try { embudo = await embudoCorreos(); } catch (e) { console.error('[embudo-correos]:', e.message); }
  res.json({ ...(await s.resumen()), personas: await s.lista(), sorteo: await s.resumenSorteo(), pruebas, pruebasCorreos, pruebasTienda, embudo });
});
// «📩 Embudo de correos» (30-dic-2026, services/embudo-correos.js): el recorrido hasta dejar el correo, semana a semana y
// partiendo por Instagram, de las fichas por persona. Recorre las fichas una vez (unos 7 ms con 50.000).
const embudoCorreos_ = require('./services/embudo-correos');
async function embudoCorreos() {
  return embudoCorreos_.resumen(await fichas_.registro().lista(), { hoy: diaChileStr(0) });
}
// La tienda aprende (26-dic-2026), con los datos del panel: lo que deja una venta de la web en los
// últimos 30 días antes de publicidad, para decir cuánto más dejaría la versión que va ganando.
function tiendaAprende() {
  const t = (metrics.snapshot().ventas30 || []).reduce((x, d) => ({ n: x.n + d.ventas - (d.ventasML || 0), monto: x.monto + d.monto - (d.montoML || 0) }), { n: 0, monto: 0 });
  const utilidadPorVenta = t.n > 0 ? Math.round(t.monto / t.n * (1 - utilidad_.TASA_PASARELA) - utilidad_.COSTO_BANDA - utilidad_.COSTO_ENVIO) : 0;
  return pruebasRuleta.resumen('tienda', { utilidadPorVenta });
}

// El sistema aprende en conjunto (28-dic-2026, services/sistema-aprende.js): las fichas por persona y la
// bitácora de cambios con los números de cada día. Se calcula como mucho cada 15 minutos (unos 0,3 s).
const sistemaAprende_ = require('./services/sistema-aprende');
const calendarioVentas_ = require('./services/calendario-ventas');
const sistemaCache = { t: 0, dato: null, prom: null };
function sistemaAprende() {
  const c = sistemaCache;
  if (c.dato && Date.now() - c.t < 15 * 60000) return Promise.resolve(c.dato);
  if (c.prom) return c.prom;
  c.prom = (async () => {
    const hoy = diaChileStr(0), eventos = fechasVentas();
    const calendario = f => calendarioVentas_.gruposDelDia(f, { eventos }).reduce((p, g) => p * (g.prior || 1), 1);
    // El gasto de Meta por día, si la proyección ya lo leyó (si falta un día, el modelo va sin gasto).
    const gasto = proyCache.historia ? Object.fromEntries(proyCache.historia.map(h => [h.fecha, h.gasto])) : null;
    const dias = sistemaAprende_.diasDeConducta(metrics.snapshot().conductaPorDia, { hoy, gasto, calendario });
    let cambios = [];
    try { cambios = JSON.parse(fs.readFileSync(path.join(__dirname, 'services', 'datos', 'cambios.json'), 'utf8')).cambios || []; }
    catch (e) { console.error('[sistema-aprende] cambios:', e.message); }
    const r = sistemaAprende_.resumen({ fichas: await fichas_.registro().lista(), dias, cambios, hoy });
    c.dato = r; c.t = Date.now();
    return r;
  })().finally(() => { c.prom = null; });
  return c.prom;
}
// La web razona su propia coherencia (pedido del dueño, 1-ene-2027; services/coherencia.js): lo que dicen la tienda, los
// correos, el chat, el panel y las pruebas contra lo que es verdad hoy. Cada 20 minutos y al abrir el panel: los archivos se
// leen una vez por publicación, lo demás no cuesta nada. Si aparece algo nuevo que no calza, queda en el registro.
const coherencia_ = require('./services/coherencia');
let coherenciaVista = '';
async function coherencia() {
  const conf = await pruebasRuleta.config();
  const r = coherencia_.revisar({
    ganadores: Object.fromEntries(Object.entries(conf).filter(([, x]) => x.ganador).map(([k, x]) => [k, x.ganador])),
    demora: require('./services/llegada-starken').demoraReal(enviosStarken.filasEnMemoria())
  });
  const ve = r.problemas.map(p => `${p.archivo || p.lugar}:${p.linea || ''} ${p.dice}`).join(' | ');
  if (ve !== coherenciaVista) { coherenciaVista = ve; console[ve ? 'warn' : 'log']('[coherencia]', r.texto, ve); }
  return r;
}
setTimeout(function revisarCoherencia() {
  coherencia().catch(e => console.error('[coherencia]', e.message));
  setTimeout(revisarCoherencia, 20 * 60000).unref();
}, 90000).unref();
app.get('/admin/sistema-aprende', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    // Sin las pruebas ya decididas, como en el resto del panel.
    const r = await sistemaAprende(), g = await pruebasRuleta.config(), f = r && r.fichas;
    const co = await coherencia().catch(e => { console.error('[coherencia]', e.message); return null; });
    res.json({ ...r, ...(f && Array.isArray(f.pruebas) ? { fichas: { ...f, pruebas: f.pruebas.filter(p => !(g[p.clave] && g[p.clave].ganador)) } } : {}), coherencia: co });
  }
  catch (e) { console.error('[sistema-aprende]', e.message); res.status(500).json({ error: 'No se pudo armar el análisis: ' + e.message }); }
});

// El reparto de las pruebas de la ruleta para la página (sin cuentas): qué versión le toca a cada
// visitante nuevo y, si ya hay, la que ganó (services/ruleta-pruebas.js).
app.get('/ruleta/pruebas', async (req, res) => {
  try { res.set('Cache-Control', 'public, max-age=300'); res.json(await pruebasRuleta.config()); }
  catch (e) { console.error('[ruleta-pruebas] config:', e.message); res.set('Cache-Control', 'no-store'); res.json({}); }
});

// ── Darse de baja de los correos de la ruleta (pedido del dueño, 3-dic-2026) ──
// El link del pie de cada correo abre una página con un botón para confirmar:
// la baja se hace con POST, porque algunos antivirus de correo abren los links
// solos y darían de baja a la gente sin que lo pidiera. El "Anular
// suscripción" de Gmail (cabecera List-Unsubscribe-Post) llega directo por
// POST. El link lleva firma: no se puede dar de baja a otro cambiándolo.
const baja_ = require('./services/baja');
function paginaBaja(titulo, cuerpo) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${titulo} · DEUS Band</title><style>body{margin:0;background:#0b0d10;color:#e8ecef;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}
.c{max-width:440px;background:#15191e;border:1px solid #262c33;border-radius:16px;padding:28px 24px;text-align:center}h1{font-size:1.35rem;margin:0 0 10px}p{color:#aeb6bd;margin:0 0 18px}
button{background:#e7cf9c;color:#111;border:0;border-radius:10px;padding:13px 20px;font:700 15px system-ui,sans-serif;cursor:pointer}a{color:#e7cf9c}</style></head>
<body><div class="c"><h1>${titulo}</h1>${cuerpo}</div></body></html>`;
}
const enmascararBaja = e => { const [u, d] = String(e).split('@'); return (u.length <= 2 ? u[0] + '*' : u.slice(0, 2) + '***') + '@' + d; };
app.get('/ruleta/baja', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const email = baja_.leer(req.query);
  if (!email) return res.status(400).send(paginaBaja('Este link no es válido', '<p>Si quieres dejar de recibir correos, responde cualquiera de nuestros correos con la palabra BAJA.</p>'));
  const accion = '/ruleta/baja?e=' + encodeURIComponent(String(req.query.e)) + '&f=' + encodeURIComponent(String(req.query.f));
  res.send(paginaBaja('¿Dejar de recibir correos?', `<p>No le mandaremos más recordatorios ni promociones de la ruleta a <b>${enmascararBaja(email)}</b>.</p>
<form method="post" action="${accion}"><button type="submit">Sí, darme de baja</button></form>`));
});
app.post('/ruleta/baja', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const email = baja_.leer(req.query);
  if (!email) return res.status(400).send(paginaBaja('Este link no es válido', '<p>No pudimos darte de baja con este link.</p>'));
  try {
    await ruleta_.servicio().darDeBaja(email);
    res.send(paginaBaja('Listo, te diste de baja', `<p>Ya no te mandaremos más correos de la ruleta a <b>${enmascararBaja(email)}</b>. Si fue un error, igual puedes volver a girar en <a href="https://deusbrand.cl">deusbrand.cl</a>.</p>`));
  } catch (e) {
    res.status(500).send(paginaBaja('No se pudo', '<p>Intenta de nuevo en un rato.</p>'));
  }
});

// Sorteo mensual de una DEUS Band (ver services/ruleta.js, SORTEO_PLAZO_MS).
// Para la web: el mes en curso y los últimos ganadores con el correo tapado.
// La ruleta lo pide al abrirse (de paso despierta al servidor).
app.get('/ruleta/sorteo', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  try { res.json(await ruleta_.servicio().sorteoPublico()); }
  catch (e) { res.status(500).json({ error: 'No disponible' }); }
});

// Panel: sortea a los ganadores de un mes que ya terminó (3; 1 hasta diciembre de 2026) y le manda su correo a cada uno.
// { mes: 'AAAA-MM' } los elige (si ya estaban, los devuelve sin sortear
// otra vez). Para volver a sortear a uno: { mes, anular: <correo de ese ganador>,
// motivo } (no respondió en 7 días, o hizo trampa). Misma clave que /pedidos.
app.post('/admin/ruleta/sortear', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  const { mes, anular, motivo } = req.body || {};
  try {
    const s = ruleta_.servicio();
    const r = await s.sortearMes(mes, { anular, motivo });
    for (const g of r.nuevos) {
      enviarGanadorSorteo({ email: g.email, mes: r.mes, plazo: g.plazo, bandas: g.bandas, orden: g.orden, ganadores: r.cupos })
        .catch(e => console.error('[sorteo] correo al ganador:', e.message));
    }
    res.json({ ...r, sorteo: await s.resumenSorteo() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Panel: el dueño genera códigos con el premio que ELIGE (para probar el
// cobro o para regalar). Misma clave que /admin/ruleta (y el mismo freno de
// reintentos de ?clave=). premio = un id de la ruleta o 'todos' (uno de cada);
// email opcional: si va, solo ese correo lo puede usar. Ver ruleta.generar().
app.post('/admin/ruleta/generar', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  const { premio, email } = req.body || {};
  try {
    const s = ruleta_.servicio();
    const codigos = premio === 'todos'
      ? await s.generarUnoDeCada({ email })
      : [await s.generar(String(premio || ''), { email })];
    res.json({ codigos });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Panel: cómo va el recordatorio automático de la ruleta (última vuelta,
// enviados desde que arrancó el servidor). Misma clave que /admin/ruleta.
app.get('/admin/ruleta/recordatorios', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  res.json(recordatorios ? recordatorios.estado() : { vuelta: null });
});

// ── Correo 11:11: 10% OFF por 24 h a quien dejó su correo y no compró ──
// Ver services/promo.js. GET = vista previa (cuántos y estado del envío);
// POST /enviar = arranca el envío en segundo plano (el panel va preguntando
// el estado con el GET). Misma clave que /admin/ruleta.
function fuentesPromo() {
  return Promise.all([ruleta_.servicio().lista(), intentos_.registro().todos()]).then(([personasRuleta, intentos]) => ({
    personasRuleta,
    pedidos,
    intentos,
    correosCompradores: metrics.obtenerTickets().map(t => t.email).filter(Boolean),
    nombresCompradores: metrics.obtenerTickets().map(t => t.nombre).filter(Boolean),
  }));
}
// ── Rescate de la ruleta (3-dic-2026): 10% OFF en dos correos (tarde y 7 h
// después) a quien se le venció el premio sin recordatorio. Ver
// services/rescate.js. GET = cuántos son y cómo va; POST /enviar = arranca los
// primeros correos (los últimos avisos salen solos). Misma clave del panel.
app.get('/admin/rescate', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await rescate_.rescate().vistaPrevia(await fuentesPromo())); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/admin/rescate/enviar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await rescate_.rescate().iniciar(await fuentesPromo(), { maximo: req.body && req.body.maximo })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/admin/promo-1111', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  try { res.json(await promo_.campana().vistaPrevia(await fuentesPromo())); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// El dueño pega correos (p. ej. de sus avisos "Nuevo pedido") que no quedaron
// guardados: entran como pagos empezados, con los mismos descartes.
app.post('/admin/promo-1111/agregar', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  try {
    const delDueno = [process.env.MAIL_TO, process.env.GMAIL_USER, process.env.MAIL_REPLY_TO];
    const agregados = await intentos_.registro().importar(String((req.body && req.body.correos) || '').slice(0, 200000), delDueno);
    res.json({ agregados, ...(await promo_.campana().vistaPrevia(await fuentesPromo())) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/admin/promo-1111/enviar', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.set('Cache-Control', 'no-store');
  try { res.json(await promo_.campana().iniciar(await fuentesPromo(), { maximo: req.body && req.body.maximo })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Correos a todos (pedido del dueño, 30-dic-2026; tarjeta «📣 Correos a todos» en Ruleta del panel) ──
// «¿Qué te faltó?» a quien dejó su correo y no compró (services/que-falto.js) y la reseña a los compradores
// antiguos (services/pedir-resena.js). Nada sale hasta que el dueño aprieta «Enviar» en el panel.
const queFalto_ = require('./services/que-falto');
const correosDelDueno = () => [process.env.MAIL_TO, process.env.GMAIL_USER, process.env.MAIL_REPLY_TO].filter(Boolean);
const queFalto = queFalto_.servicio({
  load: persist.load, save: persist.save,
  ruleta: ruleta_.servicio(),
  enviar: enviarQueFalto,
  fuentes: fuentesPromo,
  propios: correosDelDueno,
  frenadoPara: correo => esperaGmailPara(correo),
  enHorario: t => ruleta_.enHorarioCorreos(t)
});
// Lo que verá la persona: el asunto, la línea de vista previa y el correo tal cual (con un número de muestra).
function vistasCorreosATodos() {
  return {
    queFalto: { asunto: ASUNTO_QUE_FALTO, previa: PREVIA_QUE_FALTO, html: htmlQueFalto({ email: '', id: 'muestra' }) },
    antiguos: { asunto: asuntoPedirResena(''), previa: 'Gracias por tu compra. Cuéntanos en un minuto y mándanos tu foto 📷',
      html: htmlPedirResena({ email: '', nombre: '', color: null, link: 'https://deusbrand.cl/resena.html#p=muestra', antiguo: true }) }
  };
}
async function correosATodos({ textos = 0, conCorreos = false } = {}) {
  const [qf, an] = await Promise.all([
    fuentesPromo().then(f => queFalto.vistaPrevia(f, { textos })).catch(e => ({ error: e.message })),
    pedirResena.vistaAntiguos().catch(e => ({ error: e.message }))
  ]);
  return { queFalto: qf, antiguos: an, ...(conCorreos ? { vistas: vistasCorreosATodos() } : {}) };
}
app.get('/admin/correos-todos', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await correosATodos({ textos: 40, conCorreos: req.query.ver === '1' })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
const queCampana = req => (req.body && req.body.que) === 'antiguos' ? 'antiguos' : (req.body && req.body.que) === 'falto' ? 'falto' : null;
// Al correo del dueño, para que lo vea en su celular antes de mandarlo a todos.
app.post('/admin/correos-todos/prueba', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  const que = queCampana(req), para = process.env.MAIL_TO || process.env.GMAIL_USER;
  if (!que) return res.status(400).json({ error: 'Falta cuál correo.' });
  if (!para) return res.status(400).json({ error: 'No hay correo del dueño configurado (MAIL_TO).' });
  try {
    const r = que === 'falto' ? await queFalto.prueba(para) : await pedirResena.probarAntiguo(para);
    res.json(r && r.ok ? { ok: true } : { ok: false, error: 'Resend no lo mandó (' + ((r && r.status) || 'sin respuesta') + ').' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/admin/correos-todos/enviar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  const que = queCampana(req);
  if (!que) return res.status(400).json({ error: 'Falta cuál correo.' });
  try {
    if (que === 'falto') await queFalto.iniciar(); else await pedirResena.iniciarAntiguos();
    console.log('[correos-todos] El dueño apretó Enviar:', que);
    res.json(await correosATodos({ textos: 40 }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/admin/correos-todos/pausa', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  const que = queCampana(req), si = !!(req.body && req.body.pausa);
  if (!que) return res.status(400).json({ error: 'Falta cuál correo.' });
  try {
    if (que === 'falto') await queFalto.pausar(si); else await pedirResena.pausarAntiguos(si);
    res.json(await correosATodos({ textos: 40 }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/notificaciones', async (req, res) => {
  const { type, data } = req.body;
  console.log('Webhook — tipo:', type, '| id:', data?.id);

  // Respondemos 200 de inmediato (MercadoPago lo exige) y procesamos después
  res.sendStatus(200);

  if (type === 'payment' && data?.id) {
    try {
      const payment = new Payment(client);
      const info = await payment.get({ id: data.id });
      console.log(`[webhook] Pago ${info.id} — estado: ${info.status}`);
      // Por qué se cae cada pago (pedido #219): el intento viene en la
      // metadata; el motivo, en status_detail (p. ej. sin saldo, 3DS).
      const intentoMp = info.metadata && info.metadata.intento_pago;
      const estadoMp = motivos_.estadoMP(info.status);
      if (intentoMp && estadoMp) {
        motivos_.resultado(intentoMp, {
          estado: estadoMp,
          codigo: estadoMp === 'pagado' ? '' : info.status_detail,
          motivo: estadoMp === 'pagado' ? '' : motivos_.motivoMP(info.status_detail),
          medioPasarela: info.payment_type_id || ''
        });
      }

      if (info.status === 'approved') {
        // Datos del pedido (metadata del pago + pedido en memoria) para tener
        // dirección y comprador completos en el correo de despacho.
        // La METADATA del pago describe exactamente lo que el cliente pagó
        // (color, cantidad, dirección). Es la fuente autoritativa: un mismo
        // email puede tener varios pedidos pendientes (p. ej. configuró negro
        // y después pagó rosado), y buscar por email a secas devolvía el
        // pedido equivocado → el correo de DESPACHO mostraba un color distinto
        // al de la compra. Ahora el color sale del pago real, no del primer
        // pedido que calce.
        const meta = info.metadata || {};
        // El pedido de ESTE intento: además trae lo que el cliente haya completado después de pagar.
        const delIntento = pedidoDelIntento(meta.intento_pago);
        const emailCliente = correo_.delCliente(delIntento?.customer?.email, meta.customer_email, info.payer?.email);
        // Pedido en memoria (el del intento o, en los de antes, el más RECIENTE con ese correo) solo para
        // completar lo que no viaje en la metadata. Sin correo no se busca: calzaría con cualquiera sin correo.
        const enMemoria = delIntento || (emailCliente && [...pedidos].reverse().find(p => (p.customer?.email || '').toLowerCase() === emailCliente)) || {};
        const taponesPago = meta.tapones !== undefined ? (meta.tapones === true || meta.tapones === 'true') : !!enMemoria.tapones;
        const soloTaponesPago = meta.soloTapones !== undefined ? (meta.soloTapones === true || meta.soloTapones === 'true') : !!enMemoria.soloTapones;
        // Mercado Pago devuelve la metadata en snake_case.
        const metaSoloCorreas = meta.solo_correas !== undefined ? meta.solo_correas : meta.soloCorreas;
        const soloCorreasPago = metaSoloCorreas !== undefined ? (metaSoloCorreas === true || metaSoloCorreas === 'true') : !!enMemoria.soloCorreas;
        const correasPago = meta.correas !== undefined ? normalizarCorreas(String(meta.correas)) : normalizarCorreas(enMemoria.correas);
        const regaloPago = meta.regalo_tapones !== undefined ? (meta.regalo_tapones === true || meta.regalo_tapones === 'true') : !!enMemoria.regaloTapones;
        const costoPago = (meta.shipping_cost !== undefined && meta.shipping_cost !== null && meta.shipping_cost !== '') ? Number(meta.shipping_cost) : enMemoria.shipping?.cost;
        const codigoPremioPago = meta.codigo_premio || enMemoria.codigoPremio || '';
        const correaPremioPago = meta.correa_premio || enMemoria.correaPremio || null;
        const descuentoPago = Number(meta.descuento) || enMemoria.descuento || 0;
        const pedido = {
          product: enMemoria.product || (soloCorreasPago ? nombreProducto({ soloCorreas: true, correas: correasPago }) : 'DEUS Band'),
          soloTapones: soloTaponesPago,
          soloCorreas: soloCorreasPago,
          color: meta.selected_color || enMemoria.color,
          colores: (meta.colores ? String(meta.colores).split(',').filter(Boolean) : null) || enMemoria.colores,
          cantidad: Number(meta.cantidad) || enMemoria.cantidad,
          tapones: taponesPago,
          correas: correasPago,
          regaloTapones: regaloPago,
          codigoPremio: codigoPremioPago || null,
          correaPremio: correaPremioPago,
          descuento: descuentoPago,
          method: enMemoria.method || 'MercadoPago',
          customer: {
            name: meta.customer_name || enMemoria.customer?.name,
            rut: meta.customer_rut || enMemoria.customer?.rut,
            email: emailCliente,
            phone: meta.customer_phone || enMemoria.customer?.phone
          },
          shipping: {
            carrier: meta.shipping_carrier || enMemoria.shipping?.carrier,
            cost: costoPago,
            address: [delIntento?.shipping?.address, meta.shipping_address].find(datosEnvio.direccionCompleta) || meta.shipping_address || enMemoria.shipping?.address
          },
          refDatos: delIntento?.refDatos, claveDatos: delIntento?.claveDatos, correoDelCodigo: !!delIntento?.correoDelCodigo, correoMalEscrito: delIntento?.correoMalEscrito
        };
        if (delIntento) {
          // El correo de su cuenta de Mercado Pago sirve si no dejó otro. Y sin nombre no se puede cruzar con la
          // venta (services/pedidos-panel.js): queda pagado acá mismo.
          if (!delIntento.customer?.email && emailCliente) delIntento.customer = Object.assign({}, delIntento.customer, { email: emailCliente });
          if (!pedido.customer.name && delIntento.status === 'pending') delIntento.status = 'paid';
          guardarPedidos();
          datosEnvio.pagado(meta.intento_pago, { id: info.id, monto: info.transaction_amount }).catch(e => console.error('[datos-envio] pagado:', e.message));
        }

        // ¿Es un reaviso del MISMO pago? MercadoPago manda más de una
        // notificación por pago (payment.created, payment.updated días después
        // al liberar el dinero, y reintentos de los que fallaron). Sin este
        // corte, cada reaviso reenviaba los dos correos: el de "pago
        // confirmado" al dueño y —peor— el de confirmación AL CLIENTE, que a
        // los días parece un segundo cobro.
        const reaviso = !!metrics.buscarTicketPorOrden(info.id);
        if (reaviso) console.log('[webhook] Pago', info.id, 'ya procesado — no se reenvían correos');

        if (!reaviso) await enviarPagoConfirmado(info, pedido);
        // El código de la ruleta ya no sirve para otra compra (idempotente).
        // Con lo que se descontó y las bandas: el panel suma el gasto diario de la ruleta.
        if (codigoPremioPago) ruleta_.servicio().marcarUsado(codigoPremioPago, info.id, { descuento: descuentoPago, unidades: pedido.cantidad }).catch(e => console.error('[ruleta] marcar usado:', e.message));
        // Purchase a Meta desde el SERVIDOR (Conversions API): captura el 100%
        // de las ventas aunque el cliente no vuelva a success.html. Mismo
        // event_id que el píxel del navegador → Meta deduplica si llegan ambos.
        metaCapi.enviarPurchase({
          orden: info.id, valor: info.transaction_amount,
          email: emailCliente, phone: pedido.customer.phone,
          clientIp: meta.client_ip, clientUa: meta.client_ua, fbp: meta.fbp, fbc: meta.fbc,
          nombre: pedido.customer.name, rut: pedido.customer.rut,
          comuna: pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune,
          region: pedido.shipping && pedido.shipping.address && pedido.shipping.address.region,
          vid: meta.vid, vidOrigen: meta.vid_origen,
          contenido: metaCapi.contenidoDe(pedido)
        })
          .catch(err => console.error('[capi] Error inesperado:', err.message));
        // Atribución de conducta: cuenta esta compra con las acciones que hizo
        // la sesión (viajaron en la metadata). Idempotente por n° de pago, así
        // que no se duplica si además el cliente cae en success.html.
        const accionesMP = (meta.acciones_sesion || '').split(',').filter(Boolean);
        metrics.registrarConversion(sinMarcasDePrueba(accionesMP), info.id, false);
        pruebasRuleta.anotarVenta(accionesMP.concat((meta.pruebas_ruleta || '').split(',').filter(Boolean)), info.id, false)
          .catch(e => console.error('[ruleta-pruebas] venta:', e.message));
        fichas_.anotarVenta(meta.ficha, !soloTaponesPago && !soloCorreasPago);
        if (!soloTaponesPago && !soloCorreasPago) decrementStock(info.id, true); // esMP: la sincronización con MP ya cuenta este pago; solo tapones no descuenta stock de banda
        // Registra la venta y asigna automáticamente el ticket del sorteo (1 por compra)
        const ticketMP = metrics.registrarVenta({ monto: info.transaction_amount, metodo: 'MercadoPago', nombre: pedido.customer.name, orden: info.id, email: emailCliente, unidades: pedido.cantidad, soloTapones: pedido.soloTapones, soloCorreas: pedido.soloCorreas, tapones: pedido.tapones, correas: pedido.correas.length });

        // Correo de confirmación al cliente (mismos datos autoritativos del pago).
        marcarPagadoPorEmail(emailCliente); // cancela el correo de recuperación
        if (!reaviso) enviarConfirmacionCliente({
          email: emailCliente,
          name: pedido.customer.name,
          monto: info.transaction_amount,
          id: info.id,
          color: pedido.color,
          carrier: pedido.shipping.carrier,
          // Si el correo salió del código de la ruleta y no lo escribió él, la dirección no va.
          address: pedido.correoDelCodigo ? null : pedido.shipping.address,
          ticket: ticketMP && ticketMP.numero,
          correas: pedido.correas,
          soloCorreas: !!pedido.soloCorreas,
          regaloTapones: pedido.regaloTapones,
          correaPremio: pedido.correaPremio,
          descuento: pedido.descuento,
          codigoPremio: pedido.codigoPremio,
          completar: datosEnvio.faltantes(pedido).length ? datosEnvio.link(pedido) : '',
          pide: datosEnvio.describir(datosEnvio.faltantes(pedido))
        }).catch(err => console.error('[email] Confirmación cliente:', err.message));
      }
    } catch (err) {
      console.error('[webhook] Error consultando pago:', err.message);
    }
  }
});

// Protegido con STOCK_KEY (misma clave admin). Expone datos de clientes
// (nombre, RUT, email, teléfono, dirección) — nunca sin autenticar.
app.get('/pedidos', (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  res.json(pedidos);
});

// ── Presencia: latido de cada visitante para contar "en vivo" ──
// esOwner=true marca la sesión como del dueño y no se cuenta en las métricas.
app.post('/track/ping', (req, res) => {
  metrics.ping(req.body?.sid, !!req.body?.nueva, !!req.body?.esOwner);
  res.sendStatus(204);
});

// Paso intermedio del embudo: el visitante abrió el checkout.
app.post('/track/checkout', (req, res) => {
  metrics.registrarCheckout(!!req.body?.esOwner);
  res.sendStatus(204);
});

// Conducta del visitante: scroll por secciones, clicks, dispositivo, fuente.
app.post('/track/event', (req, res) => {
  if (!req.body?.esOwner) fichas_.anotarEvento(req.body?.fi, req.body?.ev, req.headers['user-agent'] || '');
  // Las de las pruebas de la ruleta (rpm-/rpx-) van a su propio contador: no gastan claves de la
  // conducta ni ensucian el recorrido de la visita.
  if (pruebasRuleta_.esEvento(req.body?.ev)) {
    pruebasRuleta.anotarEvento(req.body?.ev, !!req.body?.esOwner).catch(e => console.error('[ruleta-pruebas] evento:', e.message));
    return res.sendStatus(204);
  }
  metrics.registrarEvento(req.body?.ev, !!req.body?.esOwner);
  // Y el recorrido de esa visita, para la IA DEUS (services/actividad.js).
  if (!req.body?.esOwner) actividad.registrar(req.body?.sid, req.body?.ev);
  res.sendStatus(204);
});
// Respaldo del píxel desde el servidor (23-dic-2026, pedido del dueño: «que el
// píxel aprenda al 100»): el navegador manda acá el ViewContent, el AddToCart y
// el InitiateCheckout con el mismo event_id de su píxel, y el servidor los
// reenvía a Meta por la Conversions API (services/meta-capi.js), con la IP y el
// navegador de la persona. Responde al tiro; solo pasa lo que tiene la forma de
// un evento de la tienda, y como mucho 60 por IP cada 10 minutos.
const metaNavegadorIp = limitador(60, DIEZ_MIN);
app.post('/track/meta', (req, res) => {
  res.sendStatus(204);
  const ip = ipCliente(req);
  if (metaNavegadorIp.lleno(ip)) return;
  metaNavegadorIp.anotar(ip);
  const d = metaCapi.eventoDelNavegador(req.body, { ip, ua: req.headers['user-agent'] });
  if (d) metaCapi.enviarDelNavegador(d).catch(e => console.error('[capi] navegador:', e.message));
});
// Sin las marcas de las pruebas de la ruleta (las cuenta services/ruleta-pruebas.js).
const sinMarcasDePrueba = a => (Array.isArray(a) ? a.filter(x => !pruebasRuleta_.esEvento(x)) : a);

// Conversión: al pagar, success.html manda las acciones que hizo la sesión,
// para cruzar qué acción lleva más a comprar (p. ej. girar el 360°).
app.post('/track/conversion', (req, res) => {
  metrics.registrarConversion(sinMarcasDePrueba(req.body?.acciones), req.body?.orden, !!req.body?.esOwner);
  pruebasRuleta.anotarVenta(req.body?.acciones, req.body?.orden, !!req.body?.esOwner).catch(e => console.error('[ruleta-pruebas] venta:', e.message));
  if (!req.body?.esOwner) actividad.compra(req.body?.sid);
  if (!req.body?.esOwner) fichas_.anotarVentaPagina(req.body?.ficha, req.body?.orden, metrics.buscarVenta);
  res.sendStatus(204);
});

// ── Verificación de pago para el píxel de Meta ─────────────────────────────
// success.html llama acá ANTES de disparar el Purchase del navegador. Solo
// confirma un booleano (pagado/no), sin exponer ningún dato del cliente.
//
// Por qué existe: antes el píxel disparaba Purchase con solo mirar la URL, así
// que entrar directo a /success.html —o recargarla, o inventar el parámetro—
// contaba una compra falsa. Ahora el navegador pregunta al servidor si esa
// orden corresponde a un pago realmente confirmado. metrics.ordenConfirmada()
// es la fuente de verdad unificada: los 3 medios (MercadoPago, Webpay, Flow)
// registran la venta ahí SOLO cuando el pago se aprueba por webhook/retorno.
// Si el webhook aún no llegó, responde pagado:false y el píxel no dispara; la
// Conversions API del servidor igual reporta esa venta a Meta con el mismo
// event_id, así que no se pierde ninguna compra real.
//
// El monto viaja en la misma respuesta (no solo el booleano): así success.html
// deja de depender del ?monto= que arma el navegador y usa el mismo dato
// autoritativo que ya alimenta el ledger y la Conversions API. Navegador y
// servidor reportan el mismo número por construcción.
//
// Nota de seguridad menor: como responde por referencia de orden, y las
// referencias (deus-<Date.now()>, o el n° de pago de MercadoPago/Webpay) son
// enumerables, esto permite iterar y confirmar si una referencia existe y su
// monto. Antes ya era enumerable el booleano; el impacto adicional es bajo
// (casi todas las órdenes valen lo mismo) pero queda anotado.
app.get('/orden/estado', (req, res) => {
  const ref = (req.query.ref || req.query.orden || '').toString().trim().slice(0, 80);
  res.set('Cache-Control', 'no-store');
  if (!ref) return res.json({ pagado: false });
  const venta = metrics.buscarVenta(ref);
  res.json(venta ? { pagado: true, monto: venta.monto } : { pagado: false });
});

// ── Panel de administración (protegido con STOCK_KEY) ──
// Uso: /admin/stats?clave=MICLAVE
app.get('/admin/stats', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  const snap = metrics.snapshot();
  // Pedido #219: por qué se cae cada pago y los correos que dejaron en el
  // checkout (7 días). Si algo falla, el panel igual carga sin estos bloques.
  const [pagosPerdidos, correosCheckout, datosPendientes] = await Promise.all([
    motivos_.registro().resumen({ dias: 7 }).catch(() => null),
    correosCheckout_.registro().resumen({ dias: 7, compradores: metrics.obtenerTickets().map(t => t.email).filter(Boolean) }).catch(() => null),
    // Los que pagaron con pocos datos y todavía deben algún dato para despachar (services/datos-envio.js).
    datosEnvio.pendientes().catch(() => null)
  ]);
  // Los últimos 15, con si están pagados y su botón a Starken (services/pedidos-panel.js).
  const pedidosRecientes = pedidosPanel.armar(pedidos, metrics.ventasDesde(pedidosPanel.ventasDesdeParaCruzar(pedidos)), 15, enviosStarken.filasEnMemoria());
  // Agregados sobre TODOS los pedidos (la tabla solo muestra los últimos 15).
  // Color: qué color pedir al reponer, ahora que elegirlo ya no depende de un
  // swipe accidental. Comuna: dónde concentrar el reparto y la publicidad.
  const porColor = {}, porComuna = {};
  const corte45 = Date.now() - 45 * 86400000;
  const pedidosRecientes45 = [];
  for (const p of pedidos) {
    // Cada unidad cuenta. Antes sumaba 1 por PEDIDO, así que un pedido de 3
    // bandas pesaba lo mismo que uno de 1 y el "qué reponer" subestimaba las
    // compras múltiples. Con colores mezclados, cada unidad va a su color.
    const c = (p.color || '—').toString().trim();
    const unidades = (Array.isArray(p.colores) && p.colores.length)
      ? p.colores
      : Array.from({ length: Math.max(1, parseInt(p.cantidad, 10) || 1) }, () => c);
    for (const u of unidades) porColor[u] = (porColor[u] || 0) + 1;
    const cm = (p.shipping?.address?.commune || '—').toString().trim();
    porComuna[cm] = (porComuna[cm] || 0) + 1;
    // Versión compacta con fecha para que el panel filtre por periodo.
    const t = new Date(p.created_at).getTime();
    // c = unidades del pedido: el panel filtra por periodo y rearma el conteo
    // por color desde acá, así que necesita el mismo detalle que porColor.
    if (!isNaN(t) && t >= corte45) pedidosRecientes45.push({ f: p.created_at, c: unidades, cm });
  }
  res.json({
    ...snap,
    pedidos: pedidosRecientes,
    pedidosPorColor: porColor,
    pedidosPorComuna: porComuna,
    pedidosTotal: pedidos.length,
    pedidosRecientes45,
    stock: getStock(),
    stockSinContar: stockSinContar(),
    pagosPerdidos,
    correosCheckout,
    datosPendientes
  });
});

// Reinicia el promedio de tiempo (limpia el tiempo del dueño ya contado). Protegido.
app.post('/admin/reset-tiempo', (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  metrics.resetTiempoPromedio();
  res.json({ ok: true });
});

// Carga manual de una venta, protegida con STOCK_KEY.
//
// Para qué existe: hay ventas REALES que el panel no ve. Las presenciales no
// pasan por ninguna pasarela, y mientras persist.js está en modo archivo cada
// reinicio de Render se lleva las del día. Esto las repone.
//
// NO le avisa a Meta. La CAPI ya mandó el Purchase cuando la venta ocurrió
// (por eso Meta suele mostrar más ventas que el panel), y una presencial no
// vino de un anuncio: en los dos casos reportarla acá sería contarla doble.
//
// Tampoco toca el stock — para eso está /stock/ajustar. Juntar las dos cosas
// acá se arriesga a descontar dos veces la misma banda.
//
// `orden` es obligatoria porque es la llave de idempotencia: si la mandás dos
// veces, la segunda no suma. Para una presencial sirve cualquier referencia
// estable, ej. "presencial-2026-09-27-1".
//
// Mercado Libre (metodo "Mercado Libre"): el panel manda el PRECIO COMPLETO de
// la venta con bruto: true, y la utilidad le resta los cargos de ML (30,4%,
// ver utilidad.CARGOS_ML) y la banda. Sin bruto, el monto es lo que ya
// DEPOSITÓ ML (sin su envío ni su comisión) y solo se le resta la banda. En
// los dos casos metrics la guarda aparte: entra en la utilidad pero no en las
// métricas de la web.
app.post('/admin/venta', (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });

  const { monto, fecha, metodo, nombre, orden, email, unidades, soloTapones, tapones, bruto } = req.body || {};
  const m = Number(monto);
  if (!m || m <= 0) return res.status(400).json({ error: 'monto tiene que ser un número mayor a 0' });
  if (!orden || !String(orden).trim()) return res.status(400).json({ error: 'orden es obligatoria (llave de idempotencia)' });
  if (fecha && isNaN(new Date(fecha))) return res.status(400).json({ error: 'fecha inválida — usá ISO, ej. 2026-09-27T20:00:00-03:00' });

  const yaEstaba = metrics.ventaYaRegistrada(String(orden).trim());
  const ticket = metrics.registrarVenta({
    monto: m, fecha, metodo: metodo || 'Manual', nombre: nombre || '',
    orden: String(orden).trim(), email: email || '',
    unidades: Number(unidades) > 0 ? Number(unidades) : null,
    soloTapones: !!soloTapones, tapones: !!tapones, bruto: !!bruto, manual: true
  });
  console.log('[admin/venta]', yaEstaba ? 'orden ya registrada, no se suma:' : 'venta cargada a mano:', orden, m);
  res.json({ ok: true, duplicada: yaEstaba, ticket: ticket && ticket.numero || null });
});

// Ventas cargadas a mano en un día, para quitar una que se cargó mal. Solo
// las del panel: las de las pasarelas y las del reporte de ML no aparecen
// (ver metrics.esManual).
app.get('/admin/ventas-manuales', (req, res) => {
  if (!clavePanelOk(req, res)) return;
  const fecha = String(req.query.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: 'fecha inválida — usá AAAA-MM-DD' });
  res.json({ fecha, ventas: metrics.ventasManualesDelDia(fecha) });
});

// Quita una venta cargada a mano (por su orden). Tampoco toca Meta ni el
// stock, igual que /admin/venta al cargarla.
app.post('/admin/venta/quitar', (req, res) => {
  if (!clavePanelOk(req, res)) return;
  const orden = String((req.body && req.body.orden) || '').trim();
  if (!orden) return res.status(400).json({ error: 'falta la orden de la venta' });
  const q = metrics.quitarVentaManual(orden);
  if (!q) return res.status(404).json({ error: 'No hay una venta cargada a mano con esa orden.' });
  console.log('[admin/venta/quitar] venta cargada a mano quitada:', orden, q.monto, q.metodo);
  res.json({ ok: true, quitada: { orden: q.orden, monto: q.monto, metodo: q.metodo } });
});

// ── Aviso de venta por push (al PC del dueño, aunque el panel esté cerrado) ──
// Con la misma clave del panel. Ver services/avisos-push.js.
metrics.alVender((v, resumen) => avisosPush.enviar(avisosPush.textoVenta(v, resumen)));
// Una venta nueva: las fichas que volvieron a la página de pago exitoso antes que el aviso de la pasarela.
metrics.alVender(() => { fichas_.registro().resolver(metrics.buscarVenta).catch(e => console.error('[fichas] resolver:', e.message)); });

function clavePanelOk(req, res) {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) { res.status(404).json({ error: 'No disponible' }); return false; }
  if ((req.query.clave || '') !== clave) { res.status(403).json({ error: 'Clave incorrecta' }); return false; }
  return true;
}

app.get('/admin/push/clave', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json({ publicKey: await avisosPush.clavePublica() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/admin/push/suscribir', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json({ ok: true, suscripciones: await avisosPush.suscribir(req.body) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

app.post('/admin/push/desuscribir', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json({ ok: true, suscripciones: await avisosPush.desuscribir(String((req.body && req.body.endpoint) || '')) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

// Aviso de prueba: pasa por el mismo camino que una venta real (servidor →
// servicio de push → PC), así el botón del panel confirma que de verdad llega.
app.post('/admin/push/probar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const r = await avisosPush.enviar({
      tipo: 'prueba',
      title: '🔔 Aviso de ventas activado',
      body: 'Así te va a llegar cada venta, aunque el panel esté cerrado.',
      tag: 'deus-venta-prueba'
    });
    res.json({ ok: true, ...r });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Ads Manager (Marketing API de Meta), protegido con STOCK_KEY ──
function claveAdsOk(req, res) {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) { res.status(404).json({ error: 'No disponible' }); return false; }
  if ((req.query.clave || '') !== clave) { res.status(403).json({ error: 'Clave incorrecta' }); return false; }
  return true;
}

// META_ADS_ACCESS_TOKEN/META_AD_ACCOUNT_ID sin configurar es "no disponible"
// (503), a diferencia de un error real de la API de Meta (502).
function errorAds(res, e) {
  const sinConfig = /no configurad/i.test(e.message);
  res.status(sinConfig ? 503 : 502).json({ error: e.message });
}

// Qué anuncio junta más correos (pedido del dueño, 27-dic-2026: «quiero identificar cuál anuncio absorbe más correos»).
// Lo cuenta Meta: cada correo de la ruleta le llega como Lead. 10 minutos en memoria: son varias llamadas a Meta.
const correosPorAnuncio = new Map();
app.get('/admin/ads/correos', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    const dias = [7, 14, 30].includes(Number(req.query.dias)) ? Number(req.query.dias) : 7;
    let c = correosPorAnuncio.get(dias);
    if (!c || Date.now() - c.t > 10 * 60000) { c = { t: Date.now(), anuncios: await metaAds.anunciosConCreativo(dias) }; correosPorAnuncio.set(dias, c); }
    res.json({ dias, anuncios: c.anuncios });
  } catch (e) { errorAds(res, e); }
});
app.get('/admin/ads/imagen/:id', (req, res) => { if (claveAdsOk(req, res)) servirImagenCreativo(req, res); });

app.get('/admin/ads/campaigns', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const campañas = await metaAds.listCampaigns();
    const conInsights = await Promise.all(campañas.map(async c => ({
      ...c,
      insights: await metaAds.getInsights(c.id).catch(() => null)
    })));
    res.json({ campaigns: conInsights });
  } catch (e) {
    errorAds(res, e);
  }
});

// Serie diaria de CTR por campaña ACTIVA — alimenta el gráfico de líneas del
// panel. Va aparte de /admin/ads/campaigns porque son N+1 llamadas a Meta
// (una por campaña) y no conviene pagarlas en cada refresco de las tarjetas.
app.get('/admin/ads/ctr-diario', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const dias = [7, 14, 30].includes(Number(req.query.dias)) ? Number(req.query.dias) : 14;
    // Solo las activas: una campaña pausada aporta una línea que se corta y
    // ensucia la lectura sin decir nada del presente.
    const campanas = (await metaAds.listCampaigns()).filter(c => c.status === 'ACTIVE');
    // Orden por id ascendente = orden de creación. El color de cada campaña
    // sale de esta posición, así que al pausar o crear una, las que ya estaban
    // NO cambian de color.
    campanas.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const series = await Promise.all(campanas.map(async c => ({
      id: c.id,
      nombre: c.name,
      dias: await metaAds.getInsightsDiarios(c.id, dias).catch(() => [])
    })));
    res.json({ dias, series });
  } catch (e) {
    errorAds(res, e);
  }
});

// CTR hora a hora de UN anuncio — el gráfico "en vivo" del panel.
//
// Cuál anuncio: el id de META_AD_CTR_HORARIO_ID si está puesto; si no, el
// primero cuyo nombre contenga lo buscado (?anuncio=, por defecto "giratorio");
// y si tampoco aparece, el activo que salga primero. Se resuelve por NOMBRE y
// no por id fijo a propósito: los creativos de Meta son inmutables, así que al
// cambiar el video o el copy nace un anuncio NUEVO con otro id y un id escrito
// a mano dejaría el gráfico mudo sin decir por qué.
app.get('/admin/ads/ctr-horario', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const dias = [1, 3, 7].includes(Number(req.query.dias)) ? Number(req.query.dias) : 3;
    const buscado = String(req.query.anuncio || 'giratorio');
    const fijo = (process.env.META_AD_CTR_HORARIO_ID || '').trim();
    const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const ads = await metaAds.listAds();
    const anuncio = (fijo && ads.find(a => a.id === fijo))
      || ads.find(a => norm(a.name).includes(norm(buscado)))
      || ads.find(a => a.effective_status === 'ACTIVE')
      || ads[0];
    if (!anuncio) return res.status(404).json({ error: 'La cuenta de Meta no tiene anuncios.' });

    const horas = await metaAds.getCtrHorario(anuncio.id, dias);
    res.json({
      dias,
      anuncio: { id: anuncio.id, nombre: anuncio.name, estado: anuncio.effective_status },
      // Aviso honesto en la respuesta: si lo que se está graficando NO es el
      // anuncio pedido, el panel lo dice en vez de mostrar otra línea como si
      // fuera la buena.
      exacto: norm(anuncio.name).includes(norm(buscado)),
      buscado,
      horas
    });
  } catch (e) {
    errorAds(res, e);
  }
});

// Gasto POR HORA de la cuenta — la sección "en vivo" del panel.
//
// Hoy se relee como mucho cada 55 s (15 s si se aprieta "Actualizar") y los 7
// días anteriores, que dan el promedio de cada hora, cada 15 min. La caché vive
// en el servidor: dos pestañas abiertas, o el panel en el celular y en el
// computador a la vez, no multiplican las llamadas a Meta. Meta igual publica
// el gasto con unos minutos de atraso, así que leer más seguido no traería
// nada más nuevo y sí gastaría el rate limit de la cuenta.
const gastoHoraCache = { hoy: null, hoyClave: '', tHoy: 0, hist: null, histClave: '', tHist: 0, campanas: null, tCamp: 0 };
function diaChileStr(atras) {
  return new Date(Date.now() - atras * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}
// Lee (con la caché de arriba) el gasto por hora de hoy y el promedio por hora de los 7
// días anteriores. La usan la sección «en vivo» y la proyección de ventas.
async function leerGastoHorario({ forzar = false } = {}) {
    const c = gastoHoraCache, ahora = Date.now();
    const hoy = diaChileStr(0), desde = diaChileStr(7), ayer = diaChileStr(1);
    // Campañas para el camino campaña por campaña: la lista se renueva cada
    // 10 min. Para HOY bastan las vigentes (una archivada o borrada ya no
    // gasta); para los 7 días anteriores van también las archivadas en esa
    // ventana, que gastaron mientras corrían (ver metaAds.listCampaignsConGasto).
    if (!c.campanas || ahora - c.tCamp > 10 * 60000) {
      try {
        const todas = await metaAds.listCampaignsConGasto(desde);
        c.campanas = todas.filter(x => !['ARCHIVED', 'DELETED'].includes(x.effective_status || x.status));
        c.campanasHist = todas;
        c.tCamp = ahora;
      } catch (e) {
        try {
          c.campanas = (await metaAds.listCampaigns()).filter(x => x.status !== 'ARCHIVED' && x.status !== 'DELETED');
          c.campanasHist = c.campanas;
          c.tCamp = ahora;
        } catch (e2) { c.campanas = null; c.campanasHist = null; }
      }
    }
    const opts = c.campanas ? { campanas: c.campanas } : {};
    const optsHist = c.campanasHist ? { campanas: c.campanasHist } : {};
    const vence = forzar ? 15000 : 55000;
    if (!c.hoy || c.hoyClave !== hoy || ahora - c.tHoy > vence) {
      c.hoy = await metaAds.getGastoHorario(hoy, hoy, opts);
      c.hoyClave = hoy; c.tHoy = ahora;
    }
    let histError = '';
    if (!c.hist || c.histClave !== ayer || ahora - c.tHist > 15 * 60000) {
      try {
        c.hist = await metaAds.getGastoHorario(desde, ayer, optsHist);
        c.histClave = ayer; c.tHist = ahora;
      } catch (e) { histError = e.message || 'Meta no respondió'; }
    }
    const vacias = () => Array.from({ length: 24 }, (_, h) => ({ hora: h, gasto: 0, impresiones: 0, clics: 0 }));
    const horasHoy = vacias(), promedio7 = vacias();
    for (const f of c.hoy.filas) {
      if (f.fecha !== hoy) continue;
      const x = horasHoy[f.hora]; x.gasto += f.gasto; x.impresiones += f.impresiones; x.clics += f.clics;
    }
    // Promedio POR DÍA de los 7 anteriores (se divide por 7 aunque algún día
    // no haya gastado: un día con los anuncios apagados también es un dato).
    for (const f of (c.hist ? c.hist.filas : [])) {
      const x = promedio7[f.hora]; x.gasto += f.gasto / 7; x.impresiones += f.impresiones / 7; x.clics += f.clics / 7;
    }
    return { hoy, horasHoy, promedio7, leidoHoy: c.tHoy, leidoHist: c.tHist, via: c.hoy.via, histError, hayHist: !!c.hist };
}

app.get('/admin/ads/gasto-horario', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const g = await leerGastoHorario({ forzar: req.query.forzar === '1' });
    const { hayHist, ...resto } = g;
    res.json({
      ...resto,
      horaActual: Number(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hour12: false })) % 24,
      ventas: metrics.ventasPorHora(),
    });
  } catch (e) {
    errorAds(res, e);
  }
});

// ── Proyección de las ventas del día (pedido del dueño, 23-dic-2026) ──
// Mezcla los números de Meta (gasto, clics e impresiones por hora) con los del panel
// (visitas por fuente, ventas y utilidad por día) y los pasa por services/proyeccion.js.
// Los días completos se releen cada 15 min; lo de hoy, con la caché del gasto por hora
// (55 s). Solo ventas de la web: las de Mercado Libre no pasan por los anuncios ni la web.
const proyCache = { dias: null, clave: '', t: 0, costos: null, adsOk: true, adsError: '', historia: null, claveHist: '', tHist: 0 };
// Fechas especiales que no salen de una regla (CyberDay, promos propias): ver el archivo.
function fechasVentas() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'services', 'datos', 'fechas-ventas.json'), 'utf8')).eventos || []; }
  catch (e) { return []; }
}
// Lo que proyectó cada día (al empezar, a mediodía y a las 6 de la tarde), para la efectividad
// con días reales (pedido del dueño, 23-dic-2026). Se guarda en la base: sobrevive a los deploys.
const registroProy = proyeccionRegistro_.servicio({ load: persist.load, save: persist.save });
async function proyeccionDeHoy({ forzar = false } = {}) {
  const ahora = Date.now(), hoy = diaChileStr(0);
  const c = proyCache;
  // La historia larga (ventas y gasto desde el primer día) para aprender el efecto de las
  // fechas y del día de la semana: cambia poco en el día, se relee cada 6 horas.
  if (!c.historia || c.claveHist !== hoy || ahora - c.tHist > 6 * 3600000) {
    try {
      const u = await utilidadDiaria('meses');
      // Sin el gasto de Meta la historia no sirve para separar fechas de anuncios.
      c.historia = u.adsOk === false ? null : u.filas.filter(f => f.fecha < hoy)
        .map(f => ({ fecha: f.fecha, pedidos: f.pedidos - (f.pedidosExternos || 0), gasto: f.adsNeto || 0 }));
    } catch (e) { console.error('[proyeccion] historia:', e.message); c.historia = null; }
    c.claveHist = hoy; c.tHist = ahora;
  }
  if (!c.dias || c.clave !== hoy || ahora - c.t > 15 * 60000) {
    const u = await utilidadDiaria(30);
    const ses = metrics.sesionesPorDia();
    c.dias = u.filas.filter(f => f.fecha < hoy).map(f => ({
      fecha: f.fecha,
      pedidos: f.pedidos - (f.pedidosExternos || 0),
      unidades: f.unidades - (f.unidadesExternas || 0),
      ingresos: f.ingresos - (f.ingresosExternos || 0),
      gasto: f.adsNeto || 0,
      ...(ses[f.fecha] || { sesiones: 0, sesionesMeta: 0, checkouts: 0 }),
    }));
    c.costos = u.costos; c.adsOk = u.adsOk; c.adsError = u.adsError || '';
    c.clave = hoy; c.t = ahora;
  }
  let g = null, gastoError = '';
  try { g = await leerGastoHorario({ forzar }); } catch (e) { gastoError = e.message || 'Meta no respondió'; }
  const sumar = (filas, k) => (filas || []).reduce((s, x) => s + (Number(x[k]) || 0), 0);
  const vHoy = metrics.ventasPorDia(1)[0] || {};
  const sesHoy = metrics.sesionesPorDia()[hoy] || { sesiones: 0, sesionesMeta: 0, checkouts: 0 };
  const imp7 = g && g.hayHist ? sumar(g.promedio7, 'impresiones') : 0;
  // Lo que guardó los días anteriores, para que aprenda de sus errores (se retroalimenta).
  let aprender = null;
  try { aprender = proyeccionRegistro_.paraAprender(await registroProy.leer(), c.historia && c.historia.length ? c.historia : c.dias, { hoy }); }
  catch (e) { console.error('[proyeccion] aprender:', e.message); }
  const r = proyeccion.calcular({
    dias: c.dias,
    hoy: {
      fecha: hoy,
      hora: metrics.minutoChile(ahora) / 60,
      pedidos: (vHoy.pedidos || 0) - (vHoy.pedidosExternos || 0),
      ingresos: (vHoy.ingresos || 0) - (vHoy.ingresosExternos || 0),
      gasto: g ? sumar(g.horasHoy, 'gasto') : 0,
      clics: g ? sumar(g.horasHoy, 'clics') : 0,
      impresiones: g ? sumar(g.horasHoy, 'impresiones') : 0,
      ...sesHoy,
    },
    horasVentas: metrics.ventasPorMomento().horas,
    horasGasto: g && g.hayHist ? g.promedio7.map(x => x.gasto) : null,
    horasVisitas: metrics.perfilVisitasPorHora(hoy),
    ctr7: imp7 ? sumar(g.promedio7, 'clics') / imp7 : null,
    costos: c.costos,
    historia: c.historia,
    eventos: fechasVentas(),
    stock: stockSinContar() ? null : getStock(),
    aprender,
  });
  const avisos = [];
  if (!c.adsOk) avisos.push('Meta no entregó el gasto de los días anteriores: ' + c.adsError);
  if (gastoError) avisos.push('Meta no entregó el gasto de hoy por hora: ' + gastoError);
  if (!c.historia) avisos.push('Sin la historia larga de ventas y gasto: las fechas se miden solo con los últimos 30 días.');
  // Efectividad real: guarda esta proyección si es hora de una toma y la compara, día por día,
  // con lo que de verdad se vendió en la web.
  let efectividad = null;
  if (r.ok) {
    try {
      await registroProy.anotar(r);
      efectividad = proyeccionRegistro_.efectividad(await registroProy.leer(), c.historia && c.historia.length ? c.historia : c.dias, { hoy });
    } catch (e) { console.error('[proyeccion] registro:', e.message); }
  }
  return { ...r, efectividad, avisos: avisos.concat(r.avisos || []), leido: ahora, leidoMeta: g ? g.leidoHoy : null };
}
// Toma la proyección al empezar el día, a mediodía y a las 6 de la tarde aunque nadie abra el
// panel: cada 10 minutos revisa si toca alguna que falte.
setInterval(() => {
  registroProy.falta(diaChileStr(0), metrics.minutoChile(Date.now()) / 60)
    .then(f => (f ? proyeccionDeHoy() : null))
    .catch(e => console.error('[proyeccion] toma:', e.message));
}, 10 * 60000).unref();

app.get('/admin/proyeccion', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json(await proyeccionDeHoy({ forzar: req.query.forzar === '1' })); }
  catch (e) { console.error('[proyeccion]', e.message); res.status(500).json({ error: 'No se pudo calcular la proyección: ' + e.message }); }
});

// Utilidad diaria: cruza las ventas del panel con el gasto real en Meta.
//
// Costos por venta, en orden de tamaño:
//   - banda      $17.000 por UNIDAD (un pedido de 3 cuesta el triple)
//   - envío       $4.000 por PEDIDO (uno de 3 bandas se despacha una vez)
//   - pasarela      3,5% del monto (Webpay/Flow/MercadoPago)
//   - Mercado Libre se carga con el precio completo y se le restan los cargos
//     de ML (30,4%: publicidad, comisión, envío y devoluciones) y la banda.
//     Las del reporte de ML y las cargadas antes del 28-oct traen lo que
//     deposita ML (ya sin su envío ni su comisión): solo se les resta la banda
//   - publicidad  el gasto REAL del día en la cuenta de Meta, no el presupuesto
//
// El gasto de Meta es de la cuenta completa, no de una campaña: una campaña
// pausada hoy igual consumió plata mientras corría, y esa plata salió del
// mismo bolsillo.
// La usan el panel (clave admin) y las métricas de solo lectura (METRICAS_KEY).
async function utilidadDiaria(diasParam) {
  // dias=iva: desde que la utilidad cuenta los ads con IVA (tarjeta
  // "Utilidad histórica" del panel). Si no, 7, 14 o 30.
  const desdeIva = diasParam === 'iva';
  // dias=meses: los últimos 400 días (lo máximo que se le pide a Meta de una
  // vez), para la tabla de utilidad por mes.
  const dias = desdeIva ? utilidad_.diasDesdeIva()
    : diasParam === 'meses' ? 400
    : [7, 14, 30].includes(Number(diasParam)) ? Number(diasParam) : 14;
  const ventas = metrics.ventasPorDia(dias);
  // Gasto de la ruleta por día (pedido del dueño, 23-nov-2026): lo que se llevó
  // en premio cada persona que compró ese día. Es un dato de la fila (el
  // descuento ya viene restado de lo vendido); si falla, la utilidad sale igual.
  try {
    const ru = await ruleta_.servicio().gastoPorDia({ buscarVenta: metrics.buscarVenta });
    for (const d of ventas) {
      const r = ru[d.fecha];
      if (!r) continue;
      Object.assign(d, { ruleta: r.ruleta, ruletaUsados: r.usados, ruletaCorreas: r.correas, ruletaTapones: r.tapones,
                         ruletaEstimado: r.estimado, ruletaDetalle: r.detalle });
    }
  } catch (e) {
    console.error('[utilidad] gasto de la ruleta:', e.message);
  }
  // Si Meta no responde, se muestran las ventas igual con gasto 0 y un aviso:
  // media verdad sirve más que un panel en blanco.
  let gasto = {}, compras = {}, adsOk = true, adsError = '', via = '', sinArchivadas = false;
  try {
    const r = await metaAds.getGastoDiarioCuenta(dias);
    gasto = r.mapa; compras = r.compras || {}; via = r.via;
    // Meta no dejó leer las campañas archivadas: su gasto puede faltar.
    sinArchivadas = !!r.sinArchivadas;
  }
  catch (e) {
    adsOk = false;
    // El mensaje VIAJA al panel. Antes solo iba al log de Render, así que la
    // columna de ads salía en 0 sin decir por qué y no había cómo saber si
    // faltaba el token, si Meta rechazó la llamada o si no había datos.
    adsError = e.message || 'Meta no respondió';
    console.error('[utilidad] Meta no respondió:', adsError);
  }

  let filas = ventas.map(d => utilidad_.calcularDia(d, gasto[d.fecha], compras[d.fecha]));
  // Meses con la publicidad de ML anotada por el dueño: se resta lo que de
  // verdad gastó y no el porcentaje fijo (services/publicidad-ml.js). El total
  // de ML de cada mes sale del mes completo, aunque la ventana lo corte.
  let publicidadML = {};
  try {
    publicidadML = await publicidadML_.servicio().todos();
    if (Object.keys(publicidadML).length) {
      const brutoMes = {};
      for (const d of metrics.ventasPorDia(400)) {
        const m = String(d.fecha).slice(0, 7);
        brutoMes[m] = (brutoMes[m] || 0) + (Number(d.brutoML) || 0);
      }
      filas = utilidad_.aplicarPublicidadML(filas, publicidadML, brutoMes);
    }
  } catch (e) {
    console.error('[utilidad] publicidad de ML:', e.message);
  }
  const tot = utilidad_.totalizar(filas);

  // Meta fecha por el huso de la CUENTA publicitaria, y las ventas se agrupan
  // por día de Chile. Si los dos no coinciden, la llamada responde bien pero
  // ninguna fecha calza y la columna de ads queda en cero igual — un fallo
  // que se ve idéntico a "no hay datos". Se detecta y se informa.
  const fechasMeta = Object.keys(gasto);
  const calzan = ventas.filter(d => gasto[d.fecha] != null).length;
  if (adsOk && fechasMeta.length && !calzan) {
    adsOk = false;
    adsError = 'Meta devolvió ' + fechasMeta.length + ' días (' + fechasMeta.sort()[0] +
      ' a ' + fechasMeta.sort().slice(-1)[0] + ') pero ninguno coincide con los días del panel. ' +
      'Revisa el huso horario de la cuenta publicitaria.';
  }

  return {
    dias, desde: desdeIva ? utilidad_.IVA_DESDE : undefined, adsOk, adsError, filas, total: tot,
    diagnostico: { diasMeta: fechasMeta.length, diasQueCalzan: calzan, via, sinArchivadas },
    costos: { banda: utilidad_.COSTO_BANDA, envio: utilidad_.COSTO_ENVIO, pasarela: utilidad_.TASA_PASARELA, iva: utilidad_.IVA,
              ml: utilidad_.CARGOS_ML },
    publicidadML
  };
}

// Utilidad «a esta hora» (pedido del dueño, 7-dic-2026): el promedio de los
// días del mes hasta esta misma hora de Chile, para compararlo con la de hoy
// en la tarjeta «Utilidad hoy». Los días pasados no cambian: el gasto por hora
// se le pide a Meta como mucho una vez por hora.
const utilHoraCache = { clave: '', filas: null, t: 0 };
async function utilidadAEstaHora() {
  const ahora = Date.now();
  const hoy = diaChileStr(0);
  const minuto = metrics.minutoChile(ahora);
  const r = utilidad_.diasDelMes(hoy);
  const c = utilHoraCache, clave = r.desde + '|' + r.hasta;
  if (!c.filas || c.clave !== clave || ahora - c.t > 60 * 60000) {
    const g = await metaAds.getGastoHorario(r.desde, r.hasta);
    c.filas = g.filas; c.clave = clave; c.t = ahora;
  }
  const ventas = metrics.ventasPorDia(r.dias + 1, { hastaMinuto: minuto }).filter(d => d.fecha >= r.desde && d.fecha <= r.hasta);
  const p = utilidad_.promedioAEstaHora(ventas, utilidad_.gastoHastaMinuto(c.filas, minuto));
  const dos = n => String(n).padStart(2, '0');
  return { hoy, hora: dos(Math.floor(minuto / 60)) + ':' + dos(minuto % 60), desde: r.desde, hasta: r.hasta, ...(p || { dias: 0, promedio: null, porDia: [] }) };
}

app.get('/admin/utilidad-hora', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    res.json(await utilidadAEstaHora());
  } catch (e) {
    errorAds(res, e);
  }
});

// Las devoluciones pagadas cada día (devolN, devolMonto, y las bandas que volvieron sanas: devolBandas y su costo,
// devolCostoBandas), en cada fila y en el total: no cambian la utilidad del día (se restan en la del mes), pero con
// ellas el panel reparte la publicidad entre las ventas que se quedaron (pedido del dueño, 28-dic-2026: cada
// devolución es un cliente menos).
async function conDevolucionesDelDia(d) {
  let pd = {};
  try { pd = await devoluciones_.servicio().porDia(); } catch (e) { console.error('[devoluciones] por día:', e.message); }
  const filas = (d.filas || []).map(f => (pd[f.fecha] ? { ...f, devolN: pd[f.fecha].n, devolMonto: pd[f.fecha].monto,
    devolBandas: pd[f.fecha].bandas, devolCostoBandas: pd[f.fecha].bandas * utilidad_.COSTO_BANDA } : f));
  const suma = k => filas.reduce((a, f) => a + (f[k] || 0), 0);
  const total = d.total && { ...d.total, devolN: suma('devolN'), devolMonto: suma('devolMonto'),
    devolBandas: suma('devolBandas'), devolCostoBandas: suma('devolCostoBandas') };
  return { ...d, filas, total: d.total ? total : d.total };
}

app.get('/admin/utilidad-diaria', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    res.json(await conDevolucionesDelDia(await utilidadDiaria(req.query.dias)));
  } catch (e) {
    errorAds(res, e);
  }
});

// Utilidad por mes (julio, agosto, septiembre…): los mismos días de la tabla
// diaria sumados por mes calendario. Es la misma cuenta, así que siempre
// cuadra con ella. El gasto en ads va con IVA en TODOS los meses (Meta lo
// cobra con IVA desde siempre; ver utilidad.IVA).
app.get('/admin/utilidad-mensual', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const d = await utilidadDiaria('meses');
    // Cada mes resta la plata devuelta a clientes (cartola + cargadas a mano).
    const dv = devoluciones_.servicio();
    res.json({
      meses: utilidad_.agruparPorMes(d.filas, await dv.porMes()), mesesRevisados: dv.mesesRevisados(),
      adsOk: d.adsOk, adsError: d.adsError, diagnostico: d.diagnostico, costos: d.costos,
      publicidadML: d.publicidadML
    });
  } catch (e) {
    errorAds(res, e);
  }
});

// ── Recomendaciones con IA (pedido del dueño, 2-dic-2026) ──
// El panel junta sus números y Claude los lee como analista: qué cambió y qué
// hacer. Solo viajan números agregados (ver services/recomendaciones.js): los
// correos de la ruleta solo se cuentan, nunca se mandan. Netlify corta a los
// ~26 s y un análisis puede tardar más: el POST lo arranca y responde al tiro,
// y el panel pregunta con el GET hasta que termina. Misma clave del panel.
// Lo que leen las recomendaciones y la IA DEUS del chat del panel.
async function datosTienda() {
  // Meta puede tardar o no responder: a los 20 s se sigue sin esos datos.
  const conTope = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
  const ru = ruleta_.servicio();
  const [utilidad, personas, ruleta, campañas] = await Promise.all([
    conTope(utilidadDiaria(30).catch(() => null), 20000),
    ru.lista().catch(() => []),
    ru.resumen().catch(() => null),
    conTope(metaAds.listCampaigns()
      .then(cs => Promise.all(cs.map(async c => ({ ...c, insights: await metaAds.getInsights(c.id).catch(() => null) }))))
      .catch(() => null), 20000)
  ]);
  const resumen = recomendaciones_.armarResumen({
    snap: metrics.snapshot(), utilidad, personas, ruleta, campañas, stock: getStock(), stockSinContar: stockSinContar(), precio: precioBanda()
  });
  return { resumen, campañas };
}
async function datosParaRecomendaciones() {
  return (await datosTienda()).resumen;
}

app.get('/admin/recomendaciones', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await recomendaciones_.servicio().estado()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/admin/recomendaciones', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await recomendaciones_.servicio().pedir({
      juntarDatos: datosParaRecomendaciones,
      pregunta: req.body && req.body.pregunta
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── IA DEUS: el chat del panel (pedido del dueño, 4-dic-2026) ──
// Un chat flotante, como el de la tienda, que conversa con el dueño todo el
// día: contesta con los números a la vista, revisa la tienda sola a las 9, 13,
// 17 y 21 h (con aviso push) y se retroalimenta con su memoria, sus
// seguimientos y los 👍/👎 del dueño. Puede PROPONER pausar, activar o cambiar
// el presupuesto de una campaña de Meta; solo se ejecuta si el dueño aprieta
// "Hacerlo". A la IA solo le llegan números (ver services/asistente.js).
// Mismo truco que las recomendaciones contra el corte de ~26 s de Netlify: el
// POST deja el mensaje y responde al tiro; el panel pregunta con el GET.
// ── La IA DEUS mira la tienda en vivo (pedido del dueño, 4-dic-2026: "que
// analice cada movimiento dentro de la web, cada correo que llega, que tenga
// vida y sea como un socio"). Cada cosa que pasa le llega como «novedad» y
// ella decide si vale la pena avisarle al dueño (services/asistente.js).
const actividad = actividad_.crear({ load: persist.load, save: persist.save, alNovedad: n => asistente.novedad(n) });
const correos = correos_.servicio({ load: persist.load, save: persist.save });
const plataNov = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');
metrics.alVender((v, resumen) => {
  actividad.ventaConfirmada();
  const que = v.soloTapones ? 'tapones'
    : v.soloCorreas ? 'correas solas'
    : (v.unidades > 1 ? v.unidades + ' bandas' : '1 banda') + (v.tapones ? ' + tapones' : '') + (v.correas ? ' + correas' : '');
  const hoy = (resumen && resumen.hoy) || { count: 0, monto: 0 };
  return asistente.novedad({ tipo: 'venta', texto: 'Venta de ' + plataNov(v.monto) + ': ' + que + (v.metodo ? ' por ' + v.metodo : '') + '. Hoy van ' + hoy.count + ' (' + plataNov(hoy.monto) + ').' });
});
// Ya NO se le pasa a la IA DEUS cuando un cliente del chat pide hablar con una
// persona (pedido del dueño, 7-dic-2026: «que no me avise, ya sé cuando un
// cliente me habla, que se enfoque en otras cosas»). Le llega el correo y lo ve
// en la sección Chat del panel (services/chat-log.js).
// El Apps Script del Gmail del dueño (automatizacion/gmail-correos-ia.gs).
app.post('/admin/correos', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const nuevos = await correos.agregar(req.body && req.body.correos);
    if (nuevos.length) {
      const lista = nuevos.slice(0, 6).map(c => '«' + c.asunto + '» de ' + c.de).join('; ');
      asistente.novedad({ tipo: 'correo', texto: (nuevos.length === 1 ? 'Llegó 1 correo: ' : 'Llegaron ' + nuevos.length + ' correos: ') + lista + (nuevos.length > 6 ? '…' : '') + ' (detalle con ver_correos)' });
    }
    res.json({ ok: true, nuevos: nuevos.length });
  } catch (e) {
    console.error('[correos]', e.message);
    res.status(500).json({ error: 'No se pudo guardar' });
  }
});

// Cómo usa el dueño el panel (services/uso-panel.js): lo manda admin.html.
const usoPanel = usoPanel_.servicio({ load: persist.load, save: persist.save });
app.post('/admin/uso-panel', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json(await usoPanel.guardar(req.body && req.body.dispositivo, req.body && req.body.dias, req.body && req.body.nombres)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

// El «Dashboard de envíos» de Starken para la IA DEUS (services/envios-starken.js):
// lo manda envios-starken.html, que abre el marcador DEUS → Starken tocado en
// starken.cl/historial. Solo N° OF, emisión, cliente, estado, monto y alerta.
const enviosStarken = enviosStarken_.servicio({ load: persist.load, save: persist.save });
// El chat de la tienda le cuenta al cliente dónde va su pedido (12-dic-2026),
// buscado por su N° de seguimiento o por su N° de pedido + correo
// (services/envio-cliente.js). Al bot le llega solo estado, llegada y link.
chatRoutes.consultarEnvio = historial => envioCliente_.bloque(envioCliente_.consultar(historial, {
  filas: enviosStarken.filasEnMemoria(), tickets: metrics.obtenerTickets(), pedidos
}));
app.post('/admin/envios-starken', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  const b = req.body || {}, solo = b.solo && typeof b.solo === 'object' ? b.solo : null;
  try {
    // El script del Chrome del dueño no pudo leer el Historial: queda el motivo en /admin/metricas/envios.
    if (solo && Array.isArray(b.filas) && !b.filas.length) return res.json(await enviosStarken.anotarLectura(solo, null));
    const r = await enviosStarken.guardar(b.filas, { haceMin: b.haceMin });
    if (solo) await enviosStarken.anotarLectura(solo, r);
    res.json(r);
  } catch (e) {
    if (!(e instanceof enviosStarken_.ErrorEnvios)) console.error('[envios-starken]', e.message);
    res.status(e instanceof enviosStarken_.ErrorEnvios ? 400 : 500).json({ error: e instanceof enviosStarken_.ErrorEnvios ? e.message : 'No se pudieron guardar los envíos.' });
  }
});
// La sección «🚛 Envíos» del panel: todos los guardados (los del dashboard y
// los de las etiquetas), no solo el último mes que muestra Starken (19-dic-2026).
app.get('/admin/envios-starken', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.set('Cache-Control', 'no-store'); res.json(await enviosStarken.listado()); }
  catch (e) { console.error('[envios-starken]', e.message); res.status(500).json({ error: 'No se pudieron leer los envíos.' }); }
});

// Los N° de seguimiento de TODOS los envíos de Starken (services/etiquetas-starken.js):
// el script de su Gmail (automatizacion/gmail-etiquetas-starken.gs) manda cada
// correo «Solicitud creada» con su PDF de etiquetas; Claude lee cada etiqueta y
// el envío queda junto a los del dashboard (sale en Pedidos y en la IA DEUS).
const etiquetasStarken = etiquetasStarken_.crearLector({
  load: persist.load, save: persist.save,
  crear: params => asistente_.crearMensaje(params),
  modelo: process.env.ETIQUETAS_MODELO || asistente_.MODELO,
  agregarFilas: async filas => {
    const r = await enviosStarken.agregarEtiquetas(filas);
    // Envío nuevo de contado → su correo con el N° de seguimiento (services/aviso-seguimiento.js).
    if (avisoSeguimiento) avisoSeguimiento.revisar().catch(e => console.error('[aviso-seguimiento]', e.message));
    return r;
  },
  novedad: n => asistente.novedad(n)
});

// El correo al comprador con su N° de seguimiento de Starken, solo (pedido del
// dueño, 15-dic-2026): envíos nuevos de contado que calzan con UN pedido pagado.
// Queda como si se hubiera tocado «Avisar al cliente».
const avisoSeguimiento = avisoSeguimiento_.crear({
  load: persist.load, save: persist.save,
  filas: () => enviosStarken.filasEnMemoria(),
  pedidos: () => pedidos,
  ventas: () => metrics.ventasDesde(pedidosPanel.ventasDesdeParaCruzar(pedidos, 60)),
  enviar: (p, f) => enviarEnvioDespachado({ email: p.customer.email, name: p.customer.name, tracking: f.of, carrier: 'Starken', color: p.color }),
  marcar: (p, f) => {
    p.envio = { numero: f.of, empresa: 'Starken', fecha: new Date().toISOString(), solo: true };
    p.status = 'enviado';
    guardarPedidos();
  },
  novedad: n => asistente.novedad(n),
  enHorario: t => ruleta_.enHorarioCorreos(t)
});
// El correo que pide la reseña, solo cuando Starken dice que la banda ya llegó (services/pedir-resena.js,
// 27-dic-2026). La que manda el comprador queda por aprobar en el panel.
const pedirResena = pedirResena_.crear({
  load: persist.load, save: persist.save,
  filas: () => enviosStarken.filasEnMemoria(),
  pedidos: () => pedidos,
  ventas: () => metrics.ventasDesde(pedidosPanel.ventasDesdeParaCruzar(pedidos, 250)),
  enviar: enviarPedirResena,
  bajas: () => ruleta_.servicio().bajas(),
  espera: correo => esperaGmailPara(correo),
  enHorario: t => ruleta_.enHorarioCorreos(t),
  guardarResena: d => resenas.crear(d, { porAprobar: true }),
  borrarResena: id => resenas.borrar(id),
  siguePorAprobar: id => resenas.siguePorAprobar(id),
  compras: () => metrics.comprasConCorreo(), // compradores antiguos y los de Webpay y Flow, de todas las pasarelas (30-dic-2026)
  pasarela: () => require('./services/pedidos-pasarela').registro().todos() // la comuna y el color de los de Flow de los últimos 10 días
});
app.use(require('./routes/resena')({
  pedir: pedirResena,
  alLlegar: (r, foto) => {
    enviarResena({ name: r.autor + (r.comuna ? ' · ' + r.comuna : ''), rating: r.estrellas, comment: r.texto, photos: foto ? [{ filename: 'resena.jpg', base64: foto }] : [], enPanel: true })
      .catch(e => console.error('[resena] email:', e.message));
    asistente.novedad({ tipo: 'resena', texto: 'Un comprador mandó su reseña de ' + r.estrellas + ' estrellas' + (r.foto ? ' con foto' : '') + ': «' + r.texto.slice(0, 160) + '». Está en Reseñas del panel, por aprobar.' });
  }
}));
// Los envíos que el dueño acaba de pagar en starken.cl (services/starken-pagados.js):
// los manda el script de Tampermonkey de su navegador (deus-starken.user.js)
// al terminar el pago. Quedan de contado y cada comprador recibe su N° solo.
const starkenPagados = starkenPagados_.servicio({ load: persist.load, save: persist.save });
app.post('/admin/starken/pagados', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const filas = starkenPagados_.filasDePagados(req.body && req.body.envios, enviosStarken_.hoyChile(Date.now()));
    if (!filas.length) return res.status(400).json({ error: 'No venían envíos pagados con su N° y su destinatario.' });
    const r = await enviosStarken.agregarEtiquetas(filas);
    const a = await avisoSeguimiento.revisar();
    const mios = new Set(filas.map(f => f.of));
    const enviados = (a.ofs || []).filter(of => mios.has(of));
    const dudosos = (a.ofsDudosos || []).filter(of => mios.has(of));
    await starkenPagados.anotar({ recibidos: filas.length, enviados: enviados.length, dudosos: dudosos.length, motivo: a.motivo });
    res.json({ ok: true, recibidos: filas.length, nuevos: r.nuevos, enviados, dudosos, motivo: a.motivo || null });
  } catch (e) {
    console.error('[starken-pagados]', e.message);
    res.status(500).json({ error: 'No se pudieron anotar los envíos pagados.' });
  }
});
app.post('/admin/starken/etiquetas', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json(await etiquetasStarken.recibir(req.body)); }
  catch (e) {
    if (!(e instanceof etiquetasStarken_.ErrorEtiquetas)) console.error('[etiquetas-starken]', e.message);
    res.status(e instanceof etiquetasStarken_.ErrorEtiquetas ? 400 : 500).json({ error: e instanceof etiquetasStarken_.ErrorEtiquetas ? e.message : 'No se pudo guardar el PDF.' });
  }
});

// IVA estimado por mes para la IA (services/impuestos.js). Pide 400 días a
// Meta, así que se recalcula como mucho cada 6 horas.
let impuestosCache = { t: 0, v: null };
async function impuestosParaIA() {
  if (impuestosCache.v && Date.now() - impuestosCache.t < 6 * 3600000) return impuestosCache.v;
  const d = await utilidadDiaria('meses');
  const v = impuestos_.armar(utilidad_.agruparPorMes(d.filas, await devoluciones_.servicio().porMes()));
  impuestosCache = { t: Date.now(), v };
  return v;
}

const asistente = asistente_.crearAsistente({
  load: persist.load,
  save: persist.save,
  juntarDatos: async () => {
    const conTope = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
    const [d, chats, uso, impuestos, ultimoCorreo] = await Promise.all([
      datosTienda(),
      chatLog.listar(200).catch(() => []),
      usoPanel.resumen().catch(() => null),
      conTope(impuestosParaIA().catch(e => { console.error('[asistente] impuestos:', e.message); return null; }), 20000),
      correos.ultimaLlegada().catch(() => null)
    ]);
    const pedidosRecientes = pedidosPanel.armar(pedidos, metrics.ventasDesde(pedidosPanel.ventasDesdeParaCruzar(pedidos)), 15, enviosStarken.filasEnMemoria());
    // Pedido #219: por qué se cae cada pago y cuántos dejaron su correo en el
    // checkout (solo cuentas: la lista con correos queda en el panel).
    const [pagosPerdidos, correosCo] = await Promise.all([
      motivos_.registro().resumen({ dias: 7 }).catch(() => null),
      correosCheckout_.registro().resumen({ dias: 7, compradores: metrics.obtenerTickets().map(t => t.email).filter(Boolean), lista: 0 }).catch(() => null)
    ]);
    const correosDelCheckout = correosCo ? { dias: correosCo.dias, dejaron: correosCo.dejaron, compraron: correosCo.compraron, sinComprar: correosCo.sinComprar } : null;
    return asistente_.armarDatos({ resumen: d.resumen, campañas: d.campañas, pedidos: pedidosRecientes, chats, usoPanel: uso, impuestos, actividad: actividad.resumen(), ultimoCorreo, seguridad: seguridad.resumen(), pagosPerdidos, correosDelCheckout, coherencia: await coherencia().catch(() => null) });
  },
  leerCorreos: n => correos.recientes(n),
  // Cómo van los correos que manda la tienda (Resend), sin correos de clientes.
  estadoCorreos: async () => ({ ...(await saludCorreos()), tandasDeLaRuleta: await tandasCorreos(), estancados: await vigiaCorreos.estado() }),
  // Un pedido puntual cuando el dueño pregunta por un cliente: solo lo que calza.
  buscarPedidos: async texto => buscarPedido_.buscar(pedidos, texto, { ventasDesde: metrics.ventasDesde, envios: enviosStarken.filasEnMemoria() }),
  // Su Dashboard de envíos de Starken: estado y días de atraso de un envío.
  buscarEnvios: texto => enviosStarken.buscar(texto),
  resumenEnvios: async () => ({ ...(await enviosStarken.resumen()), lecturaDeEtiquetas: await etiquetasStarken.estado().catch(() => null) }),
  // Las ideas de anuncios con imágenes de Higgsfield (más abajo, ideasAnuncios).
  ideasAnuncios: () => ideasAnuncios.paraLaIA(),
  // La proyección de las ventas de hoy (tarjeta «📈 Proyección de hoy», 23-dic-2026).
  proyeccion: () => proyeccionDeHoy(),
  // Las pruebas de la ruleta que se ajustan solas (tarjeta «🎯 La ruleta aprende», 23-dic-2026).
  pruebasRuleta: () => pruebasRuleta.resumen(),
  embudoCorreos: () => embudoCorreos(),
  correosATodos: () => correosATodos({ textos: 30 }),
  correosAprenden: () => pruebasRuleta.resumen('correos'),
  tiendaAprende: () => tiendaAprende(),
  // Todo junto: fichas por persona y la bitácora con números (28-dic-2026).
  sistemaAprende: async () => sistemaAprende_.paraLaIA(await sistemaAprende()),
  coherencia: () => coherencia(),
  // Las de la tarea (Higgsfield) o las fotos de sus anuncios en Meta, que baja
  // el servidor (distintas cada hora en «meta_otras»).
  verImagenes: (cuales, cantidad) => /^meta_/.test(cuales)
    ? ideasAnuncios_.fotosMetaParaVer({ cuales, cantidad, biblioteca: () => metaAds.bibliotecaConResultados(), bajar: h => metaAds.imagenBiblioteca(h), vuelta: Math.floor(Date.now() / 3600000) })
    : ideasAnuncios.imagenesParaVer(cuales, cantidad),
  pedirImagenes: cuerpo => ideasAnuncios.pedirImagenes(cuerpo),
  ejecutarAccion: async a => {
    if (a.tipo === 'pausar_campana') return metaAds.setStatus(a.campanaId, 'PAUSED');
    if (a.tipo === 'activar_campana') return metaAds.setStatus(a.campanaId, 'ACTIVE');
    if (a.tipo === 'cambiar_presupuesto') return metaAds.updateBudget(a.campanaId, { dailyBudget: a.presupuestoDiario });
    // Queda guardado en la base (services/stock.js): no se pierde con un deploy.
    if (a.tipo === 'ajustar_stock') return fijarStock(a.unidades);
    if (a.tipo === 'stock_sin_contar') return marcarSinContar();
    // Venta fuera de la web: lo mismo que «Agregar venta» del panel (/admin/venta).
    if (a.tipo === 'cargar_venta') {
      const orden = String(a.orden || '').trim();
      if (!orden) throw new Error('falta la orden de la venta');
      if (metrics.ventaYaRegistrada(orden)) throw new Error('esa venta ya estaba cargada (orden ' + orden + ')');
      const ml = a.canal === 'Mercado Libre';
      metrics.registrarVenta({
        monto: a.monto, fecha: a.fecha + 'T12:00:00-03:00', metodo: a.canal, nombre: '', orden, email: '',
        unidades: a.unidades, bruto: ml, manual: true
      });
      console.log('[asistente] venta cargada por la IA:', orden, a.monto, a.canal);
      return { orden };
    }
    if (a.tipo === 'quitar_venta') {
      const q = metrics.quitarVentaManual(a.orden);
      if (!q) throw new Error('ya no está esa venta cargada a mano');
      return { orden: q.orden };
    }
    if (a.tipo === 'anotar_devolucion') {
      const d = await devoluciones_.servicio().agregar({ fecha: a.fecha, monto: a.monto, nota: a.nota, bandas: a.bandas });
      console.log('[asistente] devolución anotada por la IA:', d.fecha, d.monto);
      return { id: d.id };
    }
    if (a.tipo === 'quitar_devolucion') {
      const q = await devoluciones_.servicio().quitar(a.id);
      if (!q) throw new Error('ya no está esa devolución');
      return { id: a.id };
    }
    // Defensa (services/seguridad.js): nunca bloquea al dueño ni una conexión compartida.
    if (a.tipo === 'bloquear_ip') return seguridad.bloquear(a.conexion, a.horas, a.motivo, 'ia');
    if (a.tipo === 'desbloquear_ip') return seguridad.desbloquear(a.conexion, 'ia');
    throw new Error('Acción desconocida');
  },
  avisar: aviso => avisosPush.enviar(aviso)
});
// Lo que la vigilancia de seguridad considera digno de aviso llega a la IA como
// novedad (las urgentes la despiertan al tiro).
seguridad.alAlerta(n => asistente.novedad(n));
// Un correo de venta que no salió (ni reintentando): aviso al celular del dueño
// y novedad para la IA. El correo queda en cola y se reintenta solo.
alFallarVenta(info => {
  const quien = info.alDueno ? 'Un aviso de venta para ti' : 'Un correo de compra para un cliente';
  avisosPush.enviar({
    tipo: 'correo', tag: 'deus-correo-falla',
    title: '⚠️ ' + quien + ' no salió',
    body: 'Resend respondió: ' + info.motivo + '. Queda en cola y se reintenta solo cada 10 minutos. Los datos de la venta están en el panel.'
  }).catch(e => console.error('[push] correo:', e.message));
  asistente.novedad({ tipo: 'correos', alta: true, texto: quien + ' no salió por Resend (' + info.status + ': ' + info.motivo + '). Quedó en cola (' + info.pendientes + ' pendientes) y se reintenta solo cada 10 minutos. Si se repite, revisar el estado en resend.com.' })
    .catch(e => console.error('[asistente] correo:', e.message));
});
// Vigía de correos (services/vigia-correos.js, pedido del dueño 5-dic-2026):
// cuando los correos se estancan (tandas de la ruleta esperando a Gmail,
// rechazos o cuota de Resend, Gmail reteniendo, ventas en cola) le deja a la IA
// una novedad urgente y ella le avisa al dueño; cuando se destraban, otra.
function tandasCorreos() {
  const r = recordatorios ? recordatorios.estado() : null;
  const fresca = r && r.vuelta && Date.now() - Date.parse(r.vuelta) < 30 * 60 * 1000 && r.motivo !== 'fuera de horario';
  return rescate_.rescate().estado().then(e => ({ recordatoriosEsperan: fresca ? (r.esperan || 0) : null, rescateEsperan: (e && e.esperanTurno) || 0 }));
}
const vigiaCorreos = vigiaCorreos_.crearVigia({
  load: persist.load, save: persist.save,
  leer: async () => ({ resumen: await require('./services/cupo-correos').servicio().resumen(), ...(await tandasCorreos()) }),
  novedad: n => asistente.novedad(n)
});
// Freno por Gmail (services/cupo-correos.js): el dueño se entera cuando se pone y cuando se suelta.
alFrenoGmail(f => {
  const g = f.gmail || {};
  const texto = f.activo
    ? 'Gmail está reteniendo los correos de la tienda (' + g.sinEntregar + ' de los últimos ' + g.total + ' sin entregar). Pausé los recordatorios, el rescate y el carrito abandonado a Gmail para no empeorarlo y que pasen los de las ventas. Se reanudan solos cuando Gmail vuelva a entregar.'
    : 'Gmail volvió a entregar los correos de la tienda: el carrito abandonado a Gmail sale otra vez, y los recordatorios y el rescate a Gmail vuelven de a poco (como mucho 50 por hora los dos primeros días; desde el tercero sin tope).';
  avisosPush.enviar({ tipo: 'correo', tag: 'deus-freno-gmail', title: f.activo ? '⏸️ Marketing a Gmail en pausa' : '▶️ Marketing a Gmail reanudado', body: texto })
    .catch(e => console.error('[push] freno:', e.message));
  asistente.novedad({ tipo: 'correos', alta: !!f.activo, texto }).catch(e => console.error('[asistente] freno:', e.message));
});

function errorAsistente(res, e) {
  if (e instanceof asistente_.ErrorAsistente) return res.status(e.status).json({ error: e.message });
  console.error('[asistente]', e.message);
  res.status(500).json({ error: 'No se pudo. Prueba de nuevo.' });
}

// 🛡️ Seguridad en el panel de la IA: el resumen y el botón «Desbloquear».
app.get('/admin/asistente/seguridad', (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json(seguridad.resumen());
});
app.post('/admin/asistente/seguridad/desbloquear', (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    seguridad.desbloquear(String((req.body && req.body.conexion) || ''), 'dueño');
    res.json(seguridad.resumen());
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get('/admin/asistente', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.estado(req.query.v)); } catch (e) { errorAsistente(res, e); }
});

app.post('/admin/asistente/mensaje', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.mensaje(req.body && req.body.texto, req.body && req.body.imagenes)); } catch (e) { errorAsistente(res, e); }
});
// Una imagen que el dueño le mandó a la IA, para verla en el chat del panel.
app.get('/admin/asistente/imagen/:id', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const img = await asistente.imagen(req.params.id);
    if (!img) return res.status(404).json({ error: 'Esa imagen ya no está guardada.' });
    res.set('Cache-Control', 'private, max-age=604800, immutable');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(img.tipo).send(Buffer.from(img.datos, 'base64'));
  } catch (e) { errorAsistente(res, e); }
});

app.post('/admin/asistente/accion', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.decidirAccion(req.body && req.body.id, req.body && req.body.decision)); } catch (e) { errorAsistente(res, e); }
});

app.post('/admin/asistente/valorar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.valorar(req.body && req.body.id, req.body && req.body.valor)); } catch (e) { errorAsistente(res, e); }
});

app.post('/admin/asistente/memoria/borrar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.borrarMemoria(req.body && req.body.id)); } catch (e) { errorAsistente(res, e); }
});

// ── Devoluciones pagadas a clientes (se restan en la utilidad por mes) ──
// Las de la cartola de Falabella vienen de services/datos/devoluciones-*.json
// (solo fecha y monto); las cargadas a mano se guardan acá. Ver
// services/devoluciones.js. Misma clave del panel.
app.get('/admin/devoluciones', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const dv = devoluciones_.servicio();
    res.json({ devoluciones: await dv.lista(), mesesRevisados: dv.mesesRevisados() });
  } catch (e) {
    console.error('[admin/devoluciones]', e.message);
    res.status(500).json({ error: 'No se pudieron leer las devoluciones.' });
  }
});

app.post('/admin/devolucion', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const { fecha, monto, nota, bandas } = req.body || {};
    const d = await devoluciones_.servicio().agregar({ fecha, monto, nota, bandas });
    console.log('[admin/devolucion] devolución cargada a mano:', d.fecha, d.monto, 'bandas que volvieron:', d.bandas);
    res.json({ ok: true, devolucion: { id: d.id, fecha: d.fecha, monto: d.monto, nota: d.nota, bandas: d.bandas } });
  } catch (e) {
    if (e.deUsuario) return res.status(400).json({ error: e.message });
    console.error('[admin/devolucion]', e.message);
    res.status(500).json({ error: 'No se pudo guardar la devolución.' });
  }
});

app.post('/admin/devolucion/quitar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const q = await devoluciones_.servicio().quitar(req.body && req.body.id);
    if (!q) return res.status(404).json({ error: 'No hay una devolución cargada a mano con ese id.' });
    console.log('[admin/devolucion/quitar] devolución cargada a mano quitada:', q.fecha, q.monto);
    res.json({ ok: true, quitada: { fecha: q.fecha, monto: q.monto } });
  } catch (e) {
    console.error('[admin/devolucion/quitar]', e.message);
    res.status(500).json({ error: 'No se pudo quitar la devolución.' });
  }
});

// ── Publicidad de Mercado Libre por mes (services/publicidad-ml.js) ──
// El dueño anota la inversión del mes y las ventas atribuidas y otras que
// muestra ML; la utilidad resta esa inversión en vez del porcentaje fijo.
app.post('/admin/publicidad-ml', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const { mes, inversion, atribuidas, otras, sumarIva } = req.body || {};
    const r = await publicidadML_.servicio().guardar({ mes, inversion, atribuidas, otras, sumarIva });
    console.log('[admin/publicidad-ml] publicidad de ML anotada:', r.mes, r.inversion);
    res.json({ ok: true, publicidad: r });
  } catch (e) {
    if (e.deUsuario) return res.status(400).json({ error: e.message });
    console.error('[admin/publicidad-ml]', e.message);
    res.status(500).json({ error: 'No se pudo guardar la publicidad de ML.' });
  }
});

app.post('/admin/publicidad-ml/quitar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const q = await publicidadML_.servicio().quitar(req.body && req.body.mes);
    if (!q) return res.status(404).json({ error: 'Ese mes no tiene publicidad de ML anotada.' });
    console.log('[admin/publicidad-ml/quitar] quitada la de', q.mes);
    res.json({ ok: true });
  } catch (e) {
    console.error('[admin/publicidad-ml/quitar]', e.message);
    res.status(500).json({ error: 'No se pudo quitar la publicidad de ML.' });
  }
});

// ── Métricas de SOLO LECTURA (METRICAS_KEY) ──────────────────────────────
// Para analizar la conversión sin la clave admin (ver services/metricas-lectura.js):
// solo GET y solo números, nunca nombres, correos ni direcciones. La clave va en
// la cabecera X-Metricas-Key y no en la URL, para que no quede en los logs ni en
// el historial del navegador. Los intentos fallidos suman al mismo bloqueo por
// IP que la clave admin. Sin METRICAS_KEY configurada, las rutas no existen (404).
//   curl -H "X-Metricas-Key: $DEUS_METRICAS_KEY" https://deusbrand.cl/admin/metricas
function claveMetricasOk(req, res) {
  const real = (process.env.METRICAS_KEY || '').trim();
  if (!real) { res.status(404).json({ error: 'No disponible' }); return false; }
  const ip = ipDeLaPeticion(req), ahora = Date.now(), reg = intentosAdmin.get(ip);
  if (reg && reg.n >= MAX_INTENTOS_ADMIN && ahora - reg.desde < BLOQUEO_ADMIN_MS) {
    res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    return false;
  }
  // La clave llega en X-Metricas-Key o como "Authorization: Bearer <clave>"
  // (el formato por defecto de los secretos de red del entorno de Claude).
  const bearer = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  // También METRICAS_KEY: así quedó escrito el secreto de red del entorno.
  // Se toleran espacios y un "Bearer " delante, por cómo se guarde el secreto.
  const limpia = v => String(v || '').trim().replace(/^Bearer\s+/i, '').trim();
  const enviada = limpia(req.get('x-metricas-key') || req.get('metricas_key') || req.get('metricas-key') || (bearer ? bearer[1] : ''));
  if (!metricasLectura.claveValida(enviada, real)) {
    if (!reg || ahora - reg.desde > BLOQUEO_ADMIN_MS) intentosAdmin.set(ip, { desde: ahora, n: 1 });
    else reg.n += 1;
    if (enviada) seguridad.claveMala(req);
    res.status(403).json({ error: 'Clave incorrecta' });
    return false;
  }
  res.set('Cache-Control', 'no-store');
  return true;
}

// Todo lo del panel que sirve para la conversión: visitas, embudo, checkout,
// conducta, canales, ventas por día/hora/método, stock y pedidos por color/comuna.
app.get('/admin/metricas', (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.json(metricasLectura.armar(metrics.snapshot(), pedidos, getStock()));
});

// Por qué se cae cada pago (pedido #219), ?dias=7|14|30, y cuántos dejaron su
// correo en el checkout. Solo cuentas: sin órdenes, correos ni nombres.
app.get('/admin/metricas/pagos', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  const dias = [7, 14, 30].includes(Number(req.query.dias)) ? Number(req.query.dias) : 7;
  try {
    const [pagos, correos] = await Promise.all([
      motivos_.registro().resumen({ dias }),
      correosCheckout_.registro().resumen({ dias, compradores: metrics.obtenerTickets().map(t => t.email).filter(Boolean), lista: 0 })
    ]);
    const { ultimosSinComprar, ...soloCuentas } = correos;
    res.json({ pagosPerdidos: pagos, correosDelCheckout: soloCuentas });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Utilidad día por día: ?dias=7|14|30|iva (igual que en el panel).
// El panel (solo lectura): cómo lo usa el dueño en cada aparato (secciones,
// clics y scroll) y los pedidos de diseño que la IA DEUS le deja a Claude Code.
// Claude Code lo lee antes de tocar admin.html (ver CLAUDE.md).
app.get('/admin/metricas/panel', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    res.json({
      nota: 'Cómo usa el dueño el panel (admin.html), últimos 14 días por aparato, y lo que la IA DEUS pide cambiar en su diseño. Solo cuentas: sin textos ni datos de clientes.',
      uso: await usoPanel.resumen(),
      pedidosDeLaIA: await asistente.pedidosDiseno()
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Qué mensajes de la IA DEUS califica mejor el dueño, por tipo y por modelo
// (6-dic-2026): para elegir el modelo que gasta menos sin perder calidad.
// Solo cuentas, sin textos.
app.get('/admin/metricas/ia-deus', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try { res.json(await asistente.calificaciones()); } catch (e) { res.status(500).json({ error: e.message }); }
});

// Lo que la IA DEUS pide cambiar en la tienda (checkout, ruleta, correos,
// envíos) para vender más con buen margen. Claude Code lo lee antes de tocar
// index.html (ver CLAUDE.md). Solo lectura, sin datos de clientes.
app.get('/admin/metricas/pedidos-web', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  try {
    res.json({
      nota: 'Pedidos de cambios en la tienda que deja la IA DEUS, con el dato que los respalda y qué número deberían mover. El dueño decide cuándo se hacen; al hacer uno, la entrada de cambios.json dice qué pedido resolvió (por su título).',
      ...(await asistente.pedidosWeb())
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Seguridad (solo lectura, sin IPs): lo mismo que ve la IA.
app.get('/admin/metricas/seguridad', (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json(seguridad.resumen());
});

// Correos (solo lectura, sin correos de clientes): cuántos salieron, cómo le
// fue a cada correo de venta, la cola de reintentos y el dominio en Resend.
app.get('/admin/metricas/correos', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await saludCorreos()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Cómo va la lectura de las etiquetas de Starken (solo cantidades, sin nombres
// ni N°): cuántas tandas leyó, cuántas esperan, el último error y cuántos
// pedidos pagados quedaron con su N° de seguimiento.
app.get('/admin/metricas/envios', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try {
    const filas = enviosStarken.filasEnMemoria();
    const recientes = pedidosPanel.armar(pedidos, metrics.ventasDesde(pedidosPanel.ventasDesdeParaCruzar(pedidos, 60)), 60, filas);
    const pagados = recientes.filter(p => p.pagado);
    res.json({
      lecturaDeEtiquetas: await etiquetasStarken.estado(),
      // Correos con el N° de seguimiento que salieron solos (solo cuentas).
      avisoSeguimiento: await avisoSeguimiento.estado().catch(() => null),
    pagadosEnStarken: await starkenPagados.estado().catch(() => null),
      envios: { guardados: filas.length, deEtiquetas: filas.filter(f => f.etiqueta).length, conEstadoDelDashboard: filas.filter(f => f.visto).length },
      // Cuántos hay en cada estado de los emitidos en los últimos 30 días, y cuándo se leyeron por última vez.
      estados30dias: await enviosStarken.cuentaPorEstado(30).catch(() => null),
      // Cuántos días hábiles demoran de verdad, para compararlo con lo que promete la tienda (solo cuentas).
      demoraReal: require('./services/llegada-starken').demoraReal(filas),
      // El correo que pide la reseña cuando la banda ya llegó (solo cuentas).
      pedirResena: await pedirResena.estado().catch(e => ({ error: e.message })),
      ultimos60Pedidos: { pagados: pagados.length, conNumeroStarken: pagados.filter(p => p.enStarken).length, sinEnviarNiNumero: pagados.filter(p => !p.enviado).length }
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Ideas de anuncios con imágenes de Higgsfield (services/ideas-anuncios.js):
// una tarea programada de Claude mira los anuncios de Meta 3 veces al día,
// escribe ideas y genera sus imágenes en la cuenta de Higgsfield del dueño
// (tope: 1.000 créditos por semana). Primero pregunta cuánto queda del tope y
// qué ideas ya dio; al final manda la tanda. Usa la clave de métricas porque
// esa tarea corre en el mismo entorno que la lee; esta es la única ruta con esa
// clave que escribe, y solo agrega ideas o el video del día (no toca anuncios,
// pedidos ni clientes).
// Los anuncios con gasto (últimos N días, 7 por defecto) con sus números y la
// imagen de cada uno, para que la tarea de ideas mire las fotos: desde su
// entorno no se llega a las imágenes de Meta, así que el servidor las trae.
// Solo lectura y sin datos de clientes.
app.get('/admin/metricas/creativos', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try {
    const dias = Math.min(30, Math.max(1, parseInt(req.query.dias, 10) || 7));
    const anuncios = await metaAds.anunciosConCreativo(dias);
    res.json({ dias, anuncios: anuncios.map(a => ({ ...a, imagen: a.creativo ? '/admin/metricas/creativos/' + a.creativo + '/imagen' : null })) });
  } catch (e) { errorAds(res, e); }
});
const imagenesCreativos = new Map();
app.get('/admin/metricas/creativos/:id/imagen', (req, res) => { if (claveMetricasOk(req, res)) servirImagenCreativo(req, res); });
async function servirImagenCreativo(req, res) {
  const id = String(req.params.id || '');
  if (!/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Creativo inválido' });
  try {
    let img = imagenesCreativos.get(id);
    if (!img || Date.now() - img.t > 60 * 60 * 1000) {
      img = { t: Date.now(), ...(await metaAds.imagenCreativo(id)) };
      imagenesCreativos.set(id, img);
      if (imagenesCreativos.size > 40) imagenesCreativos.delete(imagenesCreativos.keys().next().value);
    }
    res.set('Cache-Control', 'private, max-age=600');
    res.type(img.tipo).send(img.datos);
  } catch (e) { res.status(502).json({ error: e.message }); }
}
const ideasAnuncios = ideasAnuncios_.crearIdeas({ load: persist.load, save: persist.save, novedad: n => asistente.novedad(n) });
// Todas las fotos de la cuenta de Meta, de campañas activas y pasadas, con lo
// que vendió cada una (pedido del dueño, 6-dic-2026): la tarea de ideas mira
// las que más vendieron y una parte distinta del resto en cada tanda. Solo
// lectura; las imágenes las trae el servidor (desde la tarea no se llega a Meta).
app.get('/admin/metricas/imagenes-meta', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try {
    const n = Math.min(15, Math.max(1, parseInt(req.query.n, 10) || ideasAnuncios_.POR_TANDA_BIBLIOTECA));
    res.json(await ideasAnuncios.paraLaBiblioteca(await metaAds.bibliotecaConResultados(), n));
  } catch (e) { errorAds(res, e); }
});
const imagenesBiblioteca = new Map();
app.get('/admin/metricas/imagenes-meta/:hash/imagen', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  const hash = String(req.params.hash || '');
  if (!/^[0-9a-f]{32}$/.test(hash)) return res.status(400).json({ error: 'Imagen inválida' });
  try {
    let img = imagenesBiblioteca.get(hash);
    if (!img || Date.now() - img.t > 60 * 60 * 1000) {
      img = { t: Date.now(), ...(await metaAds.imagenBiblioteca(hash)) };
      imagenesBiblioteca.set(hash, img);
      if (imagenesBiblioteca.size > 30) imagenesBiblioteca.delete(imagenesBiblioteca.keys().next().value);
    }
    res.set('Cache-Control', 'private, max-age=600');
    res.type(img.tipo).send(img.datos);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/admin/metricas/ideas-anuncios', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await ideasAnuncios.paraLaTarea()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/admin/ideas-anuncios', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await ideasAnuncios.recibir(req.body)); }
  catch (e) {
    if (!(e instanceof ideasAnuncios_.ErrorIdeas)) console.error('[ideas-anuncios]', e.message);
    res.status(e instanceof ideasAnuncios_.ErrorIdeas ? 400 : 500).json({ error: e instanceof ideasAnuncios_.ErrorIdeas ? e.message : 'No se pudo guardar la tanda.' });
  }
});
// El video del día (pedido del dueño, 6-dic-2026): la tarea «Video del día DEUS»
// pregunta si toca hoy, con qué imágenes y cómo hacerlo, y baja el script que
// le monta los textos (automatizacion/video-textos.js). El video terminado
// llega por el mismo POST de las tandas, como {video: {...}}. Solo lectura.
app.get('/admin/metricas/video-del-dia', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await ideasAnuncios.paraElVideo()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/admin/metricas/video-del-dia/video-textos.js', (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript').sendFile(path.join(__dirname, 'automatizacion', 'video-textos.js'));
});
app.get('/admin/ideas-anuncios', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json(await ideasAnuncios.estado()); } catch (e) { res.status(500).json({ error: e.message }); }
});
// El dueño pide un video con una idea desde el panel («🎬 Pedir video»): sale
// en la próxima vuelta del video del día. Con la clave del panel.
app.post('/admin/ideas-anuncios/pedir-video', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const b = req.body || {};
    res.json(await ideasAnuncios.pedirImagenes({ tipo: 'video', tanda: b.tanda, idea: b.idea, descripcion: b.nota, porque: 'Lo pidió el dueño desde el panel.' }));
  } catch (e) {
    if (!(e instanceof ideasAnuncios_.ErrorIdeas)) console.error('[ideas-anuncios]', e.message);
    res.status(e instanceof ideasAnuncios_.ErrorIdeas ? 400 : 500).json({ error: e instanceof ideasAnuncios_.ErrorIdeas ? e.message : 'No se pudo pedir el video.' });
  }
});
// El dueño pide imágenes desde el panel («🖼 Pedir imágenes», 6-dic-2026): las
// hace la próxima tanda de la tarea de Claude Code (va por su plan), sin pasar
// por la IA DEUS. Con la clave del panel.
app.post('/admin/ideas-anuncios/pedir-imagenes', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try {
    const b = req.body || {};
    res.json(await ideasAnuncios.pedirImagenes(b.cancelar ? { cancelar: b.cancelar } : { descripcion: b.descripcion, posicion: b.posicion, formato: b.formato, cantidad: b.cantidad, porque: 'Lo pidió el dueño desde el panel.' }));
  } catch (e) {
    if (!(e instanceof ideasAnuncios_.ErrorIdeas)) console.error('[ideas-anuncios]', e.message);
    res.status(e instanceof ideasAnuncios_.ErrorIdeas ? 400 : 500).json({ error: e instanceof ideasAnuncios_.ErrorIdeas ? e.message : 'No se pudieron pedir las imágenes.' });
  }
});
// El dueño califica las imágenes (estrellas + me gusta / no me gusta, estilo
// Tinder) desde el panel o el chat de la IA. Con la clave del panel, no con la
// de métricas: la tarea programada solo lee estas calificaciones.
app.post('/admin/ideas-anuncios/calificar', async (req, res) => {
  if (!clavePanelOk(req, res)) return;
  try { res.json(await ideasAnuncios.calificar(req.body)); }
  catch (e) {
    if (!(e instanceof ideasAnuncios_.ErrorIdeas)) console.error('[ideas-anuncios]', e.message);
    res.status(e instanceof ideasAnuncios_.ErrorIdeas ? 400 : 500).json({ error: e instanceof ideasAnuncios_.ErrorIdeas ? e.message : 'No se pudo guardar la calificación.' });
  }
});

// La proyección de ventas del día (solo lectura, sin datos de clientes).
// Las pruebas de la ruleta que se ajustan solas: cada versión con sus correos, ventas, reparto y
// cuál va ganando (solo cuentas).
app.get('/admin/metricas/ruleta-pruebas', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await pruebasRuleta.resumen()); }
  catch (e) { res.status(500).json({ error: 'No se pudieron leer las pruebas de la ruleta: ' + e.message }); }
});
// Los correos aprenden (25-dic-2026): cada correo de la ruleta con sus ganchos, enviados, clics,
// ventas, reparto y cuál va ganando (solo cuentas; services/correos-ganchos.js).
app.get('/admin/metricas/correos-aprenden', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await pruebasRuleta.resumen('correos')); }
  catch (e) { res.status(500).json({ error: 'No se pudieron leer las pruebas de los correos: ' + e.message }); }
});

// La tienda aprende (26-dic-2026): las pruebas de la página y del checkout, que deciden con ventas
// (solo cuentas; services/ruleta-pruebas.js, familia «tienda»).
// Correos a todos (30-dic-2026): solo cuentas, sin correos ni lo que escribieron.
app.get('/admin/metricas/correos-todos', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await correosATodos()); }
  catch (e) { res.status(500).json({ error: 'No se pudo leer: ' + e.message }); }
});
app.get('/admin/metricas/embudo-correos', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await embudoCorreos()); }
  catch (e) { res.status(500).json({ error: 'No se pudo armar el embudo: ' + e.message }); }
});
app.get('/admin/metricas/sistema-aprende', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await sistemaAprende()); }
  catch (e) { res.status(500).json({ error: 'No se pudo armar el análisis: ' + e.message }); }
});
app.get('/admin/metricas/coherencia', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await coherencia()); }
  catch (e) { res.status(500).json({ error: 'No se pudo revisar la coherencia: ' + e.message }); }
});
app.get('/admin/metricas/tienda-aprende', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await tiendaAprende()); }
  catch (e) { res.status(500).json({ error: 'No se pudieron leer las pruebas de la tienda: ' + e.message }); }
});

app.get('/admin/metricas/proyeccion', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try { res.json(await proyeccionDeHoy()); }
  catch (e) { res.status(500).json({ error: 'No se pudo calcular la proyección: ' + e.message }); }
});

app.get('/admin/metricas/utilidad', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try {
    res.json(await conDevolucionesDelDia(await utilidadDiaria(req.query.dias)));
  } catch (e) {
    errorAds(res, e);
  }
});

// Campañas de Meta con sus números de los últimos 7 días (solo lectura).
app.get('/admin/metricas/anuncios', async (req, res) => {
  if (!claveMetricasOk(req, res)) return;
  try {
    const campañas = await metaAds.listCampaigns();
    const conInsights = await Promise.all(campañas.map(async c => ({
      ...c,
      insights: await metaAds.getInsights(c.id).catch(() => null)
    })));
    res.json({ campaigns: conInsights });
  } catch (e) {
    errorAds(res, e);
  }
});

app.post('/admin/ads/status', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const { id, status } = req.body || {};
    if (!id) return res.status(400).json({ error: 'Falta id' });
    await metaAds.setStatus(id, status);
    res.json({ ok: true });
  } catch (e) {
    errorAds(res, e);
  }
});

app.post('/admin/ads/budget', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const { id, dailyBudget } = req.body || {};
    if (!id) return res.status(400).json({ error: 'Falta id' });
    await metaAds.updateBudget(id, { dailyBudget });
    res.json({ ok: true });
  } catch (e) {
    errorAds(res, e);
  }
});

app.post('/admin/ads/duplicate', async (req, res) => {
  if (!claveAdsOk(req, res)) return;
  try {
    const { campaignId, name, dailyBudget } = req.body || {};
    if (!campaignId) return res.status(400).json({ error: 'Falta campaignId' });
    const copia = await metaAds.duplicateCampaign(campaignId, { name, dailyBudget });
    res.json({ ok: true, id: copia.id });
  } catch (e) {
    errorAds(res, e);
  }
});

// ── Aviso de envío al cliente ──
// Lo dispara el Google Apps Script del Gmail del dueño cuando llega el correo
// de ChileExpress/Starken con el n° de seguimiento. El script extrae el correo
// del cliente (que viene en ese correo oficial) y el tracking, y hace POST aquí.
// Se envía al correo EXACTO de la transportadora → cliente correcto garantizado.
// Protegido con STOCK_KEY. Dedupe por (correo+tracking) mientras viva el proceso;
// el dedupe real lo hace la etiqueta "procesado" del Apps Script.
const enviosNotificados = new Set();
app.post('/envio/despachado', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if (((req.body && req.body.clave) || req.query.clave || '') !== clave) {
    return res.status(403).json({ error: 'Clave incorrecta' });
  }
  const email = (req.body?.email || '').toString().trim();
  const tracking = (req.body?.tracking || '').toString().trim();
  const carrier = (req.body?.carrier || '').toString().trim();
  const name = (req.body?.name || '').toString().trim();

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Correo del cliente inválido' });
  }
  if (!tracking) return res.status(400).json({ error: 'Falta el n° de seguimiento' });

  const dedupeKey = (email + '|' + tracking).toLowerCase();
  if (enviosNotificados.has(dedupeKey)) {
    return res.json({ ok: true, duplicado: true });
  }
  enviosNotificados.add(dedupeKey);

  // El pedido de ese cliente (el más nuevo pagado que falta enviar): enriquece
  // el aviso con nombre/color/transportadora y le deja anotado el N° de
  // seguimiento, para que el panel y la IA DEUS lo encuentren después (pedido
  // del dueño, 4-dic-2026). Se anota aunque el correo falle: el envío existe.
  const pedido = buscarPedido_.pedidoParaEnvio(pedidos, email, metrics.ventasDesde(Date.now() - 60 * 86400000));
  if (pedido) {
    pedido.envio = { numero: tracking, empresa: carrier || pedido.shipping?.carrier || '', fecha: new Date().toISOString() };
    guardarPedidos();
  }

  try {
    const ok = await enviarEnvioDespachado({
      email,
      name: name || pedido?.customer?.name,
      tracking,
      carrier: carrier || pedido?.shipping?.carrier,
      color: pedido?.color
    });
    if (!ok) {
      // No se pudo enviar (p. ej. correo caído): no lo damos por procesado
      // para que el Apps Script reintente en su próxima pasada.
      enviosNotificados.delete(dedupeKey);
      return res.status(502).json({ ok: false, error: 'No se pudo enviar el aviso, reintentar' });
    }
    if (pedido) { pedido.status = 'enviado'; guardarPedidos(); }
    res.json({ ok: true, cliente: email, tracking, encontrado_en_pedidos: !!pedido });
  } catch (e) {
    enviosNotificados.delete(dedupeKey); // permite reintentar si falló
    console.error('[envio] Error avisando al cliente:', e.message);
    res.status(500).json({ error: 'No se pudo avisar al cliente' });
  }
});

// Stock restante (para el contador de unidades en la web). Devuelve además el
// precio, el ancla tachada y el % del sello: el sitio los pinta desde acá en
// vez de decidirlo con el reloj del visitante, que puede estar mal y le
// mostraría un precio distinto del que se le va a cobrar. El backend manda.
app.get('/stock', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  const p = precios();
  res.json({ remaining: getStock(), precio: p.precio, ancla: p.ancla, off: p.off, correas: CORREAS_PRICE });
});

// Ajuste manual del stock, protegido con la clave STOCK_KEY de Render.
// Uso: /stock/ajustar?unidades=12&clave=MICLAVE
app.get('/stock/ajustar', (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).send('No disponible');
  if ((req.query.clave || '') !== clave) return res.status(403).send('Clave incorrecta');
  const n = parseInt(req.query.unidades, 10);
  if (isNaN(n) || n < 0) return res.status(400).send('unidades debe ser un número >= 0');
  res.json({ remaining: setStock(n) });
});

// Pone en cero conducta + conversión-por-acción (deja denominador y numerador
// contando la misma ventana). Protegido con la misma clave admin STOCK_KEY.
// NO borra ventas, tickets ni stock. Uso: /metrics/reset-conducta?clave=MICLAVE
app.get('/metrics/reset-conducta', (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).send('No disponible');
  if ((req.query.clave || '') !== clave) return res.status(403).send('Clave incorrecta');
  metrics.resetConducta();
  res.json({ ok: true, mensaje: 'Conducta y conversión-por-acción reseteadas. Ventas y tickets intactos.' });
});

// Diagnóstico de correo: envía un correo de prueba real al dueño y confirma
// si Resend está configurado. Protegido con STOCK_KEY (misma clave admin).
// Uso: /email/diagnostico?clave=MICLAVE
app.get('/email/diagnostico', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).send('No disponible');
  if ((req.query.clave || '') !== clave) return res.status(403).send('Clave incorrecta');
  try {
    res.json(await diagnostico());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Endpoint liviano para keep-alive (cron-job.org / UptimeRobot).
// Devuelve una respuesta mínima para que no descargue toda la página.
app.get('/ping', (req, res) => {
  res.type('text/plain').send('ok');
});

// Reseña enviada por un cliente → llega al correo para aprobar
app.post('/resenas', async (req, res) => {
  try {
    const { name, instagram, rating, comment, photos } = req.body || {};
    if (!comment || !comment.trim()) {
      return res.status(400).json({ error: 'Falta el comentario.' });
    }
    const review = {
      name: (name || '').toString().slice(0, 80),
      instagram: (instagram || '').toString().slice(0, 60),
      rating: Math.max(1, Math.min(5, Number(rating) || 5)),
      comment: comment.toString().slice(0, 1000),
      photos: Array.isArray(photos) ? photos.slice(0, 4) : []
    };
    enviarResena(review).catch(e => console.error('[resena] email:', e.message));
    asistente.novedad({ tipo: 'resena', texto: 'Un cliente mandó una reseña de ' + review.rating + ' estrellas' + (review.photos.length ? ' con fotos' : '') + ': «' + review.comment.slice(0, 160) + '». Llegó a tu correo para aprobarla.' });
    res.json({ ok: true });
  } catch (e) {
    console.error('[resena] Error:', e.message);
    res.status(500).json({ error: 'No se pudo enviar la reseña.' });
  }
});

// ── Reseñas cargadas desde el panel (services/resenas.js) ──
// Las de /admin/* van con ?clave= (STOCK_KEY), como el resto del panel.
function claveAdminOk(req) {
  const clave = (process.env.STOCK_KEY || '').trim();
  return !!clave && (req.query.clave || '') === clave;
}
function exigirClave(req, res) {
  if (!(process.env.STOCK_KEY || '').trim()) { res.status(404).json({ error: 'No disponible' }); return false; }
  if (!claveAdminOk(req)) { res.status(403).json({ error: 'Clave incorrecta' }); return false; }
  return true;
}
function errorResena(res, e) {
  if (e instanceof resenas.ErrorResena) return res.status(400).json({ error: e.message });
  console.error('[resenas] Error:', e.message);
  res.status(500).json({ error: 'No se pudo guardar. Intenta de nuevo.' });
}

app.get('/admin/resenas', async (req, res) => {
  if (!exigirClave(req, res)) return;
  // Cómo va el correo que la pide y de cuándo son los estados de Starken (sin eso no se sabe quién ya la recibió).
  const [correo, envios] = await Promise.all([pedirResena.estado().catch(() => null), enviosStarken.cuentaPorEstado(30).catch(() => null)]);
  res.json({ resenas: resenas.todas(), orden: resenas.verOrden(), correo: correo && { ...correo, estadosAl: envios && envios.estadosAl } });
});

// Orden del carrusel: { fotos: [ids], textos: [ids] }.
app.post('/admin/resenas/orden', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try { res.json({ ok: true, orden: await resenas.guardarOrden(req.body) }); } catch (e) { errorResena(res, e); }
});

app.post('/admin/resenas', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try { res.json({ ok: true, resena: await resenas.crear(req.body) }); } catch (e) { errorResena(res, e); }
});

app.post('/admin/resenas/:id/visible', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try {
    const r = await resenas.cambiarVisible(req.params.id, !!(req.body && req.body.visible));
    if (!r) return res.status(404).json({ error: 'No existe esa reseña.' });
    res.json({ ok: true, resena: r });
  } catch (e) { errorResena(res, e); }
});

app.post('/admin/resenas/:id/borrar', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try {
    if (!(await resenas.borrar(req.params.id))) return res.status(404).json({ error: 'No existe esa reseña.' });
    res.json({ ok: true });
  } catch (e) { errorResena(res, e); }
});

// Públicas: la web las suma al carrusel. Un minuto de caché basta para que una
// reseña recién subida aparezca enseguida sin consultar en cada visita.
app.get('/resenas/lista', (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ resenas: resenas.publicas(), orden: resenas.verOrden() });
});

// Cada foto tiene su id y nunca cambia: se cachea un año. Con la clave del
// panel también se entregan las de reseñas ocultas (miniaturas), sin caché.
app.get('/resenas/foto/:id', async (req, res) => {
  try {
    const admin = claveAdminOk(req);
    const f = await resenas.foto(req.params.id, { incluirOcultas: admin });
    if (!f) return res.status(404).send('No encontrada');
    res.set('Content-Type', f.tipo);
    res.set('Cache-Control', admin ? 'private, no-store' : 'public, max-age=31536000, immutable');
    res.send(f.buf);
  } catch (e) {
    console.error('[resenas] foto:', e.message);
    res.status(500).send('Error');
  }
});

// ── Fotos de «De la pega a la Patagonia» (services/galeria.js): se publican varias a la vez desde el panel ──
app.get('/admin/galeria', (req, res) => { if (exigirClave(req, res)) res.json(galeria.panel()); });
app.post('/admin/galeria/listas', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try { res.json({ ok: true, fotos: await galeria.publicarListas(req.body && req.body.fotos) }); } catch (e) { errorResena(res, e); }
});
app.post('/admin/galeria', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try { res.json({ ok: true, foto: await galeria.subir(req.body) }); } catch (e) { errorResena(res, e); }
});
app.post('/admin/galeria/:id', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try {
    const r = await galeria.cambiar(req.params.id, req.body);
    if (!r) return res.status(404).json({ error: 'No existe esa foto.' });
    res.json({ ok: true, foto: r });
  } catch (e) { errorResena(res, e); }
});
app.post('/admin/galeria/:id/borrar', async (req, res) => {
  if (!exigirClave(req, res)) return;
  try {
    if (!(await galeria.borrar(req.params.id))) return res.status(404).json({ error: 'No existe esa foto.' });
    res.json({ ok: true });
  } catch (e) { errorResena(res, e); }
});
app.get('/galeria/lista', (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ fotos: galeria.publicas() });
});
app.get('/galeria/foto/:id', async (req, res) => {
  try {
    const admin = claveAdminOk(req), f = await galeria.foto(req.params.id, { incluirOcultas: admin });
    if (!f) return res.status(404).send('No encontrada');
    res.set('Content-Type', f.tipo);
    res.set('Cache-Control', admin ? 'private, no-store' : 'public, max-age=31536000, immutable');
    res.send(f.buf);
  } catch (e) {
    console.error('[galeria] foto:', e.message);
    res.status(500).send('Error');
  }
});

// Reportes de ventas de Mercado Libre (services/datos/mercadolibre-*.json, los
// arma scripts/ml_reporte.py desde el Excel de ML). Van en orden de fecha y
// cada uno se aplica una sola vez (metrics.importarMercadoLibre lo anota).
function importarReportesML() {
  const dir = path.join(__dirname, 'services', 'datos');
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter(f => /^mercadolibre-.*\.json$/.test(f)).sort(); } catch (e) { return; }
  for (const f of archivos) {
    try {
      const r = metrics.importarMercadoLibre(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
      if (r && r.aplicado) console.log('[mercadolibre]', f, 'aplicado:', r.nuevas, 'nuevas,', r.actualizadas, 'actualizadas,', r.reemplazadas, 'cargadas a mano reemplazadas (' + r.desde + ' a ' + r.hasta + ')');
    } catch (e) { console.error('[mercadolibre] No se pudo aplicar', f + ':', e.message); }
  }
  // Las de ML cargadas a mano con lo depositado ($57.990) se sacan una vez:
  // el dueño las vuelve a subir con el precio completo.
  const l = metrics.quitarMLNetasCargadasAMano();
  if (l.aplicado) console.log('[mercadolibre] limpieza: quitadas', l.quitadas.length, 'ventas de ML cargadas a mano con lo depositado:',
    l.quitadas.map(x => x.fecha.slice(0, 10) + ' $' + x.monto).join(', ') || 'ninguna');
}

// Carga lo guardado (disco o Postgres) antes de aceptar tráfico, así ninguna
// venta/ticket/vista que llegue justo al arrancar se registra sobre datos vacíos.
async function arrancar() {
  await metrics.init(); // carga ventas, tickets y vistas persistidos
  importarReportesML();
  await atletas.init(); // carga equipos, atletas y sus días
  await resenas.init(); // reseñas cargadas desde el panel
  await galeria.init(); // fotos de la sección bajo las reseñas
  await enviosStarken.precargar().catch(e => console.error('[envios-starken] no se pudo cargar:', e.message)); // su Dashboard de envíos de Starken
  const pedidosGuardados = await persist.load('pedidos.json', []);
  pedidos.push(...pedidosGuardados);

  app.listen(PORT, () => {
    console.log(`Servidor DEUS corriendo en http://localhost:${PORT}`);
  });
  // Recordatorio de la ruleta: 5 h después del código, a quien no compró
  // (services/recordatorios.js). Mismas fuentes que el correo 11:11 para saber
  // quién compró o está pagando.
  recordatorios = recordatorios_.iniciar({ fuentes: fuentesPromo });
  // El último aviso del rescate (7 horas después del primero), solo.
  rescate_.iniciar(fuentesPromo);
  // IA DEUS: sus revisiones solas (9, 13, 17 y 21 h de Chile), con aviso push.
  asistente.iniciarAgenda();
  actividad.iniciar();
  // Revisión de seguridad desde afuera, una vez al día (a los 10 min de arrancar).
  if (IS_PROD) seguridad.iniciar();
  if (IS_PROD) iniciarCorreos();
  if (IS_PROD) vigiaCorreos_.iniciar(vigiaCorreos);
  if (IS_PROD) etiquetasStarken_.iniciar(etiquetasStarken); // lee las etiquetas que quedaron esperando
  if (IS_PROD) avisoSeguimiento_.iniciar(avisoSeguimiento); // correo con el N° de seguimiento, solo
  if (IS_PROD) pedirResena_.iniciar(pedirResena); // el correo que pide la reseña, cuando ya llegó la banda
  // La reseña a los compradores antiguos, por pedido del dueño (30-dic-2026: «enviale a la mayoría de compradores el
  // correo»): parte sola al publicarse, una sola vez. Si ya partió o la pausó en el panel, no se toca; desde el
  // 1-ene-2027 esta línea ya no hace nada. «¿Qué te faltó?» sigue esperando su «Enviar».
  if (IS_PROD && Date.now() < Date.parse('2027-01-01T03:00:00Z')) {
    pedirResena.iniciarAntiguos(true)
      .then(v => console.log('[correos-todos] Reseña a compradores antiguos, por pedido del dueño: desde', v.inicio, '·', v.quienes, 'compradores'))
      .catch(e => console.error('[pedir-resena] antiguos:', e.message));
  }
  if (IS_PROD) queFalto_.iniciarVueltas(queFalto); // «¿Qué te faltó?»: sale solo si el dueño ya apretó «Enviar»
}
arrancar();
