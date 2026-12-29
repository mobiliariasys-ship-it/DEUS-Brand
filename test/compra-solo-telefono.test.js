'use strict';
// Comprar con pocos datos (pedido del dueño, 26-dic-2026: «permite que pase la compra igual; con que tenga el
// número puedo pedirle los datos después»; y «unos nombre y teléfono, otros nombre y correo»). El servidor de verdad, con las pasarelas y los correos falsos
// (test/apoyo/pasarelas-falsas.js), en una carpeta aparte: no toca los datos de nadie.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const RAIZ = path.join(__dirname, '..');

function servidor(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deus-compra-'));
  for (const x of ['services', 'routes', 'automatizacion']) fs.cpSync(path.join(RAIZ, x), path.join(dir, x), { recursive: true });
  for (const x of fs.readdirSync(RAIZ).filter(f => /\.html$|^(server|datos)\.js$|^package\.json$/.test(f))) fs.copyFileSync(path.join(RAIZ, x), path.join(dir, x));
  fs.symlinkSync(path.join(RAIZ, 'node_modules'), path.join(dir, 'node_modules'));
  const puerto = 20000 + Math.floor(Math.random() * 30000), correos = path.join(dir, 'correos.txt');
  fs.writeFileSync(correos, '');
  const p = spawn(process.execPath, ['-r', path.join(__dirname, 'apoyo', 'pasarelas-falsas.js'), 'server.js'], { cwd: dir, stdio: 'ignore',
    env: Object.assign({ PATH: process.env.PATH, HOME: process.env.HOME, PORT: puerto, CORREOS_FALSOS: correos, STOCK_KEY: 'clave-prueba', RESEND_API_KEY: 'x', MAIL_TO: 'dueno@example.com',
      FLOW_API_KEY: 'x', FLOW_SECRET_KEY: 'x', ACCESS_TOKEN: 'x', PUBLIC_URL: 'https://tienda.example' }, env) });
  const pedir = (metodo, ruta, cuerpo) => new Promise((ok, mal) => {
    const datos = cuerpo === undefined ? null : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method: metodo, headers: datos ? { 'Content-Type': typeof cuerpo === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', 'Content-Length': Buffer.byteLength(datos) } : {} }, res => {
      let t = ''; res.on('data', c => { t += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* no es JSON */ } ok({ estado: res.statusCode, j, a: res.headers.location || '' }); });
    });
    req.on('error', mal); req.end(datos);
  });
  // Solo las líneas terminadas: la última puede estar escribiéndose en este momento.
  const leidos = () => fs.readFileSync(correos, 'utf8').split('\n').slice(0, -1).filter(Boolean).map(l => JSON.parse(l));
  return {
    pedir, leidos,
    async listo() { for (let i = 0; i < 200; i++) { try { if ((await pedir('GET', '/ping')).estado === 200) return; } catch (e) { /* arrancando */ } await new Promise(r => setTimeout(r, 50)); } throw new Error('el servidor no partió'); },
    // Espera el correo que cumple f (los avisos salen después de responder).
    async correo(f, que) { for (let i = 0; i < 160; i++) { const c = leidos().find(x => x.asunto && f(x)); if (c) return c; await new Promise(r => setTimeout(r, 50)); } throw new Error('no llegó: ' + que); },
    cerrar() { p.kill(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
const VACIA = { region: '', commune: '', address: '' };
const pedido = (tel, x) => Object.assign({ customerName: '', customerRut: '', customerEmail: '', customerPhone: tel, selectedColor: 'negra', colores: ['negra'], cantidad: 1, shippingCarrier: null, shippingCost: 0, shippingAddress: VACIA }, x);
const claves = url => { const q = new URL(url, 'http://x').searchParams; return { p: q.get('p'), d: q.get('d') }; };
const CASA = { nombre: 'Persona Prueba', region: 'Metropolitana', comuna: 'Ñuñoa', direccion: 'Calle Prueba 123, depto 4' };

test('Webpay: con solo el teléfono paga, después deja sus datos y al dueño le llega el despacho', async () => {
  const s = servidor();
  try {
    await s.listo();
    for (const ruta of ['/flow/crear', '/crear-preferencia']) {
      const r = await s.pedir('POST', ruta, pedido('123'));
      assert.deepStrictEqual([r.estado, r.j.campo], [400, 'telefono'], ruta + ': lo único que frena es no tener cómo contactarlo');
      const mal = await s.pedir('POST', ruta, pedido('', { customerName: 'Persona Prueba', customerEmail: 'persona@gmail.con' }));
      assert.deepStrictEqual([mal.estado, mal.j.campo], [400, 'telefono'], ruta + ': un correo que no existe tampoco sirve');
    }
    const c = await s.pedir('POST', '/flow/crear', pedido('+56 9 1111 1111'));
    assert.strictEqual(c.estado, 200);
    assert.strictEqual(s.leidos().find(x => 'flow' in x).flow, 'compras@deusbrand.cl', 'Flow exige un correo: va el de la tienda');
    const token = c.j.url.split('token=')[1];
    await s.pedir('POST', '/flow/confirmacion', 'token=' + token);
    const falta = await s.correo(x => /^⚠️ FALTAN DATOS DE ENVÍO/.test(x.asunto), 'el aviso de que faltan datos');
    assert.match(falta.asunto, /\+56 9 1111 1111/);
    assert.match(falta.html, /FALTA SU NOMBRE Y DIRECCIÓN/);
    assert.match(falta.html, /https:\/\/wa\.me\/56911111111\?text=[^"]*datos\.html%23p%3Ddeus-/, 'WhatsApp con el link para completarlos');
    assert.ok(!/Llenar en Starken/.test(falta.html) && !/compras@deusbrand/.test(falta.html));
    const v = await s.pedir('GET', '/flow/retorno?token=' + token), k = claves(v.a);
    assert.match(v.a, /^\/success\.html\?monto=\d+&orden=deus-\d+&p=/);
    let panel = (await s.pedir('GET', '/admin/stats?clave=clave-prueba')).j.datosPendientes;
    assert.deepStrictEqual([panel.pagaron, panel.lista.length, panel.lista[0].falta, panel.lista[0].medio], [1, 1, 'nombre y dirección', 'Webpay']);

    const q = await s.pedir('POST', '/pedido/datos', k);
    assert.deepStrictEqual([q.j.pide, q.j.listo, Object.keys(q.j.regiones).length], [['nombre', 'direccion', 'rut', 'correo'], false, 16]);
    assert.ok(!JSON.stringify(q.j).includes('1111'), 'nunca devuelve un dato del cliente');
    assert.strictEqual((await s.pedir('POST', '/pedido/datos', { p: k.p, d: 'f'.repeat(32) })).estado, 404, 'sin la clave, nada');
    assert.strictEqual((await s.pedir('POST', '/pedido/completar', Object.assign({}, k, CASA, { d: '' }))).estado, 404);
    assert.deepStrictEqual((await s.pedir('POST', '/pedido/completar', Object.assign({}, k, CASA, { comuna: ' ' }))).j.campo, 'comuna');
    // Escritas a mano, quedan con su nombre oficial (services/lugar.js).
    const ok = await s.pedir('POST', '/pedido/completar', Object.assign({}, k, CASA, { region: 'rm', comuna: 'nunoa', correo: 'persona@example.com' }));
    assert.deepStrictEqual(ok.j, { ok: true, nombre: 'Persona', comuna: 'Ñuñoa' });
    const lleg = await s.correo(x => /^📦 Llegaron sus datos/.test(x.asunto), 'el despacho completo');
    for (const t of ['Persona Prueba', 'Calle Prueba 123, depto 4', 'Ñuñoa', 'Llenar en Starken', 'persona@example.com']) assert.ok(lleg.html.includes(t), t);
    assert.ok(!/FALTA/.test(lleg.html));
    await s.correo(x => x.para === 'persona@example.com' && /Recibimos tu compra/.test(x.asunto), 'la confirmación al correo que recién dejó');
    panel = (await s.pedir('GET', '/admin/stats?clave=clave-prueba')).j.datosPendientes;
    assert.deepStrictEqual([panel.pagaron, panel.completaron, panel.lista], [1, 1, []]);
  } finally { s.cerrar(); }
});

test('con solo nombre y correo paga: le llega el link a su correo y después deja su teléfono y su dirección', async () => {
  const s = servidor();
  try {
    await s.listo();
    const suyo = { customerName: 'Persona Prueba', customerEmail: ' Persona@Example.com ' };
    const [f, m] = await Promise.all([['/flow/crear', suyo], ['/crear-preferencia', { customerName: 'Otra Prueba', customerEmail: 'otra@example.com', shippingAddress: { region: '', commune: 'nunoa', address: 'Calle Prueba 456' } }]]
      .map(([r, x]) => s.pedir('POST', r, pedido('', x))));
    assert.deepStrictEqual([f.estado, m.estado], [200, 200]);
    // Con todo menos el teléfono, el dueño puede despachar igual: el botón de Starken va.
    await s.pedir('POST', '/notificaciones', { type: 'payment', data: { id: s.leidos().find(x => x.mp).mp.slice(4) } });
    const casi = await s.correo(x => /^📱 Falta su teléfono · ✅ Pago confirmado/.test(x.asunto), 'el que tiene todo menos el teléfono');
    assert.match(casi.html, /FALTA SU TELÉFONO<\/b>[\s\S]*Con lo demás ya puedes despacharlo: si Starken te pide un teléfono, pon el tuyo\.[\s\S]*✅ PAGO CONFIRMADO — DESPACHAR[\s\S]*Llenar en Starken/);
    assert.ok(casi.html.includes('Ñuñoa') && casi.html.includes('Metropolitana'), 'escribió solo «nunoa»: la región se pone sola');
    assert.strictEqual(s.leidos().find(x => 'flow' in x).flow, 'persona@example.com', 'a Flow va su propio correo');
    const token = f.j.url.split('token=')[1];
    await s.pedir('POST', '/flow/confirmacion', 'token=' + token);
    const falta = await s.correo(x => /^⚠️ FALTAN DATOS DE ENVÍO/.test(x.asunto), 'el aviso de que faltan datos');
    assert.match(falta.html, /FALTA SU TELÉFONO Y DIRECCIÓN/);
    assert.match(falta.html, /href="mailto:persona@example\.com\?subject=[^"]*(?:&|&amp;)body=[^"]*datos\.html%23p%3Ddeus-[^"]*"[^>]*>✉️ Pedirle los datos por correo</, 'sin teléfono, se le piden por correo');
    assert.ok(!/wa\.me/.test(falta.html) && !/Llenar en Starken/.test(falta.html));
    const cliente = await s.correo(x => x.para === 'persona@example.com' && /Falta tu teléfono y dirección/.test(x.asunto), 'el correo al cliente');
    assert.match(cliente.html, /href="https:\/\/deusbrand\.cl\/datos\.html#p=deus-[^"]+&amp;d=[0-9a-f]{32}"/);
    const panel = (await s.pedir('GET', '/admin/stats?clave=clave-prueba')).j.datosPendientes.lista.find(x => x.nombre === 'Persona Prueba');
    assert.deepStrictEqual([panel.nombre, panel.telefono, panel.falta], ['Persona Prueba', '', 'teléfono y dirección']);
    assert.match(panel.porCorreo, /^mailto:persona@example\.com\?/);
    const k = claves((await s.pedir('GET', '/flow/retorno?token=' + token)).a);
    assert.deepStrictEqual((await s.pedir('POST', '/pedido/datos', k)).j.pide, ['telefono', 'direccion', 'rut'], 'el nombre y el correo no se piden de nuevo');
    const casa = { region: CASA.region, comuna: CASA.comuna, direccion: CASA.direccion };
    assert.strictEqual((await s.pedir('POST', '/pedido/completar', Object.assign({}, k, casa, { telefono: '1234' }))).j.campo, 'telefono', 'Starken necesita un teléfono al que llamar');
    assert.deepStrictEqual((await s.pedir('POST', '/pedido/completar', Object.assign({}, k, casa, { telefono: '9 3333 3333' }))).j, { ok: true, nombre: 'Persona', comuna: 'Ñuñoa' });
    const lleg = await s.correo(x => /^📦 Llegaron sus datos/.test(x.asunto), 'el despacho completo');
    for (const t of ['Persona Prueba', '9 3333 3333', 'Calle Prueba 123, depto 4', 'Llenar en Starken', 'https://wa.me/56933333333']) assert.ok(lleg.html.includes(t), t);
    assert.ok(!/FALTA/.test(lleg.html));
  } finally { s.cerrar(); }
});

test('Mercado Pago: dos compras sin nombre no se mezclan, y vale completar antes de que avise el pago', async () => {
  const s = servidor({ CUENTA_MP: 'cuenta@example.com' });
  try {
    await s.listo();
    await s.pedir('POST', '/crear-preferencia', pedido('911111111', { selectedColor: 'gris', colores: ['gris'] }));
    await s.pedir('POST', '/crear-preferencia', pedido('922222222', { selectedColor: 'rosada', colores: ['rosada'], customerEmail: 'persona@gmail.con' }));
    const [uno, dos] = s.leidos().filter(x => x.mp);
    assert.match(uno.vuelve.pending, /^https:\/\/tienda\.example\/pending\.html\?p=mp-/);
    // El segundo deja sus datos apenas vuelve; el aviso de Mercado Pago llega después.
    assert.strictEqual((await s.pedir('POST', '/pedido/completar', Object.assign(claves(dos.vuelve.success), CASA))).estado, 200);
    for (const x of [dos, uno]) await s.pedir('POST', '/notificaciones', { type: 'payment', data: { id: x.mp.slice(4) } });
    const completo = await s.correo(x => /Pago confirmado/.test(x.asunto) && /Persona Prueba/.test(x.asunto), 'el del segundo');
    assert.ok(!/FALTAN/.test(completo.asunto) && /ROSADA/.test(completo.html) && /922222222/.test(completo.html));
    const falta = await s.correo(x => /FALTAN DATOS/.test(x.asunto), 'el del primero');
    assert.ok(/GRIS/.test(falta.html) && /911111111/.test(falta.html) && !/Calle Prueba/.test(falta.html), 'con lo suyo, no con la dirección del otro');
    // Sin correo propio sirve el de su cuenta de Mercado Pago: ahí le llega el botón para completar.
    const cliente = await s.correo(x => x.para === 'cuenta@example.com' && /Falta tu nombre y dirección/.test(x.asunto), 'el correo al cliente');
    assert.match(cliente.html, /href="https:\/\/deusbrand\.cl\/datos\.html#p=mp-[^"]+&amp;d=[0-9a-f]{32}"/);
    assert.match(cliente.html, /<p>Hola,<\/p>/, 'sin nombre no dice «Hola Hola»');
    const nuevo = await s.correo(x => /Nuevo pedido/.test(x.asunto) && /922222222/.test(x.html), 'el pedido nuevo');
    assert.match(nuevo.html, /persona@gmail\.con \(mal escrito\)/, 'el correo mal escrito no frena: el dueño lo ve para corregirlo');
  } finally { s.cerrar(); }
});

test('Flow no acepta el correo de la tienda: sigue con el Gmail del dueño, y recién si nada sirve lo pide', async () => {
  const s = servidor({ GMAIL_USER: 'tienda.prueba@gmail.com', FLOW_NO_ACEPTA: 'compras@deusbrand.cl' }), t = servidor({ FLOW_NO_ACEPTA: 'compras@deusbrand.cl' });
  try {
    await Promise.all([s.listo(), t.listo()]);
    for (let i = 0; i < 2; i++) assert.strictEqual((await s.pedir('POST', '/flow/crear', pedido('911111111'))).estado, 200);
    assert.deepStrictEqual(s.leidos().filter(x => 'flow' in x).map(x => x.flow), ['compras@deusbrand.cl', 'tienda.prueba+compras@gmail.com', 'tienda.prueba+compras@gmail.com'], 'recuerda cuál sirvió');
    const r = await t.pedir('POST', '/flow/crear', pedido('911111111'));
    assert.deepStrictEqual([r.estado, r.j.campo], [400, 'email'], 'el checkout le pide su correo para que igual pueda pagar');
    assert.strictEqual((await t.pedir('POST', '/flow/crear', pedido('911111111', { customerEmail: 'persona@example.com' }))).estado, 200);
  } finally { s.cerrar(); t.cerrar(); }
});
