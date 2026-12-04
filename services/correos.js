'use strict';
// Correos que llegan al Gmail del dueño, para la IA DEUS (pedido del dueño,
// 4-dic-2026: "que la IA analice cada correo que llega").
//
// Los manda un Apps Script que corre en su propia cuenta de Gmail
// (automatizacion/gmail-correos-ia.gs) cada 10 minutos. Se guarda lo justo
// para entender el correo —de quién, asunto, fecha y un extracto— y nunca
// más de 14 días ni más de 150 correos. Los adjuntos no viajan.

const CLAVE = 'correos.json';
const MAX = 150;
const DIAS = 14;
const MAX_LOTE = 40;
const corto = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

function normalizar(c) {
  if (!c || typeof c !== 'object') return null;
  const id = corto(c.id, 80);
  const fecha = Date.parse(c.fecha);
  if (!id || isNaN(fecha)) return null;
  return {
    id,
    fecha: new Date(fecha).toISOString(),
    de: corto(c.de, 120),
    asunto: corto(c.asunto, 200) || '(sin asunto)',
    extracto: corto(c.extracto, 700),
    etiquetas: Array.isArray(c.etiquetas) ? c.etiquetas.slice(0, 6).map(e => corto(e, 40)).filter(Boolean) : []
  };
}

function servicio({ load, save, ahora = () => Date.now() } = {}) {
  let lista = null;
  async function cargar() {
    if (!lista) { const d = await load(CLAVE, null); lista = Array.isArray(d && d.correos) ? d.correos : []; }
    return lista;
  }
  function podar() {
    const limite = ahora() - DIAS * 86400000;
    lista = lista.filter(c => Date.parse(c.fecha) >= limite).sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha)).slice(-MAX);
  }
  return {
    // Devuelve solo los nuevos (los que ya estaban se ignoran: el script puede repetir).
    async agregar(correos) {
      await cargar();
      const ya = new Set(lista.map(c => c.id));
      const nuevos = (Array.isArray(correos) ? correos : []).slice(0, MAX_LOTE).map(normalizar).filter(c => c && !ya.has(c.id) && ya.add(c.id));
      if (!nuevos.length) return [];
      lista.push(...nuevos);
      podar();
      await save(CLAVE, { correos: lista });
      return nuevos;
    },
    async recientes(n = 20) {
      await cargar();
      podar();
      return lista.slice(-Math.max(1, Math.min(50, n))).reverse();
    },
    async ultimaLlegada() {
      await cargar();
      return lista.length ? lista[lista.length - 1].fecha : null;
    }
  };
}

module.exports = { normalizar, servicio, CLAVE };
