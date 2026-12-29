'use strict';
// Región y comuna se escriben a mano o se eligen (pedido del dueño, 29-dic-2026: «dar la opción de poder escribir en
// comuna o región sin seleccionar»). El servidor las deja con su nombre oficial (services/lugar.js); en la página,
// deusLugar da las sugerencias, la flecha con la lista completa y pone la región sola.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const lugar = require('../services/lugar');
const { CHILE } = require('../services/comunas-chile');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const dir = (region, commune) => { const d = lugar.direccion({ region, commune, address: 'Calle 1' }); assert.strictEqual(d.address, 'Calle 1'); return [d.region, d.commune]; };

test('servidor: la región, como la escriba', () => {
  const casos = {
    Metropolitana: ['rm', 'R.M.', 'Región Metropolitana de Santiago', 'Santiago', 'stgo', 'XIII', '13', 'metro'],
    'Valparaíso': ['valparaiso', 'V región', '5ta región', 'quinta', 'valpo', 'Región de Valparaíso'],
    'Biobío': ['bio bio', 'Bío-Bío', 'octava region', 'VIII', '8va', 'VIII Región del Biobío'],
    "O'Higgins": ['ohiggins', 'O’Higgins', 'VI', "Libertador Gral. Bernardo O'Higgins"],
    'La Araucanía': ['araucania', 'IX región', 'Región de la Araucanía'],
    'Los Lagos': ['X', 'lagos', 'Región de Los Lagos'], 'Aysén': ['aisen', 'XI'], 'Magallanes': ['Magallanes y de la Antártica Chilena'], 'Arica y Parinacota': ['arica'],
    '': ['los', 'zona sur', '', null, 99]
  };
  for (const r in casos) for (const t of casos[r]) assert.strictEqual(lugar.region(t), r, String(t));
});

test('servidor: la comuna queda con su nombre oficial, y con ella basta para saber la región', () => {
  const casos = [
    [['Metropolitana', 'NUNOA'], ['Metropolitana', 'Ñuñoa']], [['', 'providencia'], ['Metropolitana', 'Providencia']], [['', 'Pto Montt'], ['Los Lagos', 'Puerto Montt']],
    [['', 'con con'], ['Valparaíso', 'Concón']], [['', 'coihaique'], ['Aysén', 'Coyhaique']], [['', 'Puerto Natales'], ['Magallanes', 'Natales']], [['', 'talca'], ['Maule', 'Talca']],
    // Así llegaban cuando se escribía a mano, antes del 27-dic-2026.
    [['Metropolitana', 'Santiago,  Vitacura'], ['Metropolitana', 'Vitacura']], [['', 'Viña del Mar, Valparaíso'], ['Valparaíso', 'Viña del Mar']], [['Metropolitana', 'calera de tango'], ['Metropolitana', 'Calera de Tango']],
    // La escribió en la casilla de la región.
    [['viña del mar', ''], ['Valparaíso', 'Viña del Mar']],
    // Las que pueden ser varias no se adivinan; con la región, sí.
    [['', 'San Pedro'], ['', 'San Pedro']], [['bio bio', 'San Pedro'], ['Biobío', 'San Pedro de la Paz']], [['rm', 'San Pedro'], ['Metropolitana', 'San Pedro']],
    [['', 'florida'], ['', 'florida']], [['rm', 'florida'], ['Metropolitana', 'La Florida']], [['', 'La Florida'], ['Metropolitana', 'La Florida']],
    // Lo que no se reconoce queda como lo escribió, y la región que puso no se le cambia.
    [['Metropolitana', 'Chicureo'], ['Metropolitana', 'Chicureo']], [['Valparaíso', 'Placilla'], ['Valparaíso', 'Placilla']], [['', 'Concepción / Talcahuano'], ['', 'Concepción / Talcahuano']], [['', ''], ['', '']]
  ];
  for (const [[r, c], bien] of casos) assert.deepStrictEqual(dir(r, c), bien, r + ' | ' + c);
  for (const r in CHILE) for (const c of CHILE[r]) {
    for (const t of [c, c.toUpperCase(), c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()]) assert.deepStrictEqual(dir(r, t), [r, c]);
    if (!['San Pedro', 'Florida'].includes(c)) assert.deepStrictEqual(dir('', c), [r, c]);
  }
  assert.strictEqual(lugar.direccion(undefined), undefined);
  assert.deepStrictEqual(lugar.direccion({ region: ' <b>rm ', commune: 'x'.repeat(300), otra: 1 }).otra, 1);
  assert.strictEqual(lugar.direccion({ commune: 'x'.repeat(300) }).commune.length, 90);
});

test('todos los que reciben una dirección la pasan por ahí', () => {
  for (const f of ['server.js', 'routes/flow.js', 'routes/transbank.js']) {
    const s = leer(f);
    assert.ok(s.includes('const shippingAddress = lugar_.direccion(req.body.shippingAddress);'), f);
    assert.ok(!/shippingAddress[^=\n]*\} = req\.body/.test(s), f + ': no la toma cruda');
  }
  assert.match(leer('routes/shipping.js'), /lugar_\.direccion\(\{ region: req\.body\.region/);
  assert.match(leer('services/datos-envio.js'), /lugar_\.direccion\(\{ region: b\.region, commune: b\.comuna \}\)/);
});

// ── La casilla de la página ──
const texto = f => { const s = leer(f), i = s.indexOf('// ── Región y comuna: se escriben o se eligen'), j = s.indexOf('return { ordenar: ordenar };', i); assert.ok(i > 0 && j > i, f); return s.slice(s.lastIndexOf('\n', i) + 1, s.indexOf('}', j + 28) + 1); };
test('el checkout y la página de después de pagar usan el mismo texto', () => {
  const sin = f => texto(f).split('\n').map(l => l.trim()).join('\n');
  assert.strictEqual(sin('datos.js'), sin('index.html'));
});

// Lo justo de una página para usarla: etiquetas, valores, avisos y foco.
function pagina(v = {}) {
  const doc = { activeElement: null, avisos: {}, addEventListener(t, f) { (this.avisos[t] = this.avisos[t] || []).push(f); }, createElement: t => new Nodo(t), scrollingElement: { scrollTop: 0 } };
  class Nodo {
    constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.avisos = {}; this.parentNode = null; this.hidden = false; this._v = ''; this._t = ''; }
    appendChild(x) { this.children.push(x); x.parentNode = this; return x; }
    removeChild(x) { this.children.splice(this.children.indexOf(x), 1); return x; }
    get lastChild() { return this.children[this.children.length - 1]; }
    get options() { return this.children.flatMap(x => (x.tag === 'option' ? [x] : x.children)); }
    get selectedIndex() { return this.options.findIndex(o => o.value === this._v); }
    set selectedIndex(i) { this._v = this.options[i].value; }
    get value() { return this._v; } set value(x) { this._v = String(x); }
    get textContent() { return [this._t, ...this.children.map(x => x.textContent)].filter(Boolean).join(' · '); } set textContent(x) { this._t = x; this.children = []; }
    setAttribute(k, x) { this.attrs[k] = x; } removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.avisos[t] = this.avisos[t] || []).push(f); }
    dispatchEvent(e) { (this.avisos[e.type] || []).forEach(f => f(e)); }
    getBoundingClientRect() { return { bottom: 300 }; } closest() { return null; }
    contains(x) { return x === this || this.children.some(c => c.contains && c.contains(x)); }
    focus() { const a = doc.activeElement; if (a && a !== this) a.salir(); doc.activeElement = this; }
    salir() { if (this._antes !== undefined && this._antes !== this._v) this.dispatchEvent({ type: 'change' }); this._antes = undefined; doc.activeElement = null; this.dispatchEvent({ type: 'blur' }); }
    click() { this.dispatchEvent({ type: 'click' }); }
    escribe(t) { this.focus(); if (this._antes === undefined) this._antes = this._v; this._v = t; this.dispatchEvent({ type: 'input' }); return sug(this); }
    tecla(key) { let sigue = true; this.dispatchEvent({ type: 'keydown', key, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { sigue = false; } }); return sigue; }
  }
  const sug = e => (e.sug.hidden ? [] : e.sug.children.map(x => x.textContent));
  const ctx = vm.createContext({ document: doc, window: {}, Event: function (type) { this.type = type; }, Option: function (t, val) { const o = new Nodo('option'); o._t = t; o._v = val; return o; }, setTimeout: f => f(), CHILE });
  const [reg, com, calle] = ['region', 'comuna', 'calle'].map(id => { const c = new Nodo('div'), e = new Nodo('input'); e.id = id; c.appendChild(e); return e; });
  let avisos = 0;
  Object.assign(ctx, { reg, com, calle, avisar: () => avisos++ });
  const l = vm.runInContext(texto('index.html') + '\ndeusLugar(CHILE, reg, com, calle, avisar)', ctx);
  return { doc, reg, com, calle, sug, ordenar: () => l.ordenar(), avisos: () => avisos, v: () => [reg.value, com.value], elige: (e, x) => { e.lista.value = x; e.lista.dispatchEvent({ type: 'change' }); } };
}

test('al escribir salen hasta 4 sugerencias; al tocar una pasa a lo que falta', () => {
  const p = pagina();
  assert.deepStrictEqual(p.reg.escribe('va'), ['Valparaíso']);
  p.reg.sug.children[0].click();
  assert.deepStrictEqual([p.v(), p.doc.activeElement, p.sug(p.reg)], [['Valparaíso', ''], p.com, []]);
  assert.deepStrictEqual(p.com.escribe('vi'), ['Villa Alemana', 'Viña del Mar'], 'solo las de su región');
  p.com.sug.children[1].click();
  assert.deepStrictEqual([p.v(), p.doc.activeElement], [['Valparaíso', 'Viña del Mar'], p.calle]);
  assert.ok(p.avisos() >= 2, 'avisa: el checkout cotiza el envío');
  // Sin región, cada una dice de dónde es, y las de Santiago van primero.
  const q = pagina(), l = q.com.escribe('san');
  assert.strictEqual(l.length, 4); assert.ok(l.every(x => / · Metropolitana$/.test(x)), l.join());
  assert.deepStrictEqual(q.com.escribe('condes'), ['Las Condes · Metropolitana']);
});

test('sin tocar nada también vale: al salir queda el nombre oficial y la región se pone sola', () => {
  const p = pagina();
  p.com.escribe('nunoa'); p.calle.focus();
  assert.deepStrictEqual([p.v(), p.sug(p.com)], [['Metropolitana', 'Ñuñoa'], []], 'y las sugerencias se cierran');
  // La región que puso la comuna cambia con ella; la que puso la persona, no.
  p.com.escribe('viña'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['Valparaíso', 'Viña del Mar']);
  p.reg.escribe('bio bio'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['Biobío', ''], 'cambió de región: la comuna de la otra se elige de nuevo');
  p.com.escribe('San Pedro'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['Biobío', 'San Pedro de la Paz']);
  p.reg.escribe('BIOBIO'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['Biobío', 'San Pedro de la Paz'], 'la misma región no borra nada');
});

test('lo que no está en la lista queda como lo escribió, y no se adivina', () => {
  const p = pagina();
  p.reg.escribe('rm'); p.com.escribe('Chicureo'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['Metropolitana', 'Chicureo']);
  p.reg.escribe('mi región'); p.calle.focus();
  assert.deepStrictEqual(p.v(), ['mi región', 'Chicureo']);
  for (const [t, n] of [['San Pedro', 3], ['florida', 2]]) {
    const q = pagina();
    assert.strictEqual(q.com.escribe(t).length, n); q.calle.focus();
    assert.deepStrictEqual(q.v(), ['', t]);
  }
  // Una comuna de otra región se ofrece con su región, y tocarla la cambia. Escrita entera, la región que puso manda.
  const o = pagina(); o.reg.escribe('rm');
  assert.deepStrictEqual(o.com.escribe('viña'), ['Viña del Mar · Valparaíso']); o.calle.focus();
  assert.deepStrictEqual(o.v(), ['Metropolitana', 'viña']);
  o.com.escribe('viña'); o.com.sug.children[0].click();
  assert.deepStrictEqual(o.v(), ['Valparaíso', 'Viña del Mar']);
});

test('la flecha trae la lista completa: todas por región, o las de la suya', () => {
  const p = pagina();
  assert.deepStrictEqual([p.reg.lista.options.length, p.com.lista.options.length, p.com.lista.children.length], [17, 347, 17], 'con «Elige de la lista»');
  p.elige(p.com, 'Pucón');
  assert.deepStrictEqual([p.v(), p.com.lista.options.length], [['La Araucanía', 'Pucón'], CHILE['La Araucanía'].length + 1]);
  p.elige(p.reg, 'Metropolitana');
  assert.deepStrictEqual([p.v(), p.com.lista.options.length, p.com.lista.value], [['Metropolitana', ''], 53, '']);
  p.elige(p.com, 'Ñuñoa');
  assert.deepStrictEqual([p.v(), p.reg.lista.value, p.com.lista.value], [['Metropolitana', 'Ñuñoa'], 'Metropolitana', 'Ñuñoa']);
  assert.strictEqual(p.doc.activeElement, null, 'con la flecha no abre el teclado');
});

test('con el teclado del computador, y las sugerencias nunca quedan abiertas', () => {
  const p = pagina();
  p.reg.escribe('los'); assert.strictEqual(p.reg.tecla('Enter'), true, 'sin nada marcado, Enter pasa a la que sigue');
  p.reg.escribe('los'); p.reg.tecla('ArrowDown'); p.reg.tecla('ArrowDown'); p.reg.tecla('ArrowUp');
  assert.strictEqual(p.reg.tecla('Enter'), false);
  assert.deepStrictEqual(p.v(), ['Los Ríos', '']);
  p.com.escribe('val'); p.com.tecla('ArrowUp'); p.com.tecla('Enter');
  assert.deepStrictEqual(p.v(), ['Los Ríos', 'Valdivia']);
  p.com.escribe('la'); p.com.tecla('Escape'); assert.deepStrictEqual(p.sug(p.com), []);
  p.com.escribe('la'); assert.ok(p.sug(p.com).length); p.doc.avisos.pointerdown[0]({ target: p.calle }); assert.deepStrictEqual(p.sug(p.com), [], 'al tocar otra parte');
  p.com.escribe('la'); p.doc.avisos.pointerdown[0]({ target: p.com.sug.children[0] }); assert.ok(p.sug(p.com).length, 'tocar la sugerencia no la cierra antes de elegirla');
});

test('lo que ya se sabía (el borrador) queda en orden, sin abrir nada', () => {
  const p = pagina();
  p.reg.value = 'metropolitana'; p.com.value = 'nunoa '; p.ordenar();
  assert.deepStrictEqual([p.v(), p.sug(p.com), p.avisos()], [['Metropolitana', 'Ñuñoa'], [], 0]);
  const q = pagina(); q.com.value = 'talca'; q.ordenar();
  assert.deepStrictEqual(q.v(), ['Maule', 'Talca']);
  assert.match(leer('index.html'), /if \(!e \|\| e\.value \|\| typeof valor !== 'string' \|\| !valor\.trim\(\)\) return false;\s+e\.value = valor;\s+if \(id === 'sh-region' \|\| id === 'sh-commune'\) lugar\.ordenar\(\);/);
});
