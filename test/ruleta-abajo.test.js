// Barra de abajo de la ruleta (pedido del dueño, 16-dic-2026, «Opción B»):
// a quien cerró la ruleta sin girar le queda abajo un aviso (desde el 27-dic-2026, «Gana una DEUS Band» con el reloj).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;

test('la barra de abajo sale solo a quien la cerró sin girar y se esconde con otra ventana', () => {
  const i = HTML.indexOf('function pintarAbajo()');
  assert.ok(i > 0, 'existe pintarAbajo');
  const f = HTML.slice(i, HTML.indexOf('setInterval(', i));
  assert.ok(f.includes('var puede = libre && (!!w || (sinCorreoAun(e) && !abajoCerrada() &&'), 'solo a quien la cerró sin girar, o giró y no dejó su correo');
  assert.ok(f.includes('textoAbajo(porGuardar(e) ? e.premio : null);'), 'si ya ganó, dice qué premio le espera');
  assert.ok(HTML.includes("'Tu ' + pr.etiqueta + ' te espera'") && HTML.includes("'Dinos a qué correo te lo mandamos'"));
  assert.ok(f.includes('!capa') && f.includes('!otraVentanaAbierta()'), 'no encima de la ruleta, el checkout o el chat');
  assert.ok(f.includes("contains('mn-quieto')"), 'no encima del menú ni de las correas');
  assert.ok(f.includes('ABAJO_ESPERA_MS'), 'espera unos segundos después de cerrarla');
  assert.ok(HTML.includes("localStorage.getItem('deus-ruleta-aplicado')"), 'no sale si ya trae un código aplicado');
});

test('la barra abre la ruleta con su propio origen y la ✕ la pausa 24 h', () => {
  assert.ok(HTML.includes("window.abrirRuleta('abajo');"));
  assert.ok(HTML.includes('ABAJO_PAUSA_MS = 24 * 60 * 60 * 1000'));
  for (const ev of ['accion:ruleta-abajo-vista', 'accion:ruleta-abajo-x', 'accion:ruleta-vista-abajo', 'accion:ruleta-giro-abajo']) assert.match(ev, EVENTO_OK, ev);
});

test('el botón de IA DEUS sube para no quedar tapado por la barra', () => {
  assert.ok(HTML.includes('html.rl-abajo-on .chat-fab{bottom:calc('));
  assert.ok(HTML.includes('html.rl-abajo-on body.sb-on .chat-fab{bottom:calc('));
});

test('la barra se va al deslizar y vuelve al quedarse quieto (16-dic-2026)', () => {
  assert.ok(HTML.includes('QUIETO_MS = 1100'));
  assert.ok(HTML.includes("ver = puede && Date.now() - ultimoMov >= QUIETO_MS"));
  assert.ok(HTML.includes("raiz.classList.toggle('rl-abajo-on', puede);"), 'IA DEUS no salta mientras se desliza');
  assert.ok(HTML.includes('{ passive: true, capture: true }'), 'cuenta también los carruseles, sin trabar el scroll');
});

test('a quien no ha girado le ofrece la DEUS Band del sorteo, con el reloj de verdad', () => {
  const f = /function textoAbajo\(pr\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.ok(f.includes("'Gana una de las 3 <em>DEUS Band <span>gratis</span></em>'") && f.includes("'Participar'"), 'son 3 ganadores desde enero de 2027');
  assert.ok(f.includes("(pr ? '' : ' asoma' + clave.slice(6))"), 'quien ya ganó sigue con la tarjeta dorada y su premio');
  const r = /function moverRelojAbajo\(\) \{[\s\S]*?\n  \}/.exec(HTML)[0];
  assert.ok(r.includes('cuentaSorteo(Date.now())'), 'la misma cuenta de la ruleta, no una inventada');
  assert.ok(r.includes("'⏳ Último día:'"));
  assert.ok(!/abajo[^\n]*'Tu premio sigue guardado'/.test(HTML), 'ya no dice que tiene un premio guardado a quien no ha girado');
});
