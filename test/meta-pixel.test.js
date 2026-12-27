// Píxel de Meta que aprende «al 100» (pedido del dueño, 23-dic-2026): «vio el
// producto», el respaldo desde el servidor con el mismo id de evento, qué se
// compró y el mismo identificador de la persona en el navegador y el servidor.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const https = require('https');
const capi = require('../services/meta-capi');
const { limpiar } = require('../services/llevar-pedido');

const RAIZ = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const sha = v => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
const VID = 'a'.repeat(64), VID2 = 'b'.repeat(64);

// Corre en Node una función del script del píxel, tal como está en index.html.
function delNavegador(nombre) {
  const ini = HTML.indexOf('window.' + nombre + ' = function');
  assert.ok(ini > 0, nombre + ' no está en index.html');
  const fin = HTML.indexOf('\n};\n', ini);
  const ctx = { window: {}, crypto: crypto.webcrypto, TextEncoder, Uint8Array, Promise, Date, Math, Array, String };
  vm.runInNewContext(HTML.slice(ini, fin + 3), ctx);
  return ctx.window[nombre];
}

test('la compra le dice a Meta qué se llevó, cuántos y la orden', () => {
  const contenido = capi.contenidoDe({ cantidad: 3, colores: ['negra', 'negra', 'rosada'], tapones: true, correas: ['negras', 'grises'] });
  assert.deepStrictEqual(contenido.ids, ['negra', 'rosada', 'tapones', 'correas']);
  assert.deepStrictEqual(contenido.contents, [
    { id: 'negra', quantity: 2 }, { id: 'rosada', quantity: 1 }, { id: 'tapones', quantity: 1 }, { id: 'correas', quantity: 2 }
  ]);
  assert.strictEqual(contenido.n, 6);
  const e = capi.armarEvento('Purchase', { eventId: 'purchase-123', orden: '123', valor: 206970, contenido });
  assert.strictEqual(e.custom_data.order_id, '123');
  assert.strictEqual(e.custom_data.num_items, 6);
  assert.strictEqual(e.custom_data.content_type, 'product');
  assert.deepStrictEqual(e.custom_data.content_ids, ['negra', 'rosada', 'tapones', 'correas']);
});

test('lo que se compró sale igual del pedido de los tres medios de pago', () => {
  // Un color sin la lista por unidad (pedidos viejos), solo tapones, solo correas
  // (el regalo de tapones no cuenta como comprado) y un color que no existe.
  assert.deepStrictEqual(capi.contenidoDe({ cantidad: 2, color: 'gris' }).contents, [{ id: 'gris', quantity: 2 }]);
  assert.deepStrictEqual(capi.contenidoDe({ soloTapones: true, cantidad: 2 }).contents, [{ id: 'tapones', quantity: 2 }]);
  assert.deepStrictEqual(capi.contenidoDe({ soloCorreas: true, correas: 'negras,rosadas' }).contents, [{ id: 'correas', quantity: 2 }]);
  assert.deepStrictEqual(capi.contenidoDe({ cantidad: 1, colores: ['negra'], regaloTapones: true }).ids, ['negra']);
  assert.strictEqual(capi.contenidoDe({ cantidad: 1, colores: ['<script>'] }), null);
  assert.strictEqual(capi.contenidoDe(null), null);
  // Las tres rutas de la compra lo mandan, con el visitante.
  for (const [ruta, txt] of [['server.js', SERVER], ['routes/flow.js', fs.readFileSync(path.join(RAIZ, 'routes/flow.js'), 'utf8')],
    ['routes/transbank.js', fs.readFileSync(path.join(RAIZ, 'routes/transbank.js'), 'utf8')]]) {
    const i = txt.indexOf('metaCapi.enviarPurchase({');
    assert.ok(i > 0, ruta);
    const bloque = txt.slice(i, txt.indexOf('})', i));
    assert.match(bloque, /contenido: metaCapi\.contenidoDe\(pedido\)/, ruta + ': qué se compró');
    assert.match(bloque, /vid: /, ruta + ': el id del visitante');
    assert.match(txt.slice(txt.indexOf('metaCapi.enviarAddPaymentInfo({')), /^[\s\S]{0,900}contenido: metaCapi\.contenidoDe\(pedido\)/, ruta + ': también en el pago');
  }
});

test('la persona lleva el mismo identificador en el navegador y en el servidor', () => {
  const e = capi.armarEvento('Purchase', { eventId: 'purchase-1', valor: 1, rut: '12.345.678-K', vid: VID, vidOrigen: VID2, xid: sha('12345678k') });
  // El RUT cifrado igual que el píxel (sin puntos ni guion, en minúscula), sin repetirlo.
  assert.deepStrictEqual(e.user_data.external_id, [sha('12345678k'), VID, VID2]);
  // Lo que no tiene forma de cifrado no pasa.
  assert.strictEqual(capi.armarEvento('Lead', { eventId: 'lead-x', valor: null, vid: 'hola' }).user_data.external_id, undefined);
});

test('el teléfono va con el 56 de Chile, igual que en el navegador', () => {
  for (const [entra, sale] of [['9 1234 5678', '56912345678'], ['+56 9 1234 5678', '56912345678'], ['1234 5678', '56912345678'],
    ['22 123 4567', '56221234567'], ['0056912345678', '56912345678'], ['', '']]) {
    assert.strictEqual(capi.telefonoMeta(entra), sale, entra);
  }
  assert.deepStrictEqual(capi.armarEvento('Purchase', { eventId: 'p', valor: 1, phone: '9 1234 5678' }).user_data.ph, [sha('56912345678')]);
  assert.match(HTML, /if \(tel\.length === 9\) tel = '56' \+ tel;/, 'el navegador usa la misma regla');
});

test('la comuna y la región van con tilde y ñ, en el navegador y en el servidor', () => {
  const m = HTML.match(/const limpiar = s => \(s \|\| ''\)\.toLowerCase\(\)\.replace\(\/\[0-9\\s\(\)\.-\]\/g, ''\);/);
  assert.ok(m, 'el navegador ya no borra las tildes');
  assert.ok(!/normalize\('NFD'\)/.test(HTML.slice(HTML.indexOf('function actualizarPixelMatching'), HTML.indexOf('function direccionActual'))));
  const limpiarNav = vm.runInNewContext('(' + m[0].replace(/^const limpiar = /, '').replace(/;$/, '') + ')');
  for (const [c, esperado] of [['Ñuñoa', 'ñuñoa'], ['Puente Alto', 'puentealto'], ['Región de Valparaíso', 'regióndevalparaíso']]) {
    assert.strictEqual(limpiarNav(c), esperado, c);
    assert.deepStrictEqual(capi.armarEvento('Purchase', { eventId: 'p', valor: 1, comuna: c }).user_data.ct, [sha(esperado)], c);
  }
});

test('el correo cifrado en el navegador es el mismo que cifra el servidor', async () => {
  const cifrar = delNavegador('deusSha256');
  assert.strictEqual(await cifrar(' Ana.Perez@Gmail.com '), sha('ana.perez@gmail.com'));
  assert.strictEqual(await cifrar(VID), VID, 'lo ya cifrado no se vuelve a cifrar');
  assert.strictEqual(await cifrar(''), '');
});

test('los ids de evento del navegador tienen la forma que acepta el servidor', () => {
  const nuevoId = delNavegador('deusEventoId');
  const ids = new Set();
  for (const [ev, pre] of [['ViewContent', 'vc'], ['AddToCart', 'atc'], ['InitiateCheckout', 'ic']]) {
    for (let i = 0; i < 20; i++) {
      const id = nuevoId(pre);
      ids.add(id);
      assert.ok(capi.eventoDelNavegador({ ev, id, valor: 68990, ids: ['negra'] }), id);
    }
  }
  assert.strictEqual(ids.size, 60, 'cada evento con su id');
});

test('la ruta pública del píxel solo deja pasar eventos de la tienda', () => {
  const id = 'atc-mjhkq3x9-0123456789abcdef';
  const bueno = {
    ev: 'AddToCart', id, valor: 137980, ids: ['negra', 'otra'], contents: [{ id: 'negra', quantity: 2, item_price: 68990 }, { id: 'x', quantity: 9 }],
    em: sha('a@b.cl'), ph: 'no-es-hash', xid: '', vid: VID, fbp: 'fb.1.1765000000000.1234567890', fbc: 'basura', url: 'https://deusbrand.cl/?utm=1'
  };
  const d = capi.eventoDelNavegador(bueno, { ip: '200.1.2.3', ua: 'Mozilla' });
  assert.deepStrictEqual(d.contenido, { ids: ['negra'], contents: [{ id: 'negra', quantity: 2, item_price: 68990 }], n: 2 });
  assert.strictEqual(d.emHash, sha('a@b.cl'));
  assert.strictEqual(d.phHash, '');
  assert.strictEqual(d.fbc, '', 'la cookie del clic solo con el formato de Meta');
  assert.strictEqual(d.clientIp, '200.1.2.3');
  const e = capi.armarEvento(d.ev, d);
  assert.strictEqual(e.event_id, id);
  assert.strictEqual(e.event_source_url, 'https://deusbrand.cl/?utm=1');
  assert.deepStrictEqual(e.user_data.em, [sha('a@b.cl')]);
  assert.deepStrictEqual(e.user_data.external_id, [VID]);
  // Lo que no es de la tienda no pasa.
  for (const malo of [
    { ev: 'Purchase' },                                   // la compra la manda solo el servidor
    { ev: 'ViewContent' },                                // id de carrito en otro evento
    { id: 'atc-x-1' }, { id: id + '0' }, { valor: -1 }, { valor: 'mucho' }, { valor: 9e9 },
    { esOwner: true }                                     // el dueño no cuenta
  ]) assert.strictEqual(capi.eventoDelNavegador(Object.assign({}, bueno, malo)), null, JSON.stringify(malo));
  assert.strictEqual(capi.eventoDelNavegador(null), null);
  assert.strictEqual(capi.eventoDelNavegador(Object.assign({}, bueno, { url: 'https://otro.com/' })).sourceUrl, '');
  // Una IP que el servidor no supo no viaja (Meta rechazaría el evento).
  assert.strictEqual(capi.armarEvento('Lead', { eventId: 'lead-1', valor: null, clientIp: 'desconocida' }).user_data.client_ip_address, undefined);
});

test('el respaldo del servidor manda cada evento una sola vez, y el Lead con el id del píxel', async () => {
  const enviados = [];
  const original = https.request;
  const token = process.env.META_CAPI_TOKEN;
  process.env.META_CAPI_TOKEN = 'prueba';
  https.request = (opts, cb) => {
    const req = new (require('events'))();
    let cuerpo = '';
    req.write = b => { cuerpo += b; };
    req.setTimeout = () => {};
    req.destroy = () => {};
    req.end = () => {
      enviados.push(JSON.parse(cuerpo).data[0]);
      const res = new (require('events'))();
      res.statusCode = 200;
      cb(res);
      res.emit('data', '{}');
      res.emit('end');
    };
    return req;
  };
  try {
    const d = capi.eventoDelNavegador({ ev: 'ViewContent', id: 'vc-mjhkq3x9-00000000000000aa', valor: 68990, ids: ['gris'] }, { ip: '1.2.3.4' });
    assert.strictEqual(await capi.enviarDelNavegador(d), true);
    assert.strictEqual(await capi.enviarDelNavegador(d), false, 'el reintento del navegador no duplica');
    assert.strictEqual(enviados.length, 1);
    assert.strictEqual(enviados[0].event_name, 'ViewContent');
    assert.deepStrictEqual(enviados[0].custom_data.content_ids, ['gris']);

    assert.strictEqual(await capi.enviarLead({ codigo: 'DEUS-AB12', email: 'Ana@Gmail.com', fbp: 'fb.1.1765000000000.1234567890', fbc: 'malo', vid: VID }), true);
    const lead = enviados[1];
    assert.strictEqual(lead.event_name, 'Lead');
    assert.strictEqual(lead.event_id, 'lead-DEUS-AB12', 'el mismo id que usa el píxel de la ruleta');
    assert.deepStrictEqual(lead.user_data.em, [sha('ana@gmail.com')]);
    assert.strictEqual(lead.user_data.fbc, undefined);
    assert.strictEqual(lead.custom_data.value, undefined, 'el correo no tiene monto');
    assert.strictEqual(lead.custom_data.content_name, 'Ruleta');
    assert.strictEqual(await capi.enviarLead({}), false);
  } finally {
    https.request = original;
    if (token === undefined) delete process.env.META_CAPI_TOKEN; else process.env.META_CAPI_TOKEN = token;
  }
});

test('el servidor recibe los eventos del navegador y manda el Lead de la ruleta', () => {
  const ruta = SERVER.slice(SERVER.indexOf("app.post('/track/meta'"));
  assert.match(ruta, /^app\.post\('\/track\/meta', \(req, res\) => \{\n  res\.sendStatus\(204\);[\s\S]{0,300}metaNavegadorIp\.lleno\(ip\)[\s\S]{0,300}metaCapi\.eventoDelNavegador\(req\.body/);
  const giro = SERVER.slice(SERVER.indexOf("app.post('/ruleta/girar'"));
  assert.match(giro, /^[\s\S]{0,3000}if \(!r\.yaGiro && r\.publico && r\.publico\.codigo && !\(req\.body && req\.body\.esOwner\)\) \{\n\s+metaCapi\.enviarLead\(/);
});

test('la página manda «vio el producto» y los demás eventos con el mismo id al píxel y al servidor', () => {
  // «Vio el producto»: 3 segundos en la página y el precio a la vista, una vez por color.
  const vc = HTML.slice(HTML.indexOf('window.deusVioProducto = (function'));
  assert.match(vc, /^[\s\S]{0,700}if \(!tiempo \|\| !precio \|\| window\.deusEsDueno\(\)\) return;/);
  assert.match(vc, /fbq\('track', 'ViewContent', datos, \{ eventID: id \}\);\n\s+window\.deusMetaServidor\('ViewContent', id, datos\);/);
  assert.match(vc, /setTimeout\(function \(\) \{ tiempo = true; disparar\(\); \}, 3000\);/);
  assert.match(vc, /document\.querySelector\('\.price-block'\)/);
  assert.match(HTML, /updateStockUI\(\);\n  \/\/ Si ya vio el precio[^\n]*\n  if \(window\.deusVioProducto\) window\.deusVioProducto\(\);\n\}/, 'al cambiar de color');
  // Carrito e inicio de pago: con id de evento y qué se lleva.
  assert.match(HTML, /const eventoId = window\.deusEventoId\('atc'\);\n\s+if \(window\.deusMetaServidor\) window\.deusMetaServidor\('AddToCart', eventoId, datos\);\n\s+if \(!window\.fbq\) return;\n\s+fbq\('track', 'AddToCart', datos, \{ eventID: eventoId \}\);/);
  assert.match(HTML, /fbq\('track', 'InitiateCheckout', datosIC, \{ eventID: idIC \}\);\n\s+if \(window\.deusMetaServidor\) window\.deusMetaServidor\('InitiateCheckout', idIC, datosIC\);/);
  assert.match(HTML, /const datosIC = \{ value: pxValor \* pxCant, currency: 'CLP', content_name: pxNombre, content_ids: \[pxId\], content_type: 'product',/);
  // El respaldo no corre para el dueño y nunca manda el correo en claro.
  const srv = HTML.slice(HTML.indexOf('window.deusMetaServidor = function'));
  assert.match(srv, /^[\s\S]{0,120}if \(!id \|\| window\.deusEsDueno\(\)\) return;/);
  assert.match(srv, /em: h\[0\], ph: h\[1\], xid: h\[2\], vid: window\.deusVisitante/);
  assert.match(srv, /'\/track\/meta'/);
});

test('el pedido y el giro llevan el id del visitante y las cookies del anuncio', () => {
  assert.match(HTML, /apiEventId: apiEventId,[\s\S]{0,400}vid: window\.deusVisitante \|\| '',\n\s+vidOrigen: /);
  const datos = /function datosGiro\(correo, extra\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.match(datos, /fbp: window\.deusCookie \? window\.deusCookie\('_fbp'\) : '', fbc: /);
  assert.ok(HTML.includes("fetch(base + '/ruleta/girar', datosGiro(correo, { boleto: guardando ? gano.boleto : undefined }))"), 'el giro los lleva');
  assert.match(datos, /\n\s+vid: window\.deusVisitante \|\| '', esOwner: /);
  // «Abrir en Safari»: el visitante del navegador de Instagram, solo con forma de id.
  assert.strictEqual(limpiar({ vid: VID }).vid, VID);
  for (const malo of ['', 'x', VID.toUpperCase(), VID + 'a', '<script>']) assert.strictEqual(limpiar({ vid: malo }).vid, '', malo);
  assert.match(HTML, /sessionStorage\.setItem\('deus-vid-origen', d\.vid\)/);
});
