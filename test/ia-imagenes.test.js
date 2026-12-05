'use strict';
// Imágenes en el chat de la IA DEUS (pedido del dueño, 5-dic-2026: «que pueda
// enviarle imágenes a la IA del dashboard»). Cuida que:
//  - la IA de verdad vea la imagen (bloque de imagen de la API antes del texto);
//  - solo pasen imágenes de verdad, del tamaño que acepta la API;
//  - las imágenes no inflen asistente.json y se reciclen (quedan las últimas 12);
//  - pasadas 12 horas ya no se reenvían en cada turno (cuestan), y queda la nota;
//  - el panel tenga el botón, pegar y arrastrar, y el servidor la ruta.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const a = require('../services/asistente');

const H1305 = Date.parse('2026-12-04T16:05:00Z');
const HORA = 3600000;

// Imágenes mínimas: lo que importa son los primeros bytes.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)]);
const b64 = b => b.toString('base64');

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
function armar() {
  const reloj = { t: H1305 };
  const st = almacen();
  const pedidos = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => reloj.t, configurado: () => true, horas: [], horaLectura: null,
    crear: async params => { pedidos.push(JSON.parse(JSON.stringify(params))); return texto('Veo la captura.'); },
    juntarDatos: async () => ({})
  });
  return { asis, reloj, st, pedidos };
}
const bloques = msgs => msgs.flatMap(m => m.content);

test('solo pasan imágenes de verdad y el tipo sale de sus bytes', () => {
  assert.deepStrictEqual(a.leerImagen({ datos: 'data:image/png;base64,' + b64(PNG) }).tipo, 'image/png');
  // El navegador dice JPG pero los bytes son PNG: manda lo que es (la API rechaza si no calza).
  assert.strictEqual(a.leerImagen({ datos: 'data:image/jpeg;base64,' + b64(PNG) }).tipo, 'image/png');
  assert.strictEqual(a.leerImagen({ datos: b64(JPG) }).tipo, 'image/jpeg');
  assert.throws(() => a.leerImagen({ datos: b64(Buffer.from('<svg onload=alert(1)></svg> texto cualquiera')) }), /JPG, PNG, WEBP o GIF/);
  assert.throws(() => a.leerImagen({ datos: 'esto no es base64 !!' }), /no se pudo leer/);
  assert.throws(() => a.leerImagen({}), /no se pudo leer/);
  const grande = Buffer.concat([PNG, Buffer.alloc(3.6 * 1024 * 1024)]);
  assert.throws(() => a.leerImagen({ datos: b64(grande) }), /pesa demasiado/);
});

test('el dueño manda una imagen y la IA la ve, antes de su texto', async () => {
  const h = armar();
  const r = await h.asis.mensaje('  mira esta captura  ', [{ datos: 'data:image/png;base64,' + b64(PNG) }]);
  const m = r.mensajes[r.mensajes.length - 1];
  assert.strictEqual(m.texto, 'mira esta captura');
  assert.deepStrictEqual(m.imagenes, [{ id: 1, guardada: true }]);
  await h.asis.esperar();

  const final = h.pedidos[0].messages[h.pedidos[0].messages.length - 1];
  assert.strictEqual(final.role, 'user');
  assert.deepStrictEqual(final.content.map(b => b.type), ['text', 'image', 'text']);
  assert.match(final.content[0].text, /^\[Contexto del panel[\s\S]*\[Mensajes del dueño\]$/);
  assert.deepStrictEqual(final.content[1].source, { type: 'base64', media_type: 'image/png', data: b64(PNG) });
  assert.match(final.content[2].text, /^\[04-12 13:05\] \(te mandó la imagen de arriba\) mira esta captura$/);
  assert.match(h.pedidos[0].system[0].text, /puede mandarte imágenes/);

  // Se guarda en su ranura, no en la conversación (que se guarda entera en cada cambio).
  assert.ok(!JSON.stringify(h.st.datos['asistente.json']).includes(b64(PNG)), 'asistente.json no lleva la imagen');
  assert.strictEqual(h.st.datos['asistente-imagen-1.json'].datos, b64(PNG));
  const img = await h.asis.imagen(1);
  assert.deepStrictEqual(img, { tipo: 'image/png', datos: b64(PNG) });
  assert.strictEqual(await h.asis.imagen(2), null);
  assert.strictEqual(await h.asis.imagen('x'), null);
});

test('se puede mandar solo imágenes (sin texto), hasta 4', async () => {
  const h = armar();
  const r = await h.asis.mensaje('', [{ datos: b64(PNG) }, { datos: b64(JPG) }]);
  const m = r.mensajes[r.mensajes.length - 1];
  assert.strictEqual(m.texto, '');
  assert.deepStrictEqual(m.imagenes.map(i => i.id), [1, 2]);
  await h.asis.esperar();
  const final = h.pedidos[0].messages[h.pedidos[0].messages.length - 1];
  assert.deepStrictEqual(final.content.map(b => b.source && b.source.media_type).filter(Boolean), ['image/png', 'image/jpeg']);
  assert.match(final.content[final.content.length - 1].text, /\(te mandó las 2 imágenes de arriba\)$/);

  await assert.rejects(h.asis.mensaje('', []), /Escribe un mensaje/);
  await assert.rejects(h.asis.mensaje('hola', Array(5).fill({ datos: b64(PNG) })), /hasta 4 imágenes/);
  await assert.rejects(h.asis.mensaje('hola', [{ datos: b64(Buffer.from('hola hola hola hola')) }]), /JPG, PNG/);
});

test('pasadas 12 horas la imagen ya no se reenvía y queda la nota; el caché marca el último bloque', async () => {
  const h = armar();
  await h.asis.mensaje('¿qué ves?', [{ datos: b64(PNG) }]);
  await h.asis.esperar();
  h.reloj.t += 2 * HORA;
  await h.asis.mensaje('¿y ahora?');
  await h.asis.esperar();
  const p2 = h.pedidos[1].messages;
  assert.strictEqual(bloques(p2).filter(b => b.type === 'image').length, 1, 'a las 2 horas la sigue viendo');
  const penultimo = p2[p2.length - 2].content;
  assert.deepStrictEqual(penultimo[penultimo.length - 1].cache_control, { type: 'ephemeral' });

  h.reloj.t += 11 * HORA;
  await h.asis.mensaje('otra cosa');
  await h.asis.esperar();
  const p3 = h.pedidos[2].messages;
  assert.strictEqual(bloques(p3).filter(b => b.type === 'image').length, 0, 'a las 13 horas ya no');
  assert.match(JSON.stringify(p3), /aquí te mandó una imagen que ya no ves/);
  const cache = bloques(p3).filter(b => b.cache_control);
  assert.strictEqual(cache.length, 1, 'un solo bloque marcado para el caché en la conversación');
});

test('quedan las últimas 12 imágenes: las más viejas se reciclan y el panel lo sabe', async () => {
  const h = armar();
  for (let i = 0; i < 4; i++) {
    await h.asis.mensaje('foto ' + i, [{ datos: b64(PNG) }, { datos: b64(JPG) }, { datos: b64(PNG) }, { datos: b64(JPG) }]);
    await h.asis.esperar();
  }
  assert.strictEqual(Object.keys(h.st.datos).filter(k => k.startsWith('asistente-imagen-')).length, a.IMAGENES_GUARDADAS);
  assert.strictEqual(await h.asis.imagen(4), null, 'la 4 ya la pisó la 16');
  assert.deepStrictEqual((await h.asis.imagen(16)).tipo, 'image/jpeg');
  const st = await h.asis.estado();
  const delDueno = st.mensajes.filter(m => m.rol === 'dueno');
  assert.deepStrictEqual(delDueno[0].imagenes.map(i => i.guardada), [false, false, false, false]);
  assert.deepStrictEqual(delDueno[3].imagenes.map(i => i.guardada), [true, true, true, true]);
  // En cada turno ve como mucho 4 (las más nuevas).
  const ult = h.pedidos[h.pedidos.length - 1].messages;
  assert.strictEqual(bloques(ult).filter(b => b.type === 'image').length, 4);
});

test('el servidor pasa las imágenes y las muestra; el panel tiene el botón, pegar y arrastrar', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /asistente\.mensaje\(req\.body && req\.body\.texto, req\.body && req\.body\.imagenes\)/);
  const ruta = server.slice(server.indexOf("app.get('/admin/asistente/imagen/:id'"));
  assert.ok(ruta.length > 0 && /clavePanelOk\(req, res\)/.test(ruta.slice(0, 200)), 'la imagen pide la clave del panel');
  assert.match(ruta.slice(0, 600), /res\.type\(img\.tipo\)/);

  const html = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(html, /<input type="file" id="ia-file" accept="image\/\*" multiple hidden>/);
  assert.match(html, /onclick="elegirFotosIA\(\)"/);
  assert.match(html, /addEventListener\('paste'/);
  assert.match(html, /addEventListener\('drop'/);
  assert.match(html, /LADO_FOTO_IA = 1568/);
  assert.match(html, /urlIA\('\/imagen\/' \+ Number\(im\.id\)\)/);
  assert.match(html, /imagenes: fotos\.map/);
});
