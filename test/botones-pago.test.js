'use strict';
// Botones de pago del checkout rediseñados (pedido del dueño con imagen de
// referencia, 4-dic-2026): logo en un cuadro de 46×46, título y subtítulo a
// la izquierda y chevron; Webpay en blanco, Mercado Pago en su azul; la línea
// «Pago 100% seguro» y los logos de Visa y Mastercard. Al tocar: apretado,
// desactivado y «Abriendo …», sin cambiar la lógica de pago.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const bloque = HTML.slice(HTML.indexOf('<div class="pay-buttons">'), HTML.indexOf('<!-- ── CONFIG: URL del backend en Render ──'));

function funcion(nombre) {
  const i = HTML.search(new RegExp('(async )?function ' + nombre + '\\('));
  assert.ok(i >= 0, 'falta ' + nombre + '() en index.html');
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
}
const regla = sel => { const m = HTML.match(new RegExp(sel.replace(/[.#*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}')); assert.ok(m, 'falta la regla ' + sel); return m[1]; };

test('cada botón: logo en su cuadro, título y subtítulo, y el chevron', () => {
  const wp = bloque.slice(bloque.indexOf('id="wp-btn"'), bloque.indexOf('id="mp-btn"'));
  const mp = bloque.slice(bloque.indexOf('id="mp-btn"'), bloque.indexOf('</div>', bloque.indexOf('id="mp-btn"')));
  assert.match(wp, /onclick="iniciarPagoFlow\(\)"/, 'la misma lógica de pago');
  assert.match(mp, /onclick="iniciarPago\(\)"/);
  assert.match(wp, /<span class="pay-tit">Pagar con Webpay<\/span><small class="pay-sub">Débito, crédito o prepago · 3 cuotas<\/small>/);
  assert.match(mp, /<span class="pay-tit">Pagar con Mercado Pago<\/span><small class="pay-sub">Con tu cuenta, saldo o tarjetas<\/small>/);
  for (const b of [wp, mp]) {
    assert.ok(b.indexOf('pay-logo') < b.indexOf('pay-txt') && b.indexOf('pay-txt') < b.indexOf('pay-chev'), 'logo, texto y chevron, en ese orden');
  }
  assert.ok(!HTML.includes('Procesado por Flow'), 'sin «Procesado por Flow»');
  assert.match(wp, /img-40abd3c4\.webp/, 'el logo morado de Webpay');
  assert.match(mp, /img-2fe04405\.webp/, 'el logo blanco de Mercado Pago');
});

test('las medidas y los colores de la referencia', () => {
  const btn = regla('.btn-pay');
  assert.match(btn, /justify-content:flex-start/);
  assert.match(btn, /border-radius:16px/);
  assert.match(btn, /padding:13px 14px/);
  const logo = regla('.btn-pay .pay-logo');
  assert.match(logo, /width:46px;height:46px;border-radius:11px/);
  assert.match(regla('.btn-pay .pay-tit'), /font-size:16px;font-weight:700/);
  assert.match(regla('.btn-pay .pay-sub'), /font-size:12\.5px/);
  assert.match(regla('#wp-btn'), /background:#fff;color:#1f2228;box-shadow:0 8px 22px rgba\(0,0,0,\.4\)/);
  assert.match(regla('#wp-btn .pay-logo'), /background:#f3f0f7/);
  assert.match(regla('#mp-btn'), /background:linear-gradient\(#14aef0,#008fd0\);color:#fff;box-shadow:0 8px 22px rgba\(0,158,227,\.3\)/);
  assert.match(regla('#mp-btn .pay-logo'), /background:rgba\(255,255,255,\.18\)/);
  assert.match(HTML, /\.btn-pay:active:not\(:disabled\),\.btn-pay\.abriendo\{transform:scale\(\.98\);\}/, 'al tocar se aprieta');
  // Los botones ya no los pisa el re-teñido gris del checkout.
  assert.ok(!/\.checkout-modal \.btn-pay\{/.test(HTML));
});

test('la línea de seguridad y los logos de Visa y Mastercard', () => {
  assert.match(bloque, /<span><b>Pago 100% seguro<\/b><\/span>/);
  assert.ok(!/no guardamos tu tarjeta/i.test(HTML), "sin «no guardamos tu tarjeta» (al dueño no le gustó)");
  assert.match(bloque, /stroke="#6fbe89"/, 'el candado verde');
  assert.match(HTML, /\.secure-badges\{[^}]*color:#c9ccd3/, 'más claro que antes (#a6a8ae)');
  assert.ok(!HTML.includes('Aceptamos Visa · Mastercard · Redcompra'));
  const pills = bloque.match(/<span class="card-pill[^"]*"><svg[\s\S]*?<\/svg><\/span>/g) || [];
  assert.strictEqual(pills.length, 2, 'solo Visa y Mastercard');
  assert.match(pills[0], />VISA</);
  assert.match(pills[1], /fill="#eb001b"[\s\S]*fill="#f79e1b"/);
  assert.match(regla('.card-pill'), /height:22px;padding:0 7px;background:#fff/);
  assert.match(bloque, /class="pay-methods" role="img" aria-label="Aceptamos Visa y Mastercard"/);
});

test('al tocar: desactivado, «Abriendo …» y vuelve igual si falla, sin borrar el logo', () => {
  const tit = { textContent: 'Pagar con Webpay' };
  const clases = new Set();
  const btn = {
    dataset: {}, disabled: false, attrs: {},
    querySelector: s => (s === '.pay-tit' ? tit : null),
    classList: { toggle: (c, on) => (on ? clases.add(c) : clases.delete(c)) },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const ctx = vm.createContext({});
  vm.runInContext(funcion('botonAbriendo'), ctx);
  ctx.botonAbriendo(btn, true, 'Webpay');
  assert.strictEqual(tit.textContent, 'Abriendo Webpay…');
  assert.strictEqual(btn.disabled, true);
  assert.ok(clases.has('abriendo'));
  assert.strictEqual(btn.attrs['aria-busy'], 'true');
  ctx.botonAbriendo(btn, false);
  assert.strictEqual(tit.textContent, 'Pagar con Webpay');
  assert.strictEqual(btn.disabled, false);
  assert.ok(!clases.has('abriendo'));
  // Las funciones de pago ya no reemplazan el contenido del botón (eso borraba el logo).
  for (const f of ['iniciarPagoFlow', 'iniciarPago', 'iniciarPagoWebpay']) {
    const cuerpo = funcion(f);
    assert.ok(!/(wp|btn)\.textContent\s*=/.test(cuerpo), f + ' no toca el texto entero');
    assert.match(cuerpo, /botonAbriendo\((wp|btn), true, '(Webpay|Mercado Pago)'\)/, f);
  }
  // El freno al doble clic sigue siendo pagoEnCurso, antes de desactivar el botón.
  const flow = funcion('iniciarPagoFlow');
  assert.ok(flow.indexOf('if (pagoEnCurso) return;') < flow.indexOf("botonAbriendo(wp, true, 'Webpay')"));
  assert.match(flow, /if \(!await asegurarEnvio\(msg\)\) \{ pagoEnCurso = false; botonAbriendo\(wp, false\); return; \}/);
  assert.match(funcion('iniciarPago'), /if \(!await asegurarEnvio\(msg\)\) \{ pagoEnCurso = false; botonAbriendo\(btn, false\); return; \}/);
});

test('al volver con «atrás» desde la pasarela, los botones quedan como al principio', () => {
  const crear = titulo => {
    const tit = { textContent: titulo };
    const clases = new Set();
    return {
      tit, dataset: {}, disabled: false, attrs: {},
      querySelector: s => (s === '.pay-tit' ? tit : null),
      classList: { toggle: (c, on) => (on ? clases.add(c) : clases.delete(c)), contains: c => clases.has(c) },
      setAttribute(k, v) { this.attrs[k] = v; }
    };
  };
  const wp = crear('Pagar con Webpay');
  const mp = crear('Pagar con Mercado Pago');
  const msg = { textContent: 'Conectando con Webpay...', style: { display: 'block' } };
  const ids = { 'wp-btn': wp, 'mp-btn': mp, 'mp-msg': msg };
  const ctx = vm.createContext({ document: { getElementById: id => ids[id] || null } });
  vm.runInContext('var pagoEnCurso = true;\n' + funcion('botonAbriendo') + '\n' + funcion('restaurarBotonesPago'), ctx);
  ctx.botonAbriendo(wp, true, 'Webpay');

  // Carga normal (no viene del caché del historial): no toca nada.
  ctx.restaurarBotonesPago({ persisted: false });
  assert.strictEqual(wp.tit.textContent, 'Abriendo Webpay…');
  assert.strictEqual(vm.runInContext('pagoEnCurso', ctx), true);

  ctx.restaurarBotonesPago({ persisted: true });
  assert.strictEqual(wp.tit.textContent, 'Pagar con Webpay');
  assert.strictEqual(wp.disabled, false);
  assert.ok(!wp.classList.contains('abriendo'));
  assert.strictEqual(mp.tit.textContent, 'Pagar con Mercado Pago', 'el otro botón no se toca');
  assert.strictEqual(vm.runInContext('pagoEnCurso', ctx), false, 'se puede volver a intentar');
  assert.strictEqual(msg.style.display, 'none', 'se va el «Conectando con Webpay...»');
  assert.match(HTML, /window\.addEventListener\('pageshow', restaurarBotonesPago\);/);
});

test('en el navegador de Instagram, Facebook o TikTok, Mercado Pago va primero; en Safari y Chrome, Webpay', () => {
  // Pedido de la IA DEUS del 7-dic-2026, aprobado por el dueño el 23-dic-2026:
  // en esos navegadores se cae la mitad de los pagos con Webpay.
  const re = HTML.match(/const EN_APP = (\/[^\n]+\/i)\.test\(UA_PAGO\);/);
  assert.ok(re, 'falta EN_APP');
  const i = HTML.indexOf('        if (EN_APP) {\n          const wpBtn');
  assert.ok(i > 0, 'falta el cambio de orden');
  const bloqueOrden = HTML.slice(i, HTML.indexOf('\n        }\n', i) + 10);
  const orden = ua => {
    const padre = { hijos: [] };
    const wp = { id: 'wp-btn', parentNode: padre }, mp = { id: 'mp-btn', parentNode: padre };
    padre.hijos = [wp, mp];
    padre.insertBefore = (a, b) => { padre.hijos = padre.hijos.filter(x => x !== a); padre.hijos.splice(padre.hijos.indexOf(b), 0, a); };
    const ctx = vm.createContext({ document: { getElementById: id => ({ 'wp-btn': wp, 'mp-btn': mp })[id] || null }, UA_PAGO: ua });
    vm.runInContext('const EN_APP = ' + re[1] + '.test(UA_PAGO);\n' + bloqueOrden, ctx);
    return padre.hijos.map(x => x.id).join(' ');
  };
  assert.strictEqual(orden('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Instagram 300.0'), 'mp-btn wp-btn');
  assert.strictEqual(orden('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile [FB_IAB/FB4A;FBAV/440.0]'), 'mp-btn wp-btn');
  assert.strictEqual(orden('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile musical_ly_2023'), 'mp-btn wp-btn');
  assert.strictEqual(orden('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1'), 'wp-btn mp-btn');
  assert.strictEqual(orden('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36'), 'wp-btn mp-btn');
  // En el HTML Webpay sigue primero: el cambio es solo en esos navegadores.
  assert.ok(bloque.indexOf('id="wp-btn"') < bloque.indexOf('id="mp-btn"'));
});
