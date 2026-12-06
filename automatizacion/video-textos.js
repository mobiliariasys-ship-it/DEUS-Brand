#!/usr/bin/env node
'use strict';
// Monta los textos del «Video del día DEUS» sobre el clip que hace Higgsfield
// (pedido del dueño, 6-dic-2026: videos de deporte con texto animado, números
// dorados sin abusar y «todo bien hecho, como especialista en Canva»).
//
// Lo baja y lo corre la tarea programada del video (ver COMO_VIDEO en
// services/ideas-anuncios.js); el servidor lo entrega en
// GET /admin/metricas/video-del-dia/video-textos.js. Solo usa ffmpeg y ffprobe.
//
// Uso:  node video-textos.js plan.json
// plan.json:
// {
//   "entrada": "clip.mp4", "salida": "final.mp4",
//   "fuentes": ".",                       // carpeta con Michroma-Regular.ttf
//   "letra": "Michroma",                  // opcional
//   "alto": 0.36,                         // opcional: altura de las frases (0,2 arriba a 0,75 abajo); cada frase puede traer el suyo
//   "frases": [ { "desde": 0, "hasta": 2.2, "texto": "POV: TU PRIMER CERRO DEL AÑO", "clave": "CERRO" }, ... ],
//   "cierre": { "desde": 7.6, "precio": "$68.990", "linea": "ENVÍO GRATIS · 2 CORREAS", "marca": "DEUS BAND" }
// }
// Deja <salida> (1080 de ancho, listo para historias y reels) y
// <salida sin .mp4>-mosaico.jpg (6 cuadros, para revisarlo de un vistazo).
//
// Estilo: letra ancha en negrita (Michroma engrosada, lo más parecido gratis a
// Eurostile Bold Extended); cada frase aparece palabra por palabra (se enfoca y se estira hacia
// arriba), la palabra «clave» va más grande y las cifras van en dorado
// (#D4AF37) con borde café oscuro; el resto en blanco con borde negro. El
// cierre oscurece el video y muestra la marca, el precio grande en dorado con
// brillo y una línea espaciada entre dos filetes finos.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BLANCO = '&HFFFFFF&', NEGRO = '&H101010&';
const DORADO = '&H37AFD4&', CAFE = '&H0B1A2A&';   // #D4AF37 y #2A1A0B en el orden de ASS (azul, verde, rojo)

// Texto seguro para ASS: sin llaves, barras ni saltos de línea.
const limpio = s => String(s == null ? '' : s).replace(/[{}\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
const esCifra = p => /\d/.test(p);
const normal = p => limpio(p).toUpperCase().replace(/[^\p{L}\p{N}$%]/gu, '');
function hora(s) {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sg = Math.floor(cs / 100) % 60, c = cs % 100;
  return h + ':' + String(m).padStart(2, '0') + ':' + String(sg).padStart(2, '0') + '.' + String(c).padStart(2, '0');
}
const r1 = n => Math.round(n * 10) / 10;

function medir(archivo) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', archivo]).toString());
  const v = (j.streams || []).find(s => s.codec_type === 'video');
  if (!v) throw new Error('El archivo de entrada no tiene video.');
  return { ancho: v.width, alto: v.height, dur: Number(j.format && j.format.duration) || Number(v.duration) || 0, audio: (j.streams || []).some(s => s.codec_type === 'audio') };
}

// Arma el archivo .ass con todas las frases y el cierre.
function armarASS(plan, W, H, dur) {
  const letra = limpio(plan.letra) || 'Michroma';
  const base = Math.round(W * 0.08);                  // letra de las frases (~86 px a 1080)
  // Altura de las frases (0 = arriba, 1 = abajo): por defecto sobre el centro, lejos de
  // los botones de Instagram (arriba y abajo) y de la muñeca, que suele ir más abajo.
  const alto = v => { const n = Number(v); return Number.isFinite(n) ? Math.min(0.75, Math.max(0.2, n)) : null; };
  const altoPlan = alto(plan.alto) || 0.36;
  const avisos = [];
  const ev = [];
  const linea = (capa, desde, hasta, texto) => ev.push('Dialogue: ' + capa + ',' + hora(desde) + ',' + hora(hasta) + ',Base,,0,0,0,,' + texto);

  (Array.isArray(plan.frases) ? plan.frases : []).forEach((f, n) => {
    const desde = Number(f.desde), hasta = Number(f.hasta);
    const palabras = limpio(f.texto).split(' ').filter(Boolean);
    if (!palabras.length || !(hasta > desde)) { avisos.push('La frase ' + (n + 1) + ' no tiene texto o sus tiempos están mal: la salto.'); return; }
    if (hasta > dur + 0.05) avisos.push('La frase ' + (n + 1) + ' termina después del final del video.');
    const claves = new Set(limpio(f.clave).split(' ').map(normal).filter(Boolean));
    const cifras = palabras.filter(esCifra).length;
    if (cifras > 1) avisos.push('La frase ' + (n + 1) + ' tiene ' + cifras + ' cifras doradas: con una basta.');
    // Palabra por palabra en la primera mitad de la frase (como mucho 0,28 s entre una y otra).
    const paso = Math.min(0.28, ((hasta - desde) * 0.5) / palabras.length);
    const txt = palabras.map((p, k) => {
      const ms = Math.round(k * paso * 1000);
      const grande = claves.has(normal(p));
      const fs_ = grande ? Math.round(base * 1.42) : base;
      const color = esCifra(p) ? '\\c' + DORADO + '\\3c' + CAFE : '\\c' + BLANCO + '\\3c' + NEGRO;
      return '{\\fs' + fs_ + color + '\\bord' + r1(fs_ * 0.075) + '\\alpha&HFF&\\fscy55\\blur3\\t(' + ms + ',' + (ms + 150) + ',\\alpha&H00&\\fscy100\\blur0.6)}' + p;
    }).join(' ');
    linea(3, desde, hasta, '{\\an5\\pos(' + Math.round(W / 2) + ',' + Math.round(H * (alto(f.alto) || altoPlan)) + ')\\fad(0,140)}' + txt);
  });

  const c = plan.cierre;
  if (c && Number.isFinite(Number(c.desde))) {
    const d = Number(c.desde), fin = Math.max(d + 0.5, dur), cx = Math.round(W / 2);
    // El video se oscurece.
    linea(0, d, fin, '{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H000000&\\1a&HFF&\\t(0,350,\\1a&H5A&)\\p1}m 0 0 l ' + W + ' 0 ' + W + ' ' + H + ' 0 ' + H + '{\\p0}');
    const marca = limpio(c.marca || 'DEUS BAND');
    if (marca) linea(2, d, fin, '{\\an5\\pos(' + cx + ',' + Math.round(H * 0.385) + ')\\fs' + Math.round(base * 0.46) + '\\fsp' + Math.round(base * 0.3) + '\\c' + BLANCO + '\\bord0\\shad0\\alpha&HFF&\\t(80,380,\\alpha&H30&)}' + marca);
    const precio = limpio(c.precio);
    if (precio) {
      const fp = Math.round(base * 1.75), y = Math.round(H * 0.47);
      const pop = '\\fscx72\\fscy72\\t(150,420,\\fscx100\\fscy100)';
      // Brillo dorado detrás del precio y el precio encima.
      linea(1, d, fin, '{\\an5\\pos(' + cx + ',' + y + ')\\fs' + fp + '\\c' + DORADO + '\\3c' + DORADO + '\\bord' + r1(fp * 0.16) + '\\blur' + r1(fp * 0.22) + '\\shad0\\alpha&HFF&\\t(150,500,\\alpha&HB4&)' + pop + '}' + precio);
      linea(2, d, fin, '{\\an5\\pos(' + cx + ',' + y + ')\\fs' + fp + '\\c' + DORADO + '\\3c' + CAFE + '\\bord' + r1(fp * 0.06) + '\\shad' + r1(fp * 0.035) + '\\alpha&HFF&\\t(150,320,\\alpha&H00&)' + pop + '}' + precio);
    }
    const txtLinea = limpio(c.linea);
    if (txtLinea) {
      const y = Math.round(H * 0.555), largo = Math.round(W * 0.74), gruesa = Math.max(2, Math.round(W / 540));
      linea(2, d, fin, '{\\an5\\pos(' + cx + ',' + y + ')\\fs' + Math.round(base * 0.48) + '\\fsp' + Math.round(base * 0.08) + '\\c' + BLANCO + '\\3c' + NEGRO + '\\bord' + r1(base * 0.03) + '\\shad0\\alpha&HFF&\\t(480,780,\\alpha&H00&)}' + txtLinea);
      // Dos filetes finos, arriba y abajo de la línea.
      [-1, 1].forEach(s => linea(2, d, fin, '{\\an5\\pos(' + cx + ',' + Math.round(y + s * base * 0.62) + ')\\bord0\\shad0\\1c' + DORADO + '\\1a&HFF&\\t(480,780,\\1a&H20&)\\p1}m 0 0 l ' + largo + ' 0 ' + largo + ' ' + gruesa + ' 0 ' + gruesa + '{\\p0}'));
    }
  }

  const ass = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: ' + W, 'PlayResY: ' + H, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Base,' + letra + ',' + base + ',&H00FFFFFF,&H00FFFFFF,&H00101010,&H8C000000,-1,0,0,0,100,100,0,0,1,' + r1(base * 0.075) + ',' + r1(base * 0.04) + ',5,' + Math.round(W * 0.07) + ',' + Math.round(W * 0.07) + ',0,1',
    '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ].concat(ev).join('\n') + '\n';
  return { ass, avisos };
}

function main() {
  const archivoPlan = process.argv[2];
  if (!archivoPlan) { console.error('Uso: node video-textos.js plan.json'); process.exit(1); }
  const dir = path.dirname(path.resolve(archivoPlan));
  const plan = JSON.parse(fs.readFileSync(archivoPlan, 'utf8'));
  const entrada = path.resolve(dir, plan.entrada || 'clip.mp4');
  const salida = path.resolve(dir, plan.salida || 'final.mp4');
  const fuentes = path.resolve(dir, plan.fuentes || '.');
  if (!fs.existsSync(entrada)) throw new Error('No encuentro el clip: ' + entrada);
  const m = medir(entrada);
  // A 1080 de ancho (lo que pide Meta) para que las letras salgan nítidas.
  const W = m.ancho >= 1080 ? m.ancho : 1080;
  const H = Math.round((m.alto * W / m.ancho) / 2) * 2;
  const { ass, avisos } = armarASS(plan, W, H, m.dur);
  const archivoAss = salida.replace(/\.mp4$/i, '') + '.ass';
  fs.writeFileSync(archivoAss, ass);
  const esc = p => p.replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:');
  const vf = (W !== m.ancho ? 'scale=' + W + ':' + H + ':flags=lanczos,' : '') + "ass='" + esc(archivoAss) + "':fontsdir='" + esc(fuentes) + "'";
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', entrada, '-vf', vf, '-map', '0:v:0'].concat(m.audio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k'] : [])
    .concat(['-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', salida]), { stdio: 'inherit' });
  // 6 cuadros en orden, desde 0,8 s (cuando ya se lee la primera frase) hasta el cierre.
  const mosaico = salida.replace(/\.mp4$/i, '') + '-mosaico.jpg';
  const desde = Math.min(0.8, m.dur / 4), resto = Math.max(0.5, m.dur - desde);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(desde), '-i', salida, '-vf', 'fps=6/' + resto.toFixed(2) + ',scale=360:-2,tile=3x2', '-frames:v', '1', '-q:v', '3', mosaico], { stdio: 'inherit' });
  avisos.forEach(a => console.log('Aviso: ' + a));
  console.log('Listo: ' + salida + ' (' + W + 'x' + H + ', ' + m.dur.toFixed(1) + ' s' + (m.audio ? ', con audio' : ', sin audio') + ') y ' + mosaico);
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('Error: ' + e.message); process.exit(1); }
}
module.exports = { armarASS, limpio, esCifra, hora };
