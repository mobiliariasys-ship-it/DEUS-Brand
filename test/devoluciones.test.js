'use strict';
// Devoluciones pagadas a clientes (10-nov-2026): la utilidad por mes resta la
// plata que el dueño devolvió. Salen de su cartola de Banco Falabella (se
// identifican cada mes y quedan en services/datos/devoluciones-*.json) y de
// las que agrega a mano en el panel. Estos tests cuidan tres cosas: que no se
// reste dos veces la misma devolución, que el archivo del repositorio (que es
// PÚBLICO) no lleve nombres, y que el mes cuadre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const dv = require('../services/devoluciones');
const u = require('../services/utilidad');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// Almacenamiento en memoria, reloj fijo y una cartola de prueba.
function servicio(cartola) {
  const datos = {};
  let t = Date.parse('2026-11-10T15:00:00Z');
  const s = dv.crearServicio({
    load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => t,
    cartola: cartola || { meses: ['2026-10'], devoluciones: [
      { id: 'c1', fecha: '2026-10-07', monto: 68990, nota: 'Devolución completa', origen: 'cartola' },
      { id: 'c2', fecha: '2026-10-29', monto: 62840, nota: '', origen: 'cartola' },
    ] },
  });
  return { s, datos, avanzar: ms => { t += ms; } };
}

test('la cartola del repositorio: 4 devoluciones en septiembre, 4 en octubre, 5 en noviembre y 1 en diciembre, sin nombres', () => {
  const c = dv.leerCartolas();
  assert.deepStrictEqual(c.meses, ['2026-07', '2026-09', '2026-10', '2026-11', '2026-12']);
  const suma = mes => c.devoluciones.filter(d => d.fecha.startsWith(mes)).reduce((a, d) => a + d.monto, 0);
  assert.strictEqual(c.devoluciones.length, 14);
  assert.strictEqual(suma('2026-09'), 235960);
  assert.strictEqual(suma('2026-10'), 257660);
  assert.strictEqual(suma('2026-11'), 344950);
  assert.strictEqual(suma('2026-12'), 68990);
  assert.ok(c.devoluciones.every(d => d.origen === 'cartola' && dv.fechaValida(d.fecha)));
  // El repositorio es público: en estos archivos va solo fecha, monto y una
  // nota genérica. Nada de "Transf. para <nombre>", RUT ni números de cuenta.
  const dir = path.join(__dirname, '..', 'services', 'datos');
  for (const f of fs.readdirSync(dir).filter(x => /^devoluciones-.*\.json$/.test(x))) {
    const crudo = fs.readFileSync(path.join(dir, f), 'utf8');
    const j = JSON.parse(crudo);
    for (const d of j.devoluciones) {
      const k = Object.keys(d).filter(x => x !== 'bandas').sort();
      assert.deepStrictEqual(k, ['fecha', 'monto', 'nota'], f + ': solo fecha, monto, nota y (si hace falta) bandas');
      if ('bandas' in d) assert.ok(Number.isInteger(d.bandas) && d.bandas >= 0 && d.bandas <= 5, f + ': bandas es un número de 0 a 5');
      assert.match(d.nota, /^Devolución( a cliente| completa| con el envío descontado: \$[\d.]+ − \$[\d.]+)$/, f + ': nota genérica, sin nombres');
    }
    assert.ok(!/transf|rut\b|\d{2}-\d{3}-/i.test(crudo), f + ': no lleva datos de la cuenta ni de personas');
  }
});

test('lo que se resta por mes: la cartola más lo cargado a mano', async () => {
  const { s } = servicio();
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 2, monto: 131830, bandas: 2 } });
  const a = await s.agregar({ fecha: '2026-11-03', monto: 68990, nota: 'no le gustó' });
  assert.match(a.id, /^m-/);
  // Mismo monto que la del 29-oct de la cartola y a 10 días: igual es OTRA
  // devolución (noviembre no tiene cartola y el banco no la registra antes de
  // que se pague), así que se cuenta.
  const nueva = await s.agregar({ fecha: '2026-11-08', monto: '62840' });
  assert.strictEqual((await s.lista()).find(x => x.id === nueva.id).enCartola, false);
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 2, monto: 131830, bandas: 2 }, '2026-11': { n: 2, monto: 131830, bandas: 2 } });
  const l = await s.lista();
  assert.deepStrictEqual(l.map(x => x.fecha), ['2026-11-08', '2026-11-03', '2026-10-29', '2026-10-07'], 'de la más nueva a la más vieja');
  assert.deepStrictEqual(l.map(x => x.origen), ['manual', 'manual', 'cartola', 'cartola']);
  assert.deepStrictEqual(s.mesesRevisados(), ['2026-10']);
});

test('una devolución cargada a mano que después llega en la cartola NO se resta dos veces', async () => {
  // El dueño la anotó el 6-oct; en la cartola figura el 7-oct por el mismo monto.
  const { s } = servicio();
  const m = await s.agregar({ fecha: '2026-10-06', monto: 68990 });
  let l = await s.lista();
  assert.strictEqual(l.find(x => x.id === m.id).enCartola, true);
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 2, monto: 131830, bandas: 2 } }, 'sigue restando solo las 2 de la cartola');
  // Otra del mismo monto ese mes: la cartola tiene UNA de $68.990, así que la
  // segunda cargada a mano sí es una devolución distinta y se cuenta.
  const m2 = await s.agregar({ fecha: '2026-10-12', monto: 68990 });
  l = await s.lista();
  assert.strictEqual(l.find(x => x.id === m2.id).enCartola, false);
  assert.strictEqual((await s.porMes())['2026-10'].n, 3);
  // La anotó el 28-sep y el banco la registró el 7-oct (septiembre sin cartola
  // todavía): es la misma, porque el banco la muestra DESPUÉS de anotada.
  const { s: s3 } = servicio();
  const antes = await s3.agregar({ fecha: '2026-09-28', monto: 68990 });
  assert.strictEqual((await s3.lista()).find(x => x.id === antes.id).enCartola, true);
  assert.strictEqual((await s3.porMes())['2026-09'], undefined);
  // Mismo monto pero a más de 10 días de la de la cartola: no es la misma.
  const { s: s2 } = servicio();
  const lejos = await s2.agregar({ fecha: '2026-09-20', monto: 68990 });
  assert.strictEqual((await s2.lista()).find(x => x.id === lejos.id).enCartola, false);
  assert.deepStrictEqual((await s2.porMes())['2026-09'], { n: 1, monto: 68990, bandas: 1 });
});

test('por día: lo mismo que por mes, y el panel reparte la publicidad entre las ventas que se quedaron', async () => {
  // Pedido del dueño (28-dic-2026): cada devolución es un cliente menos; la publicidad que lo trajo se gastó igual.
  const { s } = servicio();
  await s.agregar({ fecha: '2026-11-03', monto: 68990 });
  await s.agregar({ fecha: '2026-11-03', monto: 62990 });
  assert.deepStrictEqual(await s.porDia(), { '2026-10-07': { n: 1, monto: 68990, bandas: 1 }, '2026-10-29': { n: 1, monto: 62840, bandas: 1 }, '2026-11-03': { n: 2, monto: 131980, bandas: 2 } });
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 2, monto: 131830, bandas: 2 }, '2026-11': { n: 2, monto: 131980, bandas: 2 } });
  const SV = leer('server.js'), A = leer('admin.html');
  assert.match(SV, /pd = await devoluciones_\.servicio\(\)\.porDia\(\)/);
  assert.match(SV, /devolN: pd\[f\.fecha\]\.n, devolMonto: pd\[f\.fecha\]\.monto,\n\s*devolBandas: pd\[f\.fecha\]\.bandas, devolCostoBandas: pd\[f\.fecha\]\.bandas \* utilidad_\.COSTO_BANDA/);
  assert.match(A, /'devolN','devolMonto','devolBandas','devolCostoBandas'/, 'los totales de los días las suman');
  assert.match(A, /var quedaron = Math\.max\(0, unidadesAds - \(t\.devolN \|\| 0\)\);\n    var cpa = quedaron \? t\.ads \/ quedaron : 0;/);
  assert.match(A, /kp\('Costo por venta', quedan \? money0\(ads \/ quedan\)/);
  assert.match(A, /kp\('Utilidad por venta', quedan \? plata\(utilQueda \/ quedan\)/);
  assert.match(A, /utilQueda = util - \(t\.devolMonto \|\| 0\) \+ \(t\.devolCostoBandas \|\| 0\)/, 'la plata devuelta sale de la utilidad por venta, y la banda que volvió no se pierde');
});

test('las bandas que volvieron: 1 si no se dice, lo que diga la cartola o la cargada a mano que calza', async () => {
  // Pedido del dueño (28-dic-2026): descontar las bandas que vuelven sanas.
  const { s } = servicio({ meses: ['2026-10'], devoluciones: [
    { id: 'c1', fecha: '2026-10-07', monto: 68990, nota: '', origen: 'cartola', bandas: null },
    { id: 'c2', fecha: '2026-10-20', monto: 68990, nota: '', origen: 'cartola', bandas: 0 },   // llegó mala
    { id: 'c3', fecha: '2026-10-29', monto: 137980, nota: '', origen: 'cartola', bandas: 2 },
  ] });
  assert.deepStrictEqual((await s.lista()).map(x => x.bandas), [2, 0, 1]);
  // El dueño la había anotado a mano diciendo que no volvió: la de la cartola, que no lo dice, toma eso.
  const m = await s.agregar({ fecha: '2026-10-06', monto: 68990, bandas: 0 });
  const l = await s.lista();
  assert.strictEqual(l.find(x => x.id === m.id).enCartola, true);
  assert.strictEqual(l.find(x => x.id === 'c1').bandas, 0);
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 3, monto: 275960, bandas: 2 } });
  // Una nueva sin decirlo (panel o IA de antes): volvió 1. Y una de antes de este cambio, guardada sin bandas, también.
  const nueva = await s.agregar({ fecha: '2026-11-02', monto: 62840 });
  assert.strictEqual(nueva.bandas, 1);
  const { s: s2, datos } = servicio();
  await s2.agregar({ fecha: '2026-11-02', monto: 68990, bandas: '0' });
  assert.strictEqual(datos['devoluciones.json'].manuales[0].bandas, 0, 'el "0" del formulario se guarda como 0');
  delete datos['devoluciones.json'].manuales[0].bandas;
  const s3 = dv.crearServicio({ load: async (k, f) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : f), save: async () => {},
    ahora: () => Date.parse('2026-11-10T15:00:00Z'), cartola: { meses: [], devoluciones: [] } });
  assert.deepStrictEqual(await s3.porMes(), { '2026-11': { n: 1, monto: 68990, bandas: 1 } });
  // La cartola del repositorio: si no lo dice, cada una es 1 banda que volvió.
  const c = dv.leerCartolas();
  assert.ok(c.devoluciones.every(d => d.bandas === null || (Number.isInteger(d.bandas) && d.bandas <= 5)));
});

test('la tabla por mes saca de «Bandas» las que volvieron sanas y deja «Devoluc.» como en la cartola', () => {
  const vm = require('vm');
  const A = leer('admin.html');
  const extraer = nombre => {
    const i = A.indexOf('function ' + nombre + '(');
    assert.ok(i >= 0, 'falta function ' + nombre);
    for (let k = A.indexOf('{', i), prof = 0; k < A.length; k++) {
      if (A[k] === '{') prof++;
      else if (A[k] === '}' && --prof === 0) return A.slice(i, k + 1);
    }
  };
  const els = {};
  const ctx = { console, Date, Math, Number, document: { getElementById: id => els[id] || (els[id] = { style: {}, innerHTML: '', textContent: '' }) } };
  vm.createContext(ctx);
  const meses = A.match(/var MESES_ES = \[[^\]]*\];/);
  assert.ok(meses, 'falta MESES_ES');
  vm.runInContext('var pubML = {}, pubMLMeses = [];\n' + meses[0] + '\n' + ['pintarUtilMensual', 'nombreMes', 'money0', 'textoPct'].map(extraer).join('\n'), ctx);
  const filas = [u.calcularDia({ fecha: '2026-10-01', pedidos: 10, unidades: 10, ingresos: 689900 }, 200000)];
  const [mes] = u.agruparPorMes(filas, { '2026-10': { n: 2, monto: 137980, bandas: 2 } });
  ctx.D = { meses: [mes], mesesRevisados: ['2026-10'], adsOk: true, costos: { banda: u.COSTO_BANDA } };
  vm.runInContext('pintarUtilMensual(D)', ctx);
  const html = els['utilmes-tabla'].innerHTML, din = n => vm.runInContext('money0(' + n + ')', ctx);
  assert.ok(html.includes('−' + din(mes.costoBandas - 2 * u.COSTO_BANDA) + ' <small'), 'Bandas sin las 2 que volvieron');
  assert.ok(html.includes('(2 volvieron)</small>'));
  assert.ok(html.includes('−' + din(137980) + ' <small>(2)</small>'), 'Devoluc. es lo que salió de la cuenta');
  assert.ok(html.includes(din(mes.utilidad)) && mes.utilidad === mes.utilidadAntesDevol - 137980 + 2 * u.COSTO_BANDA);
  assert.match(els['utilmes-nota'].textContent, /cada banda que volvió sana sale de «Bandas»/);
  assert.match(els['utilmes-nota'].textContent, /La publicidad que trajo a ese cliente ya está en «Ads \+IVA»/);
  // El diálogo pregunta si volvió la banda y lo manda al servidor; la IA también puede decirlo.
  assert.ok(A.includes('<select id="dv-bandas"><option value="1">Sí, volvió sana</option><option value="0">No volvió, o llegó mala</option>'));
  assert.ok(A.includes("nota: (document.getElementById('dv-nota').value || '').trim(), bandas: bandas })"));
  const SV = leer('server.js');
  assert.ok(SV.includes('const { fecha, monto, nota, bandas } = req.body || {};'));
  assert.ok(SV.includes("agregar({ fecha: a.fecha, monto: a.monto, nota: a.nota, bandas: a.bandas })"));
  assert.ok(leer('services', 'asistente.js').includes("bandasVolvieron: { type: 'integer'"));
});

test('solo se quitan las cargadas a mano; las de la cartola no', async () => {
  const { s, datos } = servicio();
  const m = await s.agregar({ fecha: '2026-11-03', monto: 68990 });
  assert.strictEqual(await s.quitar('c1'), null, 'una de la cartola no se puede quitar desde el panel');
  assert.strictEqual(await s.quitar('no-existe'), null);
  const q = await s.quitar(m.id);
  assert.strictEqual(q.monto, 68990);
  assert.deepStrictEqual(datos[dv.ARCHIVO], { manuales: [] }, 'queda guardado');
  assert.strictEqual((await s.porMes())['2026-11'], undefined);
});

test('no acepta fechas futuras o imposibles ni montos sin sentido', async () => {
  const { s } = servicio();
  const falla = async (x, re) => { await assert.rejects(() => s.agregar(x), e => e.deUsuario === true && re.test(e.message)); };
  await falla({ fecha: '2026-11-11', monto: 68990 }, /futura/);          // hoy (Chile) es 10-nov
  await falla({ fecha: '2026-02-31', monto: 68990 }, /fecha/);
  await falla({ fecha: '10/11/2026', monto: 68990 }, /fecha/);
  await falla({ fecha: '2026-11-05', monto: 68 }, /monto/);              // "68.990" mal tipeado
  await falla({ fecha: '2026-11-05', monto: 99999999 }, /monto/);
  await falla({ fecha: '2026-11-05', monto: 'abc' }, /monto/);
  await falla({ fecha: '2026-11-05', monto: 68990, bandas: 9 }, /bandas/);
  await falla({ fecha: '2026-11-05', monto: 68990, bandas: 1.5 }, /bandas/);
  await falla({ fecha: '2026-11-05', monto: 68990, bandas: 'dos' }, /bandas/);
  assert.deepStrictEqual(await s.porMes(), { '2026-10': { n: 2, monto: 131830, bandas: 2 } }, 'nada de eso quedó guardado');
  const ok = await s.agregar({ fecha: '2026-11-10', monto: 54990, nota: 'x'.repeat(200) });
  assert.strictEqual(ok.nota.length, 80);
});

test('la utilidad del mes resta las devoluciones completas y deja ver la cuenta sin ellas', () => {
  const filas = [
    u.calcularDia({ fecha: '2026-09-30', pedidos: 2, unidades: 2, ingresos: 137980 }, 20000),
    u.calcularDia({ fecha: '2026-10-01', pedidos: 3, unidades: 3, ingresos: 206970 }, 30000),
    u.calcularDia({ fecha: '2026-10-02', pedidos: 1, unidades: 1, ingresos: 68990 }, 10000),
  ];
  const octDias = filas[1].utilidad + filas[2].utilidad;
  const meses = u.agruparPorMes(filas, { '2026-10': { n: 2, monto: 131830 } });
  assert.deepStrictEqual(meses.map(m => [m.mes, m.devolN, m.devolMonto]), [['2026-09', 0, 0], ['2026-10', 2, 131830]]);
  assert.strictEqual(meses[1].utilidadAntesDevol, octDias);
  assert.strictEqual(meses[1].utilidad, octDias - 131830, 'sin decir que volvió una banda, se resta todo lo devuelto');
  // Las bandas que volvieron sanas vuelven al stock: su costo no se cuenta dos veces (28-dic-2026).
  const conBandas = u.agruparPorMes(filas, { '2026-10': { n: 2, monto: 131830, bandas: 2 } })[1];
  assert.deepStrictEqual([conBandas.devolBandas, conBandas.devolCostoBandas], [2, 2 * u.COSTO_BANDA]);
  assert.strictEqual(conBandas.utilidad, octDias - 131830 + 2 * u.COSTO_BANDA);
  assert.strictEqual(conBandas.costoBandas, meses[1].costoBandas, 'el costo de las bandas vendidas queda como en los días');
  assert.strictEqual(conBandas.ads, meses[1].ads, 'la publicidad ya se gastó: no cambia');
  assert.strictEqual(u.agruparPorMes(filas, { '2026-10': { n: 2, monto: 131830, bandas: 1 } })[1].utilidad, octDias - 131830 + u.COSTO_BANDA, 'una no volvió');
  assert.strictEqual(meses[0].utilidad, filas[0].utilidad, 'un mes sin devoluciones queda igual');
  // Sin devoluciones (o con basura) es la suma de los días, como antes.
  assert.strictEqual(u.agruparPorMes(filas)[1].utilidad, octDias);
  assert.strictEqual(u.agruparPorMes(filas, { '2026-10': { n: 'x', monto: -5 } })[1].utilidad, octDias);
  // Un mes del principio sin ventas pero con una devolución no se descarta.
  const conDev = u.agruparPorMes([u.calcularDia({ fecha: '2026-08-31' }), filas[0]], { '2026-08': { n: 1, monto: 54990 } });
  assert.deepStrictEqual(conDev.map(m => m.mes), ['2026-08', '2026-09']);
  assert.strictEqual(conDev[0].utilidad, -54990);
});

test('el panel las muestra y las carga con su clave; lo cargado a mano no va al repositorio', () => {
  const srv = leer('server.js');
  for (const ruta of ["app.get('/admin/devoluciones'", "app.post('/admin/devolucion'", "app.post('/admin/devolucion/quitar'"]) {
    const i = srv.indexOf(ruta);
    assert.ok(i > 0, 'falta ' + ruta);
    assert.ok(srv.slice(i, i + 120).includes('if (!clavePanelOk(req, res)) return;'), ruta + ' pide la clave del panel');
  }
  assert.ok(srv.includes('meses: utilidad_.agruparPorMes(d.filas, await dv.porMes()), mesesRevisados: dv.mesesRevisados(),'));
  assert.match(leer('.gitignore'), /^\/devoluciones\.json$/m);
  const admin = leer('admin.html');
  assert.ok(admin.includes('id="dv-fondo"'));
  assert.ok(admin.includes("fetch(BASE + '/admin/devoluciones?clave='"));
  assert.ok(admin.includes('<th title="Plata que devolviste a clientes ese mes">Devoluc.</th>'));
  // Una de la cartola no trae botón de quitar.
  assert.ok(admin.includes("(d.origen === 'manual' ? '<button class=\"qv-btn\" onclick=\"quitarDevolucion(' + i + ')\">Quitar</button>' : '')"));
});
