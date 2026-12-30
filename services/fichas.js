'use strict';
// Fichas por persona (pedido del dueño, 28-dic-2026: «creemos un conjunto de análisis… con un mejor motor de
// aprendizaje de cambios en conjunto de nuestro sistema para tratar de unificar los datos e identificar cambios
// positivos para optimizar la absorción de datos y subir el % de conversión de ventas»).
//
// Una ficha por persona: un número al azar que guarda su navegador (`deus-ficha`), sin nombre, correo, teléfono,
// IP ni el navegador exacto. Anota de dónde llegó la primera vez, si entró por el navegador de Instagram,
// Facebook o TikTok, si es celular o computador, cuántas veces vino, hasta qué paso llegó (bajó hasta la compra,
// la abrió, escribió sus datos, apretó pagar), si dejó su correo en la ruleta o su contacto en el checkout, si
// compró (una banda u otra cosa) y qué versión le tocó en cada prueba de la ruleta y de la tienda a la que entró.
// Todo sale de los mismos eventos que ya manda la página (/track/event), del correo que deja en el checkout y de
// los pagos confirmados. services/sistema-aprende.js lo mira todo junto.
//
// Se guarda por día (el de su primera visita), 45 días, en la base: `fichas-AAAA-MM-DD.json`.

const { leerEvento, PRUEBAS } = require('./ruleta-pruebas');

const DIAS = 45;
// Fichas nuevas por día: llegan unas 1.000; más que esto ya no es gente (alguien inventando números), y sin tope
// la memoria del servidor quedaría a merced de cualquiera.
const TOPE_DIA = 6000;
const TOPE_PENDIENTES = 300;
const ESPERA_PENDIENTE_MS = 3 * 86400000;
const ID = /^[a-z0-9]{10,16}$/;
const EN_APP = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|musical_ly|BytedanceWebview/i;

// Lo que se sabe de la persona, en bits.
const APP = 1, MOVIL = 2, PC = 4, CORREO_RULETA = 8, CONTACTO_CHECKOUT = 16, COMPRO = 32, COMPRO_OTRA = 64;
// El embudo de correos (30-dic-2026, «📩 Embudo de correos» en Ruleta del panel, services/embudo-correos.js): si vio la
// ruleta y cómo (se abrió sola al entrar, volvió a salir más tarde o la abrió con la pestaña o el aviso de abajo), si
// dejó su correo por ese camino, si se fue antes de los 3 s sin conocerla y si vio y tocó el aviso de abajo.
const VIO = 128, SOLA = 256, VUELTA = 512, ELLOS = 1024, SE_FUE = 2048, AVISO = 4096, TOCO_AVISO = 8192,
  CORREO_SOLA = 16384, CORREO_VUELTA = 32768, CORREO_ELLOS = 65536;
const BITS = { APP, MOVIL, PC, CORREO_RULETA, CONTACTO_CHECKOUT, COMPRO, COMPRO_OTRA,
  VIO, SOLA, VUELTA, ELLOS, SE_FUE, AVISO, TOCO_AVISO, CORREO_SOLA, CORREO_VUELTA, CORREO_ELLOS };
// Por dónde se abrió la ruleta (el origen de accion:ruleta-vista-<origen> y ruleta-giro-<origen>): sola al entrar;
// otra vez más tarde (al volver, al minuto de ver el precio o al irse); o la abrió la persona (la pestaña dorada, la
// barra de abajo o el aviso). El cupón y el checkout no cuentan: llegan con su premio o ya están comprando.
const CAMINOS = { inicio: [SOLA, CORREO_SOLA], vuelta: [VUELTA, CORREO_VUELTA], interes: [VUELTA, CORREO_VUELTA], salida: [VUELTA, CORREO_VUELTA],
  pestana: [ELLOS, CORREO_ELLOS], barra: [ELLOS, CORREO_ELLOS], abajo: [ELLOS, CORREO_ELLOS] };
const RULETA = /^accion:ruleta-(vista|giro)-([a-z]+)$/;
// Hasta dónde llegó: 1 bajó hasta la caja de compra, 2 abrió la compra, 3 escribió sus datos, 4 apretó pagar.
const PASOS = { 'hito:precio': 1, 'co:1abrio': 2, 'co:2datos': 3, 'co:4pago': 4 };
// De dónde llegó: i = Instagram, f = Facebook (y la red de público de Meta), g = Google, d = directo, o = otro.
const FUENTES = { ig: 'i', instagram: 'i', th: 'i', fb: 'f', facebook: 'f', an: 'f', ad: 'f', google: 'g', buscador: 'g', directo: 'd', interno: 'd' };
const fuenteDe = nombre => FUENTES[String(nombre || '').trim().toLowerCase()] || 'o';
// Las pruebas de los correos se reparten por correo mandado, no por persona: no van en la ficha.
const EN_FICHA = new Set(Object.keys(PRUEBAS).filter(k => PRUEBAS[k].familia !== 'correos'));

const idValido = x => { const s = String(x || '').trim().toLowerCase(); return ID.test(s) ? s : ''; };
const clave = dia => 'fichas-' + dia + '.json';
const CLAVE_PENDIENTES = 'fichas-pendientes.json';
function sumarDias(dia, n) {
  const t = Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// Las versiones de la ficha: 'tf1c.tm1b' (prefijo de la prueba y la versión que le tocó).
function versionesDe(v) {
  const out = {};
  for (const x of String(v || '').split('.')) if (x.length >= 2) out[x.slice(0, -1)] = x.slice(-1);
  return out;
}
function conVersion(v, prefijo, version) {
  const m = versionesDe(v);
  if (m[prefijo]) return v;
  m[prefijo] = version;
  return Object.keys(m).sort().map(k => k + m[k]).join('.');
}

// De lo guardado a la memoria: una ficha es { d, f, b, p, s, v } (d es el día de su primera visita).
function desdeGuardado(dia, x) {
  const m = new Map();
  for (const r of (x && Array.isArray(x.f) ? x.f : [])) {
    if (!Array.isArray(r) || !idValido(r[0])) continue;
    m.set(r[0], { d: dia, f: typeof r[1] === 'string' ? r[1].slice(0, 1) : '', b: Number(r[2]) | 0, p: Math.min(4, Number(r[3]) | 0), s: Math.min(99, Number(r[4]) | 0), v: typeof r[5] === 'string' ? r[5].slice(0, 120) : '' });
  }
  return m;
}
function paraGuardar(m) {
  const f = [];
  for (const [id, x] of m) f.push([id, x.f, x.b, x.p, x.s, x.v]);
  return { v: 1, f };
}

function servicio({ load, save, hoy, esperaGuardarMs = 20000, ahora = () => Date.now() } = {}) {
  if (typeof hoy !== 'function') throw new Error('fichas: falta hoy()');
  let estado = null, cargando = null, timer = null;
  // estado: { hoy, dias: { dia: Map(id → ficha) }, donde: Map(id → dia), sucios: Set(dia), pendientes: [], pendSucio,
  //           sinCargar: Set(dia) } — un día que no se pudo leer no se guarda encima (perdería lo que tenía).
  async function leer() {
    if (estado) return rotar(estado);
    if (!cargando) cargando = (async () => {
      const h = hoy(), dias = {}, donde = new Map(), sinCargar = new Set();
      const lista = Array.from({ length: DIAS }, (_, i) => sumarDias(h, -i));
      await Promise.all(lista.map(async dia => {
        try { dias[dia] = desdeGuardado(dia, await load(clave(dia), null)); }
        catch (e) { console.error('[fichas] leer ' + dia + ':', e.message); dias[dia] = new Map(); sinCargar.add(dia); }
      }));
      for (const dia of lista) for (const id of dias[dia].keys()) if (!donde.has(id)) donde.set(id, dia);
      let pendientes = [];
      try { const p = await load(CLAVE_PENDIENTES, null); if (p && Array.isArray(p.p)) pendientes = p.p.filter(x => x && idValido(x.i) && x.o); }
      catch (e) { console.error('[fichas] leer pendientes:', e.message); }
      estado = { hoy: h, dias, donde, sucios: new Set(), pendientes, pendSucio: false, sinCargar };
      return estado;
    })();
    return rotar(await cargando);
  }
  // Pasó la medianoche: entra el día nuevo y sale el que cumplió 45 días.
  function rotar(st) {
    const h = hoy();
    if (st.hoy === h) return st;
    st.hoy = h;
    if (!st.dias[h]) st.dias[h] = new Map();
    const desde = sumarDias(h, -(DIAS - 1));
    for (const dia of Object.keys(st.dias)) {
      if (dia >= desde) continue;
      const tenia = st.dias[dia].size > 0;
      for (const id of st.dias[dia].keys()) if (st.donde.get(id) === dia) st.donde.delete(id);
      delete st.dias[dia];
      st.sucios.delete(dia);
      // Se vacía en la base solo si tenía fichas (los días sin nada no se escriben).
      if (tenia && !st.sinCargar.has(dia)) save(clave(dia), { v: 1, f: [] }).catch(e => console.error('[fichas] vaciar ' + dia + ':', e.message));
      st.sinCargar.delete(dia);
    }
    return st;
  }
  function guardarLuego() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; guardarYa().catch(e => console.error('[fichas] guardar:', e.message)); }, esperaGuardarMs);
    if (timer.unref) timer.unref();
  }
  async function guardarYa() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!estado) return;
    const dias = [...estado.sucios].filter(d => !estado.sinCargar.has(d) && estado.dias[d]);
    estado.sucios.clear();
    for (const dia of dias) await save(clave(dia), paraGuardar(estado.dias[dia]));
    if (estado.pendSucio) { estado.pendSucio = false; await save(CLAVE_PENDIENTES, { p: estado.pendientes }); }
  }
  function ficha(st, id, crear) {
    const dia = st.donde.get(id);
    if (dia && st.dias[dia]) return st.dias[dia].get(id) || null;
    if (!crear) return null;
    const m = st.dias[st.hoy] || (st.dias[st.hoy] = new Map());
    if (m.size >= TOPE_DIA) return null;
    const x = { d: st.hoy, f: '', b: 0, p: 0, s: 0, v: '' };
    m.set(id, x);
    st.donde.set(id, st.hoy);
    return x;
  }
  function cambio(st, x) { st.sucios.add(x.d); guardarLuego(); }

  // Un evento de la página. ua: el navegador que lo mandó (solo se mira si es el de Instagram, Facebook o TikTok).
  async function evento(id, ev, { ua = '' } = {}) {
    id = idValido(id);
    const e = String(ev || '').trim().toLowerCase();
    if (!id || !e || e.length > 80) return false;
    const st = await leer();
    const x = ficha(st, id, true);
    if (!x) return false;
    const antes = x.f + x.b + '|' + x.p + '|' + x.s + '|' + x.v;
    if (ua && EN_APP.test(ua)) x.b |= APP;
    if (e.startsWith('fuente:')) { if (!x.f) x.f = fuenteDe(e.slice(7)); x.s = Math.min(99, x.s + 1); }
    else if (e === 'disp:movil') x.b |= MOVIL;
    else if (e === 'disp:desktop') x.b |= PC;
    else if (PASOS[e]) { x.p = Math.max(x.p, PASOS[e]); if (e === 'co:4pago') x.b |= CONTACTO_CHECKOUT; }
    else if (e === 'accion:ruleta-giro') x.b |= CORREO_RULETA;
    else if (e === 'accion:ruleta-vista') x.b |= VIO;
    else if (e === 'accion:ruleta-abajo-vista') x.b |= AVISO;
    else if (e === 'accion:ruleta-no-sale-0' || e === 'accion:ruleta-no-sale-1' || e === 'accion:ruleta-no-sale-2') x.b |= SE_FUE;
    else if (RULETA.test(e)) {
      const [, que, origen] = RULETA.exec(e), c = CAMINOS[origen];
      if (c) x.b |= que === 'vista' ? c[0] | (origen === 'abajo' ? TOCO_AVISO : 0) : c[1];
    }
    else {
      const t = leerEvento(e);
      if (t && t.que === 'entra' && EN_FICHA.has(t.prueba)) x.v = conVersion(x.v, PRUEBAS[t.prueba].prefijo, t.version);
    }
    if (antes !== x.f + x.b + '|' + x.p + '|' + x.s + '|' + x.v) cambio(st, x);
    return true;
  }
  // Dejó un correo bien escrito en el checkout (/checkout/correo).
  async function contacto(id) {
    id = idValido(id);
    if (!id) return false;
    const st = await leer();
    const x = ficha(st, id, true);
    if (!x || x.b & CONTACTO_CHECKOUT) return !!x;
    x.b |= CONTACTO_CHECKOUT;
    cambio(st, x);
    return true;
  }
  // Un pago confirmado por la pasarela (Mercado Pago o Flow). banda: false si fueron solo correas o tapones.
  async function venta(id, { banda = true } = {}) {
    id = idValido(id);
    if (!id) return false;
    const st = await leer();
    const x = ficha(st, id, false);
    if (!x) return false;
    x.b |= banda ? COMPRO : COMPRO_OTRA;
    x.p = Math.max(x.p, 4);
    cambio(st, x);
    return true;
  }
  // La página de pago exitoso (success.html): cuenta solo si esa orden es una venta confirmada. Si el aviso de la
  // pasarela todavía no llega, queda esperando hasta 3 días (resolver(), en cada venta nueva).
  async function ventaPagina(id, orden, buscarVenta) {
    id = idValido(id);
    const o = String(orden || '').trim().slice(0, 80);
    if (!id || !o || typeof buscarVenta !== 'function') return false;
    const v = buscarVenta(o);
    if (v) return venta(id, { banda: !(v.soloCorreas || v.soloTapones) });
    const st = await leer();
    if (st.pendientes.some(p => p.i === id && p.o === o)) return false;
    st.pendientes.push({ i: id, o, t: ahora() });
    while (st.pendientes.length > TOPE_PENDIENTES) st.pendientes.shift();
    st.pendSucio = true;
    guardarLuego();
    return false;
  }
  async function resolver(buscarVenta) {
    const st = await leer();
    if (!st.pendientes.length || typeof buscarVenta !== 'function') return 0;
    const t = ahora();
    let n = 0;
    const quedan = [];
    for (const p of st.pendientes) {
      const v = buscarVenta(p.o);
      if (v) { if (await venta(p.i, { banda: !(v.soloCorreas || v.soloTapones) })) n++; }
      else if (t - p.t < ESPERA_PENDIENTE_MS) quedan.push(p);
    }
    if (quedan.length !== st.pendientes.length) { st.pendientes = quedan; st.pendSucio = true; guardarLuego(); }
    return n;
  }
  // Todas las fichas de los últimos 45 días (las mismas, no copias: solo para leer).
  async function lista() {
    const st = await leer();
    const out = [];
    for (const dia of Object.keys(st.dias).sort()) for (const x of st.dias[dia].values()) out.push(x);
    return out;
  }
  return { leer, evento, contacto, venta, ventaPagina, resolver, lista, guardarYa };
}

// El servicio de la tienda (uno solo: lo usan server.js y routes/flow.js).
let instancia = null;
const diaChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
function registro() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = servicio({ load: persist.load, save: persist.save, hoy: diaChile });
  }
  return instancia;
}
// Atajos para las rutas: nunca lanzan ni hacen esperar a nadie.
const callado = (que, p) => { Promise.resolve(p).catch(e => console.error('[fichas] ' + que + ':', e.message)); };
const anotarEvento = (id, ev, ua) => { if (idValido(id)) callado('evento', registro().evento(id, ev, { ua })); };
const anotarContacto = id => { if (idValido(id)) callado('contacto', registro().contacto(id)); };
const anotarVenta = (id, banda) => { if (idValido(id)) callado('venta', registro().venta(id, { banda })); };
const anotarVentaPagina = (id, orden, buscarVenta) => { if (idValido(id)) callado('venta página', registro().ventaPagina(id, orden, buscarVenta)); };

module.exports = { DIAS, TOPE_DIA, BITS, PASOS, FUENTES, EN_APP, idValido, fuenteDe, versionesDe, conVersion, sumarDias, clave, servicio,
  registro, anotarEvento, anotarContacto, anotarVenta, anotarVentaPagina };
