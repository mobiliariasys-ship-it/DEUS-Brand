const express = require('express');
const router = express.Router();
const https = require('https');
const crypto = require('crypto');
const { enviarPedidoNuevo, enviarPagoConfirmado, enviarConfirmacionCliente, enviarPagoFallido } = require('../services/email');
const correo_ = require('../services/correo');
const datosEnvio = require('../services/datos-envio');
const lugar_ = require('../services/lugar');
const colores_ = require('../services/colores');
const { decrementStock, getStock } = require('../services/stock');
const { programarRecuperacion, marcarPagado } = require('../services/recovery');
const intentos_ = require('../services/intentos');
const pasarela_ = require('../services/pedidos-pasarela');
const motivos_ = require('../services/motivos-pago');
const metrics = require('../services/metrics');
const metaCapi = require('../services/meta-capi');
const fichas_ = require('../services/fichas');

// Precio único $54.990, con stock y en modo reserva (igual que server.js y
// transbank.js, y que lo que muestra el sitio).
const { precioBanda, TAPONES_PRICE, calcularMonto, nombreProducto, llevaRegaloTapones } = require('../services/precio');
const ruleta_ = require('../services/ruleta');
const pedidosFlow = new Map();
// Los pedidos de Flow a los que les faltan datos se completan después de pagar (services/datos-envio.js).
datosEnvio.fuente({
  buscar: async orden => pedidosFlow.get(orden) || await pasarela_.registro().buscar('flow', orden),
  guardar: (orden, pedido) => { pedidosFlow.set(orden, pedido); return pasarela_.registro().guardar('flow', orden, pedido); },
  todos: async () => (await pasarela_.registro().todos()).filter(x => x.pasarela === 'flow').map(x => x.pedido)
});

// Producción por defecto; sandbox si FLOW_ENV=sandbox
function flowHost() {
  return (process.env.FLOW_ENV === 'sandbox') ? 'sandbox.flow.cl' : 'www.flow.cl';
}

function getBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

// Firma Flow: concatenar nombre+valor ordenados alfabéticamente, HMAC-SHA256 con la secret
function firmar(params) {
  const keys = Object.keys(params).sort();
  let str = '';
  keys.forEach(k => { str += k + params[k]; });
  return crypto.createHmac('sha256', (process.env.FLOW_SECRET_KEY || '').trim()).update(str).digest('hex');
}

function flowReq(method, path, params) {
  return new Promise((resolve, reject) => {
    const s = firmar(params);
    const qs = new URLSearchParams(Object.assign({}, params, { s })).toString();
    const isPost = method === 'POST';
    const options = {
      hostname: flowHost(),
      path: '/api' + path + (isPost ? '' : '?' + qs),
      method,
      headers: isPost ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(qs) } : {}
    };
    const req = https.request(options, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch (e) { reject(new Error('Respuesta Flow inválida (' + res.statusCode + '): ' + raw.substring(0, 160))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('Timeout Flow')); });
    if (isPost) req.write(qs);
    req.end();
  });
}

// Flow rechaza el pago ENTERO si el correo no le parece válido (code 1620): no es que rebote el
// comprobante, es que el cliente no puede pagar. Antes se le pedía corregirlo; desde el 26-dic-2026 el pago
// sigue con un correo de la tienda (services/correo.js) y el del cliente se le pide después de pagar.
const esErrorDeCorreo = b => /userEmail|\b1620\b/i.test(JSON.stringify(b || ''));
let respaldoBueno = 0; // cuál aceptó Flow la última vez: se parte por ese
async function crearEnFlow(params, correoCliente) {
  const n = correo_.RESPALDOS.length;
  const opciones = [correoCliente].concat(correo_.RESPALDOS.map((_, i) => correo_.RESPALDOS[(respaldoBueno + i) % n])).filter(Boolean);
  let r = null;
  for (const email of opciones) {
    r = await flowReq('POST', '/payment/create', Object.assign({}, params, { email }));
    if ((r.body && r.body.url) || !esErrorDeCorreo(r.body)) {
      if (correo_.RESPALDOS.includes(email)) respaldoBueno = correo_.RESPALDOS.indexOf(email);
      break;
    }
    console.warn('[flow/crear] Flow no aceptó ' + (email === correoCliente ? 'el correo del cliente' : 'el correo de la tienda n° ' + (correo_.RESPALDOS.indexOf(email) + 1)));
  }
  return r;
}

// Iniciar pago con Flow
router.post('/flow/crear', async (req, res) => {
  const { customerName, customerRut, customerEmail, customerPhone, selectedColor, shippingCarrier, shippingCost, cantidad, tapones, correas, soloTapones, soloCorreas, colores, codigoPremio, colorPremio } = req.body;
  // La región y la comuna que escribió, con su nombre oficial si se reconocen (services/lugar.js).
  const shippingAddress = lugar_.direccion(req.body.shippingAddress);
  // Un color por unidad. El resumen legible se arma acá, nunca en el navegador.
  const coloresPedido = (soloTapones || soloCorreas) ? [] : colores_.normalizar(colores, cantidad, selectedColor);
  const colorPedido = (soloTapones || soloCorreas) ? null : colores_.resumen(coloresPedido);
  // Para pagar basta una forma de contactarlo, teléfono o correo (pedido del dueño, 26-dic-2026): lo demás se
  // pide después de pagar.
  const { correo: correoCliente, delCodigo, malEscrito } = await datosEnvio.correoDelPedido(customerEmail, soloCorreas ? '' : codigoPremio);
  if (!datosEnvio.telefonoUsable(customerPhone) && !correoCliente) {
    return res.status(400).json({ error: datosEnvio.FALTA_CONTACTO, campo: 'telefono' });
  }
  // Premio de la ruleta: lo valida el servidor (vencido, usado o inventado →
  // se le dice al cliente antes de mandarlo a pagar otro monto).
  let premio = null;
  try { if (!soloCorreas) premio = await ruleta_.servicio().premioParaCobro(codigoPremio, colorPremio, { cliente: correoCliente }); }
  catch (e) { return res.status(400).json({ error: e.message, campo: e.campo || 'codigo' }); }
  try {
    // Una sola fuente para lo que se cobra: misma función que usan Mercado
    // Pago y Transbank, así las tres pasarelas no pueden cobrar distinto.
    const m = calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio });
    const qty = m.qty;
    // Correas solas sin ningún par elegido: no hay nada que cobrar.
    if (!(m.productos > 0)) return res.status(400).json({ error: 'Elige al menos un par de correas.', campo: 'correas' });
    const amount = m.total;
    const commerceOrder = 'deus-' + Date.now();
    const base = getBaseUrl(req);

    const params = {
      apiKey: (process.env.FLOW_API_KEY || "").trim(),
      commerceOrder: commerceOrder,
      subject: nombreProducto({ qty, tapones, correas: m.correas, soloTapones, soloCorreas: m.soloCorreas, correaPremio: m.correaPremio, regaloPremio: m.regaloPremio }),
      currency: 'CLP',
      amount: String(amount),
      urlConfirmation: base + '/flow/confirmacion',
      urlReturn: base + '/flow/retorno'
    };

    const r = await crearEnFlow(params, correoCliente);
    if (!r.body || !r.body.url || !r.body.token) {
      throw new Error('Flow no devolvió url/token: ' + JSON.stringify(r.body).substring(0, 180));
    }

    const pedido = datosEnvio.preparar({
      preference_id: commerceOrder,
      created_at: new Date().toISOString(),
      product: nombreProducto({ qty, tapones, correas: m.correas, soloTapones, soloCorreas: m.soloCorreas, correaPremio: m.correaPremio, regaloPremio: m.regaloPremio }),
      product_price: m.productos,
      cantidad: qty, tapones: !!tapones, correas: m.correas, soloTapones: !!soloTapones, soloCorreas: !!m.soloCorreas,
      regaloTapones: llevaRegaloTapones({ soloTapones, soloCorreas, premio }), // promo o premio de la ruleta
      codigoPremio: premio ? premio.codigo : null, correaPremio: m.correaPremio, descuento: m.descuento,
      color: colorPedido,
      colores: coloresPedido,
      customer: { name: customerName, rut: customerRut, email: correoCliente, phone: customerPhone },
      correoDelCodigo: delCodigo, correoMalEscrito: malEscrito,
      shipping: { carrier: shippingCarrier || 'Starken', cost: shippingCost, address: shippingAddress },
      // Datos del navegador del cliente para la Conversions API de Meta (mejoran
      // el emparejamiento). Se capturan ACÁ, cuando el cliente inicia el pago,
      // porque en el webhook la IP sería la de Flow, no la del cliente.
      clientIp: (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.ip || '',
      clientUa: req.headers['user-agent'] || '',
      fbp: (req.body && req.body.fbp) || '', fbc: (req.body && req.body.fbc) || '',
      // El visitante y, si siguió en Safari, el del navegador de Instagram (external_id).
      vid: metaCapi.hashListo(req.body && req.body.vid), vidOrigen: metaCapi.hashListo(req.body && req.body.vidOrigen),
      ficha: fichas_.idValido(req.body && req.body.ficha), // la ficha anónima (services/fichas.js)
      total: amount, status: 'pending', method: 'Flow'
    }, commerceOrder);
    pedidosFlow.set(commerceOrder, pedido);
    // También al almacén durable: si Render se reinicia antes de que Flow
    // confirme, el pedido no se pierde (services/pedidos-pasarela.js).
    pasarela_.guardar('flow', commerceOrder, pedido);
    // AddPaymentInfo a Meta desde el SERVIDOR, con el mismo event_id que acaba
    // de emitir el píxel de index.html → Meta deduplica y cuenta uno solo.
    // Acá el evento viaja con el emparejamiento completo (nombre, comuna,
    // región, RUT), no solo con la IP y el user agent como el del navegador.
    metaCapi.enviarAddPaymentInfo({
      eventId: req.body && req.body.apiEventId,
      valor: amount,
      email: correoCliente, phone: customerPhone,
      nombre: customerName, rut: customerRut,
      comuna: shippingAddress && shippingAddress.commune,
      region: shippingAddress && shippingAddress.region,
      clientIp: pedido.clientIp, clientUa: pedido.clientUa,
      fbp: pedido.fbp, fbc: pedido.fbc,
      vid: pedido.vid, vidOrigen: pedido.vidOrigen, contenido: metaCapi.contenidoDe(pedido)
    }).catch(e => console.error('[capi]', e.message));
    enviarPedidoNuevo(pedido).catch(e => console.error('[email]', e.message));
    // Si en 10 min no hay pago confirmado, correo de recuperación al cliente
    programarRecuperacion(commerceOrder, pedido);
    // Guarda el pago empezado (sin esto se perdía al reiniciar): ver services/intentos.js
    intentos_.anotar({ email: correoCliente, nombre: customerName, pasarela: 'Flow', orden: commerceOrder });
    // Por qué se cae cada pago (pedido #219): medio, navegador y, al volver,
    // el motivo que da Flow. Sin datos del cliente (services/motivos-pago.js).
    motivos_.inicio({ orden: commerceOrder, medio: 'webpay', ua: req.headers['user-agent'], email: correoCliente, telefono: customerPhone, primero: req.body.medioPrimero, solo: req.body.medioSolo === true });

    console.log('[flow/crear] orden=' + commerceOrder + ' monto=' + amount);
    // orden: el checkout la guarda para avisar si el cliente vuelve sin pagar.
    res.json({ url: r.body.url + '?token=' + r.body.token, orden: commerceOrder });
  } catch (e) {
    console.error('[flow/crear] Error:', e.message);
    // Flow tampoco aceptó los correos de la tienda: recién ahí se le pide el suyo, para que igual pueda pagar.
    if (/userEmail|\b1620\b/i.test(e.message || '')) {
      return res.status(400).json({ error: correo_.MENSAJE, campo: 'email' });
    }
    // Aviso al dueño: el cliente se quedó sin poder pagar (venta rescatable)
    enviarPagoFallido({
      metodo: 'Webpay / Flow',
      error: e.message,
      cliente: { name: customerName, rut: customerRut, email: correoCliente, phone: customerPhone },
      producto: nombreProducto({ qty: 1, tapones, correas, soloTapones, soloCorreas }),
      // Los extras (tapones, correas) tambien van en el aviso: si no, el monto
      // de la venta rescatable sale menor al que el cliente iba a pagar.
      monto: calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio }).total,
      color: colorPedido,
      direccion: shippingAddress
    }).catch(err => console.error('[email] aviso pago fallido:', err.message));
    res.status(500).json({ error: 'No se pudo iniciar el pago con Flow' });
  }
});

// El motivo de un pago que no se pagó (pedido #219 de la IA DEUS). getStatus
// no lo trae; getStatusExtended sí: lastError {code, message, medium} y el
// medio con que se intentó (Webpay, Mach, Onepay…). Va aparte y sin esperar:
// nunca demora la confirmación ni la vuelta del cliente.
// siPendiente: cómo anotar un pago que sigue pendiente (status 1): 'volvio' si
// el cliente ya volvió a la tienda, 'pendiente' si lo avisó el webhook.
async function anotarMotivoFlow(token, siPendiente) {
  try {
    const r = await flowReq('GET', '/payment/getStatusExtended', { apiKey: (process.env.FLOW_API_KEY || '').trim(), token });
    const b = (r && r.body) || {};
    if (!b.commerceOrder) return;
    const le = b.lastError || {};
    const estado = motivos_.estadoFlow(b.status, siPendiente);
    if (!estado) return;
    motivos_.resultado(b.commerceOrder, {
      estado,
      codigo: le.code != null ? String(le.code) : '',
      motivo: le.message || '',
      medioPasarela: (b.paymentData && b.paymentData.media) || le.medium || ''
    });
  } catch (e) { console.error('[flow/motivo] Error:', e.message); }
}

// Webhook servidor-a-servidor (Flow confirma el pago aquí)
router.post('/flow/confirmacion', async (req, res) => {
  res.sendStatus(200);
  const token = req.body && req.body.token;
  if (!token) return;
  try {
    const r = await flowReq('GET', '/payment/getStatus', { apiKey: (process.env.FLOW_API_KEY || "").trim(), token });
    const st = r.body;
    // Memoria → almacén durable → pago empezado → correo de Flow: un reinicio
    // entre el Pagar y la confirmación ya no deja la venta sin cliente.
    const { pedido, origen } = await pasarela_.recuperar({
      registro: pasarela_.registro(), pasarela: 'flow', orden: st.commerceOrder,
      memoria: pedidosFlow.get(st.commerceOrder), intentos: () => intentos_.registro().todos(), correoPasarela: correo_.delCliente(st.payer)
    });
    // El correo del cliente. Si no dejó ninguno, Flow devuelve uno de la tienda (services/correo.js): no es suyo.
    const correoCliente = correo_.delCliente(pedido && pedido.customer && pedido.customer.email, st.payer);
    console.log('[flow/confirmacion] ' + st.commerceOrder + ' status=' + st.status + (origen && origen !== 'memoria' ? ' pedido=' + origen : ''));
    if (st.status === 2) {
      // ¿Es un reaviso del MISMO pago? Hay que preguntarlo ANTES de
      // registrar la venta, que es justo el paso que deja la marca. Sin esto,
      // cada reintento reenviaba los dos correos — el del dueño y el del
      // CLIENTE, que días después parece un segundo cobro.
      const reaviso = !!metrics.buscarTicketPorOrden(st.commerceOrder);
      if (reaviso) console.log('[flow/confirmacion] ya procesado — no se reenvían correos');

      if (pedido) pedido.status = 'paid';
      pasarela_.marcar('flow', st.commerceOrder, 'paid');
      motivos_.resultado(st.commerceOrder, { estado: 'pagado' });
      marcarPagado(st.commerceOrder); // cancela el correo de recuperación
      if (!(pedido && (pedido.soloTapones || pedido.soloCorreas))) decrementStock(st.commerceOrder); // solo tapones no descuenta stock de banda
      // Registra la venta y asigna automáticamente el ticket del sorteo (1 por compra)
      if (pedido && !reaviso) fichas_.anotarVenta(pedido.ficha, !(pedido.soloTapones || pedido.soloCorreas));
      const ticketFlow = metrics.registrarVenta({ monto: st.amount, metodo: 'Flow', nombre: pedido && pedido.customer && pedido.customer.name, orden: st.commerceOrder, email: correoCliente, unidades: pedido && pedido.cantidad, soloTapones: pedido && pedido.soloTapones, soloCorreas: pedido && pedido.soloCorreas, tapones: pedido && pedido.tapones, correas: (pedido && pedido.correas || []).length, comuna: pedido && pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune, color: pedido && pedido.color });
      // Respaldo server-side del píxel (mismo event_id 'purchase-<orden>' que
      // success.html) por si el cliente no llega a disparar el píxel en el navegador.
      metaCapi.enviarPurchase({
        orden: st.commerceOrder, valor: st.amount,
        email: correoCliente,
        phone: pedido && pedido.customer && pedido.customer.phone,
        clientIp: pedido && pedido.clientIp, clientUa: pedido && pedido.clientUa,
        fbp: pedido && pedido.fbp, fbc: pedido && pedido.fbc,
        nombre: pedido && pedido.customer && pedido.customer.name,
        rut: pedido && pedido.customer && pedido.customer.rut,
        comuna: pedido && pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune,
        region: pedido && pedido.shipping && pedido.shipping.address && pedido.shipping.address.region,
        vid: pedido && pedido.vid, vidOrigen: pedido && pedido.vidOrigen,
        contenido: metaCapi.contenidoDe(pedido)
      })
        .catch(e => console.error('[capi]', e.message));
      // Pagó: si dejó algo sin llenar, sus datos se completan después (services/datos-envio.js).
      datosEnvio.pagado(st.commerceOrder, { id: st.commerceOrder, monto: st.amount }).catch(e => console.error('[datos-envio] pagado:', e.message));
      if (!reaviso) enviarPagoConfirmado({
        payer: { email: correoCliente },
        transaction_amount: st.amount,
        id: st.commerceOrder
      }, pedido).catch(e => console.error('[email]', e.message));
      // El código de la ruleta ya no sirve para otra compra (idempotente).
      if (pedido && pedido.codigoPremio) ruleta_.servicio().marcarUsado(pedido.codigoPremio, st.commerceOrder, { descuento: pedido.descuento, unidades: pedido.cantidad }).catch(e => console.error('[ruleta] marcar usado:', e.message));
      // Confirmación al cliente
      if (!reaviso) enviarConfirmacionCliente({
        email: correoCliente,
        name: pedido && pedido.customer && pedido.customer.name,
        monto: st.amount,
        id: st.commerceOrder,
        color: pedido && pedido.color,
        carrier: pedido && pedido.shipping && pedido.shipping.carrier,
        // Si el correo salió del código de la ruleta y no lo escribió él, la dirección no va.
        address: pedido && !pedido.correoDelCodigo && pedido.shipping && pedido.shipping.address,
        ticket: ticketFlow && ticketFlow.numero,
        correas: (pedido && pedido.correas) || [],
        soloCorreas: !!(pedido && pedido.soloCorreas),
        regaloTapones: !!(pedido && pedido.regaloTapones),
        correaPremio: pedido && pedido.correaPremio,
        descuento: pedido && pedido.descuento,
        codigoPremio: pedido && pedido.codigoPremio,
        faltanDatos: !pedido || !!pedido.sinDatosEnvio,
        completar: datosEnvio.faltantes(pedido).length ? datosEnvio.link(pedido) : '',
        pide: datosEnvio.describir(datosEnvio.faltantes(pedido))
      }).catch(e => console.error('[email] Confirmación cliente:', e.message));
    } else {
      if (pedido) pedido.status = 'rejected';
      if (st.status === 3 || st.status === 4) pasarela_.marcar('flow', st.commerceOrder, 'rejected');
      anotarMotivoFlow(token, 'pendiente');
    }
  } catch (e) { console.error('[flow/confirmacion] Error:', e.message); }
});

// Retorno del navegador del cliente
async function retorno(req, res) {
  const token = (req.body && req.body.token) || (req.query && req.query.token);
  if (!token) return res.redirect('/failure.html');
  try {
    const r = await flowReq('GET', '/payment/getStatus', { apiKey: (process.env.FLOW_API_KEY || "").trim(), token });
    if (r.body && r.body.status === 2) {
      const monto = Number(r.body.amount) || '';
      const orden = encodeURIComponent(r.body.commerceOrder || '');
      motivos_.resultado(r.body.commerceOrder, { estado: 'pagado' });
      // Pagó con pocos datos: la página de gracias le pide lo que falta para despachar.
      const x = await datosEnvio.buscar(r.body.commerceOrder).catch(() => null);
      return res.redirect(`/success.html?monto=${monto}&orden=${orden}${x ? datosEnvio.parametros(x.pedido) : ''}`);
    }
    // No pagó (pedido #219): vuelve a la tienda, que abre el checkout con sus
    // datos, le dice que no se cobró nada y le ofrece el otro medio de pago.
    // Antes iba a failure.html, una página aparte con un solo botón al inicio.
    const estado = (r.body && motivos_.estadoFlow(r.body.status, 'volvio')) || 'volvio';
    anotarMotivoFlow(token, 'volvio');
    return res.redirect('/?pago=no&medio=webpay&estado=' + encodeURIComponent(estado));
  } catch (e) { console.error('[flow/retorno] Error:', e.message); return res.redirect('/failure.html'); }
}
router.post('/flow/retorno', retorno);
router.get('/flow/retorno', retorno);

module.exports = router;
