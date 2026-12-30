'use strict';
// Completar los datos de un pedido pagado con pocos datos (services/datos-envio.js). Todo va por
// POST: la clave del pedido no queda en los registros ni en el historial.
const express = require('express');
const router = express.Router();
const datosEnvio = require('../services/datos-envio');
const metrics = require('../services/metrics');
const { ipDe } = require('../services/seguridad');
const { enviarPagoConfirmado, enviarConfirmacionCliente } = require('../services/email');

// Como mucho `max` pedidos por IP cada 10 minutos: la clave es imposible de adivinar, y así ni se intenta.
function freno(max) {
  const m = new Map();
  return (req, res, next) => {
    const ahora = Date.now(), ip = ipDe(req), l = (m.get(ip) || []).filter(t => ahora - t < 600000);
    if (l.length >= max) return res.status(429).json({ error: 'Espera unos minutos y vuelve a intentar.' });
    l.push(ahora); m.set(ip, l);
    if (m.size > 3000) for (const [k, v] of m) if (!v.some(t => ahora - t < 600000)) m.delete(k);
    next();
  };
}
const NO_ESTA = 'No encontramos ese pedido. Escríbenos por WhatsApp y lo vemos al tiro.';

router.post('/pedido/datos', freno(40), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const r = await datosEnvio.consultar(req.body || {});
    if (!r) return res.status(404).json({ error: NO_ESTA });
    res.json(r);
  } catch (e) { console.error('[datos-envio] consultar:', e.message); res.status(500).json({ error: 'No pudimos cargar tu pedido. Intenta de nuevo.' }); }
});

// Llegaron los datos de un pedido pagado: el despacho completo al dueño y, si recién dejó su correo, su
// confirmación al cliente.
async function avisar(pedido, { correoNuevo }) {
  const c = pedido.customer || {}, pago = pedido.pago;
  metrics.completarVenta(pago.id, { nombre: c.name, email: c.email, comuna: pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune });
  await enviarPagoConfirmado({ payer: { email: c.email }, transaction_amount: pago.monto, id: pago.id }, pedido, { completos: true });
  if (correoNuevo) {
    enviarConfirmacionCliente({
      email: c.email, name: c.name, monto: pago.monto, id: pago.id, color: pedido.color,
      carrier: pedido.shipping && pedido.shipping.carrier, address: pedido.shipping && pedido.shipping.address,
      correas: pedido.correas || [], soloCorreas: !!pedido.soloCorreas, regaloTapones: !!pedido.regaloTapones,
      correaPremio: pedido.correaPremio, descuento: pedido.descuento, codigoPremio: pedido.codigoPremio
    }).catch(e => console.error('[email] Confirmación cliente:', e.message));
  }
}
router.post('/pedido/completar', freno(15), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const r = await datosEnvio.completar(req.body || {}, avisar);
    if (!r) return res.status(404).json({ error: NO_ESTA });
    res.json(r);
  } catch (e) {
    if (e instanceof datosEnvio.ErrorDatos) return res.status(400).json({ error: e.message, campo: e.campo });
    console.error('[datos-envio] completar:', e.message);
    res.status(500).json({ error: 'No pudimos guardar tus datos. Intenta de nuevo.' });
  }
});

module.exports = router;
