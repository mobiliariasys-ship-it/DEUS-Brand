// Pedido del dueño (6-dic-2026): el chat de la tienda gasta poco en lo básico
// y usa un modelo más capaz solo cuando la pregunta lo amerita.
const test = require('node:test');
const assert = require('node:assert');
const { esCompleja } = require('../services/chat');

const u = content => ({ role: 'user', content });
const b = content => ({ role: 'assistant', content });

test('las preguntas básicas van al modelo barato', () => {
  for (const t of ['¿cuánto cuesta?', 'hola', '¿hacen envíos a Temuco?', '¿qué colores tienen?', '¿cuánto dura la batería?']) {
    assert.strictEqual(esCompleja([u(t)]), false, t);
  }
});

test('comparaciones, problemas, reclamos o salud van al modelo más capaz', () => {
  for (const t of ['¿qué diferencia tiene con Whoop?', 'mi banda no carga', 'quiero hacer una devolución', 'tengo marcapasos, ¿la puedo usar?', '¿por qué no sincroniza con la app?']) {
    assert.strictEqual(esCompleja([u(t)]), true, t);
  }
});

test('un mensaje muy largo o una conversación larga también', () => {
  assert.strictEqual(esCompleja([u('a'.repeat(260))]), true);
  const larga = [u('hola'), b('hola'), u('precio'), b('$68.990'), u('envío'), b('gratis'), u('ok y colores')];
  assert.strictEqual(esCompleja(larga), true);
});

test('mira solo el último mensaje del cliente, no lo que contestó el bot', () => {
  assert.strictEqual(esCompleja([u('¿tiene garantía?'), b('Sí, 6 meses.'), u('gracias')]), false);
});
