const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const chat = require('../services/chat');
const chatLog = require('../services/chat-log');
const metrics = require('../services/metrics');
const { getStock } = require('../services/stock');

// Precio único: el MISMO que cobran server.js, flow.js y transbank.js. Si algún
// día cambia, cambia acá también — el bot nunca debe decir un precio distinto
// al que se cobra en la pasarela.
const { precioBanda } = require('../services/precio');

// La IP real (CF-Connecting-IP de Cloudflare): el X-Forwarded-For lo puede
// escribir cualquiera y servía para saltarse el límite del chat.
const { ipDe } = require('../services/seguridad');

// El cliente manda su historial y recibe la respuesta del bot.
router.post('/chat', async (req, res) => {
  const { historial, id, ruta } = req.body || {};
  if (!Array.isArray(historial) || !historial.length) {
    return res.status(400).json({ error: 'Falta el historial' });
  }

  const convId = (typeof id === 'string' && /^[a-z0-9-]{6,40}$/.test(id))
    ? id
    : crypto.randomUUID();

  // Si el cliente dio su N° de seguimiento (o su N° de pedido y su correo), el
  // servidor busca su envío y le pasa al bot solo lo que se le puede contar
  // (services/envio-cliente.js; server.js conecta router.consultarEnvio).
  let envio = null;
  if (typeof router.consultarEnvio === 'function') {
    try { envio = await router.consultarEnvio(historial); } catch (e) { console.error('[chat] envío:', e.message); }
  }

  const resultado = await chat.responder({
    historial,
    precio: precioBanda(),
    stock: getStock(),
    ip: ipDe(req),
    envio
  });

  if (resultado.error) {
    // Cualquier problema (sin clave, límite, falla de red) devuelve 200 con el
    // motivo: el widget muestra un mensaje amable y ofrece WhatsApp. Nunca se
    // deja al cliente con un error crudo.
    // 'limite' es el tope de mensajes por conversación (funcionamiento normal);
    // el resto SÍ es una falla y se cuenta para el aviso del dashboard.
    if (resultado.error !== 'limite') {
      try { metrics.registrarFalloChat(resultado.motivo || resultado.error); } catch (e) {}
    }
    return res.json({ error: resultado.error, whatsapp: chat.WHATSAPP, id: convId });
  }

  const ultimaPregunta = [...historial].reverse().find(m => m && m.rol !== 'bot');
  chatLog.registrar({
    id: convId,
    pregunta: ultimaPregunta ? ultimaPregunta.texto : '',
    respuesta: resultado.texto,
    ip: ipDe(req),
    ua: req.headers['user-agent'],
    ruta
  }).then(conv => chatLog.programarAviso(conv, false))
    .catch(e => console.error('[chat] registro:', e.message));

  res.json({ texto: resultado.texto, id: convId });
});

// El cliente apretó "Hablar con una persona": lo marcamos y avisamos al tiro.
router.post('/chat/escalar', async (req, res) => {
  const { id } = req.body || {};
  if (typeof id === 'string') {
    chatLog.marcarEscalado(id).catch(e => console.error('[chat] escalar:', e.message));
  }
  res.json({ ok: true, whatsapp: chat.WHATSAPP });
});

// Panel: leer las conversaciones. Protegido con STOCK_KEY, igual que el resto
// de los endpoints de administración.
router.get('/admin/chats', async (req, res) => {
  const clave = (process.env.STOCK_KEY || '').trim();
  if (!clave) return res.status(404).json({ error: 'No disponible' });
  if ((req.query.clave || '') !== clave) return res.status(403).json({ error: 'Clave incorrecta' });
  try {
    const limite = Math.min(300, Math.max(1, parseInt(req.query.limite, 10) || 100));
    res.json({ conversaciones: await chatLog.listar(limite) });
  } catch (e) {
    console.error('[chat] admin:', e.message);
    res.status(500).json({ error: 'No se pudieron leer las conversaciones' });
  }
});

module.exports = router;
