'use strict';
// Los envíos de Starken para la IA DEUS (pedido del dueño, 4-dic-2026: «que
// los busque en el Dashboard de envíos, así sé rápido en qué estado está y
// cuántos días de atraso lleva»).
//
// El «Dashboard de envíos» vive en la cuenta de Starken del dueño
// (starken.cl/historial), no en esta web: el servidor no ve Starken. Así que
// el marcador «DEUS → Starken» (starken.html), tocado en el Historial, lee
// esa tabla y la manda acá a través de deusbrand.cl/envios-starken.html (que
// tiene la clave del panel). Llegan solo estas columnas: N° de orden de flete
// (OF), emisión, cliente, estado, monto y la alerta del dashboard. Nunca RUT,
// teléfono ni dirección.
//
// La IA busca ahí por el nombre (o una parte, sin tildes) o por el N° OF y
// recibe el estado, los días desde la emisión y los días de atraso. Igual que
// buscar_pedido: solo lo que calza y solo para responder en el momento.

const llegada = require('./llegada-starken');

const CLAVE = 'envios-starken.json';
const MAX = 5;               // envíos por búsqueda
const MAX_ATRASADOS = 15;    // en el resumen
const MAX_FILAS = 3000;      // guardadas
const MAX_ENTRADA = 5000;    // por envío del marcador
const GUARDAR_DIAS = 150;    // los más viejos se borran
const PLAZO_HABILES = 3;     // plazo normal de Starken desde la emisión (días hábiles)
const TZ = 'America/Santiago';
const DIA = 86400000;

class ErrorEnvios extends Error {}

const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const corto = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

// El estado como lo cuenta el dashboard: Origen, Tránsito, Destino, Reparto,
// Entregado y Contacto/Término (los textos largos de Starken, «En sucursal de
// destino», caen en el mismo).
function estadoCanon(s) {
  const n = norm(s);
  // El Historial de Starken tiene al lado otra columna, «Estado de pago»: ese no es el del envío (27-dic-2026).
  if (!n || /^(pagad[oa]s?|por pagar|contado|cobrad[oa]s?|(pendiente|estado) de pago)\b/.test(n)) return '';
  if (/anulad/.test(n)) return 'Anulado';
  if (/contacto|termino|no entregad|devuel|rechaz/.test(n)) return 'Contacto/Término';
  if (/entregad/.test(n)) return 'Entregado';
  if (/reparto/.test(n)) return 'Reparto';
  if (/destino/.test(n)) return 'Destino';
  if (/transito/.test(n)) return 'Tránsito';
  if (/origen|emitid|admitid|ingresad/.test(n)) return 'Origen';
  return corto(s, 30);
}
const terminado = estado => estado === 'Entregado' || estado === 'Anulado';

// «02-12-2026», «2/12/26» o «2026-12-02» → «2026-12-02» (o '' si no es fecha).
function fechaISO(s) {
  const t = String(s == null ? '' : s).trim();
  let a, m, d;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (r) { a = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/.exec(t))) { d = +r[1]; m = +r[2]; a = +r[3]; if (a < 100) a += 2000; }
  else return '';
  const f = new Date(Date.UTC(a, m - 1, d));
  if (a < 2020 || a > 2100 || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return '';
  return f.toISOString().slice(0, 10);
}

// Uno solo para todas las llamadas: armar uno por llamada es lento y gasta mucha memoria. El 27-dic-2026, cruzando
// todos los pedidos con todos los envíos, botó el servidor.
const DIA_CHILE = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
function hoyChile(ahora) { return DIA_CHILE.format(new Date(ahora)); }
const utc = iso => Date.parse(iso + 'T00:00:00Z');
const esHabil = llegada.esHabil; // lunes a viernes, sin feriados (services/llegada-starken.js)
const isoDe = t => new Date(t).toISOString().slice(0, 10);

/**
 * Los días de un envío contados hasta hoy (en Chile).
 * - diasDesdeEmision: corridos.
 * - diasHabiles: de lunes a viernes después de la emisión (sin contar feriados).
 * - debiaLlegar: el día en que vence el plazo normal (3 días hábiles).
 * - diasAtraso: días hábiles pasado ese plazo, si todavía no se entrega.
 */
function dias(fila, ahora) {
  if (!fila.emision) return {};
  const desde = utc(fila.emision), hasta = utc(hoyChile(ahora));
  const o = { diasDesdeEmision: Math.max(0, Math.round((hasta - desde) / DIA)) };
  let habiles = 0;
  for (let t = desde + DIA; t <= hasta && habiles < 400; t += DIA) if (esHabil(t)) habiles++;
  let vence = desde, n = 0;
  while (n < PLAZO_HABILES) { vence += DIA; if (esHabil(vence)) n++; }
  o.diasHabiles = habiles;
  o.debiaLlegar = isoDe(vence);
  if (!terminado(fila.estado)) o.diasAtraso = Math.max(0, habiles - PLAZO_HABILES);
  return o;
}

// Lo que llega del marcador → filas limpias. El N° OF es la llave.
function normalizarFilas(filas) {
  if (!Array.isArray(filas)) throw new ErrorEnvios('Faltan los envíos (filas).');
  if (filas.length > MAX_ENTRADA) throw new ErrorEnvios('Son demasiados envíos de una vez (máximo ' + MAX_ENTRADA + ').');
  const porOf = new Map();
  for (const f of filas) {
    if (!f || typeof f !== 'object') continue;
    const of = String(f.of == null ? '' : f.of).replace(/\D/g, '');
    if (of.length < 6 || of.length > 12) continue;
    const fila = { of };
    const emision = fechaISO(f.emision);
    if (emision) fila.emision = emision;
    const cliente = corto(f.cliente, 60);
    if (cliente && /[a-zñáéíóú]/i.test(cliente)) fila.cliente = cliente;
    const estado = estadoCanon(f.estado);
    if (estado) fila.estado = estado;
    const monto = Math.round(Number(String(f.monto == null ? '' : f.monto).replace(/[^\d]/g, '')));
    if (monto > 0 && monto < 10000000) fila.monto = monto;
    // La alerta va aunque venga vacía: «sin alerta» también es un dato (se le borra la vieja).
    if (typeof f.alerta === 'string') fila.alerta = corto(f.alerta.replace(/^[\s⚠️!]+/u, ''), 140);
    // El estado salió de la tabla de Starken (de ahora), no del dashboard (de cuando se actualizó).
    if (f.alDia === true) fila.alDia = true;
    porOf.set(of, Object.assign(porOf.get(of) || {}, fila));
  }
  return [...porOf.values()];
}

const fechaHora = t => new Date(t).toLocaleString('es-CL', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function filaParaIA(f, ahora, reales) {
  const o = {
    of: f.of,
    cliente: f.cliente || null,
    emision: f.emision || null,
    estado: f.estado || 'sin estado',
    ...dias(f, ahora),
    alerta: terminado(f.estado) ? null : f.alerta || null,
    costoEnvio: f.monto || null
  };
  if (f.comuna) o.destino = f.comuna;
  if (f.entrega) o.entregaEstimada = f.entrega;
  // De cuándo es el estado: la hora en que el dashboard (o la tabla de Starken) lo mostraba.
  const al = f.visto ? f.estadoAl || f.visto : null;
  if (al) o.estadoAl = fechaHora(Date.parse(al));
  // Cuándo llega, según su zona, la etiqueta y el estado (pedido del dueño, 12-dic-2026).
  o.llegada = llegada.estimar({ estado: al ? f.estado : undefined, emision: f.emision, comuna: f.comuna, entrega: f.entrega,
    estadoDia: al ? hoyChile(Date.parse(al)) : undefined, entregado: f.entregado }, { hoy: hoyChile(ahora), reales });
  o.seguimiento = llegada.linkSeguimiento(f.of);
  if (!al && f.etiqueta) {
    // Solo se conoce por la etiqueta (services/etiquetas-starken.js): el N° es
    // seguro, el estado real no (no se sabe si ya lo recibieron o lo entregaron).
    o.estado = 'emitido (sale de la etiqueta; el estado real todavía no llega)';
    o.soloEtiqueta = true;
    delete o.diasAtraso;
    delete o.debiaLlegar;
  }
  return o;
}

// ¿Es el mismo cliente? En Starken el nombre suele ir más corto («Juan Soto»
// por «Juan Pablo Soto Rojas»): todas las palabras del nombre más corto
// tienen que estar en el otro, y al menos dos (nombre y apellido).
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'san']);
const palabrasNombre = s => norm(s).split(' ').filter(w => w.length > 1 && !PARTICULAS.has(w));
function mismoCliente(a, b) {
  const wa = palabrasNombre(a), wb = palabrasNombre(b);
  const [menos, mas] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (menos.length < 2) return false;
  return menos.every(w => mas.some(x => x === w || (w.length >= 4 && x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))));
}
// Si en la web dejó solo el nombre («Victor») no alcanza con el nombre: sirve
// el mismo primer nombre y la misma comuna de destino (la de la etiqueta).
function mismoEnvio(p, f) {
  if (mismoCliente(p.nombre, f.cliente)) return true;
  if (!p.comuna || !f.comuna || norm(p.comuna) !== norm(f.comuna)) return false;
  const a = palabrasNombre(p.nombre), b = palabrasNombre(f.cliente);
  return a.length > 0 && b.length > 0 && a[0].length >= 3 && a[0] === b[0];
}

const DIAS_PARA_DESPACHAR = 21;
/**
 * Los pedidos pagados sin enviar que ya están despachados en su Dashboard de
 * envíos de Starken, aunque no haya tocado «Avisar al cliente» (pedido del
 * dueño, 4-dic-2026: la IA le recordaba a cada rato pedidos que ya había
 * mandado). Mismo cliente y emitido desde el día del pedido hasta 21 días
 * después. Cada envío sirve para un solo pedido, del más viejo al más nuevo
 * (si compró dos veces y hay un solo envío, el pedido nuevo sigue pendiente).
 * @param {Array<{fecha: string, nombre: string, comuna?: string}>} pedidos
 * @param {Array} filas  las guardadas (servicio.filasEnMemoria())
 * @returns {Array} por cada pedido, su envío de Starken o null
 */
function cruzarPedidos(pedidos, filas) {
  const lista = Array.isArray(pedidos) ? pedidos : [];
  const out = lista.map(() => null);
  const libres = (Array.isArray(filas) ? filas : []).filter(f => f && f.cliente && f.emision && f.estado !== 'Anulado')
    .sort((a, b) => a.emision.localeCompare(b.emision) || String(a.of).localeCompare(String(b.of)));
  if (!libres.length) return out;
  const usados = new Set();
  lista.map((p, i) => ({ p, i, t: Date.parse(p && p.fecha) })).filter(x => !isNaN(x.t)).sort((a, b) => a.t - b.t).forEach(x => {
    const dia = hoyChile(x.t), hasta = isoDe(utc(dia) + DIAS_PARA_DESPACHAR * DIA);
    const f = libres.find(f => !usados.has(f.of) && f.emision >= dia && f.emision <= hasta && mismoEnvio(x.p, f));
    if (f) { usados.add(f.of); out[x.i] = f; }
  });
  return out;
}

// Más nuevo primero (por emisión y después por N° OF).
const masNuevo = (a, b) => String(b.emision || '').localeCompare(String(a.emision || '')) || String(b.of).localeCompare(String(a.of));

function servicio({ load, save, ahora = () => Date.now() } = {}) {
  let estado = null;
  async function cargar() {
    if (!estado) {
      const e = await load(CLAVE, null);
      estado = e && Array.isArray(e.filas) ? e : { actualizado: null, filas: [] };
      for (const f of estado.filas) if (f.estado && !estadoCanon(f.estado)) delete f.estado; // quedó un «Pagado» como estado
    }
    return estado;
  }
  const horasDe = iso => Math.max(0, Math.round((ahora() - Date.parse(iso)) / 3600000));
  const horasDesde = e => e.actualizado ? horasDe(e.actualizado) : null;
  // Los del último envío del marcador: los demás ya no salen en el dashboard
  // y su estado puede estar viejo, así que no entran en las cuentas.
  const actuales = e => e.filas.filter(f => f.visto === e.actualizado);

  return {
    /** Lee lo guardado (al arrancar el servidor) para tenerlo a mano sin esperar. */
    async precargar() { await cargar(); },
    /** Las filas ya cargadas, sin esperar (vacío si todavía no se cargan). */
    filasEnMemoria() { return estado ? estado.filas : []; },

    /**
     * @param {Array} filas  las del marcador
     * @param {object} [o]   { haceMin: hace cuántos minutos se actualizó el dashboard (su «actualizado hace N min») }
     */
    async guardar(filas, { haceMin } = {}) {
      const nuevas = normalizarFilas(filas);
      if (!nuevas.length) throw new ErrorEnvios('No encontré envíos con N° OF en lo que llegó.');
      const e = await cargar();
      const t = ahora(), visto = new Date(t).toISOString();
      const hace = haceMin !== null && haceMin !== undefined && haceMin !== '' && Number.isFinite(+haceMin) && +haceMin >= 0 ? Math.min(Math.round(+haceMin), 525600) : null;
      const delDashboard = new Date(t - (hace || 0) * 60000).toISOString();
      const porOf = new Map(e.filas.map(f => [f.of, f]));
      for (const n of nuevas) {
        const antes = porOf.get(n.of);
        const { alDia, ...resto } = n;
        const estadoAl = alDia ? visto : delDashboard;
        // Un dashboard sin actualizar no pisa un estado más nuevo que ya se sabía.
        if (antes && antes.estadoAl && antes.estadoAl > estadoAl) { delete resto.estado; delete resto.alerta; }
        const f = Object.assign({}, antes, resto, { visto });
        if (resto.estado) f.estadoAl = estadoAl;
        // Un envío entregado (o anulado) no vuelve atrás (12-dic-2026, el dueño:
        // «algunos de esos ya fueron entregados» y salían atrasados): si el
        // dashboard, sin actualizar, lo trae otra vez «en Destino», manda lo que
        // ya se sabía. Y uno terminado no tiene atraso: su alerta no corre.
        if (antes && terminado(antes.estado) && !terminado(f.estado)) { f.estado = antes.estado; if (antes.estadoAl) f.estadoAl = antes.estadoAl; else delete f.estadoAl; }
        if (terminado(f.estado)) delete f.alerta;
        // Para medir cuánto demora de verdad cada zona (services/llegada-starken.js):
        // el último día en que se vio sin entregar y el primero en que se vio entregado.
        const dia = hoyChile(Date.parse(f.estadoAl || visto));
        if (f.estado && !terminado(f.estado) && (!f.sinEntregarVisto || dia > f.sinEntregarVisto)) f.sinEntregarVisto = dia;
        if (f.estado === 'Entregado' && !f.entregado) f.entregado = dia;
        porOf.set(n.of, f);
      }
      e.estadosAl = delDashboard;
      const corte = isoDe(t - GUARDAR_DIAS * DIA);
      e.filas = [...porOf.values()].filter(f => !f.emision || f.emision >= corte).sort(masNuevo).slice(0, MAX_FILAS);
      e.actualizado = visto;
      await save(CLAVE, e);
      const hoy = actuales(e);
      return {
        ok: true,
        recibidos: nuevas.length,
        sinEntregar: hoy.filter(f => !terminado(f.estado)).length,
        entregados: hoy.filter(f => f.estado === 'Entregado').length,
        conAlerta: hoy.filter(f => f.alerta).length,
        guardados: e.filas.length
      };
    },

    /**
     * Los envíos leídos de las etiquetas de Starken (services/etiquetas-starken.js):
     * { of, cliente, comuna, emision, entrega }. Se suman a los del dashboard sin
     * tocar su estado ni la fecha del último marcador.
     */
    async agregarEtiquetas(filas) {
      const e = await cargar();
      const porOf = new Map(e.filas.map(f => [f.of, f]));
      let nuevos = 0;
      for (const r of Array.isArray(filas) ? filas : []) {
        const of = String((r && r.of) || '').replace(/\D/g, '');
        if (of.length < 6 || of.length > 12) continue;
        const antes = porOf.get(of);
        const f = Object.assign({ of }, antes);
        const cliente = corto(r.cliente, 60);
        if (!f.cliente && cliente && /[a-zñáéíóú]/i.test(cliente)) f.cliente = cliente;
        const emision = fechaISO(r.emision);
        if (!f.emision && emision) f.emision = emision;
        const entrega = fechaISO(r.entrega);
        if (entrega) f.entrega = entrega;
        const comuna = corto(r.comuna, 40);
        if (comuna) f.comuna = comuna;
        // Contado o por pagar (services/etiquetas-starken.js, tipoPago).
        if (r.pago === 'contado' || r.pago === 'por-pagar') f.pago = r.pago;
        f.etiqueta = true;
        if (!antes) nuevos++;
        porOf.set(of, f);
      }
      const corte = isoDe(ahora() - GUARDAR_DIAS * DIA);
      e.filas = [...porOf.values()].filter(f => !f.emision || f.emision >= corte).sort(masNuevo).slice(0, MAX_FILAS);
      e.etiquetas = { ultima: new Date(ahora()).toISOString(), total: e.filas.filter(f => f.etiqueta).length };
      await save(CLAVE, e);
      return { ok: true, nuevos, guardados: e.filas.length };
    },

    /** Un cliente o un N° OF: hasta 5 envíos, del más nuevo al más viejo. */
    async buscar(texto) {
      const palabras = norm(texto).split(' ').filter(Boolean);
      const numero = String(texto == null ? '' : texto).replace(/\D/g, '');
      if (norm(texto).replace(/\s+/g, '').length < 3) throw new ErrorEnvios('Escribe al menos 3 letras del nombre o el N° OF.');
      const e = await cargar();
      const t = ahora();
      // Cada palabra tiene que ser el comienzo de una palabra del nombre
      // (como buscar_pedido): «fuen» encuentra a «Fuentes».
      const aciertos = f => {
        const nombre = norm(f.cliente).split(' ').filter(Boolean);
        return nombre.length ? palabras.filter(w => nombre.some(x => x.startsWith(w))).length : 0;
      };
      const porNumero = f => numero.length >= 5 && f.of.includes(numero);
      const reales = llegada.plazosReales(e.filas);
      let todos = e.filas.filter(f => (palabras.length && aciertos(f) === palabras.length) || porNumero(f));
      // En Starken el nombre suele ir más corto: «Juan Pablo Soto» está
      // como «Juan Soto». Si no hay ninguno exacto, sirve con que
      // falte una palabra (y calcen al menos dos), avisando que es aproximado.
      let aproximado = false;
      if (!todos.length && palabras.length >= 3) {
        todos = e.filas.filter(f => aciertos(f) >= Math.max(2, palabras.length - 1));
        aproximado = todos.length > 0;
      }
      todos.sort(masNuevo);
      const o = { actualizado: e.actualizado, horasDesde: horasDesde(e), etiquetas: e.etiquetas || null, total: todos.length, envios: todos.slice(0, MAX).map(f => filaParaIA(f, t, reales)) };
      if (e.estadosAl) { o.estadosDelDashboard = fechaHora(Date.parse(e.estadosAl)); o.horasDesdeEstados = horasDe(e.estadosAl); }
      if (aproximado) o.aproximado = true;
      return o;
    },

    /** Cuántos hay por estado y los atrasados (del último envío del marcador). */
    async resumen() {
      const e = await cargar();
      const t = ahora();
      const hoy = actuales(e);
      const porEstado = {};
      for (const f of hoy) { const k = f.estado || 'sin estado'; porEstado[k] = (porEstado[k] || 0) + 1; }
      const reales = llegada.plazosReales(e.filas);
      const pendientes = hoy.filter(f => !terminado(f.estado)).map(f => filaParaIA(f, t, reales));
      const atrasados = pendientes.filter(f => f.diasAtraso > 0 || f.alerta)
        .sort((a, b) => (b.diasAtraso || 0) - (a.diasAtraso || 0) || (b.diasDesdeEmision || 0) - (a.diasDesdeEmision || 0));
      return {
        actualizado: e.actualizado,
        horasDesde: horasDesde(e),
        etiquetas: e.etiquetas || null,
        total: hoy.length,
        porEstado,
        sinEntregar: pendientes.length,
        conAtraso: pendientes.filter(f => f.diasAtraso > 0).length,
        conAlerta: hoy.filter(f => f.alerta).length,
        atrasados: atrasados.slice(0, MAX_ATRASADOS),
        masAtrasados: Math.max(0, atrasados.length - MAX_ATRASADOS),
        estadosDelDashboard: e.estadosAl ? fechaHora(Date.parse(e.estadosAl)) : null,
        horasDesdeEstados: e.estadosAl ? horasDe(e.estadosAl) : null,
        // Lo que de verdad demoran los envíos por región (días hábiles desde la emisión), con las entregas medidas.
        plazosRealesPorRegion: reales.porRegion
      };
    },

    /** Solo cuentas (métricas): cuántos hay en cada estado de los emitidos hace `dias` o menos, y cuándo se leyó por última vez. */
    async cuentaPorEstado(dias) {
      const e = await cargar(), desde = isoDe(ahora() - dias * DIA), porEstado = {};
      for (const f of e.filas) if (f.emision && f.emision >= desde) { const k = f.estado || 'sin estado'; porEstado[k] = (porEstado[k] || 0) + 1; }
      return { leidos: e.actualizado, estadosAl: e.estadosAl || null, porEstado, soloDesdeElChrome: e.solo || null };
    },

    /** Cómo le fue al script del Chrome del dueño leyendo solo el Historial (deus-starken.user.js, 27-dic-2026). Sin datos de nadie. */
    async anotarLectura(d, r) {
      const e = await cargar(), num = v => Math.max(0, Math.min(9999, Math.round(Number(v)) || 0));
      e.solo = { cuando: new Date(ahora()).toISOString(), ok: !!r, version: corto(d && d.v, 12), ...(r ? { leidos: r.recibidos, entregados: r.entregados, paginas: num(d && d.paginas), ultimaBuena: new Date(ahora()).toISOString() }
        : { motivo: corto(d && d.motivo, 30) || 'sin-motivo', detalle: corto(d && d.detalle, 200), ultimaBuena: (e.solo && e.solo.ultimaBuena) || null }) };
      await save(CLAVE, e);
      return { ok: true };
    },

    /**
     * Todos los guardados, para la sección «Envíos» del panel (pedido del dueño,
     * 19-dic-2026: el Dashboard de envíos de Starken al actualizar se queda
     * solo con el último mes). Del más nuevo al más viejo, con los días a hoy.
     * Los que solo se conocen por su etiqueta van sin estado (no se sabe).
     */
    async listado() {
      const e = await cargar();
      const t = ahora();
      const filas = e.filas.slice().sort(masNuevo).map(f => {
        const o = { of: f.of };
        for (const k of ['emision', 'cliente', 'comuna', 'entrega', 'monto', 'entregado', 'pago']) if (f[k]) o[k] = f[k];
        const d = dias(f, t);
        if (d.diasDesdeEmision !== undefined) o.dias = d.diasDesdeEmision;
        if (f.visto && f.estado) {
          o.estado = f.estado;
          o.estadoAl = hoyChile(Date.parse(f.estadoAl || f.visto));
          if (!terminado(f.estado)) { if (d.diasAtraso) o.atraso = d.diasAtraso; if (f.alerta) o.alerta = f.alerta; }
          if (f.visto === e.actualizado) o.ultimo = true; // salió en el último marcador
        }
        return o;
      });
      return {
        actualizado: e.actualizado,
        estadosDelDashboard: e.estadosAl ? fechaHora(Date.parse(e.estadosAl)) : null,
        etiquetas: e.etiquetas || null,
        guardarDias: GUARDAR_DIAS,
        total: filas.length,
        filas
      };
    }
  };
}

module.exports = { servicio, normalizarFilas, estadoCanon, fechaISO, dias, hoyChile, cruzarPedidos, mismoCliente, mismoEnvio, ErrorEnvios, CLAVE, PLAZO_HABILES, MAX, DIAS_PARA_DESPACHAR };
