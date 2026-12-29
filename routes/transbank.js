const express = require('express');
const router = express.Router();
const { WebpayPlus, Options, IntegrationApiKeys, IntegrationCommerceCodes, Environment } = require('transbank-sdk');
const { enviarPedidoNuevo, enviarPagoConfirmado, enviarConfirmacionCliente, enviarPagoFallido } = require('../services/email');
const colores_ = require('../services/colores');
const lugar_ = require('../services/lugar');
const { decrementStock, getStock } = require('../services/stock');
const { programarRecuperacion, marcarPagado } = require('../services/recovery');
const intentos_ = require('../services/intentos');
const pasarela_ = require('../services/pedidos-pasarela');
const metrics = require('../services/metrics');
const metaCapi = require('../services/meta-capi');

// Precio único $54.990, con stock y en modo reserva (igual que server.js y
// flow.js, y que lo que muestra el sitio).
const { precioBanda, TAPONES_PRICE, calcularMonto, nombreProducto, llevaRegaloTapones } = require('../services/precio');
const ruleta_ = require('../services/ruleta');
const pedidosWebpay = new Map(); // buyOrder -> pedido

// Producción si hay credenciales reales; si no, integración (pruebas)
function getTx() {
  const code = process.env.TRANSBANK_COMMERCE_CODE;
  const key = process.env.TRANSBANK_API_KEY;
  if (code && key && process.env.TRANSBANK_ENV === 'production') {
    return new WebpayPlus.Transaction(new Options(code, key, Environment.Production));
  }
  return new WebpayPlus.Transaction(
    new Options(IntegrationCommerceCodes.WEBPAY_PLUS, IntegrationApiKeys.WEBPAY, Environment.Integration)
  );
}

function getBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

// Inicia el pago con Webpay
router.post('/webpay/crear', async (req, res) => {
  const { customerName, customerRut, customerEmail, customerPhone, selectedColor, shippingCarrier, shippingCost, cantidad, tapones, correas, soloTapones, soloCorreas, colores, codigoPremio, colorPremio } = req.body;
  // La región y la comuna que escribió, con su nombre oficial si se reconocen (services/lugar.js).
  const shippingAddress = lugar_.direccion(req.body.shippingAddress);
  // Un color por unidad. El resumen legible se arma acá, nunca en el navegador.
  const coloresPedido = (soloTapones || soloCorreas) ? [] : colores_.normalizar(colores, cantidad, selectedColor);
  const colorPedido = (soloTapones || soloCorreas) ? null : colores_.resumen(coloresPedido);
  // Premio de la ruleta: lo valida el servidor (vencido, usado o inventado →
  // se le dice al cliente antes de mandarlo a pagar otro monto).
  let premio = null;
  try { if (!soloCorreas) premio = await ruleta_.servicio().premioParaCobro(codigoPremio, colorPremio, { cliente: customerEmail }); }
  catch (e) { return res.status(400).json({ error: e.message, campo: e.campo || 'codigo' }); }
  try {
    // Una sola fuente para lo que se cobra: misma función que usan Flow y
    // Mercado Pago, así las tres pasarelas no pueden cobrar distinto.
    const m = calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio });
    const qty = m.qty;
    // Correas solas sin ningún par elegido: no hay nada que cobrar.
    if (!(m.productos > 0)) return res.status(400).json({ error: 'Elige al menos un par de correas.', campo: 'correas' });
    const amount = m.total;
    const buyOrder = 'deus-' + Date.now();
    const sessionId = 'sess-' + Date.now();
    const returnUrl = `${getBaseUrl(req)}/webpay/retorno`;

    const tx = getTx();
    const resp = await tx.create(buyOrder, sessionId, amount, returnUrl);

    const pedido = {
      preference_id: buyOrder,
      created_at: new Date().toISOString(),
      product: nombreProducto({ qty, tapones, correas: m.correas, soloTapones, soloCorreas: m.soloCorreas, correaPremio: m.correaPremio, regaloPremio: m.regaloPremio }),
      product_price: m.productos,
      cantidad: qty,
      tapones: !!tapones,
      correas: m.correas,
      soloTapones: !!soloTapones, soloCorreas: !!m.soloCorreas,
      regaloTapones: llevaRegaloTapones({ soloTapones, soloCorreas, premio }), // promo o premio de la ruleta
      codigoPremio: premio ? premio.codigo : null, correaPremio: m.correaPremio, descuento: m.descuento,
      color: colorPedido,
      colores: coloresPedido,
      customer: { name: customerName, rut: customerRut, email: customerEmail, phone: customerPhone },
      shipping: { carrier: shippingCarrier, cost: shippingCost, address: shippingAddress },
      // Datos del navegador del cliente para la Conversions API de Meta (mejor
      // emparejamiento). Se capturan acá, no en el retorno/webhook.
      clientIp: (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.ip || '',
      clientUa: req.headers['user-agent'] || '',
      fbp: (req.body && req.body.fbp) || '', fbc: (req.body && req.body.fbc) || '',
      // El visitante y, si siguió en Safari, el del navegador de Instagram (external_id).
      vid: metaCapi.hashListo(req.body && req.body.vid), vidOrigen: metaCapi.hashListo(req.body && req.body.vidOrigen),
      total: amount,
      status: 'pending',
      method: 'Webpay'
    };
    pedidosWebpay.set(buyOrder, pedido);
    // También al almacén durable: si Render se reinicia antes de que el
    // cliente vuelva de Webpay, el pedido no se pierde (services/pedidos-pasarela.js).
    pasarela_.guardar('webpay', buyOrder, pedido);
    // AddPaymentInfo a Meta desde el SERVIDOR, con el mismo event_id que acaba
    // de emitir el píxel de index.html → Meta deduplica y cuenta uno solo.
    // Acá el evento viaja con el emparejamiento completo (nombre, comuna,
    // región, RUT), no solo con la IP y el user agent como el del navegador.
    metaCapi.enviarAddPaymentInfo({
      eventId: req.body && req.body.apiEventId,
      valor: amount,
      email: customerEmail, phone: customerPhone,
      nombre: customerName, rut: customerRut,
      comuna: shippingAddress && shippingAddress.commune,
      region: shippingAddress && shippingAddress.region,
      clientIp: pedido.clientIp, clientUa: pedido.clientUa,
      fbp: pedido.fbp, fbc: pedido.fbc,
      vid: pedido.vid, vidOrigen: pedido.vidOrigen, contenido: metaCapi.contenidoDe(pedido)
    }).catch(e => console.error('[capi]', e.message));
    enviarPedidoNuevo(pedido).catch(e => console.error('[email]', e.message));
    // Si en 10 min no hay pago confirmado, correo de recuperación al cliente
    programarRecuperacion(buyOrder, pedido);
    // Guarda el pago empezado (sin esto se perdía al reiniciar): ver services/intentos.js
    intentos_.anotar({ email: customerEmail, nombre: customerName, pasarela: 'Webpay', orden: buyOrder });

    console.log(`[webpay/crear] buyOrder=${buyOrder} | monto=${amount}`);
    res.json({ url: resp.url, token: resp.token });
  } catch (e) {
    console.error('[webpay/crear] Error:', e.message);
    // Aviso al dueño: el cliente se quedó sin poder pagar (venta rescatable)
    enviarPagoFallido({
      metodo: 'Webpay (Transbank)',
      error: e.message,
      cliente: { name: customerName, rut: customerRut, email: customerEmail, phone: customerPhone },
      producto: nombreProducto({ qty: 1, tapones, correas, soloTapones, soloCorreas }),
      // Los extras (tapones, correas) tambien van en el aviso: si no, el monto
      // de la venta rescatable sale menor al que el cliente iba a pagar.
      monto: calcularMonto({ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio }).total,
      color: colorPedido,
      direccion: shippingAddress
    }).catch(err => console.error('[email] aviso pago fallido:', err.message));
    res.status(500).json({ error: 'No se pudo iniciar el pago con Webpay' });
  }
});

// Transbank redirige aquí tras el pago (POST form-urlencoded con token_ws)
async function handleRetorno(req, res) {
  const token = req.body?.token_ws || req.query?.token_ws;
  const tbkToken = req.body?.TBK_TOKEN || req.query?.TBK_TOKEN;

  // El usuario anuló el pago en Webpay
  if (!token && tbkToken) return res.redirect('/failure.html');
  if (!token) return res.redirect('/failure.html');

  try {
    const tx = getTx();
    const result = await tx.commit(token);
    const aprobado = result.status === 'AUTHORIZED' && result.response_code === 0;

    // Memoria → almacén durable → pago empezado: un reinicio entre el Pagar y
    // la vuelta de Webpay ya no deja la venta sin cliente.
    const { pedido, origen } = await pasarela_.recuperar({
      registro: pasarela_.registro(), pasarela: 'webpay', orden: result.buy_order,
      memoria: pedidosWebpay.get(result.buy_order), intentos: () => intentos_.registro().todos()
    });
    if (origen && origen !== 'memoria') console.log('[webpay/retorno] ' + result.buy_order + ' pedido=' + origen);
    if (pedido) pedido.status = aprobado ? 'paid' : 'rejected';
    pasarela_.marcar('webpay', result.buy_order, aprobado ? 'paid' : 'rejected');

    console.log(`[webpay/retorno] ${result.buy_order} — ${result.status} (${result.response_code})`);

    if (aprobado) {
      // ¿Es un reaviso del MISMO pago? Hay que preguntarlo ANTES de
      // registrar la venta, que es justo el paso que deja la marca. Sin esto,
      // cada reintento reenviaba los dos correos — el del dueño y el del
      // CLIENTE, que días después parece un segundo cobro.
      const reaviso = !!metrics.buscarTicketPorOrden(result.buy_order);
      if (reaviso) console.log('[webpay/retorno] ya procesado — no se reenvían correos');

      marcarPagado(result.buy_order); // cancela el correo de recuperación
      if (!(pedido && (pedido.soloTapones || pedido.soloCorreas))) decrementStock(result.buy_order); // solo tapones no descuenta stock de banda
      // Registra la venta y asigna automáticamente el ticket del sorteo (1 por compra)
      const ticketWP = metrics.registrarVenta({ monto: result.amount, metodo: 'Webpay', nombre: pedido && pedido.customer && pedido.customer.name, orden: result.buy_order, email: pedido && pedido.customer && pedido.customer.email, unidades: pedido && pedido.cantidad, soloTapones: pedido && pedido.soloTapones, soloCorreas: pedido && pedido.soloCorreas, tapones: pedido && pedido.tapones, correas: (pedido && pedido.correas || []).length });
      // Respaldo server-side del píxel (mismo event_id 'purchase-<orden>' que
      // success.html) por si el cliente no llega a disparar el píxel en el navegador.
      metaCapi.enviarPurchase({
        orden: result.buy_order, valor: result.amount,
        email: pedido && pedido.customer && pedido.customer.email,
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
      if (!reaviso) enviarPagoConfirmado({
        payer: { email: (pedido && pedido.customer && pedido.customer.email) || '(Pago con Webpay)' },
        transaction_amount: result.amount,
        id: result.buy_order
      }, pedido).catch(e => console.error('[email]', e.message));
      // El código de la ruleta ya no sirve para otra compra (idempotente).
      if (pedido && pedido.codigoPremio) ruleta_.servicio().marcarUsado(pedido.codigoPremio, result.buy_order, { descuento: pedido.descuento, unidades: pedido.cantidad }).catch(e => console.error('[ruleta] marcar usado:', e.message));
      // Confirmación al cliente (el correo lo tomamos del pedido guardado)
      if (!reaviso) enviarConfirmacionCliente({
        email: pedido && pedido.customer && pedido.customer.email,
        name: pedido && pedido.customer && pedido.customer.name,
        monto: result.amount,
        id: result.buy_order,
        color: pedido && pedido.color,
        carrier: pedido && pedido.shipping && pedido.shipping.carrier,
        address: pedido && pedido.shipping && pedido.shipping.address,
        ticket: ticketWP && ticketWP.numero,
        correas: (pedido && pedido.correas) || [],
        soloCorreas: !!(pedido && pedido.soloCorreas),
        regaloTapones: !!(pedido && pedido.regaloTapones),
        correaPremio: pedido && pedido.correaPremio,
        descuento: pedido && pedido.descuento,
        codigoPremio: pedido && pedido.codigoPremio,
        faltanDatos: !pedido || !!pedido.sinDatosEnvio
      }).catch(e => console.error('[email] Confirmación cliente:', e.message));
      return res.redirect(`/success.html?monto=${Number(result.amount) || ''}&orden=${encodeURIComponent(result.buy_order || '')}`);
    }
    return res.redirect('/failure.html');
  } catch (e) {
    console.error('[webpay/retorno] Error:', e.message);
    return res.redirect('/failure.html');
  }
}
router.post('/webpay/retorno', handleRetorno);
router.get('/webpay/retorno', handleRetorno);

module.exports = router;
