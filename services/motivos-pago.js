'use strict';
// Por qué se cae cada pago (pedido #219 de la IA DEUS, 6-dic-2026).
//
// En la semana al 5-dic, 64 llegaron a la pasarela y pagaron 44: se perdió un
// 31% (la anterior, 21%), y la tienda no guardaba por qué. Acá queda, de cada
// intento que sale a Webpay (Flow) o a Mercado Pago:
//   - el medio y el navegador (el de Instagram, el de Facebook, el de TikTok o
//     uno normal), si es celular o PC y el sistema (iOS / Android);
//   - cómo terminó: pagado, rechazado, anulado, «volvió sin pagar» (volvió a la
//     tienda sin terminar) o, si nunca hubo respuesta, «sin respuesta» (cerró
//     la ventana, se le venció o se quedó en la app del banco);
//   - el motivo que entrega la pasarela: el lastError de Flow
//     (payment/getStatusExtended) o el status_detail de Mercado Pago.
//
// Sin datos de clientes: solo el n° de orden y una huella del correo o del teléfono
// (sha256 recortado) para saber si la misma persona pagó después con otro intento, sin
// guardar el dato. El archivo igual va en .gitignore y el servidor no sirve
// ningún .json. Nada de esto puede trabar un pago: todo atrapa sus errores.

const crypto = require('crypto');

const ARCHIVO = 'motivos-pago.json';
const MAX = 3000;            // los intentos más nuevos
const DIA_MS = 86400000;
const EN_CURSO_MS = 30 * 60000; // un intento de menos de 30 min puede estar pagándose todavía

// Mientras más alto, más definitivo: un estado solo cambia por otro de igual o
// mayor rango, y «pagado» no cambia nunca.
const RANGO = { 'en-pasarela': 1, pendiente: 2, volvio: 3, rechazado: 4, anulado: 4, pagado: 5 };
const MEDIOS = ['webpay', 'mercadopago'];
// Qué medio iba primero en la pantalla cuando eligió: el que va primero se elige más solo por ir primero. Hasta
// que el orden cambió (27-dic-2026, 00:44 UTC) Webpay iba primero para todos; desde ahí lo manda la página.
const CAMBIO_DE_ORDEN = Date.parse('2026-12-27T00:44:00Z');
const primeroDe = x => (MEDIOS.includes(x.primero) ? x.primero : Date.parse(x.fecha) < CAMBIO_DE_ORDEN ? 'webpay' : null);
const USO_MIN = 15; // personas en cada orden para saber cuál se usa más de verdad

function navegadorDe(ua) {
  const u = String(ua || '');
  if (/Instagram/i.test(u)) return 'instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|\[FB/i.test(u)) return 'facebook';
  if (/musical_ly|TikTok|BytedanceWebview|trill_/i.test(u)) return 'tiktok';
  return 'navegador';
}
function aparatoDe(ua) { return /Mobi|Android|iPhone|iPad|iPod/i.test(String(ua || '')) ? 'movil' : 'pc'; }
function sistemaDe(ua) {
  const u = String(ua || '');
  if (/iPhone|iPad|iPod/i.test(u)) return 'ios';
  if (/Android/i.test(u)) return 'android';
  return 'otro';
}
function huella(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.includes('@')) return '';
  return crypto.createHash('sha256').update('deus-intento:' + e).digest('hex').slice(0, 12);
}
// Quién es, sin guardar el dato: por su correo o, si no lo dejó (26-dic-2026), por su teléfono.
// Los últimos 8 dígitos: con o sin el +56 9 es la misma persona.
function huellaTelefono(tel) {
  const n = String(tel || '').replace(/\D/g, '');
  return n.length >= 8 ? crypto.createHash('sha256').update('deus-intento-tel:' + n.slice(-8)).digest('hex').slice(0, 12) : '';
}
// Lo que dice la pasarela, sin nada que parezca un dato personal (correos o
// números largos, como un n° de tarjeta o de cuenta).
function limpioMotivo(s) {
  return String(s == null ? '' : s)
    .replace(/[^\s@]+@[^\s@]+/g, '[correo]')
    .replace(/\d[\d\s-]{6,}\d/g, '[número]')
    .replace(/\s+/g, ' ').trim().slice(0, 140);
}

// status_detail de Mercado Pago en palabras (los más comunes).
const DETALLE_MP = {
  cc_rejected_insufficient_amount: 'Sin saldo o cupo suficiente',
  cc_rejected_bad_filled_security_code: 'Código de seguridad mal escrito',
  cc_rejected_bad_filled_date: 'Fecha de vencimiento mal escrita',
  cc_rejected_bad_filled_card_number: 'Número de tarjeta mal escrito',
  cc_rejected_bad_filled_other: 'Datos de la tarjeta mal escritos',
  cc_rejected_call_for_authorize: 'El banco pide autorizar el pago',
  cc_rejected_card_disabled: 'Tarjeta sin activar',
  cc_rejected_card_error: 'Error con la tarjeta',
  cc_rejected_duplicated_payment: 'Pago duplicado',
  cc_rejected_high_risk: 'Rechazado por prevención de fraude',
  cc_rejected_max_attempts: 'Demasiados intentos con la tarjeta',
  cc_rejected_blacklist: 'Tarjeta bloqueada',
  cc_rejected_insufficient_data: 'Faltaron datos del pagador',
  cc_rejected_3ds_challenge: 'No pasó la verificación del banco (3DS)',
  cc_rejected_3ds_mandatory: 'El banco exige verificación (3DS)',
  cc_rejected_other_reason: 'El banco lo rechazó sin decir por qué',
  cc_amount_rate_limit_exceeded: 'Superó el límite de la tarjeta',
  rejected_by_bank: 'Rechazado por el banco',
  rejected_insufficient_data: 'Faltaron datos del pagador',
  rejected_by_regulations: 'Rechazado por normativa',
  expired: 'Se venció sin pagar',
  by_collector: 'Anulado por la tienda',
  by_payer: 'Anulado por el cliente',
  pending_contingency: 'En revisión de Mercado Pago',
  pending_review_manual: 'En revisión manual de Mercado Pago',
  pending_waiting_payment: 'Esperando el pago',
  pending_waiting_transfer: 'Esperando la transferencia',
  pending_challenge: 'Esperando la verificación del banco'
};
function motivoMP(detalle) {
  const d = String(detalle || '').trim();
  return d ? (DETALLE_MP[d] || d.replace(/_/g, ' ')) : '';
}
function estadoMP(status) {
  const s = String(status || '');
  if (s === 'approved') return 'pagado';
  if (s === 'rejected') return 'rechazado';
  if (s === 'cancelled' || s === 'refunded' || s === 'charged_back') return 'anulado';
  if (s === 'in_process' || s === 'pending' || s === 'authorized' || s === 'in_mediation') return 'pendiente';
  return null;
}
// Flow: 1 pendiente, 2 pagada, 3 rechazada, 4 anulada.
function estadoFlow(status, siPendiente = 'pendiente') {
  const s = Number(status);
  if (s === 2) return 'pagado';
  if (s === 3) return 'rechazado';
  if (s === 4) return 'anulado';
  if (s === 1) return siPendiente;
  return null;
}

function crearRegistro({ load, save, ahora = () => Date.now() }) {
  let lista = null;
  let cargando = null;
  let cola = Promise.resolve();

  function cargar() {
    if (lista) return Promise.resolve(lista);
    if (!cargando) {
      cargando = Promise.resolve()
        .then(() => load(ARCHIVO, []))
        .then(g => { lista = Array.isArray(g) ? g.filter(x => x && x.orden) : []; return lista; })
        .catch(e => { console.error('[motivos-pago] Error cargando:', e.message); lista = []; return lista; });
    }
    return cargando;
  }
  function cambiar(fn) {
    const p = cola.then(cargar).then(l => {
      if (fn(l) === false) return;
      if (l.length > MAX) l.splice(0, l.length - MAX);
      return save(ARCHIVO, l);
    }).catch(e => console.error('[motivos-pago] Error guardando:', e.message));
    cola = p;
    return p;
  }

  // El cliente salió a la pasarela.
  function inicio({ orden, medio, ua, email, telefono, primero, solo } = {}) {
    if (!orden) return Promise.resolve();
    const reg = {
      orden: String(orden).slice(0, 80),
      fecha: new Date(ahora()).toISOString(),
      medio: MEDIOS.includes(medio) ? medio : 'otro',
      ...(MEDIOS.includes(primero) ? { primero } : {}),
      // El otro medio estaba escondido (prueba «unmedio», del 27 al 29-dic-2026; puede quedar una página abierta de
      // antes): su elección no dice cuál prefiere la gente.
      ...(solo === true ? { solo: true } : {}),
      navegador: navegadorDe(ua),
      aparato: aparatoDe(ua),
      sistema: sistemaDe(ua),
      persona: huella(email) || huellaTelefono(telefono),
      estado: 'en-pasarela'
    };
    return cambiar(l => {
      if (l.some(x => x.orden === reg.orden)) return false;
      l.push(reg);
    });
  }

  // Cómo terminó. Solo cambia a un estado de igual o mayor rango; el motivo
  // nuevo se suma si viene, y si no se conserva el que había.
  function resultado(orden, { estado, codigo, motivo, medioPasarela } = {}) {
    if (!orden || !RANGO[estado]) return Promise.resolve();
    const o = String(orden).slice(0, 80);
    return cambiar(l => {
      const r = l.find(x => x.orden === o);
      if (!r) return false;
      if (r.estado === 'pagado') return false;
      if ((RANGO[estado] || 0) < (RANGO[r.estado] || 0)) return false;
      const antes = JSON.stringify(r);
      r.estado = estado;
      const cod = limpioMotivo(codigo).slice(0, 40);
      const mot = limpioMotivo(motivo);
      if (cod) r.codigo = cod;
      if (mot) r.motivo = mot;
      if (medioPasarela) r.medioPasarela = limpioMotivo(medioPasarela).slice(0, 30);
      r.actualizado = new Date(ahora()).toISOString();
      if (JSON.stringify(r) === antes) return false;
    });
  }

  async function todos() {
    await cola;
    return JSON.parse(JSON.stringify(await cargar()));
  }

  // Los últimos `dias` días, agregados. Sin órdenes ni huellas.
  async function resumen({ dias = 7 } = {}) {
    await cola;
    const l = await cargar();
    const t = ahora();
    const desde = t - dias * DIA_MS;
    const enVentana = l.filter(x => { const f = Date.parse(x.fecha); return !isNaN(f) && f >= desde; });
    // Los de menos de 30 min sin terminar todavía se pueden estar pagando.
    const enCurso = enVentana.filter(x => x.estado !== 'pagado' && t - Date.parse(x.fecha) < EN_CURSO_MS);
    const cerrados = enVentana.filter(x => !enCurso.includes(x));
    const grupo = (clave, valores) => {
      const out = {};
      for (const v of valores) out[v] = { llegaron: 0, pagaron: 0, perdidos: 0, pctPerdidos: 0 };
      for (const x of cerrados) {
        const k = x[clave] || 'otro';
        const g = out[k] || (out[k] = { llegaron: 0, pagaron: 0, perdidos: 0, pctPerdidos: 0 });
        g.llegaron++;
        if (x.estado === 'pagado') g.pagaron++; else g.perdidos++;
      }
      for (const k of Object.keys(out)) {
        const g = out[k];
        if (!g.llegaron) { delete out[k]; continue; }
        g.pctPerdidos = Math.round(g.perdidos / g.llegaron * 100);
      }
      return out;
    };
    const perdidos = cerrados.filter(x => x.estado !== 'pagado');
    const como = { rechazado: 0, anulado: 0, volvio: 0, pendiente: 0, sinRespuesta: 0 };
    for (const x of perdidos) {
      if (x.estado === 'en-pasarela') como.sinRespuesta++;
      else como[x.estado] = (como[x.estado] || 0) + 1;
    }
    const motivos = {};
    for (const x of perdidos) {
      if (!x.motivo && !x.codigo) continue;
      const k = x.medio + '|' + (x.motivo || ('código ' + x.codigo));
      const m = motivos[k] || (motivos[k] = { motivo: x.motivo || ('código ' + x.codigo), codigo: x.codigo || null, medio: x.medio, veces: 0 });
      m.veces++;
    }
    // Personas (por la huella del correo): cuántas no pagaron en ningún intento
    // y cuántas se rescataron (un intento perdido y después uno pagado).
    const porPersona = new Map();
    for (const x of cerrados) {
      if (!x.persona) continue;
      const p = porPersona.get(x.persona) || [];
      p.push(x);
      porPersona.set(x.persona, p);
    }
    let personasPagaron = 0, personasSinPagar = 0, rescatadas = 0;
    for (const intentos of porPersona.values()) {
      intentos.sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
      const pago = intentos.findIndex(x => x.estado === 'pagado');
      if (pago < 0) personasSinPagar++;
      else { personasPagaron++; if (pago > 0) rescatadas++; }
    }
    const pagaron = cerrados.length - perdidos.length;
    const primero = l.reduce((m, x) => { const f = Date.parse(x.fecha); return !isNaN(f) && (m == null || f < m) ? f : m; }, null);
    return {
      dias,
      midiendoDesde: primero == null ? null : new Date(primero).toISOString().slice(0, 10),
      llegaron: cerrados.length,
      pagaron,
      perdidos: perdidos.length,
      pctPerdidos: cerrados.length ? Math.round(perdidos.length / cerrados.length * 100) : 0,
      enCurso: enCurso.length,
      comoSeCayeron: como,
      porMedio: grupo('medio', MEDIOS),
      porNavegador: grupo('navegador', ['instagram', 'facebook', 'tiktok', 'navegador']),
      porAparato: grupo('aparato', ['movil', 'pc']),
      porSistema: grupo('sistema', ['ios', 'android', 'otro']),
      motivos: Object.values(motivos).sort((a, b) => b.veces - a.veces).slice(0, 10),
      personas: { pagaron: personasPagaron, sinPagar: personasSinPagar, rescatadas },
      nota: 'Cada intento es una salida a la pasarela (una persona puede intentar varias veces). ' +
        '«volvio»: volvió a la tienda sin pagar; «sinRespuesta»: ni volvió ni la pasarela avisó (cerró la ventana, ' +
        'se le venció el formulario o se quedó aprobando en la app del banco); «rechazado» trae el motivo de la pasarela. ' +
        '«personas.rescatadas»: perdió un intento y después pagó con otro. Los de los últimos 30 minutos van en «enCurso» y no cuentan.'
    };
  }

  // Qué medio de pago va primero (pedidos del dueño, 26 y 27-dic-2026: «que el sistema analice cuál es el
  // sistema de pago que menos problemas ofrece y lo ponga primero», «según el que se ocupe más y tenga menos
  // errores»). Dos cuentas con el primer intento de cada persona (el segundo ya viene de un problema):
  //   - pct: de cada 100 que salen a pagar con cada uno, cuántos pagan en ese primer intento. Los que fallan y
  //     pagan en otro van en `despues`: no están perdidos (al 27-dic-2026, casi la mitad de los que fallan);
  //   - uso: de cada 100 que salen a pagar, cuántos eligen cada uno. Con USO_MIN personas en cada orden es el
  //     promedio de los dos (`justo`): si no, el que va primero parecería el más usado solo por ir primero. Quien
  //     tenía el otro escondido (prueba «unmedio», ya cerrada; `solo`) no eligió: cuenta para los pagos, no para el uso.
  // Por separado para los navegadores de Instagram, Facebook y TikTok («app»), donde se caen más pagos, y los
  // normales. Las usa la prueba «medios» de services/ruleta-pruebas.js.
  async function comparar({ dias = 45 } = {}) {
    await cola;
    const t = ahora(), desde = t - dias * DIA_MS, vistas = new Set();
    const vacio = () => ({ mercadopago: { intentos: 0, pagaron: 0, despues: 0, pct: null }, webpay: { intentos: 0, pagaron: 0, despues: 0, pct: null } });
    const out = { dias, todos: vacio(), app: vacio(), normal: vacio() };
    const vieron = {}; // por grupo y por el que iba primero: cuántas personas y cuántas eligieron Mercado Pago
    for (const k of ['todos', 'app', 'normal']) vieron[k] = { webpay: { n: 0, mp: 0 }, mercadopago: { n: 0, mp: 0 } };
    const l = (await cargar()).filter(x => MEDIOS.includes(x.medio) && Date.parse(x.fecha) >= desde && t - Date.parse(x.fecha) >= EN_CURSO_MS)
      .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
    const pagoAlFinal = new Set(l.filter(x => x.persona && x.estado === 'pagado').map(x => x.persona));
    out.desde = l.length ? new Date(l[0].fecha).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) : null;
    for (const x of l) {
      if (x.persona) { if (vistas.has(x.persona)) continue; vistas.add(x.persona); }
      const primero = primeroDe(x);
      for (const k of ['todos', x.navegador === 'navegador' ? 'normal' : 'app']) {
        out[k][x.medio].intentos++;
        if (x.estado === 'pagado') out[k][x.medio].pagaron++;
        else if (x.persona && pagoAlFinal.has(x.persona)) out[k][x.medio].despues++;
        if (primero && !x.solo) { vieron[k][primero].n++; if (x.medio === 'mercadopago') vieron[k][primero].mp++; }
      }
    }
    for (const k of ['todos', 'app', 'normal']) {
      const g = out[k], total = g.webpay.intentos + g.mercadopago.intentos, { webpay: w, mercadopago: m } = vieron[k];
      for (const x of MEDIOS) if (g[x].intentos) g[x].pct = Math.round(100 * g[x].pagaron / g[x].intentos);
      if (!total) { g.uso = null; continue; }
      const justo = w.n >= USO_MIN && m.n >= USO_MIN;
      const mp = Math.round(100 * (justo ? (w.mp / w.n + m.mp / m.n) / 2 : g.mercadopago.intentos / total));
      g.uso = { webpay: 100 - mp, mercadopago: mp, justo };
    }
    return out;
  }

  return { inicio, resultado, todos, resumen, comparar };
}

let instancia = null;
function registro() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearRegistro({ load: persist.load, save: persist.save });
  }
  return instancia;
}

// Atajos para las rutas de pago: nunca lanzan ni hacen esperar al cliente.
function inicio(datos) {
  try { registro().inicio(datos); } catch (e) { console.error('[motivos-pago]', e.message); }
}
function resultado(orden, datos) {
  try { registro().resultado(orden, datos); } catch (e) { console.error('[motivos-pago]', e.message); }
}

module.exports = {
  crearRegistro, registro, inicio, resultado,
  navegadorDe, aparatoDe, sistemaDe, huella, huellaTelefono, limpioMotivo, motivoMP, estadoMP, estadoFlow,
  ARCHIVO, MAX
};
