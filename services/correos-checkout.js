'use strict';
// Correos que alguien escribe en el checkout (pedido del dueño, 6-dic-2026:
// «con solo anotar su correo en el checkout ya debería quedar almacenado en
// nuestra base de datos»).
//
// Hasta ahora el correo llegaba al servidor recién al apretar «Pagar» (ver
// services/intentos.js). Quien lo escribía y se iba antes no quedaba en ninguna
// parte. Ahora el checkout lo manda apenas está bien escrito, con el nombre si
// ya lo puso, y queda acá (Postgres o disco, services/persist.js).
//
// Lleva datos de clientes: el archivo va en .gitignore, el servidor no sirve
// ningún .json y el panel lo muestra solo con su clave. Por ahora solo se
// guarda: NO entra en los correos masivos (11:11, recordatorios) hasta que el
// dueño lo decida. Nada de esto puede trabar la compra: anotar() no lanza.

const ARCHIVO = 'correos-checkout.json';
const MAX = 5000;
const DIA_MS = 86400000;
const CORREO_OK = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

function normal(email) { return String(email || '').trim().toLowerCase().replace(/\s+/g, '').slice(0, 254); }

function crearRegistro({ load, save, ahora = () => Date.now() }) {
  let lista = null;
  let cargando = null;
  let cola = Promise.resolve();

  function cargar() {
    if (lista) return Promise.resolve(lista);
    if (!cargando) {
      cargando = Promise.resolve()
        .then(() => load(ARCHIVO, []))
        .then(g => { lista = Array.isArray(g) ? g.filter(x => x && x.email) : []; return lista; })
        .catch(e => { console.error('[correos-checkout] Error cargando:', e.message); lista = []; return lista; });
    }
    return cargando;
  }

  // Uno por correo: si vuelve a escribirlo se actualiza la fecha (y el nombre,
  // si ahora viene). Devuelve la promesa del guardado (no hace falta esperarla).
  function anotar({ email, nombre } = {}) {
    const e = normal(email);
    if (!CORREO_OK.test(e)) return Promise.resolve(false);
    const n = String(nombre || '').trim().replace(/\s+/g, ' ').slice(0, 90);
    const p = cola.then(cargar).then(l => {
      const ya = l.findIndex(x => x.email === e);
      const ahoraIso = new Date(ahora()).toISOString();
      if (ya >= 0) {
        const r = l[ya];
        l.splice(ya, 1);
        r.ultimo = ahoraIso;
        r.veces = (r.veces || 1) + 1;
        if (n) r.nombre = n;
        l.push(r);
      } else {
        l.push({ email: e, nombre: n, fecha: ahoraIso, ultimo: ahoraIso, veces: 1 });
      }
      if (l.length > MAX) l.splice(0, l.length - MAX);
      return save(ARCHIVO, l);
    }).then(() => true).catch(err => { console.error('[correos-checkout] Error guardando:', err.message); return false; });
    cola = p;
    return p;
  }

  async function todos() {
    await cola;
    return JSON.parse(JSON.stringify(await cargar()));
  }

  // Para el panel: cuántos dejaron su correo en los últimos `dias` días y
  // cuántos de ellos compraron (cruzado con los correos de las compras).
  async function resumen({ dias = 7, compradores = [], lista: cuantos = 30 } = {}) {
    await cola;
    const l = await cargar();
    const desde = ahora() - dias * DIA_MS;
    const compraron = new Set((compradores || []).map(normal).filter(Boolean));
    const recientes = l.filter(x => { const f = Date.parse(x.ultimo || x.fecha); return !isNaN(f) && f >= desde; });
    const sinComprar = recientes.filter(x => !compraron.has(x.email));
    return {
      dias,
      dejaron: recientes.length,
      compraron: recientes.length - sinComprar.length,
      sinComprar: sinComprar.length,
      total: l.length,
      ultimosSinComprar: (cuantos > 0 ? sinComprar.slice(-cuantos) : []).reverse().map(x => ({ email: x.email, nombre: x.nombre || '', fecha: x.ultimo || x.fecha }))
    };
  }

  return { anotar, todos, resumen };
}

let instancia = null;
function registro() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearRegistro({ load: persist.load, save: persist.save });
  }
  return instancia;
}

module.exports = { crearRegistro, registro, normal, ARCHIVO, MAX };
