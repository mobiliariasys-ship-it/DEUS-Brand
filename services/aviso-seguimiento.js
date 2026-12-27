'use strict';
// Correo al comprador con su N° de seguimiento de Starken, solo (pedido del
// dueño, 15-dic-2026: «se están enviando los correos cuando pago los envíos en
// Starken con el número de seguimiento a cada comprador?» → no salía ninguno:
// con Starken había que tocar «Avisar al cliente» a mano).
//
// Cómo: cuando el servidor anota un envío nuevo de Starken (la etiqueta que
// lee de su Gmail, services/etiquetas-starken.js, o su Dashboard de envíos) y
// ese envío calza con un pedido pagado que todavía no se avisa, le manda al
// comprador «📦 Tu DEUS Band va en camino — N° …» (enviarEnvioDespachado) y el
// pedido queda como enviado, igual que con «Avisar al cliente».
//
// Cuidados:
//  - SOLO envíos nuevos: el dueño pidió (15-dic-2026) «desde ahora no mandes
//    los números de seguimiento que ya se pagaron». La primera vez se guarda
//    la lista de los N° que ya existían (base) y esos nunca se avisan.
//  - Para no equivocarse de persona: el envío tiene que calzar con UN solo
//    pedido y el pedido con UN solo envío (el mismo cruce del panel: nombre,
//    o primer nombre y comuna, y emitido desde el día del pedido hasta 21 días
//    después). Si hay dudas no se manda y se le avisa a la IA DEUS, una vez.
//  - Solo envíos que la etiqueta dice «CONTADO» (los pagó el dueño), nunca
//    los «POR PAGAR» (pedido del dueño, 15-dic-2026). Si no se leyó cómo se
//    paga, tampoco se manda.
//  - Un correo por pedido (queda «enviado»), solo entre las 9:00 y las 22:00
//    de Chile y con el envío emitido hace 5 días o menos.

const { cruzarPedidos, mismoEnvio, hoyChile, DIAS_PARA_DESPACHAR } = require('./envios-starken');
const { pagados } = require('./pedidos-panel');

const CLAVE = 'aviso-seguimiento.json';
const RECIENTE_DIAS = 5;          // envíos emitidos hace más días no se avisan
const PEDIDOS = 60;               // se miran los últimos 60 pedidos
const MAX_POR_VUELTA = 20;
const MAX_INTENTOS = 5;           // si el correo falla 5 veces, se deja
const DIA = 86400000;
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const isoDia = t => new Date(t).toISOString().slice(0, 10);
const masDias = (iso, n) => isoDia(Date.parse(iso + 'T00:00:00Z') + n * DIA);

function datosPedido(p) {
  return {
    fecha: p.created_at,
    nombre: p.customer && p.customer.name,
    comuna: p.shipping && p.shipping.address && p.shipping.address.commune,
  };
}
// ¿Esta fila de Starken pudo ser el envío de este pedido? (emitida dentro del plazo y del mismo cliente)
function calza(dp, f) {
  const t = Date.parse(dp.fecha);
  if (isNaN(t) || !f.emision) return false;
  const dia = hoyChile(t);
  return f.emision >= dia && f.emision <= masDias(dia, DIAS_PARA_DESPACHAR) && mismoEnvio(dp, f);
}

/**
 * Qué correos mandar ahora y cuáles quedan en duda.
 * @returns {{ enviar: Array<{pedido, fila}>, dudosos: Array<{pedido, fila}> }}
 */
function elegir({ pedidos, ventas, filas, base, fallidos = {}, ahora }) {
  const ultimos = (pedidos || []).slice(-PEDIDOS);
  const pagos = pagados(ultimos, ventas); // cada venta paga un solo pedido
  const pendientes = ultimos.filter(p => {
    if (!p || !pagos.has(p)) return false;
    if (String(p.status || '').toLowerCase() === 'enviado' || p.envio) return false;
    const carrier = String((p.shipping && p.shipping.carrier) || '');
    return !carrier || /starken/i.test(carrier);
  });
  const vivas = (filas || []).filter(f => f && f.of && f.cliente && f.emision && f.estado !== 'Anulado');
  const dps = pendientes.map(datosPedido);
  const cruce = cruzarPedidos(dps, vivas);
  const desde = masDias(hoyChile(ahora), -RECIENTE_DIAS);
  const enviar = [], dudosos = [];
  cruce.forEach((f, i) => {
    if (!f || base.has(f.of) || f.pago !== 'contado' || f.emision < desde || (fallidos[f.of] || 0) >= MAX_INTENTOS) return;
    const p = pendientes[i];
    const email = String((p.customer && p.customer.email) || '').trim();
    if (!CORREO.test(email)) return;
    const pedidosDeLaFila = dps.filter(dp => calza(dp, f)).length;
    const filasDelPedido = vivas.filter(x => calza(dps[i], x)).length;
    (pedidosDeLaFila === 1 && filasDelPedido === 1 ? enviar : dudosos).push({ pedido: p, fila: f });
  });
  return { enviar, dudosos };
}

/**
 * @param {object} o
 * @param {Function} o.filas    las filas de Starken guardadas (enviosStarken.filasEnMemoria)
 * @param {Function} o.pedidos  los pedidos de la tienda
 * @param {Function} o.ventas   las ventas para saber si un pedido de MercadoPago se pagó
 * @param {Function} o.enviar   (pedido, fila) → true si el correo salió
 * @param {Function} o.marcar   (pedido, fila) → deja el pedido como enviado
 * @param {Function} [o.novedad]  aviso a la IA DEUS
 * @param {Function} [o.enHorario] t → ¿se pueden mandar correos a esta hora?
 */
function crear({ load, save, ahora = () => Date.now(), filas, pedidos, ventas, enviar, marcar, novedad = () => {}, enHorario = () => true }) {
  let st = null, corriendo = null;
  async function cargar() {
    if (st) return st;
    const e = await load(CLAVE, null);
    if (e && Array.isArray(e.base)) { st = e; return st; }
    // Primera vez: los envíos que ya están (pagados antes de esto) no se avisan.
    const fs = filas();
    if (!fs.length) return null;
    st = { desde: new Date(ahora()).toISOString(), base: fs.map(f => f.of), enviados: 0, ultimo: null, fallidos: {}, dudosos: [] };
    await save(CLAVE, st);
    return st;
  }
  async function revisar() {
    if (corriendo) return corriendo;
    corriendo = (async () => {
      const s = await cargar();
      if (!s) return { ok: false, motivo: 'todavía no hay envíos de Starken cargados' };
      if (!enHorario(ahora())) return { ok: true, enviados: 0, motivo: 'fuera de horario' };
      const r = elegir({ pedidos: pedidos(), ventas: ventas(), filas: filas(), base: new Set(s.base), fallidos: s.fallidos, ahora: ahora() });
      let enviados = 0, cambio = false;
      const ofs = [];
      for (const { pedido, fila } of r.enviar.slice(0, MAX_POR_VUELTA)) {
        let ok = false;
        try { ok = await enviar(pedido, fila); } catch (e) { ok = false; }
        if (ok) {
          marcar(pedido, fila);
          enviados++; s.enviados++; s.ultimo = new Date(ahora()).toISOString();
          ofs.push(fila.of);
          delete s.fallidos[fila.of];
        } else s.fallidos[fila.of] = (s.fallidos[fila.of] || 0) + 1;
        cambio = true;
      }
      const nuevos = r.dudosos.filter(d => !s.dudosos.includes(d.fila.of));
      if (nuevos.length) {
        s.dudosos = s.dudosos.concat(nuevos.map(d => d.fila.of)).slice(-200);
        cambio = true;
        const quienes = nuevos.map(d => String((d.pedido.customer && d.pedido.customer.name) || '').split(' ')[0] + ' (N° ' + d.fila.of + ')').join(', ');
        try {
          await novedad({ tipo: 'envios', texto: 'No le mandé el correo con su N° de seguimiento de Starken a ' + quienes + ': el envío calza con más de un pedido, o el pedido con más de un envío. Que lo revise en Pedidos y use «Avisar al cliente» con el N° correcto.' });
        } catch (e) { /* sin IA */ }
      }
      if (cambio) await save(CLAVE, s);
      return { ok: true, enviados, ofs, dudosos: r.dudosos.length, ofsDudosos: r.dudosos.map(d => d.fila.of) };
    })().finally(() => { corriendo = null; });
    return corriendo;
  }
  return {
    revisar,
    /** Solo cuentas, para /admin/metricas/envios. */
    async estado() {
      const s = await cargar();
      if (!s) return { activo: false };
      return { activo: true, desde: s.desde, enviados: s.enviados, ultimo: s.ultimo, dudosos: s.dudosos.length,
        fallando: Object.values(s.fallidos).filter(n => n < MAX_INTENTOS).length, dejados: Object.values(s.fallidos).filter(n => n >= MAX_INTENTOS).length };
    },
  };
}

// Revisa cada 15 minutos (y cuando entra un envío nuevo, desde server.js).
function iniciar(servicio) {
  setTimeout(() => servicio.revisar().catch(e => console.error('[aviso-seguimiento]', e.message)), 90 * 1000);
  setInterval(() => servicio.revisar().catch(e => console.error('[aviso-seguimiento]', e.message)), 15 * 60 * 1000);
}

module.exports = { crear, elegir, iniciar, calza, datosPedido, CLAVE, RECIENTE_DIAS };
