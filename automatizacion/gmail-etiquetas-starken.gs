/***********************************************************************
 * DEUS BAND · Los N° de seguimiento de Starken, solos
 * ---------------------------------------------------------------------
 * Cuando creas envíos en Starken te llega el correo "Solicitud creada"
 * con los N° de orden de flete y un PDF con las etiquetas. El correo no
 * dice de quién es cada número: eso está solo en las etiquetas.
 *
 * Cada 10 minutos este script busca esos correos y le manda al panel el
 * PDF de etiquetas (y los N° que trae el correo). El servidor lee cada
 * etiqueta (N° de orden de flete, destinatario, comuna, fecha de entrega)
 * y le anota el N° de seguimiento a su pedido: sale en Pedidos y la IA
 * DEUS te lo dice cuando le preguntas ("¿número de seguimiento de …?").
 *
 * La primera vez revisa los últimos 150 días, así quedan TODOS los envíos.
 * No manda ningún otro correo, no responde ni borra nada. El servidor no
 * guarda el PDF ni el RUT, teléfono o dirección de las etiquetas.
 *
 * ─────────────────  CÓMO INSTALARLO (una sola vez)  ─────────────────
 * 1. Entra a  https://script.google.com  con tu cuenta de Gmail (desde el
 *    PC es más fácil).
 * 2. "Nuevo proyecto" → borra todo y pega ESTE archivo completo.
 * 3. En CONFIG (abajo) pon tu CLAVE (la misma STOCK_KEY de Render, la
 *    que usas para entrar al panel).
 * 4. Guarda. Arriba elige la función "instalar" y presiona ▶ Ejecutar.
 *    (Te pedirá permisos de Gmail: acepta con tu cuenta.)
 *    Eso manda las etiquetas de los últimos 150 días y deja programado
 *    que se revise solo cada 10 minutos. Si eran muchas, lo que falte
 *    sigue solo en las vueltas siguientes. Listo.
 * Para apagarlo: elige "desinstalar" y ▶ Ejecutar.
 ***********************************************************************/

// ═══════════════════════════  CONFIG  ══════════════════════════
var CONFIG_ETIQUETAS = {
  // Backend (déjalo así)
  URL: 'https://deus-band.onrender.com/admin/starken/etiquetas',

  // MISMA clave que tienes en Render como STOCK_KEY
  CLAVE: 'PON_AQUI_TU_STOCK_KEY',

  // Cuánto mirar hacia atrás: la primera vez y en cada vuelta.
  DIAS_PRIMERA_VEZ: 150,
  DIAS: 7,

  // Etiqueta de Gmail para los correos ya mandados (no se repiten).
  ETIQUETA: 'DEUS-Etiquetas'
};
// ═══════════════════════════════════════════════════════════════

function instalar() {
  if (!GmailApp.getUserLabelByName(CONFIG_ETIQUETAS.ETIQUETA)) GmailApp.createLabel(CONFIG_ETIQUETAS.ETIQUETA);
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'revisarEtiquetasStarken') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarEtiquetasStarken').timeBased().everyMinutes(10).create();
  PropertiesService.getScriptProperties().setProperty('primeraVez', 'si');
  revisarEtiquetasStarken();
  Logger.log('Instalado: los N° de seguimiento de Starken llegan solos al panel cada 10 minutos.');
}

function desinstalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'revisarEtiquetasStarken') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Apagado: las etiquetas de Starken ya no se mandan al panel.');
}

function revisarEtiquetasStarken() {
  var props = PropertiesService.getScriptProperties();
  var primera = props.getProperty('primeraVez') === 'si';
  var dias = primera ? CONFIG_ETIQUETAS.DIAS_PRIMERA_VEZ : CONFIG_ETIQUETAS.DIAS;
  var label = GmailApp.getUserLabelByName(CONFIG_ETIQUETAS.ETIQUETA) || GmailApp.createLabel(CONFIG_ETIQUETAS.ETIQUETA);
  var query = 'from:starken.cl subject:"Solicitud creada" has:attachment newer_than:' + dias + 'd -label:' + CONFIG_ETIQUETAS.ETIQUETA;
  var hilos = GmailApp.search(query, 0, 30);
  var inicio = Date.now(), mandados = 0, sinTiempo = false, fallo = false;

  for (var i = 0; i < hilos.length && !sinTiempo; i++) {
    var msgs = hilos[i].getMessages(), todoOk = true;
    for (var j = 0; j < msgs.length; j++) {
      // Apps Script corta a los 6 minutos: lo que falte va en la próxima vuelta.
      if (Date.now() - inicio > 4.5 * 60 * 1000) { sinTiempo = true; todoOk = false; break; }
      var msg = msgs[j];
      if (!/starken/i.test(msg.getFrom()) || !/solicitud creada/i.test(msg.getSubject())) continue;
      var pdfs = msg.getAttachments().filter(function (a) {
        return /pdf/i.test(a.getContentType()) || /\.pdf$/i.test(a.getName());
      });
      for (var k = 0; k < pdfs.length; k++) {
        var ok = mandarEtiquetas(msg.getId() + (k ? '-' + k : ''), msg.getDate().toISOString(), msg.getPlainBody(), pdfs[k]);
        if (ok) mandados++; else todoOk = false;
      }
    }
    if (todoOk) hilos[i].addLabel(label);   // mandado: no se repite
    else fallo = true;
  }
  // La primera vez sigue mirando 150 días hasta que no quede nada sin mandar.
  if (primera && !sinTiempo && !fallo && hilos.length < 30) props.deleteProperty('primeraVez');
  Logger.log('Etiquetas de Starken mandadas al panel: %s', mandados);
}

function mandarEtiquetas(id, fecha, texto, pdf) {
  try {
    var resp = UrlFetchApp.fetch(CONFIG_ETIQUETAS.URL + '?clave=' + encodeURIComponent(CONFIG_ETIQUETAS.CLAVE), {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({ id: id, fecha: fecha, texto: String(texto || '').slice(0, 20000), pdf: Utilities.base64Encode(pdf.getBytes()) })
    });
    var code = resp.getResponseCode();
    if (code !== 200) Logger.log('El panel respondió %s: %s', code, resp.getContentText().slice(0, 300));
    // 400 = ese adjunto no sirve (no es un PDF de etiquetas): no se reintenta.
    return code === 200 || code === 400;
  } catch (err) {
    Logger.log('No se pudo llamar al panel: %s', err);
    return false;
  }
}
