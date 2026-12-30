// Métricas en vivo para el panel de administración.
// Los visitantes "en vivo" son efímeros por naturaleza (no se guardan).
// Ventas y vistas SÍ se guardan en disco (metrics-data.json) para sobrevivir
// si el servicio se duerme y despierta por inactividad. Igual pueden perderse
// en un deploy nuevo (disco efímero de Render) — por eso cada venta y cada
// ticket también llegan al correo del dueño como respaldo permanente.
const persist = require('./persist');
const DATA_FILE = 'metrics-data.json';

const sesiones = new Map();      // sid -> { inicio, ultimo } (ms) — no se persiste, es en vivo
const sesionesOwner = new Set(); // sids del dueño: no cuentan como visitantes ni como vistas
let vistasTotal = 0;
const vistasPorDia = {};   // 'YYYY-MM-DD' (Chile) -> N
// Las mismas visitas por hora de Chile ('YYYY-MM-DD' -> [24]), para que el
// panel compare "hoy vs ayer a esta hora" (pedido del dueño, 2-dic-2026) y la
// última hora contra el promedio histórico de esa hora (5-dic-2026). Por eso
// se guarda más de un año: son 24 números por día.
const vistasPorHora = {};
const DIAS_POR_HORA = 400;
// Visitas por minuto de las últimas 2 horas (minuto desde 1970 -> N), para
// contar "la última hora" exacta y no por hora de reloj. Se guardan con lo
// demás: un deploy no la deja en cero. minutosDesde: desde cuándo se cuentan.
const vistasPorMinuto = {};
const MINUTOS_GUARDADOS = 120;
let minutosDesde = 0;
let duracionTotalMs = 0;   // suma de duración de sesiones ya terminadas (sin el dueño)
let duracionN = 0;         // cuántas sesiones terminadas acumula duracionTotalMs
let checkoutsTotal = 0;    // cuántas veces se abrió el checkout (paso medio del embudo, sin el dueño)
// Conducta del visitante: contadores agregados por evento (1 por sesión, sin el
// dueño). Clave 'hito:precio', 'accion:color', 'disp:movil', 'fuente:instagram'…
// No guarda nada personal, solo cuántas sesiones hicieron cada cosa.
const eventos = {};
// Los mismos eventos pero partidos por día ('YYYY-MM-DD' Chile -> { ev: N }).
// `eventos` es acumulado desde siempre y no se puede filtrar; sin esto el
// dashboard no puede responder "¿cómo vengo HOY?" ni medir si un cambio
// funcionó. Se podan los días viejos para que no crezca sin control.
const eventosPorDia = {};
const DIAS_CONDUCTA = 45;
// 'co:' son los pasos DENTRO del checkout (co:1abrio … co:4pago) que alimentan
// el embudo del dashboard. Sin este prefijo el validador los descartaba y la
// sección quedaba siempre "sin datos".
const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;
// Conversión por acción: de las sesiones que COMPRARON, cuántas habían hecho
// cada acción/hito (llega desde success.html). Cruzado con `eventos` da el % de
// gente que compró después de hacer X (p. ej. girar el 360°).
const conversiones = {};
// Lo mismo partido por día, para que la sección de canales también se pueda
// filtrar por periodo. Sin esto, filtrar el numerador (compradores) contra un
// denominador acumulado daría porcentajes falsos.
// Formato: 'YYYY-MM-DD' -> { 'fuente:ig': N, ..., __n: compras del día }
const conversionesPorDia = {};
let conversionesN = 0;     // total de compras rastreadas desde el frontend
const conversionesOrdenes = []; // n° de orden ya contados (dedup webhook + success.html), capado
const ventas = [];         // { monto, fecha, metodo, nombre, orden }
// Tickets del sorteo. Se asigna 1 por compra confirmada (número correlativo),
// automáticamente. { numero, nombre, orden, email, instagram, verificado, automatico, fecha }
const tickets = [];
// Ventas por FUERA de la web (hoy: Mercado Libre). Van en su propia lista a
// propósito: son plata real y entran en la utilidad diaria, pero no pasaron
// por el sitio ni por un anuncio. Mezcladas con `ventas` inflarían la
// conversión, el embudo del checkout, el ticket promedio y los horarios de
// compra de la web, y le darían un ticket del sorteo a alguien que no compró
// en el sitio. El monto es lo que DEPOSITA el canal, ya sin su envío ni su
// comisión. { monto, fecha, metodo, nombre, orden, unidades, soloTapones, externo: true }
// Desde el 28-oct-2026 el panel las carga con el PRECIO COMPLETO y bruto: true;
// a esas la utilidad les resta los cargos de ML (utilidad.CARGOS_ML). Las del
// reporte desde el 28-sep-2026 entran igual (y guardan lo depositado aparte).
// Las que vienen del reporte de ML (importarMercadoLibre) traen además
// fuente: 'reporte-ml', y pueden ser devolucion: true (monto negativo, o $0
// desde el 28-sep; sin banda) o estimado: true (ML las mandó sin montos).
const ventasExternas = [];
// Reportes de Mercado Libre ya aplicados (sus id): cada uno se aplica una vez.
const importacionesML = [];
const esCanalExterno = metodo => /mercado\s*libre/i.test(String(metodo || ''));

// Carga lo guardado (disco o base de datos) antes de que el servidor empiece
// a recibir tráfico. server.js hace `await metrics.init()` al arrancar.
async function init() {
  const guardado = await persist.load(DATA_FILE, {});
  vistasTotal = guardado.vistasTotal || 0;
  Object.assign(vistasPorDia, guardado.vistasPorDia || {});
  Object.assign(vistasPorHora, guardado.vistasPorHora || {});
  Object.assign(vistasPorMinuto, guardado.vistasPorMinuto || {});
  minutosDesde = Number(guardado.minutosDesde) || Date.now();
  duracionTotalMs = guardado.duracionTotalMs || 0;
  duracionN = guardado.duracionN || 0;
  checkoutsTotal = guardado.checkoutsTotal || 0;
  Object.assign(eventos, guardado.eventos || {});
  Object.assign(eventosPorDia, guardado.eventosPorDia || {});
  Object.assign(conversionesPorDia, guardado.conversionesPorDia || {});
  Object.assign(conversiones, guardado.conversiones || {});
  conversionesN = guardado.conversionesN || 0;
  conversionesOrdenes.push(...(guardado.conversionesOrdenes || []));
  ventas.push(...(guardado.ventas || []));
  tickets.push(...(guardado.tickets || []));
  ventasExternas.push(...(guardado.ventasExternas || []));
  importacionesML.push(...(guardado.importacionesML || []));
}

function guardar() {
  persist.save(DATA_FILE, { vistasTotal, vistasPorDia, vistasPorHora, vistasPorMinuto, minutosDesde, duracionTotalMs, duracionN, checkoutsTotal, eventos, eventosPorDia, conversiones, conversionesPorDia, conversionesN, conversionesOrdenes, ventas, tickets, ventasExternas, importacionesML })
    .catch(e => console.error('[metrics] Error guardando:', e.message));
}

function hoyChile() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}
// Día y hora de Chile de un instante (ms). hourCycle h23: medianoche es 0, no 24.
function diaChileDe(ms) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}
function horaChileDe(ms) {
  return Number(new Date(ms).toLocaleString('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hourCycle: 'h23' })) % 24;
}
function contarVistaHora(ms) {
  const d = diaChileDe(ms), h = horaChileDe(ms);
  if (!vistasPorHora[d]) vistasPorHora[d] = new Array(24).fill(0);
  vistasPorHora[d][h] = (vistasPorHora[d][h] || 0) + 1;
  const dias = Object.keys(vistasPorHora).sort();
  while (dias.length > DIAS_POR_HORA) delete vistasPorHora[dias.shift()];
  const m = Math.floor(ms / 60000);
  vistasPorMinuto[m] = (vistasPorMinuto[m] || 0) + 1;
  for (const k of Object.keys(vistasPorMinuto)) if (Number(k) <= m - MINUTOS_GUARDADOS) delete vistasPorMinuto[k];
}

// Promedio de visitas de la hora h (0-23, Chile) en los días anteriores a
// `antesDe` ('YYYY-MM-DD'). El primer día guardado empezó a medio día: sus
// horas hasta la primera visita (incluida, que pudo quedar a medias) no
// cuentan, porque todavía no se medían.
function promedioDeLaHora(h, antesDe) {
  const dias = Object.keys(vistasPorHora).filter(d => d < antesDe).sort();
  if (!dias.length) return null;
  const desdeH = (vistasPorHora[dias[0]] || []).findIndex(x => x > 0);
  let suma = 0, n = 0;
  for (const d of dias) {
    if (d === dias[0] && (desdeH < 0 || h <= desdeH)) continue;
    suma += Number(vistasPorHora[d][h]) || 0;
    n++;
  }
  return n ? { promedio: suma / n, dias: n } : null;
}

// Para la proyección de ventas (services/proyeccion.js, 23-dic-2026). Visitas de cada día
// (una por sesión: el aparato se marca una vez) y cuántas llegaron desde los anuncios de
// Meta: los utm_source de las campañas (ig, fb, an = Audience Network, th = Threads, ad) y
// los que entran por Instagram o Facebook sin utm. Más los checkouts abiertos.
const FUENTES_META = ['ig', 'fb', 'an', 'th', 'ad', 'instagram', 'facebook'];
function sesionesPorDia() {
  const out = {};
  for (const [d, x] of Object.entries(eventosPorDia)) {
    out[d] = {
      sesiones: (Number(x['disp:movil']) || 0) + (Number(x['disp:desktop']) || 0),
      sesionesMeta: FUENTES_META.reduce((s, f) => s + (Number(x['fuente:' + f]) || 0), 0),
      checkouts: Number(x['co:1abrio']) || 0,
    };
  }
  return out;
}

// Forma del día: visitas de cada hora sumadas en los días anteriores a `antesDe`,
// sin el primer día guardado (empezó a medio día).
function perfilVisitasPorHora(antesDe) {
  const dias = Object.keys(vistasPorHora).filter(d => d < antesDe).sort().slice(1);
  const out = new Array(24).fill(0);
  for (const d of dias) for (let h = 0; h < 24; h++) out[h] += Number(vistasPorHora[d][h]) || 0;
  return dias.length ? out : null;
}

// El promedio HISTÓRICO de una hora (pedido del dueño, 6-dic-2026: «no de 3
// días, el histórico»). Las visitas hora a hora se miden recién desde el
// 3-dic, pero las visitas por día vienen desde el primer día de la tienda. Se
// toma el promedio diario de toda esa historia y se reparte por hora según
// cómo se reparten las visitas en los días medidos hora a hora (completos: el
// primero empezó a medio día). Es una estimación, y se afina sola cada día.
function repartoDeLaHora(h, antesDe) {
  const dias = Object.keys(vistasPorHora).filter(d => d < antesDe).sort().slice(1);
  let enH = 0, total = 0;
  for (const d of dias) {
    const a = vistasPorHora[d] || [];
    enH += Number(a[h]) || 0;
    for (const x of a) total += Number(x) || 0;
  }
  return total > 0 ? { parte: enH / total, dias: dias.length } : null;
}
function promedioDiarioHistorico(antesDe) {
  // El primer día guardado pudo empezar a medio día: no cuenta.
  const dias = Object.keys(vistasPorDia).filter(d => d < antesDe).sort().slice(1);
  if (!dias.length) return null;
  let suma = 0;
  for (const d of dias) suma += Number(vistasPorDia[d]) || 0;
  return { promedio: suma / dias.length, dias: dias.length, desde: dias[0] };
}

// La última hora (pedido del dueño, 5-dic-2026): cuántas visitas entraron en
// los últimos 60 minutos y cuántas entran en promedio en ese mismo tramo del
// día (p. ej. de 20:35 a 21:35), según los días anteriores. El tramo cruza
// dos horas de reloj: el promedio de cada una pesa por los minutos que pone.
// Recién instalado, cuenta desde minutosDesde y compara el mismo tramo corto.
function ultimaHora(ahora = Date.now()) {
  const ini = minutosDesde ? Math.max(ahora - 3600000, minutosDesde) : ahora - 3600000;
  const mIni = Math.floor(ini / 60000), mFin = Math.floor(ahora / 60000);
  let visitas = 0;
  for (const k of Object.keys(vistasPorMinuto)) {
    const m = Number(k);
    if (m >= mIni && m <= mFin) visitas += vistasPorMinuto[k];
  }
  // Tramos dentro de una misma hora de reloj (Chile cambia de hora en horas
  // enteras: los cortes caen en el minuto 0 UTC).
  let esperado = 0, dias = Infinity, t = ini;
  while (t < ahora) {
    const corte = Math.min(ahora, (Math.floor(t / 3600000) + 1) * 3600000);
    const p = promedioDeLaHora(horaChileDe(t), diaChileDe(t));
    if (!p) { esperado = null; break; }
    esperado += p.promedio * (corte - t) / 3600000;
    dias = Math.min(dias, p.dias);
    t = corte;
  }
  // El mismo tramo con el promedio histórico (todos los días con visitas,
  // repartidos por hora): es el que muestra el panel desde el 6-dic-2026.
  let hist = 0, histDias = 0, histDesde = null, diasPorHora = Infinity;
  t = ini;
  while (t < ahora) {
    const corte = Math.min(ahora, (Math.floor(t / 3600000) + 1) * 3600000);
    const dia = diaChileDe(t);
    const pd = promedioDiarioHistorico(dia), r = repartoDeLaHora(horaChileDe(t), dia);
    if (!pd || !r) { hist = null; break; }
    hist += pd.promedio * r.parte * (corte - t) / 3600000;
    histDias = pd.dias; histDesde = pd.desde;
    diasPorHora = Math.min(diasPorHora, r.dias);
    t = corte;
  }
  const hhmm = ms => new Date(ms).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return {
    visitas,
    promedio: esperado == null ? null : Math.round(esperado * 10) / 10,
    dias: esperado == null ? 0 : dias,
    historico: (hist == null || !histDias) ? null : { promedio: Math.round(hist * 10) / 10, dias: histDias, desde: histDesde, diasPorHora },
    desde: hhmm(ini), hasta: hhmm(ahora),
    completa: ahora - ini >= 3600000 - 60000
  };
}

// Registra actividad de un visitante. `nueva` = primera carga de la sesión.
// `esOwner` marca la sesión como del dueño: se ve en vivo pero no se cuenta.
function ping(sid, nueva, esOwner) {
  if (!sid) return;
  const ahora = Date.now();
  const s = sesiones.get(String(sid));
  if (s) s.ultimo = ahora;
  else sesiones.set(String(sid), { inicio: ahora, ultimo: ahora });
  if (esOwner) sesionesOwner.add(String(sid));
  if (nueva && !esOwner) {
    vistasTotal++;
    const d = hoyChile();
    vistasPorDia[d] = (vistasPorDia[d] || 0) + 1;
    contarVistaHora(ahora);
    guardar();
  }
}

// Visitantes activos en los últimos 35 s (y limpia los viejos, acumulando
// la duración de cada sesión terminada para el tiempo promedio de visita).
function visitantesEnVivo() {
  const limite = Date.now() - 35000;
  let n = 0;
  for (const [sid, s] of sesiones) {
    if (s.ultimo > limite) {
      if (!sesionesOwner.has(sid)) n++;
    } else {
      if (!sesionesOwner.has(sid)) {
        duracionTotalMs += s.ultimo - s.inicio;
        duracionN++;
        guardar();
      }
      sesiones.delete(sid);
      sesionesOwner.delete(sid);
    }
  }
  return n;
}

// Tiempo promedio de visita en segundos (sesiones terminadas + las activas).
function tiempoPromedioSeg() {
  let total = duracionTotalMs, cuenta = duracionN;
  for (const [sid, s] of sesiones) {
    if (!sesionesOwner.has(sid)) {
      total += s.ultimo - s.inicio;
      cuenta++;
    }
  }
  return cuenta ? Math.round(total / cuenta / 1000) : 0;
}

// Reinicia el promedio de tiempo (borra lo acumulado). Útil para limpiar el
// tiempo del dueño que quedó contado antes de excluirse.
function resetTiempoPromedio() {
  duracionTotalMs = 0;
  duracionN = 0;
  guardar();
}

// Pone en cero los contadores de conducta Y de conversión-por-acción al mismo
// tiempo, para que numerador (compradores que hicieron X) y denominador (todos
// los que hicieron X) cuenten la MISMA ventana desde ahora. Sin esto, el
// denominador arrastra visitantes viejos que nunca tendrán una compra que los
// empareje y la sección "Qué lleva a comprar" da ~0% para siempre.
// NO toca ventas, tickets, stock ni el embudo de dinero.
function resetConducta() {
  for (const k of Object.keys(eventos)) delete eventos[k];
  for (const k of Object.keys(eventosPorDia)) delete eventosPorDia[k];
  for (const k of Object.keys(conversiones)) delete conversiones[k];
  for (const k of Object.keys(conversionesPorDia)) delete conversionesPorDia[k];
  conversionesN = 0;
  conversionesOrdenes.length = 0;
  checkoutsTotal = 0; // el embudo de conducta también arranca limpio
  guardar();
  console.log('[metrics] conducta y conversión-por-acción reseteadas');
}

// Registra que una sesión abrió el checkout (el paso del medio del embudo:
// visitas → abrieron checkout → pagaron). El dueño no cuenta.
function registrarCheckout(esOwner) {
  if (esOwner) return;
  checkoutsTotal++;
  guardar();
}

// Registra un evento de conducta (scroll, click, dispositivo, fuente). El
// frontend ya deduplica 1 vez por sesión, así que acá solo sumamos. Valida el
// formato para no ensuciar los datos y limita la cantidad de claves distintas.
// Suma un evento al acumulado histórico Y al contador del día. Sale de acá y
// no de registrarEvento() porque registrarVenta() también necesita sumar
// (co:5pago) y las dos vías tienen que quedar en los dos lados.
function sumarEvento(k) {
  eventos[k] = (eventos[k] || 0) + 1;
  const hoy = hoyChile();
  if (!eventosPorDia[hoy]) {
    eventosPorDia[hoy] = {};
    // Poda: deja solo los últimos DIAS_CONDUCTA días.
    const dias = Object.keys(eventosPorDia).sort();
    while (dias.length > DIAS_CONDUCTA) delete eventosPorDia[dias.shift()];
  }
  eventosPorDia[hoy][k] = (eventosPorDia[hoy][k] || 0) + 1;
}

function registrarEvento(ev, esOwner) {
  if (esOwner) return;
  const k = String(ev || '').trim().toLowerCase();
  if (!EVENTO_OK.test(k)) return;
  // Tope de claves distintas (antes 120): la ruleta suma una vista y un giro
  // por momento (3-dic-2026) y no puede quedar sin espacio para anotarlos.
  if (eventos[k] === undefined && Object.keys(eventos).length >= 200) return;
  sumarEvento(k);
  guardar();
}

// Registra una compra y qué acciones/hitos había hecho esa sesión (success.html
// manda los flags de la sesión). Cruzado con `eventos` da el % que compró tras
// cada acción. El dueño no cuenta.
function registrarConversion(acciones, orden, esOwner) {
  if (esOwner) return;
  const ord = String(orden || '').trim();
  if (ord) {
    if (conversionesOrdenes.includes(ord)) return; // ya contada (webhook + success.html)
    conversionesOrdenes.push(ord);
    if (conversionesOrdenes.length > 1000) conversionesOrdenes.shift();
  }
  conversionesN++;
  // Espejo del día, para poder filtrar la sección de canales por periodo.
  const hoy = hoyChile();
  if (!conversionesPorDia[hoy]) {
    conversionesPorDia[hoy] = { __n: 0 };
    const dias = Object.keys(conversionesPorDia).sort();
    while (dias.length > DIAS_CONDUCTA) delete conversionesPorDia[dias.shift()];
  }
  conversionesPorDia[hoy].__n++;
  if (Array.isArray(acciones)) {
    for (const raw of acciones) {
      const k = String(raw || '').trim().toLowerCase();
      if (!EVENTO_OK.test(k)) continue;
      if (conversiones[k] === undefined && Object.keys(conversiones).length >= 120) continue;
      conversiones[k] = (conversiones[k] || 0) + 1;
      conversionesPorDia[hoy][k] = (conversionesPorDia[hoy][k] || 0) + 1;
    }
  }
  guardar();
}

// Registra la venta confirmada Y le asigna automáticamente un ticket del
// sorteo (1 por compra). Devuelve el ticket asignado (con su número) para
// poder mostrárselo al cliente en el correo de confirmación.
function registrarVenta(v) {
  if (esCanalExterno(v && v.metodo)) return registrarVentaExterna(v);
  // El paso final del embudo del checkout se cuenta como un evento más
  // (co:5pago) en vez de leer el total histórico de ventas: ese total incluye
  // compras anteriores a que existieran los eventos co:, y daba porcentajes
  // imposibles (45 pagos sobre 5 que abrieron = 900%). Así los 5 pasos
  // arrancan desde cero en el mismo momento y el embudo cuadra.
  // Se cuenta solo la primera vez que se ve la orden. Las pasarelas reavisan
  // el MISMO pago más de una vez: MercadoPago manda 'payment.updated' días
  // después (p. ej. al liberar el dinero retenido) y reintenta los webhooks
  // que fallaron. El ticket del sorteo hace de registro de "esta orden ya se
  // procesó" porque vive en el mismo almacén durable que el ledger.
  //
  // Antes este chequeo existía pero SOLO frenaba el contador del embudo: el
  // ventas.push() de abajo corría igual, así que cada reaviso agregaba una
  // venta fantasma al panel y a la utilidad diaria.
  const yaVista = v.orden ? buscarTicketPorOrden(v.orden) : null;
  if (yaVista) return yaVista;
  // La fecha por defecto es AHORA, que es lo correcto para el webhook de una
  // pasarela. Pero una venta cargada a mano se está reponiendo días después
  // (una que el modo archivo perdió, o una presencial), y con el reloj del
  // momento caería en el día equivocado: dejaría el día real igual de corto
  // y de paso inflaría hoy. Por eso se puede pasar.
  const cuando = v.fecha ? new Date(v.fecha) : null;
  ventas.push({
    monto: Number(v.monto) || 0,
    fecha: (cuando && !isNaN(cuando)) ? cuando.toISOString() : new Date().toISOString(),
    metodo: v.metodo || '',
    nombre: v.nombre || '',
    orden: v.orden ? String(v.orden) : '',
    // Unidades de BANDA del pedido (no de tapones): el costo de $17.000 es por
    // banda, no por pedido, y un pedido de 3 cuesta el triple. Las ventas
    // viejas no lo traen — ventasPorDia() las estima desde el monto.
    unidades: Number(v.unidades) > 0 ? Number(v.unidades) : null,
    soloTapones: !!v.soloTapones,
    // Correas compradas sin banda (16-dic-2026): tampoco suman costo de banda.
    soloCorreas: !!v.soloCorreas,
    // Upsell de tapones sobre una compra de banda. Distinto de soloTapones,
    // que marca un pedido SIN banda. Sin este dato no se puede saber qué
    // proporción de los pedidos lo lleva, que es lo único que dice si vale la
    // pena tocarle el precio.
    tapones: !!v.tapones,
    // Pares de correas extra (0, 1 o 2): el upsell del checkout desde el
    // 27-oct-2026, en vez de los tapones. Se guarda por lo mismo.
    correas: Number(v.correas) > 0 ? Number(v.correas) : 0,
    // Cargada a mano desde el panel: es de las que el panel deja quitar.
    manual: !!v.manual,
    // La comuna y el color de las de Webpay y Flow (30-dic-2026): su pedido no queda en pedidos.json y el correo que
    // pide la reseña cruza la venta con su envío de Starken (services/pedir-resena.js). Solo si vienen.
    ...(v.comuna ? { comuna: String(v.comuna).slice(0, 40) } : {}),
    ...(v.color ? { color: String(v.color).slice(0, 20) } : {})
  });
  const ticket = asignarTicket({ nombre: v.nombre, orden: v.orden, email: v.email });
  sumarEvento('co:5pago');
  guardar();
  avisarVenta(ventas[ventas.length - 1]);
  return ticket;
}

// Quien quiera enterarse de cada venta NUEVA (no de los reavisos de la misma
// orden) se anota acá; hoy, el aviso push al PC del dueño. Un error del aviso
// nunca puede tumbar el registro de la venta.
const alVenderCbs = [];
function alVender(cb) { if (typeof cb === 'function') alVenderCbs.push(cb); }
function avisarVenta(v) {
  if (!alVenderCbs.length) return;
  const resumen = resumenVentas();
  for (const cb of alVenderCbs) {
    try {
      const r = cb(v, resumen);
      if (r && typeof r.catch === 'function') r.catch(e => console.error('[metrics] aviso de venta:', e.message));
    } catch (e) { console.error('[metrics] aviso de venta:', e.message); }
  }
}

// Venta de Mercado Libre (u otro canal externo), cargada a mano desde el panel.
// Idempotente por n° de orden, igual que las de la web. No suma el paso final
// del embudo (co:5pago) ni da ticket del sorteo: no pasó por el checkout.
// bruto: true = el monto es el precio completo de la venta (lo que pagó el
// comprador) y la utilidad le descuenta los cargos de ML. Sin él, el monto es
// lo que ya depositó ML, como se cargaban antes del 28-oct-2026.
function registrarVentaExterna(v) {
  const orden = String(v.orden || '').trim();
  if (orden && ventasExternas.some(x => x.orden === orden)) return null;
  const cuando = v.fecha ? new Date(v.fecha) : null;
  ventasExternas.push({
    monto: Number(v.monto) || 0,
    fecha: (cuando && !isNaN(cuando)) ? cuando.toISOString() : new Date().toISOString(),
    metodo: v.metodo || '',
    nombre: v.nombre || '',
    orden,
    unidades: Number(v.unidades) > 0 ? Number(v.unidades) : 1,
    soloTapones: !!v.soloTapones,
    bruto: !!v.bruto,
    externo: true
  });
  guardar();
  return null;
}

// Reporte de ventas de Mercado Libre (services/datos/mercadolibre-*.json, lo
// arma scripts/ml_reporte.py desde el Excel de ML). El reporte MANDA en sus
// fechas: cada venta entra en su día de compra con lo que deposita ML; cada
// devolución resta lo que cobró ML por los envíos y no cuenta banda (volvió);
// las canceladas ni vienen. Las ventas de ML cargadas a mano en esas fechas se
// reemplazan, porque no hay cómo cruzarlas con el reporte (el panel les pone
// una orden "manual-…") y sumar las dos inflaría la utilidad. Se aplica UNA vez
// por reporte: si después se carga a mano una venta de ML, un reinicio no la
// borra; recién el próximo reporte, que ya la trae, la reemplaza.
// Desde ML_PRECIO_COMPLETO_DESDE el reporte entra igual que las cargadas a
// mano: cada venta con su precio completo (`precio` del reporte) y los cargos
// de ML del resumen (utilidad.CARGOS_ML), publicidad incluida, que lo
// depositado no trae porque ML la cobra aparte. Las devoluciones de esas
// fechas quedan en $0: su costo ya está en la parte "devoluciones" de los
// cargos, como en el resumen de ML. Antes de esa fecha sigue lo depositado.
const ML_PRECIO_COMPLETO_DESDE = '2026-09-28'; // los 30 días del resumen de ML
function importarMercadoLibre(lote) {
  if (!lote || !lote.id || !Array.isArray(lote.ventas) || !lote.ventas.length) return null;
  if (importacionesML.includes(lote.id)) return { aplicado: false, id: lote.id };
  const dia = f => new Date(f).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const dias = lote.ventas.map(v => dia(v.fecha)).sort();
  const desde = dias[0], hasta = dias[dias.length - 1];
  let reemplazadas = 0;
  for (let i = ventasExternas.length - 1; i >= 0; i--) {
    const x = ventasExternas[i], d = dia(x.fecha);
    if (esCanalExterno(x.metodo) && x.fuente !== 'reporte-ml' && d >= desde && d <= hasta) {
      ventasExternas.splice(i, 1);
      reemplazadas++;
    }
  }
  let nuevas = 0, actualizadas = 0;
  for (const v of lote.ventas) {
    const reg = {
      monto: Number(v.monto) || 0,
      fecha: new Date(v.fecha).toISOString(),
      metodo: 'Mercado Libre', nombre: '', orden: String(v.orden),
      unidades: v.devolucion ? 0 : (Number(v.unidades) > 0 ? Number(v.unidades) : 1),
      soloTapones: false, externo: true, fuente: 'reporte-ml'
    };
    if (v.devolucion) reg.devolucion = true;
    if (v.estimado) reg.estimado = true;
    if (dia(v.fecha) >= ML_PRECIO_COMPLETO_DESDE) {
      if (v.devolucion) {
        reg.monto = 0;
        delete reg.estimado;
      } else if (Number(v.precio) > 0) {
        // Con el precio no queda nada estimado: lo que ML no mostró era lo
        // depositado, que acá no se usa.
        reg.depositado = reg.monto;
        reg.monto = Number(v.precio);
        reg.bruto = true;
        delete reg.estimado;
      }
    }
    // Una venta que en el reporte anterior iba como venta y ahora volvió como
    // devolución se actualiza: la última foto de ML es la que vale.
    const i = ventasExternas.findIndex(x => x.orden === reg.orden);
    if (i >= 0) { ventasExternas[i] = reg; actualizadas++; } else { ventasExternas.push(reg); nuevas++; }
  }
  importacionesML.push(lote.id);
  guardar();
  return { aplicado: true, id: lote.id, nuevas, actualizadas, reemplazadas, desde, hasta };
}

// Limpieza única (28-oct-2026): saca las ventas de ML cargadas a mano con el
// formato viejo, lo que depositaba ML (el dueño las cargaba con $57.990). Las
// vuelve a subir con el precio completo, y si quedaran las dos se contarían
// doble. No toca las del reporte de ML ni las cargadas con precio completo.
// Se anota en importacionesML para que un reinicio no la repita.
const LIMPIEZA_ML_NETAS = 'limpieza-ml-netas-2026-10-28';
function quitarMLNetasCargadasAMano() {
  if (importacionesML.includes(LIMPIEZA_ML_NETAS)) return { aplicado: false };
  const quitadas = [];
  for (let i = ventasExternas.length - 1; i >= 0; i--) {
    const x = ventasExternas[i];
    if (esCanalExterno(x.metodo) && x.fuente !== 'reporte-ml' && !x.bruto) quitadas.unshift(ventasExternas.splice(i, 1)[0]);
  }
  importacionesML.push(LIMPIEZA_ML_NETAS);
  guardar();
  return { aplicado: true, quitadas: quitadas.map(x => ({ fecha: x.fecha, monto: x.monto, orden: x.orden })) };
}

// Ventas cargadas a mano desde el panel ("Agregar venta"): las únicas que el
// panel deja quitar, por si se cargó mal una. Las de las pasarelas y las del
// reporte de ML no se tocan desde ahí. Las de la web cargadas antes del
// 30-oct-2026 no traen la marca `manual`: se reconocen por la orden "manual-…"
// que les pone el panel cuando no se escribe un ID de pago.
function esManual(v) {
  return v.externo ? v.fuente !== 'reporte-ml' : (!!v.manual || /^manual-/.test(v.orden || ''));
}
const diaDe = f => new Date(f).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

function ventasManualesDelDia(fecha) {
  return ventas.concat(ventasExternas)
    .filter(v => esManual(v) && diaDe(v.fecha) === fecha)
    .map(v => ({ orden: v.orden, monto: v.monto, metodo: v.metodo, nombre: v.nombre,
                 unidades: v.unidades, soloTapones: !!v.soloTapones, bruto: !!v.bruto }));
}

// Saca una venta cargada a mano (por su orden). Si era de la web, se lleva su
// ticket del sorteo; la numeración no se corre (el próximo es el mayor + 1).
// El paso "pagó" del embudo (co:5pago) que sumó al cargarla queda como está:
// se contó el día en que se cargó, que no se guarda.
function quitarVentaManual(orden) {
  const o = String(orden || '').trim();
  if (!o) return null;
  let quitada = null;
  const ie = ventasExternas.findIndex(v => v.orden === o && esManual(v));
  if (ie >= 0) quitada = ventasExternas.splice(ie, 1)[0];
  else {
    const iw = ventas.findIndex(v => v.orden === o && esManual(v));
    if (iw < 0) return null;
    quitada = ventas.splice(iw, 1)[0];
    const it = tickets.findIndex(t => t.orden === o);
    if (it >= 0) tickets.splice(it, 1);
  }
  guardar();
  return quitada;
}

// ¿Esta orden ya está cargada? Mira las ventas de la web (por su ticket) y las
// de canales externos. Es lo que usa la carga manual para no sumar dos veces.
function ventaYaRegistrada(orden) {
  const o = String(orden || '').trim();
  if (!o) return false;
  return !!buscarTicketPorOrden(o) || ventasExternas.some(x => x.orden === o);
}

// Busca un ticket por n° de orden (calce exacto o por sufijo, como en
// ordenConfirmada, porque el correo al cliente muestra solo los últimos 8).
function buscarTicketPorOrden(orden) {
  const o = String(orden || '').trim().toLowerCase();
  if (!o) return null;
  return tickets.find(t => {
    const g = String(t.orden || '').toLowerCase();
    return g === o || (o.length >= 6 && g.endsWith(o)) || (g.length >= 6 && o.endsWith(g));
  }) || null;
}

// Asigna un ticket a una compra. Idempotente por n° de orden: si ya hay un
// ticket para esa orden (p. ej. reintento del webhook), devuelve el mismo, sin
// duplicar ni gastar un número nuevo.
function asignarTicket({ nombre, orden, email } = {}) {
  const ordenStr = String(orden || '').trim();
  if (!ordenStr) return null;
  const existente = buscarTicketPorOrden(ordenStr);
  if (existente) return existente;
  const numero = tickets.reduce((max, t) => Math.max(max, t.numero || 0), 0) + 1;
  const ticket = {
    numero,
    nombre: (nombre || '').toString().slice(0, 90),
    orden: ordenStr.slice(0, 60),
    email: (email || '').toString().slice(0, 120),
    instagram: '',
    verificado: true,
    automatico: true,
    fecha: new Date().toISOString()
  };
  tickets.push(ticket);
  return ticket;
}

// Canje manual: el comprador agrega su Instagram para que le avisemos si gana.
// Si ya tiene ticket (asignado al pagar), le adjunta el Instagram; si no existe
// pero la orden está confirmada, crea el ticket ahí mismo. Devuelve el ticket
// (o null si la orden no corresponde a un pago confirmado).
function reclamarInstagram({ orden, instagram, nombre } = {}) {
  if (!ordenConfirmada(orden)) return null;
  let ticket = buscarTicketPorOrden(orden);
  if (!ticket) ticket = asignarTicket({ nombre, orden });
  let ig = String(instagram || '').trim().slice(0, 60);
  if (ig && ig[0] !== '@') ig = '@' + ig;
  const yaTenia = !!ticket.instagram;
  if (ig) ticket.instagram = ig;
  if (nombre && !ticket.nombre) ticket.nombre = String(nombre).slice(0, 90);
  guardar();
  return { ticket, yaTenia };
}

// El nombre y el correo de una venta que se pagó con pocos datos, cuando el cliente los completa
// (services/datos-envio.js).
function completarVenta(orden, { nombre, email, comuna } = {}) {
  const venta = buscarVenta(orden), ticket = buscarTicketPorOrden(orden);
  if (venta && nombre) venta.nombre = String(nombre).slice(0, 90);
  if (venta && comuna) venta.comuna = String(comuna).slice(0, 40);
  if (ticket && nombre) ticket.nombre = String(nombre).slice(0, 90);
  if (ticket && email) ticket.email = String(email).slice(0, 120);
  if (venta || ticket) guardar();
  return !!venta;
}

function obtenerTickets() { return tickets; }
// Las compras de la web con el correo de su ticket y si llevaban banda (30-dic-2026: la reseña a los compradores
// antiguos y la de Webpay y Flow, services/pedir-resena.js). Todas las pasarelas: los pedidos de Flow y Webpay no
// quedan en pedidos.json.
function comprasConCorreo() {
  const porOrden = new Map();
  for (const v of ventas) if (v && v.orden) porOrden.set(String(v.orden), v);
  const out = [];
  for (const t of tickets) {
    if (!t || !t.email) continue;
    const v = porOrden.get(String(t.orden || ''));
    out.push({ email: t.email, nombre: t.nombre || (v && v.nombre) || '', orden: String(t.orden || ''), fecha: (v && v.fecha) || t.fecha,
      conBanda: !(v && (v.soloTapones || v.soloCorreas)), metodo: (v && v.metodo) || '', comuna: (v && v.comuna) || '', color: (v && v.color) || '' });
  }
  return out;
}
function ticketsTotal() { return tickets.length; }

// ¿Ese n° de orden corresponde a un pago ya confirmado? Cubre los 3 métodos
// (MercadoPago, Webpay, Flow) porque todos pasan por registrarVenta().
// El correo que le llega al CLIENTE muestra solo los últimos 8 caracteres
// del n° de orden ("Pedido XXXXXXXX"), así que además del calce exacto se
// acepta que el n° ingresado sea el sufijo (mínimo 6 caracteres) del guardado.
// Busca la venta confirmada que corresponde a un n° de orden (calce exacto o
// por sufijo, mismo criterio que ordenConfirmada). Devuelve el registro
// completo — con su monto autoritativo — o null.
function buscarVenta(orden) {
  const o = String(orden || '').trim().toLowerCase();
  if (!o) return null;
  return ventas.find(v => {
    const guardado = v.orden.toLowerCase();
    if (guardado === o) return true;
    if (o.length >= 6 && guardado.endsWith(o)) return true;
    return false;
  }) || null;
}

function ordenConfirmada(orden) {
  return !!buscarVenta(orden);
}

function resumenVentas(ahoraMs) {
  const ahora = ahoraMs || Date.now();
  const d = diaChileDe(ahora), ayer = diaChileDe(ahora - 86400000);
  let hoyCount = 0, hoyMonto = 0, totMonto = 0, ayerCount = 0, ayerMonto = 0;
  for (const v of ventas) {
    totMonto += v.monto;
    const t = new Date(v.fecha).getTime();
    const dv = diaChileDe(t);
    if (dv === d) { hoyCount++; hoyMonto += v.monto; }
    // Ayer hasta esta misma hora: el "vs ayer" del panel no compara medio día contra uno entero.
    else if (dv === ayer && t <= ahora - 86400000) { ayerCount++; ayerMonto += v.monto; }
  }
  // Las de Mercado Libre van aparte: la tarjeta «Ventas hoy» del panel las
  // suma (pedido del dueño, 7-dic-2026) y la conversión no, porque no salen de
  // las visitas a la web. Las cargadas a mano quedan a las 12:00 de su día.
  const mlHoy = { count: 0, monto: 0 }, mlAyer = { count: 0, monto: 0 };
  for (const v of ventasExternas) {
    if (v.devolucion) continue;
    const t = new Date(v.fecha).getTime();
    const dv = diaChileDe(t);
    if (dv === d) { mlHoy.count++; mlHoy.monto += v.monto; }
    else if (dv === ayer && t <= ahora - 86400000) { mlAyer.count++; mlAyer.monto += v.monto; }
  }
  return {
    hoy: { count: hoyCount, monto: hoyMonto },
    ayerHastaAhora: { count: ayerCount, monto: ayerMonto },
    mlHoy, mlAyerHastaAhora: mlAyer,
    total: { count: ventas.length, monto: totMonto },
    ultimas: ventas.slice(-12).reverse()
  };
}

// Ventas agrupadas por día de Chile, para la utilidad diaria del panel.
// Devuelve SIEMPRE los últimos `dias` días, con ceros incluidos: un día sin
// ventas igual gastó en publicidad y tiene que aparecer en rojo, no faltar.
//
// Incluye las ventas de canales externos (Mercado Libre), marcadas aparte:
// la utilidad no les resta el envío ni la pasarela de la web, y el costo por
// venta de los anuncios no las cuenta. `brutoML` suma las cargadas con precio
// completo, que son las que llevan los cargos de ML.
// Minuto del día en Chile (0–1439) de una fecha. Un solo formateador: se usa
// con cada venta.
const FMT_HORA_CL = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function minutoChile(fecha) {
  const p = FMT_HORA_CL.formatToParts(new Date(fecha));
  const n = t => Number((p.find(x => x.type === t) || {}).value);
  return (n('hour') % 24) * 60 + n('minute');
}

// hastaMinuto (0–1439): solo las ventas de cada día hechas hasta esa hora de
// Chile, para la utilidad «a esta hora» (pedido del dueño, 7-dic-2026).
function ventasPorDia(dias = 14, { hastaMinuto } = {}) {
  const precio = require('./precio').precioBanda();
  const corte = hastaMinuto == null ? null : Number(hastaMinuto);
  const vacio = d => ({ fecha: d, pedidos: 0, unidades: 0, ingresos: 0, conTapones: 0, conCorreas: 0, estimado: false,
                        pedidosExternos: 0, unidadesExternas: 0, ingresosExternos: 0, brutoML: 0,
                        devoluciones: 0, mlEstimado: false, manuales: 0 });
  const mapa = {};
  for (const v of ventas.concat(ventasExternas)) {
    const d = new Date(v.fecha).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    if (corte != null && minutoChile(v.fecha) > corte) continue;
    if (!mapa[d]) mapa[d] = vacio(d);
    if (v.estimado) mapa[d].mlEstimado = true;
    // Cuántas se cargaron a mano: el panel ofrece quitarlas solo en esos días.
    if (esManual(v)) mapa[d].manuales += 1;
    if (v.devolucion) {
      // Devolución (hoy, de Mercado Libre) en su día de compra: no es un
      // pedido ni se fue una banda (volvió); resta lo que cobró el canal.
      mapa[d].devoluciones += 1;
      mapa[d].ingresos += v.monto;
      mapa[d].ingresosExternos += v.monto;
      continue;
    }
    mapa[d].pedidos += 1;
    mapa[d].ingresos += v.monto;
    if (v.externo) {
      mapa[d].pedidosExternos += 1;
      mapa[d].ingresosExternos += v.monto;
      if (v.bruto) mapa[d].brutoML += v.monto;
      if (!v.soloTapones) mapa[d].unidadesExternas += v.unidades || 1;
    }
    if (v.tapones) mapa[d].conTapones += 1;
    if (v.correas) mapa[d].conCorreas += 1;
    if (v.soloTapones || v.soloCorreas) {
      // Pedido de tapones o de correas solas: no lleva banda, así que no suma costo de banda.
    } else if (v.unidades) {
      mapa[d].unidades += v.unidades;
    } else {
      // Venta anterior a que se guardara la cantidad: se estima desde el monto.
      mapa[d].unidades += Math.max(1, Math.round((v.monto || 0) / precio));
      mapa[d].estimado = true;
    }
  }
  const salida = [];
  const ahora = Date.now();
  for (let i = dias - 1; i >= 0; i--) {
    const d = new Date(ahora - i * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    salida.push(mapa[d] || vacio(d));
  }
  return salida;
}

// Vistas diarias de los últimos 30 días (fecha Chile, día por día).
function ultimos30Dias() {
  const dias = [];
  const ahora = Date.now();
  for (let i = 29; i >= 0; i--) {
    const dateStr = new Date(ahora - i * 86400000)
      .toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    dias.push({ fecha: dateStr, vistas: vistasPorDia[dateStr] || 0 });
  }
  return dias;
}

// Ventas diarias (cantidad y monto) de los últimos 30 días.
function ventas30Dias() {
  const porDia = {};
  for (const v of ventas) {
    const d = new Date(v.fecha).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    if (!porDia[d]) porDia[d] = { count: 0, monto: 0 };
    porDia[d].count++;
    porDia[d].monto += v.monto;
  }
  // Las de Mercado Libre, aparte (la tendencia de «Ventas hoy» las suma).
  const ml = {};
  for (const v of ventasExternas) {
    if (v.devolucion) continue;
    const d = new Date(v.fecha).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    ml[d] = ml[d] || { count: 0, monto: 0 };
    ml[d].count++;
    ml[d].monto += v.monto;
  }
  const dias = [];
  const ahora = Date.now();
  for (let i = 29; i >= 0; i--) {
    const dateStr = new Date(ahora - i * 86400000)
      .toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    const dia = porDia[dateStr] || { count: 0, monto: 0 };
    const m = ml[dateStr] || { count: 0, monto: 0 };
    dias.push({ fecha: dateStr, ventas: dia.count, monto: dia.monto, ventasML: m.count, montoML: m.monto });
  }
  return dias;
}

// Ventas por hora del día y por día de semana (hora de Chile). Responde
// "¿cuándo compra la gente?" para programar los anuncios en esas franjas en
// vez de repartir el presupuesto parejo las 24 horas.
function ventasPorMomento() {
  const horas = new Array(24).fill(0);
  const dias = new Array(7).fill(0);   // 0 = domingo
  const MAPA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  for (const v of ventas) {
    const f = new Date(v.fecha);
    if (isNaN(f)) continue;
    const h = Number(f.toLocaleString('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hour12: false })) % 24;
    if (!isNaN(h)) horas[h]++;
    const d = MAPA[f.toLocaleDateString('en-US', { timeZone: 'America/Santiago', weekday: 'short' })];
    if (d !== undefined) dias[d]++;
  }
  return { horas, dias };
}

// Ventas por HORA (hora de Chile): las de hoy y las de los 7 días anteriores
// sumadas. El panel las cruza con el gasto por hora de Meta para ver si las
// horas en que más se gasta son las mismas en que se vende.
function ventasPorHora() {
  const dia = n => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const hoyStr = dia(0), desde = dia(7), hasta = dia(1);
  const hoy = new Array(24).fill(0), ultimos7 = new Array(24).fill(0);
  for (const v of ventas) {
    const f = new Date(v.fecha);
    if (isNaN(f)) continue;
    const d = f.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    const h = Number(f.toLocaleString('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hour12: false })) % 24;
    if (isNaN(h)) continue;
    if (d === hoyStr) hoy[h]++;
    else if (d >= desde && d <= hasta) ultimos7[h]++;
  }
  return { hoy, ultimos7 };
}

// Cuántas ventas cerró cada medio de pago. Cruzado con los co:m-* (por dónde
// INTENTARON pagar) muestra qué pasarela se cae más.
function ventasPorMetodo() {
  const out = {};
  for (const v of ventas) {
    const m = (v.metodo || 'otro').trim();
    out[m] = (out[m] || 0) + 1;
  }
  return out;
}

// Fallos del chatbot por día. Sin esto, si el chat se cae solo se ve en los
// logs de Render y uno se entera cuando un cliente reclama.
const fallosChat = {};
function registrarFalloChat(motivo) {
  const hoy = hoyChile();
  if (!fallosChat[hoy]) {
    fallosChat[hoy] = { n: 0, motivo: '' };
    const dias = Object.keys(fallosChat).sort();
    while (dias.length > 14) delete fallosChat[dias.shift()];
  }
  fallosChat[hoy].n++;
  fallosChat[hoy].motivo = String(motivo || '').slice(0, 120);
}

// Ventas (nombre, fecha y medio de pago) desde `desdeMs`. La lista de
// pedidos del panel las cruza con los pedidos de MercadoPago: ese pago se
// registra con su propio número y el pedido queda como 'pending'.
function ventasDesde(desdeMs) {
  const corte = Number(desdeMs) || 0;
  return ventas
    .filter(v => { const t = Date.parse(v.fecha); return !isNaN(t) && t >= corte; })
    .map(v => ({ nombre: v.nombre || '', fecha: v.fecha, metodo: v.metodo || '', monto: Number(v.monto) || 0 }));
}

// Ventas de los últimos N días, compactas: f=fecha, m=monto, me=método.
function ventasUltimosDias(n) {
  const corte = Date.now() - n * 86400000;
  const out = [];
  for (const v of ventas) {
    const t = new Date(v.fecha).getTime();
    if (!isNaN(t) && t >= corte) out.push({ f: v.fecha, m: v.monto, me: v.metodo || 'otro' });
  }
  return out;
}

function snapshot() {
  const comprasN = ventas.length;
  const conversion = vistasTotal ? +((comprasN / vistasTotal) * 100).toFixed(1) : 0;
  const vistasHoy = vistasPorDia[hoyChile()] || 0;
  const resVentas = resumenVentas();
  const ventasHoyN = resVentas.hoy.count;
  // Conversión del día: compras de hoy ÷ visitas de hoy (ambas hora de Chile).
  const conversionHoy = vistasHoy ? +((ventasHoyN / vistasHoy) * 100).toFixed(1) : 0;
  return {
    visitantesEnVivo: visitantesEnVivo(),
    vistasHoy,
    vistasTotal,
    conversionHoy,                                  // % ventas hoy ÷ visitas hoy
    tiempoPromedioSeg: tiempoPromedioSeg(),
    ventas: resVentas,
    ultimos30: ultimos30Dias(),
    ventas30: ventas30Dias(),
    tickets: tickets.slice().reverse(),
    ticketsTotal: tickets.length,
    conversion,                                     // % ventas ÷ visitas
    embudo: { visitas: vistasTotal, checkouts: checkoutsTotal, ventas: comprasN },
    conducta: { ...eventos },                        // contadores de conducta del visitante
    conductaPorDia: { ...eventosPorDia },            // lo mismo partido por día, para filtrar
    vistasPorDia: { ...vistasPorDia },               // base de visitas por día, para el mismo filtro
    // Visitas por hora de hoy y de ayer, para "vs ayer a esta hora" en el panel.
    vistasHora: { hoy: vistasPorHora[hoyChile()] || [], ayer: vistasPorHora[diaChileDe(Date.now() - 86400000)] || [] },
    // Visitas de los últimos 60 minutos vs el promedio de ese tramo del día.
    ultimaHora: ultimaHora(),
    conversionAccion: { ...conversiones },           // compradores que hicieron cada acción
    conversionesN,                                   // total de compras rastreadas
    ticketPromedio: comprasN ? Math.round(resVentas.total.monto / comprasN) : 0,
    ventasPorMomento: ventasPorMomento(),            // cuándo compran (hora y día)
    ventasPorMetodo: ventasPorMetodo(),              // qué pasarela cierra más
    conversionPorDia: { ...conversionesPorDia },     // canales filtrables por periodo
    // Ventas de los últimos 45 días en crudo (fecha/monto/método). Con esto el
    // panel arma por sí solo el ticket promedio, los métodos y los horarios del
    // periodo elegido, sin necesidad de un agregado por día para cada cosa.
    // 45 días cubre el filtro más largo (30) con margen.
    ventasRecientes: ventasUltimosDias(45),
    fallosChat: { ...fallosChat }                    // salud del chatbot
  };
}

module.exports = {
  init, ping, registrarVenta, ordenConfirmada, buscarVenta, snapshot, visitantesEnVivo, ventasPorDia, minutoChile,
  asignarTicket, reclamarInstagram, completarVenta, obtenerTickets, comprasConCorreo, ticketsTotal, buscarTicketPorOrden, ventaYaRegistrada, importarMercadoLibre,
  quitarMLNetasCargadasAMano, ML_PRECIO_COMPLETO_DESDE, ventasManualesDelDia, quitarVentaManual, resetTiempoPromedio, resetConducta, registrarCheckout, registrarEvento, registrarConversion,
  registrarFalloChat, ventasPorHora, alVender, resumenVentas, ventasDesde, ultimaHora, promedioDeLaHora,
  ventasPorMomento, sesionesPorDia, perfilVisitasPorHora, FUENTES_META
};
