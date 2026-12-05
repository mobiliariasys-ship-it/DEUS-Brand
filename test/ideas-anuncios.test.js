'use strict';
// Ideas de anuncios con imágenes de Higgsfield (pedido del dueño, 5-dic-2026:
// «que la IA analice las fotos de las campañas y haga ideas ella sola ocupando
// Higgsfield»; eligió ideas + imágenes solas, tope de 1.000 créditos por semana
// y 3 tandas al día). Cuida que:
//  - solo entren tandas bien formadas, con links https (nada de javascript:);
//  - se lleve la cuenta de los créditos de los últimos 7 días contra el tope;
//  - la IA DEUS reciba la novedad y pueda leerlas, y el panel las muestre sin
//    abrirle la puerta a HTML ajeno;
//  - las rutas pidan la clave que corresponde.
// Los links e ideas son inventados: estas pruebas no gastan créditos.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ia = require('../services/ideas-anuncios');

const DIA = 24 * 60 * 60 * 1000;
function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const img = (n, creditos = 0.75) => ({ url: 'https://cdn.ejemplo.com/higgsfield/' + n + '.png', creditos, modelo: 'gpt_image_2_6' });
const idea = (titulo, imagenes = [img(1), img(2)]) => ({
  titulo, porque: 'El anuncio de la banda negra tiene el mejor CTR (2,1%).', basadoEn: 'Anuncio «Negra 4:5»',
  texto: 'Sin suscripción, para siempre.', titular: 'Mide tu recuperación', formato: '4:5', prompt: 'Foto de producto…', imagenes
});

function armar(t0 = Date.parse('2026-12-05T18:00:00Z')) {
  const st = almacen();
  const reloj = { t: t0 };
  const novedades = [];
  const ideas = ia.crearIdeas({ load: st.load, save: st.save, ahora: () => reloj.t, novedad: async n => { novedades.push(n); } });
  return { st, reloj, novedades, ideas };
}

test('una tanda bien formada se guarda, suma sus créditos y le avisa a la IA DEUS', async () => {
  delete process.env.IDEAS_TOPE_SEMANAL;
  const h = armar();
  const r = await h.ideas.recibir({ analisis: 'El negro rinde mejor que el rosado.', anuncios: 7, ideas: [idea('Negra al gimnasio'), idea('Sin mensualidad', [img(3)])] });
  assert.deepStrictEqual([r.ok, r.ideas, r.imagenes, r.creditos], [true, 2, 3, 2.25]);
  assert.deepStrictEqual(r.presupuesto, { tope: 1000, gastadoSemana: 2.25, quedan: 997.75 });
  const guardada = h.st.datos[ia.ARCHIVO].tandas[0];
  assert.strictEqual(guardada.anuncios, 7);
  assert.strictEqual(guardada.ideas[0].imagenes[0].url, 'https://cdn.ejemplo.com/higgsfield/1.png');
  assert.strictEqual(h.novedades.length, 1);
  assert.strictEqual(h.novedades[0].tipo, 'anuncios');
  assert.match(h.novedades[0].texto, /2 ideas nuevas de anuncios con 3 imágenes de Higgsfield \(2\.25 créditos; van 2\.25 de 1000 en 7 días\): «Negra al gimnasio», «Sin mensualidad»/);
  assert.match(h.novedades[0].texto, /ideas_anuncios/);

  // La tarea programada ve cuánto queda y qué ideas ya se dieron.
  const tarea = await h.ideas.paraLaTarea();
  assert.strictEqual(tarea.presupuesto.quedan, 997.75);
  assert.deepStrictEqual(tarea.recientes[0].ideas, ['Negra al gimnasio', 'Sin mensualidad']);
  assert.deepStrictEqual(tarea.porTanda, { ideas: 3, versiones: 2, formatos: ['1:1', '4:5', '9:16'] });
  // La IA DEUS, sin los prompts largos.
  const paraIA = await h.ideas.paraLaIA();
  assert.strictEqual(paraIA.tandas[0].ideas[0].imagenes, 2);
  assert.ok(!('prompt' in paraIA.tandas[0].ideas[0]));
});

test('los créditos se cuentan de los últimos 7 días y se marca la tanda que pasa el tope', async () => {
  process.env.IDEAS_TOPE_SEMANAL = '3';
  try {
    const h = armar();
    await h.ideas.recibir({ ideas: [idea('Uno', [img(1, 2)])] });
    const r = await h.ideas.recibir({ ideas: [idea('Dos', [img(2, 2)])] });
    assert.strictEqual(r.aviso, 'Esta tanda pasó el tope semanal.');
    assert.strictEqual(h.st.datos[ia.ARCHIVO].tandas[0].pasoTope, true);
    assert.deepStrictEqual((await h.ideas.paraLaTarea()).presupuesto, { tope: 3, gastadoSemana: 4, quedan: 0 });
    h.reloj.t += 7 * DIA + 1000;
    assert.deepStrictEqual((await h.ideas.paraLaTarea()).presupuesto, { tope: 3, gastadoSemana: 0, quedan: 3 }, 'pasada una semana se liberan');
  } finally { delete process.env.IDEAS_TOPE_SEMANAL; }
});

test('solo entran tandas bien formadas y links https de verdad', async () => {
  const h = armar();
  await assert.rejects(h.ideas.recibir({}), /no trae ideas/);
  await assert.rejects(h.ideas.recibir({ ideas: Array(7).fill(idea('x')) }), /Como mucho 6 ideas/);
  await assert.rejects(h.ideas.recibir({ ideas: [{ porque: 'sin título' }] }), /no trae título/);
  for (const url of ['javascript:alert(1)', 'http://cdn.ejemplo.com/a.png', 'https://cdn.ejemplo.com/a.png" onerror="x', 'https://cdn ejemplo.com/a.png', '']) {
    await assert.rejects(h.ideas.recibir({ ideas: [idea('x', [{ url, creditos: 1 }])] }), /link https válido/, url);
  }
  await assert.rejects(h.ideas.recibir({ ideas: [idea('x', [{ url: 'https://cdn.ejemplo.com/a.png' }])] }), /cuántos créditos/);
  // El texto llega limpio y corto; un formato raro queda en 4:5.
  const r = await h.ideas.recibir({ ideas: [{ ...idea('<b>Título</b>'), formato: '16:9', texto: 'x'.repeat(2000) }] });
  const guardada = h.st.datos[ia.ARCHIVO].tandas[0].ideas[0];
  assert.strictEqual(r.ok, true);
  assert.strictEqual(guardada.titulo, 'bTítulo/b');
  assert.strictEqual(guardada.formato, '4:5');
  assert.strictEqual(guardada.texto.length, 700);
  assert.ok(!JSON.stringify(h.st.datos).includes('<'), 'nada de etiquetas guardadas');
});

test('el servidor: la tarea usa la clave de métricas, el panel la suya, y la IA DEUS tiene su herramienta', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const ruta = (metodo, r) => {
    const i = server.indexOf("app." + metodo + "('" + r + "'");
    assert.ok(i > 0, metodo + ' ' + r);
    return server.slice(i, i + 300);
  };
  assert.match(ruta('get', '/admin/metricas/ideas-anuncios'), /claveMetricasOk\(req, res\)/);
  assert.match(ruta('post', '/admin/ideas-anuncios'), /claveMetricasOk\(req, res\)/);
  assert.match(ruta('get', '/admin/ideas-anuncios'), /clavePanelOk\(req, res\)/);
  assert.match(server, /ideasAnuncios: \(\) => ideasAnuncios\.paraLaIA\(\)/);

  const asis = fs.readFileSync(path.join(__dirname, '..', 'services', 'asistente.js'), 'utf8');
  assert.match(asis, /name: 'ideas_anuncios'/);
  assert.match(asis, /if \(nombre === 'ideas_anuncios'\)/);
  assert.match(asis, /Ads, Ideas de anuncios, Canales/);
});

test('la IA DEUS lee las tandas con ideas_anuncios', async () => {
  const a = require('../services/asistente');
  const st = almacen();
  const llamadas = [];
  let vuelta = 0;
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => Date.parse('2026-12-05T18:00:00Z'), configurado: () => true, horas: [], horaLectura: null,
    juntarDatos: async () => ({}),
    ideasAnuncios: async () => ({ presupuesto: { tope: 1000, gastadoSemana: 4.5, quedan: 995.5 }, tandas: [{ fecha: '2026-12-05T17:00:00Z', ideas: [{ titulo: 'Negra al gimnasio' }] }] }),
    crear: async params => {
      llamadas.push(params);
      vuelta++;
      if (vuelta === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'ideas_anuncios', input: {} }] };
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Probaría «Negra al gimnasio».' }] };
    }
  });
  await asis.mensaje('¿qué ideas de anuncios llegaron?');
  await asis.esperar();
  const resultado = JSON.stringify(llamadas[1].messages);
  assert.match(resultado, /Negra al gimnasio/);
  assert.match(resultado, /Ideas de anuncios/);
  assert.ok(llamadas[0].tools.some(t => t.name === 'ideas_anuncios'));
});

test('el panel tiene la sección, la carga con su clave y pinta sin abrirle la puerta a HTML ajeno', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(html, /<section id="sec-ideas" class="plegable cerrada">/);
  assert.match(html, /onclick="irA\('sec-ideas',this\)"/);
  assert.match(html, /fetch\(BASE\+'\/admin\/ideas-anuncios\?clave='\+encodeURIComponent\(clave\)\)/);
  assert.match(html, /cargarIdeasAnuncios\(\); cargarResenasPanel\(\);/);

  const fn = nombre => {
    const i = html.indexOf('function ' + nombre + '(');
    let n = 0, j = html.indexOf('{', i);
    for (let k = j; k < html.length; k++) { if (html[k] === '{') n++; else if (html[k] === '}' && --n === 0) return html.slice(i, k + 1); }
    throw new Error(nombre);
  };
  const caja = { innerHTML: '' };
  const ctx = { document: { getElementById: () => caja }, ideasAnuncios: [] };
  vm.runInNewContext(['esc', 'urlImagenIdea', 'pintarIdeasAnuncios'].map(fn).join('\n'), ctx);
  ctx.pintarIdeasAnuncios([{ fecha: '2026-12-05T18:00:00Z', anuncios: 5, creditos: 1.5, analisis: 'Vio <script>x</script>',
    ideas: [{ titulo: 'Negra <img src=x onerror=alert(1)>', porque: 'Porque sí', texto: 'Texto', titular: 'Titular', formato: '4:5', prompt: 'p',
      imagenes: [{ url: 'https://cdn.ejemplo.com/1.png' }, { url: 'javascript:alert(1)' }] }] }]);
  assert.match(caja.innerHTML, /<img src="https:\/\/cdn\.ejemplo\.com\/1\.png"/);
  assert.ok(!caja.innerHTML.includes('javascript:'), 'un link raro no se pinta');
  assert.ok(!caja.innerHTML.includes('<script>') && !caja.innerHTML.includes('<img src=x'), 'el texto va escapado');
  assert.match(caja.innerHTML, /Copiar texto/);
  ctx.pintarIdeasAnuncios([]);
  assert.match(caja.innerHTML, /Todavía no llega ninguna tanda/);
});
