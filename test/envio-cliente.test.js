// El chat de la tienda le cuenta al cliente dónde va su pedido (pedido del
// dueño, 12-dic-2026), buscado en el servidor por su N° de seguimiento o por
// su N° de pedido + correo, sin datos personales.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ec = require('../services/envio-cliente');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const u = texto => ({ rol: 'yo', texto });
const b = texto => ({ rol: 'bot', texto });
// Lunes 14-dic-2026, 18:00 en Chile (UTC-3).
const AHORA = Date.parse('2026-12-14T21:00:00Z');

const FILAS = [
  { of: '284267564', cliente: 'Camila Rojas Soto', emision: '2026-12-11', comuna: 'TEMUCO', estado: 'Destino',
    visto: '2026-12-14T20:46:00Z', estadoAl: '2026-12-14T20:46:00Z', monto: 6150, alerta: '' },
  { of: '284299001', cliente: 'Pedro Pérez', emision: '2026-12-14', comuna: 'PUENTE ALTO', etiqueta: true, entrega: '2026-12-15' },
  { of: '284100777', cliente: 'Ana Díaz Muñoz', emision: '2026-12-02', comuna: 'VALDIVIA', estado: 'Entregado',
    visto: '2026-12-14T15:00:00Z', estadoAl: '2026-12-14T15:00:00Z', entregado: '2026-12-04' }
];
const TICKETS = [
  { numero: 1, nombre: 'Camila Rojas Soto', orden: 'deus-1765400000123', email: 'camila@ejemplo.cl', fecha: '2026-12-10T22:00:00Z' },
  { numero: 2, nombre: 'Luis Fuentes', orden: '93123456789', email: 'luis@ejemplo.cl', fecha: '2026-12-14T13:00:00Z' }
];
const datos = { filas: FILAS, tickets: TICKETS, pedidos: [], ahora: AHORA };

test('saca números (aunque vengan con espacios o puntos) y correos de lo que escribió el cliente', () => {
  const r = ec.extraer([u('hola, mi seguimiento es 284 267 564'), b('ok 999999999'), u('mi correo: Camila@Ejemplo.cl y pedido 00123.')]);
  assert.ok(r.numeros.includes('284267564'));
  assert.ok(!r.numeros.includes('999999999'), 'lo que escribió el bot no cuenta');
  assert.deepStrictEqual(r.correos, ['camila@ejemplo.cl']);
  assert.strictEqual(ec.consultar([u('¿cuánto cuesta?')], datos), null, 'sin números ni correo no se busca nada');
});

test('con el N° de seguimiento: estado, desde cuándo, cuándo llega y el link, sin nombre ni monto', () => {
  const r = ec.consultar([u('¿dónde va mi pedido? 284267564')], datos);
  assert.strictEqual(r.tipo, 'envio');
  const e = r.envios[0];
  assert.strictEqual(e.estado, 'Destino');
  assert.match(e.significa, /sucursal de Starken de su ciudad/);
  assert.strictEqual(e.estadoAl, 'hoy a las 17:46');
  assert.match(e.destino, /^Temuco, La Araucan/);
  assert.match(e.llegada, /^se estima entre hoy y mañana/);
  assert.strictEqual(e.link, 'https://starken.cl/seguimiento?codigo=284267564');
  const texto = ec.bloque(r);
  assert.match(texto, /Consulta de envío/);
  assert.match(texto, /así estaba hoy a las 17:46/);
  for (const prohibido of ['Camila', 'Rojas', '6150', '6.150', 'camila@']) assert.ok(!texto.includes(prohibido), prohibido);
});

test('solo con la etiqueta: despachado, con la llegada de su zona', () => {
  const e = ec.consultar([u('284299001')], datos).envios[0];
  assert.match(e.estado, /^despachado/);
  assert.strictEqual(e.despachado, 'hoy');
  assert.match(e.llegada, /^se estima/);
  assert.ok(!ec.bloque({ tipo: 'envio', envios: [e] }).includes('Pedro'));
});

test('con un estado viejo que ya debía haber llegado: sin fecha nueva y avisa que puede estar entregado', () => {
  const filas = [{ of: '284000111', emision: '2026-12-01', comuna: 'ARICA', estado: 'Tránsito', visto: '2026-12-03T15:00:00Z', estadoAl: '2026-12-03T15:00:00Z' }];
  const e = ec.consultar([u('284000111')], { filas, tickets: [], ahora: AHORA }).envios[0];
  assert.strictEqual(e.llegada, 'ya debería haber llegado según el plazo de su zona');
  assert.match(e.ojo, /puede que ya esté entregado/);
  assert.strictEqual(e.estadoAl, 'el jue 3-dic a las 12:00');
});

test('entregado: lo dice, sin fecha estimada', () => {
  const e = ec.consultar([u('el 284100777 ya llegó?')], datos).envios[0];
  assert.strictEqual(e.estado, 'Entregado');
  assert.match(e.llegada, /^entregado/);
  assert.ok(!e.ojo);
});

test('N° de pedido + el correo de la compra: busca su envío en Starken', () => {
  const r = ec.consultar([u('mi pedido es 00000123'), u('camila@ejemplo.cl')], datos);
  assert.strictEqual(r.tipo, 'compra');
  assert.strictEqual(r.envios[0].seguimiento, '284267564');
  const texto = ec.bloque(r);
  assert.match(texto, /calzan con una compra pagada/);
  assert.ok(!texto.includes('Camila'));
});

test('N° de pedido + correo sin envío todavía: confirmada y en preparación, sin inventar fecha', () => {
  const r = ec.consultar([u('pedido 23456789, luis@ejemplo.cl')], datos);
  assert.strictEqual(r.tipo, 'compra');
  assert.ok(!r.envios);
  assert.match(ec.bloque(r), /compra está confirmada, que aún no tienes su N° de seguimiento/);
  assert.match(ec.bloque(r), /No le des una fecha de despacho/);
});

test('el N° de pedido con OTRO correo, o sin correo, no dice nada de la compra', () => {
  const ajeno = ec.consultar([u('pedido 00000123 correo otro@ejemplo.cl')], datos);
  assert.strictEqual(ajeno.tipo, 'noEncontrado');
  const sinCorreo = ec.consultar([u('mi pedido es 00000123')], datos);
  assert.strictEqual(sinCorreo.tipo, 'noEncontrado');
  // Un N° de pedido real sin su correo sale igual que uno que no existe.
  const inventado = ec.consultar([u('mi pedido es 55500123')], datos);
  assert.strictEqual(ec.bloque(sinCorreo).replace(/00000123/g, 'X'), ec.bloque(inventado).replace(/55500123/g, 'X'));
  assert.match(ec.bloque(sinCorreo), /pídele también el correo/);
});

test('solo el correo no alcanza', () => {
  const r = ec.consultar([u('soy camila@ejemplo.cl, dónde va lo mío')], datos);
  assert.strictEqual(r.tipo, 'faltaNumero');
  assert.ok(!/Temuco|284267564/.test(ec.bloque(r)));
});

test('el chat de la tienda conecta la búsqueda y el bot recibe el bloque aparte del prompt cacheado', () => {
  const ruta = leer('routes/chat.js');
  assert.match(ruta, /router\.consultarEnvio\(historial\)/);
  assert.match(ruta, /envio\s*\n?\s*\}\);/);
  const server = leer('server.js');
  assert.match(server, /chatRoutes\.consultarEnvio = historial => envioCliente_\.bloque\(envioCliente_\.consultar\(historial/);
  const chat = leer('services/chat.js');
  assert.match(chat, /async function responder\(\{ historial, precio, stock, ip, envio \}\)/);
  assert.match(chat, /cache_control: \{ type: 'ephemeral' \}\n\s*\}\]\.concat\(/);
  assert.match(chat, /# Dónde va mi pedido/);
  assert.match(chat, /Con su nombre no se puede buscar/);
});

test('responder() manda el bloque del envío como segundo bloque del sistema', async () => {
  // Un SDK de mentira en el caché de require: services/chat.js hace «new Anthropic()».
  const rutaSdk = require.resolve('@anthropic-ai/sdk');
  const rutaChat = require.resolve('../services/chat');
  const sdkAntes = require.cache[rutaSdk];
  let pedido = null;
  function Falso() { this.messages = { create: async p => { pedido = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Va a Temuco.' }], usage: { input_tokens: 1, output_tokens: 1 } }; } }; }
  require.cache[rutaSdk] = { id: rutaSdk, filename: rutaSdk, loaded: true, exports: Falso };
  delete require.cache[rutaChat];
  const claveAntes = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'prueba';
  try {
    const chat = require('../services/chat');
    const r = await chat.responder({ historial: [u('284267564')], precio: 68990, stock: 5, ip: 'test-envio', envio: '# Consulta de envío\nDestino: Temuco' });
    assert.strictEqual(r.texto, 'Va a Temuco.');
    const sin = await chat.responder({ historial: [u('hola')], precio: 68990, stock: 5, ip: 'test-envio' });
    assert.strictEqual(sin.texto, 'Va a Temuco.');
    assert.strictEqual(pedido.system.length, 1, 'sin consulta de envío va solo el prompt cacheado');
  } finally {
    if (claveAntes === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = claveAntes;
    if (sdkAntes) require.cache[rutaSdk] = sdkAntes; else delete require.cache[rutaSdk];
    delete require.cache[rutaChat];
  }
});

test('el bloque va después del prompt cacheado (mismo pedido a la API)', async () => {
  const rutaSdk = require.resolve('@anthropic-ai/sdk');
  const rutaChat = require.resolve('../services/chat');
  const sdkAntes = require.cache[rutaSdk];
  let pedido = null;
  function Falso() { this.messages = { create: async p => { pedido = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }; } }; }
  require.cache[rutaSdk] = { id: rutaSdk, filename: rutaSdk, loaded: true, exports: Falso };
  delete require.cache[rutaChat];
  const claveAntes = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'prueba';
  try {
    await require('../services/chat').responder({ historial: [u('284267564')], precio: 68990, stock: 5, ip: 'test-envio-2', envio: '# Consulta de envío\nDestino: Temuco' });
  } finally {
    if (claveAntes === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = claveAntes;
    if (sdkAntes) require.cache[rutaSdk] = sdkAntes; else delete require.cache[rutaSdk];
    delete require.cache[rutaChat];
  }
  assert.strictEqual(pedido.system.length, 2);
  assert.ok(pedido.system[0].cache_control);
  assert.strictEqual(pedido.system[1].text, '# Consulta de envío\nDestino: Temuco');
  assert.ok(!pedido.system[1].cache_control);
});

test('en la web los links del bot a Starken se pueden tocar, como texto (nunca HTML)', () => {
  const html = leer('index.html');
  const i = html.indexOf('function pintar(rol, texto){');
  const f = html.slice(i, html.indexOf('function pintarEscribiendo', i));
  assert.match(f, /starken\\\.cl/);
  assert.match(f, /createTextNode/);
  assert.ok(!/innerHTML/.test(f), 'el texto del bot nunca va como HTML');
});
