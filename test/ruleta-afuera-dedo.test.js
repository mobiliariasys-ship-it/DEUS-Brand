'use strict';
// Dos pruebas para que no cierren tanto la ruleta que se abre sola (el dueño, 2-ene-2027: «hace la 1 y la 2»):
//  - afuera: a = tocar afuera de la tarjeta la cierra (como estaba), b = no la cierra: quedan la ✕ y «No, gracias».
//  - dedo: a = se abre a los 3 s aunque esté deslizando, b = si está deslizando, espera a que pare y se abre 1,5 s después
//    (el dueño, el mismo día: «que se abra hasta que deje de scrollear, 1 a 2 segundos»), como mucho a los 10 s.
// Y se anota cómo la cierra quien no dejó su correo, para saber qué mover después.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const RP = require('../services/ruleta-pruebas');
const EVENTO_OK = new RegExp(fs.readFileSync(path.join(__dirname, '..', 'services', 'metrics.js'), 'utf8').match(/const EVENTO_OK = \/(.+)\/;/)[1]);

function trozo(desde, hasta) {
  const i = HTML.indexOf(desde), j = HTML.indexOf(hasta, i);
  assert.ok(i > 0 && j > i, 'falta el trozo que parte con ' + desde);
  return HTML.slice(i, j + hasta.length);
}

test('el servidor las conoce, corriendo, con sus prefijos nuevos', () => {
  const { afuera, dedo } = RP.PRUEBAS;
  assert.strictEqual(afuera.prefijo, 'rpf');
  assert.strictEqual(dedo.prefijo, 'rpg');
  assert.deepStrictEqual(Object.keys(afuera.versiones), ['a', 'b']);
  assert.deepStrictEqual(Object.keys(dedo.versiones), ['a', 'b']);
  for (const d of [afuera, dedo]) assert.ok(!d.elegida && !d.decidida && !d.familia, d.nombre + ': es de la ruleta y todavía no se decide');
  assert.strictEqual(afuera.mide, RP.PRUEBAS.correo.mide, 'se mide como la del correo: entre quienes la ven');
  assert.strictEqual(dedo.mide, RP.PRUEBAS.momento.mide, 'se mide como la del momento: entre los visitantes nuevos');
  assert.deepStrictEqual(RP.leerEvento('accion:rpf-b-giro'), { prueba: 'afuera', version: 'b', que: 'giro' });
  assert.deepStrictEqual(RP.leerEvento('accion:rpg-a-cli-ig'), { prueba: 'dedo', version: 'a', que: 'cli', ig: true });
  // Ningún otro usa esos prefijos.
  const prefijos = Object.values(RP.PRUEBAS).map(d => d.prefijo);
  assert.strictEqual(new Set(prefijos).size, prefijos.length);
});

test('la página las reparte sin ganadora puesta, y se pueden mirar sin que cuenten', () => {
  assert.ok(HTML.includes("afuera: { p: 'rpf', v: ['a', 'b'] }, dedo: { p: 'rpg', v: ['a', 'b'] } };"));
  assert.ok(HTML.includes('/?ruleta=correo:b (o diseno:c, interes:b, afuera:b, dedo:b)'));
});

test('afuera: en la b tocar afuera no la cierra y le marca la ✕; la ✕, Esc y «No, gracias» dicen cómo la cerró', () => {
  assert.ok(HTML.includes("      capa.addEventListener('click', function (e) { if (e.target !== capa) return; if (versionPrueba('afuera') === 'b') avisarCerrar(); else cerrarRuleta('afuera'); });"));
  assert.ok(HTML.includes("    card.querySelector('.rl-x').addEventListener('click', function () { cerrarRuleta('x'); });"));
  assert.ok(HTML.includes("  function teclaEsc(e) { if (e.key === 'Escape') cerrarRuleta('x'); }"));
  assert.ok(HTML.includes("    card.querySelector('#rl-no').addEventListener('click', function () { cerrarRuleta('no'); });"));
  // Entra quien ve la pantalla de girar (no quien vuelve a girar porque se le venció el premio), como en la del correo.
  assert.ok(HTML.includes("    card.setAttribute('data-desde', Date.now());\n    // Prueba «afuera»: qué pasa al tocar afuera de la tarjeta (ver montar). Entra quien la ve, como en la del correo.\n    if (!sinPrueba) entrarPrueba('afuera');"));
  // El aviso es chico: un saltito y la ✕ marcada, sin luces (el dueño sacó el neón el 2-ene-2027) y quieto si pide menos movimiento.
  assert.ok(HTML.includes('.rl-card.toque{animation:rlToque .34s ease-out;}'));
  assert.ok(HTML.includes('.rl-card.toque .rl-x{border-color:#e6e6ec;color:#fff;background:#2a2a31;}'));
  assert.ok(!/\.rl-card\.toque[^{]*\{[^}]*(box-shadow|filter|glow)/.test(HTML));
  assert.match(HTML, /@media \(prefers-reduced-motion: reduce\)\{[^\n]*\.rl-card\.toque/);
});

test('cómo la cerró: una vez por visita, solo si todavía no deja su correo, y «ya» si fue en sus primeros 2 s', () => {
  const codigo = trozo('  function pideCorreo() {', '\n  }\n') + '\n' + trozo('  function anotarCierre(como) {', '\n  }\n');
  const enviados = [];
  let ahora = 10000;
  const tarjeta = { desde: 9000 };
  const ctx = vm.createContext({
    capa: null, girando: false, enviados,
    evento: n => enviados.push(n),
    Date: { now: () => ahora },
    Number
  });
  vm.runInContext(codigo, ctx);
  const capaCon = inicio => ({ querySelector: sel => (inicio && sel === '.rl-card.inicio' ? { getAttribute: () => String(tarjeta.desde) } : null) });
  // Pantalla de girar, a los 1 s: «afuera» y «ya».
  ctx.capa = capaCon(true);
  vm.runInContext("anotarCierre('afuera')", ctx);
  assert.deepStrictEqual(enviados, ['ruleta-cerro-afuera', 'ruleta-cerro-ya']);
  // A los 3 s, solo cómo.
  enviados.length = 0; ahora = 12000;
  vm.runInContext("anotarCierre('x')", ctx);
  assert.deepStrictEqual(enviados, ['ruleta-cerro-x']);
  // Girando, en la pantalla del premio o cerrada por la página (sin «como»): nada.
  enviados.length = 0;
  ctx.girando = true; vm.runInContext("anotarCierre('no')", ctx); ctx.girando = false;
  ctx.capa = capaCon(false); vm.runInContext("anotarCierre('x')", ctx);
  ctx.capa = capaCon(true); vm.runInContext('anotarCierre()', ctx);
  assert.deepStrictEqual(enviados, []);
  // Y el servidor acepta todos los nombres.
  for (const n of ['ruleta-cerro-x', 'ruleta-cerro-no', 'ruleta-cerro-afuera', 'ruleta-cerro-ya', 'ruleta-abierta-se-fue', 'ruleta-no-dedo']) {
    assert.ok(EVENTO_OK.test('accion:' + n), n + ' no pasa el filtro del servidor');
  }
  // cerrarRuleta lo anota antes de cerrar; al irse con ella abierta, también (una vez por visita: deusEvento).
  assert.ok(HTML.includes('  function cerrarRuleta(como) {\n    if (!capa || girando) return;\n    anotarCierre(como);\n'));
  assert.ok(HTML.includes("  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && pideCorreo()) evento('ruleta-abierta-se-fue'); });"));
  assert.ok(HTML.includes("  window.addEventListener('pagehide', function () { if (pideCorreo()) evento('ruleta-abierta-se-fue'); });"));
});

test('dedo: desliza = dedo en la pantalla o la página se movió hace menos de 1,5 s; los oyentes no frenan el scroll', () => {
  const codigo = trozo('  var dedoAbajo = false,', '\n  })();\n');
  const oyentes = {}, opciones = {};
  let ahora = 50000;
  const ctx = vm.createContext({
    Date: { now: () => ahora },
    window: { addEventListener: (n, f, op) => { oyentes[n] = f; opciones[n] = op; } }
  });
  vm.runInContext(codigo, ctx);
  // (El objeto viene de otro contexto: se compara su valor, no su tipo.)
  for (const n of ['touchstart', 'touchend', 'touchcancel', 'scroll', 'wheel']) assert.deepStrictEqual(JSON.parse(JSON.stringify(opciones[n] || null)), { passive: true }, n);
  const mueve = () => vm.runInContext('moviendoDedo()', ctx);
  assert.strictEqual(mueve(), false, 'quieto desde que entró');
  oyentes.scroll(); ahora += 1400;
  assert.strictEqual(mueve(), true, 'la página se movió hace 1,4 s');
  ahora += 200;
  assert.strictEqual(mueve(), false, 'ya lleva 1,6 s quieta');
  oyentes.touchstart(); ahora += 5000;
  assert.strictEqual(mueve(), true, 'tiene el dedo en la pantalla');
  oyentes.touchend(); ahora += 1000;
  assert.strictEqual(mueve(), true, 'recién soltó: todavía no');
  ahora += 600;
  assert.strictEqual(mueve(), false, 'soltó y lleva 1,6 s quieta');
  oyentes.touchstart(); oyentes.touchcancel(); ahora += 1600;
  assert.strictEqual(mueve(), false);
  assert.strictEqual(vm.runInContext('DEDO_QUIETO_MS', ctx), 1500, 'el dueño: «1 a 2 segundos»');
  assert.strictEqual(vm.runInContext('DEDO_MAX_MS', ctx), 7000, 'espera como mucho 7 s más: a los 10 s se abre igual');
});

test('dedo: entra a los 3 s con la del momento y, en la b, no se abre mientras desliza (hasta los 10 s)', () => {
  const bloque = trozo('    var PASO_MS = 200, vMomento = null, vDedo = null;', '    }, PASO_MS);\n');
  const DEDO_MAX_MS = Number(/DEDO_MAX_MS = (\d+);/.exec(HTML)[1]);
  const ctx = vm.createContext({
    esperaVisible: 0, ESPERA_MS: 3000, DEDO_MAX_MS, esperaDedo: false, abiertas: [], entro: [], moviendo: false, otra: false, capa: null,
    document: { visibilityState: 'visible' },
    leer: () => ({}),
    entrarPrueba: t => { ctx.entro.push(t); return t === 'dedo' ? ctx.version : 'a'; },
    tocaAbrirSola: (ms, v) => v === 'a' && ms >= 3000,
    moviendoDedo: () => ctx.moviendo,
    otraVentanaAbierta: () => ctx.otra,
    window: { abrirRuleta: o => ctx.abiertas.push(o) },
    setInterval: f => { ctx.tic = f; return 1; },
    clearInterval: () => { ctx.tic = null; }
  });
  function correr(version, moviendoHasta) {
    Object.assign(ctx, { version, esperaVisible: 0, abiertas: [], entro: [], esperaDedo: false, tic: null });
    vm.runInContext(bloque, ctx);
    for (let i = 0; i < 60 && ctx.tic; i++) { ctx.moviendo = ctx.esperaVisible + 200 <= moviendoHasta; ctx.tic(); }
    return { abrio: ctx.abiertas.length ? ctx.esperaVisible : null, entro: ctx.entro.slice() };
  }
  assert.deepStrictEqual(correr('a', 99999), { abrio: 3000, entro: ['momento', 'dedo'] }, 'la a no espera');
  assert.deepStrictEqual(correr('b', 0), { abrio: 3000, entro: ['momento', 'dedo'] }, 'quieto, la b se abre igual a los 3 s');
  assert.strictEqual(correr('b', 4400).abrio, 4600, 'espera a que pare');
  assert.strictEqual(correr('b', 99999).abrio, 10000, 'pero no más de 7 s');
  assert.strictEqual(ctx.esperaDedo, false, 'al abrirse ya no está esperando');
});

test('dedo, la b: se abre entre 1 y 2 s después de que deja de deslizar (el dueño: «1 a 2 segundos»)', () => {
  const codigo = trozo('  var dedoAbajo = false,', '\n  })();\n');
  const bloque = trozo('    var PASO_MS = 200, vMomento = null, vDedo = null;', '    }, PASO_MS);\n');
  const oyentes = {};
  let ahora = 0;
  const ctx = vm.createContext({
    Date: { now: () => ahora },
    esperaVisible: 0, ESPERA_MS: 3000, abiertas: [], capa: null,
    window: { addEventListener: (n, f) => { oyentes[n] = f; }, abrirRuleta: () => ctx.abiertas.push(ctx.esperaVisible) },
    document: { visibilityState: 'visible' },
    leer: () => ({}),
    entrarPrueba: t => (t === 'dedo' ? 'b' : 'a'),
    tocaAbrirSola: (ms, v) => v === 'a' && ms >= 3000,
    otraVentanaAbierta: () => false,
    setInterval: f => { ctx.tic = f; return 1; },
    clearInterval: () => { ctx.tic = null; }
  });
  vm.runInContext(codigo, ctx);
  // Desliza (la página se mueve cada 100 ms, como con la inercia) hasta paraEn y después se queda quieta.
  function abreA(paraEn) {
    Object.assign(ctx, { esperaVisible: 0, abiertas: [], tic: null });
    vm.runInContext('dedoAbajo = false; ultimoMovimiento = 0; esperaDedo = false;', ctx);
    ahora = 100000;
    const inicio = ahora;
    vm.runInContext(bloque, ctx);
    while (ctx.tic && ahora - inicio < 15000) {
      for (let k = 0; k < 2; k++) { ahora += 100; if (ahora - inicio <= paraEn) oyentes.scroll(); }
      ctx.tic();
    }
    return ctx.abiertas.length ? ctx.abiertas[0] : null;
  }
  assert.strictEqual(abreA(0), 3000, 'sin deslizar, a los 3 s como siempre');
  for (const paraEn of [2500, 3600, 4400, 6000, 8000]) {
    const abrio = abreA(paraEn);
    assert.ok(abrio - paraEn >= 1000 && abrio - paraEn <= 2000, 'paró a los ' + paraEn + ' ms y se abrió a los ' + abrio);
  }
  assert.strictEqual(abreA(99999), 10000, 'si no para nunca, a los 10 s se abre igual');
});
