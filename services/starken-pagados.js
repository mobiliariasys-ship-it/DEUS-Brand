'use strict';
// Envíos que el dueño acaba de pagar en starken.cl, avisados solos (pedido del
// dueño, 15-dic-2026: «quiero que se haga en automático»).
//
// Al pagar desde «Paga en línea», Starken no manda el correo «Solicitud
// creada» con las etiquetas (solo la boleta, con los N° cortados y sin
// nombres), así que el servidor no se enteraba. El script de Tampermonkey
// del navegador del dueño (deus-starken.user.js) lee en starken.cl, al
// terminar el pago, cada envío pagado con su N° de orden de flete y su
// destinatario, y lo manda acá con la clave del panel. Esos envíos quedan
// como «contado» (pagados por el dueño) y services/aviso-seguimiento.js le
// manda a cada comprador su N° si calza con UN solo pedido pagado.
//
// Al servidor solo llega N° OF, destinatario y comuna, como en las etiquetas.

const ESTADO = 'starken-pagados.json';
const MAX_ENVIOS = 60;
const OF = /^\d{6,12}$/;

const corto = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

/** Lo que manda el script → filas para envios-starken.agregarEtiquetas. */
function filasDePagados(envios, hoy) {
  const vistos = new Set();
  const filas = [];
  for (const e of Array.isArray(envios) ? envios.slice(0, MAX_ENVIOS) : []) {
    const of = String((e && e.of) || '').replace(/\D/g, '');
    const cliente = corto(e && e.destinatario, 60);
    if (!OF.test(of) || vistos.has(of) || !/[a-zñáéíóú]/i.test(cliente)) continue;
    vistos.add(of);
    filas.push({ of, cliente, comuna: corto(e.comuna, 40), emision: hoy, pago: 'contado' });
  }
  return filas;
}

/** Solo cuentas del último pago recibido, para /admin/metricas/envios. */
function servicio({ load, save, ahora = () => Date.now() }) {
  let st = null;
  async function cargar() {
    if (!st) {
      const d = await Promise.resolve(load(ESTADO, null)).catch(() => null);
      st = d && typeof d === 'object' ? d : { pagos: 0, envios: 0, ultimo: null };
    }
    return st;
  }
  return {
    async anotar({ recibidos, enviados, dudosos, motivo }) {
      await cargar();
      st.pagos++;
      st.envios += recibidos;
      st.ultimo = { at: new Date(ahora()).toISOString(), recibidos, enviados, dudosos, motivo: motivo || null };
      await Promise.resolve(save(ESTADO, st)).catch(e => console.error('[starken-pagados] guardar:', e.message));
    },
    async estado() { return Object.assign({}, await cargar()); },
  };
}

module.exports = { filasDePagados, servicio, ESTADO };
