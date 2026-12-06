'use strict';
// Bitácora de cambios para la IA DEUS (pedido del dueño, 4-dic-2026: "métele
// las modificaciones que he hecho estos últimos días al dashboard para que sepa
// lo que hemos estado haciendo"). Cuida que:
//  - services/datos/cambios.json esté bien armado (fechas válidas, en orden,
//    área conocida) y sin datos de personas: el repositorio es PÚBLICO;
//  - la IA la reciba en su prompt del sistema (el que se cachea) con las
//    instrucciones para cruzar cada cambio con los números;
//  - el panel muestre los últimos cambios que la IA conoce.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const a = require('../services/asistente');

const RUTA = path.join(__dirname, '..', 'services', 'datos', 'cambios.json');
const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const AREAS = ['panel', 'tienda', 'ruleta', 'checkout', 'envios', 'correos', 'ia'];

test('cambios.json: fechas válidas y en orden, área conocida, sin datos de personas', () => {
  const crudo = fs.readFileSync(RUTA, 'utf8');
  const j = JSON.parse(crudo);
  assert.ok(Array.isArray(j.cambios) && j.cambios.length >= 20, 'trae los cambios de estos días');
  let antes = '';
  for (const c of j.cambios) {
    assert.match(c.fecha, /^\d{4}-\d{2}-\d{2}$/, 'fecha AAAA-MM-DD');
    assert.ok(!Number.isNaN(Date.parse(c.fecha + 'T12:00:00Z')), c.fecha + ' es una fecha real');
    assert.ok(c.fecha >= antes, 'en orden: ' + c.fecha + ' va después de ' + antes);
    antes = c.fecha;
    assert.ok(AREAS.includes(c.area), 'área conocida: ' + c.area);
    assert.ok(typeof c.cambio === 'string' && c.cambio.length >= 15 && c.cambio.length <= 400, 'qué cambió, corto');
    for (const k of Object.keys(c)) assert.ok(['fecha', 'area', 'cambio', 'mide'].includes(k), 'campo no esperado: ' + k);
  }
  // Repositorio público: ni correos, ni RUT, ni teléfonos, ni cuentas.
  assert.ok(!/@[a-z0-9-]+\.[a-z]/i.test(crudo), 'sin correos');
  assert.ok(!/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/.test(crudo), 'sin RUT');
  assert.ok(!/\+?56\s?9\s?\d{4}\s?\d{4}|\b9\d{8}\b/.test(crudo), 'sin teléfonos');
  assert.ok(!/transf\.? para|cuenta corriente|n[°º] de cuenta/i.test(crudo), 'sin datos bancarios');
});

test('la IA recibe la bitácora en su prompt del sistema, con cómo cruzarla con los números', () => {
  const b = a.leerBitacora();
  assert.strictEqual(b.length, JSON.parse(fs.readFileSync(RUTA, 'utf8')).cambios.length);
  assert.deepStrictEqual(a.BITACORA, b);
  const ultimo = b[b.length - 1];
  assert.ok(a.SISTEMA.includes('Bitácora: lo que hemos cambiado en la tienda y el panel'));
  assert.ok(a.SISTEMA.includes(`- ${ultimo.fecha} [${ultimo.area}] ${ultimo.cambio}`), 'el cambio más nuevo está');
  // Y los de antes también, hasta los últimos 40 (con la bitácora creciendo, el más viejo de la ventana va cambiando).
  const viejo = b[Math.max(0, b.length - 40)];
  assert.ok(a.SISTEMA.includes(`- ${viejo.fecha} [${viejo.area}] ${viejo.cambio}`), 'y los de antes también');
  assert.match(a.SISTEMA, /los 7 días antes contra los 7 después/);
  assert.match(a.SISTEMA, /No propongas lo que ya está hecho/);
  // El prompt sigue siendo uno solo y se cachea: la bitácora no rompe el caché por turno.
  assert.ok(a.SISTEMA.startsWith('Eres IA DEUS'));
});

test('leerBitacora ordena, descarta lo mal escrito y aguanta un archivo roto; textoBitacora deja solo los últimos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bitacora-'));
  const f = path.join(dir, 'c.json');
  fs.writeFileSync(f, JSON.stringify({ cambios: [
    { fecha: '2026-12-02', area: 'tienda', cambio: 'Segundo cambio de la tienda.' },
    { fecha: '2026-12-01', area: 'ruleta', cambio: 'Primer cambio de la ruleta.', mide: 'correos' },
    { fecha: 'ayer', area: 'panel', cambio: 'Sin fecha válida.' },
    { fecha: '2026-12-03', area: 'panel', cambio: '   ' },
    null
  ] }));
  const b = a.leerBitacora(f);
  assert.deepStrictEqual(b.map(c => c.fecha), ['2026-12-01', '2026-12-02']);
  assert.strictEqual(b[0].mide, 'correos');
  fs.writeFileSync(f, '{ esto no es json');
  assert.deepStrictEqual(a.leerBitacora(f), []);
  assert.deepStrictEqual(a.leerBitacora(path.join(dir, 'no-existe.json')), []);
  assert.strictEqual(a.textoBitacora([]), '');
  const t = a.textoBitacora(b, 1);
  assert.ok(t.includes('[tienda] Segundo cambio') && !t.includes('Primer cambio'));
  assert.ok(a.textoBitacora(b).includes('(mirar: correos)'));
});

test('cada llamada a la API lleva la bitácora en el system cacheado, y el panel ve los últimos cambios', async () => {
  const datos = {};
  const pedidos = [];
  const asis = a.crearAsistente({
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); },
    ahora: () => Date.parse('2026-12-04T16:05:00Z'), configurado: () => true, horas: [], horaLectura: null, web: false,
    crear: async p => { pedidos.push(p); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sí: esta semana fue la ruleta y el checkout.' }] }; },
    juntarDatos: async () => ({})
  });
  await asis.mensaje('¿qué hemos hecho estos días?');
  await asis.esperar();
  assert.strictEqual(pedidos.length, 1);
  assert.strictEqual(pedidos[0].system[0].text, a.SISTEMA_SIN_IMAGENES);
  assert.deepStrictEqual(pedidos[0].system[0].cache_control, { type: 'ephemeral' });
  const st = await asis.estado();
  assert.strictEqual(st.cambiosEnBitacora, a.BITACORA.length);
  assert.strictEqual(st.bitacora.length, Math.min(8, a.BITACORA.length));
  assert.deepStrictEqual(st.bitacora[0], a.BITACORA[a.BITACORA.length - 1], 'lo más nuevo primero');
});

test('el panel pinta «Lo que sabe que hemos cambiado» con área y fecha', () => {
  assert.match(ADMIN, /🛠️ Lo que sabe que hemos cambiado/);
  assert.match(ADMIN, /var bit = st\.bitacora \|\| \[\]/);
  assert.match(ADMIN, /envios: 'Envíos'/);
});
