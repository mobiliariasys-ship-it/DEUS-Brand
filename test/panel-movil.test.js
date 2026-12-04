// Panel (admin.html) en el celular: la clave guardada no se pierde cuando el
// servidor está despertando, la campanita no se esconde en iPhone y el panel
// se puede instalar en la pantalla de inicio (requisito de Apple para avisos).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const raiz = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'admin.html'), 'utf8');

function extraer(nombre) {
  const i = html.indexOf('function ' + nombre + '(');
  assert.ok(i >= 0, 'falta ' + nombre);
  let k = html.indexOf('{', i), n = 0;
  for (; k < html.length; k++) {
    if (html[k] === '{') n++;
    else if (html[k] === '}' && --n === 0) break;
  }
  return html.slice(i, k + 1);
}

const ctx = {};
vm.runInNewContext(extraer('respuestaStats'), ctx);
const resp = (status, cuerpo) => ({
  status, ok: status >= 200 && status < 300,
  json: () => typeof cuerpo === 'string' ? Promise.reject(new SyntaxError('no es JSON')) : Promise.resolve(cuerpo)
});
const motivo = p => p.then(() => 'ok', e => e.message);

test('solo el 403 «Clave incorrecta» del servidor cuenta como clave mala', async () => {
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(403, { error: 'Clave incorrecta' }))), 'clave');
});

test('el 404/502 de Render despertando o publicando no borra la clave', async () => {
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(404, '<h1>Error</h1>'))), 'red');
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(502, '<h1>Bad gateway</h1>'))), 'red');
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(503, { error: 'x' }))), 'red');
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(403, '<html>bloqueado</html>'))), 'red');
});

test('servidor sin STOCK_KEY y bloqueo por intentos se distinguen', async () => {
  assert.strictEqual(await motivo(ctx.respuestaStats(resp(404, { error: 'No disponible' }))), 'sin-clave');
  const e = await ctx.respuestaStats(resp(429, { error: 'Demasiados intentos. Espera 15 minutos.' })).catch(x => x);
  assert.strictEqual(e.message, 'red');
  assert.match(e.detalle, /Demasiados intentos/);
});

test('una respuesta buena devuelve los datos', async () => {
  const d = await ctx.respuestaStats(resp(200, { hoy: { ventas: 1 } }));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(d)), { hoy: { ventas: 1 } });
});

test('la clave se borra solo en borrarClave(), y localStorage va con try/catch', () => {
  const borra = html.match(/localStorage\.removeItem\('deus-admin-key'\)/g) || [];
  assert.strictEqual(borra.length, 1);
  assert.match(extraer('borrarClave'), /try\{/);
  assert.match(extraer('leerClave'), /try\{/);
  assert.doesNotMatch(html, /var clave=localStorage/);
});

test('en iPhone la campanita se ve y explica cómo activar el aviso', () => {
  const pintar = extraer('pintarAvisoBtn');
  assert.doesNotMatch(pintar, /display\s*=\s*'none'/);
  assert.match(extraer('activarAvisoVentas'), /alert\(avisoNoSoportado\(\)\)/);
  assert.match(extraer('avisoNoSoportado'), /Agregar a inicio/);
});

test('el panel se puede instalar en la pantalla de inicio', () => {
  assert.match(html, /<link rel="manifest" href="\/admin\.webmanifest">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/img\/panel-icono-180\.png">/);
  const m = JSON.parse(fs.readFileSync(path.join(raiz, 'admin.webmanifest'), 'utf8'));
  assert.strictEqual(m.display, 'standalone');
  assert.strictEqual(m.start_url, '/admin.html');
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(raiz, i.src)), 'falta ' + i.src);
  assert.ok(fs.existsSync(path.join(raiz, 'img/panel-icono-180.png')));
});

test('con el celular de lado el menú pasa a la barra horizontal', () => {
  assert.match(html, /@media\(max-width:820px\),\(max-height:520px\) and \(pointer:coarse\)\{\n\s*\.shell\{flex-direction:column;\}/);
});
