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

const { CHILE } = require('./comunas-chile');
const STARKEN_URL = 'https://www.starken.cl/crear_preemision';

// En Chile se usan dos apellidos: con 3 palabras o más, las dos últimas son
// los apellidos y lo demás el nombre. Un "de", "del", "la"… justo antes se
// suma al apellido. Ejemplos (inventados):
//   "Diego Fuentes" → Diego / Fuentes
//   "María José Pérez Soto" → María José / Pérez Soto
//   "MARÍA DEL CARMEN SOTO ROJAS" → MARÍA DEL CARMEN / SOTO ROJAS
//   "Juan Pablo De la Fuente" → Juan Pablo / De la Fuente
const PARTICULAS = /^(de|del|la|las|los|y|van|von|da|di|san)$/i;
function partirNombre(completo) {
  const p = String(completo || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return { nombre: '', apellido: '' };
  if (p.length === 1) return { nombre: p[0], apellido: '' };
  let i = p.length >= 3 ? p.length - 2 : 1;
  while (i > 1 && PARTICULAS.test(p[i - 1])) i--;
  return { nombre: p.slice(0, i).join(' '), apellido: p.slice(i).join(' ') };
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
// "RM", "Santiago", "Stgo" o "Región Metropolitana de Santiago" → "Metropolitana"
// (así lo escriben algunos clientes; en Starken no hay una región «Santiago»:
// pedido del dueño, 7-dic-2026). Y cada región con el nombre corto de la lista
// de Starken («VI O'HIGGINS», «VIII BIOBÍO»…): con «Libertador General Bernardo
// O'Higgins» el marcador escribía «bernardo» para buscarla y no la encontraba.
// El marcador de starken.html usa las MISMAS expresiones (REGION_RM y REGIONES)
// para los links de correos ya enviados.
const REGION_RM = /^(region )?(r ?m|stgo|santiago|metropolitana|de santiago|metropolitana de santiago)( de chile| chile)?$/;
const REGIONES = [
  [/arica|parinacota/, 'Arica y Parinacota'], [/tarapaca/, 'Tarapacá'], [/antofagasta/, 'Antofagasta'],
  [/atacama/, 'Atacama'], [/coquimbo/, 'Coquimbo'], [/valparaiso/, 'Valparaíso'],
  [/higgins|libertador|bernardo/, "O'Higgins"], [/maule/, 'Maule'], [/nuble/, 'Ñuble'], [/bio ?bio/, 'Biobío'],
  [/araucania/, 'La Araucanía'], [/los rios/, 'Los Ríos'], [/los lagos/, 'Los Lagos'],
  [/aysen|aisen|ibanez/, 'Aysén'], [/magallanes|antartica/, 'Magallanes'], [/metropolitana/, 'Metropolitana']
];
function regionStarken(region) {
  const r = String(region || '').replace(/^\s*\d+\s*\|\s*/, '').trim();
  const n = normal(r);
  if (REGION_RM.test(n)) return 'Metropolitana';
  const fila = REGIONES.find(([re]) => re.test(n));
  return fila ? fila[1] : r;
}

// Dirección en calle / número / detalle. El número es el último número
// antes de palabras como depto, casa o condominio (lo que sigue es el
// detalle). Ejemplos:
//   "Pasaje Los Olmos 3224" → calle "Pasaje Los Olmos", número "3224"
//   "Calle 5 sur 0412 condominio los andes 2 casa 17" → "Calle 5 sur" · "0412" · "condominio los andes 2 casa 17"
// Si no hay número, todo queda en calle (el dueño lo completa en Starken).
const DETALLE = /^(depto\.?|dpto\.?|departamento|dep\.?|casa|block|blk\.?|torre|condominio|cond\.?|oficina|of\.?|villa|pobl\.?|poblacion|población|piso|local|parcela|lote|sitio|interior|int\.?)$/i;
function partirDireccion(direccion) {
  const t = String(direccion || '').replace(/\s+/g, ' ').trim().replace(/,/g, ' , ').split(' ').filter(Boolean);
  const esNumero = x => /^(#|n°|nº|no\.?|n\.)?\d+[a-z]?$/i.test(x);
  // Solo el número, sin calle ("0921"): la calle queda vacía y el marcador avisa que falta.
  if (t.length === 1 && esNumero(t[0])) return { calle: '', numero: t[0].replace(/^(#|n°|nº|no\.?|n\.)/i, ''), detalle: '' };
  // Una coma corta la dirección solo si ya pasó el número ("Los Aromos 1234, Villa Alemana");
  // antes del número es parte de la calle ("Los Almendros, 1550").
  let fin = t.findIndex((x, i) => i > 0 && (DETALLE.test(x) || (x === ',' && t.slice(1, i).some(esNumero))));
  if (fin < 0) fin = t.length;
  let k = -1;
  for (let i = fin - 1; i > 0; i--) {
    if (esNumero(t[i])) { k = i; break; }
  }
  const limpio = a => a.join(' ').replace(/\s+,/g, ',').replace(/^[,\s]+|[,\s]+$/g, '').trim();
  if (k < 0) return { calle: limpio(t), numero: '', detalle: '' };
  // "Pje. 7 N° 456": el "N°" suelto antes del número no es parte de la calle.
  const antes = k > 1 && /^(#|n°|nº|no\.?|n\.|nro\.?|n[uú]mero)$/i.test(t[k - 1]) ? k - 1 : k;
  return { calle: limpio(t.slice(0, antes)), numero: t[k].replace(/^(#|n°|nº|no\.?|n\.)/i, ''), detalle: limpio(t.slice(k + 1)) };
}

// El número de la casa, depto u oficina, para la casilla "Casa/Departamento"
// de Starken (pedido del dueño, 2-dic-2026: "el número de casa o
// departamento u oficina en casa/departamento"). Si hay depto y casa a la
// vez, gana el depto; block, piso o local solo si no hay ninguno de esos.
//   "depto 45" → "45" · "casa B" → "B" · "of. 302" → "302"
//   "condominio los andes 2 casa 17" → "17" · "block 3 depto 21" → "21"
//   "Villa Alemana" → "" (no es un depto: se avisa para revisarlo a mano)
// El marcador de starken.html usa estas MISMAS tres expresiones (para los
// links de correos viejos, que no traen "depto"): lo cuida test/starken.test.js.
const DEPTO_1 = /(?:^|\s)(?:depto\.?|dpto\.?|departamento|dep\.?|casa|oficina|of\.?)\s*(?:n[°º]?\s*)?([a-z0-9][a-z0-9-]*)/i;
const DEPTO_2 = /(?:^|\s)(?:block|blk\.?|piso|local|torre)\s*(?:n[°º]?\s*)?([a-z0-9][a-z0-9-]*)/i;
// Solo el número, sin la palabra (pedido del dueño, 7-dic-2026: «el 1110 cuando
// queda solito le cuesta identificarlo para agregarlo a la casa o departamento»):
// "Los Aromos 22, 1110" → "1110" · "12B" · "1203-B" · "N° 302" · "B".
const DEPTO_SOLO = /^(?:(?:n[°º]?|#)\s*)?([a-z]|[a-z]?\d{1,5}[a-z]?(?:-[a-z0-9]{1,4})?)$/i;
function numeroDepto(detalle) {
  const t = String(detalle || '');
  const m = DEPTO_1.exec(t) || DEPTO_2.exec(t) || DEPTO_SOLO.exec(t.trim());
  return m ? m[1].toUpperCase() : '';
}

// Lo que sobra al final del detalle suele ser la comuna o la región repetida
// ("of 1203 Las Condes", "dpto 56, Santiago", "Quilpué chile"): no es parte de
// la casa ni del depto, así que se saca. El marcador de starken.html hace lo
// MISMO con los links de correos viejos (lo cuida test/starken.test.js).
const normal = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function sinLugar(detalle, comuna, region) {
  const t = String(detalle || '').replace(/,/g, ' , ').split(/\s+/).filter(Boolean);
  const r = normal(region).replace(/^region (de |del )?/, '');
  const fuera = [normal(comuna), r, 'region ' + r, 'region', 'chile'];
  if (/metropolitana|santiago/.test(r)) fuera.push('metropolitana', 'region metropolitana', 'rm', 'santiago');
  for (let sigue = true; sigue && t.length;) {
    sigue = false;
    if (!normal(t[t.length - 1])) { t.pop(); sigue = true; continue; }
    for (let n = Math.min(5, t.length); n >= 1; n--) {
      const x = normal(t.slice(-n).join(' '));
      if (x && fuera.includes(x)) { t.splice(t.length - n, n); sigue = true; break; }
    }
  }
  return t.join(' ').replace(/\s+,/g, ',').trim();
}

// La comuna escrita al final de la dirección (pedido del dueño, 11-dic-2026:
// un pedido decía comuna «Santiago» y la dirección «… depto 5 Las Condes»;
// el envío es a Las Condes). Se busca solo en lo que viene DESPUÉS del número
// (la calle puede llamarse como una comuna: Av. Vitacura, Av. Las Condes) y
// entre las comunas de la región del pedido. En la RM, «Santiago» al final no
// cuenta: ahí suele ser la ciudad. Tampoco si va después de «condominio»,
// «villa», «población»… («Condominio Los Andes» no es la comuna Los Andes).
// El marcador de starken.html hace lo MISMO (comunaEnDetalle) con los links
// de correos ya enviados.
function comunasDe(region) {
  const r = normal(region);
  const k = Object.keys(CHILE).find(x => normal(x) === r) || Object.keys(CHILE).find(x => r && r.includes(normal(x)));
  return k ? CHILE[k] : [];
}
const ANTES_DE_NOMBRE = /^(condominio|cond|villa|poblacion|pob|pobl|edificio|edif|torre|sector|barrio|parcela|loteo|lote|conjunto|pasaje|pje|calle|avenida|av|block|hacienda|fundo|hijuela|camino|plaza|club|colegio|mall)$/;
function comunaEnDetalle(detalle, region) {
  const lista = comunasDe(region);
  const rm = /metropolitana|santiago/.test(normal(region));
  const t = sinLugar(detalle, '', region).replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  for (let n = Math.min(5, t.length); n >= 1; n--) {
    const x = normal(t.slice(-n).join(' '));
    const c = lista.find(y => normal(y) === x);
    if (c && !(rm && x === 'santiago') && !ANTES_DE_NOMBRE.test(normal(t[t.length - n - 1]))) return c;
  }
  return '';
}

function datosStarken(pedido) {
  const c = (pedido && pedido.customer) || {};
  const dir = (pedido && pedido.shipping && pedido.shipping.address) || {};
  const { nombre, apellido } = partirNombre(c.name);
  const { calle, numero, detalle: resto } = partirDireccion(dir.address);
  const region = regionStarken(dir.region);
  // Si la dirección nombra otra comuna, gana esa: el marcador avisa con
  // «comunaPedido» (la que eligió el cliente) para que el dueño la revise.
  const elegida = String(dir.commune || '').trim(), enDir = comunaEnDetalle(resto, region);
  const comuna = enDir || elegida;
  const detalle = sinLugar(resto, comuna, region);
  return {
    rut: rutStarken(c.rut),
    nombre,
    apellido,
    email: String(c.email || '').trim(),
    telefono: telefonoStarken(c.phone),
    region,
    comuna,
    ...(enDir && normal(enDir) !== normal(elegida) ? { comunaPedido: elegida } : {}),
    calle,
    numero,
    depto: numeroDepto(detalle),
    detalle,
    // Para avisar en "¿Qué quieres enviar?" si son muchas bandas para el tamaño XS.
    cantidad: Math.max(0, Number(pedido && pedido.cantidad) || 0),
  };
}

// El link del botón. base64url del JSON (sin + / =, que algunos clientes de
// correo cambian en los links).
const base64url = d => Buffer.from(JSON.stringify(d), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sirve = d => !!(d.nombre || d.calle);
function linkStarken(pedido) {
  const d = datosStarken(pedido);
  return sirve(d) ? STARKEN_URL + '#deus=' + base64url(d) : '';
}

// Varios pedidos en un mismo link (pedido del dueño, 11-dic-2026: "cuando
// agrego al carro no me deja agregar otro fácilmente"). El carro de Starken
// vive en la pestaña: un link abierto en otra pestaña parte con el carro
// vacío. Por eso el botón del panel lleva todos los por enviar: el primero
// arriba, igual que linkStarken (un marcador viejo lo usa tal cual), y los
// demás en "cola". El marcador de starken.html los guarda en la pestaña y,
// después de «Agregar al carro» → «Crear otro envío», sigue con el siguiente.
function linkStarkenVarios(pedidos) {
  const l = (pedidos || []).map(datosStarken).filter(sirve);
  if (!l.length) return '';
  return STARKEN_URL + '#deus=' + base64url(l.length > 1 ? { ...l[0], cola: l.slice(1) } : l[0]);
}

module.exports = { STARKEN_URL, DEPTO_1, DEPTO_2, DEPTO_SOLO, REGION_RM, REGIONES, partirNombre, telefonoStarken, rutStarken, regionStarken, partirDireccion, sinLugar, numeroDepto, comunaEnDetalle, datosStarken, linkStarken, linkStarkenVarios };
