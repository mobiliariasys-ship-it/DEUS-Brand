'use strict';
// "DEUS → Starken" (pedido del dueño, 2-dic-2026): pasar rápido los datos del
// correo de pago confirmado a la pre-emisión de Starken. El correo trae el
// botón "📦 Llenar en Starken" con los datos en el "#" del link, y el marcador
// de starken.html los pone en el formulario. Estos tests cuidan el formato
// que pide Starken y que el marcador no se rompa.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const s = require('../services/starken-datos');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const decodificar = link => JSON.parse(Buffer.from(link.split('#deus=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));

test('nombre y apellido van separados', () => {
  assert.deepStrictEqual(s.partirNombre('Diego Fuentes'), { nombre: 'Diego', apellido: 'Fuentes' });
  assert.deepStrictEqual(s.partirNombre('Juan Pérez Soto'), { nombre: 'Juan', apellido: 'Pérez Soto' });
  assert.deepStrictEqual(s.partirNombre('María José Pérez Soto'), { nombre: 'María José', apellido: 'Pérez Soto' });
  // Las dos últimas palabras son los apellidos, aunque el nombre sea largo.
  assert.deepStrictEqual(s.partirNombre('MARÍA DEL CARMEN SOTO ROJAS'), { nombre: 'MARÍA DEL CARMEN', apellido: 'SOTO ROJAS' });
  assert.deepStrictEqual(s.partirNombre('Juan Pablo De la Fuente'), { nombre: 'Juan Pablo', apellido: 'De la Fuente' });
  assert.deepStrictEqual(s.partirNombre('  Camila  '), { nombre: 'Camila', apellido: '' });
  assert.deepStrictEqual(s.partirNombre(''), { nombre: '', apellido: '' });
});

test('teléfono de 9 dígitos, sin el 56 (como lo pide Starken)', () => {
  for (const [a, b] of [['+56987654321', '987654321'], ['+56 9 1234 5678', '912345678'], ['912345678', '912345678'], ['0056912345678', '912345678'], ['12345678', '912345678'], ['123', ''], ['', '']]) {
    assert.strictEqual(s.telefonoStarken(a), b, a);
  }
});

test('RUT con puntos y guion; si no parece RUT, vacío', () => {
  assert.strictEqual(s.rutStarken('12345678k'), '12.345.678-K');
  assert.strictEqual(s.rutStarken('7.654.321-0'), '7.654.321-0');
  assert.strictEqual(s.rutStarken(''), '');
  assert.strictEqual(s.rutStarken('abc'), '');
  assert.strictEqual(s.rutStarken('123'), '');
});

test('la región va sin el número de adelante', () => {
  assert.strictEqual(s.regionStarken('2|Antofagasta'), 'Antofagasta');
  assert.strictEqual(s.regionStarken('13 | Metropolitana'), 'Metropolitana');
  assert.strictEqual(s.regionStarken('Tarapacá'), 'Tarapacá');
  assert.strictEqual(s.regionStarken('RM'), 'Metropolitana');
  assert.strictEqual(s.regionStarken('r.m.'), 'Metropolitana');
});

test('la dirección se parte en calle, número y detalle', () => {
  const casos = [
    ['Pasaje Los Olmos 3224', 'Pasaje Los Olmos', '3224', ''],
    ['Calle 5 sur 0412 condominio los andes 2 casa 17 vista mar', 'Calle 5 sur', '0412', 'condominio los andes 2 casa 17 vista mar'],
    ['Av. Ejemplo 123 depto 45', 'Av. Ejemplo', '123', 'depto 45'],
    ['Los Aromos 1234, Villa Alemana', 'Los Aromos', '1234', 'Villa Alemana'],
    ['Av. Grecia #2345 dpto 12', 'Av. Grecia', '2345', 'dpto 12'],
    ['Pje. 7 N° 456 casa B', 'Pje. 7', '456', 'casa B'],
    ['Camino sin número', 'Camino sin número', '', ''],
    // Coma antes del número: es parte de la calle, no del detalle.
    ['Los Almendros, 1550', 'Los Almendros', '1550', ''],
    // Solo el número: la calle queda vacía (el marcador avisa que falta).
    ['0921', '', '0921', ''],
  ];
  for (const [dir, calle, numero, detalle] of casos) assert.deepStrictEqual(s.partirDireccion(dir), { calle, numero, detalle }, dir);
});

const pedido = { color: 'negra', cantidad: 1, product: 'DEUS Band', method: 'Flow',
  customer: { name: 'Camila Rojas', rut: '12345678k', email: 'cliente@ejemplo.com', phone: '+56 9 1234 5678' },
  shipping: { carrier: 'Starken', cost: 0, address: { region: '2|Antofagasta', commune: 'Antofagasta', address: 'Av. Ejemplo 123 depto 45' } } };

test('el link abre la pre-emisión con los datos en el # (no viajan al servidor de Starken)', () => {
  const link = s.linkStarken(pedido);
  assert.ok(link.startsWith('https://www.starken.cl/crear_preemision#deus='), link);
  assert.match(link.split('#deus=')[1], /^[A-Za-z0-9_-]+$/, 'base64url, sin + / =');
  assert.deepStrictEqual(decodificar(link), {
    rut: '12.345.678-K', nombre: 'Camila', apellido: 'Rojas', email: 'cliente@ejemplo.com', telefono: '912345678',
    region: 'Antofagasta', comuna: 'Antofagasta', calle: 'Av. Ejemplo', numero: '123', depto: '45', detalle: 'depto 45',
  });
  assert.strictEqual(s.linkStarken({}), '', 'sin datos no hay link');
});

// Captura lo que se le mandaría a Resend, sin red (igual que email-color-previa).
async function correoPagoConfirmado(p) {
  const { enviarPagoConfirmado } = require('../services/email');
  const enviados = [], orig = https.request, k = process.env.RESEND_API_KEY, t = process.env.MAIL_TO;
  process.env.RESEND_API_KEY = 'test';
  process.env.MAIL_TO = 'despacho@ejemplo.com';
  https.request = (opts, cb) => {
    const req = new EventEmitter(); let cuerpo = '';
    req.setTimeout = () => req; req.destroy = () => {};
    req.write = c => { cuerpo += c; };
    req.end = () => { enviados.push(JSON.parse(cuerpo)); const res = new EventEmitter(); res.statusCode = 200; cb(res); res.emit('data', '{}'); res.emit('end'); };
    return req;
  };
  try { await enviarPagoConfirmado({ id: 'pago-1', transaction_amount: 68990 }, p); }
  finally {
    https.request = orig;
    if (k === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = k;
    if (t === undefined) delete process.env.MAIL_TO; else process.env.MAIL_TO = t;
  }
  return enviados[0].html;
}

test('el correo de pago confirmado trae el botón "Llenar en Starken" (solo si va por Starken)', async () => {
  const html = await correoPagoConfirmado(pedido);
  const m = html.match(/<a href="(https:\/\/www\.starken\.cl\/crear_preemision#deus=[A-Za-z0-9_-]+)"[^>]*>📦 Llenar en Starken<\/a>/);
  assert.ok(m, 'falta el botón');
  assert.strictEqual(decodificar(m[1]).nombre, 'Camila');
  assert.match(html, /deusbrand\.cl\/starken\.html/, 'dice dónde instalar el marcador');
  const otro = await correoPagoConfirmado({ ...pedido, shipping: { ...pedido.shipping, carrier: 'Chilexpress' } });
  assert.ok(!otro.includes('starken.cl/crear_preemision'), 'con otra empresa no sale');
});

test('el marcador de starken.html es JavaScript válido y no toca el paso de origen', () => {
  const html = leer('starken.html');
  const codigo = html.match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(codigo), 'el marcador tiene un error de sintaxis');
  assert.match(codigo, /desde que lugar envias/, 'reconoce el paso de origen');
  assert.match(codigo, /if \(el\.value\) \{ yaEstaban\.push/, 'no pisa lo que ya está escrito');
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(codigo), 'no manda los datos a ninguna parte');
  assert.match(html, /a\.href = 'javascript:' \+ encodeURIComponent\(codigo\)/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
});

// Aviso de envío con Starken (2-dic-2026): los correos de Starken no traen el
// correo del cliente, así que el aviso automático del Gmail (Apps Script) no
// funciona con Starken. Después de pagar, el marcador lee el N° de la
// solicitud en la pantalla de Starken y abre aviso-envio.html.
test('después de pagar, el marcador ofrece avisar al cliente con el N° de la solicitud', () => {
  const html = leer('starken.html');
  const codigo = html.match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  const re = /solicitud\s*(?:n[°º.o]?\s*)?(\d{6,12})/i;
  assert.ok(codigo.includes('/' + re.source + '/i'), 'el marcador busca "solicitud N° …" con esta misma expresión');
  assert.strictEqual(re.exec('Tu solicitud N° 284000111 fue creada con éxito')[1], '284000111');
  assert.strictEqual(re.exec('Tu solicitud Nº284000111 fue creada')[1], '284000111');
  assert.match(codigo, /window\.open\('https:\/\/deusbrand\.cl\/aviso-envio\.html#d=' \+ b, '_blank'\)/);
  assert.match(codigo, /📧 Avisar al cliente/);
  assert.match(html, /<b>pagar<\/b>, en la pantalla <b>"Tu solicitud N° … fue creada"<\/b>/, 'las instrucciones explican el paso 4');
});

test('aviso-envio.html pide confirmar, usa la clave del panel y llama a /envio/despachado', () => {
  const html = leer('aviso-envio.html');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /var CLAVE = 'deus-admin-key';/, 'la misma clave que guarda admin.html');
  assert.match(leer('admin.html'), /localStorage\.setItem\('deus-admin-key',clave\)/);
  assert.match(html, /\$\('enviar'\)\.addEventListener\('click'/, 'solo manda al tocar el botón');
  assert.match(html, /fetch\('\/envio\/despachado'/);
  assert.match(html, /carrier: 'Starken'/);
  // Netlify pasa /envio/* al servidor, donde está el endpoint con la clave.
  assert.match(leer('netlify.toml'), /from = "\/envio\/\*"/);
  assert.match(leer('server.js'), /app\.post\('\/envio\/despachado'/);
});

// Pedido del dueño (2-dic-2026): en "envío a domicilio" de Starken el número de
// la calle va en "Numeración" y el de la casa, depto u oficina en
// "Casa/Departamento"; la comuna va en "Comuna" (no en "Ciudad").
test('Casa/Departamento lleva solo el número de la casa, depto u oficina', () => {
  for (const [detalle, depto] of [['depto 45', '45'], ['casa B', 'B'], ['of. 302', '302'], ['dpto 1204', '1204'], ['departamento 7C', '7C'],
    ['condominio los andes 2 casa 17 vista mar', '17'], ['block 3 depto 21', '21'], ['Villa Alemana', ''], ['', '']]) {
    assert.strictEqual(s.numeroDepto(detalle), depto, detalle);
  }
});

test('lo que sobra al final es la comuna repetida, no un depto', () => {
  const d = s.datosStarken({ customer: { name: 'Diego Fuentes' }, shipping: { address: { region: 'Región de Valparaíso', commune: 'Quilpué', address: 'Av. Los Pinos 2040 Quilpué chile' } } });
  assert.deepStrictEqual([d.calle, d.numero, d.depto, d.detalle], ['Av. Los Pinos', '2040', '', '']);
});

test('el marcador usa las casillas de Starken: Numeración, Casa/Departamento, Ciudad y Comuna por separado', () => {
  const codigo = leer('starken.html').match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  const reCampo = k => new RegExp("\\['" + k + "', (\\/.*\\/)\\]").exec(codigo);
  const regex = k => { const m = reCampo(k); assert.ok(m, 'falta la casilla ' + k); return eval(m[1]); };
  assert.ok(regex('numero').test('numeracion'), '"Numeración" es el número de la calle');
  assert.ok(regex('depto').test('casa departamento'), '"Casa/Departamento"');
  assert.ok(regex('comuna').test('comuna') && !regex('comuna').test('ciudad'), 'la comuna no va en Ciudad');
  assert.ok(regex('ciudad').test('ciudad'));
  // Región Metropolitana: la ciudad es Santiago; si la comuna no está ahí, se prueba con la comuna como ciudad.
  assert.match(codigo, /ciudad: esRM \? \['Santiago', d\.comuna\] : \[d\.comuna\]/);
  assert.match(codigo, /function comunaConReintento/);
  // Las mismas expresiones que services/starken-datos.js para el número de depto (links de correos viejos).
  assert.ok(codigo.includes('var DEPTO_1 = ' + s.DEPTO_1.toString() + ';'), 'DEPTO_1 distinta en el marcador');
  assert.ok(codigo.includes('var DEPTO_2 = ' + s.DEPTO_2.toString() + ';'), 'DEPTO_2 distinta en el marcador');
});
