'use strict';
const { precioBanda, descuentoPremio } = require('./precio');
// Ruleta "Gira y gana" (desde el 4-nov-2026, en lugar de la pestaña del
// sorteo mensual). A los 3 segundos en la web aparece la ruleta: la persona
// deja su correo, gira, y le llega al correo un código con su premio.
//
// El premio lo decide ESTE archivo, nunca el navegador: el navegador solo
// anima la ruleta hasta el gajo que le dice el servidor. Así nadie puede
// "elegir" el 10% tocando el código de la página.
//
// Contra el abuso (pedido del dueño: "que no puedan abusar ni vulnerar"):
//  - Un giro por PERSONA: el correo se normaliza (Gmail ignora los puntos y
//    todo lo que va después de un "+"), así que camila+1@gmail.com y
//    c.amila@gmail.com cuentan como el mismo correo. Los correos temporales
//    (mailinator, yopmail…) no pueden girar.
//  - Si alguien escribe un correo que ya giró, ve su mismo código en la
//    pantalla (15-dic-2026; antes solo se le reenviaba al correo): solo sirve
//    comprando con ese correo, así que verlo no le sirve a nadie más.
//  - Códigos de 6 caracteres al azar (887 millones de combinaciones por
//    premio) y el servidor limita los intentos: adivinar uno no es viable.
//  - Un código sirve UNA vez, por 24 horas, y SOLO con el correo que lo
//    ganó (pedido del dueño: "un solo código por correo"). Así no sirve
//    juntar códigos girando con otros correos: cada correo tiene un código y
//    solo ese correo lo puede usar. Una compra lleva un solo código.
//  - Al empezar a pagar queda reservado 30 minutos para esa compra.
//  - Segundo lanzamiento (20-nov-2026, ver otroLanzamiento): quien giró y
//    no ha usado su premio lanza UNA vez más y le llegan los dos códigos para
//    que elija uno. Usar uno anula el otro, así que sigue siendo un premio.
//    Apagado desde el 27-dic-2026 (el dueño: «deja solo un giro, no dos»):
//    los pares que ya existían siguen sirviendo.
//
// Probabilidades (decisión del dueño, 4-nov-2026; el 6-nov bajó los tapones
// a 0,2% y el 10% OFF a 0,5%, y lo que se liberó pasó al $3.000). El
// 19-nov-2026 el dueño pidió que a quien le salía el 5% le salga el 7%: el 5%
// queda en la ruleta pero sale solo el 0,1% de las veces (no en 0: un premio
// que se ve y nunca sale sería publicidad engañosa), y sus 19,9 puntos pasan
// al 7% (3% → 22,9%). Ese mismo día pidió además que el 7% salga más que el
// $3.000 y dos premios nuevos: un $7.000 OFF (2%) y un $10.000 OFF (1%) que
// va en DORADO en la ruleta de la página. Con un tope de $3.800 de descuento
// promedio por giro, lo que sobra va al 7%: 7% 22,9% → 59%; $3.000
// 61,3% → 22,2%. Suman exactamente 1. Descuento promedio por venta con
// código ≈ $3.794 en plata, sin contar la correa ni los tapones (antes
// ≈ $2.983). test/ruleta.test.js falla si pasa de $3.800.
// El 20-nov el dueño pidió sacar el 10% OFF de la ruleta: ya no se
// muestra ni sale (enRuleta: false, prob 0) y su 0,5% pasó al $10.000 OFF
// (1% → 1,5%). Con eso el descuento promedio por giro queda en ≈ $3.809, y
// el dueño aceptó pasar el tope a $3.810. Sigue definido porque lo usan el correo 11:11 (services/promo.js)
// y los códigos que genera el dueño desde el panel, y para que los códigos
// de 10% ya entregados se puedan seguir canjeando.
// El 5-dic-2026 el dueño pidió que el 10% OFF VUELVA y sea el que más sale:
// 10% OFF 40%, 7% 59% → 15%, 5% 0,1% → 7%, y los 2,9 puntos que faltaban
// para cerrar en 100% salen del $3.000 (22,2% → 19,3%). El resto queda igual.
// El descuento promedio por giro sube de ≈ $3.809 a ≈ $4.595 y el dueño
// aceptó subir el tope a $4.600 (test/ruleta.test.js). El rescate pasó a
// $10.000 OFF (services/rescate.js) para seguir siendo mejor que la ruleta.
// El 12-dic-2026, con los números del panel (códigos ya cerrados), la correa
// era de las que menos compraban (5,5%) y el $10.000 el que más (13,8%, 4 de
// 29), dejando más utilidad por giro que el 10% OFF aunque descuenta $3.101
// más. El dueño pidió bajar la correa y darle más a uno de los dos: la correa
// pasa de 15% a 5% y esos 10 puntos van al $10.000 (1,5% → 11,5%). El
// descuento promedio por giro sube de ≈ $4.595 a ≈ $5.595 y el dueño aceptó
// ese tope (test/ruleta.test.js).
// El 15-dic-2026 el dueño pidió subir el $10.000 a 25%: con sus costos, una
// venta con $10.000 deja $35.925 antes de publicidad y le basta vender 8% más
// que el 10% OFF (19% más que el $3.000) para empatar; según el panel vendía
// ~14 de cada 100 giros, contra ~4 de los premios chicos. Los 13,5 puntos
// salen de los que casi no venden: el 5% OFF 7% → 1% y el $3.000 19,3% →
// 11,8%. El descuento promedio por giro sube de ≈ $5.595 a ≈ $6.513 y el
// dueño aceptó ese tope (test/ruleta.test.js).
// El 23-dic-2026 el dueño pidió aprovechar más el $10.000 y subirlo a 50%.
// Comparando dentro de cada día qué premio tenían los que compraron (del 6 al
// 22-dic, sin los códigos del rescate), el $10.000 vende ≈ 14% más que el 10%
// OFF por cada vez que sale (le basta 8,3% más para dejar la misma plata) y
// los premios chicos un tercio menos. Los 25 puntos salen de esos chicos: el
// 7% 15% → 3%, el $3.000 11,8% → 3%, la correa 5% → 1,5% y el 5% 1% → 0,3%;
// el 10%, el $7.000 y los tapones quedan igual. Con un solo giro (desde el
// 27-dic-2026) el $10.000 le sale a 50 de cada 100; con el giro de regalo de
// esos días terminaban con él unos 77. El descuento promedio por giro sube
// de ≈ $6.513 a ≈ $8.145 y el dueño aceptó ese tope (test/ruleta.test.js).
const PREMIOS = [
  { id: 'd3000',   etiqueta: '$3.000 OFF',     tipo: 'descuento', monto: 3000, prob: 0.03,  prefijo: 'DEUS3K' },
  { id: 'p5',      etiqueta: '5% OFF',         tipo: 'descuento', pct: 5,      prob: 0.003, prefijo: 'DEUS5' },
  // Desde el 31-dic-2026 son 2 correas extra (pedido del dueño: «en vez de una correa extra pone dos correas extra»):
  // el par de silicona negra + tela del color que elige, el mismo que se vende en el checkout (ver CORREA_PREMIO).
  { id: 'correa',  etiqueta: '2 correas extra', tipo: 'correa',                 prob: 0.015, prefijo: 'CORREA' },
  { id: 'p7',      etiqueta: '7% OFF',         tipo: 'descuento', pct: 7,      prob: 0.03,  prefijo: 'DEUS7' },
  { id: 'd7000',   etiqueta: '$7.000 OFF',     tipo: 'descuento', monto: 7000, prob: 0.02,  prefijo: 'DEUS7K' },
  // El $10.000 va en dorado en la ruleta de la página (GAJOS, dorado: true).
  // Desde el 23-dic-2026, el que más sale (ver arriba).
  { id: 'd10000',  etiqueta: '$10.000 OFF',    tipo: 'descuento', monto: 10000, prob: 0.50,  prefijo: 'DEUS10K' },
  // Los tapones tienen que poder salir: un premio que se muestra en la ruleta
  // y nunca sale sería publicidad engañosa (SERNAC).
  { id: 'tapones', etiqueta: 'Tapones de oído gratis', tipo: 'tapones',        prob: 0.002, prefijo: 'TAPONES' },
  // Fuera de la ruleta del 20-nov al 5-dic-2026; desde ahí, de los que más salen (ver arriba).
  { id: 'p10',     etiqueta: '10% OFF',        tipo: 'descuento', pct: 10,     prob: 0.40,  prefijo: 'DEUS10' },
];
// El premio de la ruleta dura 24 horas desde que gira (pedido del dueño,
// 15-dic-2026: «termina en 24 horas desde que lo activa… a las 24 horas tiene
// que tirar de nuevo si quiere otro código»; antes 48 h). La página muestra la
// cuenta regresiva para apurar la compra. Vencido SIN usar, ese mismo correo
// gira de nuevo al tiro: premio y código nuevos (antes había que esperar 24 h
// más, y «Girar de nuevo» volvía a «Tu premio venció»). Un premio usado no da
// otro giro.
const VIGENCIA_MS = 24 * 60 * 60 * 1000;
// Los que genera el dueño desde el panel o el rescate siguen durando 48 h
// (los del correo 11:11 pasan su propia vigencia).
const VIGENCIA_MANUAL_MS = 48 * 60 * 60 * 1000;
// Primero gira, después su correo (27-dic-2026, versión c de la prueba «correo»; el dueño: «dale la 1,
// hagámoslo como sistema para ver cuál es mejor»): el premio se sortea sin pedir nada, con las mismas
// probabilidades, y la página recibe un boleto firmado que dice cuál salió. Al dejar su correo se cambia por el
// código de ESE premio. La firma impide cambiarlo por otro, sirve una vez y dura lo mismo que un código.
const BOLETO_MS = 24 * 60 * 60 * 1000;
const RESERVA_MS = 30 * 60 * 1000;         // al empezar a pagar, el código se aparta 30 min
const REENVIO_MS = 10 * 60 * 1000;         // a un mismo correo, máximo un reenvío cada 10 min
const COLORES_CORREA = ['negra', 'gris'];  // color de la correa de tela del premio (la de silicona es negra)
const ARCHIVO = 'ruleta.json';
// Recordatorio (pedido del dueño, 21-nov-2026): a quien no compró, 5 horas
// después de que se le generó el código, un correo que le recuerda que su
// código vence y le mejora el premio: el descuento sube a $10.000 OFF (si el
// suyo valía menos; hasta el 23-dic-2026 subía a 10% OFF) y la correa o los
// tapones suman un 10% OFF. Con dos códigos (giro de regalo) sube solo el que
// más descuenta, y nada si ya tiene el $10.000 (ver mejorar()). Si el código se
// generó a las 20:00 o más tarde, sale al otro día. Nunca de noche: solo entre
// las 9:00 y las 22:00 de Chile (lo que caiga fuera sale a las 10:00). Ese mismo
// día pidió que sean DOS: el segundo es el último aviso, 6 horas antes de que
// venza (si eso cae de noche, a las 10:00 si todavía quedan 2 horas para
// comprar; si no, a las 21:00 de la noche anterior), y como mínimo 4 horas
// después del primero. Los manda services/recordatorios.js.
const RECORDATORIO_MS = 5 * 60 * 60 * 1000;
const RECORDATORIO_CORTE = 20;     // hora de Chile: códigos de esta hora en adelante → al otro día
const RECORDATORIO_MANANA = 10;    // hora de Chile a la que sale lo corrido a la mañana
const HORARIO_CORREOS = [9, 22];   // [desde, hasta) en hora de Chile
const ULTIMO_ANTES_MS = 6 * 60 * 60 * 1000;   // el 2º recordatorio, 6 h antes de que venza
const MARGEN_COMPRA_MS = 2 * 60 * 60 * 1000;  // nunca con menos de 2 h para comprar
const ENTRE_RECORDATORIOS_MS = 4 * 60 * 60 * 1000;
const NOCHE_ANTERIOR = 21;                    // hora de Chile del 2º si la mañana ya no alcanza
const MEJORA_PCT = 10;          // lo que suman la correa y los tapones
const MEJORA_A = 'd10000';      // el premio al que sube un descuento más chico
const ZONA = 'America/Santiago';

// Fecha y hora de Chile (con su horario de verano) de un instante en ms.
const FMT_CHILE = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function partesChile(t) {
  const o = {};
  for (const x of FMT_CHILE.formatToParts(new Date(t))) o[x.type] = x.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: (+o.hour) % 24, mi: +o.minute };
}
// Instante de la hora `h` en punto del día (y, mo, d) en Chile.
function instanteChile(y, mo, d, h) {
  const meta = Date.UTC(y, mo - 1, d, h);
  let t = meta;
  for (let i = 0; i < 3; i++) { const p = partesChile(t); t += meta - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi); }
  return t;
}
function enHorarioCorreos(t) {
  const h = partesChile(t).h;
  return h >= HORARIO_CORREOS[0] && h < HORARIO_CORREOS[1];
}
// Cuándo sale el recordatorio de un código generado en el instante `generado`.
function momentoRecordatorio(generado) {
  let t = generado + RECORDATORIO_MS;
  if (partesChile(generado).h >= RECORDATORIO_CORTE || !enHorarioCorreos(t)) {
    const p = partesChile(t);
    let m = instanteChile(p.y, p.mo, p.d, RECORDATORIO_MANANA);
    if (m < t) { const q = partesChile(t + 24 * 60 * 60 * 1000); m = instanteChile(q.y, q.mo, q.d, RECORDATORIO_MANANA); }
    t = m;
  }
  return t;
}
// Cuándo sale el 2º recordatorio (último aviso) de un código que vence en `vence`.
function momentoUltimoRecordatorio(vence) {
  const t = vence - ULTIMO_ANTES_MS;
  if (enHorarioCorreos(t)) return t;
  const p = partesChile(t);
  let m = instanteChile(p.y, p.mo, p.d, RECORDATORIO_MANANA);
  if (m < t) { const q = partesChile(t + 24 * 60 * 60 * 1000); m = instanteChile(q.y, q.mo, q.d, RECORDATORIO_MANANA); }
  if (m <= vence - MARGEN_COMPRA_MS) return m;
  const n = p.h >= HORARIO_CORREOS[1] ? p : partesChile(t - 24 * 60 * 60 * 1000);
  return instanteChile(n.y, n.mo, n.d, NOCHE_ANTERIOR);
}
// Sin 0/O ni 1/I/L: el código se lee en el celular y se tipea a mano.
const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LARGO_CODIGO = 6;
const FORMATO_CODIGO = /^[A-Z0-9]{3,8}-[A-Z0-9]{4,8}$/;

// ── Sorteo mensual: una DEUS Band gratis para cada ganador (3 ganadores desde enero de 2027) ──
// Pedido del dueño (1-dic-2026): "deja tu correo y participa por una gratis
// al mes", para que más gente gire. La banda NO es un gajo de la ruleta: se
// sortea cuando el mes ya terminó, entre todos los que dejaron
// su correo en la ruleta ese mes. Así:
//  - No hay cómo "sacarla" desde la página: el giro no la puede dar, y el
//    ganador lo elige el servidor con crypto cuando el dueño aprieta
//    "Sortear" en el panel (y nunca antes de que termine el mes).
//  - El costo es fijo: las bandas del mes (GANADORES), giren 100 o 10.000 personas.
//  - Una participación por PERSONA y mes: el mismo correo normalizado del
//    giro (Gmail sin puntos ni +etiqueta), sin correos temporales y con los
//    límites por IP de /ruleta/girar. Inventar correos solo diluye: cada uno
//    es una participación más entre todas las del mes.
//  - El ganador tiene que RESPONDER el correo (nombre, RUT y dirección) en
//    7 días: un correo inventado o ajeno no puede reclamar. Si no responde,
//    o hizo trampa, el dueño vuelve a sortear desde el panel.
//  - Un mismo correo gana como máximo una vez cada 12 meses.
//  - Junto al ganador se guarda cuántos participaron desde su misma conexión
//    (una huella de la IP, nunca la IP): 20 correos desde un mismo lugar es
//    una señal para revisar antes de despachar. Solo avisa; no descalifica
//    sola (en Chile muchas personas comparten IP en el celular).
// Las bases están en bases-sorteo.html.
const SORTEO_PLAZO_MS = 7 * 24 * 60 * 60 * 1000;    // para responder el correo
const SORTEO_UNA_CADA_MS = 365 * 24 * 60 * 60 * 1000; // un mismo correo gana una vez al año
// Desde el sorteo de enero de 2027, toda compra pagada en la web participa sola en el sorteo de su mes (el dueño,
// 27-dic-2026). Comprar no hace falta ni da más probabilidades. El de diciembre de 2026 queda como estaba.
const SORTEO_COMPRAS_DESDE = '2027-01';
// Y son 3 ganadores, una DEUS Band para cada uno, del color que elija (el dueño, 1-ene-2027: «que muestre en 3 colores,
// gris, rosada y negra, y pone que es para 3 ganadores»). Antes era uno solo.
const GANADORES = 3, GANADORES_DESDE = '2027-01';
const ganadoresDe = mes => (mes >= GANADORES_DESDE ? GANADORES : 1);
// Entre el 27-dic-2026 y ese cambio, las bases y la tienda decían «si el ganador es cliente, se lleva 3». Es una promesa
// hecha: a quien participó el 1 o el 2 de enero (dejó su correo o compró, hora de Chile) y es cliente, se le cumple.
const PROMESA_3_HASTA = Date.parse('2027-01-03T03:00:00Z'), BANDAS_PROMESA = 3;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const FORMATO_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

// 'AAAA-MM' del instante t en hora de Chile (el mes cambia a medianoche de
// Santiago, no de Londres).
function mesChile(t) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit' }).formatToParts(new Date(t));
  const v = tipo => (p.find(x => x.type === tipo) || {}).value;
  return v('year') + '-' + v('month');
}
// '2026-12' → 'diciembre'.
const nombreMes = mes => MESES[Number(String(mes).slice(5, 7)) - 1] || '';

// Correos temporales: sirven para inventar correos en serie y girar muchas
// veces. No es una lista completa; corta a los más usados.
const DESECHABLES = new Set([
  'mailinator.com', 'yopmail.com', 'yopmail.net', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org',
  'sharklasers.com', 'grr.la', '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'temp-mail.io',
  'tempmail.com', 'tempmail.net', 'tempmailo.com', 'tmpmail.org', 'tmpmail.net', 'trashmail.com', 'trashmail.de',
  'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mintemail.com', 'mohmal.com', 'emailondeck.com',
  'throwawaymail.com', 'fakeinbox.com', 'tempr.email', 'discard.email', 'mailnesia.com', 'mytemp.email',
  'burnermail.io', 'moakt.com', 'tempail.com', 'spamgourmet.com', 'mailcatch.com', 'inboxkitten.com',
  'emailfake.com', 'fakemail.net', 'luxusmail.org', 'minuteinbox.com', 'mail.tm', 'cs.email', 'spam4.me',
]);

const MENSAJES = {
  'no-existe': 'Ese código no existe. Revisa que esté bien escrito.',
  'vencido': 'Este código venció. Gira la ruleta de nuevo para ganar otro.',
  'usado': 'Este código ya se usó en otra compra.',
  'reservado': 'Este código se está usando en otra compra en este momento. Si fuiste tú, espera 30 minutos e intenta de nuevo.',
  'formato': 'Revisa tu correo: así no te podemos mandar el premio.',
  'uno-solo': 'Solo se puede usar un código por compra.',
  'otro-correo': 'Este código es de otro correo. Para usarlo, compra con el mismo correo con el que giraste la ruleta',
  'desechable': 'Usa tu correo de siempre: a los correos temporales no les podemos mandar premios.',
  'par-usado': 'Ya usaste el otro código de tu ruleta: los dos premios eran para elegir uno.',
  'sin-giro': 'Primero gira la ruleta con tu correo.',
  'boleto': 'Ese premio ya venció. Gira de nuevo: es gratis.',
};

const tiene = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const premioPorId = id => PREMIOS.find(p => p.id === id) || null;
const normalizarCodigo = c => String(c || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 40);

// El correo tal como se le escribe (envio) y la clave que identifica a la
// persona (clave): sin "+etiqueta" y, en Gmail, sin puntos.
function validarCorreo(email) {
  const envio = String(email || '').trim().toLowerCase();
  if (envio.length > 254 || !/^[a-z0-9._%+'-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(envio)) {
    return { ok: false, tipo: 'formato', mensaje: MENSAJES.formato };
  }
  let [local, dominio] = envio.split('@');
  if (DESECHABLES.has(dominio)) return { ok: false, tipo: 'desechable', mensaje: MENSAJES.desechable };
  local = local.split('+')[0];
  if (dominio === 'googlemail.com') dominio = 'gmail.com';
  if (dominio === 'gmail.com') local = local.replace(/\./g, '');
  if (!local) return { ok: false, tipo: 'formato', mensaje: MENSAJES.formato };
  return { ok: true, envio, clave: local + '@' + dominio };
}

// Elige un premio según las probabilidades. `r` es un número en [0, 1).
function sortear(r) {
  let acumulado = 0;
  for (const p of PREMIOS) {
    if (p.enRuleta === false) continue;
    acumulado += p.prob;
    if (r < acumulado) return p;
  }
  return PREMIOS[0]; // por redondeo de coma flotante, nunca debería llegar acá
}

// El segundo lanzamiento: el mismo sorteo pero SIN el premio que ya tiene.
// Si no, muchas veces le saldría lo mismo (el $10.000 sale el 50% y el 10% el
// 40%) y no habría nada que elegir. Los demás premios mantienen su peso: a quien
// le salió el 10%, el 2º le da el $10.000 5 de cada 6 veces.
function sortearOtro(r, excluir) {
  const opciones = PREMIOS.filter(p => p.enRuleta !== false && p.prob > 0 && p.id !== excluir);
  const total = opciones.reduce((s, p) => s + p.prob, 0);
  let acumulado = 0;
  for (const p of opciones) {
    acumulado += p.prob / total;
    if (r < acumulado) return p;
  }
  return opciones[opciones.length - 1];
}

// Lo que se puede mostrar del premio (sin probabilidades ni prefijos).
function premioPublico(p) {
  const o = { id: p.id, etiqueta: p.etiqueta, tipo: p.tipo };
  if (p.monto) o.monto = p.monto;
  if (p.pct) o.pct = p.pct;
  return o;
}

function error(tipo, extra) {
  const e = new Error(MENSAJES[tipo] + (extra || ''));
  e.codigoError = tipo;
  // El correo equivocado se corrige en el campo del correo, no en el del código.
  e.campo = tipo === 'otro-correo' ? 'email' : 'codigo';
  return e;
}

// "camila.rojas@gmail.com" → "ca•••@gmail.com": le dice a la persona qué
// correo usar sin mostrárselo entero a quien no es su dueño.
function enmascarar(email) {
  const [local, dominio] = String(email || '').split('@');
  if (!local || !dominio) return '';
  return local.slice(0, 2) + '•••@' + dominio;
}

// compras: las compras pagadas de la web, [{ email, orden, fecha }] (los tickets de metrics.js).
function crearServicio({ load, save, ahora = () => Date.now(), azar, elegir, secreto, compras = () => [] } = {}) {
  const crypto = require('crypto');
  const aleatorio = azar || (() => crypto.randomInt(0, 1000000) / 1000000);
  // El ganador del sorteo: un índice al azar en [0, n), SIEMPRE con crypto
  // (los tests pasan uno fijo para saber quién gana).
  const elegirIndice = elegir || (n => crypto.randomInt(0, n));
  // Las letras del código salen SIEMPRE de crypto (no se pueden predecir).
  const letra = () => LETRAS[crypto.randomInt(0, LETRAS.length)];
  let estado = null;
  let cargando = null;

  async function cargar() {
    if (estado) return estado;
    if (!cargando) {
      cargando = Promise.resolve(load(ARCHIVO, null)).then(g => {
        estado = (g && g.codigos) ? g : { codigos: {}, porCorreo: {} };
        if (!estado.porCorreo) estado.porCorreo = {};
        if (!estado.sorteo) estado.sorteo = {};
        if (!estado.bajas) estado.bajas = {};   // correo normalizado → cuándo se dio de baja
        return estado;
      });
    }
    return cargando;
  }
  function guardar() {
    return Promise.resolve(save(ARCHIVO, estado)).catch(e => console.error('[ruleta] Error guardando:', e.message));
  }
  function buscar(codigo) {
    const c = normalizarCodigo(codigo);
    if (!FORMATO_CODIGO.test(c) || !tiene(estado.codigos, c)) return null;
    return estado.codigos[c];
  }

  function nuevoCodigo(prefijo) {
    for (let i = 0; i < 50; i++) {
      let s = '';
      for (let k = 0; k < LARGO_CODIGO; k++) s += letra();
      const c = prefijo + '-' + s;
      if (!tiene(estado.codigos, c)) return c;
    }
    throw new Error('No se pudo generar un código único');
  }

  // Lo que ve el navegador. Sin el correo: cualquiera que tipee un código
  // ajeno en el checkout no tiene por qué ver de quién es.
  function datos(reg) {
    // Con recordatorio: el premio mejorado (mejora = 'd10000'; antes 'p10') o el mismo más un %.
    const p = premioPorId(reg.mejora || reg.premio);
    const premio = premioPublico(p);
    if (reg.mejora) premio.mejoradoDe = reg.premio;
    if (reg.extraPct) premio.pctExtra = reg.extraPct;
    return {
      codigo: reg.codigo,
      premio,
      color: reg.color || null,
      vence: new Date(reg.vence).toISOString(),
    };
  }
  // Los dos códigos de un segundo lanzamiento se apuntan entre sí (reg.par):
  // es uno u otro, así que si usó el otro, este ya no sirve.
  function parDe(reg) {
    return reg && reg.par && tiene(estado.codigos, reg.par) ? estado.codigos[reg.par] : null;
  }
  function usadoPar(reg) {
    const p = parDe(reg);
    return reg.usado || (p && p.usado) || null;
  }
  // Lo que va en el correo: uno o, si lanzó dos veces, los dos códigos.
  function paraElCorreo(reg) {
    const p = parDe(reg);
    const o = { ...datos(reg), email: reg.emailEnvio || reg.email };
    if (p) o.otro = datos(p);
    return o;
  }

  // ── El boleto de quien gira antes de dejar su correo (ver BOLETO_MS) ──
  // Sin clave en el servidor, una de este arranque: los boletos valen hasta que se reinicie.
  const deEsteArranque = crypto.randomBytes(32).toString('hex');
  const claveBoleto = () => String(secreto || process.env.BAJA_SECRET || process.env.STOCK_KEY || '').trim() || deEsteArranque;
  const firmaBoleto = d => crypto.createHmac('sha256', claveBoleto()).update('boleto:' + d).digest('base64url').slice(0, 32);
  function tirar() {
    const p = sortear(aleatorio()), t = ahora();
    const d = [p.id, t.toString(36), crypto.randomBytes(9).toString('base64url')].join('.');
    return { premio: premioPublico(p), boleto: d + '.' + firmaBoleto(d), hasta: new Date(t + BOLETO_MS).toISOString() };
  }
  // Lo que dice el boleto, si es de verdad y no venció, se haya usado o no. Si no, null.
  function abrirBoleto(b) {
    const x = String(b || '').slice(0, 160).split('.');
    if (x.length !== 4) return null;
    const f = Buffer.from(firmaBoleto(x.slice(0, 3).join('.'))), dada = Buffer.from(x[3]);
    if (f.length !== dada.length || !crypto.timingSafeEqual(f, dada)) return null;
    const premio = premioPorId(x[0]), hasta = parseInt(x[1], 36) + BOLETO_MS;
    return premio && ahora() <= hasta ? { premio, id: x[2], hasta } : null;
  }
  // Lo mismo, pero solo si todavía no se cambió por un código.
  function leerBoleto(b) {
    const x = abrirBoleto(b);
    return x && !(estado.boletos && tiene(estado.boletos, x.id)) ? x : null;
  }
  function gastarBoleto(b) {
    if (!estado.boletos) estado.boletos = {};
    for (const k of Object.keys(estado.boletos)) if (estado.boletos[k] < ahora()) delete estado.boletos[k];
    estado.boletos[b.id] = b.hasta;
  }
  // ── «Usarlo ahora» sin dejar el correo antes (el dueño, 27-dic-2026) ──
  // Quien ganó y no ha dejado su correo puede ir directo a comprar: el boleto se cambia por un código `libre`, sin
  // correo, que sirve una vez y dura lo mismo que el boleto. El mismo boleto da siempre el mismo código. Si después
  // escribe su correo (en la compra o en la ruleta), el código pasa a ser suyo (ver girar): le llegan los
  // recordatorios y queda en el sorteo. Para pagar sirve con cualquier correo: si lo corrige, no se cae la compra.
  function codigoDeBoleto(b) {
    const c = b && estado.libres && tiene(estado.libres, b.id) ? estado.libres[b.id].codigo : null;
    const reg = c && tiene(estado.codigos, c) ? estado.codigos[c] : null;
    return reg && !reg.usado && ahora() <= reg.vence ? reg : null;
  }
  async function usarBoleto(boleto, opciones = {}) {
    await cargar();
    const b = abrirBoleto(boleto), ya = codigoDeBoleto(b);
    if (ya) return datos(ya);
    if (!b || !leerBoleto(boleto)) throw error('boleto');
    gastarBoleto(b);
    const codigo = nuevoCodigo(b.premio.prefijo);
    const reg = { codigo, premio: b.premio.id, email: null, emailEnvio: null, creado: ahora(), vence: b.hasta, color: null, usado: null, reserva: null, giroAntes: true, libre: true };
    if (ORIGENES.includes(opciones.origen)) reg.origen = opciones.origen;
    estado.codigos[codigo] = reg;
    if (!estado.libres) estado.libres = {};
    for (const k of Object.keys(estado.libres)) if (estado.libres[k].hasta < ahora()) delete estado.libres[k];
    estado.libres[b.id] = { codigo, hasta: b.hasta };
    await guardar();
    return datos(reg);
  }

  // Un giro por persona. Devuelve:
  //  publico    → lo que se responde al navegador. Si ya había girado, su mismo
  //               premio con el código (15-dic-2026, antes no se mostraba y había
  //               que buscarlo en el correo): solo sirve comprando con ese correo.
  //               Usado: sin código. Vencido sin usar: gira de nuevo (regiro).
  //  paraCorreo → lo que va en el correo del premio (con código y correo)
  //  reenviar   → si corresponde mandar (o reenviar) el correo ahora
  //  publico.sorteo → el sorteo del mes en el que quedó participando
  // opciones.huella: la huella de la conexión (la arma server.js; nunca la IP).
  // opciones.boleto: ya giró y acá guarda lo que ganó (ver tirar). Si ese correo tenía un premio vigente, queda
  //   con el que más descuenta (el dueño, 23-dic-2026: «que se tome automáticamente el que sea mejor»).
  // opciones.enCompra: lo escribió en el checkout, con su premio ya aplicado (ver usarBoleto): no se le manda el
  //   correo del premio en medio del pago; si no compra, le llegan los recordatorios.
  // Desde dónde se abrió la ruleta en el giro (3-dic-2026): se guarda con el
  // correo nuevo para medir en el panel qué momento trae más correos.
  const ORIGENES = ['inicio', 'pestana', 'barra', 'abajo', 'cupon', 'checkout', 'vuelta', 'interes', 'salida'];
  async function girar(email, opciones = {}) {
    await cargar();
    const v = validarCorreo(email);
    if (!v.ok) throw error(v.tipo);
    const t = ahora();
    // Dejar el correo en la ruleta = participar en el sorteo de este mes,
    // tanto en un giro nuevo como si ya había girado antes (así quien giró
    // el mes pasado puede volver a participar este mes).
    const sorteo = anotarEnSorteo(v, t, opciones.huella);
    let regiro = false;
    const abierto = opciones.boleto ? abrirBoleto(opciones.boleto) : null, suyo = codigoDeBoleto(abierto);
    if (tiene(estado.porCorreo, v.clave) && tiene(estado.codigos, estado.porCorreo[v.clave])) {
      // Ya giró: un correo, un premio mientras dure (ver VIGENCIA_MS). Vigente
      // o usado, el mismo de antes; vencido sin usar, sigue de largo y gira de
      // nuevo (el viejo queda en el registro como vencido).
      const reg = estado.codigos[estado.porCorreo[v.clave]];
      const usado = usadoPar(reg);
      if (usado || t <= reg.vence) {
        const b = !usado && opciones.boleto && !reg.extraPct && reg !== suyo && !opciones.enCompra ? (suyo && !suyo.email ? abierto : leerBoleto(opciones.boleto)) : null;
        const mejoro = !!b && valeEnPlata({ premio: b.premio.id }) > valeEnPlata(reg);
        if (mejoro) { gastarBoleto(b); reg.mejora = b.premio.id; reg.vence = Math.max(reg.vence, t + VIGENCIA_MS); }
        const reenviar = !usado && (mejoro || !reg.ultimoEnvio || t - reg.ultimoEnvio > REENVIO_MS);
        if (reenviar) reg.ultimoEnvio = t;
        if (reenviar || sorteo.nuevo) await guardar();
        const pub = datos(reg);
        if (usado) { delete pub.codigo; delete pub.color; }
        pub.usado = !!usado;
        const par = parDe(reg);
        if (par && !usado) pub.otro = datos(par);
        return { yaGiro: true, reenviar, publico: { yaGiro: true, ...(mejoro ? { mejoro: true } : {}), ...pub, sorteo: sorteo.publico }, paraCorreo: paraElCorreo(reg) };
      }
      regiro = true;
    }
    // Ya lo está usando en su compra: el código pasa a ser de este correo (también si lo escribió mal y lo corrigió).
    if (suyo) {
      if (suyo.email && estado.porCorreo[suyo.email] === suyo.codigo) delete estado.porCorreo[suyo.email];
      Object.assign(suyo, { email: v.clave, emailEnvio: v.envio, vence: t + VIGENCIA_MS });
      if (regiro) suyo.regiro = true;
      if (!opciones.enCompra) suyo.ultimoEnvio = t;
      estado.porCorreo[v.clave] = suyo.codigo;
      await guardar();
      return { yaGiro: false, reenviar: !opciones.enCompra, publico: { yaGiro: false, ...datos(suyo), sorteo: sorteo.publico }, paraCorreo: paraElCorreo(suyo) };
    }
    const boleto = opciones.boleto ? leerBoleto(opciones.boleto) : null;
    if (opciones.boleto && !boleto) throw error('boleto');
    if (boleto) gastarBoleto(boleto);
    const premio = boleto ? boleto.premio : sortear(aleatorio());
    const codigo = nuevoCodigo(premio.prefijo);
    const reg = { codigo, premio: premio.id, email: v.clave, emailEnvio: v.envio, creado: t, vence: t + VIGENCIA_MS, color: null, usado: null, reserva: null, ultimoEnvio: t };
    if (ORIGENES.includes(opciones.origen)) reg.origen = opciones.origen;
    if (regiro) reg.regiro = true;
    if (boleto) reg.giroAntes = true;
    estado.codigos[codigo] = reg;
    estado.porCorreo[v.clave] = codigo;
    await guardar();
    return { yaGiro: false, reenviar: true, publico: { yaGiro: false, ...datos(reg), sorteo: sorteo.publico }, paraCorreo: { ...datos(reg), email: v.envio } };
  }

  // ── Sorteo mensual (ver arriba, junto a SORTEO_PLAZO_MS) ──
  // Una participación por persona y mes; la primera es la que queda.
  function anotarEnSorteo(v, t, huella) {
    const mes = mesChile(t);
    if (!estado.sorteo[mes]) estado.sorteo[mes] = { p: {}, ganadores: [] };
    const s = estado.sorteo[mes];
    const nuevo = !tiene(s.p, v.clave);
    if (nuevo) s.p[v.clave] = { e: v.envio, f: t, h: huella ? String(huella).slice(0, 32) : null };
    return { nuevo, publico: { mes, nombre: nombreMes(mes) } };
  }
  // Una compra con su mes (hora de Chile) y la clave de su correo. Sin correo (pagó solo con su teléfono) participa
  // igual, con el n° de su compra: al ganador se le avisa por teléfono.
  // Se recuerda lo ya leído (cada compra cambia, como mucho, de correo): con miles, el mes de cada una pesa.
  const leidas = new Map();
  function comprasConClave() {
    return (compras() || []).map(c => {
      const orden = String((c && c.orden) || ''), k = orden + '|' + (c && c.email) + '|' + (c && c.fecha);
      if (!leidas.has(k)) {
        const f = Date.parse(c && c.fecha), v = validarCorreo(require('./correo').delCliente(c && c.email));
        leidas.set(k, f && orden ? { clave: v.ok ? v.clave : 'compra:' + orden, e: v.ok ? v.envio : '', f, orden, mes: mesChile(f) } : null);
      }
      return leidas.get(k);
    }).filter(Boolean);
  }
  // Quiénes participan en un mes: los correos de la ruleta y, desde enero de 2027, las compras de ese mes.
  function participantesDe(mes) {
    const p = Object.assign(Object.create(null), (estado.sorteo[mes] || {}).p);
    if (mes >= SORTEO_COMPRAS_DESDE) for (const c of comprasConClave()) {
      if (c.mes === mes && !p[c.clave]) p[c.clave] = { e: c.e, f: c.f, h: null, orden: c.orden };
    }
    return p;
  }
  // ¿Compró en la web antes de que terminara ese mes? Su última compra, para que el dueño la revise.
  function compraDe(clave, mes) {
    return comprasConClave().filter(c => c.clave === clave && c.mes <= mes).sort((a, b) => b.f - a.f)[0] || null;
  }
  // Cuántas bandas se lleva: 1. Son 3 solo para quien alcanzó a participar con la promesa de antes y es cliente (PROMESA_3_HASTA).
  function bandasDe(clave, part, mes) {
    const compra = compraDe(clave, mes);
    const desde = Math.min(part.f, ...comprasConClave().filter(c => c.clave === clave && c.mes === mes).map(c => c.f));
    return { bandas: compra && desde < PROMESA_3_HASTA ? BANDAS_PROMESA : 1, compra };
  }
  const idGanador = g => g.email || g.clave;
  const ganadoresVigentes = s => (s && s.ganadores || []).filter(g => !g.anulado);

  // Elige a los ganadores de un mes que YA terminó (hora de Chile): 3, o 1 hasta diciembre de 2026 (ganadoresDe). Idempotente:
  // con los cupos llenos los devuelve sin sortear de nuevo (un doble clic en el panel no los cambia ni suma otro). Para
  // volver a sortear a uno (no respondió en 7 días, o hizo trampa) hay que pasar `anular` con el correo de ESE ganador: los
  // otros quedan, y dos clics seguidos anulan a uno solo, no a dos.
  // Devuelve { mes, cupos, ganadores, nuevos } (nuevos: los que se acaban de elegir ahora) y, como antes, ganador y nuevo.
  async function sortearMes(mes, opciones = {}) {
    await cargar();
    mes = String(mes || '');
    if (!FORMATO_MES.test(mes)) throw new Error('Mes inválido: ' + mes);
    const t = ahora();
    if (mes >= mesChile(t)) throw new Error('El sorteo de ' + nombreMes(mes) + ' se hace cuando termine el mes.');
    const p = participantesDe(mes), cupos = ganadoresDe(mes);
    if (!Object.keys(p).length) throw new Error('Nadie participó en el sorteo de ' + nombreMes(mes) + '.');
    const s = estado.sorteo[mes] || (estado.sorteo[mes] = { p: {}, ganadores: [] });
    const quien = String(opciones.anular || '').trim().toLowerCase();
    const fueraAhora = quien ? ganadoresVigentes(s).find(g => idGanador(g).toLowerCase() === quien) : null;
    if (fueraAhora) fueraAhora.anulado = { fecha: t, motivo: String(opciones.motivo || 'No respondió a tiempo').slice(0, 200) };
    const quedan = ganadoresVigentes(s), listos = nuevos => {
      const g = ganadoresVigentes(s).map(x => ({ ...x })), n = nuevos.map(x => ({ ...x }));
      return { mes, cupos, ganadores: g, nuevos: n, ganador: n[0] || g[0], nuevo: n.length > 0 };
    };
    if (quedan.length >= cupos) return listos([]);
    // Fuera: los que ya salieron este mes (anulados incluidos) y los que
    // ganaron otro mes hace menos de 12 meses (sin contar los anulados: esos
    // nunca recibieron la banda).
    const fuera = new Set(s.ganadores.map(g => g.clave));
    for (const [m, x] of Object.entries(estado.sorteo)) {
      if (m === mes) continue;
      for (const g of x.ganadores || []) if (!g.anulado && t - g.fecha < SORTEO_UNA_CADA_MS) fuera.add(g.clave);
    }
    // Orden fijo (por correo) para que el índice al azar sea lo único que decide.
    const candidatos = Object.keys(p).filter(k => !fuera.has(k)).sort();
    if (!candidatos.length && (fueraAhora || !quedan.length)) {
      await guardar();
      throw new Error('No quedan participantes para sortear en ' + nombreMes(mes) + '.');
    }
    const nuevos = [];
    while (quedan.length + nuevos.length < cupos && candidatos.length) {
      const hay = candidatos.length, clave = candidatos.splice(elegirIndice(hay), 1)[0], part = p[clave];
      const { bandas, compra } = mes >= SORTEO_COMPRAS_DESDE ? bandasDe(clave, part, mes) : {};
      const g = {
        clave,
        email: part.e,
        fecha: t,
        plazo: t + SORTEO_PLAZO_MS,
        candidatos: hay,
        // Otros correos que participaron ese mes desde la misma conexión.
        mismaConexion: part.h ? Object.values(p).filter(x => x.h === part.h).length - 1 : 0,
        ...(bandas ? { bandas, cliente: !!compra, ...(compra ? { orden: compra.orden } : {}) } : {}),
      };
      s.ganadores.push(g); nuevos.push(g);
    }
    if (nuevos.length) await guardar();
    return listos(nuevos);
  }

  // Para el panel (con clave): cada mes con sus participantes y sus ganadores.
  async function resumenSorteo() {
    await cargar();
    const actual = mesChile(ahora());
    const meses = new Set(Object.keys(estado.sorteo));
    for (const c of comprasConClave()) if (c.mes >= SORTEO_COMPRAS_DESDE) meses.add(c.mes);
    const iso = x => new Date(x).toISOString();
    return [...meses].sort().reverse().map(mes => {
      const s = estado.sorteo[mes] || { p: {}, ganadores: [] }, p = participantesDe(mes), cupos = ganadoresDe(mes), vig = ganadoresVigentes(s);
      const conexion = g => (p[g.clave] || {}).h || null;
      const ver = g => ({
        id: idGanador(g), email: g.email, ...(g.bandas ? { cliente: g.cliente, bandas: g.bandas, orden: g.orden || null } : {}), fecha: iso(g.fecha), plazo: iso(g.plazo), candidatos: g.candidatos, mismaConexion: g.mismaConexion,
        // Dos ganadores desde la misma conexión: puede ser la misma persona con dos correos (las bases dejan ganar una vez).
        ...(vig.some(x => x !== g && conexion(g) && conexion(x) === conexion(g)) ? { conOtroGanador: true } : {}),
      });
      const ganadores = vig.map(ver);
      return {
        mes,
        nombre: nombreMes(mes) + ' ' + mes.slice(0, 4),
        participantes: Object.keys(p).length,
        ...(mes >= SORTEO_COMPRAS_DESDE ? { porCompra: Object.values(p).filter(x => x.orden).length } : {}),
        cupos,
        premio: cupos > 1 ? `${cupos} ganadores, 1 DEUS Band para cada uno` : '1 DEUS Band',
        cerrado: mes < actual,
        ganadores,
        ganador: ganadores[0] || null,
        anulados: (s.ganadores || []).filter(x => x.anulado).map(x => ({ email: idGanador(x), fecha: iso(x.anulado.fecha), motivo: x.anulado.motivo })),
      };
    });
  }

  // Para la web (sin clave): el mes en curso y los últimos ganadores con el
  // correo tapado ("ca•••@gmail.com"), para que se vea que el sorteo es real.
  async function sorteoPublico() {
    await cargar();
    const actual = mesChile(ahora());
    const tapado = g => (g.email ? enmascarar(g.email) : 'compra •••' + String(g.orden || '').slice(-4));
    const ganadores = Object.keys(estado.sorteo).filter(m => m < actual).sort().reverse()
      .map(m => ({ mes: m, g: ganadoresVigentes(estado.sorteo[m]).map(tapado) }))
      .filter(x => x.g.length)
      .slice(0, 3)
      .map(x => ({ mes: x.mes, nombre: nombreMes(x.mes), correo: x.g[0], ...(x.g.length > 1 ? { correos: x.g } : {}) }));
    return { mes: actual, nombre: nombreMes(actual), ganadores };
  }

  // "Otra oportunidad de lanzamiento" (pedido del dueño, 20-nov-2026): quien
  // ya giró y todavía no usa su premio lanza UNA vez más. Sale un premio
  // distinto al primero (sortearOtro) y le llegan los DOS códigos al correo
  // para que elija: usar uno anula el otro (validar → 'par-usado'). Los dos
  // vencen juntos, 24 h desde este segundo lanzamiento (ver VIGENCIA_MS).
  // Se pide con el correo Y el código del primer giro: lo tiene solo quien
  // giró (en su navegador o en su correo), no cualquiera que escriba un
  // correo ajeno. Si ya lanzó dos veces, devuelve lo mismo (no sale otro).
  async function otroLanzamiento(email, codigoAnterior) {
    await cargar();
    const v = validarCorreo(email);
    if (!v.ok) throw error(v.tipo);
    const c1 = normalizarCodigo(codigoAnterior);
    const reg1 = tiene(estado.porCorreo, v.clave) && estado.porCorreo[v.clave] === c1 ? buscar(c1) : null;
    if (!reg1) throw error('sin-giro');
    if (usadoPar(reg1)) throw error('usado');
    const t = ahora();
    if (t > reg1.vence) throw error('vencido');
    const ya = parDe(reg1);
    if (ya) return { yaLanzo: true, reenviar: false, publico: { yaLanzo: true, ...datos(ya), anterior: datos(reg1) }, paraCorreo: paraElCorreo(reg1) };
    const premio = sortearOtro(aleatorio(), reg1.premio);
    const codigo = nuevoCodigo(premio.prefijo);
    const reg2 = { codigo, premio: premio.id, email: reg1.email, emailEnvio: reg1.emailEnvio, creado: t, vence: t + VIGENCIA_MS, color: null, usado: null, reserva: null, ultimoEnvio: t, par: reg1.codigo, segundo: true };
    estado.codigos[codigo] = reg2;
    reg1.par = codigo;
    reg1.vence = reg2.vence;
    reg1.ultimoEnvio = t;
    await guardar();
    return { yaLanzo: false, reenviar: true, publico: { yaLanzo: false, ...datos(reg2), anterior: datos(reg1) }, paraCorreo: paraElCorreo(reg1) };
  }

  // ¿Sirve este código para pagar ahora? { ok, error, mensaje, ...datos }
  // Con dos lanzamientos trae también el otro código (otro), para que la
  // página muestre los dos (p. ej. al entrar desde el botón del correo).
  async function validar(codigo) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg) return { ok: false, error: 'no-existe', mensaje: MENSAJES['no-existe'] };
    if (reg.usado) return { ok: false, error: 'usado', mensaje: MENSAJES.usado };
    const par = parDe(reg);
    if (par && par.usado) return { ok: false, error: 'par-usado', mensaje: MENSAJES['par-usado'] };
    if (ahora() > reg.vence) return { ok: false, error: 'vencido', mensaje: MENSAJES.vencido };
    const r = { ok: true, ...datos(reg) };
    if (par) r.otro = datos(par);
    return r;
  }

  // La correa del premio: el color que elige en la ruleta o en el correo.
  async function elegirColor(codigo, color) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg || reg.premio !== 'correa' || reg.usado || !COLORES_CORREA.includes(color)) return false;
    reg.color = color;
    await guardar();
    return true;
  }

  // Lo que el cobro necesita saber del premio. Sin código → null. Con un código
  // que no sirve → error con un mensaje para mostrarle al cliente.
  // El color de la correa: el que manda el checkout (lo pudo cambiar ahí); si
  // no viene, el que eligió en la ruleta; si nunca eligió, negra.
  // Al pasar por acá el código queda reservado 30 min para `cliente` (el
  // correo de la compra): otra compra con el mismo código no puede entrar
  // mientras esta se paga. El mismo cliente sí puede reintentar el pago.
  async function premioParaCobro(codigo, color, opciones = {}) {
    if (codigo == null || codigo === '') return null;
    // UN código por compra: una lista, o dos códigos en el mismo texto, no pasan.
    if (typeof codigo !== 'string') throw error('uno-solo');
    if (codigo.split(/[\s,;]+/).filter(x => x.includes('-')).length > 1) throw error('uno-solo');
    if (!normalizarCodigo(codigo)) return null;
    const v = await validar(codigo);
    if (!v.ok) throw error(v.error);
    const reg = buscar(codigo);
    // Solo el correo que ganó el código lo puede usar (con la misma
    // normalización del giro: mayúsculas, puntos y +etiqueta de Gmail no importan).
    // Los que genera el dueño SIN correo sirven con cualquiera (ver generar()).
    const c = validarCorreo(opciones.cliente);
    if (reg.email && !reg.libre && (!c.ok || c.clave !== reg.email)) throw error('otro-correo', ' (' + enmascarar(reg.emailEnvio || reg.email) + ').');
    const cliente = c.ok ? c.clave : String(opciones.cliente || '').trim().toLowerCase();
    const t = ahora();
    if (!reg.libre && reg.reserva && reg.reserva.hasta > t && reg.reserva.cliente !== cliente) throw error('reservado');
    reg.reserva = { cliente, hasta: t + RESERVA_MS };
    await guardar();
    const p = premioPorId(v.premio.id);
    const r = { codigo: v.codigo, id: p.id, tipo: p.tipo };
    if (p.monto) r.monto = p.monto;
    if (p.pct) r.pct = p.pct;
    if (p.tipo === 'correa') r.color = COLORES_CORREA.includes(color) ? color : (v.color || 'negra');
    if (reg.extraPct) r.pctExtra = reg.extraPct; // recordatorio: correa o tapones + %
    return r;
  }

  // El correo que ganó un código (solo para el servidor). Si compra sin escribir su correo (26-dic-2026), el
  // pedido queda con este: el código sigue sirviendo solo con el correo que lo ganó.
  async function correoDeCodigo(codigo) {
    await cargar();
    const reg = typeof codigo === 'string' && codigo ? buscar(codigo) : null;
    return (reg && (reg.emailEnvio || reg.email)) || '';
  }

  // Al aprobarse el pago. Idempotente: un reaviso de la pasarela no lo pisa.
  // `extra`: lo que de verdad se descontó en esa compra (descuento, en pesos,
  // el mismo de calcularMonto) y cuántas bandas llevaba (unidades). Lo usa el
  // gasto diario de la ruleta del panel (gastoPorDia); los códigos usados
  // antes del 23-nov-2026 no lo traen y ahí se calcula con la regla del premio.
  async function marcarUsado(codigo, orden, extra = {}) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg || reg.usado) return false;
    reg.usado = { orden: String(orden || ''), fecha: new Date(ahora()).toISOString() };
    const d = Number(extra && extra.descuento), u = Number(extra && extra.unidades);
    if (extra && extra.descuento != null && Number.isFinite(d) && d >= 0) reg.usado.descuento = Math.round(d);
    if (u > 0) reg.usado.unidades = Math.round(u);
    reg.reserva = null;
    await guardar();
    return true;
  }

  // Gasto de la ruleta por día de Chile (pedido del dueño, 23-nov-2026): lo que
  // se llevó en premio cada persona que COMPRÓ con su código, en el día de la
  // compra. El descuento ya viene restado de lo que pagó (el "vendido" de la
  // utilidad diaria), así que el panel lo muestra como dato y no lo resta de
  // nuevo. La correa y los tapones de premio se cuentan aparte: no tienen un
  // costo cargado, y una cifra inventada ensuciaría la utilidad.
  // `opciones.buscarVenta(orden)` (metrics.buscarVenta): si viene, solo cuentan
  // las compras que siguen en el registro de ventas (las mismas que suman en
  // el panel), y de ahí sale cuántas bandas llevaba una compra anterior a que
  // se guardara el descuento.
  async function gastoPorDia(opciones = {}) {
    await cargar();
    const buscarVenta = typeof opciones.buscarVenta === 'function' ? opciones.buscarVenta : null;
    const dias = {};
    for (const reg of Object.values(estado.codigos)) {
      const u = reg.usado;
      if (!u || !u.fecha) continue;
      const venta = buscarVenta ? buscarVenta(u.orden) : null;
      if (buscarVenta && !venta) continue;
      // Con recordatorio: el premio mejorado (mejora = 'd10000'; antes 'p10') o el mismo más un %.
      const p = premioPorId(reg.mejora || reg.premio);
      if (!p) continue;
      const fecha = new Date(u.fecha).toLocaleDateString('en-CA', { timeZone: ZONA });
      const dia = dias[fecha] || (dias[fecha] = { ruleta: 0, usados: 0, correas: 0, tapones: 0, estimado: false, detalle: {} });
      let pesos;
      if (typeof u.descuento === 'number') pesos = u.descuento;
      else {
        const qty = Number(u.unidades) || (venta && Number(venta.unidades)) || 1;
        const premio = { tipo: p.tipo, monto: p.monto, pct: p.pct, pctExtra: reg.extraPct };
        pesos = Math.min(descuentoPremio(premio, qty), precioBanda() * qty);
        dia.estimado = true;
      }
      dia.ruleta += pesos;
      dia.usados += 1;
      if (p.tipo === 'correa') dia.correas += 1;
      if (p.tipo === 'tapones') dia.tapones += 1;
      const etiqueta = p.etiqueta + (reg.mejora ? ' (recordatorio)' : '') + (reg.extraPct ? ' + ' + reg.extraPct + '% OFF' : '');
      const det = dia.detalle[etiqueta] || (dia.detalle[etiqueta] = { n: 0, pesos: 0 });
      det.n += 1;
      det.pesos += pesos;
    }
    return dias;
  }

  // Códigos que genera el DUEÑO desde el panel, para probar el cobro o para
  // regalar: el premio lo elige él, no la ruleta. Duran 48 horas y
  // sirven UNA vez. Con correo, solo ese correo los puede usar (igual que los
  // de la ruleta); sin correo, sirven con cualquier correo. No son giros: no
  // cuentan en las estadísticas de la ruleta ni le quitan el giro a ese correo.
  async function generar(premioId, opciones = {}) {
    await cargar();
    const p = premioPorId(premioId);
    if (!p) throw new Error('Premio desconocido: ' + premioId);
    let email = null, emailEnvio = null;
    if (opciones.email) {
      const v = validarCorreo(opciones.email);
      if (!v.ok) throw error(v.tipo);
      email = v.clave; emailEnvio = v.envio;
    }
    const t = ahora();
    const codigo = nuevoCodigo(p.prefijo);
    // vigenciaMs: los del correo 11:11 duran 24 h desde que se mandan.
    // campana: de qué envío salió el código (los del panel no llevan).
    const vigencia = Number(opciones.vigenciaMs) > 0 ? Number(opciones.vigenciaMs) : VIGENCIA_MANUAL_MS;
    estado.codigos[codigo] = { codigo, premio: p.id, email, emailEnvio, creado: t, vence: t + vigencia, color: null, usado: null, reserva: null, manual: true };
    if (opciones.campana) estado.codigos[codigo].campana = String(opciones.campana).slice(0, 30);
    await guardar();
    return { ...datos(estado.codigos[codigo]), email: emailEnvio };
  }

  // Uno de cada premio, en el orden de la ruleta.
  async function generarUnoDeCada(opciones = {}) {
    const salida = [];
    for (const p of PREMIOS) salida.push(await generar(p.id, opciones));
    return salida;
  }

  // Resumen para el panel: cuántos giraron y cuántos usaron cada premio.
  // Los códigos que generó el dueño no son giros: van aparte.
  async function resumen() {
    await cargar();
    const por = {};
    for (const p of PREMIOS) por[p.id] = { etiqueta: p.etiqueta, giros: 0, usados: 0 };
    let manuales = 0, segundos = 0, regiros = 0, usadosRegiro = 0;
    const sinCorreo = { usaron: 0, compraron: 0 }; // «Usarlo ahora» sin dejar su correo: no son correos juntados, van aparte
    for (const reg of Object.values(estado.codigos)) {
      if (reg.manual) { manuales++; continue; }
      if (reg.libre && !reg.email) { sinCorreo.usaron++; if (reg.usado) sinCorreo.compraron++; continue; }
      if (reg.segundo) segundos++;
      if (reg.regiro) { regiros++; if (reg.usado) usadosRegiro++; }
      if (!por[reg.premio]) continue;
      por[reg.premio].giros++;
      if (reg.usado) por[reg.premio].usados++;
    }
    const giros = Object.values(por).reduce((s, x) => s + x.giros, 0);
    const usados = Object.values(por).reduce((s, x) => s + x.usados, 0);
    // Bajas: solo las fechas (para contarlas en el panel), sin los correos.
    // regiros: giros de quien ya tenía un premio vencido sin usar (desde el
    // 15-dic-2026 gira de nuevo al tiro); usadosRegiro: de esos, cuántos compraron.
    return { giros, usados, porPremio: por, manuales, segundos, regiros, usadosRegiro, sinCorreo, bajasFechas: Object.values(estado.bajas) };
  }

  // Para el panel (con clave): cada persona que dejó su correo, del más
  // nuevo al más viejo, con su premio y si ya compró, sigue vigente o venció.
  // Con segundo lanzamiento son dos filas (segundo: true en la segunda); la
  // que no eligió queda 'anulado' cuando usa la otra.
  async function lista() {
    await cargar();
    const t = ahora();
    return Object.values(estado.codigos)
      .filter(reg => !(reg.libre && !reg.email)) // usó su premio sin dejar su correo: no es un correo juntado
      .map(reg => {
        const p = premioPorId(reg.premio);
        const pm = reg.mejora ? premioPorId(reg.mejora) : null;
        const par = parDe(reg);
        const etiqueta = (p ? p.etiqueta : reg.premio) + (pm ? ' → ' + pm.etiqueta : '') + (reg.extraPct ? ' + ' + reg.extraPct + '% OFF' : '');
        return {
          fecha: new Date(reg.creado).toISOString(),
          email: reg.emailEnvio || reg.email || '',
          manual: !!reg.manual,
          segundo: !!reg.segundo,
          par: par ? par.codigo : null,
          premio: etiqueta,
          premioId: reg.premio,
          mejorado: !!(reg.mejora || reg.extraPct),
          recordatorio: reg.recordatorio ? reg.recordatorio.fecha : null,
          recordatorioResultado: reg.recordatorio ? reg.recordatorio.resultado : null,
          recordatorio2: reg.recordatorio2 && reg.recordatorio2.resultado === 'enviado' ? reg.recordatorio2.fecha : null,
          codigo: reg.codigo,
          color: reg.color || null,
          estado: reg.usado ? 'usado' : (par && par.usado) ? 'anulado' : (t > reg.vence ? 'vencido' : 'vigente'),
          orden: reg.usado ? reg.usado.orden : null,
          usadoEn: reg.usado ? reg.usado.fecha || null : null,
          vence: new Date(reg.vence).toISOString(),
          regiro: !!reg.regiro,
          origen: reg.origen || null,
          campana: reg.campana || null,
        };
      })
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  }

  // ── Recordatorio (ver RECORDATORIO_MS) ──
  // Lo que descuenta en plata (una banda) el premio de un código, ya mejorado.
  function valeEnPlata(reg) {
    const p = premioPorId(reg.mejora || reg.premio);
    if (!p || p.tipo !== 'descuento') return 0;
    return p.monto ? p.monto : Math.ceil(precioBanda() * p.pct / 100);
  }
  // El premio mejorado (23-dic-2026; antes el descuento subía a 10% OFF): un
  // descuento que vale menos de $10.000 → $10.000 OFF (MEJORA_A); correa o
  // tapones → el mismo premio + 10% OFF. `regs` son los códigos de la persona
  // (dos si usó el giro de regalo): sube solo el descuento más grande, y
  // ninguno si ya tiene uno de $10.000 o más (dos códigos iguales no suman, y
  // a quien ya tiene el $10.000 le llega el correo como antes). No hace nada
  // con lo que ya se mejoró.
  function mejorar(regs) {
    const tope = valeEnPlata({ premio: MEJORA_A });
    const yaTiene = regs.some(r => valeEnPlata(r) >= tope);
    let mayor = null;
    for (const r of regs) {
      const p = premioPorId(r.premio);
      if (!p || r.mejora || r.extraPct) continue;
      if (p.tipo !== 'descuento') r.extraPct = MEJORA_PCT;
      else if (!mayor || valeEnPlata(r) > valeEnPlata(mayor)) mayor = r;
    }
    if (mayor && !yaTiene) mayor.mejora = MEJORA_A;
  }
  // Quienes ya deberían recibirlo: una fila por persona (su giro actual), sin
  // usar, sin vencer, sin recordatorio todavía y con la hora cumplida. Con
  // segundo lanzamiento cuenta desde el segundo (el correo con los dos códigos).
  // vez: 1 (el primero, con la mejora) o 2 (el último aviso). El 2º solo si el
  // 1º se mandó, con su hora cumplida y al menos 4 h después del 1º.
  async function pendientesRecordatorio() {
    await cargar();
    const t = ahora(), out = [];
    for (const codigo of Object.values(estado.porCorreo)) {
      const reg = tiene(estado.codigos, codigo) ? estado.codigos[codigo] : null;
      // Quien se dio de baja no recibe más recordatorios (3-dic-2026).
      if (!reg || reg.manual || usadoPar(reg) || t > reg.vence || tiene(estado.bajas, reg.email)) continue;
      const fila = { codigo: reg.codigo, email: reg.emailEnvio || reg.email, clave: reg.email, vence: reg.vence };
      if (!reg.recordatorio) {
        const par = parDe(reg);
        if (t >= momentoRecordatorio(Math.max(reg.creado, par ? par.creado : 0))) out.push({ ...fila, vez: 1 });
      } else if (reg.recordatorio.resultado === 'enviado' && !reg.recordatorio2
        && t >= momentoUltimoRecordatorio(reg.vence)
        && t >= Date.parse(reg.recordatorio.fecha) + ENTRE_RECORDATORIOS_MS) {
        out.push({ ...fila, vez: 2 });
      }
    }
    return out;
  }
  // Mejora el premio (y el del otro código si lanzó dos veces) y devuelve lo
  // que va en el correo. No marca el envío: eso lo hace marcarRecordatorio.
  async function prepararRecordatorio(codigo, vez = 1) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg) return null;
    const regs = [reg, parDe(reg)].filter(Boolean);
    const antes = regs.map(r => premioPublico(premioPorId(r.premio)));
    mejorar(regs); // en el 2º ya está mejorado: no cambia nada
    await guardar();
    return {
      email: reg.emailEnvio || reg.email,
      vez: vez === 2 ? 2 : 1,
      vence: new Date(reg.vence).toISOString(),
      horasQuedan: Math.max(1, Math.floor((reg.vence - ahora()) / (60 * 60 * 1000))),
      codigos: regs.map((r, i) => ({ ...datos(r), antes: antes[i] })),
    };
  }
  // Cuántos recordatorios (1º y 2º) salieron hoy, día de Chile: para el tope diario.
  async function recordatoriosHoy() {
    await cargar();
    const h = partesChile(ahora()), mismoDia = f => { const p = partesChile(Date.parse(f)); return p.y === h.y && p.mo === h.mo && p.d === h.d; };
    let n = 0;
    for (const reg of Object.values(estado.codigos)) {
      for (const r of [reg.recordatorio, reg.recordatorio2]) if (r && r.resultado === 'enviado' && mismoDia(r.fecha)) n++;
    }
    return n;
  }
  // resultado: 'enviado' | 'compro' (ya compró: no se le escribe más) | 'fallo'.
  async function marcarRecordatorio(codigo, resultado, vez = 1) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg) return false;
    const m = { fecha: new Date(ahora()).toISOString(), resultado: String(resultado || 'enviado') };
    if (vez === 2) reg.recordatorio2 = m;
    else reg.recordatorio = m;
    if (m.resultado === 'compro' && vez !== 2) reg.recordatorio2 = m; // tampoco el último aviso
    await guardar();
    return true;
  }
  // Un envío que falló (sin ser falta de cuota). A los `max` fallos se da por perdido.
  async function falloRecordatorio(codigo, max = 3, vez = 1) {
    await cargar();
    const reg = buscar(codigo);
    if (!reg) return false;
    const k = vez === 2 ? 'recordatorio2Fallos' : 'recordatorioFallos';
    reg[k] = (reg[k] || 0) + 1;
    if (reg[k] >= max) reg[vez === 2 ? 'recordatorio2' : 'recordatorio'] = { fecha: new Date(ahora()).toISOString(), resultado: 'fallo' };
    await guardar();
    return true;
  }

  // ── Bajas (3-dic-2026): quien toca "Darte de baja" en un correo de la
  // ruleta no recibe más recordatorios ni promociones (services/baja.js).
  async function darDeBaja(email) {
    await cargar();
    const v = validarCorreo(email);
    if (!v.ok) return false;
    if (!tiene(estado.bajas, v.clave)) { estado.bajas[v.clave] = ahora(); await guardar(); }
    return true;
  }
  async function bajas() { await cargar(); return Object.keys(estado.bajas); }

  return { girar, tirar, usarBoleto, otroLanzamiento, validar, elegirColor, premioParaCobro, correoDeCodigo, marcarUsado, gastoPorDia, resumen, lista, generar, generarUnoDeCada, darDeBaja, bajas,
    pendientesRecordatorio, prepararRecordatorio, marcarRecordatorio, falloRecordatorio, recordatoriosHoy,
    sortearMes, resumenSorteo, sorteoPublico };
}

// Una sola instancia para server.js, Flow y Transbank (comparten los códigos).
// persist.js se carga recién acá para que los tests usen crearServicio() con
// un almacenamiento en memoria, sin tocar la base de datos.
let instancia = null;
function servicio() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearServicio({ load: persist.load, save: persist.save, compras: () => require('./metrics').obtenerTickets() });
  }
  return instancia;
}

module.exports = {
  PREMIOS, VIGENCIA_MS, VIGENCIA_MANUAL_MS, RESERVA_MS, COLORES_CORREA, MENSAJES, DESECHABLES, LARGO_CODIGO,
  SORTEO_PLAZO_MS, SORTEO_UNA_CADA_MS, SORTEO_COMPRAS_DESDE, GANADORES, ganadoresDe, PROMESA_3_HASTA, mesChile, nombreMes,
  sortear, sortearOtro, premioPorId, normalizarCodigo, validarCorreo, enmascarar, crearServicio, servicio,
  RECORDATORIO_MS, MEJORA_PCT, MEJORA_A, partesChile, instanteChile, enHorarioCorreos, momentoRecordatorio, momentoUltimoRecordatorio,
};
