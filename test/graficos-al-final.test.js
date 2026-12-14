'use strict';
// Pedido del dueño (2-dic-2026): en el celular los gráficos de 30 días partían
// mostrando los días más antiguos y había que arrastrarlos cada vez. Ahora
// todo gráfico más ancho que la pantalla parte mostrando lo más nuevo (a la
// derecha), una sola vez: si la persona lo arrastra, no se le devuelve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};

test('los gráficos que no caben parten mostrando el final, una sola vez', () => {
  const caja = (scrollWidth, clientWidth) => ({ scrollWidth, clientWidth, scrollLeft: 0, dataset: {} });
  const ancho = caja(1240, 360), cabe = caja(360, 360), oculto = caja(0, 0);
  const ctx = vm.createContext({ document: { querySelectorAll: sel => (assert.strictEqual(sel, '.chart-container,.ctr-scroll'), [ancho, cabe, oculto]) } });
  vm.runInContext(extraer('graficosAlFinal'), ctx);
  vm.runInContext('graficosAlFinal()', ctx);
  assert.strictEqual(ancho.scrollLeft, 1240, 'muestra lo más nuevo');
  assert.strictEqual(cabe.scrollLeft, 0, 'si cabe entero no se mueve');
  assert.ok(!oculto.dataset.alFinal, 'uno escondido (sección plegada) queda para cuando se abra');
  // La persona lo arrastra hacia los días anteriores: el próximo refresco no lo devuelve.
  ancho.scrollLeft = 0;
  vm.runInContext('graficosAlFinal()', ctx);
  assert.strictEqual(ancho.scrollLeft, 0);
  // Al abrirse la sección plegada, ese gráfico recién tiene ancho y se acomoda.
  oculto.scrollWidth = 900; oculto.clientWidth = 360;
  vm.runInContext('graficosAlFinal()', ctx);
  assert.strictEqual(oculto.scrollLeft, 900);
});

test('se acomodan al dibujar, al abrir una sección plegada y cuando cambia el tamaño', () => {
  const dib = extraer('dibujarBarras');
  // Al dibujar y al cambiar el tamaño se pide para el próximo cuadro (una sola
  // vez aunque se dibujen muchos gráficos seguidos, ver el test de abajo).
  assert.match(dib, /arrancarChart\(id\);\s*pedirGraficosAlFinal\(\);/, 'al dibujar vistas, ventas, conversión y correos');
  assert.match(extraer('plegar'), /setTimeout\(graficosAlFinal, 60\)/, 'al abrir una plegada (anuncios)');
  assert.match(HTML, /new ResizeObserver\(function\(\)\{ pedirGraficosAlFinal\(\); \}\)/);
  assert.ok(!HTML.includes('cajaCorreos'), 'sin el arreglo particular del gráfico de correos');
});

// «Optimiza las velocidades de todo DEUS» (14-dic-2026): graficosAlFinal lee
// el ancho de cada gráfico, y llamado por cada gráfico dibujado en medio de
// un repintado obligaba a recalcular la página entera decenas de veces.
test('dibujar muchos gráficos seguidos pide acomodarlos UNA vez, en el próximo cuadro', () => {
  const cuadros = [];
  let veces = 0;
  const ctx = vm.createContext({ requestAnimationFrame: f => { cuadros.push(f); return cuadros.length; }, graficosAlFinal: () => veces++ });
  vm.runInContext(HTML.match(/var alFinalPedido = 0;/)[0] + extraer('pedirGraficosAlFinal'), ctx);
  vm.runInContext('pedirGraficosAlFinal(); pedirGraficosAlFinal(); pedirGraficosAlFinal();', ctx);
  assert.strictEqual(cuadros.length, 1, 'un solo cuadro pedido');
  assert.strictEqual(veces, 0, 'nada se lee en medio del repintado');
  cuadros[0]();
  assert.strictEqual(veces, 1);
  vm.runInContext('pedirGraficosAlFinal();', ctx);
  assert.strictEqual(cuadros.length, 2, 'después del cuadro se puede pedir otra vez');
});
