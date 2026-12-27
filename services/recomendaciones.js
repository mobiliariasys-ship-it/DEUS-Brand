'use strict';
// Recomendaciones con IA para el panel (pedido del dueño, 2-dic-2026).
//
// El panel junta sus números (hoy, los últimos 30 días, el checkout, los
// correos de la ruleta, la utilidad y los anuncios de Meta) y Claude los lee
// como un analista: qué cambió, por qué importa y qué hacer, con el número que
// lo respalda.
//
// Tres reglas:
//  1. Solo números agregados. El resumen se arma campo por campo, con lista de
//     PERMITIDOS (como metricas-lectura.js): nada de nombres, correos,
//     teléfonos, direcciones, RUT ni textos que haya escrito un cliente. Los
//     correos de la ruleta solo se CUENTAN acá adentro; no salen.
//  2. Cuesta plata: solo se pide cuando el dueño aprieta el botón, con un tope
//     por día y sin volver a pagar si aprieta dos veces seguidas.
//  3. Netlify corta las peticiones a los ~26 segundos y un análisis puede
//     tardar más: pedir() arranca el análisis y responde al tiro; el panel
//     pregunta con estado() hasta que termina.
//
// Variables de entorno en Render:
//   ANTHROPIC_API_KEY        = la misma del chat. Sin ella, el panel lo avisa.
//   RECOMENDACIONES_MODELO   = opcional; por defecto claude-opus-5-5.
//   RECOMENDACIONES_MAX_DIA  = opcional; análisis por día (10).

const Anthropic = require('@anthropic-ai/sdk');

const MODELO = (process.env.RECOMENDACIONES_MODELO || 'claude-opus-5-5').trim();
const MAX_DIA = Math.max(1, parseInt(process.env.RECOMENDACIONES_MAX_DIA, 10) || 10);
const REPETIR_MS = 2 * 60 * 1000;       // dos clics seguidos: se devuelve el mismo análisis
const COLGADO_MS = 6 * 60 * 1000;       // un análisis que no volvió en 6 minutos se da por perdido
const ARCHIVO = 'recomendaciones.json';
const MAX_PREGUNTA = 300;

const TZ = 'America/Santiago';
const DIA_MS = 86400000;
const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pct = (a, b, dec = 2) => (b > 0 ? +((a / b) * 100).toFixed(dec) : null);
const diaChile = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
const horaChile = ms => Number(new Date(ms).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' })) % 24;
const minutoChile = ms => Number(new Date(ms).toLocaleString('en-US', { timeZone: TZ, minute: 'numeric' })) % 60;
const momentoChile = ms => new Date(ms).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16);

// Los `n` días de Chile que terminan en `fin` (AAAA-MM-DD), del más viejo al
// más nuevo. Se cuenta desde el mediodía para no tropezar con el cambio de hora.
function diasHasta(fin, n) {
  const base = Date.UTC(+fin.slice(0, 4), +fin.slice(5, 7) - 1, +fin.slice(8, 10), 12);
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(base - i * DIA_MS).toISOString().slice(0, 10));
  return out;
}

// Los mismos nombres que muestra el panel (COND_LBL en admin.html), para que
// la IA hable de "Calculó el envío" y no de "co:3envio".
const ETIQUETAS = {
  'co:1abrio': 'Abrió el checkout', 'co:2datos': 'Empezó a llenar datos', 'co:3envio': 'Calculó el envío',
  'co:4pago': 'Apretó pagar', 'co:45redir': 'Llegó a la pasarela', 'co:5pago': 'Pagó',
  'co:4xerror': 'Error al ir a pagar', 'co:4xenvio': 'Falló la cotización del envío',
  'co:4xrescate': 'Falló el envío pero igual pudo pagar',
  'co:m-flow': 'Intentó pagar con Flow (Webpay)', 'co:m-mp': 'Intentó pagar con MercadoPago',
  'co:m-webpay': 'Intentó pagar con Webpay directo',
  'hito:precio': '1 · Bajó hasta la compra', 'hito:reviews': '2 · Reseñas', 'hito:simple': '3 · Así de simple + funciones',
  'hito:sensor': '4 · Cómo funciona (360°)', 'hito:app': '5 · La app', 'hito:diseno': '6 · Diseño',
  'hito:faq': '7 · Preguntas frecuentes', 'hito:final': '8 · Llegó al final',
  'accion:comprar-barra': 'Tocó «Comprar ahora» en la barra de abajo',
  'accion:carrito': 'Abrió el carrito', 'accion:resenas': 'Abrió las reseñas', 'accion:girar': 'Giró el 360°',
  'accion:funciones': 'Abrió una de las funciones', 'accion:ver-funciones': 'Desplegó las funciones',
  'accion:mas-resenas': 'Tocó "Ver más reseñas"',
  'disp:movil': 'Móvil', 'disp:desktop': 'Escritorio'
};
// Sin «Calculó el envío»: desde el 26-dic-2026 se paga con un teléfono o un correo y la dirección se pide después.
const ORDEN_CHECKOUT = ['co:1abrio', 'co:2datos', 'co:4pago', 'co:45redir', 'co:5pago'];
function etiqueta(k) {
  return ETIQUETAS[k] || k.replace(/^(accion|hito|co|disp|fuente):/, '').replace(/[_-]+/g, ' ');
}

// Suma los contadores por día (conductaPorDia o conversionPorDia) en `fechas`.
// Solo pasan las claves con el formato de metrics.js: nada de texto libre.
function sumarDias(porDia, fechas, prefijo) {
  const out = {};
  for (const f of fechas) {
    const d = (porDia && porDia[f]) || {};
    for (const k of Object.keys(d)) {
      if (!EVENTO_OK.test(k) || (prefijo && !k.startsWith(prefijo))) continue;
      out[k] = (out[k] || 0) + num(d[k]);
    }
  }
  return out;
}
function comprasDias(porDia, fechas) {
  return fechas.reduce((s, f) => s + num(porDia && porDia[f] && porDia[f].__n), 0);
}
function conEtiquetas(obj, orden) {
  const claves = orden ? orden.filter(k => obj[k] != null).concat(Object.keys(obj).filter(k => !orden.includes(k))) : Object.keys(obj);
  const out = {};
  for (const k of claves) out[etiqueta(k)] = obj[k];
  return out;
}

// Correos NUEVOS de la ruleta por día de Chile: cada correo cuenta una vez, el
// día que lo dejó por primera vez, sin los códigos generados a mano (la misma
// cuenta que el gráfico del panel, correosPorDia en admin.html). Devuelve solo
// conteos: los correos no salen de esta función.
function contarCorreos(personas, ahoraMs) {
  const primera = new Map();
  for (const p of personas || []) {
    if (!p || p.manual || !p.fecha) continue;
    const k = String(p.email || '').trim().toLowerCase();
    const t = Date.parse(p.fecha);
    if (!k || isNaN(t)) continue;
    if (!primera.has(k) || t < primera.get(k)) primera.set(k, t);
  }
  const porDia = {};
  let ayerAEstaHora = 0;
  const ayer = diaChile(ahoraMs - DIA_MS);
  for (const t of primera.values()) {
    const d = diaChile(t);
    porDia[d] = (porDia[d] || 0) + 1;
    if (d === ayer && t <= ahoraMs - DIA_MS) ayerAEstaHora++;
  }
  return { porDia, ayerAEstaHora };
}

const CAMPOS_FILA = ['pedidos', 'pedidosExternos', 'ingresos', 'costoBandas', 'costoEnvios', 'pasarela', 'cargosML', 'ads', 'utilidad', 'ruleta', 'comprasMeta'];
function sumarFilas(filas, fechas) {
  const set = new Set(fechas);
  const out = {};
  for (const k of CAMPOS_FILA) out[k] = 0;
  for (const f of filas || []) {
    if (!set.has(f.fecha)) continue;
    for (const k of CAMPOS_FILA) out[k] += num(f[k]);
  }
  return out;
}

// Un periodo (varios días) resumido con las mismas cuentas del panel.
function periodo(fechas, t) {
  const visitas = fechas.reduce((s, f) => s + num(t.visitas[f]), 0);
  const ventas = fechas.reduce((s, f) => s + num(t.ventas[f] && t.ventas[f].n), 0);
  const vendido = fechas.reduce((s, f) => s + num(t.ventas[f] && t.ventas[f].monto), 0);
  const correos = fechas.reduce((s, f) => s + num(t.correos[f]), 0);
  const out = {
    desde: fechas[0], hasta: fechas[fechas.length - 1],
    visitas, ventasWeb: ventas, vendidoWeb: vendido,
    conversionPct: pct(ventas, visitas),
    correosRuleta: correos, correosPorVisitaPct: pct(correos, visitas)
  };
  if (t.filas) {
    const f = sumarFilas(t.filas, fechas);
    Object.assign(out, {
      ventasMercadoLibre: f.pedidosExternos,
      vendidoTotal: f.ingresos,
      gastoAnunciosConIva: Math.round(f.ads),
      utilidad: Math.round(f.utilidad),
      margenPct: pct(f.utilidad, f.ingresos, 1),
      // Como el panel: el costo por venta de los anuncios no cuenta las de ML.
      costoPorVentaAnuncios: t.metaConDatos && f.pedidos ? Math.round(f.ads / f.pedidos) : null,
      retornoAnuncios: t.metaConDatos && f.ads ? +(f.ingresos / f.ads).toFixed(2) : null
    });
  }
  return out;
}

/**
 * Arma el resumen que se le manda a la IA. Función pura: todo llega por
 * parámetro (así se prueba sin servidor) y nada con datos de clientes sale.
 * @param {object} p
 * @param {object} p.snap       metrics.snapshot()
 * @param {object} [p.utilidad] utilidadDiaria(30) de server.js (filas, adsOk, adsError, costos)
 * @param {Array}  [p.personas] lista() de la ruleta: solo se cuentan los correos por día
 * @param {object} [p.ruleta]   resumen() de la ruleta (giros y usados por premio)
 * @param {Array}  [p.campañas] campañas de Meta con sus insights de 7 días
 * @param {number} [p.stock]
 * @param {boolean} [p.stockSinContar] el dueño dice que hay, sin número
 * @param {number} [p.precio]
 * @param {number} [p.ahoraMs]
 */
function armarResumen({ snap, utilidad, personas, ruleta, campañas, stock, stockSinContar, precio, ahoraMs } = {}) {
  const ahora = ahoraMs || Date.now();
  const s = snap || {};
  const hoy = diaChile(ahora);
  const ayer = diaChile(ahora - DIA_MS);
  const h = horaChile(ahora);

  const visitas = {};
  for (const d of s.ultimos30 || []) visitas[d.fecha] = num(d.vistas);
  if (s.vistasHoy != null) visitas[hoy] = num(s.vistasHoy);
  const ventas = {};
  for (const d of s.ventas30 || []) ventas[d.fecha] = { n: num(d.ventas), monto: num(d.monto) };
  const correos = contarCorreos(personas, ahora);
  const filas = utilidad && Array.isArray(utilidad.filas) ? utilidad.filas : null;
  const metaConDatos = !!(utilidad && utilidad.adsOk);
  const t = { visitas, ventas, correos: correos.porDia, filas, metaConDatos };
  const filaDe = f => (filas || []).find(x => x.fecha === f) || null;

  const dias30 = diasHasta(hoy, 30);
  const ult7 = diasHasta(ayer, 7);                       // 7 días completos: de hace 7 días a ayer
  const prev7 = diasHasta(diasHasta(ayer, 8)[0], 7);     // los 7 anteriores a esos

  // Hoy contra ayer A ESTA MISMA HORA (no contra el día completo de ayer),
  // con la misma cuenta que el panel (visitasAyerHasta): las horas cerradas
  // más la parte de la hora en curso.
  const vh = s.vistasHora || {};
  const horasAyer = Array.isArray(vh.ayer) ? vh.ayer : [];
  const visitasAyerAEstaHora = horasAyer.length
    ? Math.round(horasAyer.slice(0, h).reduce((a, b) => a + num(b), 0) + num(horasAyer[h]) * minutoChile(ahora) / 60)
    : null;
  const rv = s.ventas || {};
  const conv7 = periodo(ult7, t).conversionPct;
  const filaHoy = filaDe(hoy);
  const ventasHoy = num(rv.hoy && rv.hoy.count);

  const resumen = {
    momento: momentoChile(ahora) + ' (hora de Chile; hoy es un día en curso)',
    precioBanda: precio != null ? num(precio) : undefined,
    stock: !stockSinContar && stock != null ? num(stock) : undefined,
    stockSinContar: stockSinContar ? 'Hay stock: el dueño no lo está contando y avisa cuando se acabe. No alertes por stock.' : undefined,
    hoy: {
      viendoAhora: num(s.visitantesEnVivo),
      visitas: num(visitas[hoy]),
      visitasAyerAEstaHora,
      visitasAyerDiaCompleto: num(visitas[ayer]),
      ventasWeb: ventasHoy,
      vendidoWeb: num(rv.hoy && rv.hoy.monto),
      ventasAyerAEstaHora: rv.ayerHastaAhora ? num(rv.ayerHastaAhora.count) : null,
      vendidoAyerAEstaHora: rv.ayerHastaAhora ? num(rv.ayerHastaAhora.monto) : null,
      conversionPct: pct(ventasHoy, num(visitas[hoy])),
      conversionPromedio7DiasPct: conv7,
      correosRuleta: num(correos.porDia[hoy]),
      correosRuletaAyerAEstaHora: correos.ayerAEstaHora,
      abrieronCheckout: num(((s.conductaPorDia || {})[hoy] || {})['co:1abrio']),
      gastoAnunciosConIva: filaHoy && metaConDatos ? Math.round(num(filaHoy.ads)) : null,
      utilidad: filaHoy ? Math.round(num(filaHoy.utilidad)) : null
    },
    semana: {
      ultimos7DiasCompletos: periodo(ult7, t),
      los7Anteriores: periodo(prev7, t)
    },
    ultimos30Dias: dias30.map(f => {
      const fila = filaDe(f);
      const v = num(visitas[f]), n = num(ventas[f] && ventas[f].n);
      const dia = {
        fecha: f, visitas: v, ventasWeb: n, vendidoWeb: num(ventas[f] && ventas[f].monto),
        conversionPct: pct(n, v), correosRuleta: num(correos.porDia[f])
      };
      if (fila) {
        dia.ventasMercadoLibre = num(fila.pedidosExternos);
        dia.gastoAnunciosConIva = metaConDatos ? Math.round(num(fila.ads)) : null;
        dia.utilidad = Math.round(num(fila.utilidad));
      }
      return dia;
    })
  };

  // Checkout: cuántos llegaron a cada paso, 7 días contra los 7 anteriores.
  const cpd = s.conductaPorDia || {};
  const co7 = sumarDias(cpd, ult7, 'co:'), coPrev = sumarDias(cpd, prev7, 'co:');
  resumen.checkout = {
    pasos: 'Abrió el checkout → Empezó a llenar datos → Apretó pagar → Llegó a la pasarela → Pagó (desde el 26-dic-2026 para pagar basta un teléfono o un correo; lo demás se pide después de pagar)',
    ultimos7DiasCompletos: conEtiquetas(co7, ORDEN_CHECKOUT),
    los7Anteriores: conEtiquetas(coPrev, ORDEN_CHECKOUT)
  };

  // Recorrido por la página y de dónde vienen: 7 días contra los 7 anteriores.
  const sec7 = sumarDias(cpd, ult7, 'hito:'), secPrev = sumarDias(cpd, prev7, 'hito:');
  const acc7 = sumarDias(cpd, ult7, 'accion:');
  const fue7 = sumarDias(cpd, ult7, 'fuente:'), fuePrev = sumarDias(cpd, prev7, 'fuente:');
  const disp7 = sumarDias(cpd, ult7, 'disp:');
  const conv = s.conversionPorDia || {};
  const compFue7 = sumarDias(conv, ult7, 'fuente:'), compDisp7 = sumarDias(conv, ult7, 'disp:');
  const orden = Object.keys(ETIQUETAS).filter(k => k.startsWith('hito:'));
  resumen.pagina = {
    nota: 'Sesiones que llegaron a cada sección (en orden de la página) y que hicieron cada acción.',
    seccionesUltimos7Dias: conEtiquetas(sec7, orden),
    seccionesLos7Anteriores: conEtiquetas(secPrev, orden),
    accionesUltimos7Dias: conEtiquetas(acc7)
  };
  resumen.origen = {
    nota: 'Sesiones por fuente y por dispositivo, y cuántas compras hubo desde cada una.',
    sesionesPorFuenteUltimos7Dias: conEtiquetas(fue7),
    sesionesPorFuenteLos7Anteriores: conEtiquetas(fuePrev),
    comprasPorFuenteUltimos7Dias: conEtiquetas(compFue7),
    sesionesPorDispositivoUltimos7Dias: conEtiquetas(disp7),
    comprasPorDispositivoUltimos7Dias: conEtiquetas(compDisp7),
    comprasRastreadasUltimos7Dias: comprasDias(conv, ult7)
  };

  // Qué hicieron los que compraron (histórico): de los que hicieron X, qué %
  // compró. Solo acciones y secciones con al menos 30 sesiones.
  const ev = s.conducta || {}, ca = s.conversionAccion || {};
  resumen.queLlevaAComprar = Object.keys(ev)
    .filter(k => EVENTO_OK.test(k) && /^(accion|hito):/.test(k) && num(ev[k]) >= 30)
    .map(k => ({ que: etiqueta(k), sesiones: num(ev[k]), compraron: num(ca[k]), pct: pct(num(ca[k]), num(ev[k])) }))
    .sort((a, b) => (b.pct || 0) - (a.pct || 0))
    .slice(0, 14);

  const vm = s.ventasPorMomento || {};
  const DIAS_SEM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  resumen.historico = {
    ticketPromedio: num(s.ticketPromedio),
    tiempoPromedioEnLaPaginaSeg: num(s.tiempoPromedioSeg),
    ventasPorHoraDelDia: Array.isArray(vm.horas) ? vm.horas.map(num) : undefined,
    ventasPorDiaDeLaSemana: Array.isArray(vm.dias) ? Object.fromEntries(vm.dias.map((n, i) => [DIAS_SEM[i], num(n)])) : undefined,
    ventasPorMedioDePago: s.ventasPorMetodo ? Object.fromEntries(Object.entries(s.ventasPorMetodo).map(([k, v]) => [String(k).slice(0, 30), num(v)])) : undefined
  };

  // Utilidad de los 30 días, como la cascada del panel.
  if (filas) {
    const f = sumarFilas(filas, dias30);
    resumen.utilidad30Dias = {
      metaConDatos,
      avisoMeta: metaConDatos ? undefined : String((utilidad && utilidad.adsError) || 'Meta no respondió: el gasto en anuncios sale en cero.').slice(0, 200),
      vendidoTotal: Math.round(f.ingresos),
      bandas: Math.round(f.costoBandas), envios: Math.round(f.costoEnvios), pasarela: Math.round(f.pasarela),
      mercadoLibre: Math.round(f.cargosML), anunciosConIva: Math.round(f.ads),
      utilidad: Math.round(f.utilidad), margenPct: pct(f.utilidad, f.ingresos, 1),
      premiosRuletaYaDescontados: Math.round(f.ruleta),
      ventasWeb: f.pedidos, ventasMercadoLibre: f.pedidosExternos, comprasQueAtribuyeMeta: f.comprasMeta
    };
    const c = utilidad.costos || {};
    resumen.costos = {
      bandaPorUnidad: num(c.banda), envioPorPedido: num(c.envio),
      pasarelaPct: c.pasarela != null ? +(num(c.pasarela) * 100).toFixed(2) : undefined,
      ivaAnunciosPct: c.iva != null ? +(num(c.iva) * 100).toFixed(0) : undefined
    };
  }

  // Campañas de Meta (7 días, gasto SIN IVA). Solo las que gastaron o están activas.
  if (Array.isArray(campañas)) {
    resumen.anunciosMeta7Dias = campañas
      .map(c => {
        const i = c.insights || {};
        return {
          campaña: String(c.name || '').slice(0, 80),
          estado: String(c.effective_status || c.status || '').slice(0, 20),
          presupuestoDiario: c.daily_budget != null ? num(c.daily_budget) : null,
          gastoSinIva: Math.round(num(i.spend)),
          impresiones: num(i.impressions), frecuencia: +num(i.frequency).toFixed(2),
          clicsEnElEnlace: num(i.linkClicks), tasaDeClicsEnlacePct: +num(i.linkCtr).toFixed(2),
          costoPorClic: Math.round(num(i.cpcLink)),
          comprasQueAtribuyeMeta: num(i.resultados),
          costoPorCompra: i.costoPorResultado != null ? Math.round(num(i.costoPorResultado)) : null
        };
      })
      .filter(c => c.gastoSinIva > 0 || c.estado === 'ACTIVE')
      .sort((a, b) => b.gastoSinIva - a.gastoSinIva)
      .slice(0, 12);
  }

  // Ruleta: qué premio sale y cuántos lo usan para comprar.
  if (ruleta && ruleta.porPremio) {
    resumen.ruleta = {
      correosNuevos30Dias: dias30.reduce((a, f) => a + num(correos.porDia[f]), 0),
      premios: Object.values(ruleta.porPremio).map(p => ({
        premio: String(p.etiqueta || '').slice(0, 40), salio: num(p.giros), loUsaronParaComprar: num(p.usados),
        usoPct: pct(num(p.usados), num(p.giros), 1)
      }))
    };
  }

  return JSON.parse(JSON.stringify(resumen)); // saca los undefined
}

// ── La llamada a Claude ──

const SISTEMA = `Eres el analista de datos de DEUS Band, una tienda online chilena (deusbrand.cl) que vende un solo producto: la DEUS Band, una smartband sin pantalla que mide sueño, ritmo cardíaco y HRV, con app. Se vende en la web y en Mercado Libre. El tráfico viene sobre todo de anuncios de Meta (Instagram y Facebook). En la web hay una ruleta "Gira y gana": el visitante deja su correo y gana un descuento o un regalo para su compra.

El dueño mira un panel con estos números y te pide recomendaciones: qué cambió, por qué importa y qué hacer. Él decide y ejecuta; tú le dices dónde poner la atención.

Cómo leer los datos:
- Todo está en pesos chilenos y en hora de Chile. "hoy" es un día en curso: compáralo con "ayer a esta hora", nunca con el día completo de ayer.
- La conversión es ventas web ÷ visitas. Un día con menos de ~100 visitas, o con una o dos ventas, es ruido: no saques conclusiones de un solo día. Para tendencias usa los 7 días completos contra los 7 anteriores y la serie de 30 días.
- Utilidad = vendido − bandas − envíos − pasarela − cargos de Mercado Libre − anuncios (con IVA). Los premios de la ruleta ya vienen descontados de lo vendido: no los restes de nuevo.
- Si los anuncios de Meta no tienen datos (metaConDatos: false), dilo y no calcules retorno ni costo por venta con gasto cero.
- Las campañas traen el gasto SIN IVA de los últimos 7 días, y sus compras son las que Meta se atribuye, que pueden no calzar con las ventas reales.

Qué entregar:
- Un resumen de una o dos frases sobre cómo va la tienda hoy y en la semana.
- Entre 3 y 5 recomendaciones, de la más importante a la menos importante, priorizando lo que más mueve la utilidad. Cada una con el dato concreto que la respalda (con los números y contra qué se compara), una acción concreta que el dueño pueda hacer (qué campaña tocar y cuánto, qué paso del checkout revisar, qué premio cambiar, qué sección de la página mirar) y cómo ver en el panel, en los días siguientes, si funcionó.
- No inventes datos. Si algo no se puede saber con estos números, dilo en vez de suponer.
- Escribe en español de Chile, simple y directo, como le hablarías al dueño. Sin términos en inglés: "retorno de anuncios" en vez de ROAS, "costo por venta" en vez de CPA, "tasa de clics" en vez de CTR.`;

const ESQUEMA = {
  type: 'object',
  properties: {
    resumen: { type: 'string', description: 'Una o dos frases: cómo va la tienda hoy y en la semana.' },
    recomendaciones: {
      type: 'array',
      description: 'De 3 a 5, de la más importante a la menos importante.',
      items: {
        type: 'object',
        properties: {
          prioridad: { type: 'string', enum: ['alta', 'media', 'baja'] },
          tema: { type: 'string', enum: ['anuncios', 'checkout', 'pagina', 'ruleta', 'precio', 'stock', 'otro'] },
          titulo: { type: 'string', description: 'La recomendación en una línea.' },
          dato: { type: 'string', description: 'El número que la respalda y contra qué se compara.' },
          accion: { type: 'string', description: 'Qué hacer, concreto.' },
          comoMedir: { type: 'string', description: 'Qué mirar en el panel en los próximos días para saber si funcionó.' }
        },
        required: ['prioridad', 'tema', 'titulo', 'dato', 'accion', 'comoMedir'],
        additionalProperties: false
      }
    }
  },
  required: ['resumen', 'recomendaciones'],
  additionalProperties: false
};

let cliente = null;
function getCliente() {
  if (cliente) return cliente;
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return null;
  cliente = new Anthropic({ apiKey });
  return cliente;
}

function mensajeUsuario(resumen, pregunta) {
  let texto = 'Números de la tienda (JSON):\n\n' + JSON.stringify(resumen) + '\n\nDame tus recomendaciones.';
  if (pregunta) texto += '\n\nEl dueño además pregunta: «' + pregunta + '». Respóndelo en el resumen o en las recomendaciones.';
  return texto;
}

// Valida lo que volvió (aunque la salida estructurada ya lo garantiza): si el
// formato no calza, el panel muestra un error en vez de una tarjeta rota.
function validarSalida(o) {
  if (!o || typeof o.resumen !== 'string' || !Array.isArray(o.recomendaciones) || !o.recomendaciones.length) return null;
  const PRIO = ['alta', 'media', 'baja'];
  const recs = o.recomendaciones
    .filter(r => r && typeof r.titulo === 'string' && r.titulo.trim())
    .slice(0, 6)
    .map(r => ({
      prioridad: PRIO.includes(r.prioridad) ? r.prioridad : 'media',
      tema: String(r.tema || 'otro').slice(0, 20),
      titulo: String(r.titulo).slice(0, 200),
      dato: String(r.dato || '').slice(0, 600),
      accion: String(r.accion || '').slice(0, 600),
      comoMedir: String(r.comoMedir || '').slice(0, 400)
    }));
  return recs.length ? { resumen: o.resumen.slice(0, 600), recomendaciones: recs } : null;
}

/**
 * Le pide las recomendaciones a Claude.
 * @returns {Promise<{resumen: string, recomendaciones: Array, modelo: string, tokens: object} | {error: string}>}
 */
async function llamarClaude(resumen, pregunta, api = getCliente()) {
  if (!api) return { error: 'sin_configurar' };
  const params = {
    model: MODELO,
    max_tokens: 16000,
    // Esfuerzo alto: es un análisis, y se pide pocas veces al día.
    output_config: { effort: 'high', format: { type: 'json_schema', schema: ESQUEMA } },
    system: SISTEMA,
    messages: [{ role: 'user', content: mensajeUsuario(resumen, pregunta) }]
  };
  let r;
  try {
    // Si el modelo declina (muy raro con números de una tienda), la API lo
    // reintenta sola con otro modelo en la misma llamada.
    r = await api.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    // Si la API no aceptara el respaldo, se pide igual sin él (un 400 no se cobra).
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    console.error('[recomendaciones] la API rechazó el pedido con respaldo, va sin él:', e.message);
    r = await api.messages.create(params);
  }
  if (r.stop_reason === 'refusal') return { error: 'rechazado' };
  if (r.stop_reason === 'max_tokens') return { error: 'incompleto' };
  const texto = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
  let salida = null;
  try { salida = validarSalida(JSON.parse(texto)); } catch (e) { salida = null; }
  if (!salida) return { error: 'formato' };
  const u = r.usage || {};
  console.log('[recomendaciones] ok — modelo %s, in %d / out %d tokens', r.model || MODELO, num(u.input_tokens), num(u.output_tokens));
  return { ...salida, modelo: r.model || MODELO, tokens: { entrada: num(u.input_tokens), salida: num(u.output_tokens) } };
}

// Qué decirle al dueño cuando la llamada falla, según el tipo de error del SDK.
function mensajeDeError(e) {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'La clave de la IA (ANTHROPIC_API_KEY) no es válida. Revísala en Render.';
  if (e instanceof Anthropic.RateLimitError) return 'La IA está ocupada. Prueba de nuevo en un minuto.';
  if (e instanceof Anthropic.BadRequestError) return 'La IA rechazó el pedido: ' + String(e.message || '').slice(0, 200);
  if (e instanceof Anthropic.APIConnectionError) return 'No se pudo conectar con la IA. Prueba de nuevo.';
  if (e instanceof Anthropic.InternalServerError) return 'La IA está saturada. Prueba de nuevo en un rato.';
  return MENSAJES.fallo;
}

const MENSAJES = {
  sin_configurar: 'Falta la clave de la IA (ANTHROPIC_API_KEY) en Render.',
  rechazado: 'La IA no quiso responder esta vez. Prueba de nuevo.',
  incompleto: 'La respuesta salió cortada. Prueba de nuevo.',
  formato: 'La respuesta llegó con un formato raro. Prueba de nuevo.',
  tope: 'Llegaste al tope de análisis de hoy (' + MAX_DIA + '). Mañana se puede de nuevo.',
  fallo: 'No se pudo hablar con la IA. Revisa la clave y el saldo en Render.'
};

// ── El servicio: un análisis a la vez, el último guardado y un tope por día ──
function crearServicio({ load, save, ahora = () => Date.now(), llamar = llamarClaude, maxDia = MAX_DIA } = {}) {
  let cargado = false;
  let guardado = { ultimo: null, uso: { dia: '', n: 0 } };
  let enCurso = null; // { desde, pregunta, promesa }
  let error = null;   // { codigo, mensaje, fecha }

  async function cargar() {
    if (cargado) return;
    try {
      const g = await load(ARCHIVO, null);
      if (g && typeof g === 'object') guardado = { ultimo: g.ultimo || null, uso: g.uso || { dia: '', n: 0 } };
    } catch (e) { /* sin historial: parte de cero */ }
    cargado = true;
  }
  function persistir() {
    return new Promise(r => r(save(ARCHIVO, guardado))).catch(e => console.error('[recomendaciones] no se pudo guardar:', e.message));
  }

  // La foto del momento. pedir() la arma recién lanzado el análisis, así la
  // respuesta dice "pensando" aunque la IA conteste muy rápido.
  function foto() {
    const t = ahora();
    if (enCurso && t - enCurso.desde > COLGADO_MS) enCurso = null;
    const dia = diaChile(t);
    const usados = guardado.uso.dia === dia ? guardado.uso.n : 0;
    return {
      estado: enCurso ? 'pensando' : 'libre',
      desde: enCurso ? new Date(enCurso.desde).toISOString() : null,
      ultimo: guardado.ultimo,
      error: enCurso ? null : error,
      usadosHoy: usados, maxDia
    };
  }
  async function estado() {
    await cargar();
    return foto();
  }

  // juntarDatos: async () => armarResumen(...). Se llama recién cuando de
  // verdad se va a pedir un análisis nuevo.
  async function pedir({ juntarDatos, pregunta } = {}) {
    await cargar();
    const t = ahora();
    const p = String(pregunta || '').replace(/\s+/g, ' ').trim().slice(0, MAX_PREGUNTA);
    if (enCurso && t - enCurso.desde <= COLGADO_MS) return foto();
    const u = guardado.ultimo;
    if (u && t - Date.parse(u.fecha) < REPETIR_MS && (u.pregunta || '') === p) return { ...foto(), repetido: true };
    const dia = diaChile(t);
    if (guardado.uso.dia !== dia) guardado.uso = { dia, n: 0 };
    if (guardado.uso.n >= maxDia) {
      error = { codigo: 'tope', mensaje: MENSAJES.tope, fecha: new Date(t).toISOString() };
      return foto();
    }
    guardado.uso.n++;
    error = null;
    const yo = { desde: t, pregunta: p };
    enCurso = yo;
    yo.promesa = (async () => {
      try {
        const resumen = await juntarDatos();
        const r = await llamar(resumen, p);
        if (r.error) {
          error = { codigo: r.error, mensaje: MENSAJES[r.error] || MENSAJES.fallo, fecha: new Date(ahora()).toISOString() };
          // Sin clave no se gastó nada: no cuenta para el tope.
          if (r.error === 'sin_configurar') guardado.uso.n = Math.max(0, guardado.uso.n - 1);
        } else {
          guardado.ultimo = { fecha: new Date(ahora()).toISOString(), pregunta: p, ...r };
        }
      } catch (e) {
        console.error('[recomendaciones] falló:', e.message);
        error = { codigo: 'fallo', mensaje: mensajeDeError(e), fecha: new Date(ahora()).toISOString() };
        // La llamada no volvió: no se cobró, no cuenta para el tope.
        guardado.uso.n = Math.max(0, guardado.uso.n - 1);
      } finally {
        if (enCurso === yo) enCurso = null;
        await persistir();
      }
    })();
    const respuesta = foto();
    await persistir(); // el contador del día queda guardado antes de responder
    return respuesta;
  }

  // Para las pruebas: espera a que termine el análisis en curso.
  function esperar() { return enCurso && enCurso.promesa ? enCurso.promesa : Promise.resolve(); }

  return { estado, pedir, esperar };
}

let servicioUnico = null;
function servicio() {
  if (!servicioUnico) {
    const persist = require('./persist');
    servicioUnico = crearServicio({ load: persist.load, save: persist.save });
  }
  return servicioUnico;
}

module.exports = {
  armarResumen, contarCorreos, diasHasta, llamarClaude, validarSalida, mensajeUsuario, mensajeDeError, crearServicio, servicio,
  SISTEMA, ESQUEMA, MODELO, MENSAJES
};
