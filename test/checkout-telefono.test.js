'use strict';
// Para pagar basta cómo contactarlo, un teléfono o un correo (pedido del dueño, 26-dic-2026): lo demás no frena a
// nadie y se pide después de pagar. La página; la compra completa contra el servidor está en
// compra-solo-telefono.test.js.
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
    classList: { toggle: (c, si) => (si ? nodos[id].clases.add(c) : nodos[id].clases.delete(c)), add: c => nodos[id].clases.add(c), remove: c => nodos[id].clases.delete(c), contains: c => nodos[id].clases.has(c) },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    closest: () => null, before(n) { nodos[n.id] = n; n.remove = () => { delete nodos[n.id]; }; }, focus() { eventos.push('foco:' + id); }, scrollIntoView() { eventos.push('baja:' + (this.id || id)); } });
  for (const id of ['co-fono', 'co-nombre', 'co-email', 'sh-region', 'sh-commune', 'sh-address', 'co-rut', 'co-dir', 'checkout-overlay']) nodos[id] = nodo(id, valores[id]);
  const ctx = vm.createContext({ msg: { style: {} }, eventos,
    window: { deusEvento: e => eventos.push(e), deusTienda: { pagar: () => eventos.push('tienda') } },
    document: { getElementById: id => nodos[id] || null, createElement: () => Object.assign(nodo('nuevo'), { scrollIntoView() { eventos.push('baja:aviso'); } }) } });
  vm.runInContext('var selectedShipping = null; async function calcularEnvio() { eventos.push("cotiza"); selectedShipping = { price: 0 }; }\n' +
    HTML.match(/const TLD_IMPOSIBLES = \[[^\]]*\];/)[0] + '\n' +
    ['marcarListas', 'normalizarEmail', 'tldImposible', 'telefonoUsable', 'correoUsable', 'campoContacto', 'contactoListo', 'avisoContacto', 'irAlContacto', 'formularioCorto', 'yaPusoDireccion', 'verLoYaEscrito', 'verTodosLosDatos', 'validarCheckout', 'direccionActual', 'direccionCompleta', 'asegurarEnvio', 'errorDeCorreo'].map(extraer).join('\n'), ctx);
  return { eventos, nodos, corre: js => vm.runInContext(js, ctx) };
}

test('sin cómo contactarlo no paga: lo dice sobre el campo de su versión y lo lleva ahí', () => {
  const c = checkout();
  assert.strictEqual(c.corre('validarCheckout(msg)'), false);
  assert.deepStrictEqual(c.eventos, ['co:4falta', 'foco:co-fono', 'baja:aviso']);
  assert.strictEqual(c.nodos['co-falta'].textContent, 'Escribe tu teléfono para poder pagar.');
  assert.ok(c.nodos['co-fono'].clases.has('falta') && c.nodos['co-fono'].attrs['aria-invalid']);
  c.nodos['co-fono'].value = '1234'; c.corre('validarCheckout(msg)');
  assert.strictEqual(c.nodos['co-falta'].textContent, 'Revisa tu teléfono: tiene que tener al menos 8 números.');
  // La versión con nombre y correo.
  const m = checkout({ 'co-nombre': 'Persona' });
  m.corre('formularioCorto(true, true)');
  assert.strictEqual(m.corre('validarCheckout(msg)'), false);
  assert.deepStrictEqual(m.eventos, ['co:4falta', 'foco:co-email', 'baja:aviso']);
  assert.strictEqual(m.nodos['co-falta'].textContent, 'Escribe tu correo para poder pagar.');
  assert.ok(m.nodos['co-email'].clases.has('falta') && !m.nodos['co-fono'].clases.has('falta'));
  m.nodos['co-email'].value = 'persona@gmail.con'; m.corre('validarCheckout(msg)');
  assert.strictEqual(m.nodos['co-falta'].textContent, 'Revisa tu correo: ¿está bien escrita la terminación (.com)?');
  m.nodos['co-email'].value = 'persona@gmail.com';
  assert.strictEqual(m.corre('validarCheckout(msg)'), true);
  assert.ok(!m.nodos['co-falta'] && !m.nodos['co-email'].clases.has('falta'));
});

test('con el teléfono o el correo paga, aunque falte todo lo demás', async () => {
  for (const x of [{}, { 'co-email': 'persona@gmail.con' }, { 'co-nombre': 'Persona', 'sh-region': 'Maule' }]) for (const forma of ['false', 'true', 'true, true']) {
    const c = checkout(Object.assign({ 'co-fono': '9 1234 5678' }, x));
    c.corre(`formularioCorto(${forma})`);
    assert.strictEqual(c.corre('validarCheckout(msg)'), true);
    assert.deepStrictEqual(c.eventos, ['co:4pago', 'tienda']);
    assert.ok(!c.nodos['co-falta'] && !c.nodos['co-fono'].clases.size);
    assert.strictEqual(await c.corre('asegurarEnvio(msg)'), true, 'sin la dirección completa no espera ni frena');
    assert.ok(!c.eventos.includes('cotiza'));
  }
  // Solo el correo: vale donde está a la vista. En la versión del teléfono, el que dejó puesto la ruleta no se ve.
  const solo = f => { const c = checkout({ 'co-email': ' Persona@Gmail.com ' }); c.corre(`formularioCorto(${f})`); return c.corre('validarCheckout(msg)'); };
  assert.deepStrictEqual(['false', 'true, true', 'true'].map(solo), [true, true, false]);
  const con = checkout({ 'co-fono': '912345678', 'sh-region': 'Maule', 'sh-commune': 'Talca', 'sh-address': 'Calle 1' });
  assert.strictEqual(await con.corre('asegurarEnvio(msg)'), true);
  assert.ok(con.eventos.includes('cotiza'), 'con la dirección, sigue cotizando');
  assert.match(HTML, /\['co-fono', 'co-email'\]\.forEach\(id => document\.getElementById\(id\)\.addEventListener\('input', \(\) => \{\s+if \(document\.getElementById\('co-falta'\) && contactoListo\(\)\) avisoContacto\(false\);/, 'el aviso se va solo al corregirlo');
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
  // En la versión con correo ya está a la vista: no se abre nada más.
  const m = checkout(); m.corre('formularioCorto(true, true)'); m.nodos['co-email'].select = () => {};
  m.corre("errorDeCorreo({ campo: 'email', error: 'x' }, msg)");
  assert.ok(m.nodos['checkout-overlay'].clases.has('corto'));
  // «Ponerla ahora» deja todo a la vista, también el teléfono que esa versión escondía.
  m.corre('verTodosLosDatos()');
  assert.strictEqual(m.nodos['checkout-overlay'].clases.size, 0);
});

test('quien ya puso su dirección la ve siempre', () => {
  assert.strictEqual(checkout().corre('yaPusoDireccion()'), false);
  assert.strictEqual(checkout({ 'co-email': 'a@b.cl', 'co-fono': '912345678', 'co-nombre': 'x' }).corre('yaPusoDireccion()'), false, 'nombre, número y correo no son la dirección; el correo lo deja puesto la ruleta');
  for (const id of ['sh-region', 'sh-commune', 'sh-address']) assert.strictEqual(checkout({ [id]: 'x' }).corre('yaPusoDireccion()'), true, id);
  assert.match(HTML, /const parte = window\.deusTienda \? window\.deusTienda\.checkout\(!checkoutTapones && !checkoutSoloCorreas, yaPusoDireccion\(\)\) : 'a';\n\s+const corto = parte !== 'a';\n\s+formularioCorto\(corto, parte === 'c'\);/);
  // Al seguir en Safari los datos llegan después de abrir, y allá le puede tocar otra versión: no se le pide otro dato.
  const sigue = (v, forma) => { const c = checkout(v); c.corre(`formularioCorto(${forma}); verLoYaEscrito()`); return [...c.nodos['checkout-overlay'].clases].join(' ') + '|' + c.corre('validarCheckout(msg)'); };
  assert.strictEqual(sigue({ 'co-email': 'persona@gmail.com' }, 'true'), 'corto con-correo|true', 'escribió su correo y le tocó la del teléfono: ve su correo y paga');
  assert.strictEqual(sigue({ 'co-fono': '912345678' }, 'true'), 'corto|true');
  assert.strictEqual(sigue({ 'co-fono': '912345678', 'sh-region': 'Maule' }, 'true'), '|true', 'si puso su dirección, la ve');
  assert.strictEqual(sigue({}, 'true'), 'corto|false');
  assert.match(HTML, /verLoYaEscrito\(\);\n\s+if \(d\.codigoPremio && !premioRuleta/);
});

test('solo las casillas, con el nombre adentro y sin títulos; cada corto pide el nombre y una forma de contactarlo', () => {
  const i = HTML.indexOf('<div class="shipping-form">'), form = HTML.slice(i, HTML.indexOf('id="shipping-results"', i));
  // El nombre va DESPUÉS de la casilla y se pinta adentro: al escribir sube, y no se pierde qué dato era (el dueño,
  // 27-dic-2026: «no le pongas arriba nombre y apellido, ponelo adentro de los rectángulos»).
  const casillas = [...form.matchAll(/<div class="co-c([^"]*)"(?: id="co-dir")?>\s*<(?:input|select) class="shipping-input" id="([a-z-]+)".*\n\s*<label for="([a-z-]+)">(.*?)<\/label>/g)].map(m => [m[2], m[1].trim(), m[4], m[2] === m[3]]);
  assert.deepStrictEqual(casillas, [
    ['co-nombre', '', 'Nombre y apellido', true], ['co-fono', 'co-tel', 'Teléfono, para coordinar tu envío', true], ['co-email', 'co-mail', 'Correo, para tu N° de seguimiento', true],
    ['sh-region', 'co-medio co-largo', 'Región', true], ['sh-commune', 'co-medio co-largo', 'Comuna', true], ['sh-address', 'co-largo', 'Calle, número y depto', true], ['co-rut', 'co-largo co-rut', 'RUT (opcional)', true]]);
  // Sin «placeholder» el nombre no sabría cuándo subir.
  for (const id of ['co-nombre', 'co-fono', 'co-email', 'sh-address', 'co-rut']) assert.match(form, new RegExp('id="' + id + '"[^>]* placeholder="[^"]+"'), id);
  assert.match(HTML, /\.co-c input\.shipping-input:focus\+label,\.co-c input\.shipping-input:not\(:placeholder-shown\)\+label,\.co-c select\.lleno\+label\{top:7px;/);
  assert.ok(!/Tus datos|Dirección de envío|¿Dónde recibes/.test(form), 'los títulos los sacó el dueño');
  // En los cortos, una línea dice cuándo se pide la dirección.
  assert.match(form, /<div class="co-despues"><span>Tu dirección, después de pagar<\/span><button type="button" class="co-ahora" onclick="verTodosLosDatos\(\)">Ponerla ahora<\/button><\/div>/);
  // Qué se esconde: en el del teléfono, el correo; en el del correo, el teléfono; en los dos, la dirección y el RUT.
  assert.match(HTML, /#checkout-overlay\.corto \.co-largo,#checkout-overlay\.corto:not\(\.con-correo\) \.co-mail,#checkout-overlay\.con-correo \.co-tel\{display:none!important;\}/);
  // Lo apretado es para la banda, en las tres versiones: la prueba compara cuántos datos pedir y nada más.
  assert.match(HTML, /overlay\.classList\.toggle\('con-banda', !checkoutTapones && !checkoutSoloCorreas\);/);
  assert.ok(!/required/.test(form));
  // El código no se pierde: queda detrás de «Tengo código» y, si ya hay uno aplicado, se ve.
  assert.match(HTML, /onclick="verCodigoCheckout\(\)">Tengo código<\/button>/);
  assert.match(HTML, /#checkout-overlay\.con-banda\.con-codigo \.rlc,#checkout-overlay\.con-banda \.rlc\.ok\{display:block;\}/);
});

test('región y comuna en listas: las comunas de su región, y lo que ya se sabía queda elegido', () => {
  const lista = () => { const l = { tagName: 'SELECT', sube: false, classList: { toggle(c, si) { l.sube = c === 'lleno' && si; } }, options: [{ value: '' }], v: '', disabled: false, add(o) { this.options.push(o); }, set length(n) { this.options = this.options.slice(0, n); }, set value(x) { this.v = this.options.some(o => o.value === x) ? x : ''; }, get value() { return this.v; } }; return l; };
  const nodos = { 'sh-region': lista(), 'sh-commune': lista(), 'sh-address': { tagName: 'INPUT', value: '' }, 'co-rut': { tagName: 'INPUT', value: '' }, 'checkout-overlay': { classList: { toggle(c, si) { this[c] = si; } } } };
  const ctx = vm.createContext({ document: { getElementById: id => nodos[id] || null }, Option: function (t, v) { this.value = v; }, Array, Object });
  const chile = HTML.slice(HTML.indexOf('const CHILE = {'), HTML.indexOf('};', HTML.indexOf('const CHILE = {')) + 2);
  vm.runInContext(chile + HTML.match(/const norm = s => .*;/)[0] + ['ponerOpciones', 'pintarComunas', 'marcarListas', 'ponerCampo'].map(extraer).join('\n') + ";ponerOpciones(document.getElementById('sh-region'), Object.keys(CHILE)); pintarComunas();", ctx);
  const corre = js => vm.runInContext(js, ctx);
  assert.strictEqual(nodos['sh-region'].options.length, 17, '16 regiones y «Elige…»');
  assert.strictEqual(nodos['sh-commune'].disabled, true, 'sin región no hay comunas que elegir');
  // El borrador de antes se escribía a mano: sin tildes o en minúsculas igual calza.
  assert.deepStrictEqual([corre("ponerCampo('sh-region', 'metropolitana')"), corre("ponerCampo('sh-commune', 'nunoa ')"), corre("ponerCampo('sh-address', 'Calle 1')")], [true, true, true]);
  assert.deepStrictEqual([nodos['sh-region'].value, nodos['sh-commune'].value, nodos['sh-commune'].disabled, nodos['sh-commune'].options.length], ['Metropolitana', 'Ñuñoa', false, 53]);
  assert.deepStrictEqual([nodos['sh-region'].sube, nodos['sh-commune'].sube], [true, true], 'con algo elegido, el nombre de la lista sube');
  assert.strictEqual(nodos['checkout-overlay'].classList['con-rut'], true, 'con su calle puesta aparece el RUT, que es opcional');
  assert.strictEqual(corre("ponerCampo('sh-region', 'Maule')"), false, 'lo que ya eligió no se cambia');
  // Al cambiar de región, la comuna se elige de nuevo; una que no existe queda para elegir.
  nodos['sh-region'].value = 'Maule'; corre('pintarComunas()');
  assert.deepStrictEqual([nodos['sh-commune'].value, nodos['sh-commune'].sube], ['', false]);
  assert.strictEqual(corre("ponerCampo('sh-commune', 'Ñuñoa')"), false);
  // Las mismas regiones y comunas que revisa el servidor.
  assert.deepStrictEqual(JSON.parse(corre('JSON.stringify(CHILE)')), JSON.parse(JSON.stringify(require('../services/comunas-chile').CHILE)));
  assert.match(HTML, /getElementById\('sh-commune'\)\.addEventListener\('change', \(\) => \{ marcarListas\(\); if \(document\.getElementById\('sh-commune'\)\.value\) calcularEnvio\(\); \}\);/);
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
