'use strict';
// Comprar con pocos datos (pedido del dueño, 26-dic-2026: «permite que pase la compra igual … con que tenga
// el número puedo pedirle los datos después»; y después, «unos nombre y teléfono, otros nombre y correo»).
//
// Para pagar basta una forma de contactarlo: un teléfono o un correo. Lo que falte se pide después: en la
// página de pago exitoso (datos.js), en su correo de confirmación si dejó uno, y el dueño se lo puede pedir
// con el botón de su correo «Pago confirmado» o desde Pedidos del panel.
//
// Cada pedido incompleto lleva una clave al azar (claveDatos): con ella, y solo con ella, se completan los
// datos de ESE pedido. Desde afuera nunca se leen los que ya están: solo se dice cuáles faltan.

const crypto = require('crypto');
const correo_ = require('./correo');
const { CHILE } = require('./comunas-chile');
const lugar_ = require('./lugar');

const SITIO = 'https://deusbrand.cl';
const FALTA_CONTACTO = 'Escribe tu teléfono o tu correo para poder pagar: con eso te contactamos por tu pedido.';
const MAX_VECES = 6; // cuántas veces se pueden corregir los datos de un pedido

const texto = (x, max) => String(x == null ? '' : x).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const telefonoUsable = t => String(t || '').replace(/\D/g, '').length >= 8;
const direccionCompleta = a => !!(a && texto(a.region, 90) && texto(a.commune, 90) && texto(a.address, 200));

// Lo que hace falta para despachar.
function faltantes(pedido) {
  const f = [];
  if (!texto(pedido && pedido.customer && pedido.customer.name, 90)) f.push('nombre');
  if (!telefonoUsable(pedido && pedido.customer && pedido.customer.phone)) f.push('telefono'); // Starken lo pide
  if (!direccionCompleta(pedido && pedido.shipping && pedido.shipping.address)) f.push('direccion');
  return f;
}
// Con todo menos el teléfono se puede despachar igual (si Starken lo pide, el dueño pone el suyo).
const sePuedeDespachar = faltan => faltan.every(k => k === 'telefono');
// Lo que se le pide al cliente después de pagar: lo de despachar (con el RUT, opcional: sirve en Starken) y, si no
// lo dejó, el correo.
function porPedir(pedido) {
  const f = faltantes(pedido), c = (pedido && pedido.customer) || {};
  return f.concat(f.length && !texto(c.rut, 20) ? ['rut'] : [], correo_.delCliente(c.email) ? [] : ['correo']);
}
const DICE = { nombre: 'nombre', telefono: 'teléfono', direccion: 'dirección', correo: 'correo' };
function describir(lista) {
  const l = lista.map(k => DICE[k] || k);
  return l.length > 1 ? l.slice(0, -1).join(', ') + ' y ' + l[l.length - 1] : (l[0] || '');
}

// El correo de un pedido: el que escribió o, si lo dejó en blanco (o mal escrito) y trae un código de la
// ruleta, el que ganó ese código. delCodigo: no lo escribió él (la confirmación va sin la dirección).
// malEscrito: lo que puso, para que el dueño lo vea en su correo y lo pueda corregir.
async function correoDelPedido(escrito, codigo) {
  const suyo = correo_.delCliente(escrito);
  const r = { correo: suyo, delCodigo: false, malEscrito: suyo ? '' : texto(escrito, 120) };
  if (suyo || !codigo) return r;
  try {
    r.correo = correo_.delCliente(await require('./ruleta').servicio().correoDeCodigo(codigo));
    r.delCodigo = !!r.correo;
  } catch (e) { console.error('[datos-envio] correo del código:', e.message); }
  return r;
}

// Al crear el pago: si falta algo, el pedido lleva su clave para completarlo después.
function preparar(pedido, ref) {
  if (porPedir(pedido).length) { pedido.refDatos = String(ref); pedido.claveDatos = crypto.randomBytes(16).toString('hex'); }
  if (faltantes(pedido).length) pedido.faltaba = true; // pagó (o va a pagar) sin algo que hace falta para despachar
  return pedido;
}
const conClave = p => !!(p && p.refDatos && p.claveDatos);
// Para la vuelta de la pasarela a success.html; '' si no hay nada que pedir.
function parametros(pedido) {
  return conClave(pedido) && porPedir(pedido).length ? `&p=${encodeURIComponent(pedido.refDatos)}&d=${pedido.claveDatos}` : '';
}
// El link para el cliente. Va después del #: no llega a los registros del servidor ni a los píxeles.
function link(pedido) {
  return conClave(pedido) ? `${SITIO}/datos.html#p=${encodeURIComponent(pedido.refDatos)}&d=${pedido.claveDatos}` : '';
}
// El mensaje del dueño para pedírselos, ya escrito: por WhatsApp o, si solo dejó su correo, por correo.
function mensajeWhatsApp(pedido) {
  const nombre = texto(pedido && pedido.customer && pedido.customer.name, 90).split(' ')[0];
  const que = describir(faltantes(pedido)), url = link(pedido);
  return `Hola${nombre ? ' ' + nombre : ''}, te escribo de DEUS Band 🖤 Tu pago está confirmado. Para enviarte tu pedido solo falta tu ${que}.` +
    (url ? ` Lo completas acá en un minuto: ${url}` : ' ¿Me lo mandas por acá?');
}
function linkCorreo(pedido) {
  const e = correo_.delCliente(pedido && pedido.customer && pedido.customer.email);
  return e ? `mailto:${e}?subject=${encodeURIComponent('Falta un dato para enviarte tu DEUS Band')}&body=${encodeURIComponent(mensajeWhatsApp(pedido))}` : '';
}

// ── Dónde están los pedidos ──
// Cada medio de pago sabe encontrar y guardar los suyos:
// { buscar(ref) → pedido o null, guardar(ref, pedido), todos() → los que tiene }.
const fuentes = [];
function fuente(f) { fuentes.push(f); }
async function buscar(ref) {
  const r = String(ref || '').slice(0, 80);
  if (!r) return null;
  for (const f of fuentes) {
    const pedido = await f.buscar(r);
    if (pedido) return { pedido, guardar: () => f.guardar(r, pedido) };
  }
  return null;
}
async function autorizar(ref, clave) {
  const x = await buscar(ref);
  const a = Buffer.from(String((x && x.pedido.claveDatos) || '')), b = Buffer.from(String(clave || ''));
  return x && a.length === 32 && a.length === b.length && crypto.timingSafeEqual(a, b) ? x : null;
}

// Pagó: queda anotado en el pedido, para mandarle al dueño el despacho completo cuando lleguen los datos.
async function pagado(ref, pago) {
  const x = await buscar(ref);
  if (!x || !conClave(x.pedido)) return false;
  x.pedido.pago = { id: String(pago.id), monto: Number(pago.monto) || 0 };
  await x.guardar();
  return true;
}

// Los últimos 30 días de compras con pocos datos (panel del dueño): a quién le falta algo para despachar,
// del más nuevo al más viejo, y cuántos ya lo completaron solos.
const PENDIENTES_DIAS = 30;
async function pendientes(ahora = Date.now()) {
  const listas = await Promise.all(fuentes.map(async f => {
    try { return f.todos ? await f.todos() : []; } catch (e) { console.error('[datos-envio] pendientes:', e.message); return []; }
  }));
  const pagaron = [].concat(...listas).filter(p => p && p.pago && conClave(p) && p.faltaba && ahora - Date.parse(p.created_at) < PENDIENTES_DIAS * 86400000);
  const faltan = pagaron.filter(p => faltantes(p).length && !p.envio);
  return {
    dias: PENDIENTES_DIAS, pagaron: pagaron.length, completaron: pagaron.filter(p => !faltantes(p).length).length,
    lista: faltan.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(p => ({
      fecha: p.created_at, monto: p.pago.monto, medio: p.method === 'Flow' ? 'Webpay' : 'Mercado Pago',
      nombre: texto(p.customer && p.customer.name, 90), telefono: texto(p.customer && p.customer.phone, 40), correo: correo_.delCliente(p.customer && p.customer.email),
      falta: describir(faltantes(p)), mensaje: mensajeWhatsApp(p), porCorreo: linkCorreo(p)
    }))
  };
}

// Qué le falta a un pedido, para la página. Sin ningún dato suyo.
async function consultar({ p, d } = {}) {
  const x = await autorizar(p, d);
  if (!x) return null;
  return { pide: porPedir(x.pedido), listo: !faltantes(x.pedido).length, soloCorreas: !!x.pedido.soloCorreas, regiones: CHILE };
}

class ErrorDatos extends Error { constructor(m, campo) { super(m); this.campo = campo; } }

// Los datos que mandó el cliente, revisados. Acá sí se exige lo que se necesita para despachar.
function revisar(b, pedido) {
  const pide = faltantes(pedido), out = {};
  if (pide.includes('nombre') || texto(b.nombre, 90)) {
    out.name = texto(b.nombre, 90);
    if (out.name.length < 3) throw new ErrorDatos('Escribe el nombre y apellido de quien recibe.', 'nombre');
  }
  if (pide.includes('telefono') || texto(b.telefono, 40)) {
    out.phone = texto(b.telefono, 40);
    if (!telefonoUsable(out.phone)) throw new ErrorDatos('Escribe tu teléfono, con al menos 8 números.', 'telefono');
  }
  if (pide.includes('direccion') || texto(b.direccion, 200)) {
    // Se escriben a mano (services/lugar.js): si no se reconocen quedan como las puso, y con la comuna basta para
    // saber la región.
    const { region, commune } = lugar_.direccion({ region: b.region, commune: b.comuna });
    if (region.length < 3) throw new ErrorDatos('Escribe tu región.', 'region');
    if (commune.length < 3) throw new ErrorDatos('Escribe tu comuna.', 'comuna');
    const calle = texto(b.direccion, 200);
    if (calle.length < 4) throw new ErrorDatos('Escribe tu calle y número.', 'direccion');
    out.address = { region, commune, address: calle };
  }
  const escrito = texto(b.correo, 254);
  if (escrito) {
    out.email = correo_.delCliente(escrito);
    if (!out.email) throw new ErrorDatos('Revisa tu correo: ¿está bien escrita la terminación (.com)?', 'correo');
  }
  if (texto(b.rut, 20)) out.rut = texto(b.rut, 20);
  return out;
}

// Completa los datos de un pedido. alCompletar(pedido, { correoNuevo }) corre solo si ya está pagado.
async function completar(b = {}, alCompletar = null) {
  const x = await autorizar(b.p, b.d);
  if (!x) return null;
  const pedido = x.pedido;
  if ((pedido.vecesDatos || 0) >= MAX_VECES) throw new ErrorDatos('Ya tenemos tus datos. Si quieres cambiarlos, escríbenos por WhatsApp.');
  const n = revisar(b, pedido);
  const correoNuevo = !!n.email && !correo_.delCliente(pedido.customer && pedido.customer.email);
  pedido.customer = Object.assign({}, pedido.customer, n.name && { name: n.name }, n.phone && { phone: n.phone }, n.email && { email: n.email }, n.rut && { rut: n.rut });
  if (n.address) pedido.shipping = Object.assign({ carrier: 'Starken', cost: 0 }, pedido.shipping, { address: n.address });
  pedido.vecesDatos = (pedido.vecesDatos || 0) + 1;
  await x.guardar();
  if (pedido.pago && alCompletar) await alCompletar(pedido, { correoNuevo });
  return { ok: true, nombre: (pedido.customer.name || '').split(' ')[0], comuna: (pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune) || '' };
}

module.exports = { FALTA_CONTACTO, MAX_VECES, ErrorDatos, telefonoUsable, direccionCompleta, faltantes, sePuedeDespachar, porPedir, describir, correoDelPedido, preparar, parametros, link, mensajeWhatsApp, linkCorreo, fuente, buscar, pagado, pendientes, consultar, completar };
