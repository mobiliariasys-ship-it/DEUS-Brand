// El stock que se fija a mano (o la IA DEUS con el OK del dueño) queda
// guardado en la base y sobrevive a un deploy: antes vivía solo en stock.json,
// que Render borra en cada deploy, y la sincronización lo pisaba.
'use strict';
const test = require('node:test');
const assert = require('node:assert');

const RUTA = require.resolve('../services/stock');
const RUTA_PERSIST = require.resolve('../services/persist');
const CLAVE = 'stock-ajuste.json';

// Carga services/stock.js de cero (como al arrancar tras un deploy) con una
// base falsa en memoria y sin MercadoPago (sin ACCESS_TOKEN no hay red).
function arrancar(base) {
  delete process.env.ACCESS_TOKEN;
  delete require.cache[RUTA];
  const guardados = [];
  const original = require.cache[RUTA_PERSIST];
  require.cache[RUTA_PERSIST] = {
    id: RUTA_PERSIST, filename: RUTA_PERSIST, loaded: true,
    exports: {
      load: async (k, f) => (k in base ? JSON.parse(JSON.stringify(base[k])) : f),
      save: async (k, d) => { base[k] = JSON.parse(JSON.stringify(d)); guardados.push(k); }
    }
  };
  try { return { stock: require(RUTA), guardados }; }
  finally { if (original) require.cache[RUTA_PERSIST] = original; else delete require.cache[RUTA_PERSIST]; }
}

test('fijarStock guarda el ajuste con su fecha y lo devuelve', async () => {
  const base = {};
  const { stock } = arrancar(base);
  await stock._sincronizar();
  assert.strictEqual(await stock.fijarStock(20), 20);
  assert.strictEqual(stock.getStock(), 20);
  assert.strictEqual(base[CLAVE].unidades, 20);
  assert.strictEqual(base[CLAVE].local, 0);
  assert.ok(!isNaN(Date.parse(base[CLAVE].desde)));
});

test('tras un deploy el stock vuelve desde la base, descontando las ventas Flow/Webpay', async () => {
  const base = { [CLAVE]: { unidades: 20, desde: new Date(Date.now() - 3600000).toISOString(), local: 0 } };
  let { stock } = arrancar(base);
  await stock._sincronizar();
  assert.strictEqual(stock.getStock(), 20);
  stock.decrementStock('flow-1', false);
  stock.decrementStock('flow-1', false); // repetido: no cuenta dos veces
  stock.decrementStock('mp-1', true);    // de MercadoPago: lo cuenta la sincronización, no el ajuste
  assert.strictEqual(stock.getStock(), 18);
  await new Promise(r => setImmediate(r));
  assert.strictEqual(base[CLAVE].local, 1);
  // "Deploy": se pierde la memoria y el archivo, la base queda
  ({ stock } = arrancar(base));
  await stock._sincronizar();
  assert.strictEqual(stock.getStock(), 19, 'unidades del ajuste − la venta Flow guardada');
});

test('el endpoint de siempre (setStock) también queda guardado', async () => {
  const base = {};
  const { stock } = arrancar(base);
  await stock._sincronizar();
  stock.setStock(7);
  await stock.fijarStock(7);
  assert.strictEqual(base[CLAVE].unidades, 7);
});
