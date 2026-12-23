'use strict';
// Efectividad de la proyección con días reales (pedido del dueño, 23-dic-2026: «pon un % de
// efectividad del sistema a medida que vayan pasando los días»): services/proyeccion-registro.js
// y cómo lo usa el servidor.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const R = require('../services/proyeccion-registro');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const proy = (fecha, hora, exacto, min, max, llevas = 0) =>
  ({ ok: true, fecha, hora, hoy: { ventas: { exacto, probable: Math.round(exacto), min, max }, llevas: { ventas: llevas } } });

function memoria() {
  const datos = {};
  const m = {
    datos, guardados: 0,
    load: async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d),
    save: async (k, v) => { m.guardados++; datos[k] = JSON.parse(JSON.stringify(v)); },
  };
  return m;
}

test('las tomas: al empezar el día, a mediodía y a las 6 de la tarde', () => {
  assert.strictEqual(R.tomaDeLaHora(0.1).clave, 'inicio');
  assert.strictEqual(R.tomaDeLaHora(5.99).clave, 'inicio');
  assert.strictEqual(R.tomaDeLaHora(6), null);
  assert.strictEqual(R.tomaDeLaHora(15), null);
  assert.strictEqual(R.tomaDeLaHora(12.5).clave, 'mediodia');
  assert.strictEqual(R.tomaDeLaHora(19.9).clave, 'tarde');
  assert.strictEqual(R.tomaDeLaHora(20), null);
});

test('guarda una vez cada toma de cada día, y lo guardado sobrevive a un reinicio', async () => {
  const m = memoria();
  const reg = R.servicio(m);
  assert.strictEqual(await reg.falta('2026-12-23', 1.5), true);
  assert.strictEqual(await reg.anotar(proy('2026-12-23', 1.5, 5.25, 3, 10)), true);
  assert.strictEqual(await reg.anotar(proy('2026-12-23', 2.5, 6, 3, 10)), false, 'la de al empezar ya está');
  assert.strictEqual(await reg.falta('2026-12-23', 3), false);
  assert.strictEqual(await reg.anotar(proy('2026-12-23', 9, 6, 3, 10)), false, 'a las 9 no hay toma');
  assert.strictEqual(await reg.falta('2026-12-23', 9), false);
  assert.strictEqual(await reg.anotar(proy('2026-12-23', 12.2, 6.1, 4, 9, 2)), true);
  assert.strictEqual(await reg.anotar({ ok: false, motivo: 'faltan días' }), false);
  const g = m.datos[R.ARCHIVO].dias['2026-12-23'];
  assert.deepStrictEqual(Object.keys(g).sort(), ['inicio', 'mediodia']);
  assert.deepStrictEqual(g.inicio, { hora: 1.5, exacto: 5.25, probable: 5, min: 3, max: 10, llevaba: 0 });
  assert.strictEqual(g.mediodia.llevaba, 2);
  assert.strictEqual(m.guardados, 2, 'solo escribe cuando guarda una toma');
  // Un servicio nuevo (el servidor se reinició) lee lo guardado y no repite la toma.
  const otro = R.servicio(m);
  assert.strictEqual(await otro.falta('2026-12-23', 1), false);
  assert.strictEqual(await otro.falta('2026-12-23', 18.5), true);
  // Solo números del día: nada de clientes.
  assert.ok(!/@/.test(JSON.stringify(m.datos)));
});

test('no guarda más de 180 días', async () => {
  const m = memoria();
  const reg = R.servicio(m);
  const t0 = Date.parse('2026-01-01T12:00:00Z'), dia = i => new Date(t0 + i * 86400000).toISOString().slice(0, 10);
  for (let i = 0; i < 200; i++) await reg.anotar(proy(dia(i), 1, 5, 3, 8));
  const fechas = Object.keys(m.datos[R.ARCHIVO].dias).sort();
  assert.strictEqual(fechas.length, R.DIAS_GUARDADOS);
  assert.strictEqual(fechas[0], dia(20));
  assert.strictEqual(fechas[fechas.length - 1], dia(199));
});

test('efectividad: 100% menos el error, sumado sobre los días terminados', () => {
  const registro = { dias: {
    '2026-12-20': { inicio: { exacto: 10, min: 7, max: 14 }, mediodia: { exacto: 9, min: 7, max: 12 } },
    '2026-12-21': { inicio: { exacto: 5, min: 3, max: 8 } },
    '2026-12-22': { mediodia: { exacto: 6, min: 4, max: 9 } },
    '2026-12-23': { inicio: { exacto: 6, min: 4, max: 9 } },   // hoy: el día no terminó
  } };
  const reales = [{ fecha: '2026-12-20', pedidos: 8 }, { fecha: '2026-12-21', pedidos: 5 }, { fecha: '2026-12-22', pedidos: 7 }, { fecha: '2026-12-23', pedidos: 2 }];
  const e = R.efectividad(registro, reales, { hoy: '2026-12-23' });
  // La principal es la de al empezar el día: erró 2 de 8 y 0 de 5 → 1 − 2/13.
  assert.strictEqual(e.toma, 'inicio');
  assert.strictEqual(e.nombreToma, 'al empezar el día');
  assert.strictEqual(e.dias, 2);
  assert.ok(Math.abs(e.efectividad - (1 - 2 / 13)) < 0.001, String(e.efectividad));
  assert.strictEqual(e.dentroDelRango, 2);
  // A mediodía: erró 1 de 8 y 1 de 7 → 1 − 2/15.
  assert.strictEqual(e.porToma.mediodia.dias, 2);
  assert.ok(Math.abs(e.porToma.mediodia.efectividad - (1 - 2 / 15)) < 0.001);
  assert.strictEqual(e.porToma.tarde.dias, 0);
  assert.strictEqual(e.porToma.tarde.efectividad, null);
  // Los días, del más nuevo al más viejo, sin hoy, con cada toma y su efectividad del día.
  assert.deepStrictEqual(e.ultimos.map(x => x.fecha), ['2026-12-22', '2026-12-21', '2026-12-20']);
  assert.strictEqual(e.ultimos[2].nombre, 'dom 20-dic');
  assert.ok(Math.abs(e.ultimos[2].inicio.efectividad - 0.75) < 0.001);
  assert.ok(!('inicio' in e.ultimos[0]));
  // Cómo se va moviendo a medida que pasan los días: 75% el primero, 1 − 2/13 con el segundo.
  assert.deepStrictEqual(e.evolucion.map(x => x.fecha), ['2026-12-20', '2026-12-21']);
  assert.ok(Math.abs(e.evolucion[0].efectividad - 0.75) < 0.001);
  assert.ok(Math.abs(e.evolucion[1].efectividad - e.efectividad) < 1e-9);
  assert.strictEqual(e.desde, '2026-12-20');
  // Lo de hoy no se cuenta, pero se muestra lo que ya quedó guardado.
  assert.deepStrictEqual(e.hoy, [{ toma: 'inicio', nombre: 'al empezar el día', proyectado: 6, min: 4, max: 9 }]);
  assert.deepStrictEqual(R.efectividad(registro, reales).hoy, [], 'sin decir qué día es hoy no hay «hoy»');
});

test('efectividad: sin días terminados no inventa un número; sin la toma del inicio usa la que haya', () => {
  const vacio = R.efectividad({ dias: {} }, [], { hoy: '2026-12-23' });
  assert.strictEqual(vacio.efectividad, null);
  assert.strictEqual(vacio.dias, 0);
  assert.deepStrictEqual(vacio.ultimos, []);
  assert.strictEqual(R.efectividad(null, null).dias, 0);
  // Solo hay la de mediodía de un día sin ventas: el error se mide contra 1 (no divide por
  // cero) y la efectividad no baja de 0%.
  const e = R.efectividad({ dias: { '2026-12-22': { mediodia: { exacto: 4, min: 2, max: 6 } } } }, [{ fecha: '2026-12-22', pedidos: 0 }]);
  assert.strictEqual(e.toma, 'mediodia');
  assert.strictEqual(e.efectividad, 0);
  assert.strictEqual(e.dentroDelRango, 0);
  // Un día que no está en lo vendido (fuera de la historia) no se cuenta.
  assert.strictEqual(R.efectividad({ dias: { '2026-01-02': { inicio: { exacto: 4, min: 2, max: 6 } } } }, [{ fecha: '2026-12-22', pedidos: 3 }]).dias, 0);
});

test('servidor: guarda lo proyectado, entrega la efectividad y hace las tomas solo', () => {
  const s = leer('server.js');
  assert.match(s, /const proyeccionRegistro_ = require\('\.\/services\/proyeccion-registro'\);/);
  // En la base (persist): sobrevive a los deploys de Render.
  assert.match(s, /const registroProy = proyeccionRegistro_\.servicio\(\{ load: persist\.load, save: persist\.save \}\);/);
  const f = s.slice(s.indexOf('async function proyeccionDeHoy'), s.indexOf("app.get('/admin/proyeccion'"));
  assert.match(f, /await registroProy\.anotar\(r\);/);
  assert.match(f, /proyeccionRegistro_\.efectividad\(await registroProy\.leer\(\), c\.historia && c\.historia\.length \? c\.historia : c\.dias, \{ hoy \}\)/);
  assert.match(f, /return \{ \.\.\.r, efectividad, avisos:/);
  // Cada 10 minutos revisa si falta una toma, aunque nadie abra el panel, sin trabar el cierre del proceso.
  assert.match(f, /setInterval\(\(\) => \{\n  registroProy\.falta\(diaChileStr\(0\), metrics\.minutoChile\(Date\.now\(\)\) \/ 60\)\n    \.then\(f => \(f \? proyeccionDeHoy\(\) : null\)\)/);
  assert.match(f, /\}, 10 \* 60000\)\.unref\(\);/);
});

test('guarda las piezas para aprender y se las pasa al modelo, día por día', async () => {
  const m = memoria();
  const reg = R.servicio(m);
  const conPiezas = (fecha, hora, exacto, piezas, llevas = 0) => ({ ...proy(fecha, hora, exacto, 2, 9, llevas), hoy: { ...proy(fecha, hora, exacto, 2, 9, llevas).hoy, piezas } });
  await reg.anotar(conPiezas('2026-12-21', 1, 5.5, { previa: 6, correccion: 1.2, av: 0.02, resto: 5.9, ritmo: 1 }));
  await reg.anotar(conPiezas('2026-12-21', 12.5, 7, { previa: 6, correccion: 1.2, av: 0.4, resto: 3.6, ritmo: 1.5 }, 3));
  await reg.anotar(conPiezas('2026-12-21', 18.2, 8, { previa: 6, correccion: 1.2, av: 0.7, resto: 1.8, ritmo: 1.4, otra: 99 }, 6));
  await reg.anotar(proy('2026-12-22', 2, 6, 3, 9));                   // de antes del cambio: sin piezas
  await reg.anotar(conPiezas('2026-12-23', 1, 6, { previa: 6, correccion: 1, av: 0, resto: 6, ritmo: 1 }));   // hoy
  const g = m.datos[R.ARCHIVO].dias['2026-12-21'];
  assert.deepStrictEqual(g.mediodia, { hora: 12.5, exacto: 7, probable: 7, min: 2, max: 9, llevaba: 3, previa: 6, correccion: 1.2, av: 0.4, resto: 3.6, ritmo: 1.5 });
  assert.ok(!('otra' in g.tarde), 'solo las piezas conocidas');
  const a = R.paraAprender(await reg.leer(), [{ fecha: '2026-12-21', pedidos: 9 }, { fecha: '2026-12-22', pedidos: 4 }, { fecha: '2026-12-23', pedidos: 1 }], { hoy: '2026-12-23' });
  // Lo esperado al empezar el día, sin su propia corrección (6 / 1,2 = 5); el de antes del cambio, lo proyectado.
  assert.deepStrictEqual(a.nivel, [{ fecha: '2026-12-21', real: 9, base: 5 }, { fecha: '2026-12-22', real: 4, base: 6 }]);
  assert.deepStrictEqual(a.ritmo.map(x => x.toma + ':' + x.llevaba + ':' + x.resto + ':' + x.ritmo + ':' + x.av + ':' + x.real), ['mediodia:3:3.6:1.5:0.4:9', 'tarde:6:1.8:1.4:0.7:9']);
  // Sin lo vendido de un día, ese día no se usa.
  assert.deepStrictEqual(R.paraAprender(await reg.leer(), [], { hoy: '2026-12-23' }), { nivel: [], ritmo: [] });
});
