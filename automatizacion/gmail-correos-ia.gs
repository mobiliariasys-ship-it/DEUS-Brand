/***********************************************************************
 * DEUS BAND · Los correos que te llegan, para la IA DEUS del panel
 * ---------------------------------------------------------------------
 * Cada 10 minutos este script mira los correos NUEVOS de tu bandeja de
 * entrada y le manda al panel, de cada uno: de quién es, el asunto, la
 * fecha y un extracto (los primeros 700 caracteres). Nada más: ni
 * adjuntos ni el correo completo. La IA DEUS los lee y te avisa en el
 * chat del panel si alguno necesita algo (un cliente preguntando por su
 * pedido, un reclamo de Mercado Libre, el SII, un proveedor…).
 *
 * La IA NUNCA responde ni borra correos: solo los lee y te dice qué hacer.
 * El panel guarda como mucho 14 días y 150 correos.
 * No se mandan Promociones ni Social, ni los correos que envías tú.
 *
 * ─────────────────  CÓMO INSTALARLO (una sola vez)  ─────────────────
 * 1. Entra a  https://script.google.com  con tu cuenta de Gmail.
 * 2. "Nuevo proyecto" → borra todo y pega ESTE archivo completo.
 * 3. En CONFIG (abajo) pon tu CLAVE (la misma STOCK_KEY de Render, la
 *    que usas para entrar al panel).
 * 4. Guarda. Arriba elige la función "instalar" y presiona ▶ Ejecutar.
 *    (Te pedirá permisos de Gmail: acepta con tu cuenta.)
 *    Eso manda los correos de las últimas 24 horas y deja programado que
 *    se revise solo cada 10 minutos. Listo.
 * Para apagarlo: elige "desinstalar" y ▶ Ejecutar.
 ***********************************************************************/

// ═══════════════════════════  CONFIG  ═══════════════════════════
var CONFIG = {
  // Backend (déjalo así)
  URL: 'https://deus-band.onrender.com/admin/correos',

  // MISMA clave que tienes en Render como STOCK_KEY
  CLAVE: 'PON_AQUI_TU_STOCK_KEY',

  // Remitentes o palabras del asunto que NO quieres que lea la IA
  // (por ejemplo, tu banco personal). En minúsculas.
  EXCLUIR: [],

  // Cuánto mirar hacia atrás la primera vez.
  HORAS_PRIMERA_VEZ: 24
};
// ═══════════════════════════════════════════════════════════════

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'enviarCorreos') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('enviarCorreos').timeBased().everyMinutes(10).create();
  enviarCorreos();
  Logger.log('Instalado: la IA DEUS recibe tus correos nuevos cada 10 minutos.');
}

function desinstalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'enviarCorreos') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Apagado: la IA DEUS ya no recibe tus correos.');
}

function enviarCorreos() {
  var props = PropertiesService.getScriptProperties();
  var desde = Number(props.getProperty('ULTIMO')) || (Date.now() - CONFIG.HORAS_PRIMERA_VEZ * 3600000);
  var yo = (Session.getActiveUser().getEmail() || '').toLowerCase();
  var query = 'in:inbox -category:promotions -category:social after:' + Math.floor(desde / 1000);
  var hilos = GmailApp.search(query, 0, 30);
  var correos = [];

  hilos.forEach(function (hilo) {
    var etiquetas = hilo.getLabels().map(function (l) { return l.getName(); });
    hilo.getMessages().forEach(function (m) {
      var t = m.getDate().getTime();
      if (t <= desde) return;
      var de = m.getFrom() || '';
      var asunto = m.getSubject() || '';
      var bajo = (de + ' ' + asunto).toLowerCase();
      if (yo && de.toLowerCase().indexOf(yo) >= 0) return;
      if (CONFIG.EXCLUIR.some(function (x) { return x && bajo.indexOf(String(x).toLowerCase()) >= 0; })) return;
      correos.push({
        id: m.getId(),
        fecha: m.getDate().toISOString(),
        de: de,
        asunto: asunto,
        extracto: (m.getPlainBody() || '').replace(/\s+/g, ' ').slice(0, 700),
        etiquetas: etiquetas,
        t: t
      });
    });
  });

  if (!correos.length) return;
  // De a 40, los más viejos primero: si hay más, van en la vuelta siguiente.
  correos.sort(function (a, b) { return a.t - b.t; });
  var lote = correos.slice(0, 40);
  var masNuevo = lote[lote.length - 1].t;
  lote.forEach(function (c) { delete c.t; });
  var r = UrlFetchApp.fetch(CONFIG.URL + '?clave=' + encodeURIComponent(CONFIG.CLAVE), {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ correos: lote }),
    muteHttpExceptions: true
  });
  // Si el servidor estaba dormido o falló, no se avanza: se reintenta en 10 minutos.
  if (r.getResponseCode() === 200) {
    props.setProperty('ULTIMO', String(masNuevo));
    Logger.log('Enviados %s correos a la IA DEUS.', lote.length);
  } else {
    Logger.log('El panel respondió %s: se reintenta en la próxima vuelta. %s', r.getResponseCode(), r.getContentText().slice(0, 200));
  }
}
