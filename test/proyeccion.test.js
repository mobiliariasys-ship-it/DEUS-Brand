'use strict';
// Proyección de ventas del día (pedido del dueño, 23-dic-2026): el modelo
// (services/proyeccion.js), la ruta del servidor, la tarjeta del panel y la
// herramienta de la IA DEUS.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const P = require('../services/proyeccion');
const C = require('../services/calendario-ventas');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');

// Días sintéticos con una regla conocida: visitas de Meta = 0,004 · gasto, 80 visitas de
// otras fuentes y 1% de conversión. Los domingos venden el doble.
function diasSinteticos(n, { gasto = g => 150000 + (g % 5) * 20000, conv = 0.01, domingo = 2 } = {}) {
  const out = [];
  const inicio = Date.UTC(2026, 10, 1);
  for (let i = 0; i < n; i++) {
    const fecha = new Date(inicio + i * 86400000).toISOString().slice(0, 10);
    const g = gasto(i);
    const meta = Math.round(0.004 * g), ses = meta + 80;
    const f = new Date(fecha + 'T12:00:00Z').getUTCDay() === 0 ? domingo : 1;
    const pedidos = Math.round(ses * conv * f);
    out.push({ fecha, pedidos, unidades: pedidos, ingresos: pedidos * 68990, gasto: g, sesiones: ses, sesionesMeta: meta });
  }
  return out;
}
const fechaTras = (dias, k = 1) => new Date(Date.parse(dias[dias.length - 1].fecha + 'T12:00:00Z') + k * 86400000).toISOString().slice(0, 10);

test('avanceDelDia: 0 a medianoche, 1 al final, crece con la hora', () => {
  const horas = Array.from({ length: 24 }, (_, h) => (h >= 9 && h <= 22 ? 10 : 1));
  assert.strictEqual(P.avanceDelDia(horas, 0), 0);
  assert.strictEqual(P.avanceDelDia(horas, 24), 1);
  const a = P.avanceDelDia(horas, 9), b = P.avanceDelDia(horas, 15), c = P.avanceDelDia(horas, 15.5);
  assert.ok(a < b && b < c && c < 1);
  // Sin perfil, el día es parejo.
  assert.ok(Math.abs(P.avanceDelDia(null, 12) - 0.5) < 1e-9);
});

test('sin suficientes días con visitas no inventa una proyección', () => {
  const r = P.calcular({ dias: diasSinteticos(5), hoy: { fecha: '2026-11-06', hora: 10 } });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /Faltan días/);
});

test('recupera la regla de los datos: tráfico casi proporcional al gasto y el día de la semana', () => {
  const dias = diasSinteticos(42);
  const r = P.calcular({ dias, hoy: { fecha: fechaTras(dias), hora: 0 } });
  assert.ok(r.ok);
  assert.ok(r.modelo.trafico.b > 0.85 && r.modelo.trafico.b <= 1, 'b = ' + r.modelo.trafico.b);
  assert.ok(Math.abs(r.modelo.visitasOtras - 80) < 2);
  assert.ok(r.modelo.diaSemana.domingo > 1.3, 'domingo ' + r.modelo.diaSemana.domingo);
  assert.ok(r.modelo.diaSemana.lunes < 1);
  // Lo proyectado en los días pasados (con lo que se sabía antes) calza con lo real.
  const real = r.historial.reduce((s, h) => s + h.real, 0), proy = r.historial.reduce((s, h) => s + h.proyectado, 0);
  assert.ok(Math.abs(proy / real - 1) < 0.15, real + ' vs ' + proy);
  assert.strictEqual(r.historial.length, 14);
  for (const h of r.historial) assert.ok(h.min <= h.max);
  // Efectividad de la prueba: 100% menos el error sumado sobre los días.
  const err = r.historial.reduce((s, h) => s + Math.abs(h.real - h.proyectado), 0), base = r.historial.reduce((s, h) => s + Math.max(h.real, 1), 0);
  assert.ok(Math.abs(r.precision.efectividad - (1 - err / base)) < 0.01, String(r.precision.efectividad));
  assert.ok(r.precision.efectividad > 0.8 && r.precision.efectividad <= 1);
});

test('a medianoche proyecta un día típico; al final del día manda lo vendido', () => {
  const dias = diasSinteticos(42);
  const fecha = fechaTras(dias, 1);   // un lunes
  const temprano = P.calcular({ dias, hoy: { fecha, hora: 0 } });
  assert.strictEqual(temprano.hoy.llevas.ventas, 0);
  assert.ok(temprano.hoy.ventas.probable >= 1);
  assert.ok(temprano.hoy.ventas.min <= temprano.hoy.ventas.probable && temprano.hoy.ventas.probable <= temprano.hoy.ventas.max);
  const tarde = P.calcular({ dias, hoy: { fecha, hora: 23.99, pedidos: 9, gasto: 170000, sesiones: 760, sesionesMeta: 680 } });
  assert.ok(Math.abs(tarde.hoy.ventas.exacto - 9) < 0.2, String(tarde.hoy.ventas.exacto));
  assert.ok(tarde.hoy.ventas.min >= 9, 'nunca menos de lo ya vendido');
});

test('el ritmo de hoy mueve la proyección y aparece como factor', () => {
  const dias = diasSinteticos(42);
  const fecha = fechaTras(dias, 1);
  const base = { fecha, hora: 15, gasto: 100000, sesiones: 480, sesionesMeta: 400 };
  const lento = P.calcular({ dias, hoy: { ...base, pedidos: 0 } });
  const rapido = P.calcular({ dias, hoy: { ...base, pedidos: 8 } });
  assert.ok(rapido.hoy.ventas.exacto > lento.hoy.ventas.exacto + 4);
  const ritmo = rapido.factores.find(f => f.clave === 'ritmo');
  assert.ok(ritmo.efecto > 0);
  assert.match(ritmo.detalle, /Llevas 8/);
  // Los factores de siempre más los de las fechas de ese día, ordenados por cuánto pesan.
  const claves = rapido.factores.map(f => f.clave);
  for (const k of ['anuncios', 'aprende', 'conversion', 'dia', 'gasto', 'intencion', 'ritmo', 'tendencia']) assert.ok(claves.includes(k), k);
  for (const k of claves) assert.ok(['anuncios', 'aprende', 'conversion', 'dia', 'gasto', 'intencion', 'ritmo', 'tendencia'].includes(k) || k.startsWith('fecha:'), k);
  for (let i = 1; i < rapido.factores.length; i++) assert.ok(Math.abs(rapido.factores[i - 1].efecto) >= Math.abs(rapido.factores[i].efecto));
  // La suma de los efectos lleva del día típico a la proyección.
  const suma = rapido.factores.reduce((s, f) => s + f.efecto, 0);
  assert.ok(Math.abs(rapido.hoy.diaTipico + suma - rapido.hoy.ventas.exacto) < 0.2, rapido.hoy.diaTipico + ' + ' + suma + ' vs ' + rapido.hoy.ventas.exacto);
});

test('si los anuncios traen menos visitas de lo normal, baja la proyección', () => {
  const dias = diasSinteticos(42);
  const fecha = fechaTras(dias, 1);
  const base = { fecha, hora: 14, gasto: 90000, pedidos: 3, sesiones: 300 };
  const bien = P.calcular({ dias, hoy: { ...base, sesionesMeta: 360 } });
  const mal = P.calcular({ dias, hoy: { ...base, sesionesMeta: 120 } });
  assert.ok(mal.hoy.ventas.exacto < bien.hoy.ventas.exacto);
  assert.ok(mal.factores.find(f => f.clave === 'anuncios').efecto < 0);
});

test('simulador: más gasto trae más ventas y marca lo que nunca se probó', () => {
  const dias = diasSinteticos(42);
  const r = P.calcular({ dias, hoy: { fecha: fechaTras(dias), hora: 0 } });
  const p = r.simulador.puntos;
  assert.strictEqual(p[0].gasto, 0);
  for (let i = 1; i < p.length; i++) assert.ok(p[i].ventas >= p[i - 1].ventas);
  assert.ok(p.some(x => x.conDatos) && p.some(x => !x.conDatos));
  assert.strictEqual(p[0].conDatos, false, 'nunca se probó gastar $0');
  assert.ok(r.simulador.porCada10mil.ventas > 0);
  assert.ok(r.simulador.costoPorVentaExtra > 0);
  // Los parámetros del simulador del panel reproducen los puntos.
  const q = r.simulador.params, g = p[6].gasto;
  const v = (q.otras + q.a * Math.pow(g, q.b)) * q.conv;
  assert.ok(Math.abs(v - p[6].ventas) < 0.11);
});

test('con el gasto siempre parecido, la respuesta al gasto queda prudente (cerca de 0,8)', () => {
  const dias = diasSinteticos(30, { gasto: i => 180000 + (i % 2) * 2000 });
  const r = P.calcular({ dias, hoy: { fecha: fechaTras(dias), hora: 0 } });
  assert.ok(r.modelo.trafico.confianza < 0.2);
  assert.ok(Math.abs(r.modelo.trafico.b - 0.8) < 0.1, 'b = ' + r.modelo.trafico.b);
});

test('la utilidad usa los mismos costos que el panel', () => {
  const dias = diasSinteticos(42);
  const r = P.calcular({ dias, hoy: { fecha: fechaTras(dias), hora: 0 }, costos: { banda: 17000, envio: 4000, pasarela: 0.035, iva: 0.19 } });
  assert.strictEqual(r.modelo.margenPorVenta, Math.round(68990 * (1 - 0.035) - 4000 - 17000));
  const u = r.hoy.ventas.exacto * r.modelo.margenPorVenta - r.hoy.gastoEstimado * 1.19;
  assert.ok(Math.abs(r.hoy.utilidad.probable - u) < 2000);
});

test('servidor: rutas de la proyección con la clave del panel y de métricas', () => {
  const s = leer('server.js');
  assert.match(s, /require\('\.\/services\/proyeccion'\)/);
  assert.match(s, /app\.get\('\/admin\/proyeccion', async \(req, res\) => \{\n  if \(!clavePanelOk\(req, res\)\) return;/);
  assert.match(s, /app\.get\('\/admin\/metricas\/proyeccion', async \(req, res\) => \{\n  if \(!claveMetricasOk\(req, res\)\) return;/);
  // Solo ventas de la web (las de Mercado Libre no vienen de los anuncios).
  const f = s.slice(s.indexOf('async function proyeccionDeHoy'), s.indexOf("app.get('/admin/proyeccion'"));
  assert.match(f, /f\.pedidos - \(f\.pedidosExternos \|\| 0\)/);
  assert.match(f, /leerGastoHorario\(/);
  assert.match(f, /metrics\.sesionesPorDia\(\)/);
  // La sección en vivo sigue entregando lo mismo.
  const r = s.slice(s.indexOf("app.get('/admin/ads/gasto-horario'"), s.indexOf('// ── Proyección de las ventas del día'));
  for (const k of ['horaActual', 'ventas: metrics.ventasPorHora()', '...resto']) assert.ok(r.includes(k), k);
});

test('métricas: visitas por día desde Meta y perfil por hora', () => {
  const m = require('../services/metrics');
  assert.strictEqual(typeof m.sesionesPorDia, 'function');
  assert.strictEqual(typeof m.perfilVisitasPorHora, 'function');
  assert.deepStrictEqual(m.FUENTES_META, ['ig', 'fb', 'an', 'th', 'ad', 'instagram', 'facebook']);
});

test('panel: la tarjeta va en Hoy, carga sola y no deja clics muertos', () => {
  const s = leer('admin.html');
  assert.match(s, /<section class="proy" id="sec-proy">/);
  assert.match(s, /el\.id === 'alertas-hoy' \|\| el\.id === 'sec-proy' \|\|/, 'la pestaña Hoy la pone asignarPestanas');
  // Va justo después de las tarjetas de Hoy, antes del filtro de periodo.
  const i = s.indexOf('id="sec-proy"'), bento = s.indexOf('<div class="grid bento">'), rango = s.indexOf('<div class="rango-bar">');
  assert.ok(bento < i && i < rango);
  // Carga sola al entrar, cada minuto revisa (cada 2 pide) y al arrastrar para actualizar.
  assert.match(s, /cargarAds\(\); cargarGastoHora\(\); cargarProyeccion\(\);/);
  assert.match(s, /setInterval\(function\(\)\{ if\(panelAbierto\(\) && !document\.hidden\) cargarProyeccion\(\); \}, MIN_MS\);/);
  assert.match(s, /function\(\)\{ cargarProyeccion\(true\); \}/);
  assert.match(s, /fetch\(BASE\+'\/admin\/proyeccion\?clave='/);
  // Lo que se toca responde: los números abren el acierto y cada factor lleva a su sección.
  assert.match(s, /class="proy-top" role="button" tabindex="0" onclick="abrirProyDet\(\\'proy-hist-d\\'\)"/);
  assert.match(s, /gasto: "irA\('sec-ads'\)", anuncios: "irA\('sec-ads'\)", tendencia: "irA\('sec-ads'\)", conversion: "irA\('sec-graficos'\)", intencion: "irA\('sec-checkout'\)"/);
  for (const id of ['sec-ads', 'sec-graficos', 'sec-checkout', 'sec-negocio']) assert.ok(s.includes('id="' + id + '"'), id);
  // Al repintar no se cierran los desplegables ni se pierde el simulador.
  assert.match(s, /var PROY_DET = \['proy-mas-d', 'proy-prox-d', 'proy-cal-d', 'proy-hist-d', 'proy-sim-d'\];/);
  assert.match(s, /PROY_DET\.forEach\(function\(id\)\{ var x = document\.getElementById\(id\); abiertos\[id\] = !!\(x && x\.open\); \}\);/);
  assert.match(s, /document\.activeElement\.type === 'range'\) \{ proySt\.pendiente = true; return; \}/);
  // Se mide como sección propia en el uso del panel.
  assert.match(s, /o\['sec-proy'\]='Proyección';/);
});

test('panel: el simulador calcula igual que el servidor', () => {
  const dias = (function () {
    const out = [];
    for (let i = 0; i < 42; i++) {
      const fecha = new Date(Date.UTC(2026, 10, 1) + i * 86400000).toISOString().slice(0, 10);
      const g = 150000 + (i % 5) * 20000, meta = Math.round(0.004 * g), ses = meta + 80, pedidos = Math.round(ses * 0.01);
      out.push({ fecha, pedidos, unidades: pedidos, ingresos: pedidos * 68990, gasto: g, sesiones: ses, sesionesMeta: meta });
    }
    return out;
  })();
  const r = P.calcular({ dias, hoy: { fecha: '2026-12-13', hora: 0 }, costos: { banda: 17000, envio: 4000, pasarela: 0.035, iva: 0.19 } });
  const s = leer('admin.html');
  const ini = s.indexOf('  function simularProy(valor){'), fin = s.indexOf('\n  }\n', ini) + 4;
  const html = {};
  const document = { getElementById: id => (html[id] = html[id] || { innerHTML: '', textContent: '' }) };
  const money0 = n => '$' + Math.round(n);
  const proyNum = n => String(Math.round(n * 10) / 10);
  const proyPlata = n => (n < 0 ? '-' : '') + money0(Math.abs(n));
  const proySt = { d: r };
  // eslint-disable-next-line no-new-func
  new Function('document', 'money0', 'proyNum', 'proyPlata', 'proySt', s.slice(ini, fin) + '\nsimularProy(' + r.simulador.puntos[6].gasto + ');')(document, money0, proyNum, proyPlata, proySt);
  const p = r.simulador.puntos[6];
  assert.ok(html['proy-sim-v'].innerHTML.includes('≈ ' + proyNum(p.ventas)), html['proy-sim-v'].innerHTML);
  // La utilidad, a pocos pesos (redondeos).
  const util = Number((html['proy-sim-v'].innerHTML.match(/Utilidad <b[^>]*>(-?)\$(\d+)</) || []).slice(1).join(''));
  assert.ok(Math.abs(util - p.utilidad) < 5, util + ' vs ' + p.utilidad);
});

test('IA DEUS: lee la proyección con proyeccion_ventas, sin los parámetros internos', async () => {
  const a = require('../services/asistente');
  const herr = leer('services/asistente.js');
  assert.match(herr, /name: 'proyeccion_ventas'/);
  assert.match(leer('server.js'), /proyeccion: \(\) => proyeccionDeHoy\(\),/);
  const dias = [];
  for (let i = 0; i < 30; i++) {
    const fecha = new Date(Date.UTC(2026, 10, 1) + i * 86400000).toISOString().slice(0, 10);
    dias.push({ fecha, pedidos: 8, unidades: 8, ingresos: 8 * 68990, gasto: 180000 + (i % 3) * 15000, sesiones: 800, sesionesMeta: 700 });
  }
  const r = P.calcular({ dias, hoy: { fecha: '2026-12-01', hora: 12, pedidos: 3 } });
  const datos = {};
  const st = { load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
  datos['asistente.json'] = { revisiones: { dia: '2026-12-01', horas: [9, 13] } };
  const llamadas = [];
  const respuestas = [
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'tu_p', name: 'proyeccion_ventas', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hoy deberías cerrar en unas 8 ventas.' }] },
  ];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-01T15:00:00Z'), configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => { llamadas.push(JSON.parse(JSON.stringify(params))); const x = respuestas.shift(); if (!x) throw new Error('no esperaba otra llamada'); return x; },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 50 }, stock: 10 }, ahoraMs: Date.parse('2026-12-01T15:00:00Z') }),
    proyeccion: async () => r,
  });
  assert.ok(llamadas.length === 0);
  await asis.mensaje('¿Cómo voy a cerrar hoy?');
  await asis.esperar();
  assert.ok(llamadas[0].tools.some(t => t.name === 'proyeccion_ventas'), 'la herramienta está disponible');
  const res = JSON.parse(llamadas[1].messages.at(-1).content[0].content);
  assert.strictEqual(res.hoy.ventas.probable, r.hoy.ventas.probable);
  assert.ok(res.factores.some(f => f.clave === 'ritmo') && res.factores.length >= 7);
  assert.strictEqual(res.proximos7.dias.length, 7);
  assert.ok(res.calendario, 'lo aprendido de las fechas');
  assert.match(herr, /las FECHAS \(regalos de Navidad y su corte de envío/);
  assert.ok(res.simulador.porCada10mil && !('params' in res.simulador), 'sin los parámetros internos del simulador');
  assert.match(res.nota, /sin Mercado Libre/);
  assert.match(res.nota, /efectividad es la de días reales/);
  assert.match(herr, /su efectividad real \(lo que proyectó cada día al empezar, a mediodía y a las 6 de la tarde/);
});

// ── Fechas (services/calendario-ventas.js) ──────────────────────────────────

const grupos = (fecha, op) => C.gruposDelDia(fecha, op);
const claves = (fecha, op) => grupos(fecha, op).map(g => g.clave);
const iso = t => new Date(t).toISOString().slice(0, 10);

test('calendario: feriados de Chile con sus leyes de traslado', () => {
  const f = y => C.feriados(y).map(x => x.fecha);
  // Pascua y Semana Santa.
  assert.strictEqual(iso(C.pascua(2026)), '2026-04-05');
  assert.strictEqual(iso(C.pascua(2027)), '2027-03-28');
  assert.ok(f(2026).includes('2026-04-03') && f(2026).includes('2026-04-04'));
  assert.ok(f(2027).includes('2027-03-26'));
  // Ley 19.668: martes, miércoles o jueves → lunes de esa semana; viernes → lunes siguiente.
  assert.ok(f(2023).includes('2023-06-26') && !f(2023).includes('2023-06-29'), 'San Pedro 2023 (jueves) → lunes 26');
  assert.ok(f(2023).includes('2023-10-09'), 'Encuentro de Dos Mundos 2023 (jueves) → lunes 9');
  assert.ok(f(2027).includes('2027-06-28') && f(2027).includes('2027-10-11'));
  assert.ok(f(2026).includes('2026-06-29') && f(2026).includes('2026-10-12'), 'en lunes no se mueven');
  // Iglesias Evangélicas: martes → viernes anterior.
  assert.ok(f(2023).includes('2023-10-27'));
  // Fiestas Patrias largas: el 19 en jueves suma el viernes 20.
  assert.ok(f(2024).includes('2024-09-20'));
  assert.ok(!f(2026).includes('2026-09-17') && !f(2026).includes('2026-09-20'));
});

test('calendario: fechas de regalo y del comercio', () => {
  assert.strictEqual(iso(C.domingo(2027, 5, 2)), '2027-05-09', 'Día de la Madre 2027');
  assert.strictEqual(iso(C.domingo(2027, 6, 3)), '2027-06-20', 'Día del Padre 2027');
  assert.strictEqual(iso(C.blackFriday(2026)), '2026-11-27');
  assert.strictEqual(iso(C.blackFriday(2029)), '2029-11-23', 'noviembre que parte en jueves: no es el último viernes');
  assert.ok(claves('2026-11-27').includes('black-friday'));
  assert.ok(claves('2026-11-30').includes('black-friday'));
  assert.strictEqual(grupos('2026-11-30').find(g => g.clave === 'black-friday').nombre, 'Cyber Monday');
  assert.ok(claves('2026-11-24').includes('antes-black-friday'));
  assert.ok(claves('2027-05-01').includes('regalos-madre'));
  assert.ok(claves('2027-05-06').includes('corte-madre'));
  assert.ok(claves('2027-05-09').includes('dia-madre'));
  assert.ok(claves('2027-06-18').includes('corte-padre'));
});

test('calendario: el 23-dic tira para los dos lados (último momento + y ya no llega −)', () => {
  const g = grupos('2026-12-23').find(x => x.clave === 'corte-navidad');
  assert.ok(g, 'después del corte de envío');
  const signos = g.partes.map(p => Math.sign(p.efecto));
  assert.ok(signos.includes(1) && signos.includes(-1), 'partes con signos opuestos');
  assert.ok(g.prior < 1, 'el supuesto neto es a la baja');
  assert.ok(Math.abs(g.prior - g.partes.reduce((m, p) => m * (1 + p.efecto), 1)) < 1e-12);
  assert.match(g.partes.find(p => p.efecto < 0).detalle, /Faltan 2 días para Navidad/);
  // Temporada de regalos hasta el 20, corte del 21 al 24.
  assert.ok(claves('2026-12-20').includes('regalos-navidad') && !claves('2026-12-20').includes('corte-navidad'));
  assert.ok(claves('2026-12-21').includes('corte-navidad'));
  assert.deepStrictEqual(claves('2026-12-24').filter(k => /navidad|nochebuena/.test(k)).sort(), ['corte-navidad', 'nochebuena']);
  // El 25 tiene su propio grupo (no el de feriado genérico); el 26 y 27 son fin de semana largo.
  assert.ok(claves('2026-12-25').includes('navidad-dia') && !claves('2026-12-25').includes('feriado'));
  assert.ok(claves('2026-12-26').includes('finde-largo') && claves('2026-12-26').includes('post-navidad'));
  assert.ok(claves('2026-12-31').includes('fin-de-ano'));
  assert.ok(claves('2027-01-01').includes('ano-nuevo') && !claves('2027-01-01').includes('feriado'));
  assert.ok(claves('2027-01-04').includes('propositos'));
  // Sueldo: fin y comienzo de mes; segunda quincena antes del pago.
  assert.ok(claves('2026-12-28').includes('sueldo') && claves('2026-12-16').includes('antes-del-sueldo'));
});

test('calendario: las fechas del archivo (CyberDay, promos) entran con sus partes', () => {
  const eventos = [{ desde: '2027-06-01', hasta: '2027-06-03', clave: 'cyberday', nombre: 'CyberDay', icono: '💻',
    partes: [{ nombre: 'Mucha gente comprando', efecto: 0.3 }, { nombre: 'Esperan descuento', efecto: -0.1 }] }];
  const g = grupos('2027-06-02', { eventos }).find(x => x.clave === 'cyberday');
  assert.ok(g && g.partes.length === 2);
  assert.ok(Math.abs(g.prior - 1.3 * 0.9) < 1e-12);
  assert.ok(!claves('2027-06-04', { eventos }).includes('cyberday'));
  // El archivo del repositorio es JSON válido, con una lista de eventos y sin datos de personas.
  const raw = leer('services/datos/fechas-ventas.json');
  const j = JSON.parse(raw);
  assert.ok(Array.isArray(j.eventos));
  assert.ok(!/@|\+?56\s?9\s?\d{4}/.test(raw), 'sin correos ni teléfonos');
});

// Historia larga sintética: 1% de conversión de (gasto/250 + 80) visitas, sin efecto de las
// fechas en la «realidad» salvo un evento propio que de verdad vende +60%.
function historiaSintetica({ desde = '2026-06-01', dias = 200, evento = null, efectoReal = 1.6 } = {}) {
  const out = [];
  for (let i = 0; i < dias; i++) {
    const fecha = iso(Date.parse(desde + 'T00:00:00Z') + i * 86400000);
    const gasto = 150000 + (i % 5) * 20000;
    let p = (gasto / 250 + 80) * 0.01;
    if (evento && fecha >= evento.desde && fecha <= evento.hasta) p *= efectoReal;
    out.push({ fecha, pedidos: Math.round(p * 10) / 10, gasto });
  }
  return out;
}

test('aprender las fechas: corrige el supuesto con lo que de verdad se vendió', () => {
  // Un evento que se supuso neutro pero vende +60% en sus 8 días.
  const eventos = [{ desde: '2026-08-10', hasta: '2026-08-17', clave: 'promo', nombre: 'Promo propia', partes: [{ nombre: 'Promo', efecto: 0 }] }];
  const cal = P.aprenderCalendario(historiaSintetica({ evento: eventos[0] }), { b: 1, eventos });
  const g = cal.grupos.promo;
  assert.strictEqual(g.dias, 8);
  assert.ok(g.mult > 1.3 && g.mult < 1.65, 'aprende el alza: ' + g.mult);
  // Con pocos días pesa el supuesto: con 2 días el mismo efecto se aprende a medias.
  const eventos2 = [{ desde: '2026-08-10', hasta: '2026-08-11', clave: 'promo', nombre: 'Promo propia', partes: [{ nombre: 'Promo', efecto: 0 }] }];
  const cal2 = P.aprenderCalendario(historiaSintetica({ evento: eventos2[0] }), { b: 1, eventos: eventos2 });
  assert.ok(cal2.grupos.promo.mult > 1.05 && cal2.grupos.promo.mult < g.mult, String(cal2.grupos.promo.mult));
  // Un supuesto equivocado (sueldo +6%) se corrige hacia lo que muestran los datos (nada).
  assert.ok(Math.abs(cal.grupos.sueldo.mult - 1) < Math.abs(cal.grupos.sueldo.prior - 1), 'sueldo ' + cal.grupos.sueldo.mult);
  // Sin el día (para el acierto): el efecto se calcula con los otros 7 días del evento.
  const con = cal.delDia('2026-08-12', { eventos }).grupos.find(x => x.clave === 'promo');
  const sin = cal.delDia('2026-08-12', { sinDia: true }).grupos.find(x => x.clave === 'promo');
  assert.strictEqual(sin.dias, 7);
  assert.ok(Math.abs(sin.mult - con.mult) > 1e-6 && sin.mult > 1.25);
  // El efecto del día es el producto de sus grupos (supuesto × corrección de cada uno).
  const d15 = cal.delDia('2026-08-15');
  assert.ok(Math.abs(d15.mult - d15.grupos.reduce((m, x) => m * x.prior * x.correccion, 1)) < 1e-12);
});

test('proyección con historia: la fecha de hoy es un factor con sus partes y lo aprendido', () => {
  // Los 42 días sintéticos, corridos para que el último sea ayer (22-dic) y hoy el 23.
  const corrido = diasSinteticos(42).map((d, i, a) => ({ ...d, fecha: iso(Date.parse('2026-12-22T00:00:00Z') - (a.length - 1 - i) * 86400000) }));
  const historia = historiaSintetica({ desde: '2026-06-01', dias: 205 });
  const r = P.calcular({ dias: corrido, historia, hoy: { fecha: '2026-12-23', hora: 10, pedidos: 1, sesiones: 200, sesionesMeta: 160 } });
  assert.ok(r.ok);
  const f = r.factores.find(x => x.clave === 'fecha:corte-navidad');
  assert.ok(f, 'factor del corte de envío');
  assert.strictEqual(f.tipo, 'fecha');
  assert.ok(f.partes.some(p => p.efecto > 0) && f.partes.some(p => p.efecto < 0));
  assert.ok(f.supuesto > 0 && f.aprendido > 0);
  assert.ok(r.hoy.fechas.some(x => x.nombre === 'Después del corte de envío para Navidad'));
  assert.ok(r.calendario.diasUsados >= 100 && r.calendario.aprendido.length > 0);
  // Los próximos 7 días, seguidos, con Nochebuena y Navidad abajo de un día normal.
  const px = r.proximos7.dias;
  assert.deepStrictEqual(px.map(d => d.fecha), ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
  assert.ok(px[1].efectoFechas < 0.75, 'Navidad: ' + px[1].efectoFechas);
  assert.ok(px[1].razones[0].nombre === 'Día de Navidad');
  for (const d of px) {
    assert.ok(d.min <= d.ventas && d.ventas <= d.max);
    for (const z of d.razones) assert.ok(Math.abs(z.efecto) >= 0.05, 'sin efectos chicos');
    // Solo se sugiere otro gasto en días que las fechas mueven mucho, y en el sentido de la fecha.
    if (d.sugerencia) {
      assert.ok(Math.abs(d.efectoFechas - 1) >= 0.12);
      assert.strictEqual(d.sugerencia.gasto < r.proximos7.gastoPorDia, d.efectoFechas < 1);
      assert.ok(d.sugerencia.ganancia >= 10000);
    }
  }
});

test('stock: no proyecta más ventas que las bandas que quedan, y avisa', () => {
  const dias = diasSinteticos(42);
  const fecha = fechaTras(dias, 1);
  const libre = P.calcular({ dias, hoy: { fecha, hora: 9, pedidos: 2 } });
  assert.ok(libre.hoy.ventas.exacto > 4, String(libre.hoy.ventas.exacto));
  const r = P.calcular({ dias, hoy: { fecha, hora: 9, pedidos: 2 }, stock: 1 });
  assert.ok(r.hoy.ventas.exacto <= 3 + 1e-9 && r.hoy.ventas.max <= 3, JSON.stringify(r.hoy.ventas));
  assert.ok(r.factores.some(f => f.clave === 'stock' && f.efecto < 0));
  assert.ok(r.avisos.some(a => /^Stock: quedan 1 unidades/.test(a)));
  // Con stock de sobra no hay factor ni aviso.
  const ok = P.calcular({ dias, hoy: { fecha, hora: 9, pedidos: 2 }, stock: 5000 });
  assert.ok(!ok.factores.some(f => f.clave === 'stock') && !ok.avisos.length);
});

test('intención de compra: más checkouts que lo normal suben lo que queda del día; sin ventas, avisa', () => {
  const dias = diasSinteticos(42).map(d => ({ ...d, checkouts: Math.round(d.sesiones * 0.04) }));
  const fecha = fechaTras(dias, 1);
  const base = { fecha, hora: 13, pedidos: 3, gasto: 80000, sesiones: 400, sesionesMeta: 320 };
  const normal = P.calcular({ dias, hoy: { ...base, checkouts: 16 } });
  const muchos = P.calcular({ dias, hoy: { ...base, checkouts: 45 } });
  assert.ok(muchos.hoy.ventas.exacto > normal.hoy.ventas.exacto);
  assert.ok(muchos.factores.find(f => f.clave === 'intencion').efecto > 0);
  assert.ok(Math.abs(normal.factores.find(f => f.clave === 'intencion').efecto) < 0.15);
  const sinVentas = P.calcular({ dias, hoy: { ...base, pedidos: 0, checkouts: 12 } });
  assert.ok(sinVentas.avisos.some(a => /12 checkouts abiertos hoy y ninguna venta/.test(a)));
});

test('servidor: la proyección recibe la historia larga, las fechas del archivo y el stock', () => {
  const s = leer('server.js');
  const f = s.slice(s.indexOf('async function proyeccionDeHoy'), s.indexOf("app.get('/admin/proyeccion'"));
  assert.match(f, /utilidadDiaria\('meses'\)/);
  assert.match(f, /6 \* 3600000/);
  assert.match(f, /historia: c\.historia,/);
  assert.match(f, /eventos: fechasVentas\(\),/);
  assert.match(f, /stock: stockSinContar\(\) \? null : getStock\(\),/);
  assert.match(s, /function fechasVentas\(\) \{\n  try \{ return JSON\.parse\(fs\.readFileSync\(path\.join\(__dirname, 'services', 'datos', 'fechas-ventas\.json'\), 'utf8'\)\)\.eventos \|\| \[\]; \}/);
});

test('panel: pinta las fechas, los próximos 7 días y lo aprendido sin romperse', () => {
  const s = leer('admin.html');
  const ini = s.indexOf('  var proySt = {'), fin = s.indexOf("  document.addEventListener('change', function(e){ if (e.target && e.target.id === 'proy-sim-r'");
  assert.ok(ini > 0 && fin > ini);
  const dias = diasSinteticos(42).map((d, i, a) => ({ ...d, fecha: iso(Date.parse('2026-12-22T00:00:00Z') - (a.length - 1 - i) * 86400000) }));
  const r = P.calcular({ dias, historia: historiaSintetica({ dias: 205 }), hoy: { fecha: '2026-12-23', hora: 16, pedidos: 4, sesiones: 430, sesionesMeta: 350, checkouts: 20 }, stock: 3 });
  const nodos = {};
  const nodo = id => (nodos[id] = nodos[id] || { id, innerHTML: '', textContent: '', open: false, contains: () => false });
  const document = { getElementById: id => (id === 'proy-cuerpo' || id === 'proy-acierto' || nodos[id] ? nodo(id) : null), activeElement: null };
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const money0 = n => '$' + Math.round(n).toLocaleString('es-CL');
  // eslint-disable-next-line no-new-func
  new Function('document', 'esc', 'money0', 'BASE', 'clave', s.slice(ini, fin) + '\nproySt.d = DATOS; pintarProyeccion();'.replace('DATOS', JSON.stringify(r)))(document, esc, money0, '', '');
  const html = nodos['proy-cuerpo'].innerHTML;
  assert.match(html, /class="proy-hoyf"/);
  assert.match(html, /Después del corte de envío para Navidad/);
  assert.match(html, /<details id="proy-prox-d"><summary>Próximos 7 días/);
  assert.match(html, /vie 25-dic/);
  assert.match(html, /<details id="proy-cal-d"><summary>Lo que aprendió de las fechas/);
  assert.match(html, /Compras de último momento/);
  assert.match(html, /⚠ Stock: quedan 3 unidades/);
  // Lo que se muestra a la vista son a lo más 6 factores; el resto, plegado.
  const vista = html.slice(0, html.indexOf('<details'));
  assert.ok((vista.match(/<li onclick=/g) || []).length <= 6);
  if (r.factores.length > 6) assert.match(html, /<details id="proy-mas-d"><summary>Los otros \d+ factores/);
  // Sin datos de nadie: solo números y textos del modelo.
  assert.ok(!/@/.test(html));
});

// ── Barritas de los próximos 7 días y efectividad (pedidos del dueño, 23-dic-2026) ──

// Corre el código de la tarjeta del panel con un documento de mentira.
function panelProy(s) {
  const ini = s.indexOf('  var proySt = {'), fin = s.indexOf("  document.addEventListener('change', function(e){ if (e.target && e.target.id === 'proy-sim-r'");
  assert.ok(ini > 0 && fin > ini);
  const nodos = {};
  const nodo = id => (nodos[id] = nodos[id] || { id, innerHTML: '', textContent: '', open: false, contains: () => false });
  const document = { getElementById: id => (id === 'proy-cuerpo' || id === 'proy-acierto' || nodos[id] ? nodo(id) : null), activeElement: null };
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const money0 = n => '$' + Math.round(n).toLocaleString('es-CL');
  // eslint-disable-next-line no-new-func
  const k = new Function('document', 'esc', 'money0', 'BASE', 'clave', s.slice(ini, fin) + '\nreturn { proySt: proySt, pintar: pintarProyeccion, elegir: elegirProyDia };')(document, esc, money0, '', '');
  return Object.assign(k, { nodos });
}
function boton(f) {
  const clases = new Set(), attrs = {};
  return { clases, attrs, getAttribute: k => (k === 'data-f' ? f : attrs[k]), setAttribute: (k, v) => { attrs[k] = String(v); },
    classList: { toggle: (c, on) => (on ? clases.add(c) : clases.delete(c)) } };
}
function proyDel23() {
  const dias = diasSinteticos(42).map((d, i, a) => ({ ...d, fecha: iso(Date.parse('2026-12-22T00:00:00Z') - (a.length - 1 - i) * 86400000) }));
  return P.calcular({ dias, historia: historiaSintetica({ dias: 205 }), hoy: { fecha: '2026-12-23', hora: 16, pedidos: 4, sesiones: 430, sesionesMeta: 350, checkouts: 20 } });
}

test('panel: los próximos 7 días como barritas en el celular; al tocar una se ve su detalle', () => {
  const s = leer('admin.html');
  // En el celular van las barritas; en el PC, la lista.
  assert.match(s, /\.proy-movil7\{display:none;\}/);
  assert.match(s, /@media \(max-width:560px\)\{ \.proy-movil7\{display:block;\} \.proy-lista\{display:none;\} \}/);
  const r = proyDel23();
  const k = panelProy(s);
  k.proySt.d = r; k.pintar();
  const html = k.nodos['proy-cuerpo'].innerHTML;
  const botones = html.match(/<button type="button" class="pb[^"]*" data-f="[^"]+"/g) || [];
  assert.strictEqual(botones.length, 7);
  assert.match(botones[0], /class="pb sel/, 'mañana viene elegido');
  assert.match(html, /onclick="elegirProyDia\('2026-12-25'\)"/);
  assert.match(html, /aria-label="vie 25-dic: unas [\d,]+ ventas, entre \d+ y \d+"/);
  assert.match(html, /<div class="proy-dia-sel" id="proy-dia-sel" aria-live="polite"><div class="proy-dia"><div class="dn">jue 24-dic<\/div>/);
  assert.strictEqual((html.match(/<div class="proy-lista">/g) || []).length, 1);
  assert.strictEqual((html.slice(html.indexOf('<div class="proy-lista">')).match(/<div class="proy-dia">/g) || []).length, 7);
  // La barra de Navidad queda más baja que la del lunes 28.
  const alto = f => Number((html.match(new RegExp('data-f="' + f + '"[\\s\\S]*?class="pbar" style="height:([\\d.]+)%')) || [])[1]);
  assert.ok(alto('2026-12-25') < alto('2026-12-28'), alto('2026-12-25') + ' vs ' + alto('2026-12-28'));
  // Tocar el sábado lo marca, cambia el detalle y sigue elegido al repintar.
  const btns = r.proximos7.dias.map(x => boton(x.fecha));
  k.nodos['proy-barras'] = { children: btns };
  k.nodos['proy-dia-sel'] = { innerHTML: '' };
  k.elegir('2026-12-26');
  assert.strictEqual(k.proySt.diaSel, '2026-12-26');
  assert.deepStrictEqual(btns.map(b => b.attrs['aria-pressed']), ['false', 'false', 'true', 'false', 'false', 'false', 'false']);
  assert.ok(btns[2].clases.has('sel') && !btns[0].clases.has('sel'));
  assert.match(k.nodos['proy-dia-sel'].innerHTML, /<div class="dn">sáb 26-dic<\/div>/);
  delete k.nodos['proy-barras']; delete k.nodos['proy-dia-sel'];
  k.pintar();
  assert.match(k.nodos['proy-cuerpo'].innerHTML, /data-f="2026-12-26" aria-pressed="true"/);
  k.elegir('1999-01-01');
  assert.strictEqual(k.proySt.diaSel, '2026-12-26', 'un día que no está no cambia nada');
});

test('panel: la efectividad arriba de la tarjeta, con días reales o, mientras tanto, la de la prueba', () => {
  const s = leer('admin.html');
  assert.match(s, /<span class="pill" id="proy-acierto" role="button" tabindex="0" onclick="abrirProyDet\('proy-hist-d'\)"/);
  const r = proyDel23();
  // Sin días reales todavía: la de la prueba, y explica que desde hoy se guarda.
  let k = panelProy(s);
  k.proySt.d = { ...r, efectividad: { efectividad: null, dias: 0, porToma: {}, ultimos: [] } }; k.pintar();
  assert.strictEqual(k.nodos['proy-acierto'].textContent, 'efectividad ' + Math.round(r.precision.efectividad * 100) + '% · prueba');
  assert.match(k.nodos['proy-cuerpo'].innerHTML, /Desde hoy se guarda lo que proyecta cada día \(al empezar el día, a mediodía y a las 6 de la tarde\)/);
  assert.ok(!/Hoy ya guardó/.test(k.nodos['proy-cuerpo'].innerHTML));
  // Apenas guarda la de hoy, lo dice (así se ve que el registro anda).
  k = panelProy(s);
  k.proySt.d = { ...r, efectividad: { efectividad: null, dias: 0, porToma: {}, ultimos: [], hoy: [{ toma: 'inicio', nombre: 'al empezar el día', proyectado: 5.25, min: 3, max: 10 }] } }; k.pintar();
  assert.match(k.nodos['proy-cuerpo'].innerHTML, /Hoy ya guardó lo que proyectó al empezar el día \(≈ 5,3, 3–10\): mañana se compara con lo vendido\./);
  // Con días reales: la real, con la lista de días.
  const R = require('../services/proyeccion-registro');
  const ef = R.efectividad({ dias: {
    '2026-12-21': { inicio: { exacto: 6, min: 4, max: 9 } },
    '2026-12-22': { inicio: { exacto: 8, min: 6, max: 12 }, mediodia: { exacto: 7.5, min: 6, max: 10 } },
  } }, [{ fecha: '2026-12-21', pedidos: 8 }, { fecha: '2026-12-22', pedidos: 7 }]);
  k = panelProy(s);
  k.proySt.d = { ...r, efectividad: ef }; k.pintar();
  // Erró 2 de 8 y 1 de 7 → 1 − 3/15 = 80%.
  assert.strictEqual(k.nodos['proy-acierto'].textContent, 'efectividad 80% · 2 días');
  const h = k.nodos['proy-cuerpo'].innerHTML;
  assert.match(h, /<summary>¿Cuánto acierta\? <small>efectividad 80% en 2 días reales<\/small><\/summary>/);
  assert.match(h, /<div class="big">80%<\/div>/);
  assert.match(h, /Lo proyectado a mediodía: 93%\./);
  assert.match(h, /<span class="f">mar 22-dic<\/span><span>proyectó ≈ 8 <small>6–12<\/small><\/span><span>vendiste <b>7<\/b><\/span><span class="e">86%<\/span>/);
  assert.match(h, /Prueba con los 14 días anteriores: \d+% de efectividad/);
  assert.match(h, /Efectividad = 100% menos el error/);
  // Cómo se retroalimenta, en palabras.
  assert.match(h, /🔁 <b>Se retroalimenta:<\/b> cada día compara lo que proyectó con lo que vendiste \(\d+ días, por ahora de la prueba\) y prueba si corregirse le sube la efectividad: (corrige [+−]\d+% porque así acertaba más|hoy no se corrige)/);
  assert.match(h, /Desde 6 tomas de mediodía y las 6 aprende cuánto creerle al ritmo del día \(van 0\)\. El rango sale de cuánto se equivocó esos mismos días\./);
});

// ── Se retroalimenta: aprende de sus errores (pedido del dueño, 23-dic-2026) ──

test('aprende de sus errores: si siempre se queda corto, se corrige; si corregirse no ayuda, no', () => {
  const dia = i => iso(Date.parse('2026-12-01T00:00:00Z') + i * 86400000);
  // Siempre vende 40% más de lo que proyecta: se corrige hacia arriba (con tope de +25%).
  const corto = Array.from({ length: 21 }, (_, i) => ({ fecha: dia(i), real: 7 + (i % 3), base: 5 + (i % 3) * 0.7 }));
  const a = P.aprenderNivel(corto);
  assert.ok(a.fuerza > 0, JSON.stringify(a));
  assert.ok(a.mult > 1.15 && a.mult <= 1.25, String(a.mult));
  assert.ok(a.efectividadCon > a.efectividadSin);
  // Erra para los dos lados sin sesgo: corregirse no habría ayudado y no se corrige.
  const parejo = Array.from({ length: 21 }, (_, i) => ({ fecha: dia(i), real: i % 2 ? 9 : 3, base: 6 }));
  const b = P.aprenderNivel(parejo);
  assert.strictEqual(b.fuerza, 0);
  assert.strictEqual(b.mult, 1);
  // Un solo día de locura no lo arrastra (la mediana).
  const loco = Array.from({ length: 21 }, (_, i) => ({ fecha: dia(i), real: i === 10 ? 40 : 6, base: 6 }));
  assert.strictEqual(P.aprenderNivel(loco).mult, 1);
});

test('aprende de sus errores: los días reales reemplazan a la prueba hacia atrás', () => {
  const hist = [{ fecha: '2026-12-20', real: 8, proyectado: 6 }, { fecha: '2026-12-21', real: 5, proyectado: 7 }];
  const dias = P.diasParaAprender(hist, [{ fecha: '2026-12-21', real: 5, base: 5.5 }, { fecha: '2026-12-22', real: 9, base: 8 }, { fecha: 'x', base: 0, real: 3 }]);
  assert.deepStrictEqual(dias.map(d => d.fecha + ':' + d.de + ':' + d.base), ['2026-12-20:prueba:6', '2026-12-21:real:5.5', '2026-12-22:real:8']);
  const muchos = Array.from({ length: 30 }, (_, i) => ({ fecha: iso(Date.parse('2026-11-01T00:00:00Z') + i * 86400000), real: 5, proyectado: 5 }));
  assert.strictEqual(P.diasParaAprender(muchos, []).length, 21, 'solo los últimos 21');
});

test('aprende cuánto creerle al ritmo del día con lo guardado a mediodía y a las 6', () => {
  // De verdad convenía creerle el doble: lo aprende con 6 tomas o más.
  const tomas = [];
  for (let i = 0; i < 8; i++) {
    const t = { fecha: '2026-12-' + String(10 + i), toma: i % 2 ? 'tarde' : 'mediodia', llevaba: 3 + (i % 3), resto: 4, ritmo: i % 2 ? 1.6 : 0.6, av: 0.45 };
    t.real = Math.round(t.llevaba + t.resto * Math.pow(t.ritmo, Math.min(1, t.av * 2)));
    tomas.push(t);
  }
  const a = P.aprenderRitmo(tomas);
  assert.strictEqual(a.k, 2, JSON.stringify(a));
  assert.ok(a.errorCon < a.errorSin);
  // Con pocas tomas, lo mismo de siempre.
  assert.strictEqual(P.aprenderRitmo(tomas.slice(0, 5)).k, 1);
  assert.strictEqual(P.aprenderRitmo(null).k, 1);
  // Y la proyección de hoy lo usa: el factor del ritmo lo cuenta.
  const dias = diasSinteticos(42);
  const r = P.calcular({ dias, hoy: { fecha: fechaTras(dias, 1), hora: 15, gasto: 100000, sesiones: 480, sesionesMeta: 400, pedidos: 9 }, aprender: { ritmo: tomas } });
  const sin = P.calcular({ dias, hoy: { fecha: fechaTras(dias, 1), hora: 15, gasto: 100000, sesiones: 480, sesionesMeta: 400, pedidos: 9 } });
  assert.strictEqual(r.aprende.ritmo.creerle, 2);
  assert.match(r.factores.find(f => f.clave === 'ritmo').detalle, /De 8 tomas guardadas a mediodía y a las 6 aprendió que le conviene creerle más al ritmo del día \(×2\)/);
  assert.ok(r.hoy.ventas.exacto > sin.hoy.ventas.exacto, 'va rápido: creerle más sube la proyección');
});

test('la corrección aprendida mueve hoy, los próximos 7 días y el simulador, y queda guardada para mañana', () => {
  const dias = diasSinteticos(42);
  const fecha = fechaTras(dias, 1);
  const hoy = { fecha, hora: 1, gasto: 5000, sesiones: 20, sesionesMeta: 15, pedidos: 0 };
  const sin = P.calcular({ dias, hoy });
  // 21 días reales en que siempre vendió 40% más de lo que esperaba al empezar el día.
  const nivel = Array.from({ length: 21 }, (_, i) => ({ fecha: iso(Date.parse(fecha + 'T00:00:00Z') - (21 - i) * 86400000), real: 7 + (i % 3), base: 5 + (i % 3) * 0.7 }));
  const con = P.calcular({ dias, hoy, aprender: { nivel } });
  const k = con.aprende.nivel.correccion;
  assert.ok(k > 1.15 && k <= 1.25, String(k));
  assert.strictEqual(con.aprende.nivel.diasReales, 21);
  const f = con.factores.find(x => x.clave === 'aprende');
  assert.ok(f.efecto > 0);
  assert.match(f.detalle, /En los últimos 21 días proyectó \d+ ventas y se vendieron \d+ \(21 días reales\): se quedó corto \d+%/);
  assert.match(f.detalle, /Probó corregirse con lo que sabía cada día y así acertaba más \(\d+% → \d+%\): corrige \+\d+%\./);
  // Sin esos días aprende solo de la prueba hacia atrás (con estos datos, una corrección chica).
  const k0 = sin.aprende.nivel.correccion;
  assert.strictEqual(sin.aprende.nivel.diasReales, 0);
  assert.ok(Math.abs(con.proximos7.dias[0].ventas / sin.proximos7.dias[0].ventas - k / k0) < 0.05);
  assert.ok(Math.abs(con.simulador.params.conv / sin.simulador.params.conv - k / k0) < 0.005);
  // Lo que guarda el registro: lo esperado del día con su corrección, y la corrección aparte.
  assert.ok(Math.abs(con.hoy.piezas.previa / con.hoy.piezas.correccion - sin.hoy.piezas.previa / sin.hoy.piezas.correccion) < 0.01);
  assert.ok(Math.abs(sin.hoy.piezas.correccion - k0) < 0.001);
  for (const x of ['previa', 'correccion', 'av', 'resto', 'ritmo']) assert.ok(Number.isFinite(con.hoy.piezas[x]), x);
  // Sin días para aprender todavía (menos de 4), no aparece el factor.
  assert.ok(!P.calcular({ dias: diasSinteticos(12), hoy: { fecha: fechaTras(diasSinteticos(12), 1), hora: 10, pedidos: 1 } }).factores.some(x => x.clave === 'aprende'));
});

test('servidor: le pasa al modelo lo guardado los días anteriores para que aprenda', () => {
  const s = leer('server.js');
  const f = s.slice(s.indexOf('async function proyeccionDeHoy'), s.indexOf("app.get('/admin/proyeccion'"));
  assert.match(f, /aprender = proyeccionRegistro_\.paraAprender\(await registroProy\.leer\(\), c\.historia && c\.historia\.length \? c\.historia : c\.dias, \{ hoy \}\)/);
  assert.match(f, /stock: stockSinContar\(\) \? null : getStock\(\),\n    aprender,\n  \}\);/);
  assert.ok(f.indexOf('paraAprender') < f.indexOf('proyeccion.calcular('), 'antes de calcular');
});
