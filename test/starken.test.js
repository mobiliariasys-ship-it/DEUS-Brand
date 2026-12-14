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
    region: 'Antofagasta', comuna: 'Antofagasta', calle: 'Av. Ejemplo', numero: '123', depto: '45', detalle: 'depto 45', cantidad: 1,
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
  assert.match(codigo, /var ya = el\.value;[\s\S]{0,700}if \(ya\) \{ yaEstaban\.push/, 'no pisa lo que ya está escrito');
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
  assert.match(leer('admin.html'), /localStorage\.setItem\('deus-admin-key',k\)/);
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
    ['condominio los andes 2 casa 17 vista mar', '17'], ['block 3 depto 21', '21'], ['Villa Alemana', ''], ['', ''],
    // Solo el número, sin decir "depto" (pedido del dueño, 7-dic-2026).
    ['1110', '1110'], ['12b', '12B'], ['1203-B', '1203-B'], ['N° 302', '302'], ['#12', '12'], ['B', 'B'], ['casa', ''], ['Las Condes 1110', '']]) {
    assert.strictEqual(s.numeroDepto(detalle), depto, detalle);
  }
});

// 7-dic-2026 (el dueño: "se pone a buscar en región Santiago y eso está mal…
// tiene que identificar que eso es región metropolitana").
test('la región «Santiago» (o RM, Stgo…) va como Metropolitana, en el servidor y en el marcador', () => {
  for (const r of ['Santiago', 'santiago ', 'RM', 'R.M.', 'Stgo', 'Región Metropolitana de Santiago', 'Región de Santiago', 'Santiago de Chile', '13|Metropolitana', 'Metropolitana']) {
    assert.strictEqual(s.regionStarken(r), 'Metropolitana', r);
  }
  // Las demás quedan con su nombre corto de Starken, nunca como Metropolitana.
  for (const [r, sale] of [['Valparaíso', 'Valparaíso'], ['Región de Valparaíso', 'Valparaíso'], ['Biobío', 'Biobío']]) assert.strictEqual(s.regionStarken(r), sale);
  assert.strictEqual(s.regionStarken('2|Antofagasta'), 'Antofagasta');
  const d = s.datosStarken({ customer: { name: 'Diego Fuentes' }, shipping: { address: { region: 'Santiago', commune: 'Las Condes', address: 'Av. Los Pinos 1234 depto 56' } } });
  assert.deepStrictEqual([d.region, d.comuna, d.calle, d.numero, d.depto], ['Metropolitana', 'Las Condes', 'Av. Los Pinos', '1234', '56']);
  // Los links ya mandados traen "Santiago": el marcador lo traduce con la misma expresión.
  const codigo = leer('starken.html').match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  assert.ok(codigo.includes('var REGION_RM = ' + s.REGION_RM.toString() + ';'), 'REGION_RM distinta en el marcador');
  assert.match(codigo, /d\.region = regionCanon\(d\.region\);/);
});

// 7-dic-2026 (captura del dueño: Starken lista «VI O'HIGGINS», «VIII BIOBÍO»…
// y el marcador escribía «bernardo» para buscar «Libertador General Bernardo
// O'Higgins»). Cada región pasa al nombre corto de Starken, igual en el
// servidor y en el marcador, y se encuentra en la lista de Starken.
test('cada región se escribe y se elige como en la lista de Starken', () => {
  const codigo = marcador();
  const tabla = /var REGIONES = \[[\s\S]*?\n  \];/.exec(codigo);
  assert.ok(tabla, 'falta REGIONES en el marcador');
  const m = new Function(['norm', 'claves', 'puntaje', 'buscable'].map(n => funcion(codigo, n)).join('\n') + '\n' +
    'var REGION_RM = ' + s.REGION_RM.toString() + ';\n' + tabla[0] + '\n' + funcion(codigo, 'regionCanon') +
    '\nreturn { regionCanon, puntaje, buscable };')();
  const STARKEN = ['I TARAPACÁ', 'II ANTOFAGASTA', 'III ATACAMA', 'IV COQUIMBO', 'V VALPARAÍSO', "VI O'HIGGINS", 'VII MAULE', 'VIII BIOBÍO',
    'IX LA ARAUCANÍA', 'X LOS LAGOS', 'XI AYSÉN', 'XII MAGALLANES', 'XIII METROPOLITANA', 'XIV LOS RÍOS', 'XV ARICA Y PARINACOTA', 'XVI ÑUBLE'];
  const casos = [['Tarapacá', 'I TARAPACÁ'], ['Antofagasta', 'II ANTOFAGASTA'], ['Atacama', 'III ATACAMA'], ['Región de Coquimbo', 'IV COQUIMBO'],
    ['Valparaíso', 'V VALPARAÍSO'], ["Bernardo O'Higgins", "VI O'HIGGINS"], ["Libertador General Bernardo O'Higgins", "VI O'HIGGINS"],
    ['Región del Libertador Gral. Bernardo O’Higgins', "VI O'HIGGINS"], ['Maule', 'VII MAULE'], ['Región del Bío Bío', 'VIII BIOBÍO'],
    ['Biobío', 'VIII BIOBÍO'], ['Araucanía', 'IX LA ARAUCANÍA'], ['Los Lagos', 'X LOS LAGOS'], ['Aysén del General Carlos Ibáñez del Campo', 'XI AYSÉN'],
    ['Magallanes y de la Antártica Chilena', 'XII MAGALLANES'], ['Santiago', 'XIII METROPOLITANA'], ['RM', 'XIII METROPOLITANA'],
    ['Los Ríos', 'XIV LOS RÍOS'], ['Arica y Parinacota', 'XV ARICA Y PARINACOTA'], ['Ñuble', 'XVI ÑUBLE'], ['Nuble', 'XVI ÑUBLE']];
  for (const [region, opcion] of casos) {
    const v = s.regionStarken(region);
    assert.strictEqual(m.regionCanon(region), v, 'el marcador y el servidor la traducen igual: ' + region);
    // Starken filtra con «contiene» lo que escribe el marcador; de lo que queda, elige la de más puntaje.
    const q = m.buscable(v);
    const vistas = STARKEN.filter(o => !q || o.toLowerCase().includes(q));
    const pts = Math.max(...vistas.map(o => m.puntaje(o, v)));
    const mejores = vistas.filter(o => m.puntaje(o, v) === pts);
    assert.ok(pts > 0 && mejores.length === 1 && mejores[0] === opcion, region + ' → escribe «' + q + '» → ' + mejores.join(' / '));
  }
  // Lo que no es una región conocida queda como venía (el dueño la elige).
  assert.strictEqual(s.regionStarken('Otra cosa'), 'Otra cosa');
  assert.strictEqual(m.regionCanon('Otra cosa'), 'Otra cosa');
});

test('«Calle 22, 1110»: el 1110 que queda solo va en Casa/Departamento', () => {
  const d = s.datosStarken({ customer: { name: 'Diego Fuentes' }, shipping: { address: { region: 'Metropolitana', commune: 'Las Condes', address: 'Av. Los Pinos 22, 1110' } } });
  assert.deepStrictEqual([d.calle, d.numero, d.depto, d.detalle], ['Av. Los Pinos', '22', '1110', '1110']);
  // Con la comuna repetida al final también.
  const d2 = s.datosStarken({ customer: { name: 'Diego Fuentes' }, shipping: { address: { region: 'Metropolitana', commune: 'Las Condes', address: 'Av. Los Pinos 22, 1110 Las Condes' } } });
  assert.strictEqual(d2.depto, '1110');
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
  assert.match(codigo, /ciudad: sinRepetir\(esRM \? \['Santiago', d\.comuna\] : \[d\.comuna\]\.concat\(ciudadesGrandes\(d\.region\)\)\)/);
  assert.match(codigo, /function comunaConReintento/);
  // Las mismas expresiones que services/starken-datos.js para el número de depto (links de correos viejos).
  assert.ok(codigo.includes('var DEPTO_1 = ' + s.DEPTO_1.toString() + ';'), 'DEPTO_1 distinta en el marcador');
  assert.ok(codigo.includes('var DEPTO_2 = ' + s.DEPTO_2.toString() + ';'), 'DEPTO_2 distinta en el marcador');
  assert.ok(codigo.includes('var DEPTO_SOLO = ' + s.DEPTO_SOLO.toString() + ';'), 'DEPTO_SOLO distinta en el marcador');
  // Un detalle que es solo el número no se avisa como "detalle de la dirección" para revisar.
  assert.match(codigo, /var detalleSimple = .*\|\| DEPTO_SOLO\.test\(/);
});

// 3-dic-2026 (pedido del dueño): el marcador también llena "¿Qué quieres
// enviar?" (tamaño XS, contenido "tecnologia", valor $50.000), pone el RUT del
// dueño si el cliente no dio el suyo, y la dirección no se cruza: primero
// Región → Ciudad → Comuna y recién después Calle, Numeración y Casa/Depto.
const marcador = () => leer('starken.html').match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
const instalador = () => leer('starken.html').match(/<\/script>\s*<script>([\s\S]*?)<\/script>/)[1];
const funcion = (codigo, nombre) => {
  const i = codigo.search(new RegExp('function ' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = codigo.indexOf('{', i); k < codigo.length; k++) {
    if (codigo[k] === '{') prof++;
    else if (codigo[k] === '}' && --prof === 0) return codigo.slice(i, k + 1);
  }
};

test('lo que sobra al final del detalle (comuna, región, "chile") se saca, igual en el servidor y en el marcador', () => {
  const enMarcador = new Function(funcion(marcador(), 'norm') + '\n' + funcion(marcador(), 'sinLugar') + '\nreturn sinLugar;')();
  for (const [det, comuna, region, queda] of [
    ['of 1203 Las Condes', 'Las Condes', 'Metropolitana', 'of 1203'],
    ['dpto 56, Santiago', 'Santiago', 'Metropolitana', 'dpto 56'],
    ['casa 3 providencia santiago', 'Providencia', 'Metropolitana', 'casa 3'],
    ['Quilpué, Valparaíso', 'Quilpué', 'Región de Valparaíso', ''],
    ['Quilpué chile', 'Quilpué', 'Valparaíso', ''],
    ['condominio los andes 2 casa 17 vista mar', 'Coquimbo', 'Coquimbo', 'condominio los andes 2 casa 17 vista mar'],
    ['depto 45', 'Antofagasta', 'Antofagasta', 'depto 45'],
  ]) {
    assert.strictEqual(s.sinLugar(det, comuna, region), queda, det);
    assert.strictEqual(enMarcador(det, comuna, region), queda, 'marcador: ' + det);
  }
  const d = s.datosStarken({ cantidad: 2, customer: { name: 'Diego Fuentes' }, shipping: { address: { region: '13|Metropolitana', commune: 'Las Condes', address: 'Av. Ejemplo 3000 of 1203 Las Condes' } } });
  assert.deepStrictEqual([d.calle, d.numero, d.depto, d.detalle, d.cantidad], ['Av. Ejemplo', '3000', '1203', 'of 1203', 2]);
});

test('el RUT del dueño no está en el código: el marcador trae los ajustes vacíos y el instalador los escribe', () => {
  const html = leer('starken.html');
  assert.match(marcador(), /var AJUSTES = \{ rut: '', contenido: 'tecnologia', valor: '50000', tamano: 'XS' \};/);
  // Ningún RUT real en la página (el repo es público): solo el ejemplo del campo.
  const ruts = html.match(/\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b/g) || [];
  assert.deepStrictEqual([...new Set(ruts)], ['12.345.678-9']);
  // El instalador escribe los ajustes en el marcador, le saca comentarios y sangrías, y sigue siendo JavaScript válido.
  const inst = instalador();
  assert.match(inst, /base\.replace\(\/var AJUSTES = \\\{\[\^\}\]\*\\\};\/, function \(\) \{ return 'var AJUSTES = ' \+ JSON\.stringify\(ajustes\) \+ ';'; \}\)/);
  assert.match(inst, /\.replace\(\/\\\/\\\*\[\\s\\S\]\*\?\\\*\\\/\/g, ''\)\.replace\(\/\^\\s\+\/gm, ''\)/);
  const ajustes = { rut: '11.111.111-1', contenido: 'tecnologia', valor: '50000', tamano: 'XS' };
  const codigo = marcador().trim().replace(/var AJUSTES = \{[^}]*\};/, () => 'var AJUSTES = ' + JSON.stringify(ajustes) + ';')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s+/gm, '');
  assert.doesNotThrow(() => new Function(codigo), 'el marcador armado tiene un error de sintaxis');
  assert.ok(codigo.includes('"rut":"11.111.111-1"'));
  assert.ok(codigo.length < marcador().length * 0.8, 'sin comentarios queda más corto');
  // El link con "#rut=…" completa el ajuste sin que el RUT pase por el servidor.
  assert.match(inst, /\/\(\?:\^#\|&\)rut=\(\[0-9kK\.\\-\]\+\)\/\.exec\(location\.hash\)/);
});

test('el instalador solo acepta un RUT con dígito verificador correcto', () => {
  const rutValido = new Function(funcion(instalador(), 'rutValido') + '\nreturn rutValido;')();
  assert.strictEqual(rutValido('111111111'), '11.111.111-1');
  assert.strictEqual(rutValido('12.345.678-5'), '12.345.678-5');
  assert.strictEqual(rutValido('6000000k'), '6.000.000-K');
  assert.strictEqual(rutValido('12.345.678-9'), '', 'dígito verificador malo');
  assert.strictEqual(rutValido('123'), '');
  assert.strictEqual(rutValido(''), '');
});

test('"¿Qué quieres enviar?": tamaño, contenido y valor declarado', () => {
  const codigo = marcador();
  const reCampo = k => { const m = new RegExp("\\['" + k + "', (\\/.*\\/)\\]").exec(codigo); assert.ok(m, 'falta la casilla ' + k); return eval(m[1]); };
  assert.ok(reCampo('contenido').test('contenido declarado'));
  assert.ok(reCampo('valor').test('valor declarado'));
  const RE_TALLA = eval(/var RE_TALLA = (\/.*\/);/.exec(codigo)[1]);
  for (const [t, talla] of [['xs 20x10x10 hasta 0 85kg', 'xs'], ['xs20x10x10hasta 0 85kg', 'xs'], ['s 30x20x15 hasta 3kg', 's'], ['l 60x25x25 hasta 10kg', 'l']]) {
    assert.strictEqual((RE_TALLA.exec(t) || [])[1], talla, t);
  }
  assert.ok(!RE_TALLA.test('personalizado'));
  // Contenido declarado: Starken acepta solo letras, números y espacios simples.
  assert.match(codigo, /\.replace\(\/\[\^A-Za-z0-9 \]\+\/g, ' '\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)/);
  // Con 3 o más bandas avisa que revise si caben en el tamaño elegido.
  assert.match(codigo, /if \(cant >= 3\) faltan\.push\('Tamaño: son ' \+ cant \+ ' bandas/);
});

test('la dirección no se cruza: listas primero, casillas por su etiqueta y opciones solo de la lista abierta', () => {
  const codigo = marcador();
  // La etiqueta manda; el nombre o el texto de ejemplo solo si la etiqueta no dice nada.
  assert.match(codigo, /var t = pase \? textoOtro\(el\) : textoEtiqueta\(el\);/);
  // Las opciones se eligen solo dentro de una lista desplegada (antes podía tocar cualquier "li").
  assert.match(codigo, /if \(!o\.matches\(SEGURAS\) && !o\.closest\(MENUS\)\) return false;/);
  // …y que no estuvieran ya a la vista antes de abrirla (un menú de la página con "Santiago").
  assert.match(codigo, /antes = yaAbierta \? \[\] : opciones\(el, \[\]\)/);
  // Región → Ciudad → Comuna y recién después las casillas de texto.
  assert.match(codigo, /lugar\('region', function \(\) \{\s*lugar\('ciudad', function \(\) \{\s*comunaConReintento\(terminar\);/);
  assert.match(funcion(codigo, 'terminar'), /llenarTextos\(avisar\);/);
  // Si no se pudo elegir, no queda lo escrito en la casilla (como "Las Condes" en Ciudad).
  assert.match(funcion(codigo, 'cerrar'), /escribir\(el, ''\)/);
  // Sin saber el paso, pregunta antes de poner una dirección (podría ser "¿Desde qué lugar envías?").
  assert.match(codigo, /if \(!activo && \(campos\.region \|\| campos\.comuna \|\| campos\.calle\) &&\s*!confirm\(/);
});

// 4-dic-2026 (pedidos del dueño, revisados contra el código de la página de
// Starken): "Domicilio" se elige solo, cada casilla va como la acepta Starken
// (la calle sin puntos ni acentos), "Sin" si no hay apellido, "Sin número" si
// no hay número, no pasa a la casilla siguiente sin elegir la Región, Ciudad o
// Comuna, y aprende de los clics del dueño.
test('cada casilla queda como la acepta Starken: la calle sin puntos ni acentos y «Sin» si no hay apellido', () => {
  const codigo = marcador();
  const f = new Function(['sinTildes', 'recortar', 'limpiarNombre', 'limpiarCalle', 'limpiarNumero', 'limpiarDepto'].map(n => funcion(codigo, n)).join('\n') +
    '\nreturn { limpiarNombre, limpiarCalle, limpiarNumero, limpiarDepto };')();
  // Las reglas de las casillas en la página de Starken.
  const CALLE = /^[A-Za-z0-9-ñÑ\s]+$/, NUMERO = /^[A-Za-z0-9-ñÑ]+$/, DEPTO = /^[A-Za-z0-9-ñÑ\s/]+$/;
  const NOMBRE = /^[a-zA-Z\xc0-\xffñÑ]+(\s*[a-zA-Z\xc0-\xffñÑ]*)+$/;
  for (const [entra, sale] of [
    ['Av. José Pedro Alessandri', 'Av Jose Pedro Alessandri'],
    ['Avda. Irarrázaval', 'Avda Irarrazaval'],
    ['Pje. Ñandú', 'Pje Ñandu'],
    ["Libertador Bernardo O'Higgins", 'Libertador Bernardo OHiggins'],
    ['Los Aromos, Villa Alemana', 'Los Aromos Villa Alemana'],
    ['Calle Güemes #2', 'Calle Guemes 2'],
  ]) {
    const r = f.limpiarCalle(entra);
    assert.strictEqual(r, sale, entra);
    assert.match(r, CALLE, 'Starken la rechazaría: ' + r);
  }
  assert.ok(f.limpiarCalle('Avenida '.repeat(20)).length <= 80, 'hasta 80');
  for (const [entra, sale] of [['1234', '1234'], ['12-B', '12-B'], ['12 B', '12B'], ['#45', '45'], ['', '']]) {
    assert.strictEqual(f.limpiarNumero(entra), sale, entra);
    if (sale) assert.match(sale, NUMERO);
  }
  for (const [entra, sale] of [['45', '45'], ['B/2', 'B/2'], ['Of. 302', 'Of 302'], ['1203-A torre 2', '1203-A']]) {
    assert.strictEqual(f.limpiarDepto(entra), sale, entra);
    assert.match(sale, DEPTO);
    assert.ok(sale.length <= 10);
  }
  for (const [entra, sale] of [['María José', 'María José'], ['Pérez-Cotapos', 'Pérez Cotapos'], ["O'Ryan", 'ORyan'],
    ['Juan Pablo Ignacio Andrés Felipe', 'Juan Pablo Ignacio Andrés'], ['Muñoz.', 'Muñoz']]) {
    const r = f.limpiarNombre(entra);
    assert.strictEqual(r, sale, entra);
    assert.match(r, NOMBRE);
    assert.ok(r.length <= 25, 'Starken pide hasta 25: ' + r);
  }
  assert.strictEqual(f.limpiarNombre(''), '');
  // Sin apellido va "Sin" (el cliente que escribió un solo nombre).
  assert.match(codigo, /apellido: limpiarNombre\(d\.apellido\) \|\| 'Sin'/);
  assert.match(funcion(codigo, 'llenarTextos'), /valores\.calle = limpiarCalle\(/);
  // Sin número de calle: marca "Sin número" (Starken pone "SN") y avisa para revisarlo.
  assert.match(funcion(codigo, 'llenarTextos'), /var sn = casillaSinNumero\(\);/);
  assert.match(funcion(codigo, 'casillaSinNumero'), /norm\(l\.textContent\) === 'sin numero'/);
});

test('«Enviar a domicilio» se elige solo (en Starken es un dibujo sin texto)', () => {
  const codigo = marcador();
  const elegida = new Function(funcion(codigo, 'tarjetaElegida') + '\nreturn tarjetaElegida;')();
  const tarjeta = cls => ({ getAttribute: a => (a === 'class' ? cls : null), querySelector: () => null });
  assert.ok(elegida(tarjeta('ant-col ant-col-12 container-domicilio-sucursal color-stk-main')));
  assert.ok(!elegida(tarjeta('ant-col ant-col-12 container-domicilio-sucursal color-no-selected')), '"color-no-selected" no es la elegida');
  assert.match(funcion(codigo, 'tarjetaDomicilio'), /\/\^domicilio\$\/i\.test\(i\.getAttribute\('alt'\)\)/);
  // Al tocarla espera su formulario y el marcador parte de nuevo, ya con las casillas a la vista.
  assert.match(codigo, /if \(c\.region \|\| c\.comuna \|\| c\.calle \|\| \+\+espera > 40\) return deus\(1\);/);
  assert.match(codigo, /^\s*\(function deus\(vuelta\) \{/);
  assert.match(codigo, /\}\)\(0\);\s*$/);
  // Nunca en "¿Desde qué lugar envías?" (los datos del dueño): ese paso sale antes.
  assert.ok(codigo.indexOf("activo === 'desde que lugar envias'") < codigo.indexOf('var tarjeta = tarjetaDomicilio();'));
});

test('para filtrar las listas escribe un trozo sin tildes y elige comparando sin tildes', () => {
  const buscable = new Function(funcion(marcador(), 'buscable') + '\nreturn buscable;')();
  assert.strictEqual(buscable('Quilpué'), 'quilpu');
  assert.strictEqual(buscable('Valparaíso'), 'valpara');
  assert.strictEqual(buscable('Metropolitana'), 'metropolitana');
  assert.strictEqual(buscable('Ñuñoa'), '', 'sin un trozo de 3 letras no escribe: baja por la lista');
  // Starken filtra con "contiene": lo escrito encuentra la opción lleve o no tildes.
  for (const [valor, opcion] of [['Quilpué', 'QUILPUE'], ['Quilpué', 'Quilpué'], ['Valparaíso', 'VALPARAISO'], ['Concepción', 'Concepción'], ['Viña del Mar', 'VIÑA DEL MAR'], ['Viña del Mar', 'Vina del Mar']]) {
    assert.ok(opcion.toLowerCase().includes(buscable(valor)), valor + ' → ' + opcion);
  }
});

test('no pasa a la casilla siguiente sin elegir, y aprende de los clics del dueño', () => {
  const codigo = marcador();
  const mem = {};
  const almacen = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const crear = d => new Function('localStorage', 'd', ['norm', 'aprendidos', 'claveLugar', 'claveDir', 'aprendido', 'aprender'].map(n => funcion(codigo, n)).join('\n') +
    "\nvar APRENDE = 'deus-starken-aprende-2';\nreturn { aprendido, aprender };")(almacen, d);
  const a = crear({ region: 'Valparaíso', comuna: 'Quilpué' });
  assert.strictEqual(a.aprendido('comuna'), '');
  a.aprender('comuna', 'QUILPUE');
  a.aprender('ciudad', 'QUILPUE');
  assert.strictEqual(crear({ region: 'valparaiso', comuna: 'quilpue' }).aprendido('comuna'), 'QUILPUE', 'mismo lugar escrito distinto');
  assert.strictEqual(crear({ region: 'Biobío', comuna: 'Quilpué' }).aprendido('comuna'), '', 'otra región no se confunde');
  assert.strictEqual(crear({ region: 'Valparaíso', comuna: '' }).aprendido('comuna'), '');
  // Solo nombres de lugares, nada del cliente.
  assert.deepStrictEqual(Object.keys(JSON.parse(mem['deus-starken-aprende-2'])).sort(), ['ciudad', 'comuna']);
  const lugar = funcion(codigo, 'lugar');
  // Lo aprendido va primero y es lo único que cuenta como "ya está bien elegida".
  assert.match(lugar, /var meta = apr \? \[apr\] : base/);
  assert.match(lugar, /meta\.some\(function \(v\) \{ return puntaje\(ya, v\) >= 2; \}\)/);
  // Si no la encuentra no sigue: te deja la lista abierta, espera tu elección y la aprende.
  assert.match(lugar, /guiar\(k, /);
  assert.match(lugar, /if \(elegida\) \{ aprender\(k, elegida\);/);
  assert.match(funcion(codigo, 'guiar'), /raton\(disparador\(x\), \['mousedown', 'mouseup', 'click'\]\)/);
  // Solo los clics del dueño enseñan (los del marcador no son isTrusted).
  assert.match(funcion(codigo, 'escucharClics'), /if \(!e\.isTrusted/);
  // Cuando la comuna quedó bien, recuerda su Ciudad para ir directo la próxima vez.
  assert.match(funcion(codigo, 'avisar'), /aprender\('ciudad', actualLista\(campos\.ciudad\)\)/);
});

// 7-dic-2026 (el dueño: "te traspapelabas con [mi comuna de origen], yo la
// pongo"): la escucha de clics quedaba puesta en toda la página y en
// "¿Desde qué lugar envías?" aprendía la comuna de origen del dueño como la del
// cliente. Ahora solo aprende en "¿A dónde quieres enviar?", con el pedido del
// último toque, y lo aprendido antes se borra.
test('los clics en «¿Desde qué lugar envías?» no se aprenden como la comuna del cliente', () => {
  const codigo = marcador();
  assert.match(codigo, /var APRENDE = 'deus-starken-aprende-2';\s*try \{ localStorage\.removeItem\('deus-starken-aprende'\); \} catch \(e\) \{\}/);
  const armar = (paso, d) => {
    const aprendidas = [];
    const oyentes = [];
    const lista = { abierta: true };
    const ctx = {
      window: armar.window,
      document: { contains: () => true, addEventListener: (t, f) => oyentes.push(f) },
      setTimeout: f => f(),
      pasoActual: () => paso,
      campos: { comuna: lista },
      detectar: () => ({}),
      abierta: el => el.abierta,
      actualLista: () => 'COMUNA DE ORIGEN',
      aprenderClic: (k, v) => aprendidas.push(d + ':' + k + '=' + v)
    };
    const f = new Function(...Object.keys(ctx), funcion(codigo, 'escucharClics') + '\nescucharClics();');
    f(...Object.values(ctx));
    return { aprendidas, oyentes };
  };
  armar.window = {};
  const clic = { isTrusted: true, target: { closest: () => ({}) } };
  // Primer toque, en el paso de origen: no aprende nada.
  const origen = armar('desde que lugar envias', 'pedido1');
  assert.strictEqual(origen.oyentes.length, 1);
  origen.oyentes[0](clic);
  assert.deepStrictEqual(origen.aprendidas, []);
  // Sin saber en qué paso está, tampoco.
  const nada = armar('', 'pedido1');
  origen.oyentes[0](clic);
  assert.deepStrictEqual(nada.aprendidas, []);
  // En el destino sí, y con el pedido del último toque (la escucha se pone una sola vez).
  const destino = armar('a donde quieres enviar', 'pedido2');
  assert.strictEqual(destino.oyentes.length, 0, 'no se agrega otra escucha');
  origen.oyentes[0](clic);
  assert.deepStrictEqual(destino.aprendidas, ['pedido2:comuna=COMUNA DE ORIGEN']);
  // Los clics del marcador no enseñan.
  origen.oyentes[0]({ isTrusted: false, target: clic.target });
  assert.strictEqual(destino.aprendidas.length, 1);
});

// 7-dic-2026 (el dueño: "San Pedro de la Paz está en Concepción y no sale en la
// orden"): Starken junta algunas comunas en la ciudad grande. Si la comuna no es
// una ciudad, o no aparece en la elegida, se busca en las ciudades grandes de la
// región; recién en la última pide elegirla.
test('la comuna que Starken pone dentro de otra ciudad se busca en las ciudades grandes de la región', () => {
  const codigo = marcador();
  const trozo = re => { const m = re.exec(codigo); assert.ok(m, 'falta ' + re); return m[0]; };
  const cuerpo = ['norm', 'claves', 'puntaje', 'ciudadesGrandes', 'sinRepetir', 'comunaConReintento', 'siguientesCiudades'].map(n => funcion(codigo, n)).join('\n') + '\n' +
    trozo(/var esRM = .*;/) + '\n' + trozo(/var GRANDES = \[[\s\S]*?\n  \];/) + '\n' + trozo(/var LUGARES = \{[\s\S]*?\n  \};/) + `
    var llenos = [], faltan = [], actual = '', elegida = '';
    var campos = { ciudad: {}, comuna: {} }, NOMBRES = { ciudad: 'Ciudad', comuna: 'Comuna' };
    function actualLista() { return actual; }
    function aprendido() { return ''; }
    // Starken de mentira: cada ciudad con sus comunas.
    function lugar(k, sigue, sinGuia) {
      var ciudades = Object.keys(STK);
      if (k === 'ciudad') {
        var c = null;
        LUGARES.ciudad.some(function (v) { c = ciudades.filter(function (x) { return puntaje(x, v) >= 3; })[0] || null; return !!c; });
        if (c) { actual = c; llenos.push('Ciudad'); } else faltan.push('Ciudad: elige');
        return sigue();
      }
      if (actual && STK[actual].some(function (x) { return puntaje(x, d.comuna) >= 3; })) { elegida = actual; llenos.push('Comuna'); }
      else faltan.push(sinGuia ? 'Comuna: elige ' + d.comuna : 'te pide elegir la comuna');
      sigue();
    }
    var fin = false;
    lugar('ciudad', function () { comunaConReintento(function () { fin = true; }); });
    return { fin: fin, ciudad: elegida, faltan: faltan, probadas: LUGARES.ciudad };`;
  const correr = new Function('d', 'document', 'STK', cuerpo);
  const doc = { contains: () => true };
  const BIOBIO = { CONCEPCION: ['CONCEPCION', 'SAN PEDRO DE LA PAZ', 'CHIGUAYANTE'], 'LOS ANGELES': ['LOS ANGELES', 'NACIMIENTO'], CORONEL: ['CORONEL'] };
  const RM = { SANTIAGO: ['SANTIAGO', 'LAS CONDES', 'PROVIDENCIA'], 'PUENTE ALTO': ['PUENTE ALTO'] };
  const caso = (region, comuna, stk) => correr({ region, comuna }, doc, stk);
  let r = caso('Biobío', 'San Pedro de la Paz', BIOBIO);
  assert.deepStrictEqual([r.fin, r.ciudad, r.faltan], [true, 'CONCEPCION', []], 'San Pedro de la Paz → Concepción');
  r = caso('Región del Biobío', 'Nacimiento', BIOBIO);
  assert.deepStrictEqual([r.ciudad, r.faltan], ['LOS ANGELES', []], 'no está en Concepción: sigue con Los Ángeles');
  r = caso('Biobío', 'Coronel', BIOBIO);
  assert.deepStrictEqual([r.ciudad, r.faltan], ['CORONEL', []], 'la comuna que es su propia ciudad, directo');
  r = caso('Biobío', 'Hualqui', BIOBIO);
  assert.deepStrictEqual(r.faltan, ['te pide elegir la comuna'], 'en ninguna: recién al final te la pide');
  r = caso('Metropolitana', 'Las Condes', RM);
  assert.deepStrictEqual([r.ciudad, r.faltan], ['SANTIAGO', []], 'RM: Santiago primero');
  r = caso('Metropolitana', 'Puente Alto', RM);
  assert.deepStrictEqual([r.ciudad, r.faltan], ['PUENTE ALTO', []], 'RM: si no está en Santiago, la comuna como ciudad');
  r = caso('Metropolitana', 'Santiago', RM);
  assert.deepStrictEqual([r.ciudad, r.faltan], ['SANTIAGO', []], 'Santiago no se prueba dos veces');
  // Una región sin ciudades grandes en la lista: solo la comuna, como antes.
  assert.deepStrictEqual(new Function(funcion(codigo, 'norm') + '\n' + trozo(/var GRANDES = \[[\s\S]*?\n  \];/) + '\n' + funcion(codigo, 'ciudadesGrandes') + '\nreturn ciudadesGrandes("Otra");')(), []);
});

// Varios pedidos en el mismo carro (pedido del dueño, 11-dic-2026). El carro
// de Starken vive en la pestaña (sessionStorage "preemision_flow", visto en su
// código): un link abierto en otra pestaña parte con el carro vacío, y con
// «Crear otro envío» el marcador volvía a poner al mismo cliente.
test('un link con varios pedidos: el primero arriba (como siempre) y los demás en "cola"', () => {
  const p = (name, address) => ({ customer: { name, email: 'x@ejemplo.cl' }, shipping: { address: { address, commune: 'Ñuñoa', region: 'RM' } } });
  const link = s.linkStarkenVarios([p('Ana Soto', 'Los Olmos 123'), p('Bruno Díaz', 'Grecia 22'), p('', '')]);
  assert.match(link, /^https:\/\/www\.starken\.cl\/crear_preemision#deus=[A-Za-z0-9_-]+$/);
  const d = decodificar(link);
  assert.strictEqual(d.nombre, 'Ana');
  assert.strictEqual(d.region, 'Metropolitana');
  assert.deepStrictEqual(d.cola.map(x => x.nombre), ['Bruno'], 'el pedido sin nombre ni calle no va');
  assert.strictEqual(decodificar(s.linkStarkenVarios([p('Ana Soto', 'Los Olmos 123')])).cola, undefined, 'uno solo: el link de siempre');
  assert.strictEqual(s.linkStarkenVarios([]), '');
});

test('el marcador guarda la lista en la pestaña y sigue con el siguiente que no está en el carro', () => {
  const html = leer('starken.html');
  const codigo = html.match(/<script type="text\/plain" id="marcador">([\s\S]*?)<\/script>/)[1];
  assert.match(codigo, /'deus-starken-cola'/, 'la lista vive en el sessionStorage de la pestaña');
  assert.match(codigo, /sessionStorage\.getItem\('preemision_flow'\)/, 'lee el carro de Starken de esa pestaña');
  assert.match(codigo, /Array\.isArray\(o\.cola\)/, 'lee los pedidos de "cola"');
  assert.match(codigo, /\(p\.n0 != null && items\.length > p\.n0\) \|\| \(!!it && !p\.manual\)/, 'un pedido cuenta como agregado si el carro creció o si trae su nombre');
  assert.match(codigo, /if \(todosListos && \(activo \|\| Object\.keys\(campos\)\.length\)\)/, 'con todos en el carro no vuelve a llenar ninguno');
  assert.match(codigo, /cola\.hs\.indexOf\(nuevo\.h\) >= 0/, 'un link ya leído no reinicia la lista');
  assert.match(codigo, /id="deus-pegar"/, 'se puede pegar el link de otro pedido');
  assert.match(codigo, /\/\\\/done\\\/pay\/i/, 'en «Pago exitoso» ofrece avisar a cada cliente');
  assert.match(codigo, /avisarCliente\(x\.p, x\.it\.ordenFlete\)/, 'cada cliente con SU N° de orden de flete');
  assert.match(html, /<b>Crear otro envío<\/b> → <b>Nuevo destinatario<\/b>/, 'las instrucciones lo explican');
});

// 11-dic-2026 (pedido del dueño): un pedido decía comuna «Santiago» y la
// dirección «… depto 5 Las Condes». La comuna escrita al final de
// la dirección gana, en el servidor (links nuevos) y en el marcador (links de
// correos ya enviados), con la lista de comunas del checkout. Datos inventados.
test('la comuna escrita al final de la dirección gana sobre la elegida, y se avisa', () => {
  const d = s.datosStarken({ customer: { name: 'Cliente Inventado' }, shipping: { address: { region: 'Región Metropolitana de Santiago', commune: 'Santiago', address: 'Camino Inventado 4321 Depto B7 Las Condes' } } });
  assert.strictEqual(d.comuna, 'Las Condes');
  assert.strictEqual(d.comunaPedido, 'Santiago', 'el marcador avisa cuál había elegido el cliente');
  assert.strictEqual(d.detalle, 'Depto B7');
  assert.strictEqual(d.depto, 'B7');
  // Si calza, no hay aviso.
  assert.strictEqual(s.datosStarken({ customer: { name: 'A B' }, shipping: { address: { region: 'RM', commune: 'Las Condes', address: 'Av. Ejemplo 3000 of 1203 Las Condes' } } }).comunaPedido, undefined);
  const casos = [
    ['Depto B7 Las Condes', 'Metropolitana', 'Las Condes'],
    ['depto 5 Villa Alemana', 'Valparaíso', 'Villa Alemana'],
    ['San Pedro de la Paz', 'Biobío', 'San Pedro de la Paz'],
    ['Las Condes, Santiago, Chile', 'Metropolitana', 'Las Condes'],
    ['depto 5 Santiago', 'Metropolitana', ''],            // en la RM «Santiago» al final es la ciudad
    ['casa 17 condominio Los Andes', 'Valparaíso', ''],    // un condominio, no la comuna Los Andes
    ['casa 3 Villa San Pedro', 'Metropolitana', ''],
    ['depto 5 Las Condes', 'Valparaíso', ''],              // de otra región no cuenta
    ['', 'Metropolitana', '']
  ];
  const codigo = marcador();
  const lista = codigo.match(/var CHILE = (\{.*\});/)[1];
  const enMarcador = new Function('return (function () { var CHILE = ' + lista + ';\nvar ANTES_DE_NOMBRE = ' + codigo.match(/var ANTES_DE_NOMBRE = (\/.*\/);/)[1] + ';\n' +
    ['norm', 'sinLugar', 'comunasDe', 'comunaEnDetalle'].map(n => funcion(codigo, n)).join('\n') + '\nreturn comunaEnDetalle; })();')();
  for (const [det, region, esperada] of casos) {
    assert.strictEqual(s.comunaEnDetalle(det, region), esperada, 'servidor: ' + det);
    assert.strictEqual(enMarcador(det, region), esperada, 'marcador: ' + det);
  }
  // La calle puede llamarse como una comuna: solo cuenta lo que va después del número.
  assert.strictEqual(s.datosStarken({ customer: { name: 'A B' }, shipping: { address: { region: 'RM', commune: 'Santiago', address: 'Av. Las Condes 12000 depto 5' } } }).comuna, 'Santiago');
});

test('la lista de comunas es la misma en el checkout, el servidor y el marcador', () => {
  const { CHILE } = require('../services/comunas-chile');
  const checkout = (0, eval)('(' + leer('index.html').match(/const CHILE = (\{[\s\S]*?\n {8}\});/)[1] + ')');
  const enMarcador = JSON.parse(marcador().match(/var CHILE = (\{.*\});/)[1]);
  assert.deepStrictEqual(CHILE, checkout);
  assert.deepStrictEqual(enMarcador, checkout);
  assert.strictEqual(Object.values(CHILE).flat().length, 346);
});

// 11-dic-2026: si el dueño cambiaba la comuna por OTRA (Santiago → Las Condes),
// el marcador aprendía "la comuna Santiago es Las Condes" y mandaba ahí todos
// los pedidos de Santiago. Ahora esa corrección queda solo para esa dirección.
test('una comuna corregida a mano se recuerda para esa dirección, no para toda la comuna', () => {
  const codigo = marcador();
  const mem = {};
  const almacen = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const crear = (d, ciudad) => new Function('localStorage', 'd', 'campos', 'document', 'actualLista',
    ['norm', 'claves', 'puntaje', 'aprendidos', 'claveLugar', 'claveDir', 'aprendido', 'aprender', 'aprenderDir', 'aprenderClic'].map(n => funcion(codigo, n)).join('\n') +
    "\nvar APRENDE = 'deus-starken-aprende-2';\nreturn { aprendido, aprenderClic };")(almacen, d, { ciudad: {} }, { contains: () => true }, () => ciudad);
  const pedido1 = { region: 'Metropolitana', comuna: 'Santiago', calle: 'Camino Inventado', numero: '4321' };
  crear(pedido1, 'SANTIAGO').aprenderClic('comuna', 'LAS CONDES');
  assert.strictEqual(crear(pedido1).aprendido('comuna'), 'LAS CONDES', 'esa dirección: la que elegiste');
  assert.strictEqual(crear({ region: 'Metropolitana', comuna: 'Santiago', calle: 'Otra Calle', numero: '10' }).aprendido('comuna'), '', 'otro pedido de Santiago no cambia');
  assert.strictEqual(crear({ region: 'Metropolitana', comuna: 'Las Condes', calle: 'Otra Calle', numero: '10' }).aprendido('ciudad'), 'SANTIAGO', 'y aprende en qué Ciudad está Las Condes');
  // La comuna del pedido con otro nombre en Starken sí se aprende para la comuna.
  crear({ region: 'Valparaíso', comuna: 'Quilpué', calle: 'X', numero: '1' }, 'QUILPUE').aprenderClic('comuna', 'QUILPUE');
  assert.strictEqual(crear({ region: 'Valparaíso', comuna: 'Quilpué', calle: 'Y', numero: '2' }).aprendido('comuna'), 'QUILPUE');
  // Lo aprendido antes así (una comuna de Chile como otra comuna) se borra una vez.
  assert.match(codigo, /if \(real && puntaje\(a\.comuna\[cl\], p\[0\]\) < 2\) \{ delete a\.comuna\[cl\];/);
});

// 11-dic-2026: el envío de una clienta quedó en el carro de Starken con el
// nombre de otra (y la dirección bien). En «¿A quién quieres enviar?», al escribir
// un RUT Starken busca en la libreta de destinatarios del dueño y pone encima
// el nombre, apellido, correo y teléfono guardados con ese RUT (con el RUT de
// respaldo del dueño, los de otro cliente).
test('«¿A quién?»: el RUT va primero, espera a Starken y los datos del pedido reemplazan los de su libreta', () => {
  const llenar = funcion(marcador(), 'llenarTextos');
  assert.match(llenar, /poner\(rut, valores\.rut\);[\s\S]{0,300}return esperarStarken\(antes, resto\);/, 'el RUT primero y espera');
  assert.match(llenar, /if \(ya && pasoQuien && PERSONA\.indexOf\(k\) >= 0 && !igual\(ya, v, k\)\) \{ reemplazados\.push/, 'lo que puso Starken se cambia por lo del pedido');
  assert.match(llenar, /setTimeout\(function \(\) \{\s*PERSONA\.forEach/, 'se revisa otra vez por si Starken contesta tarde');
  assert.match(llenar, /Los cambié por los del pedido: revísalos antes de seguir/, 'y se avisa');
  assert.match(marcador(), /var PERSONA = \['nombre', 'apellido', 'email', 'telefono'\];/);
});
