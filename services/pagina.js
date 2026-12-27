'use strict';
// La portada, liviana (pedido del dueño, 27-dic-2026: «arregla la velocidad a 1, 2 segundos con la señal lenta, o con
// wifi, a veces igual pasa»).
//
// index.html pesa 740 KB (222 KB comprimido): un tercio son comentarios y espacios, y la foto principal espera a que
// baje entero. Acá se arma una copia sin comentarios ni espacios de más, comprimida al máximo (~105 KB), y esa es la
// que se entrega en «/». index.html se sigue editando igual que siempre: esta copia se hace sola cada vez que el
// servidor parte, o si el archivo cambia.
//
// - No cambia lo que se ve ni lo que hace: al código no se le cambian nombres ni orden (terser sin «compress» ni
//   «mangle»). Si un pedazo no se puede achicar, va tal cual.
// - Se arma en un proceso aparte, que se cierra al terminar: la memoria que usa no queda en el servidor de la tienda.
// - Mientras no está lista, o si algo falla, se entrega index.html como antes.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { fork } = require('child_process');

const ARCHIVO = path.join(__dirname, '..', 'index.html');
const TOPE_MS = 60000;

// Comentarios y espacios del CSS. Lo que va entre comillas no se toca.
function achicarCss(css) {
  return css.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\/\*[\s\S]*?\*\/|\s*([{};])\s*|\s+/g,
    (m, comillas, signo) => comillas || signo || (m.startsWith('/*') ? '' : ' ')).trim();
}

function achicarJs(js, terser) {
  if (!terser) return js;
  try {
    const r = terser.minify_sync(js, { compress: false, mangle: false, format: { comments: false, inline_script: true } });
    return typeof r.code === 'string' && !r.error ? r.code : js;
  } catch (e) { return js; }
}

// Un trozo por vez, en el orden en que los lee el navegador: comentario, script, estilo, texto que respeta sus
// espacios (textarea, pre) y lo demás.
const TROZOS = /(<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<textarea\b[\s\S]*?<\/textarea>|<pre\b[\s\S]*?<\/pre>)/;
function achicar(html, { terser = null } = {}) {
  return html.split(TROZOS).map(t => {
    if (t.startsWith('<!--')) return '';
    if (/^<(?:textarea|pre)\b/.test(t)) return t;
    let m = /^(<style\b[^>]*>)([\s\S]*)(<\/style>)$/.exec(t);
    if (m) return m[1] + achicarCss(m[2]) + m[3];
    m = /^(<script\b([^>]*)>)([\s\S]*)(<\/script>)$/.exec(t);
    if (m) {
      if (!m[3].trim()) return t;
      if (/type="application\/(?:ld\+)?json"/.test(m[2])) {
        try { return m[1] + JSON.stringify(JSON.parse(m[3])).replace(/<\//g, '<\\/') + m[4]; } catch (e) { return t; }
      }
      return m[1] + achicarJs(m[3], terser) + m[4];
    }
    // Entre etiquetas siempre queda un espacio o un salto: dos palabras no se pegan.
    return t.replace(/>\s+</g, e => (e.includes('\n') ? '>\n<' : '> <')).replace(/[ \t]*\n\s*/g, '\n');
  }).join('');
}

function comprimir(html) {
  const b = Buffer.from(html, 'utf8'), k = zlib.constants;
  return {
    html: b,
    br: zlib.brotliCompressSync(b, { params: { [k.BROTLI_PARAM_QUALITY]: 11, [k.BROTLI_PARAM_MODE]: k.BROTLI_MODE_TEXT, [k.BROTLI_PARAM_SIZE_HINT]: b.length } }),
    gzip: zlib.gzipSync(b, { level: 9 }),
    etag: '"' + crypto.createHash('sha1').update(b).digest('hex').slice(0, 20) + '"'
  };
}

// Lo que no puede faltar en la copia: si falta algo, no se usa.
function sana(html, original) {
  return html.length > original.length * 0.4 && html.length <= original.length &&
    ['id="stickyBuy"', 'id="galSlider"', 'abrirCheckout', 'fbevents.js', '</html>'].every(x => html.includes(x)) &&
    (html.match(/<script\b/g) || []).length === (original.replace(/<!--[\s\S]*?-->/g, '').match(/<script\b/g) || []).length;
}

function armar(archivo = ARCHIVO) {
  const original = fs.readFileSync(archivo, 'utf8');
  let terser = null;
  try { terser = require('terser'); } catch (e) { console.warn('[pagina] sin terser: el código va con sus comentarios'); }
  const html = achicar(original, { terser });
  if (!sana(html, original)) throw new Error('a la copia liviana le falta algo');
  return comprimir(html);
}

function crear({ archivo = ARCHIVO, armarFuera = enOtroProceso } = {}) {
  let copia = null, de = 0, armando = 0;
  const fecha = () => { try { return fs.statSync(archivo).mtimeMs; } catch (e) { return 0; } };
  function preparar() {
    const f = fecha();
    if (!f || armando === f || de === f) return Promise.resolve(!!copia);
    armando = f;
    return armarFuera(archivo)
      .then(c => { copia = c; de = f; console.log(`[pagina] portada liviana lista: ${Math.round(c.br.length / 1024)} KB`); return true; })
      .catch(e => { console.error('[pagina] sigue la portada normal:', e.message); return false; });
  }
  function entregar(req, res, next) {
    if (!copia || de !== fecha()) { preparar(); return next(); }
    // La portada nunca se guarda en el teléfono: siempre se ve la última versión.
    res.set({
      'Content-Type': 'text/html; charset=UTF-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache', Expires: '0',
      ETag: copia.etag, Vary: 'Accept-Encoding'
    });
    const forma = req.acceptsEncodings('br') ? 'br' : req.acceptsEncodings('gzip') ? 'gzip' : '';
    if (forma) res.set('Content-Encoding', forma);
    const cuerpo = forma === 'br' ? copia.br : forma === 'gzip' ? copia.gzip : copia.html;
    res.set('Content-Length', String(cuerpo.length));
    if (req.method === 'HEAD') return res.end();
    res.end(cuerpo);
  }
  return { preparar, entregar };
}

function enOtroProceso(archivo) {
  return new Promise((ok, mal) => {
    const hijo = fork(__filename, [archivo], { serialization: 'advanced', execArgv: ['--max-old-space-size=192'] });
    const reloj = setTimeout(() => { hijo.kill('SIGKILL'); mal(new Error('demoró demasiado')); }, TOPE_MS);
    reloj.unref();
    hijo.once('message', m => { clearTimeout(reloj); m.error ? mal(new Error(m.error)) : ok({ ...m, html: Buffer.from(m.html), br: Buffer.from(m.br), gzip: Buffer.from(m.gzip) }); });
    hijo.once('error', e => { clearTimeout(reloj); mal(e); });
    hijo.once('exit', c => { clearTimeout(reloj); mal(new Error('el proceso se cerró (' + c + ')')); });
  });
}

// ── Cuánto guarda el teléfono cada archivo ──
// Eran las reglas de netlify.toml, que quedaron sin efecto cuando la web pasó a salir directo del servidor: desde
// entonces cada visita volvía a preguntar por cada foto y cada letra. Una foto que cambia va con otro nombre o con otro
// ?v=, nunca encima de una publicada.
const DIA = 86400;
function guardarPor(ruta, url = '') {
  if (/\.html$/i.test(ruta)) return 'no-cache, no-store, must-revalidate';
  if (/[\\/]fonts[\\/]/.test(ruta)) return `public, max-age=${365 * DIA}, immutable`;
  if (/\.(?:webp|png|jpe?g|svg|gif|avif|ico|mp4|webm|woff2?)$/i.test(ruta)) {
    return /[?&]v=\w/.test(url) ? `public, max-age=${365 * DIA}, immutable` : `public, max-age=${7 * DIA}`;
  }
  return '';
}

module.exports = { achicar, achicarCss, armar, comprimir, crear, guardarPor, sana };

if (require.main === module && process.send) {
  try { process.send(armar(process.argv[2]), () => process.exit(0)); }
  catch (e) { process.send({ error: e.message }, () => process.exit(1)); }
}
