'use strict';
// Pedidos de Flow y Webpay mientras el cliente paga (4-dic-2026).
//
// Hasta ahora vivían solo en la memoria del servidor (un Map en cada ruta). Si
// Render se reiniciaba entre que el cliente apretaba Pagar y la pasarela
// confirmaba el pago (cada vez que se publica un cambio, por ejemplo), la venta
// entraba sin nombre, sin dirección ni color, y el correo de "Pago confirmado"
// no decía a quién despachar. Pasó de verdad: una venta por Mach de las 2:22 del
// 4-dic, un minuto después de publicar un cambio.
//
// Ahora el pedido completo se guarda también en el almacén durable (Postgres o
// disco, services/persist.js), como los de Mercado Pago en pedidos.json. Al
// confirmar se busca en este orden:
//   1. la memoria (lo normal, sin esperar nada);
//   2. lo guardado acá (si el servidor se reinició);
//   3. el pago empezado (services/intentos.js): al menos el nombre y el correo;
//   4. el correo que informa la pasarela.
// Desde el 3 en adelante el pedido va marcado `sinDatosEnvio` y el correo al
// dueño lo dice bien grande, con el correo del cliente para escribirle.
//
// Lleva datos de clientes: el archivo está en .gitignore y el servidor no sirve
// ningún .json (ver ARCHIVO_PRIVADO/EXT_PRIVADA en server.js). Nada de esto
// puede trabar un pago: guardar() no lanza y buscar() devuelve null si falla.

const ARCHIVO = 'pedidos-pasarela.json';
const MAX = 500;          // los más nuevos
const DIAS = 10;          // un pago que tarda (Mach, transferencia) cabe de sobra
const DIA_MS = 86400000;

const clave = (pasarela, orden) => String(pasarela || '').toLowerCase() + ':' + String(orden || '');
const copia = o => (o == null ? o : JSON.parse(JSON.stringify(o)));

function crearRegistro({ load, save, ahora = () => Date.now() }) {
  let lista = null;
  let cargando = null;
  let cola = Promise.resolve();

  function cargar() {
    if (lista) return Promise.resolve(lista);
    if (!cargando) {
      cargando = Promise.resolve()
        .then(() => load(ARCHIVO, []))
        .then(g => { lista = Array.isArray(g) ? g.filter(x => x && x.orden) : []; return lista; })
        .catch(e => { console.error('[pedidos-pasarela] Error cargando:', e.message); lista = []; return lista; });
    }
    return cargando;
  }

  function podar(l) {
    const corte = ahora() - DIAS * DIA_MS;
    for (let i = l.length - 1; i >= 0; i--) {
      const t = Date.parse(l[i].guardado);
      if (!isNaN(t) && t < corte) l.splice(i, 1);
    }
    if (l.length > MAX) l.splice(0, l.length - MAX);
  }

  // Encola un cambio sobre la lista y la guarda. Nunca lanza.
  function cambiar(fn) {
    const p = cola.then(cargar).then(l => {
      if (fn(l) === false) return;
      podar(l);
      return save(ARCHIVO, l);
    }).catch(e => console.error('[pedidos-pasarela] Error guardando:', e.message));
    cola = p;
    return p;
  }

  function guardar(pasarela, orden, pedido) {
    if (!orden || !pedido) return Promise.resolve();
    const k = clave(pasarela, orden);
    const reg = { pasarela: String(pasarela || '').toLowerCase(), orden: String(orden), guardado: new Date(ahora()).toISOString(), pedido: copia(pedido) };
    return cambiar(l => {
      const i = l.findIndex(x => clave(x.pasarela, x.orden) === k);
      if (i >= 0) l.splice(i, 1);
      l.push(reg);
    });
  }

  async function buscar(pasarela, orden) {
    if (!orden) return null;
    try {
      await cola;
      const k = clave(pasarela, orden);
      const r = (await cargar()).find(x => clave(x.pasarela, x.orden) === k);
      return r ? copia(r.pedido) : null;
    } catch (e) {
      console.error('[pedidos-pasarela] Error buscando:', e.message);
      return null;
    }
  }

  function marcar(pasarela, orden, status) {
    const k = clave(pasarela, orden);
    return cambiar(l => {
      const r = l.find(x => clave(x.pasarela, x.orden) === k);
      if (!r || !r.pedido || r.pedido.status === status) return false;
      r.pedido.status = status;
    });
  }

  async function todos() {
    await cola;
    return copia(await cargar());
  }

  return { guardar, buscar, marcar, todos };
}

// El pedido de una confirmación, aunque el servidor se haya reiniciado.
// Devuelve { pedido, origen } con origen 'memoria' | 'guardado' | 'intento' |
// 'pasarela' | null. intentos: lista de services/intentos.js (o una promesa).
async function recuperar({ registro, pasarela, orden, memoria, intentos, correoPasarela }) {
  if (memoria) return { pedido: memoria, origen: 'memoria' };
  const guardado = registro ? await registro.buscar(pasarela, orden) : null;
  if (guardado) return { pedido: guardado, origen: 'guardado' };
  let lista = [];
  try { lista = (await (typeof intentos === 'function' ? intentos() : intentos)) || []; } catch (e) { lista = []; }
  const intento = orden ? [...lista].reverse().find(x => x && String(x.orden) === String(orden)) : null;
  if (intento) {
    return {
      pedido: { customer: { name: intento.nombre || '', email: intento.email || correoPasarela || '' }, sinDatosEnvio: true, method: pasarela, status: 'pending' },
      origen: 'intento'
    };
  }
  const correo = String(correoPasarela || '').trim();
  if (correo.includes('@')) {
    return { pedido: { customer: { name: '', email: correo }, sinDatosEnvio: true, method: pasarela, status: 'pending' }, origen: 'pasarela' };
  }
  return { pedido: null, origen: null };
}

let instancia = null;
function registro() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearRegistro({ load: persist.load, save: persist.save });
  }
  return instancia;
}

// Atajos para las rutas de pago: nunca lanzan ni hacen esperar al cliente.
function guardar(pasarela, orden, pedido) {
  try { registro().guardar(pasarela, orden, pedido); } catch (e) { console.error('[pedidos-pasarela]', e.message); }
}
function marcar(pasarela, orden, status) {
  try { registro().marcar(pasarela, orden, status); } catch (e) { console.error('[pedidos-pasarela]', e.message); }
}

module.exports = { crearRegistro, registro, recuperar, guardar, marcar, ARCHIVO, MAX, DIAS };
