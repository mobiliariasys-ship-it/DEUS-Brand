'use strict';
// Lo que hace cada visitante en la tienda, visita por visita (pedido del
// dueño, 4-dic-2026: "que la IA analice cada movimiento dentro de la web").
//
// metrics.js cuenta los eventos por día. Acá se guarda además el RECORRIDO de
// cada visita reciente —anónima: un id de sesión al azar, sin nombre, correo
// ni IP— para que la IA DEUS vea qué hizo cada uno y dónde se fue. Y se
// detectan novedades para que la IA reaccione al momento: un error al pagar,
// alguien que llegó a pagar y no compró, un pico de visitas.

const CLAVE = 'actividad.json';
const MAX_SESIONES = 400;
const MAX_EVENTOS = 60;
const VENTANA_MS = 48 * 3600000;
const ABANDONO_MS = 20 * 60000;     // llegó a pagar y en 20 min no compró
const ENTRE_AVISOS_MS = 15 * 60000; // una novedad del mismo tipo cada 15 min como mucho
const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;
const SID_OK = /^[a-z0-9]{6,30}$/;

const LEYENDA = 'Cada visita es anónima (un id al azar). Eventos: disp:movil/desktop · fuente:origen (instagram, facebook, tiktok, google, directo…) · ' +
  'hito:sección a la que llegó bajando (precio = la caja de compra; en el celular el precio ya se ve al entrar, en la barra de abajo · reviews, simple, sensor, app, diseno, faq, final…) · accion: girar (el 360°), comprar-barra (tocó «Comprar ahora» en la barra de abajo), carrito, funciones, resenas, mas-resenas, ruleta-cupon · ' +
  'ruleta: accion:ruleta-vista (vio la ruleta), ruleta-giro (dejó su correo), ruleta-tiro (en las versiones C y D, hasta el 30-dic-2026: giró antes de dejar su correo), ruleta-abajo-vista (vio el aviso de abajo), ruleta-brilla (al minuto de ver el precio se iluminó la pestaña dorada en vez de abrirse la ruleta encima), ruleta-cerro-x / ruleta-cerro-no / ruleta-cerro-afuera (desde el 2-ene-2027: cómo la cerró quien no había dejado su correo: con la ✕, Esc o el gesto de volver; con «No, gracias»; o tocando afuera), ruleta-cerro-ya (la cerró en sus primeros 2 s, sin alcanzar a leerla), ruleta-abierta-se-fue (se fue de la página o cambió de app con la ruleta abierta, sin dejar su correo), ruleta-no-<razón> (se fue sin verla: sale-0/sale-1/sale-2 = llegó sin conocerla y se fue a los 0-1, 1-2 o 2-3 s, antes de que se abriera sola; espera-c = se fue esperando que se abriera en su versión de la prueba del momento (c: reseñas o 20 s; espera-b era la de 10 s, que se sacó el 30-dic-2026); dedo = se fue mientras la ruleta esperaba que dejara de deslizar la página (la b de la prueba del dedo, desde el 2-ene-2027); ventana = tenía el checkout o el chat abierto; giro / visto = volvía y ya la conocía; correo = llegó del correo del premio; con -luego = volvió y la vio igual) · ' +
  'checkout: co:1abrio (abrió el checkout), co:2datos (escribió algún dato), co:3envio (puso su dirección; desde el 26-dic-2026 no es obligatorio: para pagar basta un teléfono o un correo), co:4falta (apretó pagar sin dejar cómo contactarlo), co:4pago (llegó a pagar), co:45redir (salió a la pasarela), ' +
  'co:m-flow / co:m-webpay / co:m-mp (medio de pago), co:4xerror (ERROR al pagar), co:4xenvio (falló la cotización del envío), co:4xrescate (falló el envío y no siguió), co:raspe (raspó el regalo).';

const PASOS = ['co:1abrio', 'co:2datos', 'co:3envio', 'co:4pago', 'co:45redir'];
const NOMBRE_PASO = { 'co:1abrio': 'abrió el checkout', 'co:2datos': 'escribió sus datos', 'co:3envio': 'puso su dirección', 'co:4pago': 'llegó a pagar', 'co:45redir': 'salió a la pasarela' };

function crear({ load = async () => null, save = async () => {}, ahora = () => Date.now(), alNovedad = () => {} } = {}) {
  let sesiones = new Map();   // sid → { i: inicio, u: último, ev: [[seg desde inicio, evento]], compra, aviso }
  let cargado = null, sucio = false;
  const ultimoAviso = {};      // tipo de novedad → ms
  const pendientes = {};       // tipo → cuántas se juntaron sin avisar

  function cargar() {
    if (!cargado) {
      cargado = Promise.resolve(load(CLAVE, null)).then(d => {
        if (!d || !Array.isArray(d.sesiones)) return;
        for (const [sid, s] of d.sesiones) if (SID_OK.test(sid) && s && Array.isArray(s.ev)) sesiones.set(sid, s);
      }).catch(e => console.error('[actividad] no se pudo leer:', e.message));
    }
    return cargado;
  }

  function sesion(sid, t) {
    let s = sesiones.get(sid);
    if (!s) {
      s = { i: t, u: t, ev: [] };
      sesiones.set(sid, s);
      if (sesiones.size > MAX_SESIONES) sesiones.delete(sesiones.keys().next().value);
    }
    return s;
  }

  function novedad(tipo, texto, alta) {
    const t = ahora();
    pendientes[tipo] = (pendientes[tipo] || 0) + 1;
    if (ultimoAviso[tipo] && t - ultimoAviso[tipo] < ENTRE_AVISOS_MS) return;
    const n = pendientes[tipo];
    ultimoAviso[tipo] = t;
    pendientes[tipo] = 0;
    try { alNovedad({ tipo: 'web', texto: n > 1 ? texto + ' (' + n + ' veces en los últimos minutos)' : texto, alta: !!alta }); }
    catch (e) { console.error('[actividad] novedad:', e.message); }
  }

  function origen(s) {
    const f = s.ev.find(e => e[1].startsWith('fuente:'));
    const d = s.ev.find(e => e[1].startsWith('disp:'));
    return [f ? f[1].slice(7) : null, d ? d[1].slice(5) : null].filter(Boolean).join(', ') || 'origen desconocido';
  }

  // Un evento de la tienda (/track/event). Barato: corre en cada clic de cada visitante.
  function registrar(sid, ev) {
    const k = String(ev || '').trim().toLowerCase();
    const id = String(sid || '').trim().toLowerCase();
    if (!SID_OK.test(id) || !EVENTO_OK.test(k)) return false;
    const t = ahora();
    const s = sesion(id, t);
    s.u = t;
    if (s.ev.length < MAX_EVENTOS && !s.ev.some(e => e[1] === k)) s.ev.push([Math.round((t - s.i) / 1000), k]);
    sucio = true;
    if (k === 'co:4xerror') novedad('error-pago', 'Un visitante tuvo un ERROR al pagar (' + origen(s) + ')', true);
    return true;
  }

  // Compra confirmada de esa visita (/track/conversion desde success.html).
  function compra(sid) {
    const id = String(sid || '').trim().toLowerCase();
    if (!SID_OK.test(id)) return false;
    const s = sesion(id, ahora());
    s.compra = true;
    s.u = ahora();
    sucio = true;
    return true;
  }

  // Entró una venta (webhook de la pasarela). Si success.html no alcanzó a
  // marcar su visita (el navegador de Instagram a veces pierde la sesión al
  // volver de la pasarela), se marca la última que salió a pagar en la última
  // hora y media: así no se avisa un «no compró» falso.
  function ventaConfirmada() {
    const t = ahora();
    let ya = false, candidata = null;
    for (const s of sesiones.values()) {
      if (s.compra && t - s.u < 15 * 60000) ya = true;
      if (!s.compra && t - s.u < 90 * 60000 && s.ev.some(e => e[1] === 'co:45redir') && (!candidata || s.u > candidata.u)) candidata = s;
    }
    if (ya || !candidata) return false;
    candidata.compra = true;
    sucio = true;
    return true;
  }

  // Cada minuto: quién llegó a pagar y no compró, y si hay un pico de visitas.
  function revisar() {
    const t = ahora();
    for (const [sid, s] of sesiones) if (t - s.u > VENTANA_MS) { sesiones.delete(sid); sucio = true; }
    for (const s of sesiones.values()) {
      if (s.compra || s.aviso) continue;
      const llego = s.ev.find(e => e[1] === 'co:4pago' || e[1] === 'co:45redir');
      if (!llego || t - s.u < ABANDONO_MS) continue;
      s.aviso = true;
      sucio = true;
      const paso = PASOS.filter(p => s.ev.some(e => e[1] === p)).pop();
      novedad('abandono-pago', 'Alguien ' + (NOMBRE_PASO[paso] || 'llegó a pagar') + ' y no compró (' + origen(s) + ', ' + s.ev.length + ' acciones en la visita)', false);
    }
    // Pico: las visitas de la última media hora triplican el promedio de la
    // media hora en las últimas 24 h (y son al menos 15).
    const media = t - 30 * 60000, dia = t - 24 * 3600000;
    let ult = 0, enDia = 0;
    for (const s of sesiones.values()) { if (s.i >= media) ult++; if (s.i >= dia) enDia++; }
    const promedio = enDia / 48;
    if (ult >= 15 && ult >= promedio * 3) novedad('pico', 'Pico de visitas: ' + ult + ' en la última media hora (lo normal es ~' + Math.round(promedio) + ')', false);
  }

  // Lo que lee la IA: totales de la última hora y del día, y los recorridos
  // de las visitas más recientes que hicieron algo (no las que solo entraron).
  function resumen(max = 25) {
    const t = ahora();
    const contar = desde => {
      const c = { visitas: 0, abrieronCheckout: 0, llegaronAPagar: 0, compraron: 0, erroresAlPagar: 0 };
      for (const s of sesiones.values()) {
        if (s.u < desde) continue;
        c.visitas++;
        if (s.ev.some(e => e[1] === 'co:1abrio')) c.abrieronCheckout++;
        if (s.ev.some(e => e[1] === 'co:4pago' || e[1] === 'co:45redir')) c.llegaronAPagar++;
        if (s.compra) c.compraron++;
        if (s.ev.some(e => e[1] === 'co:4xerror')) c.erroresAlPagar++;
      }
      return c;
    };
    const recorridos = [...sesiones.values()]
      .filter(s => s.ev.some(e => !/^(disp|fuente):/.test(e[1])) || s.compra)
      .sort((a, b) => b.u - a.u)
      .slice(0, max)
      .map(s => ({
        haceMin: Math.round((t - s.u) / 60000),
        duroMin: Math.round((s.u - s.i) / 60000),
        origen: origen(s),
        recorrido: s.ev.filter(e => !/^(disp|fuente):/.test(e[1])).map(e => e[1]).join(' → '),
        compro: !!s.compra
      }));
    return { nota: LEYENDA, ultimaHora: contar(t - 3600000), ultimas24h: contar(t - 24 * 3600000), visitasRecientes: recorridos };
  }

  async function guardar() {
    if (!sucio) return;
    sucio = false;
    try { await save(CLAVE, { sesiones: [...sesiones.entries()] }); }
    catch (e) { sucio = true; console.error('[actividad] no se pudo guardar:', e.message); }
  }

  function iniciar() {
    cargar();
    const a = setInterval(() => { try { revisar(); } catch (e) { console.error('[actividad]', e.message); } }, 60000);
    const b = setInterval(() => guardar(), 5 * 60000);
    if (a.unref) a.unref();
    if (b.unref) b.unref();
  }

  return { cargar, registrar, compra, ventaConfirmada, revisar, resumen, guardar, iniciar, _sesiones: sesiones };
}

module.exports = { crear, LEYENDA, CLAVE };
