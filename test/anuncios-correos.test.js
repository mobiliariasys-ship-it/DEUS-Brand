'use strict';
// Qué anuncio junta más correos (el dueño, 27-dic-2026: «quiero identificar cuál anuncio absorbe más correos»).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RAIZ = path.join(__dirname, '..');
const ADMIN = fs.readFileSync(path.join(RAIZ, 'admin.html'), 'utf8');
const SERVER = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');

test('Meta: los correos de cada anuncio, sin contarlos dos veces, y cuánto costó cada uno', async () => {
  process.env.META_ADS_ACCESS_TOKEN = 'token-de-prueba'; process.env.META_AD_ACCOUNT_ID = 'act_prueba';
  const meta = require('../services/meta-ads'), orig = global.fetch;
  global.fetch = async url => {
    const u = new URL(String(url)), json = d => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => d });
    if (u.pathname.endsWith('/insights')) return json({ data: [
      { ad_id: '111', ad_name: 'Video', spend: '500000', actions: [{ action_type: 'lead', value: '100' }, { action_type: 'onsite_web_lead', value: '100' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '100' }, { action_type: 'landing_page_view', value: '1600' }] },
      { ad_id: '222', ad_name: 'Foto', spend: '80000', actions: [{ action_type: 'link_click', value: '90' }] }] });
    return json({ effective_status: 'ACTIVE', creative: { id: '90001', url_tags: 'utm_source={{site_source_name}}' } });
  };
  try {
    const [v, f] = await meta.anunciosConCreativo(7);
    assert.deepStrictEqual([v.correos, v.costoPorCorreo, v.visitas], [100, 5000, 1600]);
    assert.strictEqual(v.etiquetas, 'utm_source={{site_source_name}}');
    assert.deepStrictEqual([f.correos, f.costoPorCorreo, f.visitas], [0, null, 0]);
  } finally { global.fetch = orig; }
});

test('las rutas del panel piden su clave', () => {
  const r = SERVER.slice(SERVER.indexOf("app.get('/admin/ads/correos'"), SERVER.indexOf("app.get('/admin/ads/campaigns'"));
  assert.match(r, /app\.get\('\/admin\/ads\/correos', async \(req, res\) => \{\n  if \(!claveAdsOk\(req, res\)\) return;/);
  assert.match(r, /app\.get\('\/admin\/ads\/imagen\/:id', \(req, res\) => \{ if \(claveAdsOk\(req, res\)\) servirImagenCreativo\(req, res\); \}\);/);
  assert.match(SERVER, /metricas\/creativos\/:id\/imagen', \(req, res\) => \{ if \(claveMetricasOk\(req, res\)\) servirImagenCreativo/);
});

function pintar(anuncios) {
  const els = {}, el = id => (els[id] = els[id] || { id, innerHTML: '', textContent: '', style: {} });
  const ctx = vm.createContext({ document: { getElementById: el, querySelectorAll: () => [] }, BASE: '', clave: 'k y', Intl, encodeURIComponent, Math, Number, String });
  const fn = n => { const i = ADMIN.indexOf('  function ' + n + '('); return ADMIN.slice(i, ADMIN.indexOf('\n', i) + 1); };
  const i = ADMIN.indexOf('  function pintarAnunciosCorreos(d){');
  vm.runInContext(fn('num0') + fn('esc') + ADMIN.slice(i, ADMIN.indexOf('\n  }\n', i) + 5), ctx);
  ctx.d = { dias: 7, anuncios }; vm.runInContext('pintarAnunciosCorreos(d)', ctx);
  return els;
}
test('panel: del que más junta al que menos, y el más barato solo si ya juntó varios', () => {
  const base = { creativo: '90001', compras: 1, costoPorCompra: 50000, estado: 'ACTIVE' };
  const e = pintar([
    { ...base, nombre: 'Caro', gasto: 500000, visitas: 1600, correos: 150, costoPorCorreo: 3333 },
    { ...base, nombre: 'Suerte', gasto: 500, visitas: 3, correos: 1, costoPorCorreo: 500 },
    { ...base, nombre: '<b>Ganador</b>', gasto: 200000, visitas: 1000, correos: 200, costoPorCorreo: 1000, estado: 'PAUSED' },
    { ...base, nombre: 'Nada', gasto: 9000, visitas: 20, correos: 0, costoPorCorreo: null, compras: 0, costoPorCompra: null, creativo: null }]);
  const h = e['ru-anun-l'].innerHTML;
  assert.ok(h.indexOf('Ganador') < h.indexOf('Caro') && h.indexOf('Caro') < h.indexOf('Suerte') && h.indexOf('Suerte') < h.indexOf('Nada'));
  assert.ok(h.includes('&lt;b&gt;Ganador') && !h.includes('<b><b>'));
  assert.strictEqual((h.match(/el más barato/g) || []).length, 1);
  assert.ok(h.slice(0, h.indexOf('Caro')).includes('el más barato') && h.slice(0, h.indexOf('Caro')).includes('🥇 el que más junta'));
  assert.ok(h.includes('$1.000 por correo · Deja su correo 1 de cada 5 que entran · 1 compra a $50.000 cada una · gastó $200.000 · ya no corre'));
  assert.ok(h.includes('/admin/ads/imagen/90001?clave=k%20y'));
  assert.strictEqual(e['ru-anun-nota'].textContent, '351 correos');
  assert.strictEqual(pintar([])['ru-anun-empty'].style.display, 'block');
});
