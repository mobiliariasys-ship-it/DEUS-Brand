'use strict';
// Cuándo llega un envío de Starken (services/llegada-starken.js) y cómo se lo
// pasa la IA DEUS al dueño (pedido del dueño, 12-dic-2026: «una actualización
// breve del estado… y en cuánto llegará según los tiempos de envío del
// promedio según la zona, sabiendo que salen desde Calera de Tango»).
// Todos los nombres y N° son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const l = require('../services/llegada-starken');
const e = require('../services/envios-starken');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOY = '2026-12-14'; // lunes

test('el plazo por región es el mismo que promete el checkout (routes/shipping.js)', () => {
  const src = leer('routes/shipping.js');
  const tabla = /const TARIFAS = \{([\s\S]*?)\n\};/.exec(src)[1];
  const filas = [...tabla.matchAll(/'([a-z ]+)':\s*\{ price: \d+, dias: '(\d+)-(\d+) días hábiles' \}/g)];
  assert.ok(filas.length >= 16);
  for (const [, region, a, b] of filas) {
    if (region === 'araucania') continue; // alias de «la araucania»
    assert.deepStrictEqual(l.PLAZO_REGION[region], [+a, +b], region);
  }
});

test('reconoce la comuna como viene en la etiqueta y su región', () => {
  assert.deepStrictEqual(l.zona('VIÑA DEL MAR'), { comuna: 'Viña del Mar', region: 'Valparaíso' });
  assert.deepStrictEqual(l.zona('Santiago Centro'), { comuna: 'Santiago', region: 'Metropolitana' });
  assert.strictEqual(l.zona('PUNTA ARENAS').region, 'Magallanes');
  assert.strictEqual(l.zona('Los Lagos').region, 'Los Ríos', 'la comuna, no la región');
  assert.strictEqual(l.zona(''), null);
  assert.strictEqual(l.zona('Narnia'), null);
});

test('los días hábiles no cuentan fines de semana ni feriados', () => {
  assert.strictEqual(l.esHabil(Date.parse('2026-12-08T00:00:00Z')), false, 'Inmaculada Concepción');
  assert.strictEqual(l.esHabil(Date.parse('2026-12-25T00:00:00Z')), false);
  assert.strictEqual(l.sumarHabiles('2026-12-07', 1), '2026-12-09', 'lunes + 1 hábil salta el feriado del martes 8');
  assert.strictEqual(l.sumarHabiles('2026-12-12', 0), '2026-12-14', 'sábado → lunes');
  assert.strictEqual(l.habilesEntre('2026-12-04', '2026-12-09'), 2);
});

test('sin estado todavía: plazo de la zona desde la emisión y la fecha de la etiqueta', () => {
  const r = l.estimar({ emision: '2026-12-11', comuna: 'TEMUCO', entrega: '2026-12-15' }, { hoy: HOY });
  assert.strictEqual(r.destino, 'Temuco, La Araucanía');
  assert.match(r.plazoZona, /^2 a 3 días hábiles .*Calera de Tango a la región de La Araucanía/);
  assert.strictEqual(r.segunStarken, 'la etiqueta dice entrega normal mañana');
  assert.deepStrictEqual([r.llegaDesde, r.llegaHasta], ['2026-12-15', '2026-12-16']);
  assert.strictEqual(r.estimada, 'entre mañana y el mié 16-dic');
  // Una isla: suma días aunque su región sea de las cercanas.
  const isla = l.estimar({ emision: '2026-12-11', comuna: 'Isla de Pascua' }, { hoy: HOY });
  assert.match(isla.plazoZona, /^3 a 4 días hábiles .*lugar aislado/);
});

test('con el estado: en reparto llega ese día, en destino hoy o el día hábil siguiente', () => {
  assert.strictEqual(l.estimar({ estado: 'Reparto', emision: '2026-12-11', comuna: 'Maipú', estadoDia: HOY }, { hoy: HOY }).estimada, 'hoy');
  const sab = l.estimar({ estado: 'Reparto', emision: '2026-12-10', comuna: 'Maipú', estadoDia: '2026-12-12' }, { hoy: '2026-12-12' });
  assert.strictEqual(sab.estimada, 'hoy', 'en reparto el sábado, se entrega el sábado');
  const d2 = l.estimar({ estado: 'Destino', emision: '2026-12-10', comuna: 'Concepción', estadoDia: '2026-12-11' }, { hoy: '2026-12-11' });
  assert.strictEqual(d2.estimada, 'entre hoy y el lun 14-dic');
  const d3 = l.estimar({ estado: 'Destino', emision: '2026-12-09', comuna: 'Concepción', estadoDia: '2026-12-10' }, { hoy: '2026-12-10' });
  assert.strictEqual(d3.estimada, 'entre hoy y mañana');
  const d = l.estimar({ estado: 'Destino', emision: '2026-12-10', comuna: 'Concepción', estadoDia: HOY }, { hoy: HOY });
  assert.strictEqual(d.estimada, 'entre hoy y mañana');
  assert.match(d.significa, /sucursal de Starken de su ciudad/);
  const t = l.estimar({ estado: 'Tránsito', emision: '2026-12-11', comuna: 'Punta Arenas', estadoDia: HOY }, { hoy: HOY });
  assert.deepStrictEqual([t.llegaDesde, t.llegaHasta], ['2026-12-16', '2026-12-18'], 'emitido el viernes: 3 a 5 días hábiles');
});

test('si con un estado viejo ya debía haber llegado, avisa que puede estar entregado', () => {
  const r = l.estimar({ estado: 'Destino', emision: '2026-12-01', comuna: 'Concepción', estadoDia: '2026-12-02' }, { hoy: HOY });
  assert.match(r.ojo, /con el estado del mié 2-dic ya debía haber llegado: puede que ya esté entregado/);
  assert.strictEqual(r.estimada, 'entre hoy y mañana');
  const viejo = l.estimar({ emision: '2026-11-20', comuna: 'Talca', entrega: '2026-11-24' }, { hoy: HOY });
  assert.match(viejo.estimada, /^ya debería haber llegado/);
  assert.match(viejo.ojo, /no tengo su estado en Starken/);
  assert.strictEqual(viejo.llegaDesde, undefined, 'sin estado no inventa una fecha nueva');
  const hoyAtrasado = l.estimar({ estado: 'Tránsito', emision: '2026-12-01', comuna: 'Talca', estadoDia: HOY }, { hoy: HOY });
  assert.strictEqual(hoyAtrasado.ojo, 'va atrasado: el plazo normal de su zona venció el vie 4-dic');
  assert.deepStrictEqual([hoyAtrasado.llegaDesde, hoyAtrasado.llegaHasta], ['2026-12-15', '2026-12-16']);
});

test('entregado, anulado o sin poder entregar: sin fecha estimada', () => {
  assert.strictEqual(l.estimar({ estado: 'Entregado', entregado: '2026-12-10', comuna: 'Arica' }, { hoy: HOY }).entregadoA, 'lo más tarde el jue 10-dic');
  const c = l.estimar({ estado: 'Contacto/Término', emision: '2026-12-01', comuna: 'Rancagua' }, { hoy: HOY });
  assert.strictEqual(c.estimada, 'sin fecha hasta que se coordine con Starken');
  assert.strictEqual(l.estimar({ estado: 'Anulado', emision: '2026-12-01' }, { hoy: HOY }).estimada, undefined);
});

test('con entregas medidas manda lo que de verdad demoró la zona (lejos no siempre es más lento)', () => {
  const entregado = (of, comuna, emision, sinEntregarVisto, entregado) => ({ of, comuna, emision, estado: 'Entregado', sinEntregarVisto, entregado });
  const filas = [
    // Antofagasta, lejos pero rápido: 1 día hábil.
    entregado('1', 'Antofagasta', '2026-11-23', '2026-11-23', '2026-11-24'),
    entregado('2', 'Antofagasta', '2026-11-24', '2026-11-24', '2026-11-25'),
    entregado('3', 'Calama', '2026-11-25', '2026-11-25', '2026-11-26'),
    entregado('4', 'Antofagasta', '2026-11-26', '2026-11-26', '2026-11-27'),
    // Maule, cerca pero lento: 4 días hábiles.
    entregado('5', 'Parral', '2026-11-16', '2026-11-19', '2026-11-20'),
    entregado('6', 'Parral', '2026-11-17', '2026-11-20', '2026-11-23'),
    entregado('7', 'Parral', '2026-11-18', '2026-11-23', '2026-11-24'),
    entregado('8', 'Parral', '2026-11-19', '2026-11-24', '2026-11-25'),
    // No cuenta: entre la lectura sin entregar y la entregada pasaron días (no se sabe cuándo llegó).
    entregado('9', 'Antofagasta', '2026-11-02', '2026-11-03', '2026-11-20')
  ];
  // Para comparar con lo que promete la tienda: solo cuentas, Santiago aparte de las regiones.
  assert.deepStrictEqual(l.demoraReal(filas.concat(entregado('10', 'Ñuñoa', '2026-11-23', '2026-11-24', '2026-11-25'))), {
    santiago: { entregas: 1, en1: 0, en2: 1, en3: 1, mediana: 2, maximo: 2 }, regiones: { entregas: 8, en1: 4, en2: 4, en3: 4, mediana: 2.5, maximo: 4 },
    todos: { entregas: 9, en1: 4, en2: 5, en3: 5, mediana: 2, maximo: 4 } });
  const r = l.plazosReales(filas);
  assert.strictEqual(r.porRegion.Antofagasta.entregas, 4);
  assert.strictEqual(r.porComuna.Parral.mediana, 4);
  const anto = l.estimar({ estado: 'Origen', emision: HOY, comuna: 'Antofagasta', estadoDia: HOY }, { hoy: HOY, reales: r });
  assert.match(anto.plazoZona, /^1 día hábil .*de verdad 4 envíos ya entregados a Antofagasta/);
  assert.strictEqual(anto.estimada, 'mañana');
  const parral = l.estimar({ emision: HOY, comuna: 'Parral' }, { hoy: HOY, reales: r });
  assert.match(parral.plazoZona, /^4 días hábiles .*a Parral/);
  // Con pocas entregas medidas, el plazo normal de la región.
  assert.match(l.plazoZona(l.zona('Talca'), { porComuna: {}, porRegion: { Maule: { entregas: 2, desde: 5, hasta: 6 } } }).texto, /^2 a 3/);
});

// Encontrado el 1-ene-2027 al revisar la coherencia de la web: la tienda prometía 1-2 días y el chat, a quien preguntaba por su
// envío, le decía 9 o más.
test('una lectura que se puso al día (muchos entregados de golpe) no cuenta como lo que demoran los envíos', () => {
  const dia = n => '2026-12-' + String(n).padStart(2, '0');
  const entregado = (of, comuna, emision, sinEntregarVisto, el) => ({ of, comuna, emision, estado: 'Entregado', sinEntregarVisto, entregado: el });
  const deGolpe = [1, 2, 3, 4, 7, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22].flatMap((n, i) => [entregado('g' + i, 'Ñuñoa', dia(n), '2026-12-28', '2026-12-28'), entregado('h' + i, 'Temuco', dia(n), '2026-12-28', '2026-12-28')]);
  assert.deepStrictEqual(l.plazosReales(deGolpe), { porComuna: {}, porRegion: {} });
  assert.strictEqual(l.demoraReal(deGolpe).todos.entregas, 0);
  const e = l.estimar({ estado: 'Tránsito', emision: HOY, comuna: 'Ñuñoa', estadoDia: HOY }, { hoy: HOY, reales: l.plazosReales(deGolpe) });
  assert.match(e.plazoZona, /^1 a 2 días hábiles/, 'vuelve al plazo normal de su zona');
  // Un día bueno, con muchos entregados que salieron hace poco, sí cuenta.
  const normal = Array.from({ length: 14 }, (_, i) => entregado('n' + i, 'Ñuñoa', i % 2 ? '2026-12-28' : '2026-12-29', '2026-12-29', '2026-12-30'));
  assert.deepStrictEqual(l.demoraReal(normal).santiago, { entregas: 14, en1: 7, en2: 14, en3: 14, mediana: 1.5, maximo: 2 });
});

// ── Con los envíos guardados (services/envios-starken.js) ──

function almacen() {
  const datos = {};
  return { datos, load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); } };
}

test('el estado guarda la hora del dashboard («actualizado hace N min»), no la del marcador', async () => {
  const st = almacen();
  let ahora = Date.parse('2026-12-14T20:00:00Z'); // lunes 17:00 en Chile
  const s = e.servicio({ load: st.load, save: st.save, ahora: () => ahora });
  await s.agregarEtiquetas([{ of: '900000301', cliente: 'Rosa Lagos', comuna: 'TEMUCO', emision: '11/12/2026', entrega: '15/12/2026' }]);
  // El dashboard llevaba 3 días sin actualizarse: dice Origen.
  await s.guardar([{ of: '900000301', emision: '11-12-2026', cliente: 'Rosa Lagos', estado: 'Origen', alerta: '' }], { haceMin: 3 * 1440 });
  let rosa = (await s.buscar('rosa lagos')).envios[0];
  assert.strictEqual(rosa.estadoAl, new Date(ahora - 3 * 86400000).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
  assert.strictEqual(rosa.llegada.destino, 'Temuco, La Araucanía');
  assert.strictEqual(rosa.seguimiento, 'https://starken.cl/seguimiento?codigo=900000301');
  // La tabla de Starken (de ahora) dice Destino; después, el dashboard viejo otra vez Origen: no lo pisa.
  await s.guardar([{ of: '900000301', estado: 'En sucursal de destino', alDia: true }]);
  ahora += 3600000;
  await s.guardar([{ of: '900000301', emision: '11-12-2026', cliente: 'Rosa Lagos', estado: 'Origen', alerta: '⚠ Sin moverse' }], { haceMin: 3 * 1440 });
  rosa = (await s.buscar('rosa lagos')).envios[0];
  assert.strictEqual(rosa.estado, 'Destino');
  assert.strictEqual(rosa.alerta, null);
  assert.strictEqual(rosa.llegada.estimada, 'entre hoy y mañana');
  assert.match(rosa.llegada.significa, /sucursal de Starken de su ciudad/);
  // Al otro día se ve entregado: queda el día, y el último en que se vio sin entregar.
  ahora += 86400000;
  await s.guardar([{ of: '900000301', estado: 'ENTREGADO', alDia: true }]);
  const f = st.datos[e.CLAVE].filas.find(x => x.of === '900000301');
  assert.deepStrictEqual([f.sinEntregarVisto, f.entregado], ['2026-12-14', '2026-12-15']);
  rosa = (await s.buscar('900000301')).envios[0];
  assert.strictEqual(rosa.llegada.entregadoA, 'lo más tarde hoy');
  const res = await s.resumen();
  assert.ok(res.plazosRealesPorRegion && typeof res.plazosRealesPorRegion === 'object');
  assert.ok(res.estadosDelDashboard);
});

test('el marcador lee «actualizado hace N min» del dashboard', () => {
  const codigo = leer('starken.html').match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  const i = codigo.search(/function haceMinutos\s*\(/);
  let prof = 0, fin = -1;
  for (let k = codigo.indexOf('{', i); k < codigo.length; k++) {
    if (codigo[k] === '{') prof++;
    else if (codigo[k] === '}' && --prof === 0) { fin = k + 1; break; }
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const hace = texto => {
    const doc = { body: { innerText: texto } };
    return new Function('rs', 'document', 'norm', codigo.slice(i, fin) + ' return haceMinutos();')([doc], doc, norm);
  };
  assert.strictEqual(hace('204 envíos · actualizado hace 13457 min ↻ Actualizar Cerrar ✕'), 13457);
  assert.strictEqual(hace('12 envíos · Actualizado hace 2 h'), 120);
  assert.strictEqual(hace('actualizado hace 1 h 5 min'), 65);
  assert.strictEqual(hace('actualizado hace 3 días'), 4320);
  assert.strictEqual(hace('actualizado recién'), 0);
  assert.strictEqual(hace('Historial de envíos'), null);
});
