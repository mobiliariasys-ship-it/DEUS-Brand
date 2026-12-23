'use strict';
// El premio de la ruleta en toda la página (pedido del dueño, 29-nov-2026):
// apenas gana un descuento (cuando le llega el correo), el precio de la banda
// se ve con el descuento en la ficha, las cuotas, el cierre, la barra fija, el
// carrito y el checkout. Y junto al campo del código del checkout va un
// cuadrado con la ruleta que la abre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { DESPUES, descuentoPremio } = require('../services/precio');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const SUCCESS = fs.readFileSync(path.join(__dirname, '..', 'success.html'), 'utf8');
const PRECIO = DESPUES.precio; // $68.990

// Saca una función del HTML (desde "function nombre(" hasta su llave final).
function funcion(nombre) {
  const i = HTML.indexOf('function ' + nombre + '(');
  assert.ok(i >= 0, 'falta ' + nombre + '() en index.html');
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
  throw new Error('sin cierre: ' + nombre);
}

function contexto(premioRuleta) {
  const llamadas = [];
  const ctx = vm.createContext({
    checkoutTapones: false, checkoutQty: 1, premioRuleta: premioRuleta || null,
    precioBanda: () => PRECIO,
    clp: n => '$' + Number(n).toLocaleString('es-CL'),
    guardarPremioAplicado: () => llamadas.push('guardar'),
    pintarCodigoRuleta: () => llamadas.push('pintar'),
    actualizarTotalCheckout: () => llamadas.push('total'),
  });
  vm.runInContext(['descuentoRuleta', 'premioEnPagina', 'ponerPremioGanado'].map(funcion).join('\n'), ctx);
  ctx.llamadas = llamadas;
  return ctx;
}
const P7 = { id: 'p7', tipo: 'descuento', etiqueta: '7% OFF', pct: 7 };
const D7000 = { id: 'd7000', tipo: 'descuento', etiqueta: '$7.000 OFF', monto: 7000 };
const D10000 = { id: 'd10000', tipo: 'descuento', etiqueta: '$10.000 OFF', monto: 10000 };
const TAPONES = { id: 'tapones', tipo: 'tapones', etiqueta: 'Tapones de oído' };

test('la página muestra el precio con el descuento y el sello del premio', () => {
  const ctx = contexto();
  assert.strictEqual(vm.runInContext('premioEnPagina(1)', ctx), null, 'sin premio, el precio de siempre');
  ctx.premioRuleta = { codigo: 'DEUS7-AAAAAA', premio: P7 };
  const r = vm.runInContext('premioEnPagina(1)', ctx);
  assert.deepStrictEqual({ ...r }, { antes: PRECIO, ahora: PRECIO - Math.ceil(PRECIO * 0.07), ahorro: Math.ceil(PRECIO * 0.07), sello: '-7%' });
  assert.strictEqual(r.ahora, 64160);
  ctx.premioRuleta = { codigo: 'DEUSD7-AAAAAA', premio: D7000 };
  assert.strictEqual(vm.runInContext('premioEnPagina(1)', ctx).sello, '-$7.000');
  assert.strictEqual(vm.runInContext('premioEnPagina(1)', ctx).ahora, PRECIO - 7000);
  // Recordatorio: la correa + 10% también baja el precio.
  ctx.premioRuleta = { codigo: 'CORREA-AAAAAA', premio: { id: 'correa', tipo: 'correa', pctExtra: 10 } };
  assert.strictEqual(vm.runInContext('premioEnPagina(1)', ctx).sello, '-10%');
  // La correa o los tapones solos no cambian el precio.
  ctx.premioRuleta = { codigo: 'TAPON-AAAAAA', premio: TAPONES };
  assert.strictEqual(vm.runInContext('premioEnPagina(1)', ctx), null);
});

test('lo que muestra la página es lo mismo que cobra el backend', () => {
  const ctx = contexto();
  for (const premio of [P7, D7000, D10000, { id: 'correa', tipo: 'correa', pctExtra: 10 }]) {
    ctx.premioRuleta = { codigo: 'X-AAAAAA', premio };
    for (const n of [1, 2, 3]) {
      assert.strictEqual(vm.runInContext('premioEnPagina(' + n + ').ahorro', ctx), descuentoPremio(premio, n), premio.id + ' x' + n);
    }
  }
  // El checkout (sin argumentos) sigue igual: no descuenta en "solo tapones".
  ctx.premioRuleta = { codigo: 'DEUS7-AAAAAA', premio: P7 };
  ctx.checkoutTapones = true;
  assert.strictEqual(vm.runInContext('descuentoRuleta()', ctx), 0);
  assert.strictEqual(vm.runInContext('premioEnPagina(1).ahora', ctx), 64160, 'la página igual muestra el precio de la banda');
});

test('al ganar un descuento queda aplicado; la correa y los tapones no', () => {
  const ctx = contexto();
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "TAPON-AAAAAA", premio: ' + JSON.stringify(TAPONES) + ' })', ctx), false);
  assert.strictEqual(ctx.premioRuleta, null);
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "DEUS7-AAAAAA", premio: ' + JSON.stringify(P7) + ' })', ctx), true);
  assert.strictEqual(ctx.premioRuleta.codigo, 'DEUS7-AAAAAA');
  assert.deepStrictEqual(ctx.llamadas, ['guardar', 'pintar', 'total']);
  // Datos rotos: no se aplica nada.
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: 5, premio: null })', ctx), false);
});

test('no pisa otro código aplicado, salvo su primer premio con un descuento mejor', () => {
  // Un código que regaló el dueño: se respeta.
  let ctx = contexto({ codigo: 'REGALO-AAAAAA', premio: D7000 });
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "DEUSD10-AAAAAA", premio: ' + JSON.stringify(D10000) + ' })', ctx), false);
  assert.strictEqual(ctx.premioRuleta.codigo, 'REGALO-AAAAAA');
  // Otro lanzamiento: el segundo descuento ahorra más que el primero → se cambia.
  ctx = contexto({ codigo: 'DEUS7-AAAAAA', premio: P7 });
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "DEUSD10-AAAAAA", premio: ' + JSON.stringify(D10000) + ' }, "DEUS7-AAAAAA")', ctx), true);
  assert.strictEqual(ctx.premioRuleta.codigo, 'DEUSD10-AAAAAA');
  // ...y si ahorra menos, se queda el primero.
  ctx = contexto({ codigo: 'DEUSD10-AAAAAA', premio: D10000 });
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "DEUS7-AAAAAA", premio: ' + JSON.stringify(P7) + ' }, "DEUSD10-AAAAAA")', ctx), false);
  assert.strictEqual(ctx.premioRuleta.codigo, 'DEUSD10-AAAAAA');
  // Si eligió los tapones (aplicados con "Usar mi premio"), no se los cambia por un descuento.
  ctx = contexto({ codigo: 'TAPON-AAAAAA', premio: TAPONES });
  assert.strictEqual(vm.runInContext('ponerPremioGanado({ codigo: "DEUS7-AAAAAA", premio: ' + JSON.stringify(P7) + ' }, "TAPON-AAAAAA")', ctx), false);
  assert.strictEqual(ctx.premioRuleta.codigo, 'TAPON-AAAAAA');
});

test('la ruleta aplica el premio al girar y al lanzar otra vez', () => {
  assert.ok(HTML.includes("if (d.codigo && !d.usado && typeof ponerPremioGanado === 'function') ponerPremioGanado(d);"));
  assert.ok(HTML.includes("if (typeof ponerPremioGanado === 'function') ponerPremioGanado(d, est.codigo);"));
});

test('todos los precios de la página salen de pintarPrecios() y siguen al premio', () => {
  const pintar = funcion('pintarPrecios');
  for (const sel of ['.price-block', '.fc-price', '.cuota-monto', '.sb-price']) assert.ok(pintar.includes(sel), sel);
  assert.ok(pintar.includes('premioEnPagina(1)'));
  assert.ok(funcion('aplicarReserva').includes('pintarPrecios();'));
  assert.ok(funcion('guardarPremioAplicado').includes('pintarPreciosPremio();'));
  assert.ok(funcion('renderizarCarrito').includes('descuentoRuleta(bandas)'), 'el total del carrito también');
});

test('después de pagar, la tienda vuelve al precio de siempre', () => {
  assert.ok(SUCCESS.includes("localStorage.removeItem('deus-ruleta-aplicado')"));
});

test('junto al código del checkout va el cuadrado con la ruleta, que la abre', () => {
  const fila = HTML.slice(HTML.indexOf('<div class="rlc-fila">'), HTML.indexOf('id="rlc-btn"'));
  assert.ok(fila.includes('class="rlc-rueda" onclick="ruletaDesdeCupon()"'));
  assert.ok(fila.indexOf('rlc-rueda') < fila.indexOf('id="rlc-in"'), 'va al lado del campo del código');
  assert.ok(funcion('ruletaDesdeCupon').includes("abrirRuleta('cupon')"), 'la abre, anotando que fue desde el cupón');
  assert.match(HTML, /\.rlc-rueda\{[^}]*width:46px;height:46px;/, 'cuadrado, del alto del campo');
});

test('con dos descuentos de la ruleta, el pago usa el que más descuenta para las bandas que lleva (23-dic-2026)', () => {
  const guardado = {};
  const ctx = vm.createContext({
    checkoutTapones: false, checkoutQty: 1, premioRuleta: null,
    precioBanda: () => PRECIO,
    localStorage: { getItem: k => (k in guardado ? guardado[k] : null) },
    guardarPremioAplicado: () => ctx.llamadas.push('guardar'),
  });
  ctx.llamadas = [];
  vm.runInContext(['descuentoRuleta', 'parDeLaRuleta', 'mejorPremioDelPar'].map(funcion).join('\n'), ctx);
  const mejor = () => vm.runInContext('mejorPremioDelPar()', ctx);
  guardado['deus-ruleta'] = JSON.stringify({ estado: 'giro', email: 'x@gmail.com', codigo: 'DEUS7-AAAAAA', premio: P7, otro: { codigo: 'DEUS10K-BBBBBB', premio: D10000 } });
  ctx.premioRuleta = { codigo: 'DEUS10K-BBBBBB', premio: D10000, color: null };
  // Con 1 y 2 bandas el $10.000 descuenta más que el 7% ($4.830 y $9.659): no se toca.
  assert.strictEqual(mejor(), false);
  ctx.checkoutQty = 2;
  assert.strictEqual(mejor(), false);
  // Con 3 bandas el 7% descuenta $14.488: pasa al 7% solo.
  ctx.checkoutQty = 3;
  assert.strictEqual(mejor(), true);
  assert.strictEqual(vm.runInContext('premioRuleta.codigo', ctx), 'DEUS7-AAAAAA');
  assert.deepStrictEqual(ctx.llamadas, ['guardar']);
  // Y si vuelve a 1 banda, vuelve al $10.000.
  ctx.checkoutQty = 1;
  assert.strictEqual(mejor(), true);
  assert.strictEqual(vm.runInContext('premioRuleta.codigo', ctx), 'DEUS10K-BBBBBB');
  // Aunque haya escrito el código en minúsculas.
  ctx.checkoutQty = 3; ctx.premioRuleta = { codigo: 'deus10k-bbbbbb', premio: D10000, color: null };
  assert.strictEqual(mejor(), true);
  // Con la correa en el par elige la persona: no se toca nada.
  guardado['deus-ruleta'] = JSON.stringify({ estado: 'giro', codigo: 'DEUS7-AAAAAA', premio: P7, otro: { codigo: 'CORREA-CCCCCC', premio: { id: 'correa', tipo: 'correa' } } });
  ctx.premioRuleta = { codigo: 'DEUS7-AAAAAA', premio: P7, color: null };
  assert.strictEqual(mejor(), false);
  // Un código que no es del par, uno ya usado o el pago solo de tapones: tampoco.
  guardado['deus-ruleta'] = JSON.stringify({ estado: 'giro', codigo: 'DEUS7-AAAAAA', premio: P7, otro: { codigo: 'DEUS10K-BBBBBB', premio: D10000 } });
  ctx.premioRuleta = { codigo: 'DEUS3K-DDDDDD', premio: { id: 'd3000', tipo: 'descuento', monto: 3000 }, color: null };
  assert.strictEqual(mejor(), false);
  guardado['deus-ruleta'] = JSON.stringify({ estado: 'giro', usado: true, codigo: 'DEUS7-AAAAAA', premio: P7, otro: { codigo: 'DEUS10K-BBBBBB', premio: D10000 } });
  ctx.premioRuleta = { codigo: 'DEUS10K-BBBBBB', premio: D10000, color: null };
  assert.strictEqual(mejor(), false);
  guardado['deus-ruleta'] = JSON.stringify({ estado: 'giro', codigo: 'DEUS7-AAAAAA', premio: P7, otro: { codigo: 'DEUS10K-BBBBBB', premio: D10000 } });
  ctx.checkoutTapones = true;
  assert.strictEqual(mejor(), false);
  // Se revisa cada vez que cambia el total del pago, y el aviso lo dice.
  assert.ok(HTML.includes('          pintarCorreasCheckout();\n          // Con los dos premios de la ruleta, el que más descuenta para esta cantidad.\n          if (mejorPremioDelPar()) pintarCodigoRuleta();'));
  assert.ok(HTML.includes("(par && par.some(x => x.codigo.toUpperCase() === cod) ? ' · el mejor de tus 2 premios' : '')"));
});
