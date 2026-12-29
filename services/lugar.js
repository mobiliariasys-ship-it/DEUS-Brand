'use strict';
// La región y la comuna escritas a mano (pedido del dueño, 29-dic-2026: «dar la opción de poder escribir en comuna o
// región sin seleccionar»). Nada de lo que escribe el cliente se rechaza: si se reconoce, queda con su nombre oficial,
// que es el que buscan Starken, la llegada estimada y el panel; si no, queda tal cual y el dueño lo ve en el pedido.
// En la página lo primero lo hace deusLugar (index.html y datos.js); acá se revisa de nuevo, porque puede apretar pagar
// sin salir de la casilla.
const { CHILE } = require('./comunas-chile');

const limpio = (x, max = 90) => String(x == null ? '' : x).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const plano = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ABREVIA = { pto: 'puerto', sta: 'santa', sto: 'santo', sn: 'san', stgo: 'santiago', pte: 'puente', valpo: 'valparaiso', conce: 'concepcion' };
const entero = s => plano(s).split(' ').map(x => ABREVIA[x] || x).join(' ');
// Además sin artículo ni espacios, y la y como i: «Bío Bío», «araucania», «Con Con», «Aisén», «Llay Llay».
const clave = s => entero(s).replace(/^(la|las|los|el) /, '').replace(/ /g, '').replace(/y/g, 'i');

// ── Región ──
const REGIONES = Object.keys(CHILE).map(r => ({ region: r, p: plano(r), c: clave(r) }));
// Por su número: «V región», «8va», «Octava».
const NUMERO = ['Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso', "O'Higgins", 'Maule', 'Biobío', 'La Araucanía', 'Los Lagos', 'Aysén', 'Magallanes', 'Metropolitana', 'Los Ríos', 'Arica y Parinacota', 'Ñuble'];
const ROMANO = 'i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi'.split(' ');
const ORDINAL = 'primera segunda tercera cuarta quinta sexta septima octava novena decima undecima duodecima'.split(' ');
function region(texto) {
  const p = entero(limpio(texto)).replace(/^(la )?region /, '').replace(/ region$/, '').replace(/^del? /, '');
  if (!p) return '';
  if (/^r ?m\b|\b(santiago|metropolitana)\b/.test(p)) return 'Metropolitana';
  const n = p.match(/^(\d{1,2}) ?(a|ra|da|ta|ma|va|na)?$/);
  const i = n ? n[1] - 1 : Math.max(ROMANO.indexOf(p), ORDINAL.indexOf(p));
  if (NUMERO[i]) return NUMERO[i];
  const c = clave(p);
  // Igual, el nombre largo («Magallanes y de la Antártica Chilena») o el comienzo, si solo puede ser una.
  const l = [x => x.c === c, x => (' ' + p + ' ').includes(' ' + x.p + ' '), x => p.length > 2 && x.c.startsWith(c)].map(f => REGIONES.filter(f)).find(x => x.length);
  return l && l.length === 1 ? l[0].region : '';
}

// ── Comuna ──
const COMUNAS = Object.entries(CHILE).flatMap(([r, l]) => l.map(comuna => ({ comuna, region: r, p: plano(comuna), c: clave(comuna) })));
// Las que la gente conoce por otro nombre (el mismo lugar, no un sector: «Reñaca» queda como la escribió).
const OTRO = new Map(Object.entries({
  'Puerto Natales': 'Natales', 'Puerto Aysén': 'Aysén', 'Puerto Cisnes': 'Cisnes', 'Puerto Saavedra': 'Saavedra', 'Puerto Williams': 'Cabo de Hornos',
  'San José de la Mariquina': 'Mariquina', 'San Vicente de Tagua Tagua': 'San Vicente', 'San Pedro de Melipilla': 'San Pedro', 'Padre de las Casas': 'Padre Las Casas',
  'Santiago Centro': 'Santiago', 'Santiago de Chile': 'Santiago', 'Rapa Nui': 'Isla de Pascua', 'Hanga Roa': 'Isla de Pascua',
  Paiguano: 'Paihuano', 'Marchigüe': 'Marchihue', Trehuaco: 'Treguaco', PAC: 'Pedro Aguirre Cerda'
}).map(([otro, comuna]) => [clave(otro), comuna]));
// La única que puede ser, o null: «San Pedro» sin región puede ser tres, y «Florida» dos. Esas no se adivinan.
function buscar(texto, reg) {
  const p = entero(texto), c = clave(texto), l = reg ? COMUNAS.filter(x => x.region === reg) : COMUNAS;
  if (!p) return null;
  const igual = l.find(x => x.p === p);
  if (igual) return l.some(x => x.region !== igual.region && x.p.length > p.length && (x.p.startsWith(p + ' ') || x.c === c)) ? null : igual;
  const otro = l.find(x => x.comuna === OTRO.get(c));
  if (otro) return otro;
  const cerca = l.filter(x => x.c.startsWith(c) || (' ' + x.p).includes(' ' + p));
  return cerca.length === 1 && (cerca[0].c === c || p.length > 3) ? cerca[0] : null;
}
function comuna(texto, reg) {
  const una = buscar(texto, reg);
  if (una) return una;
  // «Santiago, Vitacura» o «Viña del Mar, Valparaíso»: la comuna y, al lado, su ciudad o su región.
  const h = [...new Set(String(texto).split(/[,;/()|]| - /).map(t => buscar(t, reg)).filter(Boolean))];
  const sin = h.filter(x => x.comuna !== 'Santiago' && x.comuna !== x.region), l = sin.length ? sin : h;
  return l.length === 1 ? l[0] : null;
}

/**
 * La dirección de un pedido, con la región y la comuna en su nombre oficial cuando se reconocen.
 * @param {object} dir { region, commune, address, … }
 */
function direccion(dir) {
  if (!dir || typeof dir !== 'object') return dir;
  const escrita = { region: limpio(dir.region), commune: limpio(dir.commune) };
  let r = region(escrita.region), c = comuna(escrita.commune, r);
  if (!r && c) r = c.region; // la comuna basta para saber la región
  if (!r && !c) { // escribió su comuna en la casilla de la región
    const x = comuna(escrita.region, '');
    if (x) { r = x.region; c = escrita.commune ? comuna(escrita.commune, r) : x; }
  }
  // La región que puso manda: si la comuna es de otra, se le arregla la escritura y nada más.
  const nombre = c || (r && buscar(escrita.commune, ''));
  return Object.assign({}, dir, { region: r || escrita.region, commune: nombre ? nombre.comuna : escrita.commune });
}

module.exports = { region, comuna, direccion };
