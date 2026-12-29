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
    '.de-c input{width:100%;min-height:50px;padding:12px 14px;border-radius:12px;border:1px solid #3a4f66;background:#16212d;color:#f3f8fc;font:400 16px "DM Sans",sans-serif;-webkit-appearance:none;appearance:none}' +
    // Región y comuna se escriben, y la flecha (.lug-f, una lista del teléfono sin pintar) abre la lista completa.
    '.lug{position:relative}.lug input{padding-right:26px;text-overflow:ellipsis}.lug::after{content:"";position:absolute;top:21px;right:10px;width:12px;height:8px;background:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'8\' fill=\'none\' stroke=\'%23b9c6d4\' stroke-width=\'1.8\'%3E%3Cpath d=\'M1 1.5l5 5 5-5\'/%3E%3C/svg%3E") no-repeat;pointer-events:none}' +
    '.lug-f{position:absolute;top:0;right:0;width:40px;height:50px;margin:0;padding:0;border:0;opacity:0;font-size:16px;cursor:pointer;-webkit-appearance:none;appearance:none}' +
    '.lug-s{position:absolute;z-index:6;top:54px;left:0;right:0;margin:0;padding:4px;list-style:none;border:1px solid #47607c;border-radius:12px;background:#22334a;box-shadow:0 10px 24px rgba(0,0,0,.5)}.lug-s[hidden]{display:none}' +
    '.lug-s li{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:4px 10px;border-radius:8px;font-size:1rem;line-height:1.25;color:#f3f8fc;cursor:pointer;-webkit-tap-highlight-color:transparent}.lug-s small{flex:none;color:#b9c6d4;font-size:.82rem}' +
    '.lug-s li[aria-selected],.lug-s li:active{background:#31475f}@media(hover:hover){.lug-s li:hover{background:#31475f}}' +
    '@media(min-width:351px){.de-c:first-child .lug-s{right:auto;width:calc(189.3% + 10px)}.de-c+.de-c .lug-s{left:auto;width:calc(212% + 10px)}}' +
    '.de-c input:focus{outline:2px solid #9fd0ef;outline-offset:1px;border-color:transparent}' +
    '.de-c.mal input{border-color:#ff9d8c}.de-e{margin:6px 0 0;color:#ffb0a3;font-size:.84rem;line-height:1.4}.de-e:empty{display:none}' +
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
    var c = nodo('div', 'de-c'), l = nodo('label', '', etiqueta), i = document.createElement('input'), donde = attrs.lugar ? nodo('div', 'lug') : c;
    l.htmlFor = 'de-' + id;
    if (opcional) l.appendChild(nodo('span', 'de-o', ' (opcional)'));
    i.id = 'de-' + id; i.name = id;
    for (var k in attrs) if (k !== 'lugar') i.setAttribute(k, attrs[k]);
    var e = nodo('p', 'de-e'); e.id = 'de-' + id + '-e'; e.setAttribute('role', 'alert'); i.setAttribute('aria-describedby', e.id);
    c.appendChild(l); if (attrs.lugar) c.appendChild(donde); donde.appendChild(i); c.appendChild(e);
    i.addEventListener('input', function () { marcar(id, ''); });
    return c;
  }
  function marcar(id, texto) {
    var i = document.getElementById('de-' + id); if (!i) return;
    i.closest('.de-c').classList.toggle('mal', !!texto);
    if (texto) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
    document.getElementById('de-' + id + '-e').textContent = texto;
  }
  // ── Región y comuna: se escriben o se eligen (el dueño, 29-dic-2026: «dar la opción de poder escribir en comuna o
  // región sin seleccionar») ──
  // Al escribir salen hasta 4 sugerencias y la flecha abre la lista completa del teléfono. Si lo que escribió se
  // reconoce queda con su nombre oficial, y con la comuna la región se pone sola. Si no, queda tal cual: nunca frena
  // el pago (services/lugar.js lo revisa de nuevo). Las sugerencias se cierran al salir de la casilla o tocar otra
  // parte y no tienen scroll propio: las de antes quedaban abiertas encima del formulario (4-dic-2026).
  // Este mismo texto va en index.html y en datos.js; lo cuida test/lugar.test.js.
  function deusLugar(CHILE, reg, com, sigue, alPoner) {
    function n(s) {
      return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        .replace(/^region (del? )?/, '').replace(/^pto /, 'puerto ').replace(/^sta /, 'santa ');
    }
    // Además sin artículo ni espacios, y la y como i: «bio bio», «araucania», «con con», «aisen».
    function k(s) { return n(s).replace(/^(la|las|los|el) /, '').replace(/ /g, '').replace(/y/g, 'i'); }
    function item(t, r) { return { t: t, r: r, n: n(t), k: k(t) }; }
    var REG = Object.keys(CHILE).map(function (r) { return item(r, r); }), COM = [];
    // Las de la Metropolitana van primero: la mayoría de los pedidos son de ahí.
    REG.forEach(function (x) {
      var l = CHILE[x.t].map(function (c) { return item(c, x.t); });
      COM = x.t === 'Metropolitana' ? l.concat(COM) : COM.concat(l);
    });
    var sola = false; // la región la puso la comuna, no la persona: si cambia la comuna, cambia con ella

    // Las que calzan con lo escrito, de la más parecida a la menos: igual, igual sin artículo, empieza así o tiene
    // una palabra que empieza así («condes»).
    function buscar(s, lista) {
      var q = n(s), c = k(s), r = [[], [], [], []];
      if (q) lista.forEach(function (x) {
        var g = x.n === q ? 0 : x.k === c || (lista === REG && (' ' + q + ' ').indexOf(' ' + x.n + ' ') >= 0) ? 1
          : !x.n.indexOf(q) || !x.k.indexOf(c) ? 2 : (' ' + x.n).indexOf(' ' + q) >= 0 ? 3 : 4;
        if (r[g]) r[g].push(x);
      });
      return r[0].concat(r[1], r[2], r[3]);
    }
    // La única que puede ser, o null: «San Pedro» sin región puede ser tres, y esas no se adivinan.
    function una(s, lista) {
      var q = n(s), l = buscar(s, lista), a = l[0];
      if (lista === REG && /^(r ?m|santiago|stgo)$/.test(q)) return REG.filter(function (x) { return x.t === 'Metropolitana'; })[0];
      if (!a) return null;
      if (a.n !== q) return l.length < 2 && (a.k === k(s) || q.length > (lista === REG ? 2 : 3)) ? a : null;
      return l.some(function (x) { return x.r !== a.r && x.n.length > q.length && (!x.n.indexOf(q + ' ') || x.k === a.k); }) ? null : a;
    }
    function region() { return una(reg.value, REG); }
    function comunas(r) { return r ? COM.filter(function (x) { return x.r === r.t; }) : COM; }

    // Deja las dos casillas en orden: nombre oficial, y la región que diga la comuna si la persona no puso una.
    function ordenar() {
      if (!reg.value.trim()) sola = false;
      var r = region(), c = una(com.value, sola ? COM : comunas(r)), otra = !c && r && una(com.value, COM);
      if (c) com.value = c.t;
      if (c && (sola || !reg.value.trim())) { r = c; sola = true; }
      if (r) reg.value = r.r;
      // Cambió de región: la comuna que era de otra se elige de nuevo.
      if (otra && cambio) com.value = '';
      cambio = false;
      pintar(r);
    }
    var cambio = false, pintada = null;
    function pintar(r) {
      var cual = r ? r.r : '';
      if (cual !== pintada) {
        pintada = cual;
        while (com.lista.children.length > 1) com.lista.removeChild(com.lista.lastChild);
        (r ? [r.r] : Object.keys(CHILE)).forEach(function (x) {
          var g = r ? com.lista : com.lista.appendChild(document.createElement('optgroup'));
          if (!r) g.label = x;
          CHILE[x].forEach(function (c) { g.appendChild(new Option(c, c)); });
        });
      }
      [reg, com].forEach(function (e) { e.lista.value = e.value; if (e.lista.selectedIndex < 0) e.lista.selectedIndex = 0; });
    }
    // Eligió una, de las sugerencias o de la flecha.
    function elegir(e, x) {
      if (e === com) { if (!reg.value.trim() || (region() || {}).r !== x.r) { reg.value = x.r; sola = true; } }
      else { sola = false; cambio = true; }
      e.value = x.t;
      cerrar();
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }

    var abierta = null, marcada = -1;
    function cerrar() {
      if (!abierta) return;
      abierta.sug.hidden = true; abierta.sug.textContent = '';
      abierta.setAttribute('aria-expanded', 'false'); abierta.removeAttribute('aria-activedescendant');
      abierta = null; marcada = -1;
    }
    function sugerir(e) {
      var r = e === com && !sola ? region() : null, l = buscar(e.value, e === reg ? REG : comunas(r));
      if (!l.length) {
        // «rm» o «santiago» es la Metropolitana. Y si en su región no hay una comuna así, las del resto, con su región.
        if (e === reg) l = [una(e.value, REG)].filter(Boolean); else if (r) { l = buscar(e.value, COM); r = null; }
      }
      cerrar();
      if (!l.length || (l.length === 1 && l[0].n === n(e.value))) return;
      l.slice(0, 4).forEach(function (x, i) {
        var o = document.createElement('li'); o.id = e.id + '-s' + i; o.setAttribute('role', 'option'); o.textContent = x.t;
        if (e === com && !r) o.appendChild(document.createElement('small')).textContent = x.r;
        o.addEventListener('click', function () {
          elegir(e, x);
          // Sigue de largo a lo que falta, dentro del mismo toque (así el iPhone no cierra el teclado).
          var s = e === reg ? com : sigue;
          if (s && !s.value.trim()) s.focus();
        });
        e.sug.appendChild(o);
      });
      abierta = e; e.sug.hidden = false; e.setAttribute('aria-expanded', 'true');
      // Que el teclado no las tape.
      var v = window.visualViewport, baja = v ? e.sug.getBoundingClientRect().bottom + 8 - v.offsetTop - v.height : 0;
      if (baja > 0) (e.closest('.checkout-overlay') || document.scrollingElement).scrollTop += baja;
    }
    [[reg, 'Elegir la región de una lista'], [com, 'Elegir la comuna de una lista']].forEach(function (p) {
      var e = p[0], f = document.createElement('select'), u = document.createElement('ul');
      f.className = 'lug-f'; f.id = e.id + '-lista'; f.setAttribute('aria-label', p[1]); f.tabIndex = -1; f.autocomplete = 'off';
      f.appendChild(new Option('Elige de la lista', '')).disabled = true;
      u.className = 'lug-s'; u.id = e.id + '-s'; u.hidden = true; u.setAttribute('role', 'listbox'); u.setAttribute('aria-label', 'Sugerencias');
      e.lista = f; e.sug = u; e.parentNode.appendChild(f); e.parentNode.appendChild(u);
      e.setAttribute('role', 'combobox'); e.setAttribute('aria-autocomplete', 'list'); e.setAttribute('aria-expanded', 'false'); e.setAttribute('aria-controls', u.id);
      f.addEventListener('change', function () {
        var x = (e === reg ? REG : comunas(region())).filter(function (y) { return y.t === f.value; })[0];
        if (x) elegir(e, x);
      });
      e.addEventListener('input', function () {
        if (e === reg) { sola = false; cambio = true; }
        if (document.activeElement === e) sugerir(e);
      });
      e.addEventListener('change', function () { ordenar(); alPoner(); });
      // Se espera un poco: en algunos teléfonos la casilla se suelta antes de que el toque llegue a la sugerencia.
      e.addEventListener('blur', function () { setTimeout(function () { if (abierta === e && document.activeElement !== e) cerrar(); }, 180); });
      u.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      e.addEventListener('keydown', function (ev) {
        if (abierta !== e || ev.isComposing) return;
        var l = u.children, d = ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
        if (d) {
          ev.preventDefault();
          if (l[marcada]) l[marcada].removeAttribute('aria-selected');
          marcada = (marcada + d + l.length + (marcada < 0 && d < 0 ? 1 : 0)) % l.length;
          l[marcada].setAttribute('aria-selected', 'true'); e.setAttribute('aria-activedescendant', l[marcada].id);
        } else if (ev.key === 'Enter' && marcada >= 0) { ev.preventDefault(); ev.stopImmediatePropagation(); l[marcada].click(); }
        else if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); }
      });
    });
    document.addEventListener('pointerdown', function (ev) { if (abierta && !abierta.parentNode.contains(ev.target)) cerrar(); }, true);
    REG.forEach(function (x) { reg.lista.appendChild(new Option(x.t, x.t)); });
    pintar(null);
    return { ordenar: ordenar };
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
      var suelta = function (nivel, ej) { return { lugar: 1, autocomplete: 'address-level' + nivel, autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', maxlength: 90, placeholder: ej }; };
      dos.appendChild(campo('region', 'Región', false, suelta(1, 'Ej: Maule'))); dos.appendChild(campo('comuna', 'Comuna', false, suelta(2, 'Ej: Talca')));
      f.appendChild(dos);
      f.appendChild(campo('direccion', 'Calle, número y depto', false, { autocomplete: 'street-address', maxlength: 200, placeholder: 'Ej: Los Aromos 1234, depto 56' }));
    }
    if (falta('rut')) f.appendChild(campo('rut', 'RUT de quien recibe', true, { autocomplete: 'off', maxlength: 20 }));
    if (falta('correo')) f.appendChild(campo('correo', soloCorreo ? 'Tu correo' : 'Correo, para mandarte tu N° de seguimiento', !soloCorreo, { type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'off', spellcheck: 'false', maxlength: 254 }));
    var b = nodo('button', 'de-b', soloCorreo ? 'Guardar mi correo' : 'Enviar mis datos'), e = nodo('p', 'de-e'); b.type = 'submit'; e.setAttribute('role', 'alert');
    f.appendChild(b); f.appendChild(e); caja.appendChild(f);
    var lugar = falta('direccion') && deusLugar(d.regiones || {}, document.getElementById('de-region'), document.getElementById('de-comuna'), document.getElementById('de-direccion'), function () {
      ['region', 'comuna'].forEach(function (k) { if (document.getElementById('de-' + k).value.trim()) marcar(k, ''); });
    });
    // Lo que ya había escrito en el checkout no se escribe de nuevo (window.deusBorrador, de success.html).
    var ya = window.deusBorrador || {};
    var poner = function (id, v) { var i = document.getElementById('de-' + id); if (i && v && !i.value) i.value = String(v); };
    poner('nombre', ya['co-nombre']); poner('telefono', ya['co-fono']); poner('region', ya['sh-region']); poner('comuna', ya['sh-commune']); poner('direccion', ya['sh-address']); poner('rut', ya['co-rut']); poner('correo', ya['co-email']);
    if (lugar) lugar.ordenar();
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (b.disabled) return;
      var v = {}, malo = null, DICE = { nombre: 'Escribe el nombre y apellido.', telefono: 'Escribe tu teléfono.', region: 'Escribe tu región.', comuna: 'Escribe tu comuna.', direccion: 'Escribe tu calle y número.', correo: 'Escribe tu correo.' };
      Array.prototype.forEach.call(f.querySelectorAll('input'), function (i) { v[i.name] = i.value.trim(); });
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
