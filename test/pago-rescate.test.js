'use strict';
// Pedido #219 de la IA DEUS (6-dic-2026): por qué se cae cada pago, el rescate
// al volver sin pagar, «Abrir en Safari/Chrome» con el pedido lleno y el correo
// guardado apenas se escribe en el checkout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const motivos = require('../services/motivos-pago');
const correosCo = require('../services/correos-checkout');
const llevar = require('../services/llevar-pedido');

const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const SRV = leer('server.js');
const FLOW = leer('routes/flow.js');
const IDX = leer('index.html');
const ADM = leer('admin.html');

const UA_IG = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_1; es_CL)';
const UA_FB = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.66.81;]';
const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function memoria() {
  const datos = {};
  return {
    datos,
    load: async (f, def) => (f in datos ? JSON.parse(JSON.stringify(datos[f])) : def),
    save: async (f, v) => { datos[f] = JSON.parse(JSON.stringify(v)); }
  };
}

test('motivos: reconoce el navegador de Instagram, Facebook y TikTok, el aparato y el sistema', () => {
  assert.strictEqual(motivos.navegadorDe(UA_IG), 'instagram');
  assert.strictEqual(motivos.navegadorDe(UA_FB), 'facebook');
  assert.strictEqual(motivos.navegadorDe('Mozilla/5.0 (Linux; Android 13) musical_ly_2023 BytedanceWebview'), 'tiktok');
  assert.strictEqual(motivos.navegadorDe(UA_PC), 'navegador');
  assert.strictEqual(motivos.aparatoDe(UA_IG), 'movil');
  assert.strictEqual(motivos.aparatoDe(UA_PC), 'pc');
  assert.strictEqual(motivos.sistemaDe(UA_IG), 'ios');
  assert.strictEqual(motivos.sistemaDe(UA_FB), 'android');
});

test('motivos: el estado solo avanza, «pagado» no cambia y el motivo de la pasarela queda', async () => {
  const m = memoria();
  let t = Date.parse('2026-12-06T15:00:00Z');
  const r = motivos.crearRegistro({ load: m.load, save: m.save, ahora: () => t });
  await r.inicio({ orden: 'deus-1', medio: 'webpay', ua: UA_IG, email: 'Ana@Correo.cl' });
  await r.inicio({ orden: 'deus-1', medio: 'webpay', ua: UA_IG }); // repetido: no duplica
  await r.resultado('deus-1', { estado: 'volvio' });
  await r.resultado('deus-1', { estado: 'rechazado', codigo: 105, motivo: 'Fondos insuficientes en la tarjeta 4111 1111 1111 1111 de ana@correo.cl', medioPasarela: 'Webpay' });
  await r.resultado('deus-1', { estado: 'volvio' }); // menor rango: no baja
  const [x] = await r.todos();
  assert.strictEqual(x.estado, 'rechazado');
  assert.strictEqual(x.codigo, '105');
  assert.strictEqual(x.medioPasarela, 'Webpay');
  assert.ok(!/@|4111/.test(x.motivo), 'sin correos ni números de tarjeta: ' + x.motivo);
  assert.strictEqual(x.navegador, 'instagram');
  assert.ok(/^[0-9a-f]{12}$/.test(x.persona), 'huella del correo, no el correo');
  assert.ok(!JSON.stringify(m.datos).includes('correo.cl'), 'el correo no se guarda');
  await r.inicio({ orden: 'mp-2-ab', medio: 'mercadopago', ua: UA_PC });
  await r.resultado('mp-2-ab', { estado: 'pagado' });
  await r.resultado('mp-2-ab', { estado: 'rechazado', motivo: 'tarde' });
  assert.strictEqual((await r.todos()).find(y => y.orden === 'mp-2-ab').estado, 'pagado');
  await r.resultado('no-existe', { estado: 'pagado' }); // sin intento: no inventa uno
  assert.strictEqual((await r.todos()).length, 2);
});

test('motivos: el resumen cuenta perdidos por medio y navegador, rescatados y deja fuera los en curso', async () => {
  const m = memoria();
  let t = Date.parse('2026-12-06T12:00:00Z');
  const r = motivos.crearRegistro({ load: m.load, save: m.save, ahora: () => t });
  // Ana: Webpay desde Instagram rechazado, después paga con Mercado Pago (rescatada).
  await r.inicio({ orden: 'deus-1', medio: 'webpay', ua: UA_IG, email: 'ana@x.cl' });
  await r.resultado('deus-1', { estado: 'rechazado', codigo: '1', motivo: 'Transacción rechazada' });
  t += 5 * 60000;
  await r.inicio({ orden: 'mp-1-aa', medio: 'mercadopago', ua: UA_IG, email: 'ana@x.cl' });
  await r.resultado('mp-1-aa', { estado: 'pagado' });
  // Beto: Webpay desde Facebook, nunca volvió.
  await r.inicio({ orden: 'deus-2', medio: 'webpay', ua: UA_FB, email: 'beto@x.cl' });
  // Caro: PC, Mercado Pago sin saldo.
  await r.inicio({ orden: 'mp-2-bb', medio: 'mercadopago', ua: UA_PC, email: 'caro@x.cl' });
  await r.resultado('mp-2-bb', { estado: 'rechazado', codigo: 'cc_rejected_insufficient_amount', motivo: motivos.motivoMP('cc_rejected_insufficient_amount') });
  // Dani: volvió con «atrás».
  await r.inicio({ orden: 'deus-3', medio: 'webpay', ua: UA_IG, email: 'dani@x.cl' });
  await r.resultado('deus-3', { estado: 'volvio' });
  t += 60 * 60000;
  // Uno recién salido: en curso, no cuenta.
  await r.inicio({ orden: 'deus-4', medio: 'webpay', ua: UA_IG, email: 'eli@x.cl' });
  t += 5 * 60000;
  const s = await r.resumen({ dias: 7 });
  assert.strictEqual(s.llegaron, 5);
  assert.strictEqual(s.pagaron, 1);
  assert.strictEqual(s.perdidos, 4);
  assert.strictEqual(s.pctPerdidos, 80);
  assert.strictEqual(s.enCurso, 1);
  assert.deepStrictEqual(s.comoSeCayeron, { rechazado: 2, anulado: 0, volvio: 1, pendiente: 0, sinRespuesta: 1 });
  assert.deepStrictEqual(s.porMedio.webpay, { llegaron: 3, pagaron: 0, perdidos: 3, pctPerdidos: 100 });
  assert.deepStrictEqual(s.porMedio.mercadopago, { llegaron: 2, pagaron: 1, perdidos: 1, pctPerdidos: 50 });
  assert.strictEqual(s.porNavegador.instagram.llegaron, 3);
  assert.strictEqual(s.porNavegador.facebook.perdidos, 1);
  assert.strictEqual(s.porAparato.pc.llegaron, 1);
  assert.deepStrictEqual(s.personas, { pagaron: 1, sinPagar: 3, rescatadas: 1 });
  assert.ok(s.motivos.some(x => x.motivo === 'Sin saldo o cupo suficiente' && x.medio === 'mercadopago'));
  assert.ok(s.motivos.some(x => x.motivo === 'Transacción rechazada' && x.medio === 'webpay'));
  const txt = JSON.stringify(s);
  assert.ok(!/deus-\d|mp-\d|"persona"/.test(txt), 'el resumen no lleva órdenes ni huellas');
  // Una semana después, ya no entran.
  t += 8 * 86400000;
  assert.strictEqual((await r.resumen({ dias: 7 })).llegaron, 0);
});

test('motivos: estados de Flow y Mercado Pago en palabras', () => {
  assert.strictEqual(motivos.estadoFlow(2), 'pagado');
  assert.strictEqual(motivos.estadoFlow(3), 'rechazado');
  assert.strictEqual(motivos.estadoFlow(4), 'anulado');
  assert.strictEqual(motivos.estadoFlow(1, 'volvio'), 'volvio');
  assert.strictEqual(motivos.estadoFlow(1), 'pendiente');
  assert.strictEqual(motivos.estadoFlow(9), null);
  assert.strictEqual(motivos.estadoMP('approved'), 'pagado');
  assert.strictEqual(motivos.estadoMP('rejected'), 'rechazado');
  assert.strictEqual(motivos.estadoMP('cancelled'), 'anulado');
  assert.strictEqual(motivos.estadoMP('in_process'), 'pendiente');
  assert.strictEqual(motivos.motivoMP('cc_rejected_high_risk'), 'Rechazado por prevención de fraude');
  assert.strictEqual(motivos.motivoMP('algo_nuevo_raro'), 'algo nuevo raro');
});

test('correos del checkout: uno por correo, con el nombre, y cuántos compraron', async () => {
  const m = memoria();
  let t = Date.parse('2026-12-06T12:00:00Z');
  const r = correosCo.crearRegistro({ load: m.load, save: m.save, ahora: () => t });
  assert.strictEqual(await r.anotar({ email: 'no-es-correo' }), false);
  await r.anotar({ email: ' Ana@Gmail.com ' });
  t += 60000;
  await r.anotar({ email: 'ana@gmail.com', nombre: '  Ana   Pérez ' });
  await r.anotar({ email: 'beto@hotmail.com', nombre: 'Beto' });
  const l = await r.todos();
  assert.strictEqual(l.length, 2);
  const ana = l.find(x => x.email === 'ana@gmail.com');
  assert.strictEqual(ana.nombre, 'Ana Pérez');
  assert.strictEqual(ana.veces, 2);
  const s = await r.resumen({ dias: 7, compradores: ['BETO@hotmail.com'] });
  assert.strictEqual(s.dejaron, 2);
  assert.strictEqual(s.compraron, 1);
  assert.strictEqual(s.sinComprar, 1);
  assert.deepStrictEqual(s.ultimosSinComprar.map(x => x.email), ['ana@gmail.com']);
  assert.deepStrictEqual((await r.resumen({ dias: 7, lista: 0 })).ultimosSinComprar, [], 'lista 0 = sin correos');
});

test('llevar el pedido a Safari/Chrome: solo lo necesario, 2 horas y 5 lecturas', () => {
  let t = 1000;
  const a = llevar.crearAlmacen({ ahora: () => t });
  const id = a.crear({ customerName: 'Ana', customerEmail: 'ana@gmail.com', cantidad: 99, colores: ['negra', 'gris'], fbp: 'x', clientIp: '1.2.3.4', shippingAddress: { region: 'RM', commune: 'Ñuñoa', address: 'Calle 1', extra: 'no' }, rescate: { medio: 'webpay', estado: 'rechazado' } });
  assert.match(id, /^[A-Za-z0-9_-]{16}$/);
  const d = a.leer(id);
  assert.strictEqual(d.customerName, 'Ana');
  assert.strictEqual(d.cantidad, 10, 'cantidad con tope');
  assert.deepStrictEqual(d.shippingAddress, { region: 'RM', commune: 'Ñuñoa', address: 'Calle 1' });
  assert.deepStrictEqual(d.rescate, { medio: 'webpay', estado: 'rechazado' });
  assert.ok(!('fbp' in d) && !('clientIp' in d), 'nada que no haga falta');
  for (let i = 0; i < 4; i++) assert.ok(a.leer(id));
  assert.strictEqual(a.leer(id), null, 'a la sexta lectura ya no está');
  const id2 = a.crear({ customerName: 'Beto' });
  t += llevar.TTL_MS + 1;
  assert.strictEqual(a.leer(id2), null, 'vencido');
  assert.strictEqual(a.leer('../../etc/passwd'), null);
});

test('Flow: anota el intento, pide el motivo (getStatusExtended) y sin pagar vuelve al checkout', () => {
  assert.match(FLOW, /require\('\.\.\/services\/motivos-pago'\)/);
  assert.match(FLOW, /motivos_\.inicio\(\{ orden: commerceOrder, medio: 'webpay', ua: req\.headers\['user-agent'\], email: correoCliente, telefono: customerPhone, primero: req\.body\.medioPrimero, solo: req\.body\.medioSolo === true \}\)/);
  assert.match(FLOW, /res\.json\(\{ url: [^}]*orden: commerceOrder \}\)/);
  assert.match(FLOW, /\/payment\/getStatusExtended/);
  assert.match(FLOW, /lastError/);
  assert.match(FLOW, /res\.redirect\('\/\?pago=no&medio=webpay&estado=' \+ encodeURIComponent\(estado\)\)/);
  // El pagado sigue yendo a success.html y queda anotado.
  const ret = FLOW.slice(FLOW.indexOf('async function retorno'));
  assert.ok(ret.indexOf("motivos_.resultado(r.body.commerceOrder, { estado: 'pagado' })") < ret.indexOf('/success.html'));
  assert.match(FLOW, /anotarMotivoFlow\(token, 'pendiente'\)/, 'también desde el webhook');
});

test('Mercado Pago: el intento viaja en la metadata, el webhook anota el motivo y sin pagar vuelve al checkout', () => {
  assert.match(SRV, /intento_pago: intentoMp/);
  assert.match(SRV, /failure: `\$\{baseUrl\}\/\?pago=no&medio=mercadopago`/);
  assert.match(SRV, /motivos_\.inicio\(\{ orden: intentoMp, medio: 'mercadopago'/);
  assert.match(SRV, /init_point: result\.init_point, orden: intentoMp/);
  assert.match(SRV, /info\.metadata && info\.metadata\.intento_pago/);
  assert.match(SRV, /motivos_\.motivoMP\(info\.status_detail\)/);
});

test('rutas nuevas del checkout: correo, llevar el pedido y volvió sin pagar', () => {
  for (const r of ["app.post('/checkout/correo'", "app.post('/checkout/llevar'", "app.get('/checkout/llevar/:id'", "app.post('/pago/volvio'"]) {
    assert.ok(SRV.includes(r), r);
  }
  const correo = SRV.slice(SRV.indexOf("app.post('/checkout/correo'"), SRV.indexOf("app.post('/checkout/correo'") + 500);
  assert.match(correo, /limiteCorreoCheckout\.lleno/);
  assert.match(correo, /correo_\.esUsable/);
  const volvio = SRV.slice(SRV.indexOf("app.post('/pago/volvio'"), SRV.indexOf("app.post('/pago/volvio'") + 400);
  assert.match(volvio, /deus-\\d\{10,16\}\|mp-/, 'solo órdenes con forma conocida');
  assert.match(SRV, /pagosPerdidos,\s*\n\s*correosCheckout,\n/, 'el panel los recibe en /admin/stats');
  const gi = leer('.gitignore');
  assert.match(gi, /^motivos-pago\.json$/m);
  assert.match(gi, /^correos-checkout\.json$/m);
});

test('tienda: marca la salida a pagar, avisa al volver y ofrece el otro medio en grande', () => {
  // La marca se deja justo antes de salir a cada pasarela.
  assert.match(IDX, /marcarSalidaPago\('webpay', data\.orden\);\s*\n\s*window\.location\.href = data\.url;/);
  assert.match(IDX, /marcarSalidaPago\('mercadopago', data\.orden\);\s*\n\s*window\.location\.href = data\.init_point;/);
  assert.ok(IDX.includes("'Tu pago no se completó y no se hizo ningún cargo.'"));
  assert.ok(IDX.includes("'Si no lo aprobaste en tu banco, no se hizo ningún cargo."), 'si solo volvió, se dice con cuidado');
  assert.match(IDX, /const OTRO_MEDIO = \{ webpay: 'mercadopago', mercadopago: 'webpay' \};/);
  assert.match(IDX, /const EN_APP = \/Instagram\|FBAN\|FBAV/);
  assert.match(IDX, /'x-safari-' \+ linkPedido/);
  assert.match(IDX, /'intent:\/\/' \+ linkPedido/);
  assert.match(IDX, /id="co-pagoresc" role="status" hidden/);
  assert.match(IDX, /window\.addEventListener\('pageshow', e => \{ if \(e && e\.persisted\) revisarVueltaPago\(\); \}\);/);
  // El correo se manda solo bien escrito y una vez por correo y nombre.
  assert.match(IDX, /fetch\(api\('\/checkout\/correo'\)/);
  assert.match(IDX, /tldImposible\(e\)\) return;/);
  // Al pagar (o quedar pendiente) se borra la marca.
  assert.match(leer('success.html'), /sessionStorage\.removeItem\('deus-pago-salio'\)/);
  assert.match(leer('pending.html'), /sessionStorage\.removeItem\('deus-pago-salio'\)/);
});

test('panel: pinta los pagos perdidos y los correos escapando lo que viene del servidor', () => {
  const ini = ADM.indexOf('var CO_MEDIO=');
  const fin = ADM.indexOf('box.innerHTML=h;', ini) + 'box.innerHTML=h;\n  }'.length;
  const codigo = ADM.slice(ini, fin);
  const box = { innerHTML: '' };
  const ctx = {
    document: { getElementById: id => (id === 'co-pagos' ? box : null) },
    esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    Date
  };
  vm.createContext(ctx);
  vm.runInContext(codigo + '\nthis.pintar = pintarPagosPerdidos;', ctx);
  ctx.pintar({
    llegaron: 10, pagaron: 6, perdidos: 4, pctPerdidos: 40, enCurso: 0,
    comoSeCayeron: { rechazado: 2, anulado: 0, volvio: 1, pendiente: 0, sinRespuesta: 1 },
    porMedio: { webpay: { llegaron: 7, pagaron: 4, perdidos: 3, pctPerdidos: 43 } },
    porNavegador: { instagram: { llegaron: 8, pagaron: 4, perdidos: 4, pctPerdidos: 50 } },
    porAparato: {}, motivos: [{ motivo: '<img src=x onerror=alert(1)>', medio: 'webpay', veces: 2 }],
    personas: { pagaron: 6, sinPagar: 3, rescatadas: 1 }
  }, { dejaron: 3, compraron: 1, sinComprar: 2, ultimosSinComprar: [{ email: 'a@b.cl<script>', nombre: 'Ana', fecha: new Date().toISOString() }] });
  assert.match(box.innerHTML, /4 perdidos \(40%\)/);
  assert.match(box.innerHTML, /1 rescatado</);
  assert.match(box.innerHTML, /Navegador de Instagram/);
  assert.ok(!box.innerHTML.includes('<img src=x') && !box.innerHTML.includes('<script>'), 'escapado');
  assert.match(box.innerHTML, /Ver los que no compraron \(1\)/);
  ctx.pintar({ llegaron: 0, midiendoDesde: '2026-12-06', enCurso: 2 }, null);
  assert.match(box.innerHTML, /Midiendo desde 2026-12-06/);
});

test('IA DEUS: recibe los pagos perdidos y los correos del checkout solo como cuentas', () => {
  const asistente = require('../services/asistente');
  const d = asistente.armarDatos({
    resumen: {}, pagosPerdidos: { llegaron: 3, perdidos: 1 },
    correosDelCheckout: { dias: 7, dejaron: 5, compraron: 2, sinComprar: 3 }
  });
  assert.deepStrictEqual(d.pagosPerdidos, { llegaron: 3, perdidos: 1 });
  assert.strictEqual(d.correosDelCheckout.dejaron, 5);
  // En el servidor, a la IA no le llega la lista con correos.
  const junta = SRV.slice(SRV.indexOf('const correosDelCheckout = correosCo'), SRV.indexOf('const correosDelCheckout = correosCo') + 300);
  assert.ok(!junta.includes('ultimosSinComprar'));
  assert.match(leer('services/asistente.js'), /«pagosPerdidos» \(desde el 6-dic-2026, tu pedido #219\)/);
});
