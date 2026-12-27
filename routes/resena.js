'use strict';
// La reseña que deja un comprador desde el correo que se la pide (services/pedir-resena.js). Todo va por POST: la
// clave de su pedido no queda en los registros ni en el historial. Queda por aprobar en el panel.
const express = require('express');
const { ipDe } = require('../services/seguridad');
const { ErrorPedir } = require('../services/pedir-resena');
const { ErrorResena } = require('../services/resenas');

// Como mucho `max` pedidos por IP cada 10 minutos.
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
const NO_ESTA = 'Este link no está completo. Ábrelo de nuevo desde tu correo.';

/** @param {object} o { pedir: el servicio de pedir-resena, alLlegar: (reseña, foto) => aviso al dueño } */
module.exports = function rutas({ pedir, alLlegar = () => {} }) {
  const router = express.Router();
  router.post('/resena/pedido', freno(40), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const r = await pedir.consultar(req.body || {});
      if (!r) return res.status(404).json({ error: NO_ESTA });
      res.json(r);
    } catch (e) { console.error('[resena] consultar:', e.message); res.status(500).json({ error: 'No pudimos abrirla. Intenta de nuevo.' }); }
  });
  router.post('/resena/enviar', freno(12), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const b = req.body || {}, r = await pedir.recibir(b);
      if (!r) return res.status(404).json({ error: NO_ESTA });
      if (r.resena) try { alLlegar(r.resena, b.foto || null); } catch (e) { console.error('[resena] aviso:', e.message); }
      res.json({ ok: true, yaEnvio: !!r.yaEnvio });
    } catch (e) {
      if (e instanceof ErrorPedir || e instanceof ErrorResena) return res.status(400).json({ error: e.message, campo: e.campo || (/foto|imagen|archivo/i.test(e.message) ? 'foto' : undefined) });
      console.error('[resena] enviar:', e.message);
      res.status(500).json({ error: 'No pudimos guardarla. Intenta de nuevo.' });
    }
  });
  return router;
};
