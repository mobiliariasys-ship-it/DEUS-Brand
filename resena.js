// La página donde un comprador deja su reseña (resena.html), desde el correo que le llega cuando su banda ya está en
// su casa (pedido del dueño, 27-dic-2026: «agradeciendo por su compra y con la opción de enviar una foto»). El link
// trae después del «#» su pedido, la clave de ESE pedido, cómo aparece su nombre y, si tocó una, cuántas estrellas.
// El servidor (routes/resena.js) solo contesta si el link sirve y si ya la mandó. La reseña queda por aprobar.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var q; try { q = new URLSearchParams(location.hash.replace(/^#/, '')); } catch (e) { q = { get: function () { return null; } }; }
  var ref = { p: q.get('p') || '', k: q.get('k') || '' };
  var form = $('r-form'), titulo = $('r-titulo'), texto = $('r-texto'), otra = $('r-otra'), est = $('r-est');
  var elegidas = 0, foto = null, turno = 0, preparando = Promise.resolve();
  var DICEN = ['Toca las estrellas', 'Mala', 'Regular', 'Buena', 'Muy buena', '¡Excelente!'];
  var ESTRELLA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>';

  function pedir(ruta, cuerpo, ms) {
    var c = window.AbortController ? new AbortController() : null, t = c && setTimeout(function () { c.abort(); }, ms || 20000);
    return fetch((window.DEUS_API_BASE || '').replace(/\/$/, '') + ruta, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(cuerpo), signal: c ? c.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { clearTimeout(t); return { ok: r.ok, estado: r.status, j: j }; });
    }, function (e) { clearTimeout(t); throw e; });
  }
  function decir(h, p, boton, fn) {
    titulo.textContent = h; texto.textContent = p;
    otra.hidden = !boton; otra.textContent = boton || ''; otra.onclick = fn || null;
  }
  // El error va bajo su campo. Sin texto, lo borra.
  function marcar(campo, t) {
    var m = { estrellas: ['r-est-e', null], foto: ['r-foto-e', 'r-foto-c'], texto: ['r-op-e', 'r-op-c'] }[campo];
    if (!m) { $('r-e').textContent = t; return; }
    $(m[0]).textContent = t;
    if (m[1]) $(m[1]).classList.toggle('mal', !!t);
    if (campo === 'texto') { if (t) $('r-op').setAttribute('aria-invalid', 'true'); else $('r-op').removeAttribute('aria-invalid'); }
  }

  /* ── Estrellas ── */
  function pintar(n) {
    elegidas = n;
    Array.prototype.forEach.call(est.querySelectorAll('label'), function (l, i) { l.classList.toggle('on', i < n); });
    $('r-est-t').textContent = DICEN[n];
    if (n) marcar('estrellas', '');
  }
  for (var i = 1; i <= 5; i++) (function (n) {
    var r = document.createElement('input'), l = document.createElement('label');
    r.type = 'radio'; r.name = 'estrellas'; r.id = 'r-e' + n; r.value = n; r.setAttribute('aria-label', n + (n === 1 ? ' estrella' : ' estrellas') + ' de 5: ' + DICEN[n]);
    l.htmlFor = r.id; l.innerHTML = ESTRELLA;
    r.addEventListener('change', function () { pintar(n); });
    est.appendChild(r); est.appendChild(l);
  })(i);
  var deInicio = Number(q.get('e'));
  if (deInicio >= 1 && deInicio <= 5 && deInicio % 1 === 0) { $('r-e' + deInicio).checked = true; pintar(deInicio); }

  /* ── Foto: se achica acá, así sube rápido con datos del celular. Pasarla por el canvas además le borra los datos
     ocultos (la ubicación donde se sacó). De a la mitad, para que no quede serruchada. ── */
  var LADOS = [1600, 1280], CALIDADES = [0.88, 0.78], MAX = 2.2 * 1024 * 1024; // el servidor acepta hasta 3 MB
  function lienzo(w, h) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    return c;
  }
  function escalar(img, w, h) {
    var src = img, sw = img.naturalWidth, sh = img.naturalHeight;
    while (sw / 2 >= w && sh / 2 >= h) {
      var t = lienzo(Math.round(sw / 2), Math.round(sh / 2));
      t.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
      if (src !== img) src.width = src.height = 0;
      src = t; sw = t.width; sh = t.height;
    }
    var c = lienzo(w, h), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
    if (src !== img) src.width = src.height = 0;
    return c;
  }
  function achicar(file) {
    return new Promise(function (ok, mal) {
      var url = URL.createObjectURL(file), img = new Image(), soltar = function () { URL.revokeObjectURL(url); };
      img.onload = function () {
        try {
          var lado = Math.max(img.naturalWidth, img.naturalHeight), d = '';
          if (!lado) throw new Error();
          for (var i = 0; i < LADOS.length; i++) {
            var k = Math.min(1, LADOS[i] / lado), c = escalar(img, Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k)));
            for (var j = 0; j < CALIDADES.length; j++) {
              d = c.toDataURL('image/jpeg', CALIDADES[j]);
              if (d.length * 0.75 <= MAX) break;
            }
            c.width = c.height = 0;
            if (d.length * 0.75 <= MAX) break;
          }
          if (d.indexOf('data:image/jpeg') !== 0) throw new Error();
          ok(d);
        } catch (e) { mal(new Error('No pudimos preparar esa foto. Prueba con otra.')); }
        soltar();
      };
      img.onerror = function () { soltar(); mal(new Error('Esa foto no se puede abrir aquí. Prueba con otra, o mándala respondiendo el correo.')); };
      img.src = url;
    });
  }
  function verFoto(d) {
    foto = d;
    $('r-foto-l').hidden = !!d; $('r-foto-v').hidden = !d;
    if (d) $('r-foto-i').src = d; else $('r-foto-i').removeAttribute('src');
  }
  $('r-foto').addEventListener('change', function () {
    var f = this.files && this.files[0], n = ++turno;
    if (!f) return;
    marcar('foto', ''); $('r-foto-l').querySelector('b').textContent = 'Preparando tu foto…';
    preparando = achicar(f).then(function (d) { if (n === turno) verFoto(d); }, function (e) { if (n === turno) { verFoto(null); marcar('foto', e.message); } })
      .then(function () { if (n === turno) { $('r-foto-l').querySelector('b').textContent = 'Agrega tu foto'; $('r-foto').value = ''; } });
  });
  $('r-foto-otra').onclick = function () { $('r-foto').click(); };
  $('r-foto-no').onclick = function () { turno++; verFoto(null); $('r-foto').focus(); };

  /* ── Enviar ── */
  $('r-nombre').value = String(q.get('n') || '').slice(0, 60);
  $('r-op').addEventListener('input', function () { marcar('texto', ''); });
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var b = $('r-enviar'), op = $('r-op').value.trim();
    if (b.disabled) return;
    marcar('', '');
    marcar('estrellas', elegidas ? '' : 'Toca las estrellas que le das.');
    marcar('texto', op.length >= 3 ? '' : 'Cuéntanos en una línea cómo te ha ido.');
    if (!elegidas) { $('r-e5').focus({ preventScroll: true }); est.scrollIntoView({ block: 'center' }); return; }
    if (op.length < 3) { $('r-op').focus(); return; }
    b.disabled = true; b.textContent = 'Enviando…';
    var volver = function () { b.disabled = false; b.textContent = 'Enviar mi reseña'; };
    preparando.then(function () {
      return pedir('/resena/enviar', { p: ref.p, k: ref.k, estrellas: elegidas, texto: op, autor: $('r-nombre').value.trim(), foto: foto }, 90000);
    }).then(function (x) {
      if (x.ok) { gracias(x.j.yaEnvio); return; }
      volver();
      if (x.j.campo && /^(estrellas|foto|texto)$/.test(x.j.campo)) marcar(x.j.campo, x.j.error);
      else marcar('', x.j.error || 'No pudimos guardarla. Intenta de nuevo.');
    }).catch(function () { volver(); marcar('', 'Se cortó la conexión. Tu reseña sigue escrita: intenta de nuevo.'); });
  });
  function gracias(yaEstaba) {
    form.hidden = true;
    if (yaEstaba) decir('Ya tenemos tu reseña', '¡Gracias! Si quieres cambiarla, escríbenos por WhatsApp.');
    else decir('¡Gracias por tu reseña!', elegidas <= 3 ? 'La vamos a leer. Si algo no anda bien, escríbenos por WhatsApp y te ayudamos.'
      : foto ? 'Tu foto ayuda a otras personas a decidirse. La leemos antes de publicarla en deusbrand.cl.' : 'Ayuda a otras personas a decidirse. La leemos antes de publicarla en deusbrand.cl.');
    window.scrollTo(0, 0); titulo.focus({ preventScroll: true });
  }

  /* ── Al abrir ── */
  function mostrar() { decir('¿Cómo te ha ido con tu DEUS Band?', 'Gracias por tu compra. Te toma un minuto.'); form.hidden = false; }
  function partir() {
    if (!ref.p || !ref.k) { decir('Este link está incompleto', 'Ábrelo de nuevo desde tu correo, o responde ese correo con tu foto y tu opinión.'); return; }
    decir('¿Cómo te ha ido con tu DEUS Band?', 'Abriendo tu reseña…');
    pedir('/resena/pedido', ref).then(function (x) {
      if (x.ok && !x.j.yaEnvio) mostrar();
      else if (x.ok && x.j.cambia) decir('Ya nos llegó tu reseña', '¡Gracias! Si quieres, mándala de nuevo: reemplaza la anterior.', 'Cambiarla o agregar una foto', mostrar);
      else if (x.ok) decir('Ya tenemos tu reseña', '¡Gracias! Si quieres cambiarla, escríbenos por WhatsApp.');
      else if (x.estado === 404) decir('Este link está incompleto', 'Ábrelo de nuevo desde tu correo, o responde ese correo con tu foto y tu opinión.');
      else decir('No pudimos abrirla', (x.j && x.j.error) || 'Intenta de nuevo en un momento.', 'Intentar de nuevo', partir);
    }).catch(function () { decir('No pudimos abrirla', 'Revisa tu conexión e intenta de nuevo.', 'Intentar de nuevo', partir); });
  }
  partir();
})();
