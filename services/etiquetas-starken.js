'use strict';
// Los N° de seguimiento de TODOS los envíos de Starken, solos (pedido del
// dueño, 5-dic-2026: «quiero que me dé el de todos y se actualice solo cuando
// se haga un envío nuevo»).
//
// El problema: el dueño crea los envíos en tanda (9 de una vez) y el correo
// «Solicitud creada» de Starken trae los N° de orden de flete (OF) sin decir
// de quién es cada uno. Los nombres vienen solo en el PDF de etiquetas
// adjunto, y como imágenes (sin texto).
//
// Cómo se arregla: el script de su Gmail (automatizacion/gmail-etiquetas-
// starken.gs) manda acá cada correo «Solicitud creada» con su PDF. Claude lee
// cada etiqueta (OF, destinatario, comuna de destino, emisión y entrega
// estimada) y se comprueba contra los N° que trae el propio correo: un número
// que no esté en el correo no se anota. Los envíos quedan junto a los del
// Dashboard de envíos (services/envios-starken.js), así que salen en Pedidos
// y la IA DEUS los encuentra por el nombre (buscar_pedido / envios_starken).
//
// Nunca se guardan RUT, teléfonos ni direcciones, ni el PDF después de leerlo.
// Los PDF esperan su turno en claves aparte y se leen de a uno; si la lectura
// falla, se reintenta cada 10 minutos (hasta 5 veces) y después se le avisa a
// la IA.

const ESTADO = 'starken-etiquetas.json';
const pdfClave = id => 'starken-etiqueta-' + id + '.json';
const MAX_PDF_BYTES = 9 * 1024 * 1024;
const MAX_INTENTOS = 5;
const MAX_HECHOS = 400;
const MAX_FALLIDOS = 20;
const NUEVA_MS = 2 * 86400000;     // una tanda de los últimos 2 días se le cuenta a la IA (las viejas, no)
const OF = /^\d{8,10}$/;

class ErrorEtiquetas extends Error {}

const corto = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
// «VICTOR SIN» → «Victor Sin»; «DE LA FUENTE» → «de la Fuente».
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'van', 'von', 'da', 'di']);
function nombrePropio(s) {
  return corto(s, 60).toLowerCase().split(' ').map((w, i) => (i > 0 && PARTICULAS.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// Los N° de orden de flete que trae el cuerpo del correo («N° 284482812»).
function ofsDelCorreo(texto) {
  const t = String(texto || '').replace(/&nbsp;/gi, ' ').replace(/ /g, ' ');
  const out = new Set();
  const re = /N\s*[°º.o]\s*(\d{8,10})\b/gi;
  let m;
  while ((m = re.exec(t))) out.add(m[1]);
  return [...out];
}

// La respuesta de Claude, como JSON con esquema (salida estructurada: con
// Claude Opus 5.5 forzar una herramienta da error 400).
const ESQUEMA = {
  type: 'object',
  properties: {
    etiquetas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          of: { type: 'string', description: 'El N° de orden de flete: el número grande junto a «O.F.» (9 dígitos, solo dígitos).' },
          destinatario: { type: 'string', description: 'El nombre después de «DESTINATARIO:» (no el REMITENTE).' },
          comuna: { type: 'string', description: 'La comuna de destino: el final de «DIRECCIÓN:» (p. ej. «CHILLAN»), sin región ni «DOMICILIO».' },
          emision: { type: 'string', description: '«Fecha emisión», como DD/MM/AAAA.' },
          entrega: { type: 'string', description: '«FECHA NORMAL ENTREGA», como DD/MM/AAAA.' },
          pago: { type: 'string', description: 'Cómo se paga el flete: la palabra en negrita a la derecha del N° de O.F., justo encima de «Total Monto O.F.»: «CONTADO» o «POR PAGAR» (vacío si no se lee).' }
        },
        required: ['of', 'destinatario', 'comuna', 'emision', 'entrega', 'pago'],
        additionalProperties: false
      }
    }
  },
  required: ['etiquetas'],
  additionalProperties: false
};

function instrucciones(ofs, soloTexto) {
  return 'Este PDF trae etiquetas de envío de Starken (puede haber varias por página). Por cada etiqueta anota: ' +
    'su N° de orden de flete (of: el número grande junto a «O.F.»), el destinatario (después de «DESTINATARIO:», nunca el remitente), la comuna de destino, la fecha de emisión y la fecha normal de entrega (DD/MM/AAAA; vacío si no se lee) y cómo se paga el flete (pago: la palabra en negrita a la derecha del N° de O.F., justo encima de «Total Monto O.F.», que dice «CONTADO» o «POR PAGAR»; vacío si no se lee). ' +
    'Copia los números exactos, dígito por dígito. No anotes RUT, teléfonos, correos ni direcciones.' +
    (ofs.length ? ' El correo de Starken dice que son estos ' + ofs.length + ' N° de orden de flete: ' + ofs.join(', ') + '. Cada etiqueta debería tener uno de ellos.' : '') +
    (soloTexto ? ' Responde SOLO con un JSON así, sin nada más: {"etiquetas":[{"of":"","destinatario":"","comuna":"","emision":"","entrega":"","pago":""}]}' : '');
}

// «CONTADO» → 'contado' (lo pagó el dueño); «POR PAGAR» → 'por-pagar' (lo paga
// quien lo recibe). Solo los de contado llevan el correo con el N° de
// seguimiento al comprador (services/aviso-seguimiento.js, pedido del dueño
// del 15-dic-2026). Lo que no se lee queda vacío.
function tipoPago(s) {
  const t = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/por\s*pagar/.test(t)) return 'por-pagar';
  if (/contado/.test(t)) return 'contado';
  return '';
}

// El JSON de la respuesta (el texto, sin el razonamiento).
function jsonDe(r) {
  if (r && r.stop_reason === 'refusal') throw new Error('Claude no quiso leer el PDF');
  if (r && r.stop_reason === 'max_tokens') throw new Error('la respuesta quedó cortada');
  const txt = (Array.isArray(r && r.content) ? r.content : []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const i = txt.indexOf('{'), j = txt.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('Claude no devolvió las etiquetas');
  try { return JSON.parse(txt.slice(i, j + 1)); } catch (e) { throw new Error('las etiquetas no venían en JSON'); }
}

/**
 * @param {object} o
 * @param {Function} o.load, o.save          persist.load / persist.save
 * @param {Function} o.crear                 async (params) => respuesta de la API de Claude
 * @param {string}   o.modelo
 * @param {Function} o.agregarFilas          async (filas) => envios-starken.agregarEtiquetas(filas)
 * @param {Function} [o.novedad]             ({ tipo, texto, alta }) => la IA DEUS
 */
function crearLector({ load, save, crear, modelo, agregarFilas, novedad = () => {}, ahora = () => Date.now() }) {
  let st = null;
  let corriendo = null;
  async function cargar() {
    if (!st) {
      const d = await Promise.resolve(load(ESTADO, null)).catch(() => null);
      st = d && typeof d === 'object' ? d : {};
      for (const k of ['hechos', 'pendientes', 'fallidos']) if (!Array.isArray(st[k])) st[k] = [];
    }
    return st;
  }
  const guardar = () => Promise.resolve(save(ESTADO, st)).catch(e => console.error('[etiquetas-starken] guardar:', e.message));

  /** Lo que manda el script de Gmail: { id, fecha, texto, pdf (base64) }. */
  async function recibir(cuerpo) {
    const b = cuerpo || {};
    const id = String(b.id || '');
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) throw new ErrorEtiquetas('Falta el id del correo.');
    const pdf = String(b.pdf || '').replace(/\s/g, '');
    if (!pdf || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdf)) throw new ErrorEtiquetas('Falta el PDF de etiquetas.');
    const buf = Buffer.from(pdf, 'base64');
    if (buf.length > MAX_PDF_BYTES) throw new ErrorEtiquetas('El PDF pesa demasiado.');
    if (buf.toString('latin1', 0, 5) !== '%PDF-') throw new ErrorEtiquetas('Eso no es un PDF.');
    await cargar();
    if (st.hechos.some(h => h.id === id) || st.pendientes.some(p => p.id === id)) return { ok: true, duplicado: true };
    const f = Date.parse(b.fecha);
    const p = { id, fecha: isNaN(f) ? new Date(ahora()).toISOString() : new Date(f).toISOString(), ofs: ofsDelCorreo(b.texto), recibido: new Date(ahora()).toISOString(), intentos: 0 };
    await Promise.resolve(save(pdfClave(id), { pdf: buf.toString('base64') }));
    st.pendientes.push(p);
    await guardar();
    setImmediate(() => procesar().catch(e => console.error('[etiquetas-starken]', e.message)));
    return { ok: true, enCola: st.pendientes.length, ofsEnElCorreo: p.ofs.length };
  }

  // Lee un PDF con Claude y devuelve las etiquetas comprobadas.
  async function leer(p, pdf) {
    const pedido = soloTexto => ({
      model: modelo,
      max_tokens: 16000,
      ...(soloTexto ? {} : { output_config: { format: { type: 'json_schema', schema: ESQUEMA } } }),
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf } },
        { type: 'text', text: instrucciones(p.ofs, soloTexto) }
      ] }]
    });
    let r;
    try {
      r = await crear(pedido(false));
    } catch (e) {
      // Si la API no aceptara la salida estructurada, se pide el JSON en el texto.
      if (e.codigo === 'sin_configurar' || !(e.status === 400 || /400|format|schema/i.test(String(e.message)))) throw e;
      console.error('[etiquetas-starken] la API rechazó la salida estructurada, va sin ella:', e.message);
      r = await crear(pedido(true));
    }
    const d = jsonDe(r);
    const lista = Array.isArray(d && d.etiquetas) ? d.etiquetas : [];
    const delCorreo = new Set(p.ofs);
    const vistos = new Set();
    const filas = [];
    let descartadas = 0;
    for (const e of lista) {
      const of = String((e && e.of) || '').replace(/\D/g, '');
      const cliente = nombrePropio(e && e.destinatario);
      // Con los N° del correo a mano, solo se anota un número que esté ahí.
      if (!OF.test(of) || (delCorreo.size && !delCorreo.has(of)) || !/[a-zñáéíóú]/i.test(cliente) || vistos.has(of)) { descartadas++; continue; }
      vistos.add(of);
      filas.push({ of, cliente, comuna: nombrePropio(e.comuna).slice(0, 40), emision: corto(e.emision, 12) || p.fecha.slice(0, 10), entrega: corto(e.entrega, 12), pago: tipoPago(e.pago) });
    }
    return { filas, descartadas, faltan: [...delCorreo].filter(x => !vistos.has(x)) };
  }

  async function procesarUno(p) {
    const d = await Promise.resolve(load(pdfClave(p.id), null)).catch(() => null);
    if (!d || !d.pdf) { quitar(p); st.fallidos.push({ id: p.id, fecha: p.fecha, error: 'el PDF ya no estaba guardado' }); return; }
    let r;
    try {
      r = await leer(p, d.pdf);
    } catch (e) {
      // Sin la clave de la IA no cuenta como intento: espera a que esté.
      if (e.codigo !== 'sin_configurar') p.intentos = (p.intentos || 0) + 1;
      p.error = corto(e.message, 200);
      console.error('[etiquetas-starken] no se pudo leer', p.id + ':', e.message);
      if (p.intentos >= MAX_INTENTOS) {
        quitar(p);
        st.fallidos.push({ id: p.id, fecha: p.fecha, error: p.error });
        st.fallidos = st.fallidos.slice(-MAX_FALLIDOS);
        await Promise.resolve(save(pdfClave(p.id), null)).catch(() => {});
        try { await novedad({ tipo: 'envios', texto: 'No pude leer las etiquetas del correo «Solicitud creada» de Starken del ' + p.fecha.slice(0, 10) + ' (' + p.error + '). Esos N° de seguimiento no quedaron anotados: están en ese correo y en su cuenta de Starken.' }); } catch (e2) { /* sin IA */ }
      }
      return;
    }
    const res = r.filas.length ? await agregarFilas(r.filas) : { nuevos: 0 };
    quitar(p);
    st.hechos.push({ id: p.id, fecha: p.fecha, envios: r.filas.length, faltan: r.faltan.length, at: new Date(ahora()).toISOString() });
    st.hechos = st.hechos.slice(-MAX_HECHOS);
    st.ultimo = { fecha: p.fecha, envios: r.filas.length, faltan: r.faltan.length, at: new Date(ahora()).toISOString() };
    await Promise.resolve(save(pdfClave(p.id), null)).catch(() => {});
    if (ahora() - Date.parse(p.fecha) <= NUEVA_MS && r.filas.length) {
      const txt = 'Anoté ' + r.filas.length + (r.filas.length === 1 ? ' envío nuevo' : ' envíos nuevos') + ' de Starken (tanda del ' + p.fecha.slice(0, 10) + '): ya tienen su N° de seguimiento en los pedidos y en envios_starken.' +
        (r.faltan.length ? ' De ' + r.faltan.length + ' N° del correo no pude leer la etiqueta: ' + r.faltan.join(', ') + '.' : '');
      try { await novedad({ tipo: 'envios', texto: txt }); } catch (e) { /* sin IA */ }
    }
    return res;
  }
  function quitar(p) { st.pendientes = st.pendientes.filter(x => x.id !== p.id); }

  /** Lee los PDF que esperan, de a uno. */
  function procesar() {
    if (corriendo) return corriendo;
    corriendo = (async () => {
      await cargar();
      for (const p of st.pendientes.slice()) {
        await procesarUno(p);
        await guardar();
      }
    })().finally(() => { corriendo = null; });
    return corriendo;
  }

  /** Para la IA y el panel: cuántas tandas se leyeron, cuántas esperan y la última. */
  async function estado() {
    await cargar();
    return {
      tandasLeidas: st.hechos.length,
      enviosAnotados: st.hechos.reduce((s, h) => s + (h.envios || 0), 0),
      esperando: st.pendientes.length,
      ultima: st.ultimo || null,
      noSePudieron: st.fallidos.length,
      error: st.pendientes.length && st.pendientes[0].error ? st.pendientes[0].error : null
    };
  }

  return { recibir, procesar, estado };
}

function iniciar(lector, cadaMs = 10 * 60 * 1000) {
  const vuelta = () => lector.procesar().catch(e => console.error('[etiquetas-starken]', e.message));
  setTimeout(vuelta, 60 * 1000).unref();
  setInterval(vuelta, cadaMs).unref();
}

module.exports = { crearLector, iniciar, ofsDelCorreo, nombrePropio, tipoPago, jsonDe, ErrorEtiquetas, ESQUEMA, ESTADO, MAX_INTENTOS };
