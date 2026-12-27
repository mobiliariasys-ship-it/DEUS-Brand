'use strict';
// Para pagar basta el teléfono (pedido del dueño, 26-dic-2026): nombre, correo y dirección no frenan a nadie y se
// piden después de pagar. La página; la compra completa contra el servidor está en compra-solo-telefono.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HTML = leer('index.html');

function extraer(nombre) {
  const i = HTML.search(new RegExp('(async )?function ' + nombre + '\\('));
  assert.ok(i > 0, 'falta ' + nombre + '()');
  let prof = 0;
  for (let k = HTML.indexOf('{', HTML.indexOf(')', i)); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
}
// El checkout con lo justo: los campos, sus clases y los avisos.
function checkout(valores = {}) {
  const eventos = [], nodos = {};
  const nodo = (id, value = '') => ({ id, value, clases: new Set(), attrs: {}, style: {}, textContent: '',
    classList: { toggle: (c, si) => (si ? nodos[id].clases.add(c) : nodos[id].clases.delete(c)) },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    before(n) { nodos[n.id] = n; n.remove = () => { delete nodos[n.id]; }; }, focus() { eventos.push('foco:' + id); }, scrollIntoView() { eventos.push('baja:' + (this.id || id)); } });
  for (const id of ['co-fono', 'co-nombre', 'co-email', 'sh-region', 'sh-commune', 'sh-address', 'checkout-overlay']) nodos[id] = nodo(id, valores[id]);
  const ctx = vm.createContext({ msg: { style: {} }, eventos,
    window: { deusEvento: e => eventos.push(e), deusTienda: { pagar: () => eventos.push('tienda') } },
    document: { getElementById: id => nodos[id] || null, createElement: () => Object.assign(nodo('nuevo'), { scrollIntoView() { eventos.push('baja:aviso'); } }) } });
  vm.runInContext('var selectedShipping = null; async function calcularEnvio() { eventos.push("cotiza"); selectedShipping = { price: 0 }; }\n' +
    ['telefonoUsable', 'avisoTelefono', 'irAlTelefono', 'formularioCorto', 'yaPusoDireccion', 'verTodosLosDatos', 'validarCheckout', 'direccionActual', 'direccionCompleta', 'asegurarEnvio', 'errorDeCorreo'].map(extraer).join('\n'), ctx);
  return { eventos, nodos, corre: js => vm.runInContext(js, ctx) };
}

test('sin teléfono no paga: lo dice sobre el campo y lo lleva ahí', () => {
  const c = checkout();
  assert.strictEqual(c.corre('validarCheckout(msg)'), false);
  assert.deepStrictEqual(c.eventos, ['co:4falta', 'foco:co-fono', 'baja:aviso']);
  assert.strictEqual(c.nodos['co-falta'].textContent, 'Escribe tu teléfono para poder pagar.');
  assert.ok(c.nodos['co-fono'].clases.has('falta') && c.nodos['co-fono'].attrs['aria-invalid']);
  c.nodos['co-fono'].value = '1234'; c.corre('validarCheckout(msg)');
  assert.strictEqual(c.nodos['co-falta'].textContent, 'Revisa tu teléfono: tiene que tener al menos 8 números.');
});

test('con el teléfono paga aunque falte todo lo demás o el correo esté mal escrito', async () => {
  for (const x of [{}, { 'co-email': 'persona@gmail.con' }, { 'co-nombre': 'Persona', 'sh-region': 'Maule' }]) {
    const c = checkout(Object.assign({ 'co-fono': '9 1234 5678' }, x));
    assert.strictEqual(c.corre('validarCheckout(msg)'), true);
    assert.deepStrictEqual(c.eventos, ['co:4pago', 'tienda']);
    assert.ok(!c.nodos['co-falta'] && !c.nodos['co-fono'].clases.size);
    assert.strictEqual(await c.corre('asegurarEnvio(msg)'), true, 'sin la dirección completa no espera ni frena');
    assert.ok(!c.eventos.includes('cotiza'));
  }
  const con = checkout({ 'co-fono': '912345678', 'sh-region': 'Maule', 'sh-commune': 'Talca', 'sh-address': 'Calle 1' });
  assert.strictEqual(await con.corre('asegurarEnvio(msg)'), true);
  assert.ok(con.eventos.includes('cotiza'), 'con la dirección, sigue cotizando');
});

test('si el servidor pide el teléfono o el correo, el campo queda a la vista', () => {
  const c = checkout();
  c.corre('formularioCorto(true)');
  assert.ok(c.nodos['checkout-overlay'].clases.has('corto') && c.nodos['co-fono'].attrs.enterkeyhint === 'done');
  assert.strictEqual(c.corre("errorDeCorreo({ campo: 'telefono' }, msg)"), true);
  assert.ok(c.nodos['co-falta']);
  c.nodos['co-email'].select = () => {};
  assert.strictEqual(c.corre("errorDeCorreo({ campo: 'email', error: 'x' }, msg)"), true);
  assert.ok(!c.nodos['checkout-overlay'].clases.has('corto'), 'el correo estaba escondido: se abre el formulario');
  assert.strictEqual(c.corre('errorDeCorreo({}, msg)'), false);
});

test('quien ya puso su dirección la ve siempre', () => {
  assert.strictEqual(checkout().corre('yaPusoDireccion()'), false);
  assert.strictEqual(checkout({ 'co-email': 'a@b.cl', 'co-fono': '912345678', 'co-nombre': 'x' }).corre('yaPusoDireccion()'), false, 'nombre y número están en los dos; el correo lo deja puesto la ruleta');
  for (const id of ['sh-region', 'sh-commune', 'sh-address']) assert.strictEqual(checkout({ [id]: 'x' }).corre('yaPusoDireccion()'), true, id);
  assert.match(HTML, /window\.deusTienda\.checkout\(!checkoutTapones && !checkoutSoloCorreas, yaPusoDireccion\(\)\) === 'b' : false;\n\s+formularioCorto\(corto\);/);
  assert.match(HTML, /if \(yaPusoDireccion\(\)\) formularioCorto\(false\);/, 'al seguir en Safari los datos llegan después de abrir');
});

test('nombre y número van primero, y son los dos que pide el corto (el dueño: «mejor el nombre y el número»)', () => {
  const i = HTML.indexOf('<span class="co-corto">Tus datos</span>'), form = HTML.slice(i, HTML.indexOf('id="shipping-results"', i));
  const campos = [...form.matchAll(/<input class="([^"]*)" id="([a-z-]+)"/g)].map(m => [m[2], /co-largo/.test(m[1])]);
  assert.deepStrictEqual(campos.slice(0, 4), [['co-nombre', false], ['co-fono', false], ['co-rut', true], ['co-email', true]]);
  assert.match(form, /<div class="field-label co-largo">Dirección de envío<\/div>\s*<div class="shipping-form co-largo">/);
  assert.match(form, /Para pagar bastan tu nombre y tu teléfono\./);
  assert.match(form, /Con esto ya puedes pagar\. Tu dirección, al terminar/);
  assert.match(HTML, /#checkout-overlay\.corto \.co-largo\{display:none!important;\}/);
  assert.ok(!/required/.test(form));
  // El código no se pierde: queda detrás de «Tengo código» y, si ya hay uno aplicado, se ve.
  assert.match(HTML, /onclick="verCodigoCheckout\(\)">Tengo código<\/button>/);
  assert.match(HTML, /#checkout-overlay\.corto\.con-codigo \.rlc,#checkout-overlay\.corto \.rlc\.ok\{display:block;\}/);
});

test('la clave del pedido no llega a los píxeles ni a los registros', () => {
  for (const f of ['success.html', 'pending.html']) {
    const s = leer(f), limpia = s.indexOf("q.delete('p'); q.delete('d');");
    assert.ok(limpia > 0 && limpia < s.indexOf('googletagmanager') && limpia < s.indexOf('fbevents.js'), f + ': sale de la dirección antes de cargar los píxeles');
    assert.match(s, /<script src="\/datos\.js" defer><\/script>/);
  }
  const d = leer('datos.html');
  assert.ok(!/googletagmanager|fbevents|tiktok/i.test(d), 'la página del link va sin píxeles');
  assert.match(d, /<meta name="referrer" content="no-referrer">/);
  assert.match(leer('services/datos-envio.js'), /\/datos\.html#p=/, 'la clave va después del «#»');
  assert.ok(!/console\.(log|error)\([^)]*claveDatos/.test(leer('services/datos-envio.js') + leer('routes/datos.js')));
});
