'use strict';
// Vigía de correos (pedido del dueño, 5-dic-2026: «que me avise la IA del
// dashboard cuando se estanquen los correos, que esté vinculado a Resend y que
// la IA y Resend se entiendan»). Ver services/vigia-correos.js.
// Los datos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const v = require('../services/vigia-correos');
const { crearCupo } = require('../services/cupo-correos');
const a = require('../services/asistente');

const RAIZ = path.join(__dirname, '..');
const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const MIN = 60000, HORA = 60 * MIN;
// Hora de Chile (-03 en diciembre).
const chile = (dia, h, m = 0) => Date.parse('2026-12-' + String(dia).padStart(2, '0') + 'T00:00:00Z') + (h + 3) * HORA + m * MIN;
const antes = process.env.FRENO_GMAIL;
test.after(() => { if (antes === undefined) delete process.env.FRENO_GMAIL; else process.env.FRENO_GMAIL = antes; });

function almacen() {
  const mem = {};
  return {
    mem,
    load: async (k, def) => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : def),
    save: async (k, x) => { mem[k] = JSON.parse(JSON.stringify(x)); }
  };
}
const rampa = (t, sube) => ({ porHora: 4, enLaHora: 4, sube: new Date(sube).toISOString(), luego: 8 });

test('problemas: qué cuenta como estancado, con el dato de Resend en palabras', () => {
  const t = chile(5, 12);
  const base = { frenoGmail: { activo: false, gmail: { total: 60, sinEntregar: 2 }, rampa: rampa(t, chile(5, 20, 34)) }, colaVentas: { pendientes: 0 } };
  let p = v.problemas({ resumen: base, recordatoriosEsperan: 30, rescateEsperan: 12 }, t);
  assert.deepStrictEqual(Object.keys(p), ['tanda']);
  assert.match(p.tanda.texto, /^Correos estancados: 42 de la ruleta esperan su turno a Gmail \(30 recordatorios, 12 rescates\)/);
  assert.match(p.tanda.texto, /como mucho 4 por hora \(4 en la última hora\); el sábado a las 20:34 sube a 8 por hora/);
  assert.match(p.tanda.texto, /lo cambia Claude Code con el OK del dueño/);
  assert.match(p.tanda.texto, /carrito abandonado/);
  assert.strictEqual(p.tanda.enHorario, true);

  assert.deepStrictEqual(v.problemas({ resumen: base, recordatoriosEsperan: 5, rescateEsperan: 4 }, t), {}, 'menos de 10: no es estancado');
  assert.deepStrictEqual(v.problemas({ resumen: base, recordatoriosEsperan: null, rescateEsperan: 40 }, t), {}, 'sin una vuelta reciente de los recordatorios no se mira');
  const frenado = { ...base, frenoGmail: { ...base.frenoGmail, activo: true, gmail: { total: 60, sinEntregar: 40 } } };
  assert.deepStrictEqual(v.problemas({ resumen: frenado, recordatoriosEsperan: 30, rescateEsperan: 0 }, t), {}, 'con el freno puesto avisa el freno, no el vigía');

  p = v.problemas({ resumen: { ...base, erroresUltimaHora: 3, ultimoError: { status: 500, nombre: 'internal_server_error', mensaje: 'Algo falló' } }, recordatoriosEsperan: 0 }, t);
  assert.match(p.errores.texto, /^Resend rechazó 3 correos en la última hora \(el último: 500 internal_server_error: Algo falló\)/);
  p = v.problemas({ resumen: { ...base, resendSinCupoAhora: true }, recordatoriosEsperan: 0 }, t);
  assert.match(p.cuota.texto, /se acabó la cuota/);
  p = v.problemas({ resumen: { ...base, frenoGmail: { activo: false, gmail: { total: 40, sinEntregar: 12 } } }, recordatoriosEsperan: 0 }, t);
  assert.match(p.gmail.texto, /^Gmail empieza a retener los correos de la tienda: 12 de los últimos 40 sin entregar \(30 %\), según Resend/);
  assert.deepStrictEqual(v.problemas({ resumen: { ...base, frenoGmail: { activo: false, gmail: { total: 8, sinEntregar: 4 } } }, recordatoriosEsperan: 0 }, t), {}, 'con pocos correos no alcanza');
  p = v.problemas({ resumen: { ...base, colaVentas: { pendientes: 2, masAntiguo: new Date(t - 31 * MIN).toISOString() } }, recordatoriosEsperan: 0 }, t);
  assert.match(p.ventas.texto, /^2 correos de venta llevan más de 30 minutos en cola/);
  assert.deepStrictEqual(v.problemas({ resumen: { ...base, colaVentas: { pendientes: 2, masAntiguo: new Date(t - 10 * MIN).toISOString() } }, recordatoriosEsperan: 0 }, t), {}, 'recién encolados: se están reintentando');
  // Sin correos de clientes en ningún texto.
  assert.ok(!/@/.test(JSON.stringify(p)));
});

test('revisar: la tanda avisa (urgente) tras 1 hora estancada, una sola vez; recuerda a las 4 horas y avisa cuando se destraba', async () => {
  let t = chile(5, 11);
  let datos = { resumen: { frenoGmail: { activo: false, rampa: rampa(t, chile(5, 20, 34)) }, colaVentas: { pendientes: 0 } }, recordatoriosEsperan: 25, rescateEsperan: 0 };
  const avisos = [];
  const st = almacen();
  const vig = v.crearVigia({ leer: async () => datos, novedad: async n => { avisos.push(n); }, load: st.load, save: st.save, ahora: () => t });
  assert.deepStrictEqual(await vig.revisar(), [], 'recién empieza a esperar: todavía no');
  t += 50 * MIN;
  assert.deepStrictEqual(await vig.revisar(), []);
  t += 15 * MIN;
  const r1 = await vig.revisar();
  assert.strictEqual(r1.length, 1);
  assert.deepStrictEqual([r1[0].tipo, r1[0].alta], ['correos', true], 'urgente: despierta a la IA');
  assert.match(r1[0].texto, /^Correos estancados: 25/);
  t += 10 * MIN;
  assert.deepStrictEqual(await vig.revisar(), [], 'un aviso por problema');
  assert.ok((await vig.estado()).tanda.avisado, 'la IA ve desde cuándo');
  // Un reinicio no repite el aviso.
  const vig2 = v.crearVigia({ leer: async () => datos, novedad: async n => { avisos.push(n); }, load: st.load, save: st.save, ahora: () => t });
  assert.deepStrictEqual(await vig2.revisar(), []);
  t += 4 * HORA;
  const r2 = await vig.revisar();
  assert.strictEqual(r2.length, 1);
  assert.match(r2[0].texto, /^Siguen estancados: Correos estancados/);
  // De noche no salen: ni se destraba ni avisa.
  t = chile(5, 22, 30);
  datos = { ...datos, recordatoriosEsperan: null };
  assert.deepStrictEqual(await vig.revisar(), []);
  t = chile(6, 9, 5);
  assert.deepStrictEqual(await vig.revisar(), [], 'a las 9 todavía no hay una vuelta nueva');
  datos = { ...datos, recordatoriosEsperan: 0 };
  const r3 = await vig.revisar();
  assert.strictEqual(r3.length, 1);
  assert.deepStrictEqual([r3[0].alta, r3[0].texto], [false, 'Se destrabaron los correos de la ruleta: ya no hay recordatorios ni rescates esperando su turno a Gmail.']);
  assert.deepStrictEqual(await vig.estado(), {});
});

test('revisar: los rechazos de Resend avisan al tiro y avisa cuando se arreglan; una tanda que se destraba antes de la hora no dice nada', async () => {
  let t = chile(5, 15);
  let datos = { resumen: { erroresUltimaHora: 4, ultimoError: { status: 503 }, colaVentas: { pendientes: 0 } }, recordatoriosEsperan: 0 };
  const vig = v.crearVigia({ leer: async () => datos, novedad: async () => {}, ahora: () => t });
  const r = await vig.revisar();
  assert.strictEqual(r.length, 1);
  assert.match(r[0].texto, /^Resend rechazó 4 correos/);
  datos = { resumen: { erroresUltimaHora: 0, colaVentas: { pendientes: 0 } }, recordatoriosEsperan: 0 };
  const ok = await vig.revisar();
  assert.deepStrictEqual(ok.map(x => [x.alta, x.texto]), [[false, 'Resend volvió a aceptar los correos: ningún rechazo en la última hora.']]);
  datos = { resumen: { colaVentas: { pendientes: 0 } }, recordatoriosEsperan: 15, rescateEsperan: 0 };
  assert.deepStrictEqual(await vig.revisar(), []);
  t += 20 * MIN;
  datos = { ...datos, recordatoriosEsperan: 0 };
  assert.deepStrictEqual(await vig.revisar(), [], 'se destrabó solo: no hay nada que contar');
});

test('cupo: cuenta los rechazos de Resend (sin la cuota ni las direcciones mal escritas) y da la vuelta de a poco en números', async () => {
  delete process.env.FRENO_GMAIL;
  let t = chile(5, 12);
  const st = almacen();
  const cupo = crearCupo({ load: st.load, save: st.save, esperaGuardar: 0, ahora: () => t });
  await cupo.registrar('marketing', { ok: false, status: 500, cuerpo: 'error' });
  await cupo.registrar('marketing', { ok: false, status: 422, cuerpo: 'Invalid `to` field' });
  await cupo.registrar('marketing', { ok: false, status: 429, cuerpo: '{"name":"daily_quota_exceeded"}' });
  await cupo.registrar('venta', { ok: false, status: 0, cuerpo: 'timeout' });
  let res = await cupo.resumen();
  assert.strictEqual(res.erroresUltimaHora, 2, 'el 500 y el timeout');
  t += HORA + 1000;
  assert.strictEqual((await cupo.resumen()).erroresUltimaHora, 0);

  await cupo.ajustarFreno({ total: 76, sin: 75 });
  const suelto = t;
  await cupo.ajustarFreno({ total: 20, sin: 2 });
  await cupo.puedeMarketing('alguien@gmail.com', true);
  res = await cupo.resumen();
  assert.deepStrictEqual(res.frenoGmail.rampa, { porHora: 50, enLaHora: 1, sube: new Date(suelto + 24 * HORA).toISOString(), luego: 50 }, 'el tope que eligió el dueño: 50 por hora (lo subió de 25 el 5-dic-2026 en la tarde)');
  t = suelto + 24 * HORA + 1000;
  assert.deepStrictEqual((await cupo.resumen()).frenoGmail.rampa, { porHora: 50, enLaHora: 0, sube: new Date(suelto + 48 * HORA).toISOString(), luego: 0 }, 'el segundo día 50, y después sin tope');
  t = suelto + 2 * 24 * HORA + 1000;
  assert.strictEqual((await cupo.resumen()).frenoGmail.rampa, undefined, 'desde el tercer día, sin tope');
});

test('la IA lee el estado de Resend con ver_estado_correos y sabe que tiene que avisar cuando se estancan', async () => {
  const H = chile(5, 13, 5);
  const st = almacen();
  st.mem['asistente.json'] = { revisiones: { dia: '2026-12-05', horas: [9, 13] } };
  const pedidos = [], avisos = [];
  const respuestas = [
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'tu_1', name: 'ver_estado_correos', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '⚠️ 42 correos de la ruleta esperan su turno a Gmail: sale como mucho 4 por hora. ¿Lo subimos?' }] }
  ];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => H, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => { pedidos.push(JSON.parse(JSON.stringify(params))); const r = respuestas.shift(); if (!r) throw new Error('otra llamada'); return r; },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: H }),
    avisar: async x => { avisos.push(x); },
    estadoCorreos: async () => ({ diagnostico: ['Los últimos correos de venta se entregaron bien.'], tandasDeLaRuleta: { recordatoriosEsperan: 30, rescateEsperan: 12 }, estancados: { tanda: { desde: '2026-12-05T14:00:00.000Z' } } })
  });
  assert.strictEqual(await asis.novedad({ tipo: 'correos', alta: true, texto: 'Correos estancados: 42 de la ruleta esperan su turno a Gmail.' }), true);
  await asis.esperar();
  assert.ok(pedidos[0].tools.some(x => x.name === 'ver_estado_correos'));
  const res = JSON.parse(pedidos[1].messages.at(-1).content[0].content);
  assert.deepStrictEqual(res.tandasDeLaRuleta, { recordatoriosEsperan: 30, rescateEsperan: 12 });
  assert.match(res.nota, /sin correos de clientes/);
  assert.strictEqual(avisos.length, 1, 'le llega el aviso al celular');
  assert.match(avisos[0].body || avisos[0].title, /esperan su turno a Gmail/);
  const sistema = JSON.stringify(pedidos[0].system);
  assert.match(sistema, /ver_estado_correos ves los correos que MANDA la tienda por Resend/);
  assert.match(sistema, /estancados, avísale siempre \(nunca contestes SIN_NOVEDAD\)/);
  assert.match(sistema, /Tú no cambias los topes de correo/);
});

test('server.js: el vigía arranca en producción, lee Resend y las tandas, y la IA tiene el estado de los correos', () => {
  assert.match(SERVER, /const vigiaCorreos_ = require\('\.\/services\/vigia-correos'\);/);
  assert.match(SERVER, /if \(IS_PROD\) vigiaCorreos_\.iniciar\(vigiaCorreos\);/);
  assert.match(SERVER, /novedad: n => asistente\.novedad\(n\)/);
  assert.match(SERVER, /estadoCorreos: async \(\) => \(\{ \.\.\.\(await saludCorreos\(\)\), tandasDeLaRuleta: await tandasCorreos\(\), estancados: await vigiaCorreos\.estado\(\) \}\)/);
  assert.match(SERVER, /r\.motivo !== 'fuera de horario'/, 'de noche la tanda no se mira');
  assert.match(SERVER, /los recordatorios y el rescate a Gmail vuelven de a poco/, 'al soltarse el freno ya no dice «salen otra vez»');
});
