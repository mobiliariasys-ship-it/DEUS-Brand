'use strict';
// Efectos de las fechas sobre las ventas (pedido del dueño, 23-dic-2026: «que tenga poder de
// análisis complejo para analizar fechas: el día previo a la Navidad podría vender, pero
// también la gente pensará que se demora el envío y no comprará; que sea multifactorial»).
//
// Cada día trae sus GRUPOS de efectos (p. ej. «Después del corte de envío de Navidad») y cada
// grupo sus PARTES, que pueden empujar para lados distintos el mismo día: «compras de último
// momento» (+) y «ya no llega antes del 25» (−). Los números de las partes son el SUPUESTO de
// partida; services/proyeccion.js corrige cada grupo con lo que de verdad se vendió en esas
// fechas (aprenderCalendario) y lo muestra aparte, así se ve qué dijo el supuesto y qué los datos.
//
// Sin red ni archivos: las fechas que no salen de una regla (CyberDay, una promo propia) llegan
// en `eventos`, desde services/datos/fechas-ventas.json.

const DIA = 86400000;
const iso = t => new Date(t).toISOString().slice(0, 10);
const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const dds = t => new Date(t).getUTCDay();
const aT = fecha => Date.parse(fecha + 'T00:00:00Z');
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const corta = t => new Date(t).getUTCDate() + '-' + MESES[new Date(t).getUTCMonth()];

// Domingo de Pascua (algoritmo de Meeus/Jones/Butcher).
function pascua(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return utc(y, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
}
// n-ésimo domingo del mes.
function domingo(y, mes, n) { const t = utc(y, mes, 1); return t + ((7 - dds(t)) % 7) * DIA + (n - 1) * 7 * DIA; }
// Black Friday: el día después del cuarto jueves de noviembre (Acción de Gracias en EE.UU.).
// Casi siempre es el último viernes del mes, pero no los años en que noviembre parte en jueves.
function blackFriday(y) { const t = utc(y, 11, 1); return t + ((4 - dds(t) + 7) % 7) * DIA + 22 * DIA; }
// Ley 19.668: el feriado que cae martes, miércoles o jueves pasa al lunes de esa semana; el que
// cae viernes, al lunes siguiente (29-jun-2023, jueves → lunes 26).
function alLunes(t) { const d = dds(t); return d >= 2 && d <= 4 ? t - (d - 1) * DIA : d === 5 ? t + 3 * DIA : t; }
// 31-oct (Iglesias Evangélicas): si cae martes pasa al viernes anterior; si cae miércoles, al viernes siguiente.
function evangelicas(y) { const t = utc(y, 10, 31), d = dds(t); return d === 2 ? t - 4 * DIA : d === 3 ? t + 2 * DIA : t; }

// Feriados nacionales de Chile del año (los de todo el país).
function feriados(y) {
  const P = pascua(y), l = [
    [utc(y, 1, 1), 'Año Nuevo'], [P - 2 * DIA, 'Viernes Santo'], [P - DIA, 'Sábado Santo'],
    [utc(y, 5, 1), 'Día del Trabajo'], [utc(y, 5, 21), 'Glorias Navales'], [utc(y, 6, 21), 'Día de los Pueblos Indígenas'],
    [alLunes(utc(y, 6, 29)), 'San Pedro y San Pablo'], [utc(y, 7, 16), 'Virgen del Carmen'], [utc(y, 8, 15), 'Asunción de la Virgen'],
    [utc(y, 9, 18), 'Fiestas Patrias'], [utc(y, 9, 19), 'Glorias del Ejército'], [alLunes(utc(y, 10, 12)), 'Encuentro de Dos Mundos'],
    [evangelicas(y), 'Día de las Iglesias Evangélicas'], [utc(y, 11, 1), 'Todos los Santos'], [utc(y, 12, 8), 'Inmaculada Concepción'],
    [utc(y, 12, 25), 'Navidad'],
  ];
  // Fiestas Patrias largas: si el 18 cae martes, el 17 es feriado; si el 19 cae jueves, el 20.
  if (dds(utc(y, 9, 18)) === 2) l.push([utc(y, 9, 17), 'Fiestas Patrias (puente)']);
  if (dds(utc(y, 9, 19)) === 4) l.push([utc(y, 9, 20), 'Fiestas Patrias (puente)']);
  return l.map(([t, nombre]) => ({ fecha: iso(t), nombre, t }));
}

// Fechas en que la DEUS Band se regala. `envio`: días antes de la fecha en que ya no alcanza a
// llegar (Starken; la tienda avisó «pide hasta el 20-dic» para la Navidad 2026 → el 21 ya no llega).
function fechasRegalo(y) {
  return [
    { clave: 'navidad', nombre: 'Navidad', fecha: utc(y, 12, 25), temporada: 24, alza: 0.25, envio: 4 },
    { clave: 'madre', nombre: 'el Día de la Madre', fecha: domingo(y, 5, 2), temporada: 12, alza: 0.15, envio: 4 },
    { clave: 'padre', nombre: 'el Día del Padre', fecha: domingo(y, 6, 3), temporada: 12, alza: 0.15, envio: 4 },
    { clave: 'valentin', nombre: 'San Valentín', fecha: utc(y, 2, 14), temporada: 10, alza: 0.10, envio: 4 },
  ];
}

const parte = (nombre, efecto, detalle) => ({ nombre, efecto, detalle });

// Los grupos de efectos de un día ('AAAA-MM-DD'). Cada grupo: { clave, nombre, partes } y, si el
// nombre es solo de ese día, `grupo`: el nombre de todos los días que comparten la clave.
// La clave es la del grupo para aprender de los datos: los días con la misma clave se miran
// juntos (toda la «temporada de regalos de Navidad», de todos los años).
function gruposDelDia(fecha, { eventos = [] } = {}) {
  const t = aT(fecha);
  if (!Number.isFinite(t)) return [];
  const d = new Date(t), y = d.getUTCFullYear(), mes = d.getUTCMonth() + 1, dia = d.getUTCDate(), wd = dds(t);
  const g = [];
  const fers = feriados(y), esFeriado = x => fers.some(f => f.t === x);
  const feriado = fers.find(f => f.t === t);

  // ── Fechas de regalo: temporada (+), después del corte de envío (+ y −), el día mismo (−) ──
  for (const r of fechasRegalo(y).concat(fechasRegalo(y + 1))) {
    const corte = r.fecha - r.envio * DIA, inicio = r.fecha - r.temporada * DIA;
    if (t >= inicio && t < corte) {
      g.push({ clave: 'regalos-' + r.clave, nombre: 'Temporada de regalos de ' + r.nombre, icono: '🎁', partes: [
        parte('Buscan regalo', r.alza, 'La banda es un regalo típico: hasta el ' + corta(corte - DIA) + ' todavía llega para ' + r.nombre + '.'),
      ] });
    } else if (t >= corte && t < r.fecha) {
      const faltan = Math.round((r.fecha - t) / DIA);
      g.push({ clave: 'corte-' + r.clave, nombre: 'Después del corte de envío para ' + r.nombre, icono: '🚚', partes: [
        parte('Compras de último momento', r.alza * 0.5, 'Todavía hay gente buscando regalo y lo compra igual, aunque llegue después o lo entregue con una promesa.'),
        parte('Ya no llega a tiempo', -0.30, 'Falta' + (faltan === 1 ? '' : 'n') + ' ' + faltan + (faltan === 1 ? ' día' : ' días') + ' para ' + r.nombre +
          ': con Starken el envío no alcanza, y mucha gente no compra por miedo a que no llegue.'),
      ] });
    } else if (t === r.fecha && r.clave !== 'navidad') {
      g.push({ clave: 'dia-' + r.clave, nombre: r.nombre.replace(/^el /, 'El ') + ' (el día)', icono: '🎉', partes: [
        parte('Están celebrando', -0.25, 'El mismo día la gente está con la familia, no comprando regalos en línea.'),
      ] });
    }
  }

  // ── Navidad y fin de año ──
  if (mes === 12 && dia === 24) {
    g.push({ clave: 'nochebuena', nombre: 'Nochebuena', icono: '🎄', partes: [
      parte('Preparativos y cena', -0.20, 'El 24 la gente está en compras de última hora en tiendas físicas, cocinando y con la familia.'),
    ] });
  }
  if (mes === 12 && dia === 25) {
    g.push({ clave: 'navidad-dia', nombre: 'Día de Navidad', icono: '🎄', partes: [
      parte('Feriado en familia', -0.45, 'Feriado irrenunciable: el comercio cerrado y la gente con la familia.'),
      parte('Regalos que se cambian o plata regalada', 0.05, 'Algunos miran qué comprarse con la plata que les regalaron.'),
    ] });
  }
  if (mes === 12 && dia >= 26 && dia <= 30) {
    g.push({ clave: 'post-navidad', nombre: 'Después de Navidad', icono: '🧾', partes: [
      parte('Ya se gastó en regalos', -0.12, 'La plata de diciembre ya se fue en regalos y en la cena.'),
      parte('Plata regalada y regalos atrasados', 0.06, 'Algunos se compran algo con lo que les regalaron o hacen un regalo atrasado.'),
    ] });
  }
  if (mes === 12 && dia === 31) {
    g.push({ clave: 'fin-de-ano', nombre: 'Fin de año', icono: '🥂', partes: [
      parte('Preparativos de Año Nuevo', -0.30, 'El 31 la gente está preparando la celebración, viajando o en la playa.'),
    ] });
  }
  if (mes === 1 && dia === 1) {
    g.push({ clave: 'ano-nuevo', nombre: 'Año Nuevo', icono: '🎆', partes: [
      parte('Feriado de descanso', -0.40, 'Feriado irrenunciable después de la celebración: poca gente compra.'),
    ] });
  }
  if (mes === 1 && dia >= 2 && dia <= 15) {
    g.push({ clave: 'propositos', nombre: 'Propósitos de año nuevo', icono: '🏃', partes: [
      parte('Quieren ponerse en forma', 0.15, 'En enero mucha gente parte el año con metas de ejercicio y salud: justo lo que mide la banda.'),
      parte('Cuesta de enero', -0.08, 'Las tarjetas vienen cargadas de diciembre.'),
    ] });
  }

  // ── Comercio ──
  const bf = blackFriday(y);
  if (t >= bf && t <= bf + 3 * DIA) {
    g.push({ clave: 'black-friday', nombre: t === bf + 3 * DIA ? 'Cyber Monday' : 'Black Friday', grupo: 'Black Friday y Cyber Monday', icono: '🛒', partes: [
      parte('Mucha gente comprando en línea', 0.25, 'Del Black Friday al Cyber Monday la gente sale a comprar en línea.'),
      parte('Esperan descuento', -0.10, 'Sin una oferta propia, parte de esa gente compra donde vea descuento.'),
    ] });
  } else if (t >= bf - 4 * DIA && t < bf) {
    g.push({ clave: 'antes-black-friday', nombre: 'Semana antes del Black Friday', icono: '⏸️', partes: [
      parte('Esperan el Black Friday', -0.08, 'Hay gente que guarda la compra para ver si baja el precio el viernes.'),
    ] });
  }
  if (mes === 3 && dia <= 15) {
    g.push({ clave: 'cuesta-marzo', nombre: 'Cuesta de marzo', icono: '🎒', partes: [
      parte('Colegios y permisos de circulación', -0.10, 'Útiles, matrículas y el permiso de circulación se llevan la plata de marzo.'),
    ] });
  }

  // ── Fiestas Patrias ──
  if (mes === 9 && dia >= 17 && dia <= 20) {
    g.push({ clave: 'fiestas-patrias', nombre: 'Fiestas Patrias', icono: '🇨🇱', partes: [
      parte('Fondas, asados y viajes', -0.25, 'Para el 18 la gente está celebrando o de viaje, no comprando en línea.'),
      parte('Starken no reparte', -0.05, 'Los feriados el envío se atrasa.'),
    ] });
  } else if (mes === 9 && dia >= 10 && dia <= 16) {
    g.push({ clave: 'antes-fiestas-patrias', nombre: 'Antes de Fiestas Patrias', icono: '💰', partes: [
      parte('Aguinaldo', 0.05, 'Muchos reciben aguinaldo de Fiestas Patrias.'),
      parte('Plata para el 18', -0.05, 'La plata se va a la celebración.'),
    ] });
  }

  // ── Feriados y fines de semana largos (los que no tienen su propio grupo) ──
  const conGrupo = (mes === 12 && dia === 25) || (mes === 1 && dia === 1) || (mes === 9 && dia >= 17 && dia <= 20);
  if (feriado && !conGrupo) {
    g.push({ clave: 'feriado', nombre: 'Feriado: ' + feriado.nombre, grupo: 'Los demás feriados', icono: '📅', partes: [
      parte('Más tiempo para mirar', 0.05, 'Con el día libre la gente pasa más rato en el celular.'),
      parte('Salen o viajan', -0.10, 'Muchos aprovechan de salir con la familia.'),
      parte('Starken no reparte', -0.05, 'El envío tarda un día más y algunos lo dejan para después.'),
    ] });
  }
  // Fin de semana largo: 3 o más días libres seguidos (sábado, domingo y un feriado pegado).
  const libre = x => esFeriado(x) || dds(x) === 0 || dds(x) === 6;
  if (libre(t) && !conGrupo) {
    let a = t, b = t;
    while (libre(a - DIA)) a -= DIA;
    while (libre(b + DIA)) b += DIA;
    if ((b - a) / DIA + 1 >= 3 && (feriado || wd === 0 || wd === 6)) {
      g.push({ clave: 'finde-largo', nombre: 'Fin de semana largo', icono: '🧳', partes: [
        parte('Viajes y paseos', -0.08, 'Del ' + corta(a) + ' al ' + corta(b) + ' mucha gente está fuera de casa.'),
      ] });
    }
  }

  // ── El sueldo ──
  if (dia >= 25 || dia <= 3) {
    g.push({ clave: 'sueldo', nombre: 'Llegó el sueldo', icono: '💳', partes: [
      parte('Hay plata', 0.06, 'A fin y comienzo de mes se paga el sueldo: se compra más.'),
    ] });
  } else if (dia >= 15 && dia <= 24) {
    g.push({ clave: 'antes-del-sueldo', nombre: 'Antes del sueldo', icono: '⏳', partes: [
      parte('La plata está más justa', -0.05, 'En la segunda quincena, antes del pago, se posterga lo que no es urgente.'),
    ] });
  }

  // ── Fechas que vienen del archivo (CyberDay, promos propias…) ──
  for (const e of eventos || []) {
    if (!e || !e.desde || fecha < e.desde || fecha > (e.hasta || e.desde)) continue;
    const partes = Array.isArray(e.partes) && e.partes.length ? e.partes : [{ nombre: e.nombre, efecto: e.efecto, detalle: e.detalle }];
    g.push({ clave: String(e.clave || 'evento'), nombre: String(e.nombre || 'Fecha especial'), icono: e.icono || '📌',
      partes: partes.filter(p => Number.isFinite(Number(p.efecto))).map(p => parte(String(p.nombre || e.nombre || ''), Math.max(-0.9, Math.min(3, Number(p.efecto))), String(p.detalle || ''))) });
  }

  for (const x of g) x.prior = x.partes.reduce((m, p) => m * (1 + p.efecto), 1);
  return g;
}

module.exports = { gruposDelDia, feriados, fechasRegalo, pascua, domingo, blackFriday };
