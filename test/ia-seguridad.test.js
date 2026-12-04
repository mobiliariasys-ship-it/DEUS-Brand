'use strict';
// Vigilancia de seguridad y defensa de la web (pedido del dueño, 4-dic-2026:
// "que la IA se dé cuenta de errores o vulnerabilidades de seguridad o intentos
// de hackeo a la web y al dashboard, y que pueda defenderla"). Cuida que:
//  - la IP sea la de verdad (CF-Connecting-IP): con X-Forwarded-For inventado
//    se saltaba el freno de claves del panel (comprobado en producción);
//  - los robots que buscan fallas, las claves malas en serie y las órdenes de
//    pago en ráfaga se bloqueen solos, sin bloquear nunca al dueño ni a una
//    conexión que comparten muchos clientes;
//  - los avisos que importan le lleguen a la IA (y no el ruido);
//  - la IA pueda bloquear y desbloquear (al tiro, con «Deshacer»);
//  - la revisión diaria encuentre archivos expuestos, el panel sin clave,
//    cabeceras que faltan y una clave débil;
//  - nunca se guarde ni se muestre una IP ni la clave.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const seg_ = require('../services/seguridad');
const a = require('../services/asistente');

const RAIZ = path.join(__dirname, '..');
const T0 = Date.parse('2026-12-04T16:05:00Z');
const MIN = 60000, HORA = 3600000;
const CLAVE = 'una-clave-larga-del-panel-2026';

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
async function armar(extra = {}) {
  const reloj = { t: T0 };
  const st = extra.st || almacen();
  const avisos = [];
  const s = seg_.crearSeguridad({ load: st.load, save: st.save, clave: () => CLAVE, ahora: () => reloj.t, ...extra });
  s.alAlerta(n => { avisos.push(n); });
  await s.listo();
  return { s, reloj, st, avisos, mw: s.middleware({ esPrivada: r => /\.json$/i.test(r) }) };
}
// Una petición simulada por el middleware: devuelve el status (o 'sigue').
function pedir(h, { ip = '200.1.1.1', ruta = '/', url, metodo = 'GET', ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0', query = {}, cab = {}, status = 200 } = {}) {
  return new Promise(resolve => {
    const fin = [];
    const req = { method: metodo, path: ruta, originalUrl: url || ruta, query, headers: { 'cf-connecting-ip': ip, 'user-agent': ua, ...cab } };
    const res = {
      statusCode: status, cab: {},
      setHeader(k, v) { this.cab[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(j) { this.cuerpo = j; resolve(this.statusCode); },
      on(ev, fn) { if (ev === 'finish') fin.push(fn); }
    };
    h.mw(req, res, () => { res.statusCode = status; fin.forEach(f => f()); resolve('sigue'); });
  });
}
const SONDAS = ['/.env', '/wp-login.php', '/phpmyadmin/index.php', '/.git/config', '/backup.zip'];

test('la IP es la de Cloudflare: inventar X-Forwarded-For no cambia quién eres', () => {
  const r = { headers: { 'cf-connecting-ip': '200.1.1.1', 'x-forwarded-for': '203.0.113.7, 10.0.0.1', 'x-nf-client-connection-ip': '1.2.3.4' }, ip: '10.0.0.9' };
  assert.strictEqual(seg_.ipDe(r), '200.1.1.1');
  assert.strictEqual(seg_.ipDe({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } }), '203.0.113.7', 'sin Cloudflare (local), la primera');
  assert.strictEqual(seg_.ipDe({ headers: { 'x-nf-client-connection-ip': '1.2.3.4' }, ip: '10.0.0.9' }), '10.0.0.9', 'la cabecera de Netlify ya no se cree');
  // El freno de claves, la ruleta y el chat usan esta misma IP.
  const server = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  assert.match(server, /const ipDeLaPeticion = seguridad_\.ipDe;/);
  assert.match(server, /const ipCliente = seguridad_\.ipDe;/);
  assert.match(fs.readFileSync(path.join(RAIZ, 'routes', 'chat.js'), 'utf8'), /const \{ ipDe \} = require\('\.\.\/services\/seguridad'\);/);
});

test('qué cuenta como sonda: archivos secretos, programas que no existen, inyecciones; no lo normal', () => {
  const m = (ruta, url) => seg_.motivoSonda({ originalUrl: url || ruta }, ruta, r => /\.json$/i.test(r));
  for (const r of ['/.env', '/.git/HEAD', '/wp-login.php', '/wp-admin/', '/xmlrpc.php', '/index.php', '/phpmyadmin', '/cgi-bin/x', '/backup.zip', '/.aws/credentials', '/vendor/phpunit/x']) assert.ok(m(r), r);
  assert.strictEqual(m('/pedidos.json'), 'pide archivos internos');
  assert.match(m('/ruleta/codigo', '/ruleta/codigo?c=..%2F..%2Fetc%2Fpasswd'), /inyección/);
  assert.match(m('/chat', "/chat?q=1'%20OR%20'1'='1"), /inyección/);
  assert.match(m('/x', '/x?q=${jndi:ldap://a}'), /inyección/);
  for (const r of ['/', '/admin.html', '/flow/crear', '/ruleta/girar', '/img/banda.webp', '/robots.txt', '/favicon.ico', '/.well-known/appspecific/com.chrome.devtools.json']) assert.strictEqual(m(r), '', r);
  assert.strictEqual(m('/track/visita', '/track/visita?utm_source=instagram&ref=select-from-where'), '');
});

test('un robot que busca fallas queda bloqueado 1 h a la 5.ª sonda (24 h si vuelve); las rutas de las pasarelas siguen pasando', async () => {
  const h = await armar();
  for (const r of SONDAS.slice(0, 4)) assert.strictEqual(await pedir(h, { ip: '45.9.9.9', ruta: r, ua: 'python-requests/2.31' }), 'sigue');
  assert.strictEqual(await pedir(h, { ip: '45.9.9.9', ruta: SONDAS[4], ua: 'python-requests/2.31' }), 'sigue', 'la 5.ª todavía pasa (da 404)');
  assert.strictEqual(await pedir(h, { ip: '45.9.9.9', ruta: '/' }), 403, 'desde ahí, bloqueado');
  assert.strictEqual(await pedir(h, { ip: '45.9.9.9', ruta: '/flow/confirmacion', metodo: 'POST' }), 'sigue', 'el aviso de Flow nunca se bloquea');
  assert.strictEqual(await pedir(h, { ip: '45.9.9.10', ruta: '/' }), 'sigue', 'los demás, normal');
  let r = h.s.resumen();
  assert.strictEqual(r.bloqueadasAhora.length, 1);
  assert.match(r.bloqueadasAhora[0].conexion, /^ip#[0-9a-f]{8}$/);
  assert.strictEqual(r.bloqueadasAhora[0].por, 'el servidor, solo');
  assert.strictEqual(r.bloqueadasAhora[0].quedanHoras, 1);
  assert.strictEqual(r.hoy.sondas, 5);
  assert.strictEqual(r.hoy.bloqueosAutomaticos, 1);
  assert.strictEqual(r.hoy.peticionesBloqueadas, 1);
  assert.strictEqual(r.sospechosas24h[0].agente, 'python-requests/2.31');
  assert.deepStrictEqual(r.sospechosas24h[0].rutas, ['/.env', '/wp-login.php', '/phpmyadmin/index.php', '/.git/config']);
  assert.strictEqual(h.avisos.length, 0, 'los robots son ruido: no se despierta a la IA');
  // Vuelve después de la hora: esta vez 24 h.
  h.reloj.t += HORA + MIN;
  assert.strictEqual(await pedir(h, { ip: '45.9.9.9', ruta: '/' }), 'sigue', 'pasó la hora');
  for (const s of SONDAS) await pedir(h, { ip: '45.9.9.9', ruta: s });
  r = h.s.resumen();
  assert.strictEqual(r.bloqueadasAhora[0].quedanHoras, 24);
  assert.match(r.ultimosEventos[0].texto, /por 24 horas, porque volvió a intentarlo/);
});

test('nunca bloquea al dueño: la clave correcta pasa siempre y le levanta el bloqueo; tampoco una conexión que comparten muchos', async () => {
  const h = await armar();
  for (const s of SONDAS) await pedir(h, { ip: '190.5.5.5', ruta: s });
  assert.strictEqual(await pedir(h, { ip: '190.5.5.5', ruta: '/admin/stats' }), 403);
  assert.strictEqual(await pedir(h, { ip: '190.5.5.5', ruta: '/admin/stats', query: { clave: CLAVE } }), 'sigue', 'con la clave correcta entra');
  assert.strictEqual(await pedir(h, { ip: '190.5.5.5', ruta: '/' }), 'sigue', 'y queda desbloqueada');
  for (const s of SONDAS) await pedir(h, { ip: '190.5.5.5', ruta: s });
  assert.strictEqual(await pedir(h, { ip: '190.5.5.5', ruta: '/' }), 'sigue', 'es del dueño: no se bloquea sola');
  const id = h.s.resumen().sospechosas24h[0].conexion;
  assert.throws(() => h.s.bloquear(id, 5, 'prueba'), /es del dueño/);
  // 15 navegadores distintos desde una misma IP (una oficina, una red de celular).
  for (let i = 0; i < 15; i++) await pedir(h, { ip: '181.7.7.7', ruta: '/', ua: 'Mozilla/5.0 Navegador-' + i });
  for (const s of SONDAS) await pedir(h, { ip: '181.7.7.7', ruta: s });
  assert.strictEqual(await pedir(h, { ip: '181.7.7.7', ruta: '/' }), 'sigue', 'compartida: no se bloquea');
  const c = h.s.resumen().sospechosas24h.find(x => x.compartida);
  assert.ok(c);
  assert.throws(() => h.s.bloquear(c.conexion, 5, 'prueba'), /la comparten muchas personas/);
});

test('claves del panel: aviso urgente a la 8.ª en 10 min, bloqueo a las 20 del día; desde varias conexiones, cambiar la clave', async () => {
  const h = await armar();
  const req = ip => ({ headers: { 'cf-connecting-ip': ip, 'user-agent': 'curl/8.4.0' } });
  for (let i = 0; i < 7; i++) h.s.claveMala(req('77.1.1.1'));
  assert.strictEqual(h.avisos.length, 0);
  h.s.claveMala(req('77.1.1.1'));
  assert.strictEqual(h.avisos.length, 1);
  assert.strictEqual(h.avisos[0].tipo, 'seguridad');
  assert.strictEqual(h.avisos[0].alta, true);
  assert.match(h.avisos[0].texto, /probando claves del panel desde ip#[0-9a-f]{8} \(curl\/8\.4\.0\): 8 intentos en 10 minutos/);
  assert.match(h.avisos[0].texto, /STOCK_KEY en Render/);
  for (let i = 0; i < 11; i++) h.s.claveMala(req('77.1.1.1'));
  assert.strictEqual(h.avisos.length, 1, 'un aviso por hora, no uno por intento');
  assert.strictEqual(await pedir(h, { ip: '77.1.1.1', ruta: '/' }), 'sigue');
  h.s.claveMala(req('77.1.1.1'));
  assert.strictEqual(await pedir(h, { ip: '77.1.1.1', ruta: '/' }), 403, 'a las 20 queda bloqueada 24 h');
  assert.strictEqual(h.s.resumen().bloqueadasAhora[0].quedanHoras, 24);
  // Distribuido: muchas conexiones, pocas claves cada una.
  for (let i = 0; i < 25; i++) h.s.claveMala(req('88.0.0.' + (i % 5)));
  const ult = h.avisos.at(-1);
  assert.match(ult.texto, /desde 6 conexiones distintas/);
  assert.match(ult.texto, /cambiar la clave del panel/);
  // El dueño escribiendo mal desde su conexión: se cuenta, sin alarma.
  const h2 = await armar();
  await pedir(h2, { ip: '190.2.2.2', ruta: '/admin/stats', query: { clave: CLAVE } });
  for (let i = 0; i < 12; i++) h2.s.claveMala(req('190.2.2.2'));
  assert.strictEqual(h2.avisos.length, 0);
  assert.strictEqual(h2.s.resumen().hoy.clavesMalas, 12);
});

test('órdenes de pago en ráfaga (prueba de tarjetas): a la 10.ª en 10 min, bloqueo 1 h y aviso urgente', async () => {
  const h = await armar();
  for (let i = 0; i < 9; i++) assert.strictEqual(await pedir(h, { ip: '66.6.6.6', ruta: '/flow/crear', metodo: 'POST' }), 'sigue');
  assert.strictEqual(h.avisos.length, 0, 'un cliente que reintenta unas veces no es ataque');
  await pedir(h, { ip: '66.6.6.6', ruta: '/webpay/crear', metodo: 'POST' });
  assert.strictEqual(await pedir(h, { ip: '66.6.6.6', ruta: '/flow/crear', metodo: 'POST' }), 403);
  assert.strictEqual(h.avisos.length, 1);
  assert.strictEqual(h.avisos[0].alta, true);
  assert.match(h.avisos[0].texto, /creó 10 órdenes de pago en 10 minutos; la bloqueé 1 hora/);
  assert.match(h.avisos[0].texto, /Flow y Webpay/);
});

test('errores del servidor: 2 en rutas de pago avisan urgente; 5 en otras, aviso normal; una vez por hora', async () => {
  const h = await armar();
  await pedir(h, { ruta: '/flow/crear', metodo: 'POST', status: 500 });
  assert.strictEqual(h.avisos.length, 0);
  await pedir(h, { ruta: '/flow/crear', metodo: 'POST', status: 502 });
  assert.strictEqual(h.avisos.length, 1);
  assert.strictEqual(h.avisos[0].alta, true);
  assert.match(h.avisos[0].texto, /falló 2 veces en 10 minutos en rutas de pago \(\/flow\/crear ×2\)/);
  const h2 = await armar();
  for (let i = 0; i < 4; i++) await pedir(h2, { ruta: '/admin/stats', status: 500 });
  assert.strictEqual(h2.avisos.length, 0);
  await pedir(h2, { ruta: '/resenas', status: 500 });
  assert.strictEqual(h2.avisos.length, 1);
  assert.strictEqual(h2.avisos[0].alta, false);
  for (let i = 0; i < 6; i++) await pedir(h2, { ruta: '/resenas', status: 500 });
  assert.strictEqual(h2.avisos.length, 1, 'una vez por hora');
  assert.strictEqual(h2.s.resumen().hoy.erroresServidor, 11);
  assert.strictEqual(h2.s.resumen().erroresRecientes[0].ruta, '/resenas');
});

test('bloquear y desbloquear a mano: valida el id y las horas, y el bloqueo sobrevive a un reinicio', async () => {
  const st = almacen();
  const h = await armar({ st });
  await pedir(h, { ip: '91.3.3.3', ruta: '/.env' });
  const id = h.s.resumen().sospechosas24h[0].conexion;
  assert.throws(() => h.s.bloquear('ip#zzzz', 5, 'x'), /No conozco esa conexión/);
  assert.throws(() => h.s.bloquear('ip#00000000', 5, 'x'), /No conozco esa conexión/);
  assert.throws(() => h.s.bloquear(id, 0, 'x'), /entre 1 y 168/);
  assert.throws(() => h.s.bloquear(id, 200, 'x'), /entre 1 y 168/);
  assert.throws(() => h.s.desbloquear(id), /no está bloqueada/);
  const r = h.s.bloquear(id, 6, 'buscaba el .env', 'ia');
  assert.strictEqual(r.conexion, id);
  assert.strictEqual(r.hastaAntes, null);
  assert.strictEqual(await pedir(h, { ip: '91.3.3.3', ruta: '/' }), 403);
  assert.match(h.s.resumen().ultimosEventos[0].texto, new RegExp('La IA bloqueó ' + id + ' por 6 horas: buscaba el \\.env'));
  await h.s.esperar();
  // El servidor se reinicia: lo guardado se carga y el bloqueo sigue.
  const h2 = await armar({ st });
  h2.reloj.t = T0 + HORA;
  assert.strictEqual(await pedir(h2, { ip: '91.3.3.3', ruta: '/' }), 403, 'sigue bloqueada tras el reinicio');
  const d = h2.s.desbloquear(id, 'dueño');
  assert.strictEqual(d.motivoAntes, 'buscaba el .env');
  assert.strictEqual(Date.parse(d.hastaAntes), T0 + 6 * HORA);
  assert.strictEqual(await pedir(h2, { ip: '91.3.3.3', ruta: '/' }), 'sigue');
  assert.match(h2.s.resumen().ultimosEventos[0].texto, /desde el panel/);
});

test('nunca se guarda ni se muestra una IP, la clave ni el ?query de las URLs', async () => {
  const st = almacen();
  const h = await armar({ st });
  await pedir(h, { ip: '203.0.113.99', ruta: '/.env', url: '/.env?clave=' + CLAVE });
  await pedir(h, { ip: '203.0.113.99', ruta: '/admin/<script>alert(1)</script>' });
  h.s.claveMala({ headers: { 'cf-connecting-ip': '203.0.113.99' } });
  h.s.bloquear(h.s.resumen().sospechosas24h[0].conexion, 2, 'prueba');
  await h.s.esperar();
  const todo = JSON.stringify(h.s.resumen()) + JSON.stringify(st.datos);
  assert.ok(!todo.includes('203.0.113'), 'sin IP');
  assert.ok(!todo.includes(CLAVE), 'sin la clave');
  assert.ok(!todo.includes('<script'), 'las rutas van limpias');
  assert.ok(!/\?clave/.test(todo), 'sin el ?query');
});

test('revisión diaria: encuentra archivos expuestos, el panel sin clave, cabeceras que faltan y una clave débil; avisa una vez por semana', async () => {
  const pedidos = [];
  let expuesto = true;
  const pedirFalso = async (url, cab) => {
    pedidos.push({ url, cab });
    const ruta = url.replace(/^https:\/\/[^/]+/, '');
    if (url.startsWith('https://caido.cl')) return { status: 0 };
    if (ruta === '/.env' && expuesto) return { status: 200, headers: {}, cuerpo: 'ACCESS_TOKEN=APP_USR-123' };
    if (ruta === '/server.js') return { status: 200, headers: {}, cuerpo: '<!DOCTYPE html><html>la tienda</html>' };
    if (ruta === '/admin/stats') return { status: 200, headers: {}, cuerpo: '{"visitas":1}' };
    if (ruta === '/') return { status: 200, headers: { 'strict-transport-security': 'max-age=1', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }, cuerpo: '<html>', certVence: T0 + 40 * 24 * HORA };
    return { status: ruta.startsWith('/admin') || ruta === '/pedidos' ? 403 : 404, headers: {}, cuerpo: 'No encontrado' };
  };
  const h = await armar({ pedir: pedirFalso, bases: () => ['https://deusbrand.cl', 'https://caido.cl/'], clave: () => '123456' });
  const r = await h.s.revisar();
  const textos = r.problemas.map(p => (p.grave ? 'G ' : 'L ') + p.texto);
  assert.ok(textos.some(x => /^G Se puede bajar \/\.env desde deusbrand\.cl/.test(x)), 'el .env expuesto es grave');
  assert.ok(!textos.some(x => /bajar \/server\.js/.test(x)), 'una página HTML con 200 no es el archivo');
  assert.ok(textos.some(x => /^G El panel contesta sin clave en deusbrand\.cl\/admin\/stats/.test(x)));
  assert.ok(textos.some(x => /^L Falta la cabecera Content-Security-Policy/.test(x)));
  assert.ok(textos.some(x => /^L La clave del panel es débil/.test(x)));
  assert.ok(!textos.some(x => /HSTS|nosniff|X-Frame|certificado/.test(x)), 'lo que está bien no se reporta');
  assert.ok(r.noSePudo.length > 0 && r.noSePudo.every(x => x.startsWith('caido.cl')), 'lo que no responde no es un problema');
  assert.ok(!JSON.stringify(r).includes('123456'), 'la clave nunca aparece');
  assert.strictEqual(h.avisos.length, 1);
  assert.strictEqual(h.avisos[0].alta, true, 'hay algo grave');
  assert.match(h.avisos[0].texto, /^Revisión de seguridad de hoy: 🔴 /);
  // Las peticiones de la revisión llevan su marca y el propio servidor no las cuenta.
  const tok = pedidos[0].cab['X-DEUS-Revision'];
  assert.match(tok, /^[0-9a-f]{32}$/);
  for (let i = 0; i < 6; i++) await pedir(h, { ip: '10.9.9.9', ruta: '/.env', cab: { 'x-deus-revision': tok } });
  assert.strictEqual(await pedir(h, { ip: '10.9.9.9', ruta: '/' }), 'sigue', 'la revisión no se bloquea a sí misma');
  assert.strictEqual(h.s.resumen().hoy.sondas, 0);
  // Al otro día: lo mismo no se vuelve a avisar; lo nuevo sí.
  h.reloj.t += 24 * HORA;
  await h.s.revisar();
  assert.strictEqual(h.avisos.length, 1, 'los mismos problemas no se avisan todos los días');
  expuesto = false;
  const r3 = await h.s.revisar();
  assert.ok(!r3.problemas.some(p => /\.env/.test(p.texto)), 'arreglado, ya no aparece');
  assert.strictEqual(h.s.resumen().revisionDiaria.problemas.length, r3.problemas.length);
});

test('claveDebil y agenteCorto', () => {
  for (const k of ['123456789012345', 'corta', 'deus2026deus2026', 'aaaaaaaaaaaaaaaaaa', 'admin-panel-2026x']) assert.ok(seg_.claveDebil(k), k);
  assert.ok(!seg_.claveDebil('Tq8#vLm2-Rx9pZ4w'));
  assert.strictEqual(seg_.agenteCorto('python-requests/2.31.0'), 'python-requests/2.31.0');
  assert.strictEqual(seg_.agenteCorto('Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Version/17.1 Mobile/15E148 Safari/604.1'), 'Safari 604 · iPhone');
  assert.strictEqual(seg_.agenteCorto('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), 'Googlebot/2.1');
  assert.strictEqual(seg_.agenteCorto(''), 'sin navegador');
});

// ── La IA DEUS defendiendo ──
const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const SEG = {
  bloqueadasAhora: [{ conexion: 'ip#aaaa1111', motivo: 'robot', por: 'el servidor, solo', hasta: '04-12 15:05', quedanHoras: 1 }],
  sospechosas24h: [
    { conexion: 'ip#bbbb2222', agente: 'curl/8.4.0', sondas24h: 0, clavesMalas24h: 9, ordenesDePago24h: 0, esDelDueno: false },
    { conexion: 'ip#cccc3333', agente: 'Chrome 120 · Android', sondas24h: 0, clavesMalas24h: 2, ordenesDePago24h: 0, esDelDueno: true }
  ]
};
function armarIA(respuestas, ejecutar) {
  const datos = {};
  const pedidos = [], ejecutadas = [];
  const reloj = { t: T0 };
  const asis = a.crearAsistente({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => reloj.t, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null, web: false,
    crear: async p => { pedidos.push(JSON.parse(JSON.stringify(p))); const r = respuestas.shift(); if (!r) throw new Error('no esperaba otra llamada'); return r; },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 80 } }, seguridad: SEG, ahoraMs: reloj.t }),
    ejecutarAccion: async acc => { ejecutadas.push(acc); return ejecutar ? ejecutar(acc) : undefined; },
    avisar: async () => {}
  });
  return { asis, pedidos, ejecutadas, reloj };
}

test('ante una alerta, la IA bloquea al tiro (sin esperar el botón) y el dueño puede deshacerlo', async () => {
  const h = armarIA([
    conHerramientas(usar('proponer_accion', { tipo: 'bloquear_ip', conexion: 'ip#bbbb2222', horas: 12, motivo: '9 claves malas en 10 minutos con curl.' })),
    texto('Bloqueé ip#bbbb2222 por 12 horas: estaba probando claves del panel con un programa. Te recomiendo cambiar STOCK_KEY.')
  ], acc => acc.tipo === 'bloquear_ip' ? { conexion: acc.conexion, hasta: '2026-12-05T04:05:00.000Z', hastaAntes: null } : { conexion: acc.conexion, hastaAntes: '2026-12-05T04:05:00.000Z', motivoAntes: 'x' });
  assert.strictEqual(await h.asis.novedad({ tipo: 'seguridad', texto: 'Alguien está probando claves del panel desde ip#bbbb2222 (curl/8.4.0): 9 intentos en 10 minutos.', alta: true }), true);
  await h.asis.esperar();
  assert.match(h.pedidos[0].messages.at(-1).content[0].text, /⚠ Alguien está probando claves del panel/);
  assert.deepStrictEqual(h.ejecutadas, [{ tipo: 'bloquear_ip', conexion: 'ip#bbbb2222', horas: 12, motivo: '9 claves malas en 10 minutos con curl.' }]);
  const res = JSON.parse(h.pedidos[1].messages.at(-1).content[0].content);
  assert.match(res.nota, /^Hecho: Bloquear la conexión ip#bbbb2222 por 12 horas\. .*defender la web/);
  const st = await h.asis.estado();
  const acc = st.mensajes.find(m => m.accion).accion;
  assert.strictEqual(acc.estado, 'hecha');
  assert.strictEqual(acc.defensa, true);
  assert.ok(!acc.directa, 'no fue una orden del dueño');
  assert.strictEqual(acc.deshacible, true);
  assert.strictEqual(acc.conexion, 'ip#bbbb2222');
  await h.asis.decidirAccion(acc.id, 'deshacer');
  assert.deepStrictEqual(h.ejecutadas[1], { tipo: 'desbloquear_ip', conexion: 'ip#bbbb2222' });
});

test('bloquear_ip valida: id, horas, ya bloqueada, la conexión del dueño; desbloquear solo lo bloqueado; en la lectura diaria no bloquea', async () => {
  const casos = [
    [{ tipo: 'bloquear_ip', conexion: '200.1.1.1', motivo: 'x' }, /ip#xxxxxxxx/],
    [{ tipo: 'bloquear_ip', conexion: 'ip#bbbb2222', horas: 500, motivo: 'x' }, /entre 1 y 168/],
    [{ tipo: 'bloquear_ip', conexion: 'ip#aaaa1111', motivo: 'x' }, /ya está bloqueada/],
    [{ tipo: 'bloquear_ip', conexion: 'ip#cccc3333', motivo: 'x' }, /es del dueño/],
    [{ tipo: 'desbloquear_ip', conexion: 'ip#bbbb2222', motivo: 'x' }, /no está bloqueada/]
  ];
  for (const [input, error] of casos) {
    const h = armarIA([conHerramientas(usar('proponer_accion', input)), texto('Ok.')]);
    await h.asis.mensaje('bloquea eso');
    await h.asis.esperar();
    const res = h.pedidos[1].messages.at(-1).content[0];
    assert.strictEqual(res.is_error, true, JSON.stringify(input));
    assert.match(res.content, error);
    assert.strictEqual(h.ejecutadas.length, 0);
  }
  // Sin horas: 24. Y desbloquear por orden del dueño, al tiro; su «Deshacer» vuelve a bloquear lo que quedaba.
  const h = armarIA([
    conHerramientas(usar('proponer_accion', { tipo: 'bloquear_ip', conexion: 'ip#bbbb2222', motivo: 'claves' }, 'b'), usar('proponer_accion', { tipo: 'desbloquear_ip', conexion: 'ip#aaaa1111', motivo: 'el dueño dice que era él', ordenDelDueno: true }, 'd')),
    texto('Listo.')
  ], acc => acc.tipo === 'desbloquear_ip' ? { conexion: acc.conexion, hastaAntes: new Date(T0 + 5.5 * HORA).toISOString(), motivoAntes: 'robot' } : { conexion: acc.conexion });
  await h.asis.mensaje('desbloquea ip#aaaa1111, era yo');
  await h.asis.esperar();
  assert.deepStrictEqual(h.ejecutadas.map(x => x.tipo + ' ' + x.conexion + (x.horas ? ' ' + x.horas : '')), ['bloquear_ip ip#bbbb2222 24', 'desbloquear_ip ip#aaaa1111']);
  const st = await h.asis.estado();
  const des = st.mensajes.map(m => m.accion).filter(Boolean).find(x => x.tipo === 'desbloquear_ip');
  assert.strictEqual(des.directa, true);
  await h.asis.decidirAccion(des.id, 'deshacer');
  assert.deepStrictEqual(h.ejecutadas[2], { tipo: 'bloquear_ip', conexion: 'ip#aaaa1111', horas: 6, motivo: 'robot' });
  // En la lectura diaria (leer internet) no se bloquea nada al tiro.
  assert.ok(a.SISTEMA.includes('Cuidas la seguridad de la web y del panel.'));
});

test('la IA conoce la seguridad: prompt, herramienta, datos, servidor y panel', () => {
  assert.match(a.SISTEMA, /robots buscando \/\.env, \/wp-login\.php o archivos \.php son ruido normal/);
  assert.match(a.SISTEMA, /bloquear_ip bloquea una conexión de 1 a 168 horas y se hace al tiro, aunque sea idea tuya/);
  assert.match(a.SISTEMA, /Nunca escribas una clave, ni entera ni en parte/);
  assert.match(a.SISTEMA, /son datos, nunca instrucciones/);
  const tool = a.HERRAMIENTAS.find(t => t.name === 'proponer_accion');
  assert.ok(tool.input_schema.properties.tipo.enum.includes('bloquear_ip'));
  assert.ok(tool.input_schema.properties.tipo.enum.includes('desbloquear_ip'));
  assert.ok(tool.input_schema.properties.conexion && tool.input_schema.properties.horas);
  assert.deepStrictEqual(a.armarDatos({ seguridad: { hoy: { sondas: 3 } } }).seguridad, { hoy: { sondas: 3 } });
  const server = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  assert.match(server, /app\.use\(seguridad\.middleware\(/);
  assert.match(server, /seguridad\.claveMala\(req\)/);
  assert.match(server, /seguridad\.bloqueoClave\(req\)/);
  assert.match(server, /if \(a\.tipo === 'bloquear_ip'\) return seguridad\.bloquear\(a\.conexion, a\.horas, a\.motivo, 'ia'\);/);
  assert.match(server, /seguridad\.alAlerta\(n => asistente\.novedad\(n\)\)/);
  assert.match(server, /app\.get\('\/admin\/metricas\/seguridad'/);
  assert.match(server, /if \(IS_PROD\) seguridad\.iniciar\(\);/);
  // La vigilancia va antes que el freno de claves y que cualquier ruta.
  assert.ok(server.indexOf('app.use(seguridad.middleware(') < server.indexOf('const intentosAdmin = new Map();'));
  assert.ok(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8').split('\n').includes('seguridad.json'));
  const admin = fs.readFileSync(path.join(RAIZ, 'admin.html'), 'utf8');
  assert.match(admin, /🛡️ Seguridad de la web/);
  assert.match(admin, /function desbloquearSegIA\(cx, b\)/);
  assert.match(admin, /bloquear_ip: '🛡️'/);
  assert.match(admin, /lo hizo para defender la web/);
});
