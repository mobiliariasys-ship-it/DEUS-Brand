// Contador de stock que sobrevive a los redeploys de Render.
//
// Problema anterior: el contador vivía solo en stock.json y Render borra el
// disco en cada deploy, así que el stock volvía al valor inicial.
//
// Cómo funciona ahora:
//  1. STOCK_START = unidades con que partió la venta (env var en Render).
//  2. Al arrancar (y cada 6 horas) se consulta a MercadoPago cuántos pagos
//     aprobados hay desde STOCK_SINCE, y se recalcula: restante = inicio - vendidos.
//     Usa el mismo ACCESS_TOKEN que ya está configurado para cobrar.
//  3. Los pagos por Flow y Webpay descuentan en vivo vía decrementStock()
//     (esos no se pueden reconsultar tras un redeploy; si vendes por esas vías,
//     ajusta con setStock / la URL de ajuste).
//  4. setStock(n) permite fijar el número a mano (endpoint /stock/ajustar, o
//     la IA DEUS del panel con el OK del dueño). Ese ajuste se GUARDA en la
//     base (persist, 'stock-ajuste.json') con su fecha, y desde ahí manda: la
//     sincronización pasa a ser «unidades del ajuste − pagos de MercadoPago
//     desde esa fecha − ventas Flow/Webpay desde esa fecha». Antes el ajuste
//     vivía solo en stock.json: se perdía en cada deploy y a las 6 horas la
//     sincronización lo pisaba con STOCK_START − vendidas.
//
// Variables de entorno en Render:
//   STOCK_START = stock inicial real (ej: 4)
//   STOCK_SINCE = fecha ISO desde la que se cuentan ventas (ej: 2026-07-01)
//   STOCK_KEY   = clave secreta para el endpoint de ajuste manual (opcional)
//
// «Hay, sin contar» (4-dic-2026): el dueño puede decir que hay stock sin dar un
// número («pon que tenemos, te aviso cuando se acabe»). Queda guardado en el
// mismo ajuste (sinContar: true): el panel muestra «Hay · sin contar» y la IA
// no alerta por stock. El contador sigue andando por debajo; el próximo número
// que se fije lo apaga.
const fs = require('fs');
const path = require('path');
const https = require('https');
const persist = require('./persist');

const STOCK_FILE = path.join(__dirname, '..', 'stock.json');
const START = Math.max(0, parseInt(process.env.STOCK_START || '3', 10));
const CLAVE_AJUSTE = 'stock-ajuste.json';

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(STOCK_FILE, 'utf8'));
    if (typeof data.remaining === 'number') return data.remaining;
  } catch (e) { /* archivo no existe aún */ }
  return START;
}

function write(n) {
  try { fs.writeFileSync(STOCK_FILE, JSON.stringify({ remaining: n })); }
  catch (e) { console.error('[stock] Error guardando:', e.message); }
}

let remaining = read();
// Descuentos en vivo (Flow/Webpay) hechos después de la última sincronización
// con MercadoPago, para no perderlos al recalcular.
let ajusteLocal = 0;
const processed = new Set(); // evita descontar dos veces el mismo pago

// Último ajuste a mano: { unidades, desde (ISO), local (ventas Flow/Webpay
// después del ajuste) }. null = se usa STOCK_START / STOCK_SINCE.
let ajuste = null;
let versionAjuste = 0;            // una sincronización en vuelo no pisa un ajuste recién hecho
let guardado = Promise.resolve();
function guardarAjuste() {
  const copia = ajuste && { ...ajuste };
  guardado = guardado.then(() => persist.save(CLAVE_AJUSTE, copia))
    .catch(e => console.error('[stock] Error guardando el ajuste:', e.message));
  return guardado;
}
const listo = persist.load(CLAVE_AJUSTE, null).then(a => {
  if (versionAjuste === 0 && a && Number.isFinite(a.unidades) && !isNaN(Date.parse(a.desde))) {
    ajuste = { unidades: Math.max(0, Math.floor(a.unidades)), desde: a.desde, local: Math.max(0, Math.floor(Number(a.local) || 0)) };
    if (a.sinContar) ajuste.sinContar = true;
    remaining = Math.max(0, ajuste.unidades - ajuste.local);   // hasta que MercadoPago responda
    console.log(`[stock] ajuste guardado: ${ajuste.unidades} desde ${ajuste.desde}`);
  }
}).catch(e => console.error('[stock] No se pudo leer el ajuste guardado:', e.message));

// Cuenta pagos aprobados en MercadoPago desde `since` (usa paging.total).
function contarVentasMP(since) {
  return new Promise(resolve => {
    const token = (process.env.ACCESS_TOKEN || '').trim();
    if (!token || !since || isNaN(Date.parse(since))) return resolve(null);

    const begin = encodeURIComponent(new Date(since).toISOString());
    const end = encodeURIComponent(new Date().toISOString());
    const opts = {
      hostname: 'api.mercadopago.com',
      path: `/v1/payments/search?status=approved&range=date_created&begin_date=${begin}&end_date=${end}&limit=1`,
      headers: { Authorization: `Bearer ${token}` }
    };
    const req = https.get(opts, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try {
          const data = JSON.parse(raw);
          if (res.statusCode === 200 && data.paging && typeof data.paging.total === 'number') {
            return resolve(data.paging.total);
          }
          console.error('[stock] MP search error', res.statusCode, raw.substring(0, 200));
          resolve(null);
        } catch (e) { resolve(null); }
      });
    });
    req.on('error', e => { console.error('[stock] MP req error', e.message); resolve(null); });
    req.setTimeout(10000, () => { req.destroy(); resolve(null); });
  });
}

async function sincronizar() {
  await listo;
  const v = versionAjuste;
  const base = ajuste ? ajuste.unidades : START;
  const desde = ajuste ? ajuste.desde : (process.env.STOCK_SINCE || '').trim();
  const vendidasMP = await contarVentasMP(desde);
  if (vendidasMP === null) return; // sin token o sin fecha: se mantiene el conteo local
  if (v !== versionAjuste) return; // lo ajustaron mientras se consultaba: manda el ajuste
  const local = ajuste ? ajuste.local : ajusteLocal;
  const nuevo = Math.max(0, base - vendidasMP - local);
  if (nuevo !== remaining) {
    console.log(`[stock] sincronizado con MercadoPago: ${base} − ${vendidasMP} vendidas − ${local} locales = ${nuevo}`);
    remaining = nuevo;
    write(remaining);
  }
}

// Sincronizar al arrancar y luego cada 6 horas
sincronizar();
const relojSync = setInterval(sincronizar, 6 * 60 * 60 * 1000);
if (relojSync.unref) relojSync.unref(); // no mantiene vivo un proceso que ya terminó (pruebas)

function getStock() {
  return remaining;
}

// orderId: id único del pago para no descontar duplicados (webhooks repetidos)
// esMP: true cuando el descuento viene del webhook de MercadoPago (esos ya los
// cuenta la sincronización, así que no se suman al ajuste local).
function decrementStock(orderId, esMP) {
  if (orderId) {
    if (processed.has(orderId)) {
      console.log('[stock] pago ya contado:', orderId);
      return remaining;
    }
    processed.add(orderId);
  }
  if (remaining > 0) {
    remaining -= 1;
    if (!esMP) {
      if (ajuste) { ajuste.local += 1; guardarAjuste(); }
      else ajusteLocal += 1;
    }
    write(remaining);
  }
  console.log('[stock] unidad descontada — quedan:', remaining);
  return remaining;
}

// Fijar el stock a mano (endpoint /stock/ajustar protegido con STOCK_KEY).
// Queda guardado en la base y sobrevive a deploys y sincronizaciones.
function setStock(n) {
  remaining = Math.max(0, parseInt(n, 10) || 0);
  ajusteLocal = 0;
  versionAjuste += 1;
  ajuste = { unidades: remaining, desde: new Date().toISOString(), local: 0 };
  write(remaining);
  guardarAjuste();
  console.log('[stock] ajustado manualmente a', remaining);
  return remaining;
}

// Igual que setStock, pero espera a que el ajuste quede guardado (la IA DEUS
// solo dice «hecho» cuando ya no se puede perder).
async function fijarStock(n) {
  const r = setStock(n);
  await guardado;
  return r;
}

// «Hay, sin contar»: deja el número como está y marca que el dueño no lo está
// contando. Se guarda en la base como cualquier ajuste.
async function marcarSinContar() {
  await listo;
  versionAjuste += 1;
  ajuste = { unidades: remaining, desde: new Date().toISOString(), local: 0, sinContar: true };
  ajusteLocal = 0;
  guardarAjuste();
  await guardado;
  console.log('[stock] marcado como «hay, sin contar»');
  return remaining;
}
function sinContar() { return !!(ajuste && ajuste.sinContar); }

module.exports = { getStock, decrementStock, setStock, fijarStock, marcarSinContar, sinContar, _sincronizar: sincronizar };
