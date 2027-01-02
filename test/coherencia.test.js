'use strict';
// La web razona su propia coherencia (pedido del dueño, 1-ene-2027: «que la web esté en constante razonamiento de
// coherencia»; services/coherencia.js). El primer test es el que importa: si acá falla, algo que se iba a publicar dice una
// cosa en una parte y otra en otra. El mensaje dice dónde está y qué debería decir.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const C = require('../services/coherencia');
const P = require('../services/ruleta-pruebas');
const RAIZ = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const lista = r => r.problemas.concat(r.mejoras).map(p => `${p.archivo}:${p.linea} [${p.regla}] dice «${p.dice}» → ${p.deberia}`);
// Revisa los archivos de verdad con un cambio puesto a mano en uno de ellos.
const con = (archivo, a, b, o = {}) => C.revisar({ ...o, leer: f => { const t = leer(f); if (f !== archivo) return t; assert.ok(t.includes(a), 'no está: ' + a); return t.replace(a, b); } });

test('LO QUE SE VA A PUBLICAR NO SE CONTRADICE: precios, envío, garantía, sorteo, premios, pruebas, idioma y fotos', () => {
  const r = C.revisar();
  assert.deepStrictEqual(lista(r), []);
  assert.ok(r.ok && /^Todo calza: la tienda, .* y las páginas internas dicen lo mismo\.$/.test(r.texto));
  assert.deepStrictEqual(r.reglas.map(x => x.id), ['precio', 'envio', 'garantia', 'producto', 'sorteo', 'giro', 'premios', 'pruebas', 'idioma', 'enlaces']);
});

test('lo que cambia solo también calza: el mes que viene el sorteo sigue diciendo lo mismo', () => {
  for (const [f, mes] of [['2027-02-01T03:00:00Z', 'febrero'], ['2027-12-15T12:00:00Z', 'diciembre']]) {
    const r = C.revisar({ ahora: Date.parse(f) });
    assert.deepStrictEqual(lista(r), []);
    assert.strictEqual(r.reglas.find(x => x.id === 'sorteo').verdad, mes + ': 3 ganadores, 1 DEUS Band para cada uno');
  }
});

test('encuentra cada contradicción, dice dónde está y qué debería decir', () => {
  const caso = (archivo, a, b, regla, dice, deberia, o) => {
    const r = con(archivo, a, b, o), p = r.problemas.find(x => x.regla === regla);
    assert.ok(p, `no la vio: ${b}`);
    assert.ok(!r.ok && p.archivo === archivo && p.linea > 0, JSON.stringify(p));
    assert.match(p.dice, dice); assert.match(p.deberia, deberia);
    return p;
  };
  caso('index.html', '3 ganadores · tú eliges el color', '5 ganadores · tú eliges el color', 'sorteo del mes', /5 ganadores/, /^3 ganadores, una DEUS Band para cada uno$/);
  caso('success.html', 'otra DEUS Band gratis</em></b>', 'otra DEUS Band gratis</em></b>Si ganas, te llevas 3. ', 'sorteo del mes', /te llevas 3/, /3 ganadores/); // lo que se prometía antes
  caso('index.html', '3 ganadores al mes · ', 'Sin comprar también participas. ', 'sorteo del mes', /Sin comprar también/, /solo en las bases/); // pedido del dueño
  caso('index.html', "textContent = 'Participar';", "textContent = '1 giro gratis';", 'sorteo del mes', /giro gratis/, /un solo giro/);
  caso('services/email.js', '1 a 2 días hábiles', '1 a 3 días hábiles', 'plazo de envío', /1 a 3 días hábiles/, /^1 a 2 días$/);
  caso('index.html', 'gratis a todo Chile en 1-2 días', 'gratis a todo Chile en 1-3 días', 'plazo de envío', /1-3 días/, /^1 a 2 días$/); // la descripción para Google
  caso('index.html', '<b>$68.990</b>', '<b>$69.990</b>', 'precios', /\$69\.990/, /\$68\.990/);
  caso('services/correos-ganchos.js', '10 días para probarla', '30 días para probarla', 'garantía', /30 días para probarla/, /^10 días/);
  caso('services/email.js', 'Garantía de 6 meses', 'Garantía de 12 meses', 'garantía', /12 meses/, /^6 meses/);
  caso('services/email.js', "'2 correas', 'incluidas'", "'3 correas incluidas', ''", 'batería, correas y usuarios', /3 correas incluidas/, /^2 correas/);
  assert.strictEqual(caso('admin.html', "'Pon el precio de la venta.'", "'Poné el precio de la venta.'", 'español de Chile', /Poné/, /chileno: pon$/).lugar, 'el panel');
  caso('bases-sorteo.html', 'href="/favicon.svg"', 'href="/no-existe.svg"', 'fotos y enlaces', /no-existe\.svg/, /foto rota/);
  caso('index.html', "a: '$7.000'", "a: '$8.000'", 'premios de la ruleta', /8\.000/, /\$7\.000/);
});

test('un solo giro: nada visible ofrece otro giro u otra oportunidad (el dueño, 2-ene-2027)', () => {
  const giro = r => r.problemas.filter(x => x.regla === 'un solo giro');
  // Lo que vio el dueño: «Otra oportunidad» arriba de la ruleta cuando vuelve a salir, al lado de «1 giro por persona».
  let r = con('index.html', "(chapa ? htmlChapaSorteo() : '') + TRES_BANDAS +", "(chapa ? htmlChapaSorteo() : segunda === true ? '<span class=\"rl-tag\">🎁 Otra oportunidad</span>' : '') + TRES_BANDAS +");
  assert.strictEqual(giro(r).length, 1, lista(r).join('\n'));
  assert.match(giro(r)[0].dice, /Otra oportunidad/); assert.match(giro(r)[0].deberia, /un solo giro por persona/);
  // Con otras palabras también: es el sentido, no la palabra.
  r = con('index.html', "'🎁 Gana una de las 3 DEUS Band gratis'", "'🎁 Te regalamos un giro más'");
  assert.strictEqual(giro(r).length, 1, lista(r).join('\n'));
  // Volver a girar es verdad cuando el premio venció: eso no es otro giro.
  assert.ok(/venció\. <b>Gira de nuevo<\/b>/.test(leer('index.html')) && C.revisar().ok);
  // Las pantallas del segundo giro existen, apagadas: no cuentan. Prendidas en la página y no en el servidor, sí.
  const antes = process.env.RULETA_OTRO;
  try {
    delete process.env.RULETA_OTRO;
    r = con('index.html', 'var OTRO_LANZAMIENTO = false;', 'var OTRO_LANZAMIENTO = true;');
    assert.ok(giro(r).length >= 3 && giro(r).some(x => /Lanzar otra vez/.test(x.dice)), lista(r).join('\n'));
    process.env.RULETA_OTRO = 'si';
    r = con('index.html', 'var OTRO_LANZAMIENTO = false;', 'var OTRO_LANZAMIENTO = true;');
    assert.deepStrictEqual(giro(r), [], 'prendido en los dos lados es verdad');
  } finally { if (antes === undefined) delete process.env.RULETA_OTRO; else process.env.RULETA_OTRO = antes; }
  // Lo apagado se deja en blanco sin mover las líneas.
  const html = leer('index.html'), sin = C.sinSegundoGiro(C.sinComentarios(html, 'index.html'));
  assert.strictEqual(sin.split('\n').length, C.sinComentarios(html, 'index.html').split('\n').length);
  assert.ok(!/Lanzar otra vez|1 giro más/.test(sin) && /Girar de nuevo/.test(sin));
});

test('una prueba decidida queda puesta en la página, y una que corre no queda fija', () => {
  assert.match(con('index.html', "medios: { p: 'tm1', v: ['a', 'b'], g: 'b' }", "medios: { p: 'tm1', v: ['a', 'b'], g: 'a' }").problemas[0].deberia, /la B, que es la que ganó/);
  assert.match(con('index.html', "interes: { p: 'rpi', v: ['a', 'b'] }", "interes: { p: 'rpi', v: ['a', 'b'], g: 'a' }").problemas[0].deberia, /esa prueba está corriendo/);
  // La que se decide sola no es problema del dueño: ya la ven todos. Queda anotada para la próxima vez que se publique.
  const cerradas = Object.fromEntries(Object.entries(P.PRUEBAS).filter(([, d]) => d.elegida || d.decidida).map(([k, d]) => [k, (d.elegida || d.decidida).version]));
  const r = C.revisar({ ganadores: { ...cerradas, interes: 'b' } });
  assert.deepStrictEqual([r.ok, r.problemas.length, r.mejoras.length], [true, 0, 1]);
  assert.match(r.mejoras[0].dice, /«Al minuto de ver el precio: abrir la ruleta o iluminar la pestaña» ya se decidió: ganó la B/);
  // La del momento se decidió sola el 2-ene-2027 y ya lleva su g: sin la base, la revisión la da por cerrada igual.
  assert.strictEqual(P.PRUEBAS.momento.decidida.version, 'a');
  assert.ok(leer('index.html').includes("momento: { p: 'rpm', v: ['a', 'c'], g: 'a' }"));
});

test('compara el plazo prometido con lo que de verdad demoran los envíos', () => {
  const de = (n, a) => ({ entregas: n, en1: 0, en2: a, en3: n, mediana: 2, maximo: 3 });
  const v = C.verdades();
  assert.deepStrictEqual(C.revisarPlazo(v, { santiago: de(5, 5), regiones: de(3, 2), todos: de(8, 7) }), { problemas: [], dato: 'Van 8 entregas medidas: con 30 comparo el plazo prometido con el real.' });
  assert.strictEqual(C.revisar({ demora: { santiago: de(30, 29), regiones: de(20, 15), todos: de(50, 44) } }).ok, true);
  const mal = C.revisar({ demora: { santiago: de(30, 20), regiones: de(20, 5), todos: de(50, 25) } });
  assert.strictEqual(mal.ok, false);
  assert.match(mal.problemas[0].dice, /la tienda promete 1 a 2 días y llegaron a tiempo 25 de 50/);
  assert.strictEqual(mal.dato, 'De 50 envíos medidos, 25 llegaron en 2 días hábiles o menos (Santiago, 20 de 30; regiones, 5 de 20).');
});

test('no le cuesta nada a la tienda: los archivos se leen una vez por publicación', () => {
  C.revisar();
  const t = process.hrtime.bigint(); for (let i = 0; i < 100; i++) C.revisar();
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 200);
});

test('servidor, panel e IA DEUS: se revisa sola y se ve donde corresponde', () => {
  const sv = leer('server.js');
  assert.match(sv, /setTimeout\(revisarCoherencia, 20 \* 60000\)\.unref\(\);/);
  const i = sv.indexOf("app.get('/admin/metricas/coherencia'");
  assert.ok(i > 0 && sv.slice(i, i + 120).includes('if (!claveMetricasOk(req, res)) return;'));
  assert.ok(sv.includes('coherencia: co });') && sv.includes('coherencia: () => coherencia(),') && sv.includes('coherencia: await coherencia().catch(() => null) });'));
  const ia = require('../services/asistente');
  const r = con('index.html', '<b>$68.990</b>', '<b>$69.990</b>');
  assert.match(ia.armarDatos({ coherencia: r }).noCalza[0], /^precios: en la tienda dice «.*\$69\.990.*»; debería decir un monto de verdad/);
  assert.ok(!('noCalza' in ia.armarDatos({ coherencia: C.revisar() })), 'si todo calza no le ocupa lugar');
  // El panel: una línea si todo calza; abierta y con lo que hay que corregir si no.
  const panel = leer('admin.html'), a = panel.indexOf('  function htmlCoherencia(c){'), f = panel.slice(a, panel.indexOf('\n  }\n', a) + 4);
  const html = c => vm.runInNewContext(f + '; htmlCoherencia(c)', { c, esc: s => String(s).replace(/</g, '&lt;'), Date });
  assert.match(html(C.revisar({ ahora: Date.parse('2027-01-02T15:04:00Z') })), /^<details class="si-coh"><summary>.*La web dice lo mismo en todas partes<\/b><small>revisado 12:04<\/small>/);
  assert.match(html(r), /^<details class="si-coh mal" open>.*Una cosa no calza\..*Precios, en la tienda<\/b><small>Dice «.*\$69\.990/);
  assert.strictEqual(html(null), '');
});
