'use strict';
// Se carga antes que server.js (node -r) en test/compra-solo-telefono.test.js: Flow, Mercado Pago y Resend
// contestan acá mismo. Nada sale a internet. Cada correo «enviado» queda como una línea en CORREOS_FALSOS.
// FLOW_NO_ACEPTA: correos (separados por coma) que Flow rechaza con el error 1620, como hace de verdad.
const https = require('https'), fs = require('fs'), Module = require('module');
const { EventEmitter } = require('events');
const st = { ordenes: {}, prefs: {}, pagos: {}, n: 0 };
const noAcepta = (process.env.FLOW_NO_ACEPTA || '').split(',').filter(Boolean);
const anotar = x => fs.appendFileSync(process.env.CORREOS_FALSOS, JSON.stringify(x) + '\n');

https.request = function (o, cb) {
  const req = new EventEmitter();
  let cuerpo = '';
  Object.assign(req, { setTimeout: () => req, destroy() {}, setHeader() {}, write(c) { cuerpo += c; return true; } });
  req.end = c => {
    if (c) cuerpo += c;
    const host = o.hostname || o.host || '', ruta = o.path || '';
    let estado = 503, r = { error: 'sin red en la prueba' };
    if (/flow\.cl$/.test(host)) {
      const q = new URLSearchParams(o.method === 'POST' ? cuerpo : ruta.split('?')[1] || '');
      if (ruta.startsWith('/api/payment/create')) {
        const email = q.get('email') || '';
        anotar({ flow: email });
        if (!email || noAcepta.includes(email) || /\.con$/.test(email)) { estado = 400; r = { code: 1620, message: `The userEmail: ${email} is not valid.` }; }
        else { const token = 'tok' + (++st.n); st.ordenes[token] = { commerceOrder: q.get('commerceOrder'), amount: Number(q.get('amount')), payer: email, status: 2 }; estado = 200; r = { url: 'https://flow.falso/pagar', token }; }
      } else { r = st.ordenes[q.get('token')] || {}; estado = 200; }
    } else if (/resend\.com$/.test(host) && o.method === 'POST') {
      const j = JSON.parse(cuerpo); anotar({ para: j.to.join(), asunto: j.subject, html: j.html }); estado = 200; r = { id: 'c' + (++st.n) };
    }
    const res = new EventEmitter();
    Object.assign(res, { statusCode: estado, headers: {}, setEncoding() {}, resume() {} });
    setTimeout(() => { if (cb) cb(res); res.emit('data', Buffer.from(JSON.stringify(r))); res.emit('end'); }, 5);
  };
  return req;
};
https.get = (o, cb) => { const r = https.request(o, cb); r.end(); return r; };
global.fetch = async () => new Response('{}', { status: 503 });

// El pago de Mercado Pago n° X es el de la preferencia «prefX».
const mercadopago = {
  MercadoPagoConfig: class {},
  Preference: class { async create({ body }) { const id = 'pref' + (++st.n); st.prefs[id] = body; anotar({ mp: id, vuelve: body.back_urls }); return { id, init_point: 'https://mp.falso/' + id }; } },
  Payment: class {
    async get({ id }) {
      const b = st.prefs['pref' + id];
      return { id, status: 'approved', transaction_amount: b.items.reduce((s, i) => s + i.unit_price * i.quantity, 0), metadata: b.metadata, payer: { email: process.env.CUENTA_MP || '' }, payment_type_id: 'credit_card' };
    }
    async search() { return { results: [] }; }
  }
};
const cargar = Module._load;
Module._load = function (id, ...r) { return id === 'mercadopago' ? mercadopago : cargar.call(this, id, ...r); };
