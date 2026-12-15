'use strict';
// Los envíos pagados en starken.cl se avisan solos (pedido del dueño, 15-dic-2026:
// «quiero que se haga en automático»): el script de Tampermonkey los manda al
// servidor al terminar el pago y cada comprador recibe su N° si calza con UN pedido.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const sp = require('../services/starken-pagados');
const aviso = require('../services/aviso-seguimiento');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test('filasDePagados: quedan de contado, con la fecha de hoy y sin repetidos ni basura', () => {
  const f = sp.filasDePagados([
    { of: '285256224', destinatario: '  Ana   Rojas ', comuna: 'Temuco' },
    { of: '285256224', destinatario: 'Ana Rojas' },
    { of: '12', destinatario: 'Corto' },
    { of: '285256070', destinatario: '12345' },
    { of: 'OF-285255976', destinatario: 'Beto Soto', rut: '11.111.111-1', telefono: '999' },
  ], '2026-12-15');
  assert.deepStrictEqual(f, [
    { of: '285256224', cliente: 'Ana Rojas', comuna: 'Temuco', emision: '2026-12-15', pago: 'contado' },
    { of: '285255976', cliente: 'Beto Soto', comuna: '', emision: '2026-12-15', pago: 'contado' },
  ]);
  assert.deepStrictEqual(sp.filasDePagados(null, '2026-12-15'), []);
});

test('un envío pagado que calza con un pedido sale solo, aunque antes se haya visto «por pagar»', async () => {
  const T = Date.parse('2026-12-15T15:00:00Z');
  const datos = {}, enviados = [];
  let filas = [{ of: '100', cliente: 'Viejo Envio', emision: '2026-12-10', pago: 'contado' }];
  const pedidos = [{ preference_id: 'a', created_at: '2026-12-14T12:00:00Z', status: 'paid', customer: { name: 'Ana Rojas', email: 'ana@prueba.cl' }, shipping: { carrier: 'Starken', address: { commune: 'Temuco' } } }];
  const s = aviso.crear({
    load: async (k, d) => (k in datos ? datos[k] : d), save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => T, filas: () => filas, pedidos: () => pedidos, ventas: () => [],
    enviar: async (p, f) => { enviados.push(f.of); return true; }, marcar: p => { p.status = 'enviado'; },
  });
  await s.revisar(); // base: el envío viejo
  filas = filas.concat({ of: '285256224', cliente: 'Ana Rojas', comuna: 'Temuco', emision: '2026-12-15', pago: 'por-pagar' });
  assert.strictEqual((await s.revisar()).enviados, 0, 'por pagar no se avisa');
  filas[1] = Object.assign({}, filas[1], sp.filasDePagados([{ of: '285256224', destinatario: 'Ana Rojas' }], '2026-12-15')[0], { comuna: 'Temuco' });
  const r = await s.revisar();
  assert.deepStrictEqual(r.ofs, ['285256224']);
  assert.deepStrictEqual(enviados, ['285256224']);
});

test('el servidor recibe los pagados con la clave del panel y lo muestra en las métricas de envíos', () => {
  const s = leer('server.js');
  assert.match(s, /app\.post\('\/admin\/starken\/pagados'[\s\S]{0,120}clavePanelOk\(req, res\)/);
  assert.match(s, /filasDePagados\(req\.body && req\.body\.envios/);
  assert.match(s, /avisoSeguimiento\.revisar\(\)/);
  assert.match(s, /pagadosEnStarken: await starkenPagados\.estado\(\)/);
});

test('el script de Tampermonkey: solo starken.cl y el panel, sin claves escritas y nunca los «pagar después»', () => {
  const u = leer('deus-starken.user.js');
  assert.match(u, /\/\/ ==UserScript==/);
  assert.match(u, /@match\s+https:\/\/www\.starken\.cl\/\*/);
  assert.match(u, /@match\s+https:\/\/deusbrand\.cl\/admin\*/);
  assert.match(u, /@connect\s+deusbrand\.cl/);
  assert.match(u, /@downloadURL\s+https:\/\/deusbrand\.cl\/deus-starken\.user\.js/);
  assert.match(u, /localStorage\.getItem\('deus-admin-key'\)/);
  assert.match(u, /!e\.despues/);
  assert.doesNotMatch(u, /\b(rut|telefono)\s*:/i, 'no manda RUT ni teléfonos');
  // Netlify no lo bloquea (solo bloquea carpetas de código y .json/.md/.yaml/.toml).
  assert.doesNotMatch(leer('netlify.toml'), /from = "\/\*\.js"/);
});
