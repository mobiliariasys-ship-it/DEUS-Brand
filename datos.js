// Completar los datos de un pedido que se pagó con pocos datos (pedido del dueño, 26-dic-2026: «con que
// tenga el número puedo pedirle los datos después»). Lo usan success.html y pending.html (apenas paga) y
// datos.html (el link que va en su correo y en el WhatsApp del dueño). Cada página deja en window.deusDatos la
// referencia y la clave de SU pedido; el servidor (routes/datos.js) solo contesta qué falta, nunca los datos
// que ya tiene.
(function () {
  'use strict';
  var caja = document.getElementById('datos-envio'), ref = window.deusDatos;
  if (!caja) return;
  var CSS = '#datos-envio{text-align:left;margin:0 0 28px}#datos-envio:empty{display:none}' +
    '.de-t{font-size:1.12rem;font-weight:600;color:#f3f8fc;line-height:1.35;margin:0 0 4px;letter-spacing:0}' +
    '.de-s{font-size:.92rem;color:#b9c6d4;line-height:1.5;margin:0 0 18px;letter-spacing:0}' +
    '.de-c{margin:0 0 12px}.de-c label{display:block;font-size:.82rem;color:#b9c6d4;margin:0 0 6px}' +
    '.de-c input,.de-c select{width:100%;min-height:50px;padding:12px 14px;border-radius:12px;border:1px solid #3a4f66;background:#16212d;color:#f3f8fc;font:400 16px "DM Sans",sans-serif;-webkit-appearance:none;appearance:none}' +
    '.de-c select{background-image:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'8\' fill=\'none\' stroke=\'%23b9c6d4\' stroke-width=\'1.8\'%3E%3Cpath d=\'M1 1.5l5 5 5-5\'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 9px center;padding-left:12px;padding-right:25px;text-overflow:ellipsis}' +
    '.de-c input:focus,.de-c select:focus{outline:2px solid #9fd0ef;outline-offset:1px;border-color:transparent}.de-c select:disabled{opacity:.55}' +
    '.de-c.mal input,.de-c.mal select{border-color:#ff9d8c}.de-e{margin:6px 0 0;color:#ffb0a3;font-size:.84rem;line-height:1.4}.de-e:empty{display:none}' +
    '.de-2{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);gap:10px}@media(max-width:350px){.de-2{grid-template-columns:1fr;gap:0}}' +
    '.de-b{width:100%;min-height:54px;margin-top:6px;border:0;border-radius:14px;background:#fff;color:#16212d;font:700 1rem "DM Sans",sans-serif;cursor:pointer}.de-b:disabled{opacity:.6}' +
    '.de-ok{padding:18px;border-radius:14px;background:rgba(111,190,137,.12);border:1px solid rgba(111,190,137,.45);color:#e8f5ec;font-size:.95rem;line-height:1.5}.de-ok b{display:block;font-size:1.05rem;color:#fff;margin-bottom:3px}' +
    '.de-o{color:#8fa2b6;font-weight:400}';
  var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

  function pedir(ruta, cuerpo) {
    return fetch((window.DEUS_API_BASE || '').replace(/\/$/, '') + ruta, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(cuerpo)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, estado: r.status, j: j }; });
    });
  }
  function nodo(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto) e.textContent = texto; return e; }
  function aviso(titulo, texto) {
    caja.innerHTML = '';
    var d = nodo('div', 'de-ok'); d.setAttribute('role', 'status');
    d.appendChild(nodo('b', '', titulo)); d.appendChild(nodo('span', '', texto)); caja.appendChild(d);
  }
  function falla(texto, reintentar) {
    caja.innerHTML = '';
    caja.appendChild(nodo('p', 'de-s', texto));
    if (!reintentar) return;
    var b = nodo('button', 'de-b', 'Intentar de nuevo'); b.type = 'button'; b.onclick = partir; caja.appendChild(b);
  }
  // Cada página cambia su texto según lo que falte (window.deusDatosListo, opcional).
  function contar(estado) { if (typeof window.deusDatosListo === 'function') try { window.deusDatosListo(estado); } catch (e) {} }

  function campo(id, etiqueta, opcional, attrs) {
    var c = nodo('div', 'de-c'), l = nodo('label', '', etiqueta), i = document.createElement(attrs.lista ? 'select' : 'input');
    l.htmlFor = 'de-' + id;
    if (opcional) l.appendChild(nodo('span', 'de-o', ' (opcional)'));
    i.id = 'de-' + id; i.name = id;
    for (var k in attrs) if (k !== 'lista') i.setAttribute(k, attrs[k]);
    var e = nodo('p', 'de-e'); e.id = 'de-' + id + '-e'; e.setAttribute('role', 'alert'); i.setAttribute('aria-describedby', e.id);
    c.appendChild(l); c.appendChild(i); c.appendChild(e);
    i.addEventListener('input', function () { marcar(id, ''); });
    return c;
  }
  function marcar(id, texto) {
    var i = document.getElementById('de-' + id); if (!i) return;
    i.parentNode.classList.toggle('mal', !!texto);
    if (texto) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
    document.getElementById('de-' + id + '-e').textContent = texto;
  }
  function opciones(sel, primera, lista) {
    sel.innerHTML = '';
    var o = document.createElement('option'); o.value = ''; o.textContent = primera; sel.appendChild(o);
    lista.forEach(function (x) { var y = document.createElement('option'); y.value = x; y.textContent = x; sel.appendChild(y); });
  }

  function formulario(d) {
    var pide = d.pide, falta = function (k) { return pide.indexOf(k) >= 0; }, f = document.createElement('form');
    f.noValidate = true; caja.innerHTML = '';
    var soloCorreo = d.listo;
    caja.appendChild(nodo('p', 'de-t', soloCorreo ? '¿A qué correo te mandamos tu N° de seguimiento?' : falta('direccion') ? '¿Dónde recibes tu pedido?'
      : falta('telefono') ? '¿A qué teléfono te llamamos?' : '¿A nombre de quién va tu pedido?'));
    caja.appendChild(nodo('p', 'de-s', soloCorreo ? 'Ahí te llega también el detalle de tu compra.' : falta('direccion') ? 'Con tu dirección lo despachamos. El envío es gratis.'
      : 'Es lo único que falta para coordinar tu envío.'));
    if (falta('nombre')) f.appendChild(campo('nombre', 'Nombre y apellido de quien recibe', false, { autocomplete: 'name', autocapitalize: 'words', maxlength: 90 }));
    if (falta('telefono')) f.appendChild(campo('telefono', falta('direccion') ? 'Teléfono, para coordinar la entrega' : 'Teléfono', false, { type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: 40, placeholder: '+56 9 1234 5678' }));
    if (falta('direccion')) {
      var dos = nodo('div', 'de-2');
      dos.appendChild(campo('region', 'Región', false, { lista: 1 })); dos.appendChild(campo('comuna', 'Comuna', false, { lista: 1 }));
      f.appendChild(dos);
      f.appendChild(campo('direccion', 'Calle, número y depto', false, { autocomplete: 'street-address', maxlength: 200, placeholder: 'Ej: Los Aromos 1234, depto 56' }));
    }
    if (falta('rut')) f.appendChild(campo('rut', 'RUT de quien recibe', true, { autocomplete: 'off', maxlength: 20 }));
    if (falta('correo')) f.appendChild(campo('correo', soloCorreo ? 'Tu correo' : 'Correo, para mandarte tu N° de seguimiento', !soloCorreo, { type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'off', spellcheck: 'false', maxlength: 254 }));
    var b = nodo('button', 'de-b', soloCorreo ? 'Guardar mi correo' : 'Enviar mis datos'), e = nodo('p', 'de-e'); b.type = 'submit'; e.setAttribute('role', 'alert');
    f.appendChild(b); f.appendChild(e); caja.appendChild(f);
    if (falta('direccion')) {
      var r = document.getElementById('de-region'), c = document.getElementById('de-comuna');
      opciones(r, 'Elige…', Object.keys(d.regiones || {})); opciones(c, 'Elige…', []); c.disabled = true;
      r.addEventListener('change', function () { opciones(c, 'Elige…', (d.regiones || {})[r.value] || []); c.disabled = !r.value; marcar('region', ''); });
      c.addEventListener('change', function () { marcar('comuna', ''); });
    }
    // Lo que ya había escrito en el checkout no se escribe de nuevo (window.deusBorrador, de success.html).
    var ya = window.deusBorrador || {}, norm = function (t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
    var poner = function (id, v) {
      var i = document.getElementById('de-' + id); if (!i || !v || i.value) return;
      if (i.tagName !== 'SELECT') { i.value = String(v); return; }
      for (var k = 1; k < i.options.length; k++) if (norm(i.options[k].value) === norm(v)) { i.selectedIndex = k; i.dispatchEvent(new Event('change')); }
    };
    poner('nombre', ya['co-nombre']); poner('telefono', ya['co-fono']); poner('region', ya['sh-region']); poner('comuna', ya['sh-commune']); poner('direccion', ya['sh-address']); poner('rut', ya['co-rut']); poner('correo', ya['co-email']);
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (b.disabled) return;
      var v = {}, malo = null, DICE = { nombre: 'Escribe el nombre y apellido.', telefono: 'Escribe tu teléfono.', region: 'Elige tu región.', comuna: 'Elige tu comuna.', direccion: 'Escribe tu calle y número.', correo: 'Escribe tu correo.' };
      Array.prototype.forEach.call(f.querySelectorAll('input,select'), function (i) { v[i.name] = i.value.trim(); });
      ['nombre', 'telefono', 'region', 'comuna', 'direccion', 'correo'].forEach(function (k) {
        if (!(k in v) || (k === 'correo' && !soloCorreo)) return;
        marcar(k, v[k] ? '' : DICE[k]);
        if (!v[k] && !malo) malo = k;
      });
      if (malo) { document.getElementById('de-' + malo).focus(); return; }
      v.p = ref.p; v.d = ref.d; e.textContent = ''; b.disabled = true; var antes = b.textContent; b.textContent = 'Guardando…';
      pedir('/pedido/completar', v).then(function (x) {
        if (x.ok) {
          aviso(soloCorreo ? 'Listo, quedó guardado.' : '¡Listo' + (x.j.nombre ? ', ' + x.j.nombre : '') + '!', soloCorreo ? 'Ahí te avisamos cuando salga tu pedido.' : 'Ya tenemos todo: preparamos tu pedido' + (x.j.comuna ? ' para ' + x.j.comuna : '') + '.');
          contar('listo');
          caja.scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
        b.disabled = false; b.textContent = antes;
        if (x.j.campo && document.getElementById('de-' + x.j.campo)) { marcar(x.j.campo, x.j.error); document.getElementById('de-' + x.j.campo).focus(); }
        else e.textContent = x.j.error || 'No pudimos guardar tus datos. Intenta de nuevo.';
      }).catch(function () { b.disabled = false; b.textContent = antes; e.textContent = 'Se cortó la conexión. Tus datos siguen escritos: intenta de nuevo.'; });
    });
  }

  function partir() {
    if (!ref || !ref.p || !ref.d) { contar('sin-pedido'); return; }
    pedir('/pedido/datos', { p: ref.p, d: ref.d }).then(function (x) {
      if (x.ok && x.j.pide && x.j.pide.length) { contar(x.j.listo ? 'correo' : 'falta'); formulario(x.j); }
      else if (x.ok) contar('completo');
      else { contar('error'); falla((x.j && x.j.error) || 'No pudimos cargar tu pedido.', x.estado !== 404); }
    }).catch(function () { contar('error'); falla('No pudimos cargar tu pedido. Revisa tu conexión.', true); });
  }
  partir();
})();
