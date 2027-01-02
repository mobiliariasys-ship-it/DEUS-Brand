'use strict';
// Los correos aprenden (pedido del dueño, 25-dic-2026): ganchos en el asunto y la vista previa de
// los recordatorios y rescates de la ruleta, elegidos por el mismo motor que la ruleta.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../services/correos-ganchos');
const P = require('../services/ruleta-pruebas');

const PRECIO = 68990;
const DIEZ_MIL = { id: 'd10000', etiqueta: '$10.000 OFF', tipo: 'descuento', monto: 10000 };
const AHORA = Date.parse('2026-12-25T15:00:00Z');
const VENCE = Date.parse('2026-12-25T21:00:00Z'); // 18:00 de Chile
const ctxRec = premio => G.contextoRecordatorio({ codigos: [{ premio }], vence: new Date(VENCE).toISOString(), horasQuedan: 6 }, PRECIO, AHORA);
const ctxResc = G.contextoRescate({ premio: DIEZ_MIL, vence: new Date(VENCE).toISOString() }, PRECIO, AHORA);

test('cada etapa tiene la versión de antes (a) y tres ganchos nuevos, igual que el motor', () => {
  for (const etapa of Object.keys(G.ETAPAS)) {
    assert.deepStrictEqual(Object.keys(G.GANCHOS[etapa]), ['a', 'b', 'c', 'd'], etapa);
    assert.deepStrictEqual(Object.keys(P.PRUEBAS[etapa].versiones), ['a', 'b', 'c', 'd'], etapa);
    assert.strictEqual(P.PRUEBAS[etapa].prefijo, G.ETAPAS[etapa]);
    assert.strictEqual(G.texto(etapa, 'a', {}), null, 'la a usa el asunto de siempre');
  }
});

test('el gancho va en las primeras palabras: emoji al principio y el premio o el precio antes del corte de la notificación', () => {
  const casos = [['rec1', ctxRec(DIEZ_MIL)], ['rec2', ctxRec(DIEZ_MIL)], ['resc1', ctxResc], ['resc2', ctxResc]];
  for (const [etapa, c] of casos) {
    for (const v of ['b', 'c', 'd']) {
      const { asunto, previa } = G.texto(etapa, v, c);
      assert.ok(/^\p{Extended_Pictographic}/u.test(asunto), `${etapa}-${v} parte con un emoji: ${asunto}`);
      assert.ok(asunto.length <= 46, `${etapa}-${v} es corto (${asunto.length}): ${asunto}`);
      const pos = Math.min(...[c.oferta, c.final].filter(Boolean).map(x => (asunto.indexOf(x) < 0 ? 99 : asunto.indexOf(x))));
      assert.ok(pos < 36, `${etapa}-${v}: el premio o el precio aparece antes del carácter 36: ${asunto}`);
      assert.ok(previa && previa.length > 20 && !previa.startsWith(asunto.slice(2, 16)), `${etapa}-${v}: la vista previa sigue al asunto, no lo repite`);
    }
  }
});

test('el precio final sale de la misma cuenta que el correo (1 banda)', () => {
  assert.strictEqual(ctxRec(DIEZ_MIL).final, '$58.990');
  assert.strictEqual(ctxRec({ tipo: 'descuento', pct: 10, etiqueta: '10% OFF' }).final, '$62.091');
  assert.strictEqual(ctxRec({ tipo: 'correa' }).final, null, 'una correa no baja el precio: no se promete uno');
  assert.match(G.texto('rec1', 'c', ctxRec({ tipo: 'correa' })).asunto, /2 correas extra en tu DEUS Band/);
  // Con el premio de las correas no se repite «+ 2 correas»: la caja trae 4.
  assert.strictEqual(G.texto('rec1', 'b', ctxRec({ tipo: 'correa' })).asunto, '🚚 2 correas extra + envío gratis');
  assert.match(G.texto('rec1', 'c', ctxRec({ tipo: 'correa' })).previa, /Con 4 correas incluidas/);
  assert.match(G.texto('rec1', 'b', ctxRec({ tipo: 'descuento', pct: 10, etiqueta: '10% OFF' })).asunto, /\+ 2 correas$/);
  assert.strictEqual(ctxRec(DIEZ_MIL).hora, '18:00');
  assert.strictEqual(ctxRec(DIEZ_MIL).cuando, 'hoy');
});

test('solo promesas de la tienda', () => {
  const permitidas = /envío gratis|2 correas|\$0 al mes|sin suscripción|sin mensualidad|20 días|6 meses de garantía|10 días para probarla|3 cuotas sin interés|\+1\.000 en Chile|1 a 2 días|1-2 días/;
  const prohibidas = /edición limitada|black|cyber|últimas unidades|stock|regalo extra|2x1|gratis para siempre/i;
  for (const etapa of Object.keys(G.ETAPAS)) {
    for (const v of ['b', 'c', 'd']) {
      const c = etapa.startsWith('rec') ? ctxRec(DIEZ_MIL) : ctxResc;
      const { asunto, previa } = G.texto(etapa, v, c);
      assert.ok(!prohibidas.test(asunto + ' ' + previa), `${etapa}-${v} no inventa promesas`);
      assert.ok(permitidas.test(asunto + ' ' + previa) || /Último aviso|vence|h:/.test(asunto), `${etapa}-${v} usa un gancho real`);
    }
  }
});

test('el motor entiende los eventos de los correos y los separa de los de la ruleta', () => {
  assert.deepStrictEqual(P.leerEvento('accion:cr1-b'), { prueba: 'rec1', version: 'b', que: 'entra' });
  assert.deepStrictEqual(P.leerEvento('accion:cs2-d-giro'), { prueba: 'resc2', version: 'd', que: 'giro' });
  assert.deepStrictEqual(P.leerEvento('accion:cr2-c-cli'), { prueba: 'rec2', version: 'c', que: 'cli' });
  assert.strictEqual(P.leerEvento('accion:cr1-z'), null);
  assert.strictEqual(P.leerEvento('accion:rpm-a').prueba, 'momento', 'la ruleta sigue igual');
  const st = P.vacio('2026-12-25');
  assert.strictEqual(P.resumenDe(st, '2026-12-25').pruebas.length, 8, 'el resumen de la ruleta no trae las de los correos');
  const co = P.resumenDe(st, '2026-12-25', 'correos');
  assert.deepStrictEqual(co.pruebas.map(p => p.clave), ['rec1', 'rec2', 'resc1', 'resc2']);
  assert.ok(co.pruebas.every(p => p.versiones.every(v => 'enviados' in v && 'clics' in v && 'clicsPor100' in v)));
});

test('envíos, clics y compras llegan al gancho correcto', async () => {
  let guardado = null;
  const m = P.servicio({ load: async () => null, save: async (k, v) => { guardado = v; }, hoy: () => '2026-12-25', esperaGuardarMs: 0 });
  G.conectar(m);
  for (let i = 0; i < 10; i++) G.anotarEnvio('rec1', 'b');
  await new Promise(r => setTimeout(r, 20));
  await m.anotarEvento('accion:cr1-b-giro', false);
  await m.anotarEvento('accion:cr1-b-giro', true); // el dueño no cuenta
  await m.anotarVenta(['accion:cr1-b-giro', 'accion:cr1-b-cli'], 'orden-1', false);
  const r = await m.resumen('correos');
  const b = r.pruebas.find(p => p.clave === 'rec1').versiones.find(v => v.version === 'b');
  assert.strictEqual(b.enviados, 10);
  assert.strictEqual(b.clics, 1);
  assert.strictEqual(b.clicsPor100, 10);
  assert.strictEqual(b.ventas, 1);
  G.conectar(null);
});

test('elegir: reparte según el día, respeta al ganador y sin motor usa la de antes', async () => {
  G.conectar(null);
  assert.strictEqual(await G.elegir('rec1'), 'a');
  G.conectar({ config: async () => ({ rec1: { pesos: { a: 0, b: 1, c: 0, d: 0 }, ganador: null } }) });
  assert.strictEqual(await G.elegir('rec1', () => 0.5), 'b');
  G.conectar({ config: async () => ({ rec1: { pesos: { a: 0.25, b: 0.25, c: 0.25, d: 0.25 }, ganador: 'd' } }) });
  assert.strictEqual(await G.elegir('rec1', () => 0.1), 'd');
  G.conectar({ config: async () => { throw new Error('caído'); } });
  assert.strictEqual(await G.elegir('rec1'), 'a', 'si el motor falla, sale el asunto de antes');
  G.conectar(null);
});

test('el link del correo lleva el gancho y la vista previa nueva reemplaza a la de antes', () => {
  const email = require('../services/email');
  const html = email.htmlRecordatorioRuleta({ codigos: [{ codigo: 'DEUS10K-AB12', premio: DIEZ_MIL, vence: new Date(VENCE).toISOString() }], vence: new Date(VENCE).toISOString(), vez: 1, horasQuedan: 6, email: 'x@y.cl', gancho: { version: 'b', previa: 'Tu código vence hoy a las 18:00.' } });
  assert.match(html, /c=rec1&g=b/);
  assert.match(html, /Tu código vence hoy a las 18:00\./);
  assert.strictEqual(html.split('display:none;max-height:0').length - 1, 1, 'una sola vista previa escondida');
  const sin = email.htmlRecordatorioRuleta({ codigos: [{ codigo: 'DEUS10K-AB12', premio: DIEZ_MIL, vence: new Date(VENCE).toISOString() }], vence: new Date(VENCE).toISOString(), vez: 1, horasQuedan: 6, email: 'x@y.cl' });
  assert.match(sin, /c=rec1"/, 'sin gancho, el link queda como antes');
});
