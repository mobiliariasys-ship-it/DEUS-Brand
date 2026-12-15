'use strict';
// Gráfico "Correos nuevos por día" del panel (pedido del dueño, 19-nov-2026):
// cuánta gente deja su correo en la ruleta cada día. Sale de la lista que ya
// trae /admin/ruleta, así que lo que se cuida acá es la cuenta: día de Chile
// (no UTC), cada correo una sola vez aunque vuelva a girar, y sin los códigos
// que el dueño genera a mano.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};
const ctx = vm.createContext({});
vm.runInContext(extraer('correosPorDia'), ctx);
const correosPorDia = (personas, dias, hoy) =>
  JSON.parse(JSON.stringify(vm.runInContext('correosPorDia', ctx)(personas, dias, hoy)));

test('30 barras, una por día, terminando hoy', () => {
  const d = correosPorDia([], 30, '2026-11-19');
  assert.strictEqual(d.length, 30);
  assert.strictEqual(d[0].fecha, '2026-10-21');
  assert.strictEqual(d[29].fecha, '2026-11-19');
  assert.ok(d.every(x => x.valor === 0));
});

test('cuenta personas nuevas por día de Chile, una vez cada correo', () => {
  const personas = [
    // 23:30 del 18 en Chile (UTC-3 en noviembre): va al 18, no al 19.
    { fecha: '2026-11-19T02:30:00.000Z', email: 'ana@gmail.com' },
    { fecha: '2026-11-19T15:00:00.000Z', email: 'beto@hotmail.com' },
    // Ana vuelve a girar hoy: ya se contó el día que dejó su correo.
    { fecha: '2026-11-19T18:00:00.000Z', email: 'ANA@gmail.com' },
    { fecha: '2026-11-19T19:00:00.000Z', email: 'caro@gmail.com' },
    // Código generado a mano por el dueño: no es alguien que dejó su correo.
    { fecha: '2026-11-19T20:00:00.000Z', email: 'cliente@gmail.com', manual: true },
    // Dejó su correo hace más de 30 días y volvió a girar hoy: no es nuevo.
    { fecha: '2026-10-01T15:00:00.000Z', email: 'vieja@gmail.com' },
    { fecha: '2026-11-19T21:00:00.000Z', email: 'vieja@gmail.com' },
  ];
  const d = correosPorDia(personas, 30, '2026-11-19');
  const por = Object.fromEntries(d.filter(x => x.valor).map(x => [x.fecha, x.valor]));
  assert.deepStrictEqual(por, { '2026-11-18': 1, '2026-11-19': 2 });
});

test('el panel lo dibuja en la sección de la ruleta con el total de hoy y de 30 días', () => {
  const sec = HTML.slice(HTML.indexOf('<section id="sec-ruleta">'), HTML.indexOf('id="t-ru-premios"'));
  assert.ok(sec.includes('<canvas id="chartCorreos"'), 'el gráfico va en la sección de la ruleta');
  assert.ok(sec.includes('id="ru-dia-total"'));
  const pintar = extraer('pintarRuleta');
  assert.ok(pintar.includes("dibujarBarras('chartCorreos', dia, COLOR_BARRAS, pc.hay ? { linea: pc.linea, pctArriba: true, linea2: compra, todasCifras: true } : { todasCifras: true })"), 'barras de correos con el % de cada día arriba, la fila morada de compra y la cifra de todos los días');
  assert.ok(pintar.includes('var compra = compraCorreosPorDia(pers, dia);'));
  assert.ok(pintar.includes('pctCorreosVisitas(dia, CONV_DIAS)'), 'el % usa las visitas del gráfico de conversión');
  assert.ok(pintar.includes('correosPorDia(pers, 30)'), 'usa la lista sin los códigos generados a mano');
});

// % de las visitas que deja su correo (pedido del dueño, 30-nov-2026): va como
// línea sobre las mismas barras.
vm.runInContext(extraer('pctCorreosVisitas'), ctx);
const pctCV = (dia, vis) => JSON.parse(JSON.stringify(vm.runInContext('pctCorreosVisitas', ctx)(dia, vis)));

test('el % es correos ÷ visitas del mismo día, y el total suma antes de dividir', () => {
  const dia = [{ fecha: '2026-11-28', valor: 6 }, { fecha: '2026-11-29', valor: 2 }, { fecha: '2026-11-30', valor: 3 }];
  const vis = [{ fecha: '2026-11-28', visitas: 300 }, { fecha: '2026-11-29', visitas: 10 }, { fecha: '2026-11-30', visitas: 100 }];
  const r = pctCV(dia, vis);
  // El día con 10 visitas no lleva punto (2 de 10 = 20% no dice nada)…
  assert.deepStrictEqual(r.linea, [2, null, 3]);
  assert.strictEqual(r.hoy, 3);
  // …pero sí entra en el total: 11 correos ÷ 410 visitas.
  assert.strictEqual(r.visitas, 410);
  assert.ok(Math.abs(r.total - 11 / 410 * 100) < 1e-9);
  assert.strictEqual(r.hay, true);
});

test('sin visitas cargadas todavía no hay línea ni total', () => {
  const r = pctCV([{ fecha: '2026-11-30', valor: 3 }], []);
  assert.deepStrictEqual(r.linea, [null]);
  assert.strictEqual(r.hay, false);
  assert.strictEqual(r.total, null);
});

test('cada día del gráfico de correos lleva su cifra y su % en un rectángulo arriba (2-dic-2026)', () => {
  // Antes las cifras salían día por medio: si dos chocaban, una no se pintaba.
  assert.match(HTML, /#chartCorreos\{min-width:1200px;height:262px;\}/, 'ancho para los 30 días');
  assert.match(HTML, /var choca=!st\.opts\.todasCifras && puestas\.some/, 'con todasCifras no se salta ninguna');
  assert.match(HTML, /if\(st\.opts\.pctArriba\)\{/, 'la fila de % arriba');
  assert.match(HTML, /padT=st\.opts\.pctArriba\?\(st\.opts\.linea2\?72:50\):22/, 'espacio arriba para los rectángulos (dos filas con la morada)');
  // "En vez de ese gráfico amarillo": con los rectángulos no va la línea.
  assert.match(HTML, /if\(maxL>0 && !st\.opts\.pctArriba\)\{/, 'sin la línea amarilla');
  assert.match(HTML, /— arriba: % de las visitas que dejó su correo/);
});

// Tarjeta "Correos hoy" (pedido del dueño, 2-dic-2026): correos de hoy y su %
// de variación contra ayer a esta misma hora.
test('la tarjeta "Correos hoy" compara contra ayer a esta misma hora', () => {
  vm.runInContext(extraer('correosHoyVsAyer'), ctx);
  const f = (personas, ahora) => JSON.parse(JSON.stringify(vm.runInContext('correosHoyVsAyer', ctx)(personas, Date.parse(ahora))));
  const ahora = '2026-12-02T18:00:00Z'; // 15:00 en Chile
  const personas = [
    { email: 'a@x.cl', fecha: '2026-12-02T14:00:00Z' },                  // hoy 11:00
    { email: 'b@x.cl', fecha: '2026-12-02T17:00:00Z' },                  // hoy 14:00
    { email: 'b@x.cl', fecha: '2026-12-02T17:30:00Z', segundo: true },   // el mismo correo otra vez: no suma
    { email: 'c@x.cl', fecha: '2026-12-01T13:00:00Z' },                  // ayer 10:00: antes de esta hora
    { email: 'd@x.cl', fecha: '2026-12-01T20:00:00Z' },                  // ayer 17:00: después de esta hora
    { email: 'e@x.cl', fecha: '2026-11-20T12:00:00Z' },                  // ya había dejado su correo antes:
    { email: 'e@x.cl', fecha: '2026-12-01T12:00:00Z' },                  //   no es un correo nuevo de ayer
    { email: 'g@x.cl', fecha: '2026-12-02T15:00:00Z', manual: true },    // código generado a mano: no cuenta
  ];
  assert.deepStrictEqual(f(personas, ahora), { hoy: 2, ayerHastaAhora: 1, ayerTotal: 2, variacion: 100 });
  // Baja: 1 hoy contra 2 ayer a esta hora → −50%.
  assert.strictEqual(f([{ email: 'a@x.cl', fecha: '2026-12-02T14:00:00Z' }, { email: 'c@x.cl', fecha: '2026-12-01T12:00:00Z' }, { email: 'd@x.cl', fecha: '2026-12-01T13:00:00Z' }], ahora).variacion, -50);
  // Ayer a esta hora sin correos: no hay % (no se divide por cero).
  assert.strictEqual(f([{ email: 'a@x.cl', fecha: '2026-12-02T14:00:00Z' }], ahora).variacion, null);
  // Está arriba, entre las tarjetas grandes, y se llena desde la ruleta.
  assert.match(HTML, /<div class="stat hero"[^>]*><div class="k">Correos hoy<\/div><div class="v" id="s-correos-hoy">/);
  assert.match(HTML, /var ch = correosHoyVsAyer\(pers\)/);
});

// Conversión de los correos de cada día, en morado bajo los dorados (pedido del dueño, 15-dic-2026).
vm.runInContext(extraer('compraCorreosPorDia'), ctx);
const compraCD = (pers, dia) => JSON.parse(JSON.stringify(vm.runInContext('compraCorreosPorDia', ctx)(pers, dia)));

test('morado: de los correos NUEVOS de cada día, cuántos compraron con su código (cada correo una vez)', () => {
  const dia = [{ fecha: '2026-12-13', valor: 0 }, { fecha: '2026-12-14', valor: 0 }, { fecha: '2026-12-15', valor: 0 }];
  const pers = [
    { email: 'a@x.cl', fecha: '2026-12-14T15:00:00Z', estado: 'usado' },
    { email: 'b@x.cl', fecha: '2026-12-14T16:00:00Z', estado: 'vigente' },
    { email: 'c@x.cl', fecha: '2026-12-14T17:00:00Z', estado: 'vencido' },
    { email: 'd@x.cl', fecha: '2026-12-14T18:00:00Z', estado: 'vencido' },
    // d volvió a girar al otro día y compró con el código nuevo: cuenta en su primer día.
    { email: 'D@x.cl', fecha: '2026-12-15T13:00:00Z', estado: 'usado' },
    // A las 00:30 del 15 en Chile: cuenta en el 15 (día de Chile).
    { email: 'e@x.cl', fecha: '2026-12-15T03:30:00Z', estado: 'vigente' },
    { email: 'manual@x.cl', fecha: '2026-12-15T12:00:00Z', estado: 'usado', manual: true },
  ];
  assert.deepStrictEqual(compraCD(pers, dia), [null, 50, 0]);
});

test('el gráfico dibuja la fila morada debajo de la dorada', () => {
  assert.match(HTML, /var COLOR_MORADO='#b48cff';/);
  assert.match(HTML, /var l2=st\.opts\.linea2, yR2=yR\+altoR\+4, r2=4;/);
  assert.ok(HTML.includes('morado: % de esos correos que compró'), 'la leyenda explica el morado');
});

