// ==UserScript==
// @name         DEUS → Starken: N° de seguimiento solos
// @namespace    https://deusbrand.cl
// @version      1.0.0
// @description  Al pagar tus envíos en Starken, le manda a cada comprador de DEUS Band su N° de seguimiento, sin tocar nada.
// @match        https://www.starken.cl/*
// @match        https://starken.cl/*
// @match        https://deusbrand.cl/admin*
// @match        https://www.deusbrand.cl/admin*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      deusbrand.cl
// @run-at       document-idle
// @updateURL    https://deusbrand.cl/deus-starken.user.js
// @downloadURL  https://deusbrand.cl/deus-starken.user.js
// ==/UserScript==

/* Pedido del dueño (15-dic-2026): «quiero que se haga en automático». Al pagar
   en «Paga en línea», Starken no manda el correo con las etiquetas, así que la
   tienda no se enteraba de los N°. Este script:
   1. En el panel de DEUS (deusbrand.cl/admin) toma la clave del panel, una vez.
   2. En starken.cl va anotando los envíos del carro (N° de orden de flete,
      destinatario, comuna y si es «Pagar ahora» o «Pagar después»).
   3. Cuando Starken muestra que el pago salió, manda a deusbrand.cl los que
      pagaste ahora (nunca los «Pagar después»: esos son por pagar), y la tienda
      le manda a cada comprador su N° si calza con UN pedido pagado.
   No guarda ni manda nada más (ni RUT, ni teléfonos, ni direcciones). */
(function () {
  'use strict';
  var API = 'https://deusbrand.cl/admin/starken/pagados';
  var ESPERA = 8; // segundos para cancelar antes de mandar

  /* 1. En el panel: guardar la clave para usarla desde starken.cl. */
  if (/deusbrand\.cl$/.test(location.hostname)) {
    var tomar = function () {
      try {
        var k = localStorage.getItem('deus-admin-key') || '';
        if (k && k !== GM_getValue('clave', '')) GM_setValue('clave', k);
      } catch (e) { /* sin acceso */ }
    };
    tomar();
    setInterval(tomar, 5000);
    return;
  }

  var OF = /\b(\d{9,10})\b/;
  function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ¿Este envío del carro dice «pagar después» (por pagar)? Por sus datos o por el botón marcado en la página. */
  function despuesEnDatos(it) {
    var si = false;
    Object.keys(it || {}).forEach(function (k) {
      var v = it[k];
      if (/despu|later|porpagar|por_pagar|alDestino|destino_paga/i.test(k) && v === true) si = true;
      if (/pag|pay|tipo/i.test(k) && typeof v === 'string' && /despu|later|por\s*pagar|destino/i.test(v)) si = true;
    });
    return si;
  }
  function comunaDe(it) {
    var c = '';
    Object.keys(it || {}).forEach(function (k) {
      if (!c && /comuna|commune|ciudad.*dest|destino.*ciudad/i.test(k) && typeof it[k] === 'string') c = it[k];
    });
    return norm(c).slice(0, 40);
  }

  /* El carro de Starken (lo mismo que lee el marcador «DEUS → Starken»). */
  function carro() {
    try {
      var f = JSON.parse(sessionStorage.getItem('preemision_flow') || 'null');
      var l = f && Array.isArray(f.items) ? f.items : [];
      return l.filter(function (it) { return it && it.ordenFlete; }).map(function (it) {
        return { of: String(it.ordenFlete).replace(/\D/g, ''), destinatario: norm(it.destinatario).slice(0, 60), comuna: comunaDe(it), despues: despuesEnDatos(it) };
      });
    } catch (e) { return []; }
  }

  /* La tabla de «Paga en línea»: cada fila con su N°, el destinatario (la línea que sigue al N°)
     y cuál de los dos botones está marcado. */
  function activo(el) {
    if (!el) return false;
    if (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true' || el.checked) return true;
    var cl = (el.getAttribute('class') || '') + ' ' + ((el.parentNode && el.parentNode.getAttribute && el.parentNode.getAttribute('class')) || '');
    if (/(^|[\s_-])(active|selected|checked|is-active)(\s|$)/i.test(cl)) return true;
    var bg = getComputedStyle(el).backgroundColor || '';
    var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(bg);
    return !!(m && (m[4] === undefined || Number(m[4]) > 0.3) && Number(m[2]) > Number(m[1]) + 30 && Number(m[2]) > Number(m[3]) + 10);
  }
  function filasDeLaPagina() {
    var out = {};
    var botones = Array.prototype.filter.call(document.querySelectorAll('button, label, a, span, div'), function (b) {
      return /^pagar ahora$/i.test(norm(b.textContent));
    });
    botones.forEach(function (ahora) {
      var fila = ahora;
      for (var i = 0; i < 8 && fila && fila.parentNode; i++) {
        fila = fila.parentNode;
        var t = fila.innerText || '';
        var ofs = t.match(/\b\d{9,10}\b/g) || [];
        if (ofs.length === 1 && /\$\s?\d/.test(t)) break;
        if (ofs.length > 1) { fila = null; break; }
      }
      if (!fila || !fila.innerText) return;
      var lineas = fila.innerText.split('\n').map(norm).filter(Boolean);
      var i2 = -1;
      lineas.forEach(function (l, j) { if (i2 < 0 && OF.test(l) && l.replace(/\D/g, '').length === l.replace(/\s/g, '').length) i2 = j; });
      if (i2 < 0) return;
      var of = lineas[i2].replace(/\D/g, '');
      var dest = lineas[i2 + 1] || '';
      if (/domicilio|sucursal|^\d/i.test(dest)) dest = '';
      var com = '';
      lineas.forEach(function (l) { var m = /domicilio:.*,\s*([^,]+)$/i.exec(l); if (m) com = m[1]; });
      var despues = Array.prototype.filter.call(fila.querySelectorAll('button, label, a, span, div'), function (b) { return /^pagar\s+despu\S*$/i.test(norm(b.textContent)); })[0];
      var ahoraSi = activo(ahora), despuesSi = activo(despues);
      out[of] = { of: of, destinatario: dest.slice(0, 60), comuna: norm(com).slice(0, 40), despues: despuesSi && !ahoraSi, sabe: ahoraSi !== despuesSi, tabla: true };
    });
    return out;
  }

  /* 2. Ir anotando lo que hay en el carro mientras armas y pagas. */
  function anotar() {
    var guardado = GM_getValue('carro', null) || { t: 0, l: {} };
    if (Date.now() - guardado.t > 6 * 3600000) guardado = { t: 0, l: {} };
    var cambio = false;
    carro().forEach(function (e) {
      var v = guardado.l[e.of] || {};
      guardado.l[e.of] = { of: e.of, destinatario: e.destinatario || v.destinatario || '', comuna: e.comuna || v.comuna || '', despues: e.despues || (v.sabe ? v.despues : false), sabe: v.sabe || e.despues, tabla: !!v.tabla };
      cambio = true;
    });
    var pag = filasDeLaPagina();
    Object.keys(pag).forEach(function (of) {
      var e = pag[of], v = guardado.l[of] || {};
      guardado.l[of] = { of: of, destinatario: v.destinatario || e.destinatario, comuna: v.comuna || e.comuna, despues: e.sabe ? e.despues : !!v.despues, sabe: e.sabe || !!v.sabe, tabla: true };
      cambio = true;
    });
    if (cambio) { guardado.t = Date.now(); GM_setValue('carro', guardado); }
    return guardado;
  }

  /* 3. ¿Ya salió el pago? Starken lleva a /done/pay («Pago exitoso»). */
  function pagoListo() {
    if (/\/done\/pay/i.test(location.pathname)) return true;
    var t = document.body ? (document.body.innerText || '') : '';
    return /pago\s+exitoso/i.test(t);
  }

  function caja(html, color) {
    var a = document.getElementById('deus-solos');
    if (!a) {
      a = document.createElement('div');
      a.id = 'deus-solos';
      a.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:380px;padding:14px 16px;border-radius:12px;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3)';
      document.body.appendChild(a);
    }
    a.style.background = color || '#0a7d2c';
    a.innerHTML = html;
    return a;
  }
  var B = 'margin:8px 8px 0 0;background:#fff;color:#0a7d2c;border:0;border-radius:8px;padding:6px 12px;font:700 13px system-ui,sans-serif;cursor:pointer';

  var enCurso = false;
  function mandar(lista) {
    var clave = GM_getValue('clave', '');
    if (!clave) {
      caja('<b>DEUS · falta conectar</b><br>Abre una vez el panel de DEUS (deusbrand.cl/admin) en este Chrome y vuelve a esta página: así mando los N° de seguimiento solos.', '#a15c00');
      enCurso = false;
      return;
    }
    caja('<b>DEUS</b> · mandando los N° de seguimiento…');
    GM_xmlhttpRequest({
      method: 'POST',
      url: API + '?clave=' + encodeURIComponent(clave),
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ envios: lista.map(function (e) { return { of: e.of, destinatario: e.destinatario, comuna: e.comuna }; }) }),
      timeout: 60000,
      onload: function (r) {
        var d = {};
        try { d = JSON.parse(r.responseText || '{}'); } catch (e) {}
        if (r.status === 403) { GM_setValue('clave', ''); caja('<b>DEUS</b> · la clave del panel cambió. Abre el panel de DEUS una vez y vuelve aquí.', '#a15c00'); enCurso = false; return; }
        if (r.status >= 300 || !d.ok) { caja('<b>DEUS</b> · no se pudo: ' + esc(d.error || ('error ' + r.status)) + '<br>Recarga esta página para reintentar.', '#b3261e'); enCurso = false; return; }
        var hechos = GM_getValue('hechos', []);
        GM_setValue('hechos', hechos.concat(lista.map(function (e) { return e.of; })).slice(-300));
        var env = d.enviados || [], dud = d.dudosos || [];
        var resto = lista.length - env.length - dud.length;
        caja('<b>DEUS · listo</b><br>📧 ' + env.length + (env.length === 1 ? ' comprador recibió' : ' compradores recibieron') + ' su N° de seguimiento.' +
          (dud.length ? '<br>⚠ ' + dud.length + ' calzan con más de un pedido: revísalos en Pedidos y usa «Avisar al cliente».' : '') +
          (d.motivo === 'fuera de horario' ? '<br>🌙 Es tarde: los correos salen solos desde las 9:00.' :
            resto > 0 ? '<br>' + resto + ' no calzaron con un pedido pagado de la tienda (o ya estaban avisados).' : '') +
          '<br><button id="deus-solos-ok" style="' + B + '">Cerrar</button>');
        var ok = document.getElementById('deus-solos-ok');
        if (ok) ok.onclick = function () { var a = document.getElementById('deus-solos'); if (a) a.remove(); };
      },
      onerror: function () { caja('<b>DEUS</b> · no hubo conexión con deusbrand.cl. Recarga esta página para reintentar.', '#b3261e'); enCurso = false; },
      ontimeout: function () { caja('<b>DEUS</b> · deusbrand.cl tardó demasiado. Recarga esta página para reintentar.', '#b3261e'); enCurso = false; }
    });
  }

  function revisar() {
    var g = anotar();
    if (enCurso || !pagoListo()) return;
    var hechos = GM_getValue('hechos', []);
    /* Solo los que siguen en pantalla o en el carro de Starken al pagar (si no queda ninguno a la
       vista, los anotados en la última media hora). */
    var vista = carro().map(function (e) { return e.of; }).concat(Object.keys(filasDeLaPagina()));
    if (!vista.length && Date.now() - g.t > 30 * 60000) return;
    var lista = Object.keys(g.l).map(function (k) { return g.l[k]; }).filter(function (e) {
      return e.of && e.destinatario && !e.despues && hechos.indexOf(e.of) < 0 && (!vista.length || vista.indexOf(e.of) >= 0);
    });
    /* En la tabla de «Paga en línea», si no se supo cuál de los dos botones estaba marcado, no se manda:
       solo se avisan los que de verdad pagaste ahora (de contado). */
    var sinSaber = lista.filter(function (e) { return e.tabla && !e.sabe; });
    lista = lista.filter(function (e) { return !(e.tabla && !e.sabe); });
    if (sinSaber.length && !lista.length) {
      enCurso = true;
      GM_setValue('hechos', hechos.concat(sinSaber.map(function (e) { return e.of; })).slice(-300));
      caja('<b>DEUS</b> · no supe si pagaste ahora ' + sinSaber.length + (sinSaber.length === 1 ? ' envío' : ' envíos') + ' (' + sinSaber.map(function (e) { return esc(e.destinatario); }).join(', ') + '): no mandé su N°. Avísales desde Pedidos con «Avisar al cliente».', '#a15c00');
      return;
    }
    if (!lista.length) return;
    enCurso = true;
    var n = ESPERA, cancelado = false;
    if (sinSaber.length) GM_setValue('hechos', hechos.concat(sinSaber.map(function (e) { return e.of; })).slice(-300));
    hechos = GM_getValue('hechos', []);
    function pintar() {
      caja('<b>DEUS · pago listo</b><br>Le mando su N° de seguimiento a ' + lista.length + (lista.length === 1 ? ' comprador' : ' compradores') + ' en ' + n + ' s:<br>' +
        lista.map(function (e) { return '· ' + esc(e.destinatario) + ' · N° ' + esc(e.of); }).join('<br>') +
        (sinSaber.length ? '<br>⚠ No mando el de ' + sinSaber.map(function (e) { return esc(e.destinatario); }).join(', ') + ': no supe si lo pagaste ahora.' : '') +
        '<br><button id="deus-solos-ya" style="' + B + '">Mandar ya</button><button id="deus-solos-no" style="' + B + '">No mandar</button>');
      document.getElementById('deus-solos-ya').onclick = function () { cancelado = true; mandar(lista); };
      document.getElementById('deus-solos-no').onclick = function () {
        cancelado = true;
        GM_setValue('hechos', hechos.concat(lista.map(function (e) { return e.of; })).slice(-300));
        caja('<b>DEUS</b> · no mandé nada. Puedes avisarles desde Pedidos con «Avisar al cliente».<br><button id="deus-solos-ok" style="' + B + '">Cerrar</button>', '#555');
        document.getElementById('deus-solos-ok').onclick = function () { var a = document.getElementById('deus-solos'); if (a) a.remove(); };
      };
    }
    pintar();
    var reloj = setInterval(function () {
      if (cancelado) { clearInterval(reloj); return; }
      n--;
      if (n <= 0) { clearInterval(reloj); cancelado = true; mandar(lista); } else pintar();
    }, 1000);
  }

  revisar();
  setInterval(revisar, 1500);
})();
