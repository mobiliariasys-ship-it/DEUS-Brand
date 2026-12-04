'use strict';
// Impuestos del mes, estimados (pedido del dueño, 4-dic-2026: "quiero después
// pagar impuestos desde el mismo dashboard, así ya caminamos para que se vaya
// alimentando de todo").
//
// Primer paso: con lo que el panel ya sabe, el IVA DÉBITO estimado de cada mes
// = lo vendido (con IVA incluido) menos lo devuelto, × 19/119. Una banda es un
// bien físico, así que toda venta lleva IVA.
//
// Lo que NO se calcula, a propósito: el crédito fiscal. Depende de las
// facturas de compra que tenga el dueño (importación, couriers, Mercado Libre,
// pasarelas), que el panel todavía no recibe. Se listan los gastos del mes
// para que la IA le recuerde juntar esas facturas, sin inventar el número.
// Tampoco el impuesto a la renta (PPM): depende del régimen tributario.

const IVA = 0.19;
const r = n => Math.round(Number(n) || 0);

// meses: lo que arma utilidad.agruparPorMes (de más viejo a más nuevo).
function armar(meses, ahoraMs) {
  const lista = (Array.isArray(meses) ? meses : []).slice(-3).map(m => {
    const vendido = r(m.ingresos);
    const devuelto = r(m.devolMonto);
    const base = Math.max(0, vendido - devuelto);
    return {
      mes: m.mes,
      enCurso: false,
      vendidoConIva: vendido,
      devueltoAClientes: devuelto,
      ivaDebitoEstimado: r(base * IVA / (1 + IVA)),
      ventasNetasSinIva: r(base / (1 + IVA)),
      gastosDelMes: {
        bandas: r(m.costoBandas), envios: r(m.costoEnvios), pasarela: r(m.pasarela),
        cargosMercadoLibre: r(m.cargosML), anunciosMetaConIva: r(m.ads), ivaDeAnunciosMeta: r(m.ivaAds)
      }
    };
  });
  const hoy = new Date(ahoraMs || Date.now()).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).slice(0, 7);
  for (const m of lista) m.enCurso = m.mes === hoy;
  const anterior = lista.filter(m => m.mes < hoy).pop() || null;
  return {
    nota: 'ESTIMACIÓN para orientar al dueño, no una declaración. ivaDebitoEstimado = (vendido − devuelto) × 19/119. ' +
      'El IVA a pagar en el F29 es el débito menos el crédito fiscal de sus facturas de compra, y el panel no tiene esas facturas: no calcules el crédito ni el total a pagar; ' +
      'recuérdale juntar las facturas de sus gastos (gastosDelMes) y confirmarlo con su contador. El F29 de un mes se declara y paga el mes siguiente ' +
      '(hasta el día 12, o el 20 si emite documentos electrónicos y declara por internet).',
    meses: lista,
    f29MesAnterior: anterior ? { periodo: anterior.mes, ivaDebitoEstimado: anterior.ivaDebitoEstimado } : null
  };
}

module.exports = { armar, IVA };
