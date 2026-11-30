// Publicidad de Mercado Libre por mes (pedido del dueño, 30-nov-2026).
//
// Antes cada venta de ML restaba un porcentaje fijo de publicidad sacado del
// resumen de octubre (12,88% del precio). En noviembre el dueño subió el
// presupuesto y gastó $665.869 en 50 ventas: $13.317 por venta, el 19,3%. El
// porcentaje fijo quedó corto y la utilidad de ML salía inflada.
//
// Ahora el dueño anota por mes lo que dice ML en Publicidad → Métricas:
//   - inversion: el gasto del mes en anuncios de ML.
//   - atribuidas / otras: "Ventas atribuidas" y "Otras ventas". Se cuentan
//     LAS DOS (decisión del dueño): los anuncios también empujan las que ML no
//     les atribuye, así que cada venta paga su parte pareja. Solo sirven para
//     mostrar el costo por venta; lo que se resta es la inversión completa.
//   - sumarIva: si el monto de ML viene sin IVA, se le suma el 19%.
// La utilidad reparte esa inversión entre las ventas de ML del mes
// (utilidad.aplicarPublicidadML). Un mes sin anotar usa el porcentaje fijo.
//
// Va al almacén (Postgres/archivo), no al repositorio: es público.
const ARCHIVO = 'publicidad-ml.json';
const INVERSION_MAX = 50000000;
const VENTAS_MAX = 10000;

const mesValido = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m));

function crearServicio({ load, save, ahora = () => Date.now() } = {}) {
  let meses = null;
  let cargando = null;

  async function cargar() {
    if (meses) return meses;
    if (!cargando) {
      cargando = Promise.resolve(load(ARCHIVO, null)).then(g => {
        meses = (g && g.meses && typeof g.meses === 'object') ? g.meses : {};
        return meses;
      });
    }
    return cargando;
  }
  const error = msg => Object.assign(new Error(msg), { deUsuario: true });
  const mesChile = () => new Date(ahora()).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);

  // { 'AAAA-MM': { inversion, atribuidas, otras, sumarIva, actualizado } }
  async function todos() {
    await cargar();
    return JSON.parse(JSON.stringify(meses));
  }

  async function guardar({ mes, inversion, atribuidas, otras, sumarIva } = {}) {
    await cargar();
    const m = String(mes || '').trim();
    const inv = Math.round(Number(inversion));
    const at = Math.round(Number(atribuidas) || 0);
    const ot = Math.round(Number(otras) || 0);
    if (!mesValido(m)) throw error('El mes no es válido.');
    if (m > mesChile()) throw error('El mes no puede ser futuro.');
    if (!(inv >= 0 && inv <= INVERSION_MAX)) throw error('La inversión tiene que estar entre $0 y $50.000.000.');
    if (!(at >= 0 && at <= VENTAS_MAX) || !(ot >= 0 && ot <= VENTAS_MAX)) throw error('Las ventas tienen que ser números entre 0 y 10.000.');
    meses[m] = { inversion: inv, atribuidas: at, otras: ot, sumarIva: !!sumarIva, actualizado: new Date(ahora()).toISOString() };
    await save(ARCHIVO, { meses });
    return Object.assign({ mes: m }, meses[m]);
  }

  async function quitar(mes) {
    await cargar();
    const m = String(mes || '');
    if (!meses[m]) return null;
    const q = meses[m];
    delete meses[m];
    await save(ARCHIVO, { meses });
    return Object.assign({ mes: m }, q);
  }

  return { todos, guardar, quitar };
}

let instancia = null;
function servicio() {
  if (!instancia) {
    const persist = require('./persist');
    instancia = crearServicio({ load: persist.load, save: persist.save });
  }
  return instancia;
}

module.exports = { ARCHIVO, mesValido, crearServicio, servicio };
