// Más señales para el píxel de Meta (pedido del dueño, 6-dic-2026). Revisa que
// lo nuevo esté y que lo que ya funcionaba siga igual.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const { limpiar } = require('../services/llevar-pedido');

test('el PageView sigue saliendo después del init, una sola vez al cargar', () => {
  const ini = HTML.indexOf("fbq('init', '2086346891978245', __deusMatch)");
  const pv = HTML.indexOf("fbq('track', 'PageView')");
  assert.ok(ini > 0 && pv > ini);
  assert.strictEqual(HTML.split("fbq('track', 'PageView')").length - 1, 1);
});

test('el clic del anuncio se guarda tal cual y solo se repone si falta la cookie', () => {
  assert.match(HTML, /window\.deusReponerFbc = function \(v\) \{\n  if \(!DEUS_FBC_OK\.test\(v \|\| ''\) \|\| window\.deusCookie\('_fbc'\)\) return false;/);
  assert.match(HTML, /domain=\.deusbrand\.cl/, 'mismo dominio que el píxel');
  assert.match(HTML, /fbc: cookieDeus\('_fbc'\) \|\| \(window\.deusFbcGuardado \? window\.deusFbcGuardado\(\) : ''\),/, 'el pago lleva el guardado si falta la cookie');
});

test('la ruleta manda Lead solo la primera vez, con event_id', () => {
  assert.match(HTML, /if \(!d\.yaGiro && window\.fbq\) \{[\s\S]{0,300}fbq\('track', 'Lead', \{ content_name: 'Ruleta' \}, \{ eventID: 'lead-'/);
});

test('el link «Abrir en Safari» lleva el clic del anuncio, solo con el formato de Meta', () => {
  const bueno = 'fb.1.1765000000000.IwAR_abc-123456789';
  assert.strictEqual(limpiar({ fbc: bueno }).fbc, bueno);
  for (const malo of ['', 'cualquier cosa', 'fb.1.123.x', '<script>', 'fb.1.1765000000000.a b c d e f g h']) assert.strictEqual(limpiar({ fbc: malo }).fbc, '', malo);
});
