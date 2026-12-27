'use strict';
// La venta suma en las pruebas cuando la pasarela confirma el pago, vuelva o no la persona a la tienda (27-dic-2026).
// Con Webpay se contaba solo en success.html: quien pagaba en la app del banco y no volvía no sumaba en ninguna.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const R = require('../services/recorrido');
const RP = require('../services/ruleta-pruebas');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('dentro del pedido van solo claves de la página: nada de texto libre', () => {
  assert.deepStrictEqual(R.limpio(['accion:rpr-b-cli', 'hito:precio', 'accion:rpr-b-cli', 'co:4pago', '<b>x</b>', 'accion:' + 'x'.repeat(80), 7, null, 'nombre: Persona']),
    ['accion:rpr-b-cli', 'hito:precio', 'co:4pago']);
  assert.deepStrictEqual(R.limpio('accion:x'), []);
  assert.strictEqual(R.limpio(Array.from({ length: 500 }, (_, i) => 'accion:a' + i)).length, 120);
  // Las marcas de todas las pruebas pasan el filtro.
  for (const d of Object.values(RP.PRUEBAS)) for (const v of Object.keys(d.versiones)) for (const s of ['', '-ig']) {
    const m = `accion:${d.prefijo}-${v}-cli${s}`;
    if (RP.esEvento(m)) assert.deepStrictEqual(R.limpio([m]), [m], m);
  }
});

test('confirma Webpay y después vuelve a la tienda: una sola venta por orden, en su versión', async () => {
  const datos = {};
  const s = RP.servicio({ load: async (k, d) => datos[k] || d, save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }, hoy: () => '2026-12-28' });
  const marcas = ['accion:rpr-b-cli', 'accion:tf1-c-cli', 'hito:reviews'], hechas = [];
  R.conectar((a, orden) => { hechas.push(s.anotarVenta(a, orden, false)); });
  assert.strictEqual(R.comprar(marcas, 'deus-1'), true);
  assert.strictEqual(await hechas[0], true);
  assert.strictEqual(await s.anotarVenta(marcas, 'deus-1', false), false, 'success.html manda la misma orden');
  const v = (r, k, x) => r.pruebas.find(p => p.clave === k).versiones.find(y => y.version === x).ventas;
  assert.strictEqual(v(await s.resumen(), 'reloj', 'b'), 1);
  assert.strictEqual(v(await s.resumen('tienda'), 'formulario', 'c'), 1);
  assert.strictEqual(R.comprar(undefined, 'deus-2'), false, 'un pedido de antes, sin recorrido');
  R.conectar(() => { throw new Error('x'); });
  assert.strictEqual(R.comprar(marcas, 'deus-3'), false, 'contar mal nunca traba un pago');
  R.conectar(null);
});

test('las dos pasarelas llevan el recorrido y las compras del dueño no suman', () => {
  const flow = leer('routes/flow.js'), server = leer('server.js'), html = leer('index.html');
  assert.ok(flow.includes('acciones: recorrido_.limpio(req.body && req.body.acciones),'));
  const pagado = flow.slice(flow.indexOf('if (st.status === 2) {'));
  assert.ok(pagado.indexOf('recorrido_.comprar(pedido && pedido.acciones, st.commerceOrder);') > pagado.indexOf('metrics.registrarVenta('), 'recién con el pago confirmado');
  assert.ok(server.includes("require('./services/recorrido').conectar("));
  assert.match(server, /pruebas_ruleta: Array\.isArray\(acciones\)/);
  assert.match(html, /function accionesSesion\(\) \{\n\s+var a = \[\];\n\s+if \(window\.deusEsDueno && window\.deusEsDueno\(\)\) return a;/);
});
