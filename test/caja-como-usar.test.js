'use strict';
// «Cómo usar la DEUS Band»: el paso 01 «Ábrela» es la caja que se abre al tocarla
// (opción 1 de 3, elegida por el dueño el 22-dic-2026). Estas pruebas cuidan que el
// video no se baje al cargar la página, que solo corra al tocarlo y que se mida.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const ini = SRC.indexOf('<section class="soft" id="simple">');
const fin = SRC.indexOf('<div class="soft-block" id="tecnologia">', ini);
const SEC = SRC.slice(ini, fin);

test('la sección tiene 3 pasos y el primero es la caja', () => {
  assert.ok(ini > 0 && fin > ini);
  assert.match(SEC, /Tres pasos y tu DEUS Band/);
  const nums = [...SEC.matchAll(/class="step-n">(\d\d)</g)].map((m) => m[1]);
  assert.deepStrictEqual(nums, ['01', '02', '03']);
  const primero = SEC.indexOf('<li class="step'), caja = SEC.indexOf('<li class="step step-caja">');
  assert.strictEqual(primero, caja, 'el paso de la caja va primero');
  assert.match(SEC, /<h3>Ábrela<\/h3>/);
});

test('el video no se baja al cargar y solo corre al tocarlo', () => {
  const vid = SEC.match(/<video[^>]*>/)[0];
  assert.match(vid, /preload="none"/);
  assert.match(vid, /muted/);
  assert.match(vid, /playsinline/);
  assert.doesNotMatch(vid, /autoplay/);
  assert.match(SEC, /<button class="caja-vid" id="caja-abre" type="button" aria-label="[^"]+"/);
  assert.match(SEC, /addEventListener\('click'/);
  assert.match(SEC, /IntersectionObserver/);
  assert.match(SEC, /deusEvento\('accion:caja-abierta'\)/);
  assert.match('accion:caja-abierta', /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/, 'pasa el filtro de eventos del servidor');
});

test('los archivos del video existen y son livianos', () => {
  for (const f of ['img/caja-abre.webm', 'img/caja-abre.mp4', 'img/caja-abre-inicio.webp']) {
    assert.ok(SEC.includes(f), f + ' está en la sección');
    const tam = fs.statSync(path.join(RAIZ, f)).size;
    assert.ok(tam > 1000 && tam < 600 * 1024, f + ' pesa ' + tam);
  }
});
