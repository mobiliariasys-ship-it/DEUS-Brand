// La página que abre cada botón del correo «¿Qué te faltó?» (opinion.html; pedido del dueño, 30-dic-2026). El link trae
// después del «#» el número de esa persona (nunca su correo) y lo que tocó. Esta página lo manda al servidor
// (POST /ruleta/opinion), que guarda la respuesta y devuelve su 10% por 48 horas, creado una sola vez. Puede cambiar
// la respuesta o escribir algo más. Lo que dice cada respuesta son solo promesas reales de la tienda.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q; try { q = new URLSearchParams(location.hash.replace(/^#/, '')); } catch (e) { q = { get: function () { return null; } }; }
  var id = q.get('i') || '', elegida = q.get('r') || '';
  var RESPUESTAS = [
    ['precio', '💸 El precio'], ['sirve', '🤷 No sé si me sirve'], ['envio', '📦 El envío'],
    ['confianza', '🤨 No confío todavía'], ['despues', '⏳ La compro más adelante'], ['otra', '💬 Otra cosa']
  ];
  var NOMBRE = {}; RESPUESTAS.forEach(function (r) { NOMBRE[r[0]] = r[1]; });
  var plata = function (n) { return '$' + Math.round(n).toLocaleString('es-CL'); };
  var precios = null;
  // Lo que le contesta la tienda a cada respuesta.
  function dato(r) {
    if (r === 'precio') return precios ? 'Con tu 10% tu DEUS Band queda en ' + plata(precios.conDescuento) + ' (antes ' + plata(precios.precio) + '), con envío gratis a todo Chile y hasta 3 cuotas sin interés.' : 'Con tu 10% te sale más barata, con envío gratis a todo Chile y hasta 3 cuotas sin interés.';
    if (r === 'sirve') return 'Tienes 10 días para probarla. Si no es para ti, te devolvemos tu dinero.';
    if (r === 'envio') return 'El envío es gratis a todo Chile, y antes de pagar ves entre qué días te llega.';
    if (r === 'confianza') return 'Somos +1.000 usuarios, pagas con Webpay o Mercado Pago y tienes 10 días para probarla: si no es para ti, te devolvemos tu dinero.';
    if (r === 'despues') return 'Tu 10% te espera 48 horas, por si te decides antes.';
    if (r === 'otra') return 'Cuéntanos qué fue: lo leemos todo.';
    return '';
  }

  function pedir(cuerpo) {
    var c = window.AbortController ? new AbortController() : null, t = c && setTimeout(function () { c.abort(); }, 20000);
    return fetch('/ruleta/opinion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(cuerpo), signal: c ? c.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { clearTimeout(t); return { ok: r.ok, estado: r.status, j: j }; });
    }, function (e) { clearTimeout(t); throw e; });
  }
  function decir(h, p, reintentar) {
    $('o-titulo').textContent = h; $('o-estado').textContent = p; $('o-estado').hidden = !p;
    $('o-reintentar').hidden = !reintentar; $('o-reintentar').onclick = reintentar || null;
  }
  function venceTxt(iso) {
    var f = new Date(iso); if (isNaN(f)) return '';
    var o = { timeZone: 'America/Santiago' };
    try {
      return 'Vence el ' + f.toLocaleDateString('es-CL', Object.assign({ weekday: 'long', day: 'numeric', month: 'long' }, o)).replace(',', '') +
        ' a las ' + f.toLocaleTimeString('es-CL', Object.assign({ hour: '2-digit', minute: '2-digit', hour12: false }, o)) + '. Un solo uso, comprando con este mismo correo.';
    } catch (e) { return 'Vale 48 horas. Un solo uso, comprando con este mismo correo.'; }
  }
  function botones(caja, alTocar) {
    caja.innerHTML = '';
    RESPUESTAS.forEach(function (r) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'op'; b.textContent = r[1]; b.setAttribute('data-r', r[0]); b.setAttribute('aria-pressed', r[0] === elegida ? 'true' : 'false');
      b.addEventListener('click', function () { alTocar(r[0]); });
      caja.appendChild(b);
    });
  }
  function marcar() { Array.prototype.forEach.call(document.querySelectorAll('.op'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-r') === elegida ? 'true' : 'false'); }); }

  function mostrar(j) {
    precios = j.precio ? { precio: j.precio, conDescuento: j.conDescuento } : precios;
    if (j.r) elegida = j.r;
    $('o-prueba').hidden = !j.prueba;
    decir('¡Gracias por contarnos!', '');
    $('o-elegir').hidden = true; $('o-listo').hidden = false;
    $('o-dijo').textContent = NOMBRE[elegida] || '';
    $('o-dato').textContent = dato(elegida);
    if (j.codigo || j.prueba) {
      $('o-cupon').hidden = false;
      $('o-codigo').textContent = j.codigo || 'TU-CÓDIGO';
      $('o-precio').innerHTML = precios ? 'Tu DEUS Band: <s>' + plata(precios.precio) + '</s> <strong>' + plata(precios.conDescuento) + '</strong>' : '';
      $('o-usar').textContent = 'Usar mi 10% ahora';
      $('o-usar').href = j.codigo ? '/?premio=' + encodeURIComponent(j.codigo) + '&c=falto' : '/';
      $('o-vence').textContent = venceTxt(j.vence);
    } else {
      // No se pudo crear su código: la respuesta quedó igual.
      $('o-cupon').hidden = true; $('o-vence').textContent = '';
      $('o-usar').textContent = 'Ir a la tienda'; $('o-usar').href = '/?c=falto';
    }
    var otra = elegida === 'otra';
    $('o-texto-l').textContent = otra ? '¿Qué fue? Cuéntanos en una línea' : '¿Algo más? Cuéntanos (opcional)';
    marcar();
    try { $('o-titulo').focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
  }
  function fallo(x) {
    if (x && x.estado === 404) return decir('Este link no está completo', 'Ábrelo de nuevo desde el botón de tu correo.');
    if (x && x.estado === 429) return decir('Espera unos minutos', (x.j && x.j.error) || 'Hiciste muchos intentos seguidos.', enviar);
    decir('No pudimos guardarla', (x && x.j && x.j.error) || 'No hubo conexión. Revisa tu internet e intenta de nuevo.', enviar);
  }
  function enviar() {
    decir('¡Gracias por contarnos!', 'Guardando tu respuesta…');
    pedir({ i: id, r: elegida }).then(function (x) { if (x.ok) mostrar(x.j); else fallo(x); }, function () { fallo(null); });
  }
  function cambiar(r) {
    if (r === elegida) return;
    var antes = elegida; elegida = r; marcar();
    pedir({ i: id, r: r }).then(function (x) {
      if (x.ok) { mostrar(x.j); $('o-cambiar').open = false; return; }
      elegida = antes; marcar(); $('o-e').textContent = (x.j && x.j.error) || 'No pudimos cambiarla. Intenta de nuevo.';
    }, function () { elegida = antes; marcar(); $('o-e').textContent = 'No hubo conexión. Intenta de nuevo.'; });
  }

  $('o-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var t = $('o-texto').value.replace(/\s+/g, ' ').trim(), b = $('o-enviar');
    $('o-e').textContent = ''; $('o-ok').textContent = '';
    if (t.length < 2) { $('o-e').textContent = 'Escribe algo antes de enviar.'; $('o-texto').focus(); return; }
    b.disabled = true;
    pedir({ i: id, texto: t }).then(function (x) {
      b.disabled = false;
      if (x.ok) { $('o-ok').textContent = '✓ Lo recibimos. ¡Gracias!'; return; }
      $('o-e').textContent = (x.j && x.j.error) || 'No pudimos enviarlo. Intenta de nuevo.';
    }, function () { b.disabled = false; $('o-e').textContent = 'No hubo conexión. Intenta de nuevo.'; });
  });

  // Otro botón del mismo correo abierto en esta pestaña: cambia solo el «#», así que se vuelve a leer.
  window.addEventListener('hashchange', function () { location.reload(); });
  botones($('o-ops'), cambiar);
  if (!/^[A-Za-z0-9_-]{6,24}$/.test(id)) { decir('Este link no está completo', 'Ábrelo de nuevo desde el botón de tu correo.'); return; }
  if (!NOMBRE[elegida]) {
    // Llegó sin respuesta: que la elija acá.
    elegida = '';
    decir('¿Qué te faltó para tu DEUS Band?', 'Toca la que más se acerque:');
    botones($('o-ops-inicio'), function (r) { elegida = r; enviar(); });
    $('o-elegir').hidden = false;
    return;
  }
  enviar();
})();
