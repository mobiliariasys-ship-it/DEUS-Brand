'use strict';
// Pedidos de Flow y Webpay que sobreviven a un reinicio del servidor.
//
// Bug real (4-dic-2026, 2:22): una venta por Mach (Flow) entró al panel sin
// cliente y sin correo de "Pago confirmado" con datos. El pedido (nombre,
// dirección, color) vivía solo en la memoria del servidor, y Render se había
// reiniciado un minuto antes al publicar un cambio. Estas pruebas cuidan que:
//  - el pedido quede en el almacén durable y se encuentre después de reiniciar;
//  - si igual no está, se use el pago empezado (nombre y correo) o el correo
//    que informa la pasarela, marcado como "faltan datos de envío";
//  - el correo al dueño lo diga primero y con el correo del cliente, y el del
//    cliente le pida su dirección;
//  - las dos rutas (Flow y Webpay) guarden al crear y busquen al confirmar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const pp = require('../services/pedidos-pasarela');

const RAIZ = path.join(__dirname, '..');
const DIA = 86400000;

function almacen(inicial = {}) {
  const datos = { ...inicial };
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const PEDIDO = {
  preference_id: 'deus-flow-1', created_at: '2026-12-04T05:15:00.000Z', product: 'DEUS Band', cantidad: 1,
  color: 'negra', customer: { name: 'Cliente Prueba', rut: '1-9', email: 'cliente@ejemplo.com', phone: '+56900000000' },
  shipping: { carrier: 'Starken', cost: 0, address: { region: 'RM', commune: 'Ñuñoa', address: 'Calle 123' } },
  total: 62091, status: 'pending', method: 'Flow'
};

test('el pedido guardado se encuentra después de un reinicio, y se marca pagado', async () => {
  const st = almacen();
  let t = Date.parse('2026-12-04T05:15:00Z');
  const r1 = pp.crearRegistro({ load: st.load, save: st.save, ahora: () => t });
  await r1.guardar('flow', 'ORD-1', PEDIDO);
  // "Reinicio": un registro nuevo sobre el mismo almacén, sin nada en memoria.
  const r2 = pp.crearRegistro({ load: st.load, save: st.save, ahora: () => t });
  const p = await r2.buscar('flow', 'ORD-1');
  assert.deepStrictEqual(p, PEDIDO);
  assert.strictEqual(await r2.buscar('webpay', 'ORD-1'), null, 'cada pasarela tiene sus órdenes');
  assert.strictEqual(await r2.buscar('flow', 'otra'), null);
  await r2.marcar('flow', 'ORD-1', 'paid');
  const r3 = pp.crearRegistro({ load: st.load, save: st.save, ahora: () => t });
  assert.strictEqual((await r3.buscar('flow', 'ORD-1')).status, 'paid');
  // Lo que devuelve es una copia: tocarla no cambia lo guardado.
  (await r3.buscar('flow', 'ORD-1')).customer.name = 'Otro';
  assert.strictEqual((await r3.buscar('flow', 'ORD-1')).customer.name, 'Cliente Prueba');
});

test('guarda los más nuevos: borra los de más de 10 días y no pasa del máximo', async () => {
  const st = almacen();
  let t = Date.parse('2026-11-01T12:00:00Z');
  const r = pp.crearRegistro({ load: st.load, save: st.save, ahora: () => t });
  await r.guardar('flow', 'VIEJO', PEDIDO);
  t += (pp.DIAS + 1) * DIA;
  await r.guardar('flow', 'NUEVO', PEDIDO);
  assert.deepStrictEqual((await r.todos()).map(x => x.orden), ['NUEVO']);
  for (let i = 0; i < pp.MAX + 5; i++) await r.guardar('webpay', 'W' + i, { total: i });
  const l = await r.todos();
  assert.strictEqual(l.length, pp.MAX);
  assert.strictEqual(l[l.length - 1].orden, 'W' + (pp.MAX + 4));
  // La misma orden guardada dos veces queda una sola vez, con lo último.
  await r.guardar('webpay', 'W' + (pp.MAX + 4), { total: 'otra vez' });
  assert.strictEqual((await r.todos()).filter(x => x.orden === 'W' + (pp.MAX + 4)).length, 1);
  assert.deepStrictEqual(await r.buscar('webpay', 'W' + (pp.MAX + 4)), { total: 'otra vez' });
});

test('un almacén que falla no traba el pago: guardar no lanza y buscar no revienta', async () => {
  const roto = { load: async () => { throw new Error('sin base'); }, save: async () => { throw new Error('sin base'); } };
  const r = pp.crearRegistro(roto);
  await r.guardar('flow', 'X', PEDIDO);
  // En este mismo proceso lo tiene igual (en memoria); tras un reinicio, null.
  assert.deepStrictEqual(await r.buscar('flow', 'X'), PEDIDO);
  assert.strictEqual(await pp.crearRegistro(roto).buscar('flow', 'X'), null);
});

test('recuperar: memoria → guardado → pago empezado → correo de la pasarela', async () => {
  const st = almacen();
  const reg = pp.crearRegistro({ load: st.load, save: st.save });
  const intentos = [{ fecha: '2026-12-04T05:15:00Z', email: 'empezo@ejemplo.com', nombre: 'Quien Empezó', pasarela: 'Flow', orden: 'ORD-INT' }];
  assert.deepStrictEqual(await pp.recuperar({ registro: reg, pasarela: 'flow', orden: 'ORD-1', memoria: PEDIDO }), { pedido: PEDIDO, origen: 'memoria' });
  await reg.guardar('flow', 'ORD-1', PEDIDO);
  const g = await pp.recuperar({ registro: reg, pasarela: 'flow', orden: 'ORD-1', intentos });
  assert.strictEqual(g.origen, 'guardado');
  assert.deepStrictEqual(g.pedido, PEDIDO);
  const i = await pp.recuperar({ registro: reg, pasarela: 'flow', orden: 'ORD-INT', intentos: async () => intentos, correoPasarela: 'flow@ejemplo.com' });
  assert.strictEqual(i.origen, 'intento');
  assert.deepStrictEqual(i.pedido.customer, { name: 'Quien Empezó', email: 'empezo@ejemplo.com' });
  assert.strictEqual(i.pedido.sinDatosEnvio, true);
  const f = await pp.recuperar({ registro: reg, pasarela: 'flow', orden: 'ORD-NADA', intentos, correoPasarela: 'pago@ejemplo.com' });
  assert.strictEqual(f.origen, 'pasarela');
  assert.deepStrictEqual(f.pedido.customer, { name: '', email: 'pago@ejemplo.com' });
  assert.strictEqual(f.pedido.sinDatosEnvio, true);
  assert.deepStrictEqual(await pp.recuperar({ registro: reg, pasarela: 'webpay', orden: 'ORD-NADA', intentos: async () => { throw new Error('x'); } }), { pedido: null, origen: null });
});

// ── Correos, sin red: se captura lo que iría a Resend ──
function capturarHttps(respuestas = {}) {
  const enviados = [];
  const orig = https.request;
  https.request = (opts, cb) => {
    const req = new EventEmitter();
    let cuerpo = '';
    req.setTimeout = () => req;
    req.destroy = () => {};
    req.write = c => { cuerpo += c; };
    req.end = () => {
      const host = opts.hostname || opts.host || '';
      let resp = '{}';
      if (host === 'api.resend.com') enviados.push(JSON.parse(cuerpo));
      else if (/flow\.cl$/.test(host)) resp = JSON.stringify(respuestas.flow ? respuestas.flow(opts.path) : {});
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setEncoding = () => {};
      setImmediate(() => { cb && cb(res); res.emit('data', resp); res.emit('end'); });
    };
    return req;
  };
  return { enviados, restaurar() { https.request = orig; } };
}
function conEntorno(vars) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; process.env[k] = vars[k]; }
  return () => { for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; } };
}

test('el correo al dueño avisa primero que faltan los datos de envío, con el correo del cliente', async () => {
  const { enviarPagoConfirmado, enviarConfirmacionCliente } = require('../services/email');
  const volver = conEntorno({ RESEND_API_KEY: 'test', MAIL_TO: 'despacho@ejemplo.com' });
  const cap = capturarHttps();
  try {
    await enviarPagoConfirmado({ id: 'ORD-1', transaction_amount: 62091, payer: { email: 'pago@ejemplo.com' } }, { customer: { name: '', email: 'pago@ejemplo.com' }, sinDatosEnvio: true });
    await enviarPagoConfirmado({ id: 'ORD-2', transaction_amount: 62091, payer: { email: 'pago@ejemplo.com' } }, null);
    await enviarPagoConfirmado({ id: 'ORD-3', transaction_amount: 62091 }, PEDIDO);
    await enviarConfirmacionCliente({ email: 'pago@ejemplo.com', name: '', monto: 62091, id: 'ORD-1', faltanDatos: true });
    await enviarConfirmacionCliente({ email: 'cliente@ejemplo.com', name: 'Cliente', monto: 62091, id: 'ORD-3', address: PEDIDO.shipping.address });
  } finally { cap.restaurar(); volver(); }
  const [sinDatos, sinPedido, normal, clienteSin, clienteNormal] = cap.enviados;
  assert.match(sinDatos.subject, /^⚠️ FALTAN DATOS DE ENVÍO · ✅ Pago confirmado DEUS Band/);
  assert.ok(sinDatos.html.indexOf('FALTAN LOS DATOS DE ENVÍO') < sinDatos.html.indexOf('PAGO CONFIRMADO'), 'el aviso va antes que todo');
  assert.match(sinDatos.html, /Escríbele a <b>pago@ejemplo\.com<\/b>/);
  assert.match(sinDatos.html, /PEDIR DATOS DE ENVÍO/);
  assert.match(sinPedido.subject, /^⚠️ FALTAN DATOS DE ENVÍO/);
  assert.match(sinPedido.html, /pago@ejemplo\.com/);
  assert.ok(!/FALTAN/.test(normal.subject) && !/FALTAN LOS DATOS/.test(normal.html), 'un pedido normal no lleva el aviso');
  assert.match(normal.html, /— DESPACHAR/);
  assert.match(clienteSin.html, /Para despacharte necesitamos confirmar tus datos/);
  assert.ok(!/necesitamos confirmar tus datos/.test(clienteNormal.html));
});

// ── La ruta de Flow de verdad, con un "reinicio" entre el Pagar y la confirmación ──
// Escribe en los archivos del modo archivo (sin DATABASE_URL), así que se
// respaldan y se reponen al terminar.
const ARCHIVOS = ['metrics-data.json', 'stock.json', pp.ARCHIVO, 'intentos-pago.json', 'meta-purchases.json'];
const respaldos = {};
test.before(() => { for (const f of ARCHIVOS) { try { respaldos[f] = fs.readFileSync(path.join(RAIZ, f)); } catch (e) { respaldos[f] = null; } } });
test.after(() => {
  for (const f of ARCHIVOS) {
    const ruta = path.join(RAIZ, f);
    if (respaldos[f] !== null) fs.writeFileSync(ruta, respaldos[f]);
    else { try { fs.unlinkSync(ruta); } catch (e) { /* no existía */ } }
  }
});

test('Flow confirma después de un reinicio: la venta lleva el nombre y el correo trae la dirección', async () => {
  const ORDEN = 'test-reinicio-' + Date.now();
  // Lo que /flow/crear deja guardado antes del reinicio.
  pp.registro().guardar('flow', ORDEN, { ...PEDIDO, preference_id: ORDEN });
  await pp.registro().todos();
  // Reinicio: la ruta y el registro se cargan de cero (memoria vacía).
  for (const m of ['../routes/flow', '../services/pedidos-pasarela']) delete require.cache[require.resolve(m)];
  const express = require('express');
  const metrics = require('../services/metrics');
  const volver = conEntorno({ RESEND_API_KEY: 'test', MAIL_TO: 'despacho@ejemplo.com', FLOW_API_KEY: 'k', FLOW_SECRET_KEY: 's' });
  const cap = capturarHttps({ flow: ruta => (/getStatus/.test(ruta) ? { status: 2, commerceOrder: ORDEN, amount: 62091, payer: 'pago@ejemplo.com' } : {}) });
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(require('../routes/flow'));
  const srv = http.createServer(app);
  try {
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: srv.address().port, path: '/flow/confirmacion', method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, res => { res.resume(); res.on('end', resolve); });
      req.on('error', reject);
      req.end('token=tok-prueba');
    });
    for (let i = 0; i < 100 && cap.enviados.length < 2; i++) await new Promise(r => setTimeout(r, 20));
  } finally { srv.close(); cap.restaurar(); volver(); }
  const venta = metrics.snapshot().ventas.ultimas.find(v => v.orden === ORDEN);
  assert.ok(venta, 'la venta quedó registrada');
  assert.strictEqual(venta.nombre, 'Cliente Prueba', 'con el nombre del pedido guardado, no "—"');
  const dueno = cap.enviados.find(c => /Pago confirmado/.test(c.subject));
  assert.ok(dueno, 'llega el correo de pago confirmado');
  assert.ok(!/FALTAN/.test(dueno.subject));
  assert.match(dueno.html, /Calle 123/);
  assert.match(dueno.html, /NEGRA/);
  assert.strictEqual((await require('../services/pedidos-pasarela').registro().buscar('flow', ORDEN)).status, 'paid');
});

test('las dos rutas guardan el pedido al crearlo y lo buscan al confirmar', () => {
  for (const [archivo, pasarela, mapa, orden] of [
    ['routes/flow.js', 'flow', 'pedidosFlow', 'st.commerceOrder'],
    ['routes/transbank.js', 'webpay', 'pedidosWebpay', 'result.buy_order']
  ]) {
    const src = fs.readFileSync(path.join(RAIZ, archivo), 'utf8');
    const crear = src.indexOf(`${mapa}.set(`);
    assert.ok(crear > 0 && src.indexOf(`pasarela_.guardar('${pasarela}',`) > crear, archivo + ': guarda el pedido en el almacén al crearlo');
    assert.ok(src.includes(`memoria: ${mapa}.get(${orden})`), archivo + ': busca primero en memoria');
    assert.ok(src.includes(`pasarela: '${pasarela}', orden: ${orden}`), archivo + ': y después en el almacén');
    assert.ok(src.includes(`pasarela_.marcar('${pasarela}', ${orden},`), archivo + ': marca el pago');
    assert.ok(src.includes('faltanDatos: !pedido || !!pedido.sinDatosEnvio'), archivo + ': al cliente le pide los datos si faltan');
    assert.ok(src.indexOf('pasarela_.recuperar(') < src.indexOf('registrarVenta('), archivo + ': recupera el pedido antes de registrar la venta');
  }
  assert.match(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'), /^pedidos-pasarela\.json$/m, 'datos de clientes: fuera del repositorio');
});
