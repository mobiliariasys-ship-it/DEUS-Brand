'use strict';
// «📩 Embudo de correos» (pedido del dueño, 30-dic-2026: «armar las cuatro»; la cuarta, «una tarjeta en la sección
// Ruleta del panel, con este mismo recorrido semana a semana, partiendo por Instagram»).
//
// El recorrido de cada persona hasta dejar su correo: llegó, se fue antes de 3 s sin ver la ruleta, la vio (y cómo: se
// abrió sola al entrar, volvió a salir más tarde o la abrió ella con la pestaña o el aviso de abajo), dejó su correo y
// compró. Sale de las fichas (services/fichas.js): una por persona, sin nombre, correo ni teléfono. Cada una cuenta en la
// semana, de lunes a domingo, en que llegó por primera vez, con lo que hizo hasta hoy. Instagram va primero: de ahí
// llegan 8 de cada 10 visitas.
//
// Cómo la vio, el aviso y quién se fue antes de 3 s se anotan en la ficha desde el 31-dic-2026 (DESDE_CAMINO, el primer
// día completo): de antes solo se sabe si la vio (entró a la prueba del correo, que se cuenta al verla) y si dejó su correo.
// La semana de ese día va en dos columnas (28–30 dic y 31 dic – 3 ene), para que cada una cuente a las mismas personas.

const { BITS, sumarDias } = require('./fichas');

const DESDE_CAMINO = '2026-12-31';
const SEMANAS = 6;
// Con menos personas que esto en la semana, el texto no compara: sería suerte.
const MIN_TEXTO = 30;
const GRUPOS = [['instagram', 'Instagram'], ['resto', 'El resto'], ['todos', 'Todos']];
const CAMINOS = [
  ['sola', 'Se abrió sola al entrar', BITS.SOLA, BITS.CORREO_SOLA],
  ['vuelta', 'Volvió a salir más tarde', BITS.VUELTA, BITS.CORREO_VUELTA],
  ['ellos', 'La abrieron ellos (pestaña o aviso de abajo)', BITS.ELLOS, BITS.CORREO_ELLOS]
];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const miles = n => Math.round(n).toLocaleString('es-CL');
const de100 = (a, b) => (b > 0 ? Math.round(100 * a / b) : null);
function lunesDe(dia) {
  const dow = new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10))).getUTCDay();
  return sumarDias(dia, -((dow + 6) % 7));
}
const corta = dia => +dia.slice(8, 10) + ' ' + MESES[+dia.slice(5, 7) - 1];
function etiqueta(desde, hasta) {
  return desde.slice(5, 7) === hasta.slice(5, 7) ? +desde.slice(8, 10) + '–' + corta(hasta) : corta(desde) + ' – ' + corta(hasta);
}

function celdaVacia() {
  return { llegaron: 0, vieron: 0, correos: 0, compraron: 0, comproConCorreo: 0, d: { seFueron: 0, aviso: 0, tocaron: 0, sola: 0, solaC: 0, vuelta: 0, vueltaC: 0, ellos: 0, ellosC: 0 } };
}
function sumar(a, b) {
  const c = celdaVacia();
  for (const k of ['llegaron', 'vieron', 'correos', 'compraron', 'comproConCorreo']) c[k] = a[k] + b[k];
  for (const k of Object.keys(c.d)) c.d[k] = a.d[k] + b.d[k];
  return c;
}
// Lo que se muestra de una semana: las cuentas y, de cada paso, cuántos de cada 100.
function salida(c, conDetalle) {
  const out = {
    llegaron: c.llegaron,
    vieron: c.vieron, vieronDe100: de100(c.vieron, c.llegaron),
    correos: c.correos, correosDe100QueLaVieron: de100(c.correos, c.vieron), correosDe100QueLlegaron: de100(c.correos, c.llegaron),
    compraron: c.compraron,
    conCorreo: { personas: c.correos, compraron: c.comproConCorreo },
    sinCorreo: { personas: c.llegaron - c.correos, compraron: c.compraron - c.comproConCorreo }
  };
  if (conDetalle && c.llegaron) {
    const d = c.d;
    out.detalle = {
      seFueron: d.seFueron, seFueronDe100: de100(d.seFueron, c.llegaron),
      caminos: CAMINOS.map(([k, nombre]) => ({ clave: k, nombre, vieron: d[k], correos: d[k + 'C'], de100: de100(d[k + 'C'], d[k]) })),
      aviso: { vieron: d.aviso, tocaron: d.tocaron, de100: de100(d.tocaron, d.aviso) }
    };
  }
  return out;
}

// fichas: las de services/fichas.js (lista()). hoy: 'AAAA-MM-DD' de Chile.
function resumen(fichas, { hoy, desdeCamino = DESDE_CAMINO, semanas = SEMANAS } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(hoy || ''))) throw new Error('embudo-correos: falta hoy');
  // Las semanas de lunes a domingo, la de hoy primero; solo las que las fichas (45 días) tienen completas. La que tiene
  // el día en que se empezó a anotar cómo la vieron va partida en dos.
  const lunes = lunesDe(hoy), guardadoDesde = sumarDias(hoy, -44), lista = [];
  for (let k = 0; k < semanas; k++) {
    const desde = sumarDias(lunes, -7 * k), hasta = sumarDias(desde, 6);
    if (k > 0 && desde < guardadoDesde) break;
    if (desde < desdeCamino && desdeCamino <= hasta) {
      if (desdeCamino <= hoy) lista.push({ desde: desdeCamino, hasta });
      lista.push({ desde, hasta: sumarDias(desdeCamino, -1) });
    } else lista.push({ desde, hasta });
  }
  const indice = new Map();
  lista.forEach((w, i) => { for (let dia = w.desde; dia <= w.hasta; dia = sumarDias(dia, 1)) indice.set(dia, i); });
  const cel = lista.map(() => [celdaVacia(), celdaVacia()]);
  const B = BITS;
  let primerDia = null;
  for (const x of fichas || []) {
    const i = indice.get(x.d);
    if (i === undefined) continue;
    if (!primerDia || x.d < primerDia) primerDia = x.d;
    const c = cel[i][x.f === 'i' ? 0 : 1], b = x.b | 0;
    c.llegaron++;
    // Vio la ruleta: el bit es del 31-dic-2026; antes, haber entrado a la prueba del correo (se cuenta al verla).
    const vio = b & B.VIO || ('.' + (x.v || '')).includes('.rpc');
    if (vio) c.vieron++;
    if (b & B.CORREO_RULETA) { c.correos++; if (b & B.COMPRO) c.comproConCorreo++; }
    if (b & B.COMPRO) c.compraron++;
    if (x.d < desdeCamino) continue;
    const d = c.d;
    if (b & B.SE_FUE && !(b & B.VIO)) d.seFueron++;
    if (b & B.AVISO) { d.aviso++; if (b & B.TOCO_AVISO) d.tocaron++; }
    if (b & B.SOLA) d.sola++;
    if (b & B.CORREO_SOLA) d.solaC++;
    if (b & B.VUELTA) d.vuelta++;
    if (b & B.CORREO_VUELTA) d.vueltaC++;
    if (b & B.ELLOS) d.ellos++;
    if (b & B.CORREO_ELLOS) d.ellosC++;
  }
  // Fuera las semanas sin nadie (las de antes de que hubiera fichas).
  const usadas = lista.map((w, i) => i).filter(i => cel[i][0].llegaron + cel[i][1].llegaron > 0);
  const semanasOut = usadas.map(i => {
    const w = lista[i], desde = primerDia && primerDia > w.desde ? primerDia : w.desde, hasta = w.hasta > hoy ? hoy : w.hasta;
    // completa: los 7 días, de lunes a domingo, ya pasados. conDetalle: se sabe cómo la vieron.
    return { desde, hasta, enCurso: w.hasta >= hoy, completa: desde === lunesDe(desde) && w.hasta === sumarDias(desde, 6) && w.hasta < hoy,
             etiqueta: etiqueta(desde, hasta), conDetalle: w.desde >= desdeCamino };
  });
  const grupos = {};
  for (const [k] of GRUPOS) {
    grupos[k] = usadas.map((i, j) => {
      const c = k === 'instagram' ? cel[i][0] : k === 'resto' ? cel[i][1] : sumar(cel[i][0], cel[i][1]);
      return salida(c, semanasOut[j].conDetalle);
    });
  }
  return {
    desdeCamino, semanas: semanasOut, grupos: GRUPOS.map(([clave, nombre]) => ({ clave, nombre })), porGrupo: grupos,
    texto: texto(semanasOut, grupos.instagram),
    nota: 'Por persona (una ficha por navegador, sin datos de contacto): cada una cuenta en la semana en que llegó por primera vez, con lo que hizo hasta hoy. Una persona puede contar en dos caminos. Cómo la vieron, el aviso de abajo y quién se fue antes de 3 s se anotan desde el ' + corta(desdeCamino) + '.'
  };
}

// La lectura en personas, partiendo por Instagram (el dueño: «no por %, por gente»).
function texto(semanas, ig) {
  // La semana de hoy, o la anterior si esta recién parte (un lunes temprano).
  const i = ig.findIndex(x => x.llegaron >= MIN_TEXTO && x.vieron > 0);
  if (i < 0) return 'Todavía son pocas personas de Instagram para leer el embudo: se llena con los días.';
  const a = ig[i], w = semanas[i], quien = w.enCurso ? 'Esta semana' : 'Del ' + w.etiqueta;
  let t = `${quien} llegaron ${miles(a.llegaron)} personas por Instagram: ${miles(a.vieron)} vieron la ruleta y ${miles(a.correos)} dejaron su correo (${a.correosDe100QueLaVieron} de cada 100 que la vieron).`;
  const b = ig[i + 1], wb = semanas[i + 1];
  if (b && b.vieron >= MIN_TEXTO) t += ` ${wb.completa ? 'La semana anterior' : 'Del ' + wb.etiqueta} fueron ${b.correosDe100QueLaVieron} de cada 100.`;
  const d = a.detalle;
  if (d) {
    if (d.seFueron) t += ` ${miles(d.seFueron)} se fueron antes de 3 s sin verla.`;
    const sola = d.caminos.find(c => c.clave === 'sola'), ellos = d.caminos.find(c => c.clave === 'ellos');
    if (sola.vieron >= MIN_TEXTO && ellos.vieron >= MIN_TEXTO) t += ` Cuando se abre sola dejan su correo ${sola.de100} de cada 100; cuando la abren ellos, ${ellos.de100}.`;
  }
  return t;
}

module.exports = { DESDE_CAMINO, SEMANAS, GRUPOS, CAMINOS, lunesDe, etiqueta, resumen };
