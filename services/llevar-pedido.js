'use strict';
// «Abrir en Safari/Chrome» con el pedido ya lleno (pedido #219, 6-dic-2026).
//
// El navegador de Instagram tiene su propio almacenamiento: lo que el cliente
// escribió ahí no lo ve Safari ni Chrome. Para que al cambiar de navegador no
// tenga que escribir todo de nuevo, el checkout deja acá su pedido (datos,
// dirección, colores, cantidad) y abre https://deusbrand.cl/?seguir=<id>. El
// otro navegador lo lee con ese id y lo escribe solo.
//
// Solo en memoria, 2 horas y 5 lecturas como mucho: no queda guardado en
// ninguna parte. El id es aleatorio (96 bits), imposible de adivinar.

const crypto = require('crypto');

const TTL_MS = 2 * 60 * 60 * 1000;
const MAX = 500;
const LECTURAS = 5;

const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const lista = (v, max, n) => (Array.isArray(v) ? v : []).slice(0, max).map(x => txt(x, n)).filter(Boolean);

// Solo lo que hace falta para rearmar el checkout, recortado.
function limpiar(d = {}) {
  const dir = d.shippingAddress || {};
  const cantidad = Math.min(10, Math.max(1, parseInt(d.cantidad, 10) || 1));
  const rescate = d.rescate || {};
  return {
    customerName: txt(d.customerName, 90),
    customerRut: txt(d.customerRut, 20),
    customerEmail: txt(d.customerEmail, 254),
    customerPhone: txt(d.customerPhone, 30),
    shippingAddress: { region: txt(dir.region, 60), commune: txt(dir.commune, 60), address: txt(dir.address, 160) },
    cantidad,
    colores: lista(d.colores, 10, 20),
    selectedColor: txt(d.selectedColor, 20),
    correas: lista(d.correas, 3, 20),
    soloTapones: d.soloTapones === true,
    soloCorreas: d.soloCorreas === true,
    codigoPremio: txt(d.codigoPremio, 40),
    colorPremio: txt(d.colorPremio, 20),
    // El clic del anuncio de Meta (cookie _fbc) para el otro navegador, solo si
    // tiene el formato de Meta (fb.1.<ms>.<fbclid>).
    fbc: /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{8,1000}$/.test(String(d.fbc || '')) ? String(d.fbc) : '',
    // El id del visitante en el navegador de Instagram (deus-vid, 64 letras
    // hexadecimales al azar): la compra en Safari lo manda a Meta junto al suyo,
    // así Meta une la visita del anuncio con la compra (23-dic-2026).
    vid: /^[0-9a-f]{64}$/.test(String(d.vid || '')) ? String(d.vid) : '',
    rescate: {
      medio: ['webpay', 'mercadopago'].includes(rescate.medio) ? rescate.medio : '',
      estado: ['rechazado', 'anulado', 'volvio'].includes(rescate.estado) ? rescate.estado : ''
    }
  };
}

function crearAlmacen({ ahora = () => Date.now() } = {}) {
  const m = new Map(); // id -> { datos, vence, lecturas }

  function podar() {
    const t = ahora();
    for (const [k, v] of m) if (v.vence <= t || v.lecturas >= LECTURAS) m.delete(k);
    while (m.size >= MAX) m.delete(m.keys().next().value);
  }

  function crear(datos) {
    podar();
    const id = crypto.randomBytes(12).toString('base64url');
    m.set(id, { datos: limpiar(datos), vence: ahora() + TTL_MS, lecturas: 0 });
    return id;
  }

  function leer(id) {
    const k = String(id || '');
    if (!/^[A-Za-z0-9_-]{16}$/.test(k)) return null;
    const r = m.get(k);
    if (!r) return null;
    if (r.vence <= ahora() || r.lecturas >= LECTURAS) { m.delete(k); return null; }
    r.lecturas++;
    return JSON.parse(JSON.stringify(r.datos));
  }

  return { crear, leer, tamano: () => m.size };
}

let instancia = null;
function almacen() {
  if (!instancia) instancia = crearAlmacen();
  return instancia;
}

module.exports = { crearAlmacen, almacen, limpiar, TTL_MS, LECTURAS };
