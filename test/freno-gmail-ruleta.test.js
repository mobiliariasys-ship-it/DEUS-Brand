'use strict';
// Paso 4 contra la retención de Gmail (aprobado por el dueño el 4-dic-2026):
// mientras el freno por Gmail esté puesto, el premio de un giro nuevo a Gmail
// no se manda (el código queda en la pantalla, que pide guardarlo); al soltarse,
// el marketing masivo a Gmail vuelve de a poco (50 por hora los dos
// primeros días; el dueño eligió 25 el 5-dic-2026 y en la tarde lo subió a 50); y la ruleta pregunta «¿Quisiste decir …@gmail.com?» cuando el
// dominio parece mal escrito. Los correos de estas pruebas son inventados.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { crearCupo, DIA } = require('../services/cupo-correos');
const email = require('../services/email');

const RAIZ = path.join(__dirname, '..');
const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
const HTML = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const HORA = 3600000;
const antes = process.env.FRENO_GMAIL;
test.after(() => { if (antes === undefined) delete process.env.FRENO_GMAIL; else process.env.FRENO_GMAIL = antes; });

function almacen() {
  const mem = {};
  return {
    mem,
    load: async (k, def) => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : def),
    save: async (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const tic = () => new Promise(r => setTimeout(r, 5));
async function cuantosSalen(cupo, n, correo = 'alguien@gmail.com') {
  let ok = 0;
  for (let i = 0; i < n; i++) if ((await cupo.puedeMarketing(correo, true)).ok) ok++;
  return ok;
}

test('al soltarse el freno, el marketing masivo a Gmail vuelve de a poco: 50 por hora los dos primeros días, y desde el tercero sin tope', async () => {
  delete process.env.FRENO_GMAIL;
  let ahora = Date.parse('2026-12-04T18:00:00Z');
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ahora: () => ahora });
  await cupo.ajustarFreno({ total: 76, sin: 75 });
  assert.strictEqual(await cuantosSalen(cupo, 3), 0, 'con el freno puesto no sale nada masivo a Gmail');
  const suelto = await cupo.ajustarFreno({ total: 20, sin: 2 });
  assert.deepStrictEqual([suelto.activo, suelto.cambio, suelto.suelto], [false, true, new Date(ahora).toISOString()], 'anota cuándo se soltó');

  assert.strictEqual(await cuantosSalen(cupo, 60), 50, 'el primer día, 50 por hora');
  const no = await cupo.puedeMarketing('alguien@gmail.com', true);
  assert.match(no.motivo, /vuelve de a poco, 50 por hora/);
  assert.match(no.motivo, /quota/, 'las tandas lo leen como "sin cupo" y siguen en su próxima vuelta');
  assert.ok((await cupo.puedeMarketing('alguien@gmail.com', false)).ok, 'lo que pidió la persona no cuenta para el tope');
  assert.ok((await cupo.puedeMarketing('alguien@hotmail.com', true)).ok, 'a Microsoft sale sin tope');
  assert.match((await cupo.resumen()).frenoGmail.vuelveDeAPoco, /como mucho 50 por hora \(50 en la última hora\); sube cada día y desde el día 3 no tiene tope/, 'el dueño y la IA lo ven');

  // Un reinicio no se salta el tope ni olvida cuándo se soltó.
  await tic();
  const tras = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ahora: () => ahora });
  assert.strictEqual(await cuantosSalen(tras, 3), 0, 'un reinicio no se salta el tope');

  ahora += HORA + 1000;
  assert.strictEqual(await cuantosSalen(cupo, 60), 50, 'a la hora siguiente, otros 50');
  ahora += DIA;
  assert.strictEqual(await cuantosSalen(cupo, 60), 50, 'el segundo día, 50 por hora');
  ahora += DIA;
  assert.strictEqual(await cuantosSalen(cupo, 80), 80, 'desde el tercer día, sin tope');
  assert.strictEqual((await cupo.resumen()).frenoGmail.vuelveDeAPoco, undefined);
});

test('la vuelta gradual se borra si el freno se vuelve a poner, y FRENO_GMAIL=0 la apaga', async () => {
  delete process.env.FRENO_GMAIL;
  let ahora = Date.parse('2026-12-04T18:00:00Z');
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0, ahora: () => ahora });
  assert.strictEqual(await cuantosSalen(cupo, 12), 12, 'sin freno nunca puesto, sin tope');
  await cupo.ajustarFreno({ total: 76, sin: 75 });
  await cupo.ajustarFreno({ total: 20, sin: 2 });
  assert.strictEqual(await cuantosSalen(cupo, 60), 50);
  const otraVez = await cupo.ajustarFreno({ total: 30, sin: 25 });
  assert.strictEqual(otraVez.activo, true);
  assert.strictEqual(otraVez.suelto, undefined, 'puesto de nuevo: ya no está volviendo');
  const revisado = await cupo.ajustarFreno({ total: 30, sin: 4 });
  ahora += HORA + 1;
  const sigue = await cupo.ajustarFreno({ total: 30, sin: 3 });
  assert.strictEqual(sigue.suelto, revisado.suelto, 'las revisiones siguientes no corren la fecha en que se soltó');
  process.env.FRENO_GMAIL = '0';
  try { assert.strictEqual(await cuantosSalen(cupo, 9), 9, 'FRENO_GMAIL=0 apaga también la vuelta gradual'); }
  finally { delete process.env.FRENO_GMAIL; }
});

test('premioEnPausa: con el freno puesto, el premio a Gmail no se manda y suma a los frenados; a otros correos sí sale', async () => {
  delete process.env.FRENO_GMAIL;
  const a = almacen();
  const cupo = crearCupo({ load: a.load, save: a.save, esperaGuardar: 0 });
  email._probar({ cupo });
  assert.strictEqual(email.premioEnPausa('alguien@gmail.com'), false, 'sin freno, el premio sale');
  await cupo.ajustarFreno({ total: 76, sin: 75 });
  assert.strictEqual(email.premioEnPausa('Alguien@Gmail.com'), true);
  assert.strictEqual(email.premioEnPausa('alguien@googlemail.com'), true);
  assert.strictEqual(email.premioEnPausa('alguien@hotmail.com'), false, 'a Microsoft sí llega: sale');
  assert.strictEqual(email.premioEnPausa(''), false);
  await tic();
  assert.strictEqual((await cupo.resumen()).frenoGmail.frenados, 2, 'cada premio que quedó en la pantalla cuenta como frenado');
  process.env.FRENO_GMAIL = '0';
  try { assert.strictEqual(email.premioEnPausa('alguien@gmail.com'), false, 'FRENO_GMAIL=0: el premio sale'); }
  finally { delete process.env.FRENO_GMAIL; }
});

test('server.js: en un giro nuevo con el freno, no manda el premio a Gmail y avisa a la pantalla (correoEnPausa)', () => {
  for (const [ruta, nuevo] of [["app.post('/ruleta/girar'", '!r.yaGiro'], ["app.post('/ruleta/otra'", '!r.yaLanzo']]) {
    const i = SERVER.indexOf(ruta);
    assert.ok(i > 0, ruta);
    const tramo = SERVER.slice(i, i + 2200);
    assert.ok(tramo.includes('const enPausa = ' + nuevo + ' && premioEnPausa(r.paraCorreo && r.paraCorreo.email);'), ruta + ': solo en un giro nuevo (si ya giró, el código va a su correo)');
    assert.match(tramo, /if \(r\.reenviar && !enPausa\) enviarPremioRuleta\(r\.paraCorreo\)/, ruta);
    assert.match(tramo, /res\.json\(enPausa \? \{ \.\.\.r\.publico, correoEnPausa: true \} : r\.publico\)/, ruta);
  }
  assert.match(SERVER, /enviarPremioRuleta, premioEnPausa,/);
});

test('la pantalla del premio pide guardarlo cuando no se mandó por correo', () => {
  assert.match(HTML, /e\.sinCorreo = !!d\.correoEnPausa; guardar\(e\);/, 'giro nuevo');
  assert.match(HTML, /giroEn: Date\.now\(\), sinCorreo: !!d\.correoEnPausa \}/, 'giro desde el sorteo');
  assert.match(HTML, /est\.sinCorreo = !!d\.correoEnPausa; guardar\(est\);/, 'segundo lanzamiento');
  assert.match(HTML, /var enviado = e\.sinCorreo\s*\? '[^\n]*Guárdalo ahora: cópialo o sácale una captura/);
  // Sin el correo (entró por el botón del correo en otro equipo) dice «tu correo».
  assert.match(HTML, /var aCorreo = e\.email \? esc\(e\.email\) : 'tu correo';/);
  assert.match(HTML, /Úsalo comprando con ' \+ aCorreo \+ '\. Un código por compra\./);
  assert.match(HTML, /e\.sinCorreo \? '<b>Guárdalos:<\/b> cópialos o sácales una captura\.' : 'Te mandamos los dos a/);
  // Desde el 23-dic-2026 se queda con el mejor de los dos (con la correa o los tapones, elige).
  assert.ok(HTML.includes("'</b> y te quedas con el mejor de los dos.</p>'"));
});

// ── «¿Quisiste decir …?» ──

function sugeridor() {
  const i = HTML.indexOf('  var DOM_COMUNES = ');
  const f = HTML.indexOf('  function intentarGiro()', i);
  assert.ok(i > 0 && f > i, 'el código de la sugerencia está antes de intentarGiro');
  return vm.runInNewContext(HTML.slice(i, f) + '; sugerirCorreo', {});
}

test('sugiere el dominio común cuando está mal escrito', () => {
  const sugerir = sugeridor();
  const casos = {
    'nombre@gmial.com': 'nombre@gmail.com', 'nombre@gmail.cl': 'nombre@gmail.com', 'nombre@gmail.con': 'nombre@gmail.com',
    'nombre@gmail.co': 'nombre@gmail.com', 'nombre@gamil.com': 'nombre@gmail.com', 'nombre@gmai.com': 'nombre@gmail.com',
    'nombre@hotmal.com': 'nombre@hotmail.com', 'nombre@hotmial.com': 'nombre@hotmail.com', 'nombre@outlok.com': 'nombre@outlook.com',
    'nombre@yaho.com': 'nombre@yahoo.com', 'nombre@icloud.co': 'nombre@icloud.com', 'nombre@live.co': 'nombre@live.com',
    'a.b+c@gmail.com.': 'a.b+c@gmail.com'
  };
  for (const [mal, bien] of Object.entries(casos)) assert.strictEqual(sugerir(mal), bien, mal);
});

test('no sugiere nada a un dominio real, aunque se parezca a uno común', () => {
  const sugerir = sugeridor();
  for (const ok of ['nombre@gmail.com', 'nombre@hotmail.com', 'nombre@mail.com', 'nombre@email.com', 'nombre@ymail.com',
    'nombre@live.cl', 'nombre@hotmail.cl', 'nombre@outlook.cl', 'nombre@hotmail.es', 'nombre@yahoo.es', 'nombre@outlook.es',
    'nombre@me.com', 'nombre@gmx.com', 'nombre@uc.cl', 'nombre@empresa.cl', 'nombre@vtr.net', 'nombre@hotmail.com.ar', 'nombre@live.co.uk',
    'nombre@yahoo.cl', 'nombre@yahoo.ca', 'nombre@hotmail.ca', 'nombre@mac.com', 'nombre@aol.com']) {
    assert.strictEqual(sugerir(ok), '', ok);
  }
  // La ruleta y la compra reconocen los mismos correos de verdad.
  const l = [...HTML.matchAll(/(?:var|const) CORREO_REAL = (.+);/g)].map(m => m[1]);
  assert.ok(l.length === 2 && l[0] === l[1]);
});

test('la sugerencia no traba: un toque la corrige y gira, y si vuelve a apretar «Girar» va tal como lo escribió', () => {
  const i = HTML.indexOf('  function intentarGiro()');
  const tramo = HTML.slice(i, i + 1800);
  assert.match(tramo, /var sug = correo !== correoSinSugerir \? sugerirCorreo\(correo\) : '';/);
  assert.match(tramo, /correoSinSugerir = correo;/);
  assert.match(tramo, /¿Quisiste decir <button type="button" class="rl-sug" id="rl-sug">' \+ esc\(sug\) \+ '<\/button>\?/, 'el correo sugerido va escapado');
  assert.match(tramo, /inp\.value = sug; evento\('ruleta-corrigio'\); intentarGiro\(\);/);
  assert.ok(tramo.indexOf("evento('ruleta-sugerencia')") < tramo.indexOf("evento('ruleta-giro')"), 'mide cuántas veces aparece, antes de girar');
  assert.match(HTML, /\.rl-sug\{[^}]*cursor:pointer/);
  // Los nombres de evento caben en lo que acepta el servidor.
  const metrics = fs.readFileSync(path.join(RAIZ, 'services', 'metrics.js'), 'utf8');
  const m = metrics.match(/const EVENTO_OK = \/(.+)\/;/);
  assert.ok(m, 'metrics.js define EVENTO_OK');
  for (const ev of ['ruleta-sugerencia', 'ruleta-corrigio']) assert.match('accion:' + ev, new RegExp(m[1]), ev);
});
