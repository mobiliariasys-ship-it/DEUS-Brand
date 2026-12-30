'use strict';
// El correo que pide la reseña (pedido del dueño, 27-dic-2026: «pedirle su reseña a cada comprador… pero solo
// cuando le llegue la banda a su casa, agradeciendo por su compra y con la opción de enviar una foto en el
// correo»). Del 6 al 26-dic-2026, 115 de 163 compradores vieron las reseñas antes de comprar, y había 19.
//
// Cuándo sale: SOLO si Starken dice «Entregado» (services/envios-starken.js), nunca por la fecha estimada: a
// quien todavía no le llega, este correo lo enoja. Sale 2 días después de que se vio entregado (el dueño:
// «unos dos días después… para que tengan tiempo de ponérsela y usarla un poco»), y a más tardar a los 21.
//
// Cuidados:
//  - Parte desde el día en que se publicó: los que se despacharon mucho antes no reciben nada solo.
//  - El envío tiene que ser de ESE pedido: el N° que se le avisó, o el mismo cruce de aviso-seguimiento.js (un
//    pedido con un solo envío y un envío con un solo pedido). Si hay dudas, no sale.
//  - Uno por persona, de 9:00 a 22:00 de Chile, solo compras con banda, y nunca a quien se dio de baja. Espera
//    si Gmail está reteniendo los correos.
//  - Cada correo lleva una clave al azar: con ella se deja la reseña de ESE pedido (resena.html). La reseña queda
//    «por aprobar» en el panel: no se publica sola. Que sea buena o mala no cambia nada acá: eso lo decide el dueño.
//
// Compradores antiguos (30-dic-2026, el dueño aprobó armarla: «arma los dos»): una sola vuelta a los que compraron una
// banda antes de que existiera este correo o que no lo recibieron. Sale de los tickets de la web (metrics.js), que
// tienen a TODAS las pasarelas: los pedidos de Flow y Webpay no quedan en pedidos.json, así que el correo de arriba
// solo les llega a los de Mercado Pago. Su última compra, hace al menos 12 días (la banda ya llegó), una vez por
// persona, de los más nuevos a los más viejos, hasta 150 al día. Nada sale hasta que el dueño aprieta «Enviar» en el
// panel; la lista queda fija ese día (quien compra después recibe el de siempre).

const crypto = require('crypto');
const { cruzarPedidos, hoyChile } = require('./envios-starken');
const { pagados } = require('./pedidos-panel');
const { calza, datosPedido } = require('./aviso-seguimiento');
const correo_ = require('./correo');

const CLAVE = 'pedir-resena.json';
const DIAS_DESPUES = 2;        // días desde que se vio entregado
const HASTA_DIAS = 21;         // después ya no se pide
const DESPACHADOS_ANTES = 10;  // al partir, solo los que salieron hasta 10 días antes
const PEDIDOS = 250;           // los últimos que se miran
const MAX_POR_VUELTA = 10;
const MAX_POR_DIA = 40;
const MAX_INTENTOS = 5;        // si el correo falla 5 veces, se deja
const VENTANA = 75;            // días hacia atrás que se miran: nadie recibe el correo con un envío más viejo
const ANTIGUOS_DIAS = 12;      // compradores antiguos: su última compra, hace al menos 12 días
const ANTIGUOS_POR_DIA = 150;
const ANTIGUOS_POR_VUELTA = 12;
const DIA = 86400000;
const SITIO = 'https://deusbrand.cl';

const diaUtc = iso => Date.parse(iso + 'T00:00:00Z');
const masDias = (iso, n) => new Date(diaUtc(iso) + n * DIA).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((diaUtc(b) - diaUtc(a)) / DIA);
const idDe = p => String((p && (p.preference_id || p.refDatos)) || '');
const correoDe = p => correo_.delCliente(p && p.customer && p.customer.email);
const texto = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
// La clave de un correo, como las guarda la ruleta (sus bajas): Gmail sin puntos ni «+algo». Así «ana.p@gmail.com» y
// «anap@gmail.com» son la misma persona y una baja se respeta escrita de las dos formas.
function claveDe(e) {
  const v = require('./ruleta').validarCorreo(e);
  return v.ok ? v.clave : correo_.normalizar(e);
}
// Lo guardado no lleva correos: cada fila anota una huella de la clave del correo (desde el 30-dic-2026), para saber
// que esa persona ya lo recibió aunque su compra no esté en pedidos.json (Flow y Webpay).
const huella = e => crypto.createHash('sha256').update('pedir-resena|' + claveDe(e)).digest('hex').slice(0, 20);
// Las huellas de quienes ya lo recibieron: por su pedido o anotada en la misma fila.
function yaRecibieron(pedidos, hechos) {
  const out = new Set();
  for (const p of pedidos || []) if (hechos[idDe(p)]) { const e = correoDe(p); if (e) out.add(huella(e)); }
  for (const x of Object.values(hechos || {})) if (x && x.h) out.add(x.h);
  return out;
}

// «Camila P.»: cómo aparece su nombre, si no escribe otro.
function nombrePublico(nombre) {
  const p = texto(nombre, 90).split(' ').filter(Boolean);
  if (!p.length) return '';
  const lindo = s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  // Con nombre y dos apellidos (o dos nombres y dos apellidos), la inicial es la del primer apellido.
  const ap = p.length >= 4 ? p[2] : p[1];
  return lindo(p[0]) + (ap ? ' ' + ap.charAt(0).toUpperCase() + '.' : '');
}

/** El envío de cada pedido: por el N° que se le avisó o, si no tiene, por el cruce sin dudas. Map pedido → fila. */
function enviosDe(lista, filas) {
  const vivas = (filas || []).filter(f => f && f.of && f.estado !== 'Anulado');
  const porOf = new Map(vivas.map(f => [String(f.of), f])), out = new Map(), usados = new Set(), resto = [];
  for (const p of lista) {
    const f = p.envio && porOf.get(String(p.envio.numero || '').replace(/\D/g, ''));
    if (f) { out.set(p, f); usados.add(f.of); } else resto.push(p);
  }
  const libres = vivas.filter(f => !usados.has(f.of) && f.cliente && f.emision), dps = resto.map(datosPedido);
  cruzarPedidos(dps, libres).forEach((f, i) => {
    if (f && dps.filter(d => calza(d, f)).length === 1 && libres.filter(x => calza(dps[i], x)).length === 1) out.set(resto[i], f);
  });
  return out;
}

/**
 * A quién pedírsela ahora.
 * @returns {{ enviar: Array<{pedido, fila}>, esperando: number }}  esperando: entregados que cumplen los días luego
 */
function elegir({ pedidos, ventas, filas, hechos = {}, fallidos = {}, desde, bajas = [], ahora }) {
  const ultimos = (pedidos || []).slice(-PEDIDOS), pagos = pagados(ultimos, ventas), hoy = hoyChile(ahora);
  const conBanda = ultimos.filter(p => p && pagos.has(p) && !p.soloTapones && !p.soloCorreas);
  // Solo lo que puede servir: los envíos desde el corte y las compras de esos días. Antes se cruzaban todos los
  // pedidos con todos los envíos y, con los de verdad (488 y 803), botaba el servidor (27-dic-2026).
  const corte = [masDias(desde, -DESPACHADOS_ANTES), masDias(hoy, -VENTANA)].sort()[1], compras = masDias(corte, -30);
  const recientes = (filas || []).filter(f => f && f.emision && f.emision >= corte);
  const posibles = recientes.some(f => f.estado === 'Entregado') ? conBanda.filter(p => String(p.created_at || '').slice(0, 10) >= compras) : [];
  const deBaja = new Set(bajas.map(claveDe));
  const yaPedidos = yaRecibieron(pedidos, hechos);
  const enviar = [];
  let esperando = 0;
  for (const [p, f] of enviosDe(posibles, recientes)) {
    const email = correoDe(p), id = idDe(p);
    if (f.estado !== 'Entregado' || !f.entregado) continue;
    if (!id || !email || hechos[id] || yaPedidos.has(huella(email)) || deBaja.has(claveDe(email)) || (fallidos[id] || 0) >= MAX_INTENTOS) continue;
    const dias = diasEntre(f.entregado, hoy);
    if (dias > HASTA_DIAS) continue;
    if (dias < DIAS_DESPUES) { esperando++; continue; }
    yaPedidos.add(huella(email)); // dos pedidos de la misma persona: uno solo
    enviar.push({ pedido: p, fila: f });
  }
  return { enviar, esperando };
}

/**
 * Compradores antiguos: los que compraron una banda y nunca recibieron el correo.
 * @param {Array} compras  { email, nombre, orden, fecha, conBanda } (metrics.comprasConCorreo: todas las pasarelas)
 * @param {string} [inicio] cuándo el dueño apretó «Enviar»: quien compró después no entra
 * @returns {{ listos: Array<{email, clave, nombre, orden, ultima}>, esperan: number }}  esperan: compraron hace menos de 12 días
 */
function elegirAntiguos({ compras, pedidos, hechos = {}, fallidos = {}, inicio = null, bajas = [], ahora }) {
  const deBaja = new Set(bajas.map(claveDe)), ya = yaRecibieron(pedidos, hechos), corte = inicio ? Date.parse(inicio) : Infinity;
  const porCorreo = new Map();
  for (const c of compras || []) {
    const email = correo_.delCliente(c && c.email), t = Date.parse(c && c.fecha);
    if (!email || isNaN(t) || t >= corte) continue;
    const k = claveDe(email), g = porCorreo.get(k) || { email, clave: k, nombre: '', orden: '', ultima: 0, conBanda: false };
    if (t > g.ultima) { g.ultima = t; g.email = email; g.orden = String(c.orden || ''); if (c.nombre) g.nombre = texto(c.nombre, 90); }
    if (c.conBanda) g.conBanda = true;
    porCorreo.set(k, g);
  }
  const listos = [];
  let esperan = 0;
  for (const g of porCorreo.values()) {
    if (!g.conBanda || !g.orden || ya.has(huella(g.email)) || deBaja.has(g.clave) || (fallidos['t-' + g.orden] || 0) >= MAX_INTENTOS) continue;
    if (ahora - g.ultima < ANTIGUOS_DIAS * DIA) { esperan++; continue; }
    listos.push(g);
  }
  return { listos: listos.sort((a, b) => b.ultima - a.ultima), esperan };
}

class ErrorPedir extends Error { constructor(m, campo) { super(m); this.campo = campo; } }

/**
 * @param {object} o
 * @param {Function} o.pedidos, o.ventas, o.filas  igual que en aviso-seguimiento.js
 * @param {Function} o.enviar   ({ email, nombre, color, link }) → { ok, status }
 * @param {Function} [o.bajas]  los correos que se dieron de baja
 * @param {Function} [o.espera] (correo) → true si hay que esperar (Gmail los está reteniendo)
 * @param {Function} o.guardarResena, o.borrarResena, o.siguePorAprobar  de services/resenas.js
 */
function crear({ load, save, ahora = () => Date.now(), pedidos, ventas, filas, enviar, bajas = async () => [], espera = () => false,
  enHorario = () => true, guardarResena, borrarResena = async () => {}, siguePorAprobar = () => false, compras = () => [] }) {
  let st = null, corriendo = null;
  async function cargar() {
    if (st) return st;
    const e = await load(CLAVE, null);
    st = e && e.desde ? e : { desde: hoyChile(ahora()), pedidos: {}, fallidos: {}, enviados: 0, ultimo: null };
    if (!e || !e.desde) await save(CLAVE, st);
    return st;
  }
  let vistas = null; // para el panel y las métricas, como mucho cada 10 minutos
  const cuenta = async s => {
    const r = elegir({ pedidos: pedidos(), ventas: ventas(), filas: filas(), hechos: s.pedidos, fallidos: s.fallidos, desde: s.desde, bajas: await bajas(), ahora: ahora() });
    vistas = { t: ahora(), porMandar: r.enviar.length, recienEntregados: r.esperando };
    return r;
  };

  async function revisar() {
    if (corriendo) return corriendo;
    corriendo = (async () => {
      const s = await cargar(), t = ahora();
      if (!enHorario(t)) return { ok: true, enviados: 0, motivo: 'fuera de horario' };
      const hoy = hoyChile(t);
      // Los de compradores antiguos y las pruebas del dueño tienen su propio tope: no le quitan cupo a este.
      let cupo = MAX_POR_DIA - Object.values(s.pedidos).filter(x => x.enviado && !x.antiguo && !x.prueba && hoyChile(Date.parse(x.enviado)) === hoy).length;
      const r = await cuenta(s);
      let enviados = 0, cambio = false;
      for (const { pedido, fila } of r.enviar) {
        if (cupo <= 0 || enviados >= MAX_POR_VUELTA) break;
        const id = idDe(pedido), email = correoDe(pedido), nombre = pedido.customer && pedido.customer.name;
        if (espera(email)) continue;
        const k = crypto.randomBytes(16).toString('hex');
        const link = `${SITIO}/resena.html#p=${encodeURIComponent(id)}&k=${k}&n=${encodeURIComponent(nombrePublico(nombre))}`;
        let x;
        // Queda anotado ANTES de mandarlo: si el servidor se reinicia justo ahí, no le llega dos veces.
        s.pedidos[id] = { k, of: String(fila.of), enviado: new Date(t).toISOString(), h: huella(email) };
        await save(CLAVE, s);
        try { x = await enviar({ email, nombre: texto(nombre, 90).split(' ')[0], color: pedido.color, link }); } catch (e) { x = { ok: false, status: 0 }; }
        cambio = true;
        if (x && x.ok) { enviados++; cupo--; s.enviados++; s.ultimo = s.pedidos[id].enviado; delete s.fallidos[id]; continue; }
        delete s.pedidos[id];
        if (x && x.status === 429) break; // sin cupo de correos: sigue en la próxima vuelta
        s.fallidos[id] = (s.fallidos[id] || 0) + 1;
      }
      vistas.porMandar -= enviados;
      if (cambio) await save(CLAVE, s);
      const antiguos = await revisarAntiguos(s, t).catch(e => { console.error('[pedir-resena] antiguos:', e.message); return 0; });
      return { ok: true, enviados, faltan: r.enviar.length - enviados, esperando: r.esperando, antiguos };
    })().finally(() => { corriendo = null; });
    return corriendo;
  }

  // ── Compradores antiguos (30-dic-2026) ──
  const deAntiguos = async (s, t) => elegirAntiguos({ compras: compras(), pedidos: pedidos(), hechos: s.pedidos, fallidos: s.fallidos,
    inicio: (s.antiguos && s.antiguos.inicio) || null, bajas: await bajas(), ahora: t });
  async function revisarAntiguos(s, t) {
    const a = s.antiguos;
    if (!a || !a.inicio || a.pausa || a.terminado) return 0;
    const hoy = hoyChile(t);
    a.dias = a.dias || {};
    let cupo = Math.min(ANTIGUOS_POR_VUELTA, ANTIGUOS_POR_DIA - (a.dias[hoy] || 0));
    if (cupo <= 0) return 0;
    const r = await deAntiguos(s, t);
    if (!r.listos.length && !r.esperan) { a.terminado = new Date(t).toISOString(); await save(CLAVE, s); return 0; }
    let n = 0;
    for (const g of r.listos) {
      if (cupo <= 0) break;
      if (espera(g.email)) continue;
      const id = ('t-' + g.orden).slice(0, 80), k = crypto.randomBytes(16).toString('hex'), np = nombrePublico(g.nombre);
      const link = `${SITIO}/resena.html#p=${encodeURIComponent(id)}&k=${k}&n=${encodeURIComponent(np)}`;
      // Queda anotado ANTES de mandarlo, como el de siempre.
      s.pedidos[id] = { k, enviado: new Date(t).toISOString(), h: huella(g.email), n: np, antiguo: 1 };
      await save(CLAVE, s);
      let x;
      try { x = await enviar({ email: g.email, nombre: g.nombre.split(' ')[0], color: null, link, antiguo: true }); } catch (e) { x = { ok: false, status: 0 }; }
      if (x && x.ok) { n++; cupo--; a.enviados = (a.enviados || 0) + 1; a.dias[hoy] = (a.dias[hoy] || 0) + 1; delete s.fallidos[id]; continue; }
      delete s.pedidos[id];
      if (x && x.status === 429) break; // sin cupo de correos: sigue en la próxima vuelta
      s.fallidos[id] = (s.fallidos[id] || 0) + 1;
    }
    await save(CLAVE, s);
    return n;
  }
  async function vistaAntiguos() {
    const s = await cargar(), t = ahora(), a = s.antiguos || {}, r = await deAntiguos(s, t);
    const l = Object.values(s.pedidos).filter(x => x && x.antiguo), con = l.filter(x => x.resena);
    return { inicio: a.inicio || null, pausa: !!a.pausa, terminado: a.terminado || null, enviados: a.enviados || 0, hoy: (a.dias || {})[hoyChile(t)] || 0,
      topeHoy: ANTIGUOS_POR_DIA, quienes: r.listos.length + r.esperan, listos: r.listos.length, esperan: r.esperan,
      respondieron: con.length, conFoto: con.filter(x => x.conFoto).length,
      estrellas: con.length ? Math.round(con.reduce((m, x) => m + (Number(x.estrellas) || 0), 0) / con.length * 10) / 10 : null };
  }
  async function iniciarAntiguos() {
    const s = await cargar();
    s.antiguos = s.antiguos && s.antiguos.inicio ? s.antiguos : { inicio: new Date(ahora()).toISOString(), dias: {}, enviados: 0 };
    s.antiguos.pausa = false;
    await save(CLAVE, s);
    revisar().catch(e => console.error('[pedir-resena]', e.message));
    return vistaAntiguos();
  }
  async function pausarAntiguos(si) {
    const s = await cargar();
    if (s.antiguos && s.antiguos.inicio) { s.antiguos.pausa = !!si; await save(CLAVE, s); if (!si) revisar().catch(e => console.error('[pedir-resena]', e.message)); }
    return vistaAntiguos();
  }
  // Al dueño, para que lo vea en su correo: el link sirve de verdad, pero lo que mande no queda como reseña.
  async function probarAntiguo(email) {
    const s = await cargar(), id = 'prueba-' + crypto.randomBytes(5).toString('hex'), k = crypto.randomBytes(16).toString('hex');
    s.pedidos[id] = { k, enviado: new Date(ahora()).toISOString(), prueba: 1 };
    await save(CLAVE, s);
    return enviar({ email, nombre: '', color: null, link: `${SITIO}/resena.html#p=${id}&k=${k}&n=`, antiguo: true, prueba: true });
  }

  async function autorizar(p, k) {
    const s = await cargar(), id = String(p || '').slice(0, 80);
    const x = Object.prototype.hasOwnProperty.call(s.pedidos, id) ? s.pedidos[id] : null;
    const a = Buffer.from(String((x && x.k) || '')), b = Buffer.from(String(k || ''));
    return x && a.length === 32 && a.length === b.length && crypto.timingSafeEqual(a, b) ? { s, id, x } : null;
  }

  let fila = Promise.resolve();
  // Si la manda de nuevo antes de que se apruebe, reemplaza la anterior.
  async function guardarUna({ p, k, estrellas, texto: t, autor, foto }) {
    const a = await autorizar(p, k);
    if (!a) return null;
    if (a.x.resena && !siguePorAprobar(a.x.resena)) return { ok: true, yaEnvio: true };
    const e = Number(estrellas), comentario = texto(t, 600);
    if (!(Number.isInteger(e) && e >= 1 && e <= 5)) throw new ErrorPedir('Toca las estrellas que le das.', 'estrellas');
    if (comentario.length < 3) throw new ErrorPedir('Cuéntanos en una línea cómo te ha ido.', 'texto');
    if (a.x.prueba) return { ok: true, prueba: true }; // la prueba del dueño: no queda como reseña
    const pedido = (pedidos() || []).find(x => idDe(x) === a.id) || {};
    const quien = texto(autor, 60) || nombrePublico(pedido.customer && pedido.customer.name) || a.x.n || 'Cliente DEUS';
    const comuna = texto(pedido.shipping && pedido.shipping.address && pedido.shipping.address.commune, 40);
    const antes = a.x.resena;
    const r = await guardarResena({ autor: quien, texto: comentario, estrellas: e, ubicacion: comuna, origen: 'web', foto: foto || null });
    Object.assign(a.x, { resena: r.id, respondio: new Date(ahora()).toISOString(), estrellas: e, conFoto: !!r.foto });
    await save(CLAVE, a.s);
    if (antes) await borrarResena(antes);
    return { ok: true, resena: { ...r, comuna }, ...(antes ? { cambio: true } : {}) };
  }

  return {
    revisar, vistaAntiguos, iniciarAntiguos, pausarAntiguos, probarAntiguo,
    /** La página pregunta si el link sirve. Nunca devuelve un dato del cliente. */
    async consultar({ p, k } = {}) {
      const a = await autorizar(p, k);
      return a ? { ok: true, yaEnvio: !!a.x.resena, ...(a.x.resena && siguePorAprobar(a.x.resena) ? { cambia: true } : {}) } : null;
    },
    /** Llega la reseña de una compra verificada: queda por aprobar. De a una: un doble toque no deja dos. */
    recibir(datos) { return (fila = fila.catch(() => {}).then(() => guardarUna(datos || {}))); },
    /** Solo cuentas, para /admin/metricas/envios. */
    async estado() {
      const s = await cargar(), l = Object.values(s.pedidos).filter(x => x && !x.antiguo && !x.prueba);
      if (!vistas || ahora() - vistas.t > 10 * 60 * 1000) await cuenta(s);
      return { desde: s.desde, enviados: s.enviados, ultimo: s.ultimo, respondieron: l.filter(x => x.resena).length, conFoto: l.filter(x => x.conFoto).length,
        porMandar: vistas.porMandar, recienEntregados: vistas.recienEntregados, fallando: Object.keys(s.fallidos).length };
    }
  };
}

// Revisa cada 30 minutos.
function iniciar(servicio) {
  const vuelta = () => servicio.revisar().catch(e => console.error('[pedir-resena]', e.message));
  setTimeout(vuelta, 4 * 60 * 1000);
  setInterval(vuelta, 30 * 60 * 1000);
}

module.exports = { crear, elegir, elegirAntiguos, enviosDe, iniciar, nombrePublico, ErrorPedir, CLAVE, DIAS_DESPUES, HASTA_DIAS, DESPACHADOS_ANTES, MAX_POR_DIA,
  ANTIGUOS_DIAS, ANTIGUOS_POR_DIA, ANTIGUOS_POR_VUELTA };
