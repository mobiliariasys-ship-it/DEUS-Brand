'use strict';
// «De la pega a la Patagonia»: las fotos que el dueño publica todas a la vez desde el panel (services/galeria.js, 31-dic-2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { crearServicio, MAX_FOTOS } = require('../services/galeria');
const { ErrorResena } = require('../services/resenas');
const LISTAS = require('../services/datos/galeria-lista.json');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString('base64');

async function servicio(inicial = {}, extra = {}) {
  const datos = { ...inicial }, m = { datos, guardados: [], falla: false };
  m.load = async (k, d) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : d);
  m.save = async (k, v) => { if (m.falla) throw new Error('base caída'); datos[k] = JSON.parse(JSON.stringify(v)); m.guardados.push(k); };
  const s = crearServicio({ load: m.load, save: m.save, ...extra });
  await s.init();
  return { s, m };
}

test('las que vienen listas se publican todas de una vez, con un solo guardado y sin repetirse', async () => {
  const { s, m } = await servicio();
  assert.strictEqual(s.publicas().length, 0, 'nada sale en la web hasta que el dueño las publica');
  const van = LISTAS.filter(l => !l.aviso).map(l => ({ clave: l.clave }));
  assert.strictEqual(van.length, 11);
  await s.publicarListas(van);
  assert.deepStrictEqual(m.guardados, ['galeria.json']);
  assert.deepStrictEqual(s.publicas().map(f => f.titulo), LISTAS.filter(l => !l.aviso).map(l => l.titulo));
  await s.publicarListas(van);
  assert.strictEqual(s.publicas().length, 11, 'dos toques seguidos no las duplican');
  assert.deepStrictEqual(s.panel().listas.map(l => l.clave), ['muelle', 'glaciar']);
  await assert.rejects(s.publicarListas([]), ErrorResena);
});

test('se pueden cambiar los textos antes de publicar; las de IA siguen marcadas aunque no se diga', async () => {
  const { s } = await servicio();
  const [f] = await s.publicarListas([{ clave: 'volcan', titulo: '  Frente al   lago ', texto: '', ia: false }]);
  assert.deepStrictEqual([f.titulo, f.texto, f.ia, f.foto], ['Frente al lago', '', true, 'img/llevala/volcan.webp']);
});

test('una foto subida del celular queda publicada, se ve por su id, se oculta, se cambia y se borra', async () => {
  const { s, m } = await servicio();
  const f = await s.subir({ titulo: 'En la playa', texto: 'x'.repeat(200), foto: JPEG });
  assert.strictEqual(f.texto.length, 80);
  assert.strictEqual(f.ia, true, 'si no se dice, se avisa que es de IA');
  assert.strictEqual((await s.subir({ titulo: 'Real', ia: false, foto: JPEG })).ia, false);
  assert.strictEqual((await s.foto(f.id)).tipo, 'image/jpeg');
  assert.strictEqual((await s.cambiar(f.id, { visible: false })).visible, false);
  assert.strictEqual(await s.foto(f.id), null, 'oculta: la tienda no la entrega');
  assert.ok(await s.foto(f.id, { incluirOcultas: true }));
  assert.strictEqual((await s.cambiar(f.id, { titulo: 'En el mar', visible: true })).titulo, 'En el mar');
  await assert.rejects(s.cambiar(f.id, { titulo: ' ' }), ErrorResena);
  assert.strictEqual(await s.cambiar('nada', {}), null);
  assert.strictEqual(await s.borrar(f.id), true);
  assert.strictEqual(m.datos['galeria-foto-' + f.id + '.json'], null);
  assert.strictEqual(s.publicas().length, 1);
  const otra = await servicio(m.datos);
  assert.strictEqual(otra.s.publicas().length, 1, 'sigue después de reiniciar');
  assert.ok(await otra.s.foto(otra.s.publicas()[0].id));
});

test('sin título, sin foto válida o con la galería llena no entra; si la base falla no queda nada a medias', async () => {
  const { s, m } = await servicio();
  await assert.rejects(s.subir({ titulo: '', foto: JPEG }), ErrorResena);
  await assert.rejects(s.subir({ titulo: 'a', foto: 'data:image/jpeg;base64,AAAA' }), ErrorResena);
  assert.strictEqual(m.guardados.length, 0);
  m.falla = true;
  await assert.rejects(s.publicarListas([{ clave: 'volcan' }]), /base caída/);
  assert.strictEqual(s.publicas().length, 0);
  m.falla = false;
  for (let i = 0; i < MAX_FOTOS; i++) await s.subir({ titulo: 'n' + i, foto: JPEG });
  await assert.rejects(s.subir({ titulo: 'una más', foto: JPEG }), /Caben hasta/);
  await assert.rejects(s.publicarListas([{ clave: 'volcan' }]), /Caben hasta/);
});

test('las listas: archivos livianos que existen, textos que caben y todas marcadas como IA', () => {
  assert.strictEqual(new Set(LISTAS.map(l => l.clave)).size, LISTAS.length);
  for (const l of LISTAS) {
    assert.ok(fs.statSync(path.join(__dirname, '..', l.foto)).size < 240 * 1024, l.foto);
    assert.ok(l.titulo && l.titulo.length <= 40 && l.texto.length <= 80);
    assert.strictEqual(l.ia, true);
  }
});

test('la tienda: sección aparte de las reseñas, escondida sin fotos, y dice cuándo son de IA', () => {
  const H = leer('index.html'), sec = H.slice(H.indexOf('<section class="lleva"'), H.indexOf('</section>', H.indexOf('<section class="lleva"')));
  assert.ok(H.indexOf('<section class="reviews">') < H.indexOf('<section class="lleva"') && H.indexOf('<section class="lleva"') < H.indexOf('<section class="soft"'));
  assert.match(sec, /id="llevala"[^>]* hidden>/);
  assert.match(sec, /Imágenes ilustrativas creadas con IA/);
  assert.doesNotMatch(sec, /★|review-card|@/, 'no son reseñas');
  const fn = H.slice(H.indexOf('function pintarLlevala('), H.indexOf('function moverLlevala('));
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(fn, /Hecha con IA/);
});

test('el panel y las rutas: con clave, varias fotos a la vez y un solo botón', () => {
  const A = leer('admin.html'), S = leer('server.js');
  assert.match(A, /id="gl-archivos" accept="image\/\*" multiple/);
  assert.match(A, /'Publicar las '\+van\+' fotos'/);
  assert.match(A, /id="gl-ia" checked/);
  for (const r of ["app.get('/admin/galeria'", "app.post('/admin/galeria/listas'", "app.post('/admin/galeria'", "app.post('/admin/galeria/:id'", "app.post('/admin/galeria/:id/borrar'"]) {
    const i = S.indexOf(r); assert.ok(i > 0, r);
    assert.match(S.slice(i, i + 160), /exigirClave\(req, res\)/, r);
  }
});
