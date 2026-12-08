'use strict';
// La IA DEUS del panel gasta un 80% menos (pedido del dueño, 8-dic-2026: «me
// está gastando mucho la IA DEUS del dashboard… haz que gaste un 80% menos»).
// Cuida que:
//  - por defecto use Sonnet, un solo informe al día, lea solo los martes y
//    tenga topes más bajos;
//  - cada llamada se anote en un medidor de gasto en dólares, por día y por
//    tipo de turno, que se lee en /admin/metricas/ia-deus.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const a = require('../services/asistente');

const H1305 = Date.parse('2026-12-04T16:05:00Z');

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}

test('por defecto es más barata: Sonnet, un informe al día, lectura los martes y topes bajos', () => {
  if (!process.env.ASISTENTE_MODELO) assert.strictEqual(a.MODELO, 'claude-sonnet-5-5');
  if (!process.env.ASISTENTE_HORAS) assert.deepStrictEqual(a.leerHoras(undefined), [9]);
  assert.deepStrictEqual(a.leerDiasLectura(undefined), ['martes']);
  if (!process.env.ASISTENTE_MAX_EVENTOS) assert.strictEqual(a.MAX_EVENTOS, 4);
  if (!process.env.ASISTENTE_MAX_DIA) assert.strictEqual(a.MAX_DIA, 30);
  if (!process.env.ASISTENTE_MAX_BUSQUEDAS) assert.strictEqual(a.MAX_BUSQUEDAS_DIA, 10);
  assert.strictEqual(a.MAX_HISTORIA, 20);
  for (const t of ['revision', 'lectura', 'chat', 'evento']) assert.ok(['medium', 'low'].includes(a.esfuerzoDe(t, '¿cuánto vendí hoy?')), t);
});

test('el costo se calcula con el precio de cada modelo, el caché y las búsquedas', () => {
  const u = { input_tokens: 1e6, output_tokens: 1e5, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 0 };
  // Sonnet 5.5: US$2 entrada, US$10 salida, US$0,10 caché leído (por millón).
  assert.strictEqual(Math.round(a.costoUsd('claude-sonnet-5-5', u) * 100) / 100, 3.1);
  // Opus 5.5 cuesta el doble.
  assert.strictEqual(Math.round(a.costoUsd('claude-opus-5-5', u) * 100) / 100, 6.2);
  assert.strictEqual(Math.round(a.costoUsd('claude-sonnet-5-5', { server_tool_use: { web_search_requests: 3 } }) * 100) / 100, 0.03);
  assert.strictEqual(a.costoUsd('claude-sonnet-5-5', undefined), 0);
});

test('cada turno queda en el medidor de gasto, por día y por tipo, y sale en las métricas', async () => {
  const st = almacen();
  st.datos['asistente.json'] = { revisiones: { dia: '2026-12-04', horas: [9, 13] } };
  const respuestas = [{ stop_reason: 'end_turn', model: 'claude-sonnet-5-5', usage: { input_tokens: 10000, output_tokens: 1000 }, content: [{ type: 'text', text: 'Vas con 2 ventas.' }] }];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => H1305, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async () => respuestas.shift(),
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 10 }, stock: 10 }, ahoraMs: H1305 }),
    avisar: async () => {}
  });
  await asis.mensaje('¿cómo voy?');
  await asis.esperar();
  const c = await asis.calificaciones();
  assert.ok(c.gasto, 'el gasto sale en /admin/metricas/ia-deus');
  assert.strictEqual(c.gasto.hoy.dia, '2026-12-04');
  assert.strictEqual(c.gasto.hoy.llamadas, 1);
  assert.strictEqual(c.gasto.hoy.usd, 0.03, '10.000 de entrada y 1.000 de salida en Sonnet');
  assert.deepStrictEqual(c.gasto.hoy.porTipo, { chat: { usd: 0.03, llamadas: 1 } });
  assert.deepStrictEqual(c.gasto.ultimos7, { usd: 0.03, llamadas: 1 });
});
