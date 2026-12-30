'use strict';
// Correas extra: desde el 27-oct-2026 son el upsell del checkout en vez de los
// tapones (decisión del dueño). Dos pares de $18.990 cada uno — silicona negra
// + nylon negro, o silicona negra + nylon gris — y se puede llevar uno o los
// dos. El navegador solo manda las claves; lo que se cobra lo calcula
// services/precio.js y las tres pasarelas lo usan igual. El correo de despacho
// tiene que decir qué par incluir en el paquete.
//
// 3-nov-2026: el recuadro de correas extra se sacó del checkout (pedido del
// dueño: confundía). 16-dic-2026: vuelven en su propia pestaña, desde el menú
// ☰ del encabezado; el checkout solo las muestra con «Quitar».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const { calcularMonto, nombreProducto, normalizarCorreas, CORREAS_PRICE, precioBanda } = require('../services/precio');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const HTML = leer('index.html');

test('cada par de correas suma $18.990 y solo se cobran pares conocidos', () => {
  const banda = precioBanda();
  assert.strictEqual(CORREAS_PRICE, 18990);
  assert.strictEqual(calcularMonto({ cantidad: 1 }).total, banda);
  assert.strictEqual(calcularMonto({ cantidad: 1, correas: ['negras'] }).total, banda + 18990);
  assert.strictEqual(calcularMonto({ cantidad: 1, correas: ['grises', 'negras'] }).total, banda + 2 * 18990);
  // Repetidos y claves inventadas no suman: no se puede cobrar (ni regalar) de más.
  assert.deepStrictEqual(calcularMonto({ cantidad: 2, correas: ['negras', 'negras', 'rosadas'] }).correas, ['negras']);
  assert.strictEqual(calcularMonto({ cantidad: 2, correas: ['negras', 'negras', 'rosadas'] }).total, 2 * banda + 18990);
  // Las correas son de la banda: en una compra de solo tapones no van.
  assert.deepStrictEqual(calcularMonto({ cantidad: 1, correas: ['negras'], soloTapones: true }).correas, []);
  // La metadata de Mercado Pago las devuelve como texto.
  assert.deepStrictEqual(normalizarCorreas('grises,negras'), ['negras', 'grises']);
  assert.deepStrictEqual(normalizarCorreas(undefined), []);
});

test('el pedido dice qué correas lleva', () => {
  assert.strictEqual(nombreProducto({ qty: 1 }), 'DEUS Band');
  assert.strictEqual(nombreProducto({ qty: 2, correas: ['grises'] }), 'DEUS Band x2 + Correas extra grises');
  assert.strictEqual(nombreProducto({ qty: 1, correas: ['negras', 'grises'] }), 'DEUS Band + Correas extra negras + Correas extra grises');
  assert.strictEqual(nombreProducto({ qty: 1, soloTapones: true, correas: ['negras'] }), 'Tapones de oído DEUS');
});

test('las tres pasarelas cobran con las correas que mandó el checkout', () => {
  for (const archivo of [['server.js'], ['routes', 'flow.js'], ['routes', 'transbank.js']]) {
    const src = leer(...archivo);
    const nombre = archivo.join('/');
    assert.match(src, /cantidad, tapones, correas, soloTapones, [^}]*\} = req\.body/, nombre + ': no lee las correas del pedido');
    // El cobro y el aviso de pago fallido: los dos con las correas y con el
    // premio de la ruleta (si no, el aviso de venta rescatable sale con otro monto).
    assert.strictEqual((src.match(/calcularMonto\(\{ cantidad, tapones, correas, soloTapones, soloCorreas, shippingCost, premio \}\)/g) || []).length, 2, nombre + ': algún calcularMonto quedó sin correas o sin el premio');
    assert.match(src, /correas: m\.correas/, nombre + ': el pedido guardado no anota las correas');
  }
  // Mercado Pago confirma por webhook: las correas tienen que viajar en la metadata.
  assert.match(leer('server.js'), /correas: m\.correas\.join\(','\)/);
});

test('el checkout no tiene el recuadro de correas: se agregan en la pestaña del menú ☰', () => {
  // 3-nov-2026: el recuadro del checkout se sacó (confundía) y sigue fuera.
  assert.ok(!HTML.includes('id="upsell-correas"'), 'volvió el recuadro de correas extra al checkout');
  assert.strictEqual((HTML.match(/class="upsell-card\b/g) || []).length, 0, 'quedó un recuadro de upsell en el checkout');
  assert.ok(!/onclick="(toggleCorreas|elegirColorCorreas|abrirCuadroCorreas|verFotosCorreas)\(/.test(HTML), 'quedó un botón del recuadro viejo');
  assert.match(HTML, /correaColor = 'negras';\s*correaAgregada = false;/, 'al abrir el checkout el recuadro viejo parte sin agregar');
  assert.strictEqual((HTML.match(/correaAgregada = (?!false)/g) || []).length, 1, 'solo toggleCorreas puede tocar el recuadro viejo');
  // 16-dic-2026: la pestaña «Correas» del menú ☰ las agrega. Lo que va al pago
  // son esos pares (sin repetir), y el checkout los muestra con «Quitar».
  assert.match(HTML, /function listaCorreas\(\) \{\s*const l = correasMenu\.slice\(\);/);
  assert.match(HTML, /return \['negras', 'grises'\]\.filter\(k => l\.indexOf\(k\) >= 0\);/);
  assert.match(HTML, /correas: checkoutTapones \? \[\] : listaCorreas\(\),/);
  assert.ok(HTML.includes('<div class="co-correas" id="co-correas" hidden></div>'), 'el checkout tiene que mostrar las correas que se cobran');
  assert.match(HTML, /function actualizarTotalCheckout\(\) \{\s*pintarCorreasCheckout\(\);/, 'la fila de correas se repinta con el total');
  assert.ok(HTML.includes(`onclick="ponerCorreaMenu(\\'' + k + '\\', false)">Quitar</button>`), 'cada par del checkout se puede quitar');
  assert.match(HTML, /const l = checkoutTapones \? \[\] : listaCorreas\(\);/, 'en solo tapones no se muestran correas');
  // Al volver de la pasarela o abrir el link en Safari/Chrome, vuelven.
  assert.match(HTML, /if \(!solo && Array\.isArray\(p\.correas\)\) \{\s*correasMenu = /);
  assert.match(HTML, new RegExp('const CORREAS_PRICE = ' + CORREAS_PRICE + ';'), 'el checkout tiene que sumar lo mismo que cobra el backend');
  assert.ok(!HTML.includes('id="upsell-card"'), 'quedó la tarjeta de tapones en el checkout');
  assert.ok(!/toggleUpsell|upsellTapones|UPSELL_PRICE/.test(HTML), 'quedó código del upsell de tapones');
});

test('menú ☰ con solo Correas y Sigue tu envío', () => {
  const nav = HTML.slice(HTML.indexOf('<nav class="mn-cajon"'), HTML.indexOf('</nav>', HTML.indexOf('<nav class="mn-cajon"')));
  const items = nav.split(/class="mn-l[ "]/).slice(1).map(x => x.replace(/<[^>]+>/g, ' '));
  assert.strictEqual(items.length, 2, 'el dueño pidió solo 2 accesos (sacó «Escríbenos»)');
  assert.ok(/Correas/.test(items[0]) && /Sigue tu envío/.test(items[1]), items.join(' | '));
  assert.ok(!nav.includes('Escríbenos'), 'el dueño sacó «Escríbenos» del menú');
  assert.ok(HTML.includes('onclick="abrirMenuDeus()" aria-label="Abrir menú"'), 'falta el botón ☰ del encabezado');
  // La pestaña se arma al abrirla (no baja fotos de más) y #correas la abre.
  assert.ok(HTML.includes('<section class="crr-pag" id="crr-pag" role="dialog" aria-modal="true" aria-label="Correas DEUS" hidden></section>'));
  assert.match(HTML, /history\.pushState\(\{ deusCorreas: 1 \}, '', '#correas'\)/);
  assert.match(HTML, /if \(location\.hash === '#correas'\) mostrar\(\);/);
  // Sigue tu envío abre el chat de la IA DEUS, que busca el envío.
  assert.match(HTML, /window\.seguirMiEnvio = function\(\)\{[\s\S]*?abrirChat\(\);/);
  // Los eventos calzan con lo que acepta el servidor.
  const { readFileSync } = fs;
  const EV = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;
  for (const e of ['accion:menu', 'accion:menu-envio', 'accion:correas', 'accion:correas-agregar', 'accion:correas-pagar', 'accion:correas-solas']) {
    assert.ok(EV.test(e), e); assert.ok(HTML.includes("'" + e + "'"), e);
  }
  assert.ok(readFileSync(path.join(__dirname, '..', 'services', 'metrics.js'), 'utf8').includes(String(EV)));
});

test('el checkout muestra el precio completo, no "$22.990 x 3 cuotas"', () => {
  // Igual que la página (un precio grande y las cuotas en una línea aparte):
  // la cuota como número grande se leía como el precio de la banda.
  assert.ok(!HTML.includes('x 3 cuotas</small>'), 'la línea de la banda volvió a mostrar la cuota como precio');
  // Sin premio, el precio completo de la banda; con un premio de descuento de
  // la ruleta, el precio completo tachado y al lado el que se paga.
  assert.ok(HTML.includes(': `<span class="co-price-now">${clp(bandTotal)}</span>`;'));
  assert.ok(HTML.includes('? `<s class="rlc-tachado">${clp(bandTotal)}</s> <span class="co-price-now">${clp(bandaConPremio)}</span>`'));
  // Bajo «Total a pagar», el plazo (pedido del dueño, 30-dic-2026: «en la parte de finalizar compra pone 1-2 días»).
  assert.ok(HTML.includes(`'<div class="pe-top"><div class="pe-k">Total a pagar<small class="pe-dias">🚚 1-2 días de envío</small></div><div class="pe-v">' + clp(total) + '</div></div>'`), 'el número grande de la tarjeta tiene que ser el total');
  // En una línea y sin agregar alto: los dos botones de pago se siguen viendo sin bajar en el checkout corto.
  assert.match(HTML, /\.pe-k \.pe-dias\{display:block;margin-top:1px;font-size:\.66rem;line-height:1\.2;[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis;\}/);
  assert.ok(HTML.includes(`o <span class="pe-cg">3 cuotas sin interés</span> de <b>' + clp(cuotaDe(total)) + '</b>`), 'las cuotas van como línea secundaria');
});

// Captura lo que se le mandaría a Resend, sin red (igual que en promo-tapones).
function capturarCorreos() {
  const enviados = [];
  const orig = https.request;
  const entorno = { k: process.env.RESEND_API_KEY, t: process.env.MAIL_TO };
  process.env.RESEND_API_KEY = 'test';
  process.env.MAIL_TO = 'despacho@ejemplo.com';
  https.request = (opts, cb) => {
    const req = new EventEmitter();
    let cuerpo = '';
    req.setTimeout = () => req;
    req.destroy = () => {};
    req.write = c => { cuerpo += c; };
    req.end = () => {
      enviados.push(JSON.parse(cuerpo));
      const res = new EventEmitter();
      res.statusCode = 200;
      cb(res);
      res.emit('data', '{}');
      res.emit('end');
    };
    return req;
  };
  return {
    enviados,
    restaurar() {
      https.request = orig;
      if (entorno.k === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = entorno.k;
      if (entorno.t === undefined) delete process.env.MAIL_TO; else process.env.MAIL_TO = entorno.t;
    }
  };
}

test('el correo de despacho avisa qué correas incluir y el del cliente las lista', async () => {
  const { enviarPagoConfirmado, enviarConfirmacionCliente } = require('../services/email');
  const cap = capturarCorreos();
  try {
    const pedido = { product: 'DEUS Band + Correas extra grises', color: 'negra', cantidad: 1, correas: ['grises'], customer: { name: 'Prueba Correas' }, shipping: { carrier: 'Starken', cost: 0, address: {} } };
    await enviarPagoConfirmado({ id: 'correas-1', transaction_amount: 87980 }, pedido);
    await enviarConfirmacionCliente({ email: 'cliente@ejemplo.com', name: 'Prueba', monto: 87980, id: 'correas-1', color: 'negra', correas: ['grises'] });
    await enviarPagoConfirmado({ id: 'sin-1', transaction_amount: 68990 }, { ...pedido, product: 'DEUS Band', customer: { name: 'Prueba Normal' }, correas: [] });
  } finally { cap.restaurar(); }
  assert.strictEqual(cap.enviados.length, 3);
  const [despacho, cliente, sinCorreas] = cap.enviados;
  assert.match(despacho.html, /INCLUIR EN EL PAQUETE: CORREAS EXTRA GRISES/);
  assert.match(despacho.html, /Correa de silicona negra \+ correa de nylon gris/i);
  assert.match(despacho.subject, /\+ ➕ CORREAS/);
  assert.match(cliente.html, /<b>Correas extra grises<\/b>/);
  assert.doesNotMatch(cliente.html, /Correas extra negras/);
  assert.doesNotMatch(sinCorreas.html + sinCorreas.subject, /CORREAS/i);
});

test('las correas se compran solas (16-dic-2026): solo los pares, sin premio ni stock de banda', () => {
  const m = calcularMonto({ cantidad: 3, soloCorreas: true, correas: ['grises', 'negras', 'rosadas'], tapones: true, premio: { tipo: 'descuento', monto: 10000, codigo: 'X' } });
  assert.strictEqual(m.total, 2 * 18990, 'se cobran solo los dos pares');
  assert.strictEqual(m.descuento, 0, 'el premio de la ruleta es sobre la banda');
  assert.strictEqual(m.soloCorreas, true);
  assert.strictEqual(calcularMonto({ soloCorreas: true, correas: [] }).total, 0);
  // Solo tapones manda sobre solo correas.
  assert.strictEqual(calcularMonto({ soloTapones: true, soloCorreas: true, correas: ['negras'] }).soloCorreas, false);
  assert.strictEqual(nombreProducto({ soloCorreas: true, correas: ['grises', 'negras'] }), 'Correas extra negras + Correas extra grises');
  for (const archivo of [['server.js'], ['routes', 'flow.js'], ['routes', 'transbank.js']]) {
    const src = leer(...archivo); const n = archivo.join('/');
    assert.ok(src.includes("if (!(m.productos > 0)) return res.status(400).json({ error: 'Elige al menos un par de correas.', campo: 'correas' });"), n + ': cobraría $0');
    assert.ok(/soloCorreas: !!m\.soloCorreas/.test(src), n + ': el pedido no anota que va sin banda');
    assert.ok(/soloCorreas: pedido(\.| && pedido\.)soloCorreas/.test(src), n + ': la venta contaría una banda');
  }
  assert.ok(leer('server.js').includes('if (!soloTaponesPago && !soloCorreasPago) decrementStock(info.id, true);'));
  for (const f of [['routes', 'flow.js'], ['routes', 'transbank.js']]) assert.ok(leer(...f).includes('if (!(pedido && (pedido.soloTapones || pedido.soloCorreas))) decrementStock('));
  assert.ok(leer('server.js').includes(': m.soloCorreas ? [] : ['), 'Mercado Pago no puede llevar una banda en una compra de solo correas');
  // El checkout: modo solo correas, que manda soloCorreas y sin código.
  assert.ok(HTML.includes('checkoutSoloCorreas = !checkoutTapones && !!soloCorreas && listaCorreas().length > 0;'));
  assert.ok(HTML.includes('soloCorreas: checkoutSoloCorreas,'));
  assert.ok(HTML.includes('if (checkoutSoloCorreas) return CORREAS_PRICE * listaCorreas().length;'));
  assert.ok(HTML.includes("if (solas) abrirCheckout(null, 1, false, true); else abrirCheckout();"));
  assert.ok(HTML.includes('#checkout-overlay.solo-correas #rl-codigo,'));
  // Las métricas no le suman costo de banda.
  assert.ok(leer('services', 'metrics.js').includes('if (v.soloTapones || v.soloCorreas) {'));
});
