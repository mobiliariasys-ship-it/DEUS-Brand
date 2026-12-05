// Cupo diario de Resend con reserva para los correos de las ventas.
//
// Pedido del dueño (4-dic-2026): "reserva correos para los pagos y envíos de
// confirmación de compra". Ese día las ventas de las 02:22 y las 08:52 no le
// llegaron al correo mientras los de la ruleta seguían saliendo.
//
//  · Los correos de venta (nuevo pedido, pago confirmado, confirmación al
//    cliente, envío, pago fallido) que no salen por ningún lado quedan en cola
//    y se reintentan solos cada 10 minutos, por 3 días; el dueño recibe un
//    aviso al celular. (La prioridad frente al marketing y los reintentos al
//    momento están en services/email.js.)
//  · Reserva diaria, por si la cuenta de Resend tiene tope por día (el plan
//    gratis manda 100): con RESEND_LIMITE_DIA puesto, el marketing (ruleta,
//    recordatorios, rescate, 11:11, carrito abandonado) solo usa el cupo hasta
//    dejar libres RESEND_RESERVA_VENTAS (25 por defecto). Sin la variable (o en
//    0) no hay tope diario: es el caso del plan Pro, el que tiene la tienda.
//    Cuando Resend dice que se quedó sin cupo, el marketing espera 30 minutos.
// Se cuenta en una ventana de 24 horas que se guarda en la base, así que un
// reinicio del servidor no le devuelve cupo al marketing.
const DIA = 24 * 60 * 60 * 1000;
const ARCHIVO = 'correos-cupo.json';
const PAUSA_SIN_CUPO = 30 * 60 * 1000;
const VIDA_COLA = 3 * DIA;
const MAX_COLA = 60;
const MAX_ADJUNTOS = 1024 * 1024; // fotos de una reseña: si pesan más, se reintenta sin ellas

// Freno por Gmail (4-dic-2026). Ese día Gmail dejó de aceptar casi todos los
// correos del dominio (88 % quedaba en "Sent"/"Delivery delayed"), con la firma
// DKIM y el SPF en orden: era reputación, y el marketing masivo la empeora.
// Mientras Gmail retenga la mitad o más de los últimos correos (con 10 o más
// de muestra), el marketing MASIVO a Gmail (recordatorios, rescate, 11:11,
// carrito abandonado) espera; se suelta solo cuando baja del 25 %. Los correos
// de venta siguen saliendo. El premio de la ruleta a Gmail tampoco se manda
// en un giro nuevo: el código sale en la pantalla para copiarlo (server.js,
// /ruleta/girar con email.premioEnPausa; aprobado por el dueño el 4-dic-2026).
// FRENO_GMAIL=0 lo apaga.
const FRENO_MIN = 10, FRENO_ON = 0.5, FRENO_OFF = 0.25;
// Al soltarse el freno, el marketing masivo a Gmail vuelve de a poco: Google
// pide no subir el volumen de golpe después de una pausa (Postmaster, 4-dic-2026).
// Como mucho 50 por hora el primer día y el segundo; desde el tercero, sin
// tope. El dueño eligió 25 por hora el 5-dic-2026 en la mañana (antes 4, 8 y
// 16) y esa misma tarde lo subió a 50 desde ya: Gmail entregaba 69 de 73 y la
// IA DEUS avisó que a 25 los rescates no alcanzaban a salir antes de las 21:00.
// Lo que no alcanza a salir espera su turno en la próxima vuelta.
const RAMPA_GMAIL = [50, 50];
const HORA_MS = 60 * 60 * 1000;
function proveedorDe(correo) {
  const d = String(correo || '').toLowerCase().split('@')[1] || '';
  if (/^(gmail|googlemail)\.com$/.test(d)) return 'gmail';
  if (/^(hotmail|outlook|live|msn)\.[a-z.]+$/.test(d)) return 'microsoft';
  if (/^(yahoo|ymail)\.[a-z.]+$/.test(d)) return 'yahoo';
  if (/^(icloud|me|mac)\.com$/.test(d)) return 'apple';
  return 'otros';
}
const frenoApagado = () => process.env.FRENO_GMAIL === '0';

function numeroEnv(v, porDefecto) {
  if (v === undefined || v === null || String(v).trim() === '') return porDefecto;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : porDefecto;
}

// Resend responde 429 con "daily_quota_exceeded" o "monthly_quota_exceeded".
const esSinCupo = r => !!r && !r.ok && /quota/i.test(String(r.cuerpo || ''));

// Lo que se muestra del error de Resend, sin correos de nadie.
function errorPublico(r, t) {
  const cuerpo = String((r && r.cuerpo) || '');
  let nombre = '', mensaje = cuerpo;
  try { const j = JSON.parse(cuerpo); nombre = String(j.name || ''); mensaje = String(j.message || cuerpo); } catch (e) { /* texto plano */ }
  const limpio = s => s.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[correo]').replace(/\s+/g, ' ').trim().slice(0, 160);
  return { fecha: new Date(t).toISOString(), status: Number((r && r.status) || 0), nombre: limpio(nombre).slice(0, 40), mensaje: limpio(mensaje) };
}

function crearCupo({
  load, save,
  ahora = () => Date.now(),
  limite = () => numeroEnv(process.env.RESEND_LIMITE_DIA, 0),
  reserva = () => numeroEnv(process.env.RESEND_RESERVA_VENTAS, 25),
  esperaGuardar = 2000
} = {}) {
  let st = null, cargando = null, guardarT = null;
  const vacio = () => ({ envios: [], retenidos: [], sinCupoHasta: 0, ultimoError: null, cola: [], ventas: [], prueba: null, freno: null, gmailMasivo: [], errores: [] });
  const lista = v => Array.isArray(v) ? v : [];

  function cargar() {
    if (st) return Promise.resolve(st);
    if (!cargando) {
      cargando = Promise.resolve()
        .then(() => (load ? load(ARCHIVO, null) : null))
        .catch(() => null)
        .then(d => {
          const v = vacio();
          if (d && typeof d === 'object') {
            v.envios = lista(d.envios).filter(e => e && Number.isFinite(e.t));
            v.retenidos = lista(d.retenidos).filter(Number.isFinite);
            v.sinCupoHasta = Number(d.sinCupoHasta) || 0;
            v.ultimoError = d.ultimoError || null;
            v.cola = lista(d.cola).filter(c => c && c.subject && c.html);
            v.ventas = lista(d.ventas).slice(-20);
            v.prueba = d.prueba || null;
            v.freno = d.freno && typeof d.freno === 'object' ? d.freno : null;
            v.gmailMasivo = lista(d.gmailMasivo).filter(Number.isFinite);
            v.errores = lista(d.errores).filter(Number.isFinite);
          }
          st = v;
          return st;
        });
    }
    return cargando;
  }

  function guardar(alTiro) {
    if (!save) return Promise.resolve();
    const escribir = () => Promise.resolve().then(() => save(ARCHIVO, st)).catch(e => console.error('[correos] guardar:', e.message));
    if (alTiro) { if (guardarT) { clearTimeout(guardarT); guardarT = null; } return escribir(); }
    if (!guardarT) {
      guardarT = setTimeout(() => { guardarT = null; escribir(); }, esperaGuardar);
      if (guardarT.unref) guardarT.unref();
    }
    return Promise.resolve();
  }

  function podar(t) {
    st.envios = st.envios.filter(e => t - e.t < DIA);
    st.retenidos = st.retenidos.filter(x => t - x < DIA);
    st.cola = st.cola.filter(c => t - c.creado < VIDA_COLA);
    st.gmailMasivo = st.gmailMasivo.filter(x => t - x < HORA_MS);
    st.errores = st.errores.filter(x => t - x < DIA);
  }

  // Cuántos correos masivos a Gmail pueden salir por hora mientras vuelve de a
  // poco después del freno (0 = sin tope).
  function topeRampa(t) {
    if (frenoApagado() || !st.freno || st.freno.activo) return 0;
    const s = Date.parse(st.freno.suelto);
    if (isNaN(s) || t < s) return 0;
    const dia = Math.floor((t - s) / DIA);
    return dia < RAMPA_GMAIL.length ? RAMPA_GMAIL[dia] : 0;
  }

  // La vuelta de a poco en números: tope de esta hora, cuántos salieron en la
  // última hora, y cuándo sube (y a cuánto; 0 = sin tope).
  function rampaAhora(t) {
    const tope = topeRampa(t);
    if (!tope) return null;
    const s = Date.parse(st.freno.suelto), dia = Math.floor((t - s) / DIA);
    return { porHora: tope, enLaHora: st.gmailMasivo.filter(x => t - x < HORA_MS).length, sube: new Date(s + (dia + 1) * DIA).toISOString(), luego: RAMPA_GMAIL[dia + 1] || 0 };
  }

  // ¿Puede salir un correo de marketing? { ok } o { ok:false, motivo } (el
  // motivo dice "quota" para que los envíos en tanda se detengan como cuando
  // Resend se queda sin cupo, y sigan en su próxima vuelta).
  // `opciones.sinRampa`: el carrito abandonado (uno por persona, lo provoca ella
  // misma al empezar a pagar) no espera la vuelta de a poco, pero cuenta en ella.
  async function puedeMarketing(to, masivo, opciones = {}) {
    await cargar();
    const t = ahora();
    podar(t);
    if (masivo && frenoActivo() && proveedorDe(to) === 'gmail') {
      st.freno.frenados = (st.freno.frenados || 0) + 1;
      guardar();
      return { ok: false, motivo: 'Gmail está reteniendo los correos del dominio (quota): el marketing a Gmail espera para que pasen los de las ventas' };
    }
    const tope = masivo && proveedorDe(to) === 'gmail' ? topeRampa(t) : 0;
    if (tope && !opciones.sinRampa && st.gmailMasivo.length >= tope) {
      return { ok: false, motivo: 'Gmail recién volvió a entregar (quota): el marketing a Gmail vuelve de a poco, ' + tope + ' por hora' };
    }
    let motivo = '';
    if (st.sinCupoHasta > t) motivo = 'Resend se quedó sin cupo hace poco (quota): el marketing espera para no quitarle correos a las ventas';
    else {
      const lim = limite();
      if (lim > 0 && st.envios.length >= Math.max(0, lim - reserva())) {
        motivo = 'Cupo del día reservado para los correos de las ventas (quota): ' + st.envios.length + ' de ' + lim + ' enviados en 24 h';
      }
    }
    if (!motivo) {
      if (tope) { st.gmailMasivo.push(t); guardar(); }
      return { ok: true };
    }
    st.retenidos.push(t);
    guardar();
    return { ok: false, motivo };
  }

  // ¿Ya salieron a Gmail los correos masivos que permite esta hora de la vuelta
  // de a poco? El rescate y los recordatorios lo miran antes de preparar cada
  // correo: ese espera su turno (sin gastar un código ni contar como falla) y
  // siguen con los que no son de Gmail (5-dic-2026: antes el primero que
  // chocaba con el tope detenía la tanda entera).
  function rampaLlena(to) {
    if (proveedorDe(to) !== 'gmail') return false;
    if (!st) { cargar().catch(() => {}); return false; }
    const t = ahora();
    const tope = topeRampa(t);
    return !!tope && st.gmailMasivo.filter(x => t - x < HORA_MS).length >= tope;
  }

  // Lo que respondió Resend a un correo ('venta' o 'marketing'). `extra.alDueno`:
  // el correo iba al dueño (sin `to`). Del de venta se guarda el id de Resend
  // para ver después si Gmail lo recibió (email.revisarEntregas).
  async function registrar(clase, r, extra = {}) {
    if (!r) return;
    if (!r.ok && !r.status && /^Falta /.test(String(r.cuerpo || ''))) return; // sin Resend configurado: no es cupo
    await cargar();
    const t = ahora();
    podar(t);
    if (r.ok) st.envios.push({ t, c: clase === 'marketing' ? 'm' : 'v' });
    else {
      st.ultimoError = errorPublico(r, t);
      if (esSinCupo(r)) st.sinCupoHasta = t + PAUSA_SIN_CUPO;
      // Rechazos de Resend para el vigía de correos (services/vigia-correos.js):
      // sin la cuota (tiene su aviso) ni una dirección mal escrita por un cliente (422).
      else if (r.status !== 422) st.errores.push(t);
    }
    const dueno = !!(extra && extra.alDueno);
    if (clase !== 'marketing') anotarVenta(t, r.ok ? { ok: true, via: 'resend', dueno, id: r.id ? String(r.id).slice(0, 64) : null } : { ok: false, via: 'resend', dueno, ...errorPublico(r, t) });
    guardar();
  }

  // Cómo le fue a cada correo de venta (los últimos 20, sin asunto ni correo).
  function anotarVenta(t, info) {
    st.ventas.push({ fecha: new Date(t).toISOString(), ...info });
    if (st.ventas.length > 20) st.ventas = st.ventas.slice(-20);
  }
  async function ventaPorOtroLado(via, alDueno) {
    await cargar();
    anotarVenta(ahora(), { ok: via !== 'cola', via, dueno: !!alDueno });
    guardar();
  }
  // Los últimos correos de venta que Resend aceptó, con su id (más nuevo primero).
  async function ventasPorRevisar(n = 8) {
    await cargar();
    return st.ventas.filter(v => v && v.ok && v.id).slice(-n).reverse().map(v => ({ ...v }));
  }

  // ¿Está puesto el freno por Gmail? (sin leer la base: lo último cargado)
  function frenoActivo() { return !frenoApagado() && !!(st && st.freno && st.freno.activo); }
  // Con lo que dice el panorama de Resend sobre Gmail ({ total, sin }), pone o
  // suelta el freno. Devuelve el estado y si cambió.
  async function ajustarFreno(gmail) {
    await cargar();
    const t = ahora();
    const total = Number(gmail && gmail.total) || 0, sin = Number(gmail && gmail.sin) || 0;
    const tasa = total ? sin / total : 0;
    const antes = !!(st.freno && st.freno.activo);
    let activo = antes;
    if (frenoApagado()) activo = false;
    else if (!antes && total >= FRENO_MIN && tasa >= FRENO_ON) activo = true;
    else if (antes && (total < FRENO_MIN || tasa < FRENO_OFF)) activo = false;
    // Cuándo se soltó: desde ahí el marketing masivo a Gmail vuelve de a poco.
    const suelto = activo ? null : antes ? new Date(t).toISOString() : (st.freno && st.freno.suelto) || null;
    st.freno = {
      activo,
      desde: activo ? (antes && st.freno.desde ? st.freno.desde : new Date(t).toISOString()) : null,
      revisado: new Date(t).toISOString(),
      gmail: { total, sinEntregar: sin },
      frenados: activo && antes ? (st.freno.frenados || 0) : 0,
      ...(suelto ? { suelto } : {})
    };
    await guardar(true);
    return { ...st.freno, cambio: activo !== antes };
  }

  // Un correo que no salió por el freno sin pasar por puedeMarketing (el premio
  // de la ruleta a Gmail, que va a la pantalla): se suma a los frenados.
  async function anotarFrenado() {
    await cargar();
    if (!frenoActivo()) return;
    st.freno.frenados = (st.freno.frenados || 0) + 1;
    guardar();
  }

  // La prueba que hace el servidor al arrancar (ver email.probarCorreoDueno).
  async function prueba(p) {
    await cargar();
    if (p === undefined) return st.prueba;
    st.prueba = { ...(st.prueba || {}), ...p };
    await guardar(true);
    return st.prueba;
  }

  // Un correo de venta que no salió por ningún lado: a la cola.
  async function encolar({ subject, html, attachments, to, cabeceras }) {
    await cargar();
    const t = ahora();
    podar(t);
    let adj = Array.isArray(attachments) && attachments.length ? attachments : null;
    let sinFotos = false;
    if (adj && JSON.stringify(adj).length > MAX_ADJUNTOS) { adj = null; sinFotos = true; }
    st.cola.push({
      id: t.toString(36) + Math.random().toString(36).slice(2, 6),
      creado: t, intentos: 0,
      subject: String(subject), html: String(html) + (sinFotos ? '<p style="color:#888">(Las fotos no se reenviaron: míralas en el panel.)</p>' : ''),
      attachments: adj, to: to || null, cabeceras: cabeceras || null
    });
    if (st.cola.length > MAX_COLA) st.cola = st.cola.slice(-MAX_COLA);
    await guardar(true);
    return st.cola.length;
  }

  // Reintenta la cola, del más antiguo al más nuevo. `enviar(item)` devuelve
  // { ok, status, cuerpo }. Si Resend sigue sin cupo, para hasta la próxima.
  let reintentando = null;
  function reintentar(enviar, { pausa = 600, esperar = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    if (reintentando) return reintentando;
    reintentando = (async () => {
      await cargar();
      podar(ahora());
      let enviados = 0;
      for (const item of st.cola.slice()) {
        let r;
        try { r = await enviar(item); } catch (e) { r = { ok: false, status: 0, cuerpo: e.message }; }
        if (r && r.ok) { st.cola = st.cola.filter(c => c.id !== item.id); enviados++; await guardar(true); }
        else { item.intentos++; if (esSinCupo(r)) break; }
        await esperar(pausa);
      }
      await guardar(true);
      return { enviados, pendientes: st.cola.length };
    })().finally(() => { reintentando = null; });
    return reintentando;
  }

  // Para /admin/metricas/correos y la IA: solo cuentas, sin correos ni asuntos
  // (los asuntos llevan el nombre del cliente). `entregas` (opcional): { id:
  // último estado en Resend } para decir si cada correo de venta llegó.
  async function resumen(entregas) {
    await cargar();
    const t = ahora();
    podar(t);
    const lim = limite(), res = reserva();
    const ventas = st.envios.filter(e => e.c === 'v').length;
    const masAntiguo = st.cola.length ? Math.min(...st.cola.map(c => c.creado)) : null;
    return {
      nota: 'Correos que salieron por Resend en las últimas 24 horas. Los de venta (nuevo pedido, pago confirmado, confirmación al cliente, envío, pago fallido) pasan antes que el marketing (ruleta, recordatorios, rescate, 11:11, carrito abandonado), se reintentan al momento y, si igual no salen, quedan en cola y se reintentan solos. Con RESEND_LIMITE_DIA puesto, además se les reserva cupo diario.',
      limiteDia: lim || 'sin tope diario',
      reservaVentas: lim ? res : 0,
      ultimas24h: { enviados: st.envios.length, ventas, marketing: st.envios.length - ventas, marketingRetenido: st.retenidos.length },
      cupoMarketingLibre: lim ? Math.max(0, lim - res - st.envios.length) : 'sin tope',
      resendSinCupoAhora: st.sinCupoHasta > t,
      ultimoError: st.ultimoError,
      erroresUltimaHora: st.errores.filter(x => t - x < HORA_MS).length,
      ultimosCorreosDeVenta: st.ventas.slice(-10).reverse().map(({ id, ...v }) => (id && entregas && entregas[id] ? { ...v, entrega: entregas[id] } : v)),
      pruebaAlDueno: st.prueba,
      frenoGmail: st.freno ? {
        ...st.freno, activo: frenoActivo(),
        ...(frenoApagado() ? { nota: 'apagado con FRENO_GMAIL=0' } : {}),
        ...(topeRampa(t) ? { vuelveDeAPoco: 'el marketing masivo a Gmail sale como mucho ' + topeRampa(t) + ' por hora (' + st.gmailMasivo.length + ' en la última hora); sube cada día y desde el día ' + (RAMPA_GMAIL.length + 1) + ' no tiene tope', rampa: rampaAhora(t) } : {})
      } : null,
      colaVentas: { pendientes: st.cola.length, masAntiguo: masAntiguo ? new Date(masAntiguo).toISOString() : null }
    };
  }

  return { puedeMarketing, registrar, encolar, reintentar, resumen, ventaPorOtroLado, ventasPorRevisar, prueba, frenoActivo, rampaLlena, ajustarFreno, anotarFrenado, _estado: () => st };
}

let instancia = null;
function servicio() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearCupo({ load: persist.load, save: persist.save });
  }
  return instancia;
}

module.exports = { crearCupo, servicio, esSinCupo, errorPublico, numeroEnv, proveedorDe, ARCHIVO, DIA, FRENO_MIN };
