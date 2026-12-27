'use strict';
// La portada liviana (el dueño, 27-dic-2026: «arregla la velocidad a 1, 2 segundos con la señal lenta»): la copia que se
// entrega en «/» pesa menos y dice y hace lo mismo que index.html; la foto va antes que los píxeles y el teléfono guarda
// fotos y letras. Ver services/pagina.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const terser = require('terser');
const P = require('../services/pagina');
const RAIZ = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const COPIA = P.armar(), LIVIANA = COPIA.html.toString();

test('pesa menos de 125 KB comprimida y descomprime a lo mismo', () => {
  assert.ok(COPIA.br.length < 125 * 1024, 'pesa ' + Math.round(COPIA.br.length / 1024) + ' KB: con señal lenta la foto espera a que baje entera');
  assert.strictEqual(zlib.brotliDecompressSync(COPIA.br).toString(), LIVIANA);
  assert.strictEqual(zlib.gunzipSync(COPIA.gzip).toString(), LIVIANA);
});

test('mismo contenido: etiquetas, ids, textos, funciones y datos para Google', () => {
  const sinCom = HTML.replace(/<!--[\s\S]*?-->/g, '');
  const ids = h => [...h.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(ids(LIVIANA).length, ids(sinCom).length);
  const fuera = h => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, '');
  const texto = h => fuera(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.strictEqual(texto(LIVIANA), texto(HTML));
  assert.strictEqual((fuera(LIVIANA).match(/<[a-z]/g) || []).length, (fuera(HTML).match(/<[a-z]/g) || []).length);
  const json = h => [...h.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.deepStrictEqual(json(LIVIANA), json(HTML));
  const fn = h => new Set([...h.matchAll(/function ([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  const faltan = [...fn(sinCom.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))].filter(x => !fn(LIVIANA).has(x));
  assert.deepStrictEqual(faltan, []);
});

test('achicar no toca lo que va entre comillas, ni pega palabras, ni rompe un script que no entiende', () => {
  assert.strictEqual(P.achicarCss('/* a */ .x::before { content: "a  { b ; c";  color : red ; }\n .y{ }'), '.x::before{content: "a  { b ; c";color : red;}.y{}');
  assert.strictEqual(P.achicar('<b>uno</b> <i>dos</i>\n   <u>tres</u><!-- fuera <script>x</script> -->'), '<b>uno</b> <i>dos</i>\n<u>tres</u>');
  assert.strictEqual(P.achicar('<textarea>  a\n   b </textarea>'), '<textarea>  a\n   b </textarea>');
  assert.strictEqual(P.achicar('<script>esto no es {{ código</script>', { terser }), '<script>esto no es {{ código</script>');
  assert.match(P.achicar('<script>// nota\nvar a = "// no es nota <!-- -->"; function saluda(nombre) { return nombre }</script>', { terser }), /^<script>var a="\/\/ no es nota <!-- -->";function saluda\(nombre\)\{return nombre\}<\/script>$|^<script>var a=/);
  assert.strictEqual(P.sana('<html></html>', HTML), false);
});

function pedir(portada, cab = {}, method = 'GET') {
  const r = { cab: {}, cuerpo: null, sigue: false };
  const acepta = String(cab['accept-encoding'] || '');
  portada.entregar({ method, acceptsEncodings: x => (acepta.includes(x) ? x : false) },
    { set: (a, b) => { if (typeof a === 'object') Object.assign(r.cab, a); else r.cab[a] = b; }, end: b => { r.cuerpo = b || null; } }, () => { r.sigue = true; });
  return r;
}
test('entrega la copia según lo que entiende el navegador, sin guardarla; si algo falla sigue la normal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagina-')), archivo = path.join(dir, 'index.html');
  fs.writeFileSync(archivo, 'uno');
  let n = 0;
  const p = P.crear({ archivo, armarFuera: async () => { n++; return P.comprimir('<html>copia ' + n + '</html>'); } });
  assert.strictEqual(pedir(p).sigue, true, 'mientras se arma, la normal');
  await new Promise(r => setTimeout(r, 20));
  const br = pedir(p, { 'accept-encoding': 'gzip, deflate, br' });
  assert.strictEqual(br.cab['Content-Encoding'], 'br');
  assert.strictEqual(zlib.brotliDecompressSync(br.cuerpo).toString(), '<html>copia 1</html>');
  assert.match(br.cab['Cache-Control'], /no-store/);
  assert.strictEqual(pedir(p, { 'accept-encoding': 'gzip' }).cab['Content-Encoding'], 'gzip');
  assert.strictEqual(pedir(p).cuerpo.toString(), '<html>copia 1</html>');
  assert.strictEqual(pedir(p, {}, 'HEAD').cuerpo, null);
  fs.writeFileSync(archivo, 'dos'); fs.utimesSync(archivo, new Date(), new Date(Date.now() + 5000));
  assert.strictEqual(pedir(p).sigue, true, 'cambió index.html: no entrega la vieja');
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(pedir(p).cuerpo.toString(), '<html>copia 2</html>');
  const mala = P.crear({ archivo, armarFuera: async () => { throw new Error('sin memoria'); } });
  assert.strictEqual(await mala.preparar(), false);
  assert.strictEqual(pedir(mala).sigue, true);
});

test('la copia de verdad se arma en otro proceso', async () => {
  const p = P.crear();
  assert.strictEqual(await p.preparar(), true);
  assert.strictEqual(pedir(p, { 'accept-encoding': 'br' }).cuerpo.length, COPIA.br.length);
});

test('por turnos: la foto, después Meta, y al final Google y TikTok; no se pierde lo que se registra antes', () => {
  const cabeza = HTML.slice(0, HTML.indexOf('</head>'));
  assert.ok(cabeza.indexOf('window.deusTrasFoto=') < cabeza.indexOf('googletagmanager.com/gtm.js'));
  assert.strictEqual((cabeza.match(/deusTrasFoto\(function\(\)/g) || []).length, 3, 'los tres esperan');
  assert.match(cabeza, /t\.onload=t\.onerror=deusTrasMeta;deusTrasFoto\(function\(\)\{s\.parentNode\.insertBefore\(t,s\)\}\)\}\(window, document,'script',\n'https:\/\/connect\.facebook\.net/, 'Meta va en el primer turno');
  const i = cabeza.indexOf('(function(){var cola=[['), js = cabeza.slice(i, cabeza.indexOf('</script>', i));
  const nueva = () => {
    const oyen = {}, reloj = [], vistos = [], window = {};
    new Function('window', 'document', 'setTimeout', js)(window, { addEventListener: (e, f) => { oyen[e] = f; }, removeEventListener: e => { delete oyen[e]; } }, (f, ms) => reloj.push([f, ms]));
    window.deusTrasFoto(() => vistos.push('google'), 1); window.deusTrasFoto(() => vistos.push('meta')); window.deusTrasFoto(() => vistos.push('tiktok'), 1);
    return { oyen, reloj, vistos, window };
  };
  const img = (clase, src) => ({ target: { classList: { contains: c => c === clase }, currentSrc: src } });
  const a = nueva();
  a.oyen.load(img('logo', '/img/logo.svg')); a.oyen.load(img('slide', 'data:image/gif;base64,R0'));
  assert.deepStrictEqual(a.vistos, [], 'ni el logo ni el GIF vacío de los otros colores cuentan');
  a.oyen.load(img('slide', 'https://deusbrand.cl/img/portada/negra-800.webp'));
  assert.deepStrictEqual(a.vistos, ['meta']);
  a.window.deusTrasMeta();
  assert.deepStrictEqual(a.vistos, ['meta', 'google', 'tiktok']);
  a.reloj.forEach(r => r[0]()); a.window.deusTrasFoto(() => a.vistos.push('tarde'), 1);
  assert.deepStrictEqual(a.vistos, ['meta', 'google', 'tiktok', 'tarde'], 'una sola vez cada uno');
  // Si la foto no llega nunca, o Meta está bloqueado, parten igual.
  const b = nueva(); assert.ok(b.reloj[0][1] <= 2500); b.reloj[0][0]();
  assert.deepStrictEqual(b.vistos, ['meta']); assert.ok(b.reloj[1][1] <= 2000); b.reloj[1][0]();
  assert.deepStrictEqual(b.vistos, ['meta', 'google', 'tiktok']);
  assert.ok(cabeza.includes("fbq('track', 'PageView');"));
});

test('la foto principal y las letras son livianas', () => {
  const kb = f => fs.statSync(path.join(RAIZ, f)).size / 1024;
  for (const c of ['negra', 'gris', 'rosada']) {
    assert.ok(kb(`img/portada/${c}-800.webp`) < 62, `${c}-800 pesa ${Math.round(kb(`img/portada/${c}-800.webp`))} KB`);
    assert.ok(kb(`img/portada/${c}-1200.webp`) < 130);
  }
  assert.ok(!HTML.includes('dm-sans-600-'), 'la 600 es el mismo archivo que la 400: no se baja dos veces');
  assert.ok(kb('fonts/michroma-400-may.woff2') < 8);
});

test('el teléfono guarda fotos y letras; las páginas y los programas, nunca', () => {
  assert.match(P.guardarPor('/x/img/portada/negra-800.webp', '/img/portada/negra-800.webp?v=18'), /max-age=31536000, immutable/);
  assert.match(P.guardarPor('/x/img/resena-pedro.webp', '/img/resena-pedro.webp'), /max-age=604800$/);
  assert.match(P.guardarPor('/x/fonts/dm-sans-400-lat.woff2'), /31536000, immutable/);
  for (const f of ['/x/resena.html', '/x/admin.html']) assert.match(P.guardarPor(f), /no-store/);
  for (const f of ['/x/sw-avisos.js', '/x/deus-starken.user.js', '/x/datos.js', '/x/llms.txt']) assert.strictEqual(P.guardarPor(f), '');
});

test('en el computador la foto cabe entera bajo el menú, y los textos van en chileno', () => {
  assert.match(HTML, /@media\(min-width:861px\)\{main\{padding-top:18px;\}\.detail\{align-items:start;\}/);
  assert.match(HTML, /\.gal-slider\{align-self:start;justify-self:center;width:min\(100%,max\(420px,calc\(\(100vh - 178px\) \* 1200 \/ 1306\)\)\);\}/);
  const visible = (HTML + fs.readFileSync(path.join(RAIZ, 'equipo.html'), 'utf8')).replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  assert.doesNotMatch(visible, /\b(?:Girá|Girala|Elegí|Escribí|Agregá|Pasale|Mirá|Probá|Tocá)(?![a-záéíóúñ])/);
});
