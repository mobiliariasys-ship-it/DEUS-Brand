'use strict';
// El chat de la tienda (www.deusbrand.cl) le cuenta al cliente dónde va su
// pedido (pedido del dueño, 12-dic-2026: «que la gente pueda preguntar en qué
// estado se encuentra su pedido y que le diga una actualización breve…»).
//
// La búsqueda la hace el SERVIDOR, no el modelo: el bot nunca ve la lista de
// envíos ni de clientes. De lo que el cliente escribió en el chat se sacan:
//   - el N° de seguimiento de Starken (la orden de flete, OF), que le llega en
//     el correo «📦 Tu DEUS Band va en camino — N° …»; o
//   - el N° de pedido (al pie del correo «Recibimos tu compra»: «Pedido» y 8
//     caracteres) JUNTO con el correo con que compró. Los dos tienen que calzar
//     con la misma compra: un N° de pedido solo no basta.
// Y al bot le llega solo lo que se le puede contar a ese cliente: estado, qué
// significa, desde cuándo, cuándo se estima que llega, la comuna de destino y
// el link de seguimiento de Starken (lo mismo que muestra Starken a quien
// tenga el N°). Nunca el nombre, la dirección, el teléfono, el RUT, el monto
// ni nada de otro cliente.

const llegada = require('./llegada-starken');
const { hoyChile, cruzarPedidos, estadoCanon } = require('./envios-starken');

const TZ = 'America/Santiago';
const DIA = 86400000;
const MENSAJES = 6;            // mensajes del cliente que se miran (los más nuevos)
const MAX_ENVIOS = 2;          // envíos que se le cuentan de una vez
const DIAS_PEDIDOS = 60;       // compras que se cruzan con los envíos

const terminado = e => e === 'Entregado' || e === 'Anulado';
const soloDigitos = s => String(s == null ? '' : s).replace(/\D/g, '');
const correoDe = s => String(s == null ? '' : s).trim().toLowerCase();

/**
 * Lo que el cliente escribió que sirve para buscar: números (de 6 a 13 cifras,
 * aunque los escriba con espacios, puntos o guiones) y correos.
 * @param {Array<{rol: string, texto: string}>} historial
 */
function extraer(historial) {
  const textos = (Array.isArray(historial) ? historial : [])
    .filter(m => m && m.rol !== 'bot' && typeof m.texto === 'string')
    .slice(-MENSAJES).map(m => m.texto.slice(0, 600));
  const numeros = [], correos = [];
  const sumar = (lista, x) => { if (x && !lista.includes(x)) lista.push(x); };
  for (const t of textos) {
    for (const c of t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []) sumar(correos, correoDe(c));
    const sinCorreos = t.replace(/[^\s@]+@[^\s@]+/g, ' ');
    // «284 267 564» o «28.426.7564» van juntos; cada pedazo suelto también cuenta.
    for (const grupo of sinCorreos.match(/\d(?:[\d .-]*\d)?/g) || []) {
      const junto = soloDigitos(grupo);
      if (junto.length >= 6 && junto.length <= 13) sumar(numeros, junto);
      for (const pedazo of grupo.split(/\s+/)) {
        const d = soloDigitos(pedazo);
        if (d.length >= 6 && d.length <= 13) sumar(numeros, d);
      }
    }
  }
  return { numeros: numeros.slice(-8), correos: correos.slice(-3) };
}

// «hoy a las 17:46», «ayer a las 9:05» o «el mié 9-dic a las 11:20».
const SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function cuando(iso, ahora) {
  const t = Date.parse(iso);
  if (isNaN(t)) return null;
  const dia = hoyChile(t), hoy = hoyChile(ahora), ayer = hoyChile(ahora - DIA);
  const hora = new Intl.DateTimeFormat('es-CL', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t));
  return (dia === hoy ? 'hoy' : dia === ayer ? 'ayer' : 'el ' + diaCorto(dia)) + ' a las ' + hora;
}
function diaCorto(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return SEMANA[d.getUTCDay()] + ' ' + d.getUTCDate() + '-' + MESES[d.getUTCMonth()];
}

/** Un envío guardado (services/envios-starken.js) → lo que se le cuenta al cliente. */
function vistaEnvio(f, { ahora, reales }) {
  const hoy = hoyChile(ahora);
  const al = f.visto ? f.estadoAl || f.visto : null;
  const estado = al && f.estado ? estadoCanon(f.estado) : null;
  const est = llegada.estimar({
    estado: estado || undefined, emision: f.emision, comuna: f.comuna, entrega: f.entrega,
    estadoDia: al ? hoyChile(Date.parse(al)) : undefined, entregado: f.entregado
  }, { hoy, reales });
  const o = { seguimiento: f.of };
  if (est.destino) o.destino = est.destino;
  if (f.emision) o.despachado = f.emision === hoy ? 'hoy' : 'el ' + diaCorto(f.emision);
  if (estado) {
    o.estado = estado;
    if (est.significa) o.significa = est.significa;
    o.estadoAl = cuando(al, ahora);
  } else {
    // Solo la etiqueta: se sabe que salió, no en qué va.
    o.estado = 'despachado: Starken ya tiene su orden de flete (todavía no tengo el último movimiento)';
  }
  if (estado === 'Entregado') o.llegada = est.entregadoA ? 'entregado ' + est.entregadoA.replace(/^lo más tarde /, '') : 'entregado';
  else if (estado === 'Anulado') o.llegada = 'sin entrega: la orden de flete se anuló';
  else if (estado === 'Contacto/Término') o.llegada = 'sin fecha: hay que coordinar la entrega con Starken';
  else if (est.estimada) o.llegada = /^ya debería/.test(est.estimada) ? 'ya debería haber llegado' : 'se estima ' + est.estimada;
  // Lo que hay que advertirle (sin las notas internas para el dueño).
  if (estado === 'Contacto/Término') o.ojo = 'no se pudo entregar: que revise el seguimiento de Starken y apriete «Hablar con una persona» para coordinarlo';
  else if (estado === 'Anulado') o.ojo = 'que apriete «Hablar con una persona» para revisarlo';
  else if (!terminado(estado) && est.ojo && (/^ya debería/.test(est.estimada || '') || /^con el estado del/.test(est.ojo))) {
    // El último estado que se sabe es viejo: no se le da una fecha nueva.
    o.llegada = 'ya debería haber llegado según el plazo de su zona';
    o.ojo = 'puede que ya esté entregado: que lo confirme en el seguimiento de Starken; si no le ha llegado, que apriete «Hablar con una persona»';
  } else if (!terminado(estado) && est.ojo && /atrasado/.test(est.ojo)) {
    o.ojo = 'va más lento que el plazo normal de su zona; si se pasa de la nueva fecha, que apriete «Hablar con una persona»';
  }
  o.link = llegada.linkSeguimiento(f.of);
  return o;
}

// La compra que calza con el N° de pedido Y el correo (tickets del sorteo:
// services/metrics.js, uno por cada pago confirmado de Flow, Webpay o Mercado Pago).
function compraDe(tickets, numeros, correos) {
  if (!numeros.length || !correos.length) return null;
  const lista = (Array.isArray(tickets) ? tickets : []).filter(t => t && t.orden && t.email);
  for (let i = lista.length - 1; i >= 0; i--) {
    const t = lista[i];
    if (!correos.includes(correoDe(t.email))) continue;
    const orden = soloDigitos(t.orden);
    if (orden.length >= 6 && numeros.some(n => n.length >= 6 && (orden === n || orden.endsWith(n)))) return t;
  }
  return null;
}

// El envío de Starken de esa compra: el N° anotado en el pedido (/envio/despachado)
// o, si no, el mismo cruce que usa el panel (mismo cliente, emitido desde el
// día de la compra hasta 21 días después; cada envío sirve para una compra).
function envioDeCompra(compra, { tickets, pedidos, filas, ahora }) {
  const porOf = new Map((filas || []).map(f => [f.of, f]));
  const t0 = Date.parse(compra.fecha);
  const delMismoCorreo = (Array.isArray(pedidos) ? pedidos : []).filter(p => p && p.envio && p.envio.numero &&
    correoDe(p.customer && p.customer.email) === correoDe(compra.email) && !isNaN(Date.parse(p.created_at)));
  const anotado = delMismoCorreo.filter(p => Math.abs(Date.parse(p.created_at) - t0) < 3 * DIA)
    .sort((a, b) => Math.abs(Date.parse(a.created_at) - t0) - Math.abs(Date.parse(b.created_at) - t0))[0];
  if (anotado) {
    const of = soloDigitos(anotado.envio.numero);
    return porOf.get(of) || { of, emision: hoyChile(Date.parse(anotado.envio.fecha || anotado.created_at)), comuna: anotado.shipping && anotado.shipping.address && anotado.shipping.address.commune };
  }
  const desde = ahora - DIAS_PEDIDOS * DIA;
  const recientes = (Array.isArray(tickets) ? tickets : []).filter(t => t && t.nombre && Date.parse(t.fecha) >= desde);
  if (!recientes.includes(compra)) recientes.push(compra);
  const cruce = cruzarPedidos(recientes.map(t => ({ fecha: t.fecha, nombre: t.nombre })), filas);
  return cruce[recientes.indexOf(compra)] || null;
}

/**
 * Busca lo que el cliente pidió saber. Nunca lanza.
 * @param {Array} historial  el del chat ({rol, texto})
 * @param {object} d  { filas: envíos guardados, tickets: compras pagadas, pedidos: los de server.js, ahora }
 * @returns {null | {tipo: 'envio'|'compra'|'noEncontrado'|'faltaNumero', ...}}
 */
function consultar(historial, { filas = [], tickets = [], pedidos = [], ahora = Date.now() } = {}) {
  try {
    const { numeros, correos } = extraer(historial);
    if (!numeros.length && !correos.length) return null;
    const lista = Array.isArray(filas) ? filas : [];
    const reales = llegada.plazosReales(lista);
    const porOf = new Map(lista.map(f => [f.of, f]));

    // 1. Un N° de seguimiento de Starken.
    const envios = numeros.filter(n => porOf.has(n)).slice(-MAX_ENVIOS).map(n => vistaEnvio(porOf.get(n), { ahora, reales }));
    if (envios.length) return { tipo: 'envio', envios };

    // 2. N° de pedido + el correo de la compra.
    const compra = compraDe(tickets, numeros, correos);
    if (compra) {
      const o = { tipo: 'compra', pagado: 'el ' + diaCorto(hoyChile(Date.parse(compra.fecha))) };
      const f = envioDeCompra(compra, { tickets, pedidos, filas: lista, ahora });
      if (f) o.envios = [vistaEnvio(f, { ahora, reales })];
      else o.diasHabilesDesdeElPago = llegada.habilesEntre(hoyChile(Date.parse(compra.fecha)), hoyChile(ahora));
      return o;
    }
    if (!numeros.length) return { tipo: 'faltaNumero' };
    // Sin calce no se dice si el número es un pedido de otra persona: un N° de
    // pedido solo, sin su correo, sale igual que uno que no existe.
    return { tipo: 'noEncontrado', numeros: numeros.slice(-2), conCorreo: correos.length > 0 };
  } catch (e) {
    console.error('[envio-cliente]', e.message);
    return null;
  }
}

const lineaEnvio = (e, i, n) => [
  n > 1 ? `Envío ${i + 1}:` : null,
  `- N° de seguimiento (orden de flete de Starken): ${e.seguimiento}`,
  e.destino ? `- Destino: ${e.destino}` : null,
  e.despachado ? `- Despachado (orden de flete emitida): ${e.despachado}` : null,
  `- Estado: ${e.estado}${e.significa ? ' — ' + e.significa : ''}${e.estadoAl ? ` (así estaba ${e.estadoAl})` : ''}`,
  e.llegada ? `- Llegada: ${e.llegada}` : null,
  e.ojo ? `- Ojo: ${e.ojo}` : null,
  `- Seguimiento en vivo: ${e.link}`
].filter(Boolean).join('\n');

/** El bloque que va al bot (prompt del sistema, aparte del que se cachea). */
function bloque(r) {
  if (!r) return null;
  const titulo = '# Consulta de envío (datos del sistema de la tienda, no del cliente)\n';
  if (r.tipo === 'envio') {
    return titulo + 'El cliente dio su N° de seguimiento. Esto es lo que sabe la tienda de ese envío:\n' +
      r.envios.map((e, i) => lineaEnvio(e, i, r.envios.length)).join('\n\n');
  }
  if (r.tipo === 'compra') {
    const base = titulo + `El N° de pedido y el correo calzan con una compra pagada ${r.pagado}.\n`;
    if (r.envios) return base + 'Ya salió por Starken:\n' + lineaEnvio(r.envios[0], 0, 1);
    return base + `Todavía no tengo su N° de seguimiento de Starken (lleva ${r.diasHabilesDesdeElPago} día(s) hábil(es) desde el pago; puede que ya haya salido y todavía no se cargue). ` +
      'Dile que su compra está confirmada, que aún no tienes su N° de seguimiento y que cuando sale le llega un correo «Tu DEUS Band va en camino» con ese N°. ' +
      (r.diasHabilesDesdeElPago >= 3 ? 'Como ya pasaron varios días hábiles, ofrécele «Hablar con una persona» para que lo revisen.' : 'No le des una fecha de despacho.');
  }
  if (r.tipo === 'faltaNumero') {
    return titulo + 'El cliente dio un correo pero ningún número. Para buscar su pedido necesitas su N° de seguimiento de Starken o su N° de pedido (con el correo no basta).';
  }
  const ultimo = r.numeros[r.numeros.length - 1];
  const sinCorreo = 'No calza con ningún N° de seguimiento. Si es su N° de pedido, pídele también el correo con que compró (sin el correo no se busca una compra). ';
  const conCorreo = 'Puede estar mal escrito, ser muy reciente o no ser de Starken. ';
  return titulo + `No encontré ningún envío ${r.conCorreo ? 'ni compra ' : ''}con ${r.numeros.length > 1 ? 'los números' : 'el número'} ${r.numeros.join(' / ')}${r.conCorreo ? ' y ese correo' : ''}. ` +
    (r.conCorreo ? conCorreo : sinCorreo) +
    'Dónde están: el N° de seguimiento viene en el correo «Tu DEUS Band va en camino»; el N° de pedido, al final del correo «Recibimos tu compra». ' +
    'Si no aparece, ofrécele «Hablar con una persona».' +
    (ultimo.length >= 8 && ultimo.length <= 12 ? ' Si es un N° de Starken, también lo puede ver en ' + llegada.linkSeguimiento(ultimo) + ' .' : '');
}

module.exports = { extraer, consultar, bloque, vistaEnvio };
