'use strict';
// Pedido del dueño (2-dic-2026): los correos del pedido traen el link directo
// al WhatsApp del cliente. En el de pedido nuevo y en el de pago confirmado
// el teléfono se puede tocar y hay un botón "Escribirle por WhatsApp" que abre
// el chat con un mensaje ya escrito. El aviso de pago fallido ya lo tenía:
// ahora usa el mismo arreglo del número.
const test = require('node:test');
const assert = require('node:assert');
const https = require('https');
const { EventEmitter } = require('events');
const { numeroWhatsApp, linkWhatsApp } = require('../services/email');

// Captura lo que se le mandaría a Resend, sin red (igual que email-color-previa).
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
    },
  };
}

const base = { preference_id: 'deus-1', created_at: new Date().toISOString(), product: 'DEUS Band', product_price: 68990, total: 68990, cantidad: 1, color: 'negra', customer: { name: 'Camila Rojas', phone: '+56 9 1234 5678' }, shipping: { carrier: 'Starken', cost: 0, address: {} } };

async function correosDelDueno(pedido) {
  const { enviarPedidoNuevo, enviarPagoConfirmado } = require('../services/email');
  const cap = capturarCorreos();
  try {
    await enviarPedidoNuevo(pedido);
    await enviarPagoConfirmado({ id: 'pago-1', transaction_amount: 68990 }, pedido);
  } finally { cap.restaurar(); }
  assert.strictEqual(cap.enviados.length, 2);
  return cap.enviados;
}

test('el número queda listo para wa.me, como sea que lo haya escrito el cliente', () => {
  for (const [entrada, esperado] of [
    ['+56 9 1234 5678', '56912345678'],
    ['56912345678', '56912345678'],
    ['912345678', '56912345678'],
    ['9 1234 5678', '56912345678'],
    ['(+56) 9-1234-5678', '56912345678'],
    ['0056912345678', '56912345678'],
    ['12345678', '56912345678'],          // celular antiguo, sin el 9
    ['+54 9 11 2345 6789', '5491123456789'], // otro país: se respeta su código
    ['', ''], [null, ''], ['123', ''], ['sin teléfono', ''], ['0221234567', ''],
  ]) assert.strictEqual(numeroWhatsApp(entrada), esperado, String(entrada));
});

test('el link lleva el mensaje escrito y codificado', () => {
  assert.strictEqual(linkWhatsApp('912345678'), 'https://wa.me/56912345678');
  assert.strictEqual(linkWhatsApp('912345678', 'Hola Camila, ¿todo bien?'), 'https://wa.me/56912345678?text=Hola%20Camila%2C%20%C2%BFtodo%20bien%3F');
  assert.strictEqual(linkWhatsApp('123', 'Hola'), '');
});

test('pedido nuevo y pago confirmado traen el botón y el teléfono que abre WhatsApp', async () => {
  const [nuevo, pagado] = await correosDelDueno(base);
  for (const c of [nuevo, pagado]) {
    assert.match(c.html, /Escribirle por WhatsApp/, c.subject);
    // El teléfono de la tabla también es link, y se ve como lo escribió el cliente.
    assert.match(c.html, /<a href="https:\/\/wa\.me\/56912345678\?text=[^"]+"[^>]*>\+56 9 1234 5678<\/a>/, c.subject);
  }
  const msj = c => decodeURIComponent(c.html.match(/wa\.me\/56912345678\?text=([^"]+)"/)[1]);
  assert.strictEqual(msj(nuevo), 'Hola Camila, te escribo de DEUS Band por tu pedido de la DEUS Band negra.');
  assert.strictEqual(msj(pagado), 'Hola Camila, te escribo de DEUS Band: tu pago está confirmado y ya estamos preparando el envío de tu DEUS Band negra.');
});

test('sin teléfono (o con uno que no sirve) no aparece el botón ni un link roto', async () => {
  for (const phone of [undefined, 'abc']) {
    for (const c of await correosDelDueno({ ...base, customer: { name: 'Camila', phone } })) {
      assert.ok(!c.html.includes('wa.me'), c.subject);
      assert.ok(!c.html.includes('Escribirle por WhatsApp'), c.subject);
    }
  }
});

test('el color sigue siendo lo primero del correo (vista previa de Gmail)', async () => {
  const previa = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const c of await correosDelDueno(base)) assert.ok(previa(c.html).startsWith('Color: NEGRA '), previa(c.html).slice(0, 40));
});

test('un teléfono con caracteres raros no rompe el HTML del correo', async () => {
  const [nuevo] = await correosDelDueno({ ...base, customer: { name: 'X', phone: '912345678 <b>"x"</b>' } });
  assert.ok(!nuevo.html.includes('<b>"x"</b>'));
  assert.match(nuevo.html, /912345678 &lt;b&gt;&quot;x&quot;&lt;\/b&gt;/);
});
