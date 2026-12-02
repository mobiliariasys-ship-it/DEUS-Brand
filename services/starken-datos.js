'use strict';
// Datos de un pedido listos para la pre-emisión de Starken (pedido del dueño,
// 2-dic-2026: "traspasar los datos rápido del correo a Starken").
//
// El correo de pago confirmado trae un botón "📦 Llenar en Starken" que abre
// https://www.starken.cl/crear_preemision#deus=<datos>. Los datos van en el
// "#" del link: eso no viaja al servidor de Starken, solo lo lee el marcador
// "DEUS → Starken" del navegador del dueño (ver starken.html), que llena los
// campos del formulario en cada paso.
//
// Acá se dejan en el formato que pide Starken: nombre y apellido por
// separado, teléfono de 9 dígitos, RUT con puntos y guion, la región sin el
// número de adelante ("2|Antofagasta" → "Antofagasta") y la dirección
// partida en calle, número y detalle (depto, casa, condominio…).

const STARKEN_URL = 'https://www.starken.cl/crear_preemision';

// "María José Pérez Soto" → { nombre: 'María José', apellido: 'Pérez Soto' }.
// Con 2 o 3 palabras, la primera es el nombre; con 4 o más, las dos primeras.
function partirNombre(completo) {
  const p = String(completo || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return { nombre: '', apellido: '' };
  const n = p.length >= 4 ? 2 : 1;
  return { nombre: p.slice(0, n).join(' '), apellido: p.slice(n).join(' ') };
}

// "+56 9 1234 5678" → "912345678" (Starken pide 9 dígitos, sin el 56).
function telefonoStarken(telefono) {
  let n = String(telefono || '').replace(/\D/g, '').replace(/^00/, '');
  if (n.startsWith('56') && n.length === 11) n = n.slice(2);
  if (n.length === 8) n = '9' + n;
  return n.length === 9 ? n : '';
}

// "12345678k" / "12.345.678-K" → "12.345.678-K". Si no parece un RUT, ''.
function rutStarken(rut) {
  const r = String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
  if (r.length < 2 || !/^\d+[0-9K]$/.test(r)) return '';
  const cuerpo = r.slice(0, -1), dv = r.slice(-1);
  if (cuerpo.length < 6 || cuerpo.length > 8) return '';
  return cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
}

// "2|Antofagasta" → "Antofagasta" (el checkout guarda el código adelante).
const regionStarken = region => String(region || '').replace(/^\s*\d+\s*\|\s*/, '').trim();

// Dirección en calle / número / detalle. El número es el último número
// antes de palabras como depto, casa o condominio (lo que sigue es el
// detalle). Ejemplos:
//   "Pasaje Los Olmos 3224" → calle "Pasaje Los Olmos", número "3224"
//   "Calle 5 sur 0412 condominio los andes 2 casa 17" → "Calle 5 sur" · "0412" · "condominio los andes 2 casa 17"
// Si no hay número, todo queda en calle (el dueño lo completa en Starken).
const DETALLE = /^(depto\.?|dpto\.?|departamento|dep\.?|casa|block|blk\.?|torre|condominio|cond\.?|oficina|of\.?|villa|pobl\.?|poblacion|población|piso|local|parcela|lote|sitio|interior|int\.?)$/i;
function partirDireccion(direccion) {
  const t = String(direccion || '').replace(/\s+/g, ' ').trim().replace(/,/g, ' , ').split(' ').filter(Boolean);
  let fin = t.findIndex((x, i) => i > 0 && (DETALLE.test(x) || x === ','));
  if (fin < 0) fin = t.length;
  let k = -1;
  for (let i = fin - 1; i > 0; i--) {
    if (/^(#|n°|nº|no\.?|n\.)?\d+[a-z]?$/i.test(t[i])) { k = i; break; }
  }
  const limpio = a => a.join(' ').replace(/\s+,/g, ',').replace(/^[,\s]+|[,\s]+$/g, '').trim();
  if (k < 0) return { calle: limpio(t), numero: '', detalle: '' };
  // "Pje. 7 N° 456": el "N°" suelto antes del número no es parte de la calle.
  const antes = k > 1 && /^(#|n°|nº|no\.?|n\.|nro\.?|n[uú]mero)$/i.test(t[k - 1]) ? k - 1 : k;
  return { calle: limpio(t.slice(0, antes)), numero: t[k].replace(/^(#|n°|nº|no\.?|n\.)/i, ''), detalle: limpio(t.slice(k + 1)) };
}

function datosStarken(pedido) {
  const c = (pedido && pedido.customer) || {};
  const dir = (pedido && pedido.shipping && pedido.shipping.address) || {};
  const { nombre, apellido } = partirNombre(c.name);
  const { calle, numero, detalle } = partirDireccion(dir.address);
  return {
    rut: rutStarken(c.rut),
    nombre,
    apellido,
    email: String(c.email || '').trim(),
    telefono: telefonoStarken(c.phone),
    region: regionStarken(dir.region),
    comuna: String(dir.commune || '').trim(),
    calle,
    numero,
    detalle,
  };
}

// El link del botón. base64url del JSON (sin + / =, que algunos clientes de
// correo cambian en los links).
function linkStarken(pedido) {
  const d = datosStarken(pedido);
  if (!d.nombre && !d.calle) return '';
  const b64 = Buffer.from(JSON.stringify(d), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return STARKEN_URL + '#deus=' + b64;
}

module.exports = { STARKEN_URL, partirNombre, telefonoStarken, rutStarken, regionStarken, partirDireccion, datosStarken, linkStarken };
