'use strict';
// Si falta un dato al apretar pagar, el checkout dice cuáles, los marca y lleva al primero (26-dic-2026).
// Antes avisaba de a uno, en letra de 10 px, rojo oscuro sobre azul y debajo de los botones.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function extraer(nombre) {
  const i = HTML.indexOf('function ' + nombre + '(');
  assert.ok(i > 0, 'falta ' + nombre + '()');
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
}
const LLENO = { customerName: 'Prueba', customerEmail: 'demo@gmail.com', customerPhone: '912345678' };
const CASA = { region: 'Metropolitana', commune: 'Ñuñoa', address: 'Calle 1' };
function faltan(datos, casa) {
  const ctx = vm.createContext({
    datosPedido: () => Object.assign({}, LLENO, datos), direccionActual: () => Object.assign({}, CASA, casa),
    tldImposible: e => /\.con$/.test(e), sugerenciaEmail: e => (e.includes('gmail') ? e.replace('.con', '.com') : null),
  });
  vm.runInContext([extraer('telefonoUsable'), extraer('datosQueFaltan'), extraer('textoFalta')].join('\n'), ctx);
  return JSON.parse(vm.runInContext('JSON.stringify((f => ({ ids: f.map(x => x.id), dice: f.length ? textoFalta(f) : "" }))(datosQueFaltan()))', ctx));
}

test('con todo lleno no falta nada; el RUT es opcional', () => {
  assert.deepStrictEqual(faltan({}, {}), { ids: [], dice: '' });
});

test('dice de una vez todo lo que falta, en el orden del formulario', () => {
  assert.deepStrictEqual(faltan({ customerPhone: '' }, {}), { ids: ['co-fono'], dice: 'Para pagar falta tu teléfono.' });
  assert.deepStrictEqual(faltan({ customerPhone: '' }, { region: '', commune: '', address: '' }),
    { ids: ['co-fono', 'sh-region', 'sh-commune', 'sh-address'], dice: 'Para pagar faltan 4 datos: tu teléfono, la región, la comuna y tu dirección.' });
  assert.deepStrictEqual(faltan({ customerName: '', customerEmail: '' }, {}).dice, 'Para pagar faltan 2 datos: el nombre de quien recibe y tu correo.');
});

test('un dato mal escrito dice cómo corregirlo', () => {
  assert.strictEqual(faltan({ customerEmail: 'ana@gmail.con' }, {}).dice, 'Para pagar falta corregir tu correo (¿quisiste decir ana@gmail.com?).');
  assert.strictEqual(faltan({ customerEmail: 'ana@empresa.con' }, {}).dice, 'Para pagar falta corregir tu correo (¿termina en .com?).');
  assert.strictEqual(faltan({ customerEmail: 'ana@' }, {}).dice, 'Para pagar falta un correo válido.');
  assert.strictEqual(faltan({ customerPhone: '1234' }, {}).dice, 'Para pagar falta un teléfono con al menos 8 dígitos.');
});

test('al apretar pagar con algo vacío se cuenta, se lleva al campo y no se paga', () => {
  const eventos = [], llevado = [], pintado = [];
  let f = [{ id: 'co-fono', dice: 'tu teléfono' }];
  const ctx = vm.createContext({ window: { deusEvento: e => eventos.push(e), deusTienda: { pagar: () => eventos.push('tienda') } },
    datosQueFaltan: () => f, llevarAlQueFalta: x => llevado.push(x[0].id), pintarFaltan: x => pintado.push(x.length) });
  vm.runInContext(extraer('validarCheckout'), ctx);
  const msg = { style: {} };
  ctx.msg = msg;
  assert.strictEqual(vm.runInContext('validarCheckout(msg)', ctx), false);
  assert.deepStrictEqual([eventos, llevado], [['co:4falta'], ['co-fono']]);
  f = [];
  assert.strictEqual(vm.runInContext('validarCheckout(msg)', ctx), true);
  assert.deepStrictEqual([eventos, pintado, msg.style.display], [['co:4falta', 'co:4pago', 'tienda'], [0], 'block']);
});

test('el aviso se lee: va sobre el campo, con letra normal y colores claros', () => {
  assert.match(extraer('llevarAlQueFalta'), /fila\.before\(nota\)/);
  assert.match(extraer('llevarAlQueFalta'), /campo\.focus\(/, 'el cursor queda en el campo, dentro del mismo toque');
  assert.match(HTML, /\.co-falta\{[^}]*color:#ffc9bf;font-size:\.84rem/);
  assert.match(HTML, /<p id="mp-msg" style="font-size:\.84rem;color:#c3cedb;/);
  const pago = HTML.slice(HTML.indexOf('async function asegurarEnvio('), HTML.indexOf('async function pagarDesdeRescate('));
  assert.ok(!/msg\.style\.color = '#(666|c0392b)'/.test(pago), 'sin gris ni rojo oscuro sobre el azul');
  assert.match(extraer('abrirCheckout'), /pintarFaltan\(\[\]\)/, 'al reabrir el checkout parte sin avisos');
});
