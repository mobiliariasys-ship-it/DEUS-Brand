'use strict';
// Ruleta "Gira y gana" (desde el 4-nov-2026, en lugar de la pestaña del
// sorteo): a los 3 segundos aparece, la persona deja su correo, gira (máximo
// 3 segundos) y le llega un código de 48 horas. El premio lo decide el
// servidor y lo que se cobra lo calcula calcularMonto(): el navegador solo
// manda el código. Estos tests cuidan las tres cosas que tocan plata: las
// probabilidades que eligió el dueño, que un código sirva UNA vez y antes de
// vencer, y que las tres pasarelas cobren igual con el premio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const vm = require('vm');
const ruleta = require('../services/ruleta');
const { calcularMonto, nombreProducto, llevaRegaloTapones, DESPUES } = require('../services/precio');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const HTML = leer('index.html');
const PRECIO = DESPUES.precio; // $68.990

// Almacenamiento en memoria y reloj controlable para el servicio.
function servicio(opciones = {}) {
  const datos = {};
  let t = Date.parse('2026-11-04T12:00:00Z');
  const s = ruleta.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => t,
    azar: opciones.azar,
  });
  return { s, datos, avanzar: ms => { t += ms; } };
}

test('las probabilidades son las que eligió el dueño y suman 100%', () => {
  const p = Object.fromEntries(ruleta.PREMIOS.map(x => [x.id, x.prob]));
  // 19-nov-2026: el 5% pasó a 0,1%, el 7% sale más que el $3.000 (hasta el
  // tope de $3.800 por giro) y entran el $7.000 (2%) y el $10.000 (1%).
  // Ese mismo día el 10% salió de la ruleta (prob 0) y su 0,5% pasó al $10.000.
  // 5-dic-2026: vuelve el 10% como el que más sale (40%); el 7% baja a 15%, el
  // 5% sube a 7% y el $3.000 baja a 19,3% para cerrar en 100%.
  // 12-dic-2026: la correa baja de 15% a 5% y esos 10 puntos van al $10.000
  // (1,5% → 11,5%), el que más compra por cada vez que sale.
  // 15-dic-2026: el $10.000 sube a 25%; los 13,5 puntos salen del 5% (7% → 1%)
  // y del $3.000 (19,3% → 11,8%), los que casi no venden.
  // 23-dic-2026: el $10.000 sube a 50%; los 25 puntos salen de los premios
  // chicos: 7% 15% → 3%, $3.000 11,8% → 3%, correa 5% → 1,5% y 5% 1% → 0,3%.
  assert.deepStrictEqual(p, { d3000: 0.03, p5: 0.003, correa: 0.015, p7: 0.03, d7000: 0.02, d10000: 0.50, tapones: 0.002, p10: 0.40 });
  assert.ok(p.d10000 > p.p10, 'el $10.000 es el que más sale');
  assert.ok(Object.entries(p).every(([id, x]) => id === 'd10000' || x <= p.p10), 'después, el 10%');
  // Tope del dueño: en promedio, cada giro no puede descontar más de $3.800
  // en plata (una banda; la correa y los tapones van aparte).
  const promedio = ruleta.PREMIOS.reduce((s, x) => s + x.prob * (x.monto || (x.pct ? Math.ceil(PRECIO * x.pct / 100) : 0)), 0);
  // 20-nov-2026: el 0,5% del 10% pasó al $10.000 y el tope subió a $3.810.
  // 5-dic-2026: con el 10% en 40% queda en ≈ $4.595 y el dueño aceptó $4.600.
  // 12-dic-2026: con el $10.000 en 11,5% queda en ≈ $5.595 y el dueño aceptó ese tope.
  // 15-dic-2026: con el $10.000 en 25% queda en ≈ $6.513 y el dueño aceptó ese tope.
  // 23-dic-2026: con el $10.000 en 50% queda en ≈ $8.145 y el dueño aceptó ese tope.
  assert.ok(promedio <= 8145, 'descuento promedio por giro $' + promedio.toFixed(0));
  const suma = ruleta.PREMIOS.reduce((s, x) => s + x.prob, 0);
  assert.ok(Math.abs(suma - 1) < 1e-9, 'suman ' + suma);
});

test('ningún premio que se ve en la ruleta tiene 0% (SERNAC: publicidad engañosa)', () => {
  for (const p of ruleta.PREMIOS.filter(x => x.enRuleta !== false)) assert.ok(p.prob > 0, p.etiqueta + ' nunca saldría');
});

test('el sorteo reparte exactamente según las probabilidades', () => {
  const N = 100000, cuenta = {};
  for (let i = 0; i < N; i++) {
    const p = ruleta.sortear(i / N);
    cuenta[p.id] = (cuenta[p.id] || 0) + 1;
  }
  for (const p of ruleta.PREMIOS) {
    assert.ok(Math.abs((cuenta[p.id] || 0) / N - p.prob) < 0.0001, p.id + ': ' + (cuenta[p.id] || 0) / N);
  }
  assert.strictEqual(ruleta.sortear(0).id, 'd3000');
  assert.strictEqual(ruleta.sortear(0.9999999).id, 'p10');
  assert.ok(Object.keys(cuenta).includes('p10'), 'el 10% sale en la ruleta');
});

test('los gajos de la página son los mismos premios del servidor', () => {
  // Si un premio se agrega en services/ruleta.js y no en la ruleta de la
  // página (o al revés), la ruleta se detendría en un gajo equivocado.
  const ids = [...HTML.matchAll(/\{ id: '([a-z0-9]+)',\s+a: '/g)].map(m => m[1]);
  assert.deepStrictEqual([...ids].sort(), ruleta.PREMIOS.filter(p => p.enRuleta !== false).map(p => p.id).sort());
});

test('premio a la vista y opción B: los dos premios en el título y «Girar y participar»', () => {
  // Pedidos del dueño (12-dic-2026): opción 1 de las maquetas (en el iPhone
  // el correo quedaba al fondo y el «No, gracias» se cortaba) y, el mismo día,
  // la opción B del sorteo: la DEUS Band va en el título, con la banda
  // recortada al final de la línea (sin el cuadrito de la caja ni brillo
  // rosado), y sale el recuadro del sorteo que iba bajo el botón.
  const ini = HTML.indexOf('  function pantallaInicio(segunda, sinPrueba, conCorreo, grande) {');
  assert.ok(ini > 0, 'falta pantallaInicio');
  const fn = HTML.slice(ini, HTML.indexOf('\n  }\n', ini));
  assert.ok(HTML.includes("var MAYOR = (GAJOS.filter(function (g) { return g.dorado; })[0] || {}).a || '$10.000';"));
  // Opción 1 de los textos (13-dic-2026): primero la banda y abajo «y hasta $10.000 en descuentos» con el monto dorado.
  // Desde el 1-ene-2027, «Gana hasta 3 DEUS Band gratis» con las tres en abanico (el dueño: «que salga que se sortean 3»).
  assert.ok(fn.includes(`'<div class="rl-tit rl-tit-dos"><span class="rl-tit2 tres"><span>Gana hasta <b>3 DEUS Band</b> gratis</span>' + TRES_BANDAS + '</span>' +`));
  assert.ok(HTML.includes(`Array(4).join('<img class="rl-banda" src="img/sorteo-banda.webp"`), 'tres bandas');
  assert.ok(fn.includes(`'<span class="rl-tit3">y hasta <b class="oro">' + esc(MAYOR) + '</b> en descuentos</span></div>' +`));
  assert.ok(!fn.includes('Gana hasta $') && !fn.includes('Gana una'), 'quedó un título viejo');
  // Cada línea va entera (sin cortarse) y la 1ª se achica con el ancho: con
  // 7vw, en un celular de 360 px la banda se salía de la tarjeta.
  assert.match(HTML, /\.rl-tit-dos \.rl-tit2\{[^}]*font-size:min\(28px,calc\(\(100vw - 116px\) \/ 10\.5\)\);white-space:nowrap;\}/);
  assert.match(HTML, /\.rl-tit3\{[^}]*white-space:nowrap;\}/);
  // «Un solo premio por correo» (pedido del dueño, 15-dic-2026): ya no dice «2 premios».
  assert.ok(fn.includes("'🎁 Un premio por visitarnos'"));
  assert.ok(!fn.includes('2 premios'));
  // El correo va justo bajo la rueda (la versión a de la prueba «correo»; en la b, arriba) y después «No, gracias».
  const orden = fn.indexOf('cuenta + texto + rueda(rot) + form)'), no = fn.indexOf('id="rl-no"');
  assert.ok(orden > 0 && no > orden, 'el orden debe ser rueda, correo y «No, gracias»');
  assert.ok(!fn.includes('sorteo +') && !fn.includes('rl-sb'), 'volvió el recuadro del sorteo bajo el botón');
  // El botón lo arma htmlBotonGiro() (con el reloj del 23-dic-2026 queda igual que siempre).
  assert.ok(fn.includes("      htmlBotonGiro() + '</form>';"));
  assert.ok(HTML.includes(`if (formaCd !== 'boton') return '<button class="rl-btn" id="rl-btn" type="submit">Girar y participar</button>';`));
  assert.ok(fs.statSync(path.join(__dirname, '..', 'img', 'sorteo-banda.webp')).size < 15 * 1024, 'la banda del título pesa de más');
  assert.ok(!HTML.includes('Girar la ruleta'), 'quedó el texto viejo del botón');
  assert.ok(fn.includes("card.classList.add('inicio');"));
  // En pantallas bajas la rueda se achica con transform (las luces quedan en su lugar).
  assert.ok(HTML.includes('@media (max-height:799px){.rl-card.inicio .rl-rueda{transform:scale(.84);'));
  // En las más bajas (iPhone SE con la barra de Safari, 548 px) se achica un
  // poco más y se juntan los textos: «Girar y participar» tiene que verse
  // entero aunque esté la línea del último ganador del sorteo.
  assert.ok(HTML.includes('@media (max-height:600px){.rl-card.inicio .rl-rueda{transform:scale(.64);'));
  assert.ok(HTML.includes('.rl-card.inicio .rl-tit{margin:8px 0 4px;}.rl-card.inicio .rl-sub{margin-bottom:10px;}}'));
});

test('aparece a los 3 segundos y el giro dura máximo 3 segundos', () => {
  // 20-nov-2026: de 5,4 a 3 s (el 55% de las visitas se iba antes de verla).
  assert.match(HTML, /var ESPERA_MS = 3000;/);
  // Y dice de entrada que todos los gajos son premio.
  assert.ok(HTML.includes("'<b>Premio seguro</b> y quedas en el sorteo. ' + REGLA_SORTEO"));
  assert.ok(HTML.includes('Todos los gajos son premio'));
  // El reloj avanza de a 200 ms y solo con la pestaña a la vista. Desde el
  // 12-dic-2026 es esperaVisible, para anotar a qué segundo se fue quien no
  // alcanzó a verla (test/ruleta-no-vio.test.js).
  assert.match(HTML, /esperaVisible \+= PASO_MS;\s+if \(esperaVisible < ESPERA_MS\) return;/);
  assert.ok(!/var SEGUNDOS = /.test(HTML), 'quedó el reloj viejo de 11 segundos');
  assert.match(HTML, /var GIRO_MAX_MS = 3000;/);
  // El giro se planifica para terminar ANTES de los 3 s (deja 300 ms de margen
  // para lo que tarda el celular en dibujar cada cuadro).
  assert.ok(HTML.includes('GIRO_MAX_MS / 1000 - .3'));
});

test('segunda oportunidad: al cerrar el checkout sin pagar, una sola vez', () => {
  // A quien la cerró sin girar, o a quien giró y no usó su premio (otro
  // lanzamiento, desde el 20-nov). Sin girar, nunca con un código ya aplicado.
  // La marca queda en una clave propia para que no se borre con el estado.
  const i = HTML.indexOf('window.ruletaSegundaOportunidad = function');
  assert.ok(i > 0, 'falta la segunda oportunidad');
  const fn = HTML.slice(i, HTML.indexOf('};', i));
  assert.match(fn, /if \(e\.estado === 'giro'\) \{ if \(!puedeOtroLanzamiento\(e\)\) return false; otro = true; \}/);
  assert.match(fn, /else if \(!sinCorreoAun\(e\)\) return false;/, 'o giró y no dejó su correo (versión c de la prueba)');
  assert.match(fn, /if \(localStorage\.getItem\(CLAVE_2DA\)\) return false;/);
  assert.match(fn, /if \(!otro && localStorage\.getItem\('deus-ruleta-aplicado'\)\) return false;/);
  assert.match(fn, /localStorage\.setItem\(CLAVE_2DA, '1'\);/);
  // El checkout la llama recién cuando se cierra de verdad, y no en "solo tapones".
  assert.ok(HTML.includes('if (!checkoutTapones && !checkoutSoloCorreas && window.ruletaSegundaOportunidad) window.ruletaSegundaOportunidad();'));
});

test('la pestaña del sorteo ahora abre la ruleta', () => {
  assert.ok(HTML.includes('id="ruleta-tab" onclick="abrirRuleta()"'));
  assert.ok(!HTML.includes('onclick="abrirRifa()" role="button"'), 'quedó la pestaña del sorteo');
  // Su ventana se sacó el 1-ene-2027: hablaba del sorteo de noviembre, solo entre compradores y con tapones.
  assert.ok(!HTML.includes('rifaOverlay'));
});

test('un giro por persona: el mismo correo (con puntos o +etiqueta en Gmail) recibe el mismo premio', async () => {
  const { s } = servicio();
  const a = await s.girar('camila.rojas@gmail.com');
  assert.strictEqual(a.yaGiro, false);
  assert.strictEqual(a.reenviar, true, 'el primer giro manda el correo');
  assert.match(a.publico.codigo, /^(DEUS3K|DEUS5|DEUS7|DEUS7K|DEUS10|DEUS10K|CORREA|TAPONES)-[A-HJ-NP-Z2-9]{6}$/);
  assert.strictEqual(a.paraCorreo.email, 'camila.rojas@gmail.com', 'el correo va escrito como lo dejó');
  for (const variante of ['  Camila.Rojas@Gmail.com ', 'camilarojas@gmail.com', 'c.a.m.i.l.a.rojas+ofertas@googlemail.com']) {
    const b = await s.girar(variante);
    assert.strictEqual(b.yaGiro, true, variante + ' giró de nuevo');
    assert.strictEqual(b.paraCorreo.codigo, a.publico.codigo);
  }
  const c = await s.girar('otra@gmail.com');
  assert.notStrictEqual(c.publico.codigo, a.publico.codigo);
  assert.ok(!('email' in a.publico), 'el navegador no necesita ver el correo guardado');
});

test('si alguien escribe un correo que ya giró, ve su mismo código en pantalla: solo sirve con ese correo', async () => {
  // 15-dic-2026: antes no se mostraba («búscalo en tu bandeja») y el premio
  // no se usaba. Mostrarlo es seguro: solo se cobra comprando con ese correo.
  const { s, avanzar } = servicio();
  const a = (await s.girar('camila@gmail.com')).publico;
  const otro = await s.girar('camila@gmail.com');
  assert.strictEqual(otro.publico.yaGiro, true);
  assert.strictEqual(otro.publico.codigo, a.codigo, 'muestra su mismo código, sin tener que buscar el correo');
  assert.strictEqual(otro.publico.premio.id, a.premio.id, 'el mismo premio');
  assert.strictEqual(otro.publico.usado, false);
  assert.ok(!('email' in otro.publico), 'el correo guardado no viaja al navegador');
  assert.strictEqual(otro.reenviar, false, 'no se reenvía en ráfaga (máx. 1 cada 10 min)');
  avanzar(11 * 60 * 1000);
  assert.strictEqual((await s.girar('camila@gmail.com')).reenviar, true);
  await assert.rejects(() => s.premioParaCobro(a.codigo, '', { cliente: 'intruso@gmail.com' }), e => e.codigoError === 'otro-correo');
});

test('los correos temporales y los mal escritos no pueden girar', async () => {
  const { s } = servicio();
  await assert.rejects(() => s.girar('alguien@mailinator.com'), e => e.codigoError === 'desechable');
  await assert.rejects(() => s.girar('alguien@yopmail.com'), e => e.codigoError === 'desechable');
  for (const malo of ['', 'sin-arroba', 'a@b', '<script>@x.com', 'x'.repeat(300) + '@gmail.com', '+@gmail.com']) {
    await assert.rejects(() => s.girar(malo), e => e.codigoError === 'formato', JSON.stringify(malo).slice(0, 40));
  }
});

test('los códigos no se pueden adivinar ni romper con textos raros', async () => {
  const { s } = servicio();
  const codigos = new Set();
  for (let i = 0; i < 300; i++) codigos.add((await s.girar('p' + i + '@gmail.com')).publico.codigo);
  assert.strictEqual(codigos.size, 300, 'se repitió un código');
  for (const raro of ['__proto__', 'constructor', 'toString', 'DEUS3K-', '../../etc', 'a'.repeat(500), '<img src=x>']) {
    const v = await s.validar(raro);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.error, 'no-existe', raro.slice(0, 20));
  }
});

test('el código de la ruleta dura 24 horas y sirve una sola vez', async () => {
  const { s, avanzar } = servicio();
  const { codigo } = (await s.girar('a@gmail.com')).publico;
  assert.strictEqual((await s.validar(codigo.toLowerCase())).ok, true, 'se acepta en minúscula');
  assert.strictEqual((await s.validar('DEUS5-XXXX')).error, 'no-existe');
  assert.strictEqual(ruleta.VIGENCIA_MS, 24 * 3600 * 1000, 'pedido del dueño, 15-dic-2026');
  avanzar(24 * 3600 * 1000 - 1000);
  assert.strictEqual((await s.validar(codigo)).ok, true, 'a 1 segundo de vencer todavía sirve');
  assert.strictEqual(await s.marcarUsado(codigo, 'orden-1'), true);
  assert.strictEqual(await s.marcarUsado(codigo, 'orden-2'), false, 'un reaviso no pisa la primera orden');
  assert.strictEqual((await s.validar(codigo)).error, 'usado');
  const { s: s2, avanzar: av2 } = servicio();
  const otro = (await s2.girar('b@gmail.com')).publico;
  av2(24 * 3600 * 1000 + 1000);
  assert.strictEqual((await s2.validar(otro.codigo)).error, 'vencido');
  assert.match((await s2.validar(otro.codigo)).mensaje, /Gira la ruleta de nuevo/);
});

test('premio vencido sin usar: a las 24 h el mismo correo gira de nuevo al tiro por otro código', async () => {
  const H = 3600 * 1000;
  assert.strictEqual(ruleta.REGIRO_MS, undefined, 'ya no hay que esperar 24 h más después de vencer');
  const { s, avanzar } = servicio();
  const a = (await s.girar('vuelve@gmail.com')).publico;
  // Vigente: el mismo premio y código, a la vista.
  avanzar(23 * H);
  let r = (await s.girar('vuelve@gmail.com')).publico;
  assert.deepStrictEqual([r.yaGiro, r.codigo, r.vence], [true, a.codigo, a.vence]);
  // Vencido (24 h): gira de nuevo, también con la variante de Gmail.
  avanzar(1 * H + 1000);
  const b = (await s.girar('v.uelve+otra@gmail.com')).publico;
  assert.strictEqual(b.yaGiro, false);
  assert.ok(b.codigo && b.codigo !== a.codigo, 'sale un código nuevo');
  assert.strictEqual(Date.parse(b.vence) - Date.parse(a.vence), 1000 + 24 * H, '24 h desde que vuelve a girar');
  assert.strictEqual((await s.validar(b.codigo)).ok, true);
  assert.strictEqual((await s.validar(a.codigo)).error, 'vencido', 'el código viejo sigue vencido');
  assert.strictEqual((await s.girar('vuelve@gmail.com')).publico.codigo, b.codigo, 'con el nuevo vigente no gira otra vez');
  // El panel ve los dos giros; el segundo marcado como «regiro».
  const l = await s.lista();
  assert.deepStrictEqual(l.map(x => [x.estado, x.regiro]), [['vigente', true], ['vencido', false]]);
  assert.deepStrictEqual(await s.resumen().then(x => [x.giros, x.regiros, x.usadosRegiro]), [2, 1, 0]);
  await s.marcarUsado(b.codigo, 'orden-1');
  assert.deepStrictEqual(await s.resumen().then(x => [x.regiros, x.usadosRegiro]), [1, 1]);
});

test('los códigos que genera el dueño siguen durando 48 horas', async () => {
  const { s, avanzar } = servicio();
  const [c] = await s.generarUnoDeCada();
  avanzar(47 * 3600 * 1000);
  assert.strictEqual((await s.validar(c.codigo)).ok, true);
  avanzar(2 * 3600 * 1000);
  assert.strictEqual((await s.validar(c.codigo)).error, 'vencido');
});

test('un premio USADO no da otro giro, pase el tiempo que pase', async () => {
  const { s, avanzar } = servicio();
  const a = (await s.girar('compro@gmail.com')).publico;
  await s.marcarUsado(a.codigo, 'orden-9');
  avanzar(30 * 24 * 3600 * 1000);
  const r = (await s.girar('compro@gmail.com')).publico;
  assert.strictEqual(r.yaGiro, true);
  assert.strictEqual(r.usado, true);
  assert.strictEqual(r.giraDesde, undefined);
  assert.strictEqual(r.codigo, undefined, 'el código sigue sin mostrarse en pantalla');
});

test('la página: al vencer gira de nuevo, y la barra cuenta lo que le queda al código', () => {
  assert.ok(!HTML.includes('REGIRO_MS') && !leer('services', 'ruleta.js').includes('REGIRO_MS'), 'quedó la espera de 24 h');
  assert.ok(!/renovar|renueva/i.test(HTML.slice(HTML.indexOf('function pintarFlota'), HTML.indexOf('function cerrarRuleta'))), 'quedó lo de renovar');
  assert.ok(!/búscalo en tu bandeja/i.test(HTML), 'quedó la pantalla vieja sin código');
  // Vencido: «Girar de nuevo» lleva a girar con el mismo correo escrito.
  assert.ok(HTML.includes('<button type="button" class="rl-btn" id="rl-otra">Girar de nuevo</button>'));
  // Sin contar de nuevo en la prueba del correo (la ruleta aprende).
  assert.ok(HTML.includes("guardar({ estado: 'visto' }); pintarFlota(); pantallaInicio(false, true);"));
  // Al volver con el premio vencido y sin usar, la ruleta parte de cero (salvo que lo haya usado).
  const f = HTML.slice(HTML.indexOf('function reiniciarSiVencio'), HTML.indexOf('})();', HTML.indexOf('function reiniciarSiVencio')));
  assert.match(f, /e\.estado !== 'giro' \|\| e\.usado \|\| !v \|\| Date\.now\(\) < v\) return seguir\(\);/);
  assert.match(f, /d\.error === 'usado' \|\| d\.error === 'par-usado'/);
  assert.match(f, /d\.error === 'vencido'\) limpiar\(\);/);
  assert.ok(HTML.includes('} else reiniciarSiVencio(function () {'));
  // Contador en la barra, solo con un código vivo.
  assert.equal(HTML.split('<span class="ab-rl-cod"><span class="ab-rl-sep"> · </span>⏳ tu código vence en <b class="ab-rl-hora">--:--:--</b></span>').length, 3, 'en las dos copias de la barra');
  const r = HTML.slice(HTML.indexOf('function relojBarra'), HTML.indexOf('setInterval(relojBarra, 1000);'));
  assert.match(r, /var vivo = e\.estado === 'giro' && !!e\.codigo && !e\.usado && resta > 0;/);
  assert.ok(HTML.includes('html:not(.rl-cod-vivo) .ab-rl-cod,html.rl-cod-vivo .ab-rl-si,html.rl-cod-vivo .ab-rl-ya{display:none;}'));
  // El botón del correo del premio deja el código guardado como su premio.
  assert.ok(HTML.includes("var deRuleta = /^(premio|premio2|rec1|rec2)$/.test(correoUrl)"));
  assert.ok(HTML.includes('if (opciones.alAplicar) { try { opciones.alAplicar(d); } catch (x) {} }'));
  assert.ok(HTML.includes("var aCorreo = e.email ? esc(e.email) : 'tu correo';"));
});

test('un solo código por correo: solo lo usa el correo que lo ganó, una vez', async () => {
  const { s } = servicio();
  const { codigo } = (await s.girar('dueno.real@gmail.com')).publico;
  // Otro correo (aunque tenga el código) no lo puede usar: se le dice qué correo usar, enmascarado.
  await assert.rejects(() => s.premioParaCobro(codigo, '', { cliente: 'otro@gmail.com' }),
    e => e.codigoError === 'otro-correo' && e.campo === 'email' && e.message.includes('du•••@gmail.com') && !e.message.includes('dueno.real'));
  await assert.rejects(() => s.premioParaCobro(codigo, '', {}), e => e.codigoError === 'otro-correo', 'sin correo tampoco');
  // El dueño sí, escriba su correo como lo escriba (Gmail ignora puntos, +etiqueta y mayúsculas).
  assert.ok(await s.premioParaCobro(codigo, '', { cliente: 'dueno.real@gmail.com' }));
  assert.ok(await s.premioParaCobro(codigo, '', { cliente: 'D.U.E.N.O.Real+tienda@Gmail.com' }), 'el mismo correo escrito distinto');
  await s.marcarUsado(codigo, 'orden-9');
  await assert.rejects(() => s.premioParaCobro(codigo, '', { cliente: 'dueno.real@gmail.com' }), e => e.codigoError === 'usado');
});

test('una compra lleva UN solo código: dos juntos no pasan', async () => {
  const { s } = servicio();
  const a = (await s.girar('uno@gmail.com')).publico.codigo;
  const otra = await s.girar('uno+dos@gmail.com');
  assert.strictEqual(otra.yaGiro, true);
  assert.strictEqual(otra.paraCorreo.codigo, a, 'el mismo correo no tiene un segundo código');
  const c = (await s.girar('otra.persona@gmail.com')).publico.codigo;
  for (const varios of [[a, c], a + ',' + c, a + ' ' + c, a + ';' + c, { codigo: a }, 12345]) {
    await assert.rejects(() => s.premioParaCobro(varios, '', { cliente: 'uno@gmail.com' }),
      e => e.codigoError === 'uno-solo' && e.message === 'Solo se puede usar un código por compra.', JSON.stringify(varios));
  }
  assert.ok(HTML.includes("msg.textContent = 'Solo se puede usar un código por compra.';"), 'el checkout tampoco deja pegar dos');
  // El checkout manda un solo código (un string), nunca una lista.
  assert.ok(HTML.includes("codigoPremio: (!checkoutTapones && !checkoutSoloCorreas && premioRuleta) ? premioRuleta.codigo : ''"));
  assert.ok(HTML.includes("k.textContent = 'Código · uno por compra';"));
});

test('desde la ruleta, el checkout trae escrito el correo con el que giró', () => {
  assert.ok(HTML.includes('if (em && !em.value && e.email) {'));
  assert.ok(HTML.includes('em.value = e.email;'));
});

test('premioParaCobro: sin código nada; con uno malo, un mensaje para el cliente', async () => {
  const { s } = servicio();
  assert.strictEqual(await s.premioParaCobro('', ''), null);
  assert.strictEqual(await s.premioParaCobro(null), null);
  await assert.rejects(() => s.premioParaCobro('NOEXISTE-1234'), /no existe/);
});

test('la correa: color elegido de base, negra si nunca eligió, y se puede cambiar al pagar', async () => {
  // azar en la mitad del tramo de la correa, calculado de las probabilidades
  // para que el test no se rompa cuando el dueño las cambie.
  let desde = 0;
  for (const p of ruleta.PREMIOS) { if (p.id === 'correa') break; desde += p.prob; }
  const enCorrea = desde + ruleta.premioPorId('correa').prob / 2;
  const { s } = servicio({ azar: () => enCorrea });
  const { codigo, premio } = (await s.girar('c@gmail.com')).publico;
  const yo = { cliente: 'c@gmail.com' };
  assert.strictEqual(premio.id, 'correa');
  assert.strictEqual((await s.premioParaCobro(codigo, '', yo)).color, 'negra');
  assert.strictEqual(await s.elegirColor(codigo, 'gris'), true);
  assert.strictEqual(await s.elegirColor(codigo, 'rosada'), false, 'no hay correa de tela rosada');
  assert.strictEqual((await s.premioParaCobro(codigo, '', yo)).color, 'gris');
  assert.strictEqual((await s.premioParaCobro(codigo, 'negra', yo)).color, 'negra', 'el checkout manda el color final');
  await s.marcarUsado(codigo, 'orden-1');
  assert.strictEqual(await s.elegirColor(codigo, 'negra'), false, 'después de comprar ya no se cambia');
});

test('lo que se cobra con cada premio', () => {
  const m = premio => calcularMonto({ cantidad: 1, premio });
  assert.strictEqual(m(null).total, PRECIO);
  assert.strictEqual(m({ tipo: 'descuento', monto: 3000 }).total, PRECIO - 3000);
  // El % se redondea a favor del cliente: 5% de 68.990 = 3.449,5 → 3.450.
  assert.strictEqual(m({ tipo: 'descuento', pct: 5 }).descuento, 3450);
  assert.strictEqual(m({ tipo: 'descuento', pct: 7 }).descuento, 4830);
  assert.strictEqual(m({ tipo: 'descuento', pct: 10 }).total, PRECIO - 6899);
  // Con 2 bandas el % va sobre las dos; el monto fijo, una vez.
  assert.strictEqual(calcularMonto({ cantidad: 2, premio: { tipo: 'descuento', pct: 5 } }).descuento, Math.ceil(PRECIO * 2 * 0.05));
  assert.strictEqual(calcularMonto({ cantidad: 2, premio: { tipo: 'descuento', monto: 3000 } }).descuento, 3000);
  // Correa y tapones no cambian el monto: cambian el paquete.
  const correa = m({ tipo: 'correa', color: 'gris' });
  assert.strictEqual(correa.total, PRECIO);
  assert.strictEqual(correa.correaPremio, 'gris');
  assert.deepStrictEqual(correa.correas, [], 'la correa del premio no se cobra como par extra');
  assert.strictEqual(m({ tipo: 'correa', color: 'verde' }).correaPremio, 'negra');
  const tap = m({ tipo: 'tapones' });
  assert.strictEqual(tap.total, PRECIO);
  assert.strictEqual(tap.regaloPremio, true);
  assert.strictEqual(llevaRegaloTapones({ premio: { tipo: 'tapones' } }), true);
  // El envío no se descuenta, y en una compra de solo tapones el premio no va.
  assert.strictEqual(calcularMonto({ cantidad: 1, shippingCost: 4000, premio: { tipo: 'descuento', monto: 3000 } }).total, PRECIO - 3000 + 4000);
  assert.strictEqual(calcularMonto({ cantidad: 1, soloTapones: true, premio: { tipo: 'descuento', monto: 3000 } }).descuento, 0);
  assert.strictEqual(nombreProducto({ qty: 1, correaPremio: 'gris' }), 'DEUS Band + 2 correas extra grises (premio ruleta)');
});

test('el navegador no puede mandar la correa del premio como un par extra pagado', () => {
  // Las claves de la correa del premio NO son claves de CORREAS: si el
  // navegador las mandara en `correas`, no se cobrarían ni se regalarían.
  const r = calcularMonto({ cantidad: 1, correas: ['negra', 'gris', 'tela-gris'] });
  assert.deepStrictEqual(r.correas, []);
  assert.strictEqual(r.correaPremio, null);
});

test('el checkout estima el descuento con la MISMA regla que el servidor', () => {
  assert.ok(HTML.includes("if (pr.tipo === 'descuento') d = pr.monto ? pr.monto : Math.ceil(bandas * (pr.pct || 0) / 100);"));
  assert.match(leer('services', 'precio.js'), /Math\.ceil\(precioBanda\(\) \* \(qty \|\| 1\) \* premio\.pct \/ 100\)/);
  // Recordatorio (21-nov-2026): la correa o los tapones + un %, igual en los dos lados.
  assert.ok(HTML.includes('if (pr.pctExtra) d += Math.ceil(bandas * pr.pctExtra / 100);'));
  assert.match(leer('services', 'precio.js'), /if \(premio\.pctExtra\) d \+= Math\.ceil\(precioBanda\(\) \* \(qty \|\| 1\) \* premio\.pctExtra \/ 100\)/);
});

test('las tres pasarelas validan el código antes de cobrar y lo marcan usado al aprobarse', () => {
  for (const archivo of [['server.js'], ['routes', 'flow.js'], ['routes', 'transbank.js']]) {
    const src = leer(...archivo);
    const n = archivo.join('/');
    assert.ok(src.includes('if (!soloCorreas) premio = await ruleta_.servicio().premioParaCobro(codigoPremio, colorPremio, { cliente: ' + (n === 'routes/transbank.js' ? 'customerEmail' : 'correoCliente') + ' })'), n + ': no valida (ni reserva) el código');
    assert.ok(src.includes("return res.status(400).json({ error: e.message, campo: e.campo || 'codigo' })"), n + ': un código malo no se le avisa al cliente');
    assert.ok(src.includes('.marcarUsado('), n + ': el código quedaría reutilizable');
  }
  // Mercado Pago no acepta ítems negativos: con descuento, una sola línea al monto rebajado.
  assert.ok(leer('server.js').includes('unit_price: m.productos - m.descuento'));
  // El checkout manda el código y el color con el pedido.
  assert.ok(HTML.includes("codigoPremio: (!checkoutTapones && !checkoutSoloCorreas && premioRuleta) ? premioRuleta.codigo : ''"));
});

test('el servidor limita los intentos (girar, consultar códigos y elegir color)', () => {
  const src = leer('server.js');
  for (const l of ['giroNuevoIp = limitador(5, HORA)', 'giroPedidoIp = limitador(15, HORA)', 'giroNuevoTodos = limitador(120, DIEZ_MIN)',
                   'codigoConsultaIp = limitador(30, DIEZ_MIN)', 'codigoFalloIp = limitador(10, DIEZ_MIN)', 'colorIp = limitador(20, DIEZ_MIN)']) {
    assert.ok(src.includes(l), 'falta ' + l);
  }
  // Al navegador va r.publico (sin el código si ya había girado), nunca
  // r.paraCorreo. Con el freno por Gmail lleva además correoEnPausa (ver
  // test/freno-gmail-ruleta.test.js).
  assert.ok(src.includes('res.json(enPausa ? { ...r.publico, correoEnPausa: true } : r.publico);'));
  assert.ok(!src.includes('res.json(r.paraCorreo'));
});

test('el panel ve cuánta gente dejó su correo, los correos y qué pasó con cada premio', async () => {
  const { s, avanzar } = servicio();
  const a = (await s.girar('Primera.Persona@gmail.com')).publico;
  avanzar(60 * 1000);
  const b = (await s.girar('segunda@hotmail.com')).publico;
  await s.girar('segunda+repetida@hotmail.com'); // mismo correo: no suma otra fila
  let l = await s.lista();
  assert.strictEqual(l.length, 2);
  assert.deepStrictEqual(l.map(x => x.email), ['segunda@hotmail.com', 'primera.persona@gmail.com'], 'del más nuevo al más viejo, como lo escribió');
  assert.ok(l.every(x => x.estado === 'vigente' && x.codigo && x.premio && x.fecha && x.vence));
  await s.marcarUsado(a.codigo, 'orden-77');
  avanzar(49 * 3600 * 1000);
  l = await s.lista();
  assert.strictEqual(l.find(x => x.codigo === a.codigo).estado, 'usado');
  assert.strictEqual(l.find(x => x.codigo === a.codigo).orden, 'orden-77');
  assert.strictEqual(l.find(x => x.codigo === b.codigo).estado, 'vencido');
  const src = leer('server.js');
  // Con las pruebas de la ruleta que se ajustan solas (🎯 La ruleta aprende, 23-dic-2026).
  assert.ok(src.includes("res.json({ ...(await s.resumen()), personas: await s.lista(), sorteo: await s.resumenSorteo(), pruebas, pruebasCorreos, pruebasTienda, embudo });"));
  // Los correos son datos personales: el endpoint pide la clave del panel.
  const ep = src.slice(src.indexOf("app.get('/admin/ruleta'"), src.indexOf("app.get('/admin/ruleta'") + 500);
  assert.ok(ep.includes("if ((req.query.clave || '') !== clave) return res.status(403)"));
  const admin = leer('admin.html');
  assert.ok(admin.includes('<section id="sec-ruleta">'));
  assert.ok(admin.includes('cargarResenasPanel(); cargarRuleta();'), 'se carga al entrar al panel');
  assert.ok(admin.includes("if(/^[=+\\-@]/.test(v)) v = \"'\" + v;"), 'el CSV no deja colar fórmulas en Excel');
});

test('Netlify pasa /ruleta/* al servidor y los códigos no van al repositorio', () => {
  assert.match(leer('netlify.toml'), /from = "\/ruleta\/\*"\s+to = "https:\/\/deus-band\.onrender\.com\/ruleta\/:splat"/);
  assert.match(leer('.gitignore'), /^ruleta\.json$/m);
});

// Captura lo que se le mandaría a Resend, sin red (igual que en correas.test.js).
async function conCorreos(fn) {
  const enviados = [];
  const orig = https.request;
  const entorno = { k: process.env.RESEND_API_KEY, t: process.env.MAIL_TO };
  process.env.RESEND_API_KEY = 'test';
  process.env.MAIL_TO = 'despacho@ejemplo.com';
  https.request = (opts, cb) => {
    const req = new EventEmitter();
    let cuerpo = '';
    req.setTimeout = () => req;
    req.destroy = () => {};
    req.write = c => { cuerpo += c; };
    req.end = () => {
      enviados.push(JSON.parse(cuerpo));
      const res = new EventEmitter();
      res.statusCode = 200;
      cb(res);
      res.emit('data', '{}');
      res.emit('end');
    };
    return req;
  };
  try { await fn(); } finally {
    https.request = orig;
    if (entorno.k === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = entorno.k;
    if (entorno.t === undefined) delete process.env.MAIL_TO; else process.env.MAIL_TO = entorno.t;
  }
  return enviados;
}

test('el correo del premio lleva el código, el envío gratis y el botón que lo aplica', async () => {
  const email = require('../services/email');
  const [desc] = await conCorreos(() => email.enviarPremioRuleta({
    email: 'camila@gmail.com', codigo: 'DEUS3K-K7Q2', vence: '2026-11-06T18:42:00Z',
    premio: { id: 'd3000', etiqueta: '$3.000 OFF', tipo: 'descuento', monto: 3000 }
  }));
  assert.deepStrictEqual(desc.to, ['camila@gmail.com']);
  assert.match(desc.subject, /\$3\.000 OFF \+ envío gratis/);
  assert.ok(desc.html.includes('DEUS3K-K7Q2'));
  assert.ok(desc.html.includes('https://deusbrand.cl/?premio=DEUS3K-K7Q2'));
  assert.ok(desc.html.includes('$65.990'), 'muestra el precio con el descuento');
  assert.ok(desc.html.includes('este mismo correo'), 'avisa que se usa con el mismo correo');
  const [correa] = await conCorreos(() => email.enviarPremioRuleta({
    email: 'camila@gmail.com', codigo: 'CORREA-K7Q2', vence: '2026-11-06T18:42:00Z',
    premio: { id: 'correa', etiqueta: 'Correa extra', tipo: 'correa' }
  }));
  // El color se elige en la web al usar el código, no en el correo.
  // (3-dic-2026: el botón lleva al final la marca del correo, &c=premio, para contar los clics.)
  assert.ok(correa.html.includes('https://deusbrand.cl/?premio=CORREA-K7Q2&c=premio"'));
  assert.ok(!correa.html.includes('&color='), 'el correo no debe hacer elegir el color');
  assert.ok(correa.html.includes('el color de la de tela lo eliges en la web cuando uses tu código'));
  // Desde el 31-dic-2026 son 2 correas extra (pedido del dueño).
  assert.match(correa.subject, /2 correas extra \+ envío gratis/);
  assert.ok(correa.html.includes('<b>4 correas</b>'));
  // La foto muestra las 2 correas del premio, no 3 (con la gris al lado parecían 3).
  assert.strictEqual((correa.html.match(/img\/correa-(silicona|nylon-[a-z]+)\.webp/g) || []).length, 2);
});

test('el correo de despacho dice qué correa del premio meter en el paquete', async () => {
  const email = require('../services/email');
  const [d] = await conCorreos(() => email.enviarPagoConfirmado(
    { id: '123', transaction_amount: 65990, payer: { email: 'c@gmail.com' } },
    { customer: { name: 'Camila' }, color: 'negra', correas: [], correaPremio: 'gris', descuento: 3000, codigoPremio: 'DEUS3K-K7Q2', shipping: { cost: 0, address: {} } }
  ));
  assert.ok(d.html.includes('INCLUIR EN EL PAQUETE: 2 CORREAS EXTRA GRISES (PREMIO RULETA)'));
  assert.ok(d.html.includes('Premio ruleta DEUS3K-K7Q2: −$3.000'));
  assert.match(d.subject, /\+ ➕ CORREAS/);
});

test('el dueño genera uno de cada premio desde el panel: 48 h, una vez y no son giros', async () => {
  const { s, avanzar } = servicio();
  const cods = await s.generarUnoDeCada();
  assert.deepStrictEqual(cods.map(c => c.premio.id), ['d3000', 'p5', 'correa', 'p7', 'd7000', 'd10000', 'tapones', 'p10']);
  for (const c of cods) {
    assert.match(c.codigo, /^[A-Z0-9]{3,8}-[A-Z0-9]{6}$/);
    assert.strictEqual(Date.parse(c.vence) - Date.parse('2026-11-04T12:00:00Z'), 48 * 3600 * 1000, 'duran 48 horas');
    assert.strictEqual(c.email, null);
  }
  assert.strictEqual(new Set(cods.map(c => c.codigo)).size, ruleta.PREMIOS.length, 'todos distintos');
  // Sin correo: cualquiera lo puede usar, pero UNA sola vez.
  const diez = cods.find(c => c.premio.id === 'p10');
  const r = await s.premioParaCobro(diez.codigo, null, { cliente: 'cualquiera@gmail.com' });
  assert.deepStrictEqual([r.id, r.pct], ['p10', 10]);
  await s.marcarUsado(diez.codigo, 'orden-1');
  await assert.rejects(s.premioParaCobro(diez.codigo, null, { cliente: 'otra@gmail.com' }), /ya se usó/);
  // No son giros: no suman en el resumen ni le quitan el giro a nadie.
  const res = await s.resumen();
  assert.strictEqual(res.giros, 0);
  assert.strictEqual(res.manuales, ruleta.PREMIOS.length);
  assert.strictEqual((await s.girar('cualquiera@gmail.com')).yaGiro, false, 'usar un código generado no le quita el giro');
  assert.strictEqual((await s.lista()).filter(x => x.manual).length, ruleta.PREMIOS.length);
  // Vencen a las 48 horas, igual que los de la ruleta.
  avanzar(49 * 3600 * 1000);
  await assert.rejects(s.premioParaCobro(cods[0].codigo, null, { cliente: 'x@gmail.com' }), /venció/);
});

test('un código generado con correo solo lo puede usar ese correo', async () => {
  const { s } = servicio();
  const c = await s.generar('correa', { email: 'Cliente.Fiel@gmail.com' });
  assert.strictEqual(c.email, 'cliente.fiel@gmail.com');
  await assert.rejects(s.premioParaCobro(c.codigo, 'gris', { cliente: 'otro@gmail.com' }), e => e.codigoError === 'otro-correo');
  const r = await s.premioParaCobro(c.codigo, 'gris', { cliente: 'clientefiel@gmail.com' });
  assert.deepStrictEqual([r.id, r.color], ['correa', 'gris']);
  await assert.rejects(s.generar('p50'), /Premio desconocido/);
  await assert.rejects(s.generar('p5', { email: 'x@mailinator.com' }), e => e.codigoError === 'desechable');
});

test('el panel genera códigos con su clave y no los mezcla con los correos de la ruleta', () => {
  const src = leer('server.js');
  const i = src.indexOf("app.post('/admin/ruleta/generar'");
  assert.ok(i > 0, 'falta el endpoint');
  const ep = src.slice(i, i + 700);
  assert.ok(ep.includes("if ((req.query.clave || '') !== clave) return res.status(403)"), 'pide la clave del panel');
  assert.ok(ep.includes('generarUnoDeCada'));
  const admin = leer('admin.html');
  assert.ok(admin.includes("fetch(BASE+'/admin/ruleta/generar?clave='"));
  assert.ok(admin.includes('<option value="todos">Uno de cada premio</option>'));
  assert.ok(admin.includes('var pers = todos.filter(function(p){ return !p.manual; });'), 'los generados no cuentan como gente que giró');
  assert.ok(admin.includes('return !p.manual && p.email;'), '"Copiar correos" no copia los generados');
});

test('el $10.000 va en dorado y los premios nuevos se cobran como monto fijo', () => {
  // Pedido del dueño (19-nov-2026): $10.000 OFF en dorado (1%) y $7.000 OFF (2%).
  const gajos = HTML.slice(HTML.indexOf('var GAJOS = ['), HTML.indexOf('];', HTML.indexOf('var GAJOS = [')));
  assert.match(gajos, /\{ id: 'd10000',\s+a: '\$10\.000', b: 'OFF', dorado: true(, nivel: \d+)? \}/);
  assert.match(gajos, /\{ id: 'd7000',\s+a: '\$7\.000',\s+b: 'OFF'(, nivel: \d+)? \}/);
  assert.strictEqual((gajos.match(/dorado: true/g) || []).length, 1, 'un solo gajo dorado');
  // El dorado no le quita su color a los demás: siguen negro, gris y rosado.
  assert.ok(HTML.includes("var k = p.dorado ? DORADO : (normales++ % DORADO), col = PALETA[k][2];"));
  assert.strictEqual(calcularMonto({ cantidad: 1, premio: { tipo: 'descuento', monto: 7000 } }).total, PRECIO - 7000);
  assert.strictEqual(calcularMonto({ cantidad: 1, premio: { tipo: 'descuento', monto: 10000 } }).total, PRECIO - 10000);
});

// Pedido del dueño (12-dic-2026): «que el 10% no quede al lado del $10.000, es
// frustrante que no le salga». Se leen los gajos y destino() tal como los usa
// la página (con el azar que diga cada prueba).
function ruedaDeLaPagina(azar) {
  const ini = HTML.indexOf('var GAJOS = [');
  const gajos = HTML.slice(ini, HTML.indexOf('];', ini) + 2);
  const i0 = HTML.indexOf('  function indiceDe(id) {');
  const indiceDe = HTML.slice(i0, HTML.indexOf('\n', i0));
  const d0 = HTML.indexOf('  function destino(id) {');
  const destino = HTML.slice(d0, HTML.indexOf('\n  }\n', d0) + 4).replace(/Math\.random\(\)/g, 'azar()');
  return vm.runInNewContext(gajos + '\n' + indiceDe + '\n' + destino + '\n({ GAJOS: GAJOS, destino: destino })', { azar });
}

test('rueda sin «casi $10.000»: el 10% lejos del dorado y los premios más raros a su lado', () => {
  const { GAJOS } = ruedaDeLaPagina(() => .5);
  const ids = GAJOS.map(g => g.id), n = ids.length;
  const dist = (a, b) => { const d = Math.abs(ids.indexOf(a) - ids.indexOf(b)); return Math.min(d, n - d); };
  const vecinos = id => { const i = ids.indexOf(id); return [ids[(i + n - 1) % n], ids[(i + 1) % n]]; };
  assert.deepStrictEqual([...ids].sort(), ruleta.PREMIOS.map(p => p.id).sort(), 'un gajo por premio del servidor');
  // El $10.000 sigue dorado arriba, a la izquierda del puntero (19-nov-2026).
  assert.strictEqual(ids[n - 1], 'd10000');
  // El 10% lejos del $10.000 y los «gemelos» separados: de reojo se leen igual.
  assert.ok(dist('p10', 'd10000') >= 3, 'el 10% quedó cerca del $10.000');
  assert.ok(dist('p7', 'd7000') >= 2, 'el 7% quedó pegado al $7.000');
  // Al lado del dorado van premios de los que menos salen: quedar pegado al
  // $10.000 pasa en menos de 3 de cada 100 giros (antes en 55). Desde el
  // 15-dic-2026 el 5% (1%) sale menos que el $7.000 (2%), pero el 5% va abajo
  // (19-nov-2026): basta con que los dos vecinos estén entre los 3 más raros.
  // Desde el 23-dic-2026 también la correa (1,5%) sale menos que el $7.000, y
  // la correa no puede ir al lado del dorado sin desarmar la rueda: entre los 4
  // más raros, y que sumen menos de 3 de cada 100 giros.
  const prob = Object.fromEntries(ruleta.PREMIOS.map(p => [p.id, p.prob]));
  const raros = ruleta.PREMIOS.filter(p => p.id !== 'd10000').sort((a, b) => a.prob - b.prob).slice(0, 4).map(p => p.id);
  vecinos('d10000').forEach(v => assert.ok(raros.includes(v), v + ' sale mucho para ir al lado del $10.000'));
  assert.ok(vecinos('d10000').reduce((s, id) => s + prob[id], 0) < .03);
  // El premio que más sale tiene a los dos lados premios más chicos.
  const nivel = Object.fromEntries(GAJOS.map(g => [g.id, g.nivel]));
  assert.deepStrictEqual(Object.values(nivel).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(nivel.d10000, 8);
  const comun = ruleta.PREMIOS.reduce((a, b) => (b.prob > a.prob ? b : a)).id;
  vecinos(comun).forEach(v => assert.ok(nivel[v] < nivel[comun], v + ' vale más que el ' + comun));
  // El 5% sigue abajo y en gris (19-nov-2026), y ningún gajo toca a otro de su color.
  const normales = ids.filter(id => id !== 'd10000');
  const color = id => (id === 'd10000' ? 'dorado' : ['negro', 'gris', 'rosado'][normales.indexOf(id) % 3]);
  assert.ok(ids.indexOf('p5') === 3 || ids.indexOf('p5') === 4, 'el 5% abajo');
  assert.strictEqual(color('p5'), 'gris');
  ids.forEach((id, i) => assert.notStrictEqual(color(id), color(ids[(i + 1) % n]), id + ' y ' + ids[(i + 1) % n] + ' del mismo color'));
});

test('la rueda frena dentro del gajo ganador, del lado del vecino más chico', () => {
  for (const r of [0, .25, .5, .75, .999]) {
    const { GAJOS, destino } = ruedaDeLaPagina(() => r);
    const n = GAJOS.length, paso = 360 / n;
    GAJOS.forEach((g, i) => {
      // El puntero (arriba) queda sobre el ángulo -giro de la rueda.
      const a = ((-destino(g.id) % 360) + 360) % 360;
      assert.ok(a > i * paso + 2 && a < (i + 1) * paso - 2, g.id + ' frena fuera de su gajo: ' + a);
      const izq = GAJOS[(i + n - 1) % n], der = GAJOS[(i + 1) % n];
      const lado = a < i * paso + paso / 2 ? 'izq' : 'der';
      assert.strictEqual(lado, izq.nivel < der.nivel ? 'izq' : 'der', g.id + ' frena del lado del premio más grande');
    });
  }
});

// ── Otra oportunidad de lanzamiento (pedido del dueño, 20-nov-2026) ──
// Quien giró y no usó su premio lanza una vez más: sale un premio distinto,
// le llegan los dos códigos al correo y elige uno (usar uno anula el otro).
// Con azar 0,4 el primer giro cae en el 7% y el segundo (sin el 7%) en el $10.000
// (con las probabilidades del 12-dic-2026; con las del 5-dic se usaba 0,5 y
// el segundo caía en el $7.000).

test('otro lanzamiento: solo quien giró (con su código), una vez, y sale un premio distinto', async () => {
  // 0,075: en el 1º sale el 7% y en el 2º (sin el 7%, pesos normalizados del
  // 23-dic-2026) el $10.000. Con los del 15-dic se usaba 0,3.
  const { s, avanzar } = servicio({ azar: () => 0.075 });
  const a = (await s.girar('lanza@gmail.com')).publico;
  assert.strictEqual(a.premio.id, 'p7');
  // Sin el código del primer giro (o con otro correo) no se puede.
  await assert.rejects(() => s.otroLanzamiento('lanza@gmail.com', 'DEUS7-AAAAAA'), e => e.codigoError === 'sin-giro');
  await assert.rejects(() => s.otroLanzamiento('otro@gmail.com', a.codigo), e => e.codigoError === 'sin-giro');
  await assert.rejects(() => s.otroLanzamiento('nuevo@gmail.com', ''), e => e.codigoError === 'sin-giro');
  avanzar(10 * 3600 * 1000);
  // El mismo correo escrito distinto (Gmail) y el código en minúscula sirven.
  const r = await s.otroLanzamiento('l.anza+x@gmail.com', a.codigo.toLowerCase());
  assert.strictEqual(r.yaLanzo, false);
  assert.strictEqual(r.reenviar, true);
  assert.strictEqual(r.publico.premio.id, 'd10000', 'no repite el 7% que ya tiene');
  assert.ok(r.publico.codigo && r.publico.codigo !== a.codigo);
  assert.strictEqual(r.publico.anterior.codigo, a.codigo);
  // Los dos vencen juntos, 48 h desde el segundo lanzamiento.
  assert.strictEqual(r.publico.vence, r.publico.anterior.vence);
  assert.strictEqual(Date.parse(r.publico.vence), Date.parse(a.vence) + 10 * 3600 * 1000);
  // Al correo van los dos, al correo como lo escribió la primera vez.
  assert.strictEqual(r.paraCorreo.email, 'lanza@gmail.com');
  assert.strictEqual(r.paraCorreo.codigo, a.codigo);
  assert.strictEqual(r.paraCorreo.otro.codigo, r.publico.codigo);
  // Una sola vez: pedirlo de nuevo devuelve lo mismo, sin sortear ni reenviar.
  const r2 = await s.otroLanzamiento('lanza@gmail.com', a.codigo);
  assert.strictEqual(r2.yaLanzo, true);
  assert.strictEqual(r2.reenviar, false);
  assert.strictEqual(r2.publico.codigo, r.publico.codigo);
  assert.strictEqual((await s.lista()).length, 2);
  // Con el código del segundo tampoco sale un tercero.
  await assert.rejects(() => s.otroLanzamiento('lanza@gmail.com', r.publico.codigo), e => e.codigoError === 'sin-giro');
  // Si alguien escribe ese correo en la ruleta, al dueño le llegan los dos.
  avanzar(11 * 60 * 1000);
  const g = await s.girar('lanza@gmail.com');
  assert.strictEqual(g.yaGiro, true);
  assert.strictEqual(g.paraCorreo.otro.codigo, r.publico.codigo);
  assert.deepStrictEqual([g.publico.codigo, g.publico.otro.codigo], [a.codigo, r.publico.codigo], 'en pantalla ve sus dos códigos (15-dic-2026)');
});

test('otro lanzamiento: es uno u otro (usar uno anula el otro)', async () => {
  const { s, avanzar } = servicio({ azar: () => 0.5 });
  const a = (await s.girar('elige@gmail.com')).publico;
  const b = (await s.otroLanzamiento('elige@gmail.com', a.codigo)).publico;
  assert.strictEqual((await s.validar(a.codigo)).ok, true);
  assert.strictEqual((await s.validar(b.codigo)).ok, true);
  // Paga con el segundo: el primero ya no sirve.
  assert.ok(await s.premioParaCobro(b.codigo, '', { cliente: 'elige@gmail.com' }));
  assert.strictEqual(await s.marcarUsado(b.codigo, 'orden-5'), true);
  const v = await s.validar(a.codigo);
  assert.strictEqual(v.error, 'par-usado');
  assert.ok(v.mensaje.includes('el otro código'));
  await assert.rejects(() => s.premioParaCobro(a.codigo, '', { cliente: 'elige@gmail.com' }), e => e.codigoError === 'par-usado');
  // El panel: uno 'usado' y el otro 'anulado'.
  const l = await s.lista();
  assert.strictEqual(l.find(x => x.codigo === b.codigo).estado, 'usado');
  assert.strictEqual(l.find(x => x.codigo === b.codigo).segundo, true);
  assert.strictEqual(l.find(x => x.codigo === a.codigo).estado, 'anulado');
  assert.strictEqual((await s.resumen()).segundos, 1);
  // Ya usó su premio: no hay giro nuevo ni otro lanzamiento, pase lo que pase.
  avanzar(30 * 24 * 3600 * 1000);
  const g = (await s.girar('elige@gmail.com')).publico;
  assert.strictEqual(g.yaGiro, true);
  assert.strictEqual(g.usado, true);
  await assert.rejects(() => s.otroLanzamiento('elige@gmail.com', a.codigo), e => e.codigoError === 'usado');
});

test('otro lanzamiento: no con el premio usado ni vencido; los dos vencen juntos', async () => {
  const { s } = servicio({ azar: () => 0.5 });
  const a = (await s.girar('usado@gmail.com')).publico;
  await s.marcarUsado(a.codigo, 'orden-1');
  await assert.rejects(() => s.otroLanzamiento('usado@gmail.com', a.codigo), e => e.codigoError === 'usado');
  const { s: s2, avanzar: av2 } = servicio({ azar: () => 0.5 });
  const c = (await s2.girar('tarde@gmail.com')).publico;
  av2(24 * 3600 * 1000 + 1000);
  await assert.rejects(() => s2.otroLanzamiento('tarde@gmail.com', c.codigo), e => e.codigoError === 'vencido');
  // Con los dos sin usar: vencen juntos y gira de nuevo al tiro.
  const { s: s3, avanzar: av3 } = servicio({ azar: () => 0.5 });
  const x = (await s3.girar('par@gmail.com')).publico;
  const y = (await s3.otroLanzamiento('par@gmail.com', x.codigo)).publico;
  assert.strictEqual((await s3.validar(y.codigo)).otro.codigo, x.codigo, 'el código consultado trae también el otro');
  av3(24 * 3600 * 1000 + 1000);
  assert.strictEqual((await s3.validar(x.codigo)).error, 'vencido');
  assert.strictEqual((await s3.validar(y.codigo)).error, 'vencido');
  assert.strictEqual((await s3.lista()).filter(p => p.estado === 'vencido').length, 2);
  const z = (await s3.girar('par@gmail.com')).publico;
  assert.strictEqual(z.yaGiro, false, 'premio y código nuevos');
});

test('el segundo lanzamiento reparte como la ruleta, sin el premio que ya tiene', () => {
  for (const ya of ['p7', 'd3000', 'correa', 'd10000']) {
    const N = 100000, cuenta = {};
    for (let i = 0; i < N; i++) { const p = ruleta.sortearOtro(i / N, ya); cuenta[p.id] = (cuenta[p.id] || 0) + 1; }
    assert.ok(!cuenta[ya], 'repitió ' + ya);
    const resto = ruleta.PREMIOS.filter(p => p.enRuleta !== false && p.id !== ya);
    const total = resto.reduce((t, p) => t + p.prob, 0);
    for (const p of resto) assert.ok(Math.abs((cuenta[p.id] || 0) / N - p.prob / total) < 0.0002, ya + ' → ' + p.id);
  }
});

test('el servidor tiene la ruta del otro lanzamiento, con los frenos del giro', () => {
  const src = leer('server.js');
  const i = src.indexOf("app.post('/ruleta/otra'");
  assert.ok(i > 0, 'falta la ruta');
  const ep = src.slice(i, src.indexOf('\n});', i));
  assert.ok(ep.includes('giroPedidoIp.lleno(ip)') && ep.includes('giroPedidoIp.anotar(ip)'));
  assert.ok(ep.includes("giroNuevoTodos.lleno('todos')"));
  assert.ok(ep.includes('res.json(enPausa ? { ...r.publico, correoEnPausa: true } : r.publico);') && !ep.includes('res.json(r.paraCorreo'));
  assert.ok(ep.includes('enviarPremioRuleta(r.paraCorreo)'), 'los dos códigos van al correo (salvo con el freno por Gmail)');
});

test('con dos descuentos el correo trae solo el mejor (23-dic-2026); con la correa, los dos para elegir', async () => {
  const email = require('../services/email');
  const [m] = await conCorreos(() => email.enviarPremioRuleta({
    email: 'camila@gmail.com', codigo: 'DEUS7-K7Q2AB', vence: '2026-12-24T18:42:00Z',
    premio: { id: 'p7', etiqueta: '7% OFF', tipo: 'descuento', pct: 7 },
    otro: { codigo: 'DEUS10K-M3P9ZZ', vence: '2026-12-24T18:42:00Z', premio: { id: 'd10000', etiqueta: '$10.000 OFF', tipo: 'descuento', monto: 10000 } },
  }));
  assert.strictEqual(m.subject, '🎁 Te dejamos el mejor de tus 2 premios: $10.000 OFF + envío gratis');
  assert.ok(m.html.includes('Te dejamos el mejor'));
  assert.ok(m.html.includes('https://deusbrand.cl/?premio=DEUS10K-M3P9ZZ&c=premio2"'), 'el botón del mejor');
  assert.ok(m.html.includes('$58.990'), 'el $10.000 con su precio final');
  assert.ok(!m.html.includes('DEUS7-K7Q2AB'), 'el otro código no va: se usa solo el mejor');
  assert.ok(m.html.includes('(el otro era 7% OFF)'));
  assert.ok(m.html.includes('al pagar se usa solo el que más te descuente'));
  assert.ok(!m.html.includes('Elige tu premio'));
});

test('el correo del segundo lanzamiento trae los dos códigos, cada uno con su botón', async () => {
  const email = require('../services/email');
  const [m] = await conCorreos(() => email.enviarPremioRuleta({
    email: 'camila@gmail.com', codigo: 'DEUS7-K7Q2AB', vence: '2026-11-22T18:42:00Z',
    premio: { id: 'p7', etiqueta: '7% OFF', tipo: 'descuento', pct: 7 },
    otro: { codigo: 'CORREA-M3P9ZZ', vence: '2026-11-22T18:42:00Z', premio: { id: 'correa', etiqueta: 'Correa extra', tipo: 'correa' } },
  }));
  assert.deepStrictEqual(m.to, ['camila@gmail.com']);
  assert.match(m.subject, /Tus 2 premios/);
  assert.match(m.subject, /elige 7% OFF o 2 correas extra/);
  for (const c of ['DEUS7-K7Q2AB', 'CORREA-M3P9ZZ']) {
    assert.ok(m.html.includes(c), 'falta ' + c);
    assert.ok(m.html.includes('https://deusbrand.cl/?premio=' + c + '&c=premio2"'), 'falta el botón de ' + c);
  }
  assert.ok(m.html.includes('$64.160'), 'el 7% con su precio final');
  assert.ok(m.html.includes('al usar uno, el otro se anula'));
  assert.ok(m.html.includes('este mismo correo'));
});

test('la página ofrece otro lanzamiento a quien giró y no usó su premio', () => {
  assert.ok(HTML.includes('Tienes otra oportunidad de lanzamiento'));
  assert.ok(HTML.includes("fetch(base + '/ruleta/otra'"));
  assert.ok(HTML.includes('JSON.stringify({ email: e.email, codigo: e.codigo })'), 'se pide con el código del primer giro');
  // Solo con el código revisado (sirve y no lo usó), sin un segundo ya hecho.
  const f = HTML.slice(HTML.indexOf('function puedeOtroLanzamiento'), HTML.indexOf('function pantallaOtroLanzamiento'));
  assert.match(f, /e\.codigo !== codigoVivo \|\| e\.usado \|\| e\.otro/);
  // Los dos premios se eligen en la pantalla, cada uno con su botón.
  assert.ok(HTML.includes("opcion({ codigo: e.codigo, premio: pr }, '1er lanzamiento', 0, vencido)"));
  assert.ok(HTML.includes("opcion({ codigo: e.otro.codigo, premio: e.otro.premio }, '2º lanzamiento', 1, vencido)"));
  // El gajo del premio que ya tiene se ve apagado: esta vez no puede salir.
  assert.ok(HTML.includes('rueda(rot, undefined, gajoApagado)'));
  // Los nombres de los eventos caben en lo que acepta el panel (24 caracteres).
  for (const ev of ['ruleta-otro-ofrecido', 'ruleta-otro-checkout', 'ruleta-otro-giro', 'ruleta-otro-usar']) assert.ok(ev.length <= 24);
});

test('al ganar, el botón para usar el premio va justo bajo el precio: el código y el correo, debajo (27-dic-2026)', () => {
  // En celulares chicos «Usar mi descuento» quedaba escondido después de girar, y 6 de cada 10 checkouts se abren desde ahí.
  const pp = HTML.slice(HTML.indexOf('  function pantallaPremio(recien) {'), HTML.indexOf('  // Bajo el premio: si ya participa'));
  const orden = ['      medio +\n', 'id="rl-usar">\' + (verPr.tipo', "(abajo ? '<div class=\"rl-abajo-cod\">' + abajo + '</div>' + bloqueSorteo(e) : '')"].map(x => pp.indexOf(x));
  assert.ok(orden.every((x, i) => x > 0 && (!i || x > orden[i - 1])), JSON.stringify(orden));
  // Los tres tipos de premio dejan el código abajo; sin código (usado, vencido) el sorteo sigue antes del botón.
  assert.strictEqual(pp.split('abajo = cod + enviado').length - 1, 3);
  assert.ok(!/medio = [^;]*cod \+ enviado/.test(pp), 'quedó un código sobre el botón');
  assert.ok(pp.includes("(abajo ? '' : bloqueSorteo(e)) +"));
});

test('un solo giro (27-dic-2026): no hay giro de regalo, la letra chica lo dice y el servidor no da otro', () => {
  // Del 23 al 27-dic hubo un giro de regalo tras el primero; el dueño: «deja solo un giro, no dos».
  assert.ok(HTML.includes('var OTRO_LANZAMIENTO = false;'));
  const f = HTML.slice(HTML.indexOf('function puedeOtroLanzamiento'), HTML.indexOf('function pantallaOtroLanzamiento'));
  assert.match(f, /if \(!OTRO_LANZAMIENTO\) return false;/);
  assert.ok(HTML.includes("if (!d || !d.ok || !OTRO_LANZAMIENTO) return;"), 'al volver no queda esperando ofrecerlo');
  // Sin el regalo, la pantalla del premio muestra su botón de siempre.
  const pp = HTML.slice(HTML.indexOf('  function pantallaPremio(recien) {'), HTML.indexOf('  // Bajo el premio: si ya participa'));
  assert.match(pp, /var regalo = !dos && !e\.usado && !vencido && !!e\.codigo && puedeOtroLanzamiento\(e\);/);
  assert.ok(pp.includes("'Usar mi descuento' : 'Usar mi premio'"));
  const ini = HTML.slice(HTML.indexOf('  function pantallaInicio(segunda, sinPrueba, conCorreo, grande) {'), HTML.indexOf('  // «¿Quisiste decir'));
  assert.ok(ini.includes('Todos los gajos son premio · 1 giro por persona · '));
  assert.ok(!/2 giros|1 de regalo|en cada giro/.test(ini), 'quedó un texto de los dos giros');
  assert.ok(ini.includes("'<b>Premio seguro</b> y quedas en el sorteo. ' + REGLA_SORTEO"));
  // El servidor tampoco lo da (RULETA_OTRO=si lo vuelve a prender).
  const src = leer('server.js');
  const ep = src.slice(src.indexOf("app.post('/ruleta/otra'"));
  assert.match(ep.slice(0, 1000), /process\.env\.RULETA_OTRO !== 'si'\) return res\.status\(410\)/);
});

test('dos premios (23-dic-2026): con dos descuentos se queda solo con el mejor; con la correa o los tapones, elige', () => {
  const pp = HTML.slice(HTML.indexOf('  function pantallaPremio(recien) {'), HTML.indexOf('  // Bajo el premio: si ya participa'));
  // Elige solo si uno de los dos no es descuento (la correa extra o los tapones).
  assert.ok(pp.includes("var elige = dos && (pr.tipo !== 'descuento' || e.otro.premio.tipo !== 'descuento');"));
  // El mejor: el que ya quedó aplicado en la página o, si no, el que más descuenta en una banda.
  assert.ok(pp.includes('if (ap === x2.codigo || (ap !== x1.codigo && ahorroDe(x2.premio) > ahorroDe(x1.premio))) { mejor = x2; peor = x1; }'));
  assert.ok(pp.includes("'<p class=\"rl-texto rl-mejor\">Te dejamos <b>el mejor</b> de tus dos premios. El otro era ' + esc(nombrePremio(peor.premio)) + '.</p>'"));
  // Las dos tarjetas con «Usar este» quedan solo para elegir.
  assert.ok(pp.includes("} else if (elige) {"));
  assert.ok(pp.includes("(elige && !e.usado ? '<div class=\"rl-premio\">Elige tu premio</div>"));
  // «Usar mi descuento» usa el mejor (y cuenta si era el segundo).
  assert.ok(pp.includes("usarPremio(mejor ? { codigo: mejor.codigo, color: mejor.color, segundo: !!mejor.segundo } : undefined)"));
  assert.ok(pp.includes('navigator.clipboard.writeText(verCod)'));
  // Cuánto descuenta cada uno en una banda (la correa y los tapones, nada).
  const f = HTML.slice(HTML.indexOf('  function ahorroDe(p) {'), HTML.indexOf('  var regaloVisto = null;'));
  const ahorroDe = new Function('precio', f + '; return ahorroDe;')(() => 68990);
  assert.strictEqual(ahorroDe({ tipo: 'descuento', pct: 7 }), 4830);
  assert.strictEqual(ahorroDe({ tipo: 'descuento', monto: 10000 }), 10000);
  assert.strictEqual(ahorroDe({ tipo: 'descuento', pct: 10 }), 6899);
  assert.strictEqual(ahorroDe({ tipo: 'correa' }), 0);
  assert.strictEqual(ahorroDe({ tipo: 'tapones' }), 0);
});
