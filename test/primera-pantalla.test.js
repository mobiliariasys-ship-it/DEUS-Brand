'use strict';
// La primera pantalla del celular (el dueño, 27-dic-2026: «déjala como oficial, no la dejes como prueba»):
// el precio y «Comprar ahora» se ven sin bajar, dice qué hace la banda y el chat no tapa las reseñas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('la barra con el precio y «Comprar ahora» va antes de <main>: sale con la foto', () => {
  const barra = HTML.indexOf('<div class="sticky-buy" id="stickyBuy">');
  assert.ok(barra > 0 && barra < HTML.indexOf('\n<main>\n'));
  assert.strictEqual(HTML.split('id="stickyBuy"').length, 2, 'una sola barra');
  const html = HTML.slice(barra, HTML.indexOf('\n<main>\n'));
  assert.match(html, /<b>\$68\.990<\/b>/);
  assert.match(html, /onclick="abrirCheckout\(\)">Comprar ahora<\/button>/);
});

function correr({ celular, scrollY }) {
  const i = HTML.indexOf("var bar=document.getElementById('stickyBuy')");
  const js = HTML.slice(HTML.lastIndexOf('(function(){', i), HTML.indexOf('</script>', i));
  const clases = () => { const s = new Set(); return { s, classList: { toggle: (c, si) => (si ? s.add(c) : s.delete(c)) } }; };
  const bar = clases(), body = clases(), oyentes = {};
  const window = { scrollY, matchMedia: () => ({ matches: celular }), addEventListener: (e, f) => { oyentes[e] = f; } };
  new Function('window', 'document', js)(window, { getElementById: () => bar, body });
  return { window, oyentes, ve: () => bar.s.has('show') && body.s.has('sb-on') };
}
test('en el celular se ve desde que entra; en el computador, al bajar', () => {
  assert.strictEqual(correr({ celular: true, scrollY: 0 }).ve(), true);
  const pc = correr({ celular: false, scrollY: 0 });
  assert.strictEqual(pc.ve(), false);
  pc.window.scrollY = 700; pc.oyentes.scroll();
  assert.strictEqual(pc.ve(), true);
});

test('quien ya giró con su correo ve «IA DEUS» escrito, sin tapar «reseñas ›» (el dueño, 2-ene-2027)', () => {
  // «que ponga IA DEUS cuando ya pongan su correo y giren la ruleta, ya que ahí no sale la ruleta de abajo»
  const css = HTML.slice(HTML.indexOf('@media(max-width:600px){.chat-fab{width:50px'));
  assert.ok(css.slice(0, css.indexOf('}}') + 2).endsWith('html.chat-txt .chat-fab{width:auto;padding:0 17px 0 13px;gap:8px;border-radius:25px;}html.chat-txt .chat-fab span{display:inline;}}'));
  assert.ok(HTML.includes("raiz.classList.toggle('chat-txt', e.estado === 'giro' && !chatTaparia());"), 'solo con el giro hecho con su correo, cuando ya no sale el aviso de abajo');
  const f = HTML.slice(HTML.indexOf('  function chatTaparia() {'), HTML.indexOf('  function pintarAbajo() {'));
  assert.ok(f.includes(".proof-count, .proof-arrow") && f.includes('a.right - 126'), 'en la primera pantalla de un Android chico sigue en círculo');
});

test('dice qué hace la banda y el chat es un círculo que se sigue anunciando', () => {
  assert.ok(HTML.includes('<div class="hero-tag">Mide tu sueño, pulso y recuperación</div>'));
  assert.match(HTML, /@media\(max-width:600px\)\{\.chat-fab\{width:50px;height:50px;[^}]*border-radius:50%;\}/);
  assert.match(HTML, /id="chat-fab"[^>]*aria-label="IA DEUS: abrir el asistente de ayuda"/);
});
