'use strict';
// La ruleta aprende sola (pedido del dueño, 23-dic-2026: «que se retroalimente para darme mejores
// resultados en absorción de datos»; las dos pruebas las aprobó ese mismo día: «dale hacelo»).
//
// Corren varias pruebas a la vez. A cada visitante le toca al azar una versión de cada una y siempre
// ve esa misma (la página la guarda en su navegador):
//  - momento: cuándo se abre sola la ruleta al entrar. a = a los 3 s (la de antes), c = al bajar a las
//    reseñas (la primera sección que no se ve al entrar: el precio ya está en la primera pantalla) o a
//    los 20 s. Se mide en correos por cada 100 visitantes nuevos (los que todavía no la han visto y se
//    quedan al menos 3 s): si se abre más tarde la ven menos personas, y lo que importa son los correos
//    en total. La b (a los 10 s) se sacó el 30-dic-2026 (el dueño: «armar las cuatro»): tenía 0% de
//    ser la mejor, con 57 correos de 583 personas (9,8 de cada 100) contra 14,3 de la a.
//  - correo (desde el 27-dic-2026; el dueño: «la posición donde va el correo, en la parte de arriba,
//    como sistema, e identificar cuál le va mejor»): a = la casilla bajo la ruleta (la de antes),
//    b = arriba, bajo el título, y la ruleta gira debajo, c = primero gira y después deja su correo para
//    guardar lo que ganó (el dueño, el mismo día: «dale la 1, hagámoslo como sistema para ver cuál es
//    mejor»), d = como la c, pero gira sola apenas se abre, sin apretar nada (el dueño, el mismo día: «dale la 1 con
//    una versión de testeo»; de las primeras 64 personas que vieron la c, 47 no giraron). Se mide en correos por cada 100 que ven la ruleta. Reemplazó a la del mensaje (rpx: anunciar los «2 giros gratis»), que se retiró ese día
//    porque el dueño dejó un solo giro; iba pareja: 134 correos de 751 personas contra 97 de 575. La c y la d se
//    sacaron el 30-dic-2026 (el dueño: «armar las cuatro»): juntaban la mitad de correos (29 de 304 y 22 de 246
//    personas, contra 104 de 546 la a y 96 de 469 la b) y vendieron 3 de 550, contra 12 de 1.015. Quedan a y b.
//  - aviso (desde el 30-dic-2026): qué dice el aviso de abajo a quien cerró la ruleta sin dejar su correo. a = «Gana una
//    DEUS Band» con la banda y «Participar» (como estaba), b = «🎁 1 giro gratis» con la ruletita girando y
//    «Girar». La cerró el dueño ese mismo día con la a, que ahora dice «gratis». Del 24 al 30-dic lo vieron 1.744 personas y lo tocaron 47. Se mide en correos por cada 100 que lo ven.
//  - diseno (desde el 30-dic-2026): cómo se ve ese aviso. a = la ruleta asomada en celeste, c = la misma en rosado.
//    Decide cuántos lo tocan de cada 100 que lo ven. La b y la d (la banda asomada, en celeste y en rosado) se sacaron
//    el 2-ene-2027.
//  - interes (desde el 30-dic-2026): a quien lleva un minuto en la página después de ver el precio sin dejar su correo.
//    a = se le abre la ruleta encima (como estaba; del 24 al 30-dic la vieron así 278 y dejaron su correo 13), b = se
//    ilumina la pestaña dorada, sin tapar la banda que está mirando. Correos por cada 100 que llegan a ese momento, con
//    el freno de ventas en las dos versiones: la que se queda no puede ser la que vende menos.
//  - reloj (desde el 27-dic-2026): dónde va el contador del sorteo. a = sobre la ruleta (como estaba), b = abajo de todo,
//    c = en la etiqueta de arriba, en una línea. También en correos por cada 100 que ven la ruleta.
//  - usar (desde el 27-dic-2026): a quien ganó sin dejar su correo (c y d de la anterior), ¿se le ofrece «Usarlo
//    ahora»? a = solo guardarlo con su correo, b = además, ir directo a comprar con el precio rebajado. Se mide en
//    cuántos abren la compra con su premio; aparte se ve cuántos dejan su correo (en la ruleta o en el checkout).
//  - afuera (desde el 2-ene-2027; el dueño: «hace la 1 y la 2», para que no cierren tanto la ruleta): a = tocar afuera
//    de la tarjeta la cierra (como estaba), b = no la cierra: quedan la ✕ y «No, gracias», y la ✕ se marca. Correos por
//    cada 100 que ven la ruleta.
//  - dedo (el mismo día): cuando se abre sola al entrar, a = a los 3 s aunque esté deslizando la página (como estaba),
//    b = si está deslizando, espera a que pare y se abre 1,5 s después (como mucho a los 10 s; el dueño: «1 a 2 segundos»).
//    Correos por cada 100 visitantes nuevos, como el momento.
//
// Cada día reparte las visitas nuevas según la probabilidad de que cada versión sea la mejor
// (muestreo de Thompson con lo juntado hasta ayer), sin bajar ninguna de 10%. Antes de tener 150
// por versión reparte parejo. Cuando una es la mejor con 95% de seguridad tres días seguidos, y
// cada versión tiene al menos 800, queda para todos. Freno: si una deja claramente menos ventas
// que la de antes (95% de seguridad, con 500 por versión y 8 ventas en la de antes, para que la
// suerte no la frene), queda en el piso y no puede ganar, aunque junte más correos. Se revisa cada
// día: si con más datos deja de vender menos, vuelve a competir.
//
// La página cuenta en /track/event, una vez por persona: rpm-<v> (entró a la prueba del momento) y
// rpm-<v>-giro (dejó su correo); en cada visita de alguien de la prueba, rpm-<v>-cli, para que su
// compra lo lleve entre sus acciones. Lo mismo con rpr- para la del contador y rpc- para la del correo; en la c, además,
// rpc-c-tira (o -d-) cuando gira, antes de dejar su correo. En la de «Usarlo ahora» (rpu-), -giro es que abrió la
// compra con su premio y -tira, que dejó su correo. rpa- es la del aviso de abajo, rpi-, la del minuto después del
// precio, rpf-, la de tocar afuera, y rpg-, la del dedo. Solo cuentas: nada de clientes.
//
// El dueño puede elegir una sin esperar el 95% (`elegida` en la prueba): desde ese día la ven todos, como una ganadora,
// y queda anotado que la eligió él. Una prueba decidida, por él o sola, sale del panel el mismo día (`corriendo`; el dueño,
// 1-ene-2027: «saca todas las decididas del dashboard»): la ganadora queda puesta y lo que juntó sigue en /admin/metricas. El 30-dic-2026 eligió la b del contador («dejémosla abajo no más») y la b de «Usarlo
// ahora» («déjalo, es mejor»).

const ARCHIVO = 'ruleta-pruebas.json';
const PISO = 0.10;
const SORTEOS = 4000;
const SEGURIDAD = 0.95;
const DIAS_SEGUIDOS = 3;
const SEGURO_PARA_DECIR = 0.75; // con menos, en las que deciden con ventas se dice que van parejos
const FRENO = 0.95;
const FRENO_MIN = 500;
const FRENO_VENTAS_MIN = 8;
const ORDENES_GUARDADAS = 500;
const DIAS_GUARDADOS = 120;
const EVALUACIONES_GUARDADAS = 60;

const PRUEBAS = {
  momento: {
    nombre: 'Cuándo se abre la ruleta al entrar',
    prefijo: 'rpm',
    mide: 'correos por cada 100 visitantes nuevos',
    quienes: 'visitantes nuevos',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'A los 3 segundos (la de antes)',
      c: 'Al bajar a las reseñas o a los 20 segundos',
    },
    cortos: { a: 'A (3 s)', c: 'C (reseñas o 20 s)' },
    // Se decidió sola el 2-ene-2027: ganó la A con 97% (14 correos por cada 100 visitantes nuevos, contra 12 con la C). La
    // decisión vive en la base; `decidida` la deja escrita también acá, para que la revisión de coherencia (que corre sin
    // la base) sepa que la `g` de la página es la que ganó. No es una elegida: la eligieron los números, no el dueño.
    decidida: { version: 'a', fecha: '2027-01-02' },
  },
  correo: {
    nombre: 'Cómo pide el correo la ruleta',
    prefijo: 'rpc',
    mide: 'correos por cada 100 que ven la ruleta',
    quienes: 'personas que vieron la ruleta',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'Abajo de la ruleta (la de antes)',
      b: 'Arriba, bajo el título: la ruleta gira debajo',
    },
    cortos: { a: 'A (abajo)', b: 'B (arriba)' },
    // La cerró el dueño el 30-dic-2026 («esas cosas que no venden nada, sácalas»; «dale las 3»): arriba juntaba los
    // mismos correos (111) entre menos gente, pero compraron 4 de 537 personas; abajo, 8 de 586.
    elegida: { version: 'a', fecha: '2026-12-30' },
  },
  // Las dos que siguen las aprobó el dueño el 30-dic-2026 («armar las cuatro»), con el embudo de correos de esa semana.
  aviso: {
    nombre: 'Qué dice el aviso de abajo',
    prefijo: 'rpa',
    mide: 'correos por cada 100 que ven el aviso',
    quienes: 'personas que vieron el aviso de abajo',
    arranque: 300,
    decidir: 2000,
    versiones: {
      a: '«Gana una DEUS Band gratis», con la banda y «Participar» (como estaba)',
      b: '«🎁 1 giro gratis», con la ruletita girando y «Girar»',
    },
    cortos: { a: 'A (Gana una DEUS Band)', b: 'B (1 giro gratis)' },
    // La cerró el dueño el mismo día que partió: «queda raro giro gratis, mejor solo deja gana una DEUS Band gratis en las
    // dos situaciones». La página ya no reparte la b.
    elegida: { version: 'a', fecha: '2026-12-30' },
  },
  // Los cuatro diseños que eligió el dueño ese mismo día («ruleta asomada celeste, neón celeste con la banda asomada y las
  // mismas pero en rosado, testeemos esos 4»). Dicen lo mismo («Gana una DEUS Band gratis» y, desde el 1-ene-2027, que son 3
  // ganadores: el texto cambia a la vez en los cuatro), así que decide cuál se toca más (47 de los 1.744 que vieron el
  // de antes); aparte se ve cuántos dejan su correo. No hay una «de antes»: el freno de ventas va entre todas.
  // Mínimos simulados con las 265 personas que lo ven al día: si uno se toca bastante más, decide en 2 a 6 semanas y eligió
  // bien 27 de 29 veces.
  diseno: {
    nombre: 'Cómo se ve el aviso de abajo',
    prefijo: 'rpd', tira: 'ac', aparte: 'dejaron', paso: 'tocaron el aviso', unidad: 'de 100', sinAntes: true,
    mide: 'cuántos lo tocan, de cada 100 que ven el aviso',
    quienes: 'personas que vieron el aviso de abajo',
    arranque: 200,
    decidir: 500,
    frenoParejo: true,
    // La b y la d (la banda asomada, en celeste y en rosado) las sacó el dueño el 2-ene-2027 («dale», a la propuesta de
    // dejar solo la ruleta para que se decida antes): del 30-dic al 2-ene, con la banda tocaron el aviso 4 de 306 personas y
    // con la ruleta, 14 de 289. Quien tenía la b o la d entra de nuevo a la a o la c, como persona nueva (RETIRADAS).
    versiones: {
      a: 'La ruleta asomada, en celeste',
      c: 'La ruleta asomada, en rosado',
    },
    cortos: { a: 'A (ruleta celeste)', c: 'C (ruleta rosada)' },
  },
  // La de antes interrumpe a quien está mirando la banda: por eso el freno va en las dos (frenoParejo).
  interes: {
    nombre: 'Al minuto de ver el precio: abrir la ruleta o iluminar la pestaña',
    prefijo: 'rpi',
    mide: 'correos por cada 100 que llegan a ese momento',
    quienes: 'personas que llevaban un minuto en la página después de ver el precio, sin dejar su correo',
    arranque: 100,
    decidir: 500,
    frenoParejo: true,
    versiones: {
      a: 'Se abre la ruleta encima (como estaba)',
      b: 'Se ilumina la pestaña dorada, sin tapar nada',
    },
    cortos: { a: 'A (se abre)', b: 'B (se ilumina la pestaña)' },
  },
  // Idea del dueño (27-dic-2026, con una captura): «quizás el contador podría quedar abajo de la ruleta, hazlo como otra
  // opción, juega con opciones válidas y con coherencia». El reloj del sorteo empujaba el botón hacia abajo: en un iPhone
  // chico, con la casilla bajo la ruleta, «Girar y participar» no se veía. En la b y la c, sí.
  reloj: {
    nombre: 'Dónde va el contador del sorteo',
    prefijo: 'rpr',
    mide: 'correos por cada 100 que ven la ruleta',
    quienes: 'personas que vieron la ruleta',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'Sobre la ruleta (como estaba)',
      b: 'Abajo de todo, antes de «No, gracias»',
      c: 'En la etiqueta de arriba, en una línea: la ruleta se ve más grande',
    },
    cortos: { a: 'A (sobre la ruleta)', b: 'B (abajo)', c: 'C (en la etiqueta)' },
    // La eligió el dueño (30-dic-2026, «dejémosla abajo no más»): iba ganando, 17,8 correos por cada 100 contra 16,7.
    elegida: { version: 'b', fecha: '2026-12-30' },
  },
  // Aprobada por el dueño el 27-dic-2026: de los primeros 17 que giraron antes de dejar su correo, 7 se fueron sin
  // guardar su premio y, si compraban, no se les descontaba.
  usar: {
    nombre: '«Usarlo ahora» para quien ganó y no ha dejado su correo',
    prefijo: 'rpu', tira: 'ab', aparte: 'dejaron', paso: 'abrieron la compra con su premio', unidad: 'de 100',
    mide: 'cuántos abren la compra con su premio, de cada 100 que ganan',
    quienes: 'personas que ganaron',
    arranque: 100,
    decidir: 600,
    versiones: {
      a: 'Solo guardarlo con su correo (como estaba)',
      b: 'También «Usarlo ahora»: directo a comprar con el precio rebajado',
    },
    cortos: { a: 'A (guardar)', b: 'B (usarlo ahora)' },
    // La eligió el dueño (30-dic-2026, «usarlo ahora, déjalo, es mejor»): de 55 que ganaron, 6 abrieron la compra con su
    // premio y 4 compraron; con la de antes, 3 de 67 y ninguna compra. Las dos juntaron 16 correos.
    elegida: { version: 'b', fecha: '2026-12-30' },
  },
  // Las dos que siguen las aprobó el dueño el 2-ene-2027 («hace la 1 y la 2»), para que no cierren tanto la ruleta que se
  // abre sola: del 31-dic al 2-ene, de 738 personas de Instagram que la vieron abrirse sola, 108 dejaron su correo; de las
  // 36 que la abrieron ellas, 21. La b de las dos la deja en pantalla un poco más, sin tapar más ni agregar nada.
  afuera: {
    nombre: 'Tocar afuera de la ruleta: ¿la cierra?',
    prefijo: 'rpf',
    mide: 'correos por cada 100 que ven la ruleta',
    quienes: 'personas que vieron la ruleta',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'Tocar afuera la cierra (como estaba)',
      b: 'Tocar afuera no la cierra: quedan la ✕ y «No, gracias»',
    },
    cortos: { a: 'A (afuera la cierra)', b: 'B (solo la ✕)' },
  },
  dedo: {
    nombre: 'Si está deslizando la página cuando toca abrirse sola',
    prefijo: 'rpg',
    mide: 'correos por cada 100 visitantes nuevos',
    quienes: 'visitantes nuevos',
    arranque: 150,
    decidir: 800,
    versiones: {
      a: 'Se abre a los 3 s igual (como estaba)',
      b: 'Espera a que deje de deslizar y se abre 1,5 s después (como mucho a los 10 s)',
    },
    cortos: { a: 'A (a los 3 s)', b: 'B (espera que pare)' },
  },
  // ── Los correos aprenden (pedido del dueño, 25-dic-2026: «un sistema de aprendizaje de correos
  // para que se autoalimenten de información y aprendan solos»). Cada correo de la ruleta prueba
  // ganchos distintos en su asunto y su línea de vista previa (services/correos-ganchos.js): lo
  // que se ve en la notificación del celular. Mismo motor que la ruleta: «n» = correos enviados
  // (los anota el servidor al mandarlos), «correos» = clics (la tienda al llegar desde el correo)
  // y ventas = compras de quien llegó desde ese correo. a = el asunto de antes.
  rec1: {
    familia: 'correos', exito: 'clics',
    nombre: 'Recordatorio 1 (5 h después de girar)',
    prefijo: 'cr1',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Te subimos el premio… vence pronto»)', b: 'Beneficio: premio + envío gratis + 2 correas', c: 'Precio final con el premio', d: 'Sin mensualidad' },
    cortos: { a: 'A (antes)', b: 'B (envío + correas)', c: 'C (precio final)', d: 'D ($0 al mes)' },
  },
  rec2: {
    familia: 'correos', exito: 'clics',
    nombre: 'Recordatorio 2 (6 h antes de vencer)',
    prefijo: 'cr2',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Último aviso: tu código vence en …»)', b: 'Horas que quedan + precio final', c: 'Último aviso + envío gratis', d: 'Vence hoy + 2 correas incluidas' },
    cortos: { a: 'A (antes)', b: 'B (horas + precio)', c: 'C (último aviso)', d: 'D (2 correas)' },
  },
  resc1: {
    familia: 'correos', exito: 'clics',
    nombre: 'Rescate 1 (al vencer el premio)',
    prefijo: 'cs1',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Te guardamos … en tu DEUS Band»)', b: 'Sin riesgo: 10 días para probarla', c: 'Precio final hasta mañana', d: 'Envío gratis en 1 a 2 días' },
    cortos: { a: 'A (antes)', b: 'B (10 días para probarla)', c: 'C (precio final)', d: 'D (envío gratis)' },
  },
  resc2: {
    familia: 'correos', exito: 'clics',
    nombre: 'Rescate 2 (último aviso del descuento)',
    prefijo: 'cs2',
    mide: 'clics por cada 100 correos enviados',
    quienes: 'correos enviados',
    arranque: 150,
    decidir: 800,
    versiones: { a: 'El asunto de antes («Último aviso: tu descuento … vence»)', b: 'Prueba social: +1.000 en Chile', c: 'Último aviso con el precio final', d: 'Batería de 20 días' },
    cortos: { a: 'A (antes)', b: 'B (+1.000 en Chile)', c: 'C (precio final)', d: 'D (20 días de batería)' },
  },
  // ── La tienda aprende (pedido del dueño, 26-dic-2026: «que la página completa se arme un sistema
  // de aprendizaje de optimización para ventas en conjunto con los datos del dashboard»). Todas a la
  // vez: cada persona ve su versión de cada una, y como se sortean por separado no se estorban. Acá
  // el éxito son las VENTAS de bandas: «n» = quienes entraron, «correos» = los que dieron el paso
  // siguiente (def.paso, que solo se muestra) y ventas = sus compras. Una compra de solo correas no
  // cuenta (pedido del dueño; lo cuida PRUEBAS_T en index.html). a = la página como estaba. Pocas
  // versiones por prueba a propósito: con ~8 ventas al día, cuatro no se deciden ni en dos meses.
  // Los mínimos salen de simular el motor con el tráfico de diciembre (26-dic-2026): con ellos quedó
  // una versión peor en 0 a 2% de los casos. Para una prueba nueva: acá y en PRUEBAS_T de index.html.
  // La primera la pidió el dueño como ejemplo («cuál es mejor que esté a la izquierda, el $0
  // o los 20 días de batería»). Entra quien baja hasta ahí.
  orden: {
    familia: 'tienda', exito: 'ventas', paso: 'abren el checkout',
    nombre: 'Qué va a la izquierda: 20 días o $0',
    prefijo: 'to1', mide: 'ventas por cada 100 que bajan hasta ahí', quienes: 'personas que bajaron hasta ahí',
    arranque: 200, decidir: 1500, ventasMin: 100,
    versiones: { a: '20 días de batería a la izquierda (como estaba)', b: 'Suscripción $0 a la izquierda' },
    cortos: { a: 'A (20 días primero)', b: 'B ($0 primero)' },
    // La cerró el dueño el 30-dic-2026 («esas cosas que no venden nada, sácalas»; «dale las 3»): con «$0» primero
    // compraron 8 de 577 personas y con «20 días» primero, 11 de 568.
    elegida: { version: 'a', fecha: '2026-12-30' },
  },
  // Los dos diseños que eligió el dueño el 30-dic-2026 entre seis píldoras («testeemos la 12 y la 13, en la 12 que se cambie
  // el color de la banda cuando seleccionen el rosado»). Reemplazan a la línea simple: no hay una «de antes».
  pildora: {
    familia: 'tienda', exito: 'ventas', paso: 'abren el checkout', sinAntes: true,
    nombre: 'Cómo se ve «Únete a +1.000 usuarios»',
    prefijo: 'tj1', mide: 'ventas por cada 100 que bajan hasta ahí', quienes: 'personas que bajaron hasta ahí',
    arranque: 200, decidir: 1500, ventasMin: 100,
    versiones: { a: 'Píldora con la banda asomada, del color elegido', b: 'Píldora de lado a lado, con el número grande' },
    cortos: { a: 'A (con la banda)', b: 'B (de lado a lado)' },
    // La cerró el dueño el 1-ene-2027 («ya ganó»): con la banda compraron 10 de 199 personas que bajaron hasta ahí y de lado
    // a lado, 2 de 224. Era el diseño que él había pedido no tocar. Va escrita así en la página, sin esperar al reparto.
    elegida: { version: 'a', fecha: '2027-01-01' },
  },
  // ── El checkout aprende (pedido del dueño, 26-dic-2026: «con que tenga el número puedo pedirle los datos
  // después; quiero absorber más ventas y tener un sistema de checkout de testeo para convertir mejor»). Del 12
  // al 25-dic abrieron el checkout 759, empezaron a llenar sus datos 214 y compraron 104. Desde ese día basta
  // una forma de contactarlo para pagar (services/datos-envio.js); esto prueba qué pedir. El dueño: «unos nombre
  // y teléfono, otros nombre y correo, y que se mantenga la mejor». Con pocos campos se abandona menos, y el
  // teléfono sin decir para qué hace abandonar a 14% (Baymard): por eso cada dato dice para qué es. A favor del
  // correo: el que llega de la ruleta ya lo tiene puesto (6 de cada 10) y permite el rescate a los 10 minutos.
  // Reemplazó a la prueba del teclado de Android (td1), que alcanzó a correr unas horas. La b (solo nombre y teléfono)
  // se sacó el 28-dic-2026 (el dueño: «saca el de nombre y teléfono, es el que menos deja»): al 27-dic, de 32 personas
  // que la vieron apretaron pagar 4 y compró 1; con la a, 9 y 4 de 25; con la c, 6 y 5 de 29. Quien la tenía entra de
  // nuevo a la a o la c (cuenta como persona nueva) y sus marcas se botan (RETIRADAS).
  formulario: {
    familia: 'tienda', exito: 'ventas', paso: 'aprietan pagar',
    nombre: 'Cuánto pide el checkout antes de pagar',
    prefijo: 'tf1', mide: 'ventas por cada 100 que abren el checkout', quienes: 'personas que abrieron el checkout',
    arranque: 60, decidir: 200, ventasMin: 120,
    versiones: { a: 'Todos los datos a la vista', c: 'Solo nombre y correo, en una pantalla: lo demás se pide después de pagar' },
    cortos: { a: 'A (todos los datos)', c: 'C (nombre y correo)' },
    checkout: { parte: 'Cuántos datos pedir', a: 'con todos los datos a la vista', c: 'con solo nombre y correo en una pantalla' },
    // La cerró el dueño el 31-dic-2026 con la a («dale, deja solo la a»): le parecía que sin la dirección a la vista la
    // gente desconfiaba. En total iban parejas (13 de 125 personas compraron con la a y 14 de 133 con la c), pero en
    // Instagram la a iba adelante (11 de 100 contra 7 de 104), y con la a Meta recibe el teléfono y la comuna de la compra.
    // Para pagar sigue bastando el teléfono o el correo.
    elegida: { version: 'a', fecha: '2026-12-31' },
  },
  // Qué medio de pago va primero («que el sistema lo analice: cuál es el sistema de pago que menos problemas
  // ofrece y ponerlo primero»; y el 27-dic-2026, «según el que se ocupe más y tenga menos errores»). El orden
  // mueve poco las ventas: con ~50 checkouts al día, decidirlo solo con ellas tomaría más de un año. Por eso esta
  // va GUIADA: cada día mira cuál se usa más y cuál falla menos en los pagos de verdad (motivos-pago.js →
  // comparar, guiaMedios) y lo pone primero, por separado en Instagram y en los navegadores normales. El otro orden sigue saliendo a unos pocos, para comprobarlo con ventas: quien
  // elige Mercado Pago puede ser distinto de quien elige Webpay, y eso solo lo dice la prueba. a = como estaba.
  // Desde el 30-dic-2026 Mercado Pago va primero para todos, también en Safari y Chrome: lo eligió el dueño («muestra las
  // dos opciones de pago, solo deja Mercado Pago primera; parece que la gente le da más confianza cuando ve dos opciones
  // de pago»). La guía queda armada por si la reabre (se saca `elegida`).
  medios: {
    familia: 'tienda', exito: 'ventas', paso: 'aprietan pagar', guiada: true,
    nombre: 'Qué medio de pago va primero',
    prefijo: 'tm1', mide: 'ventas por cada 100 que abren el checkout', quienes: 'personas que abrieron el checkout',
    arranque: 60, decidir: Infinity, // no queda fija: se revisa todos los días
    elegida: { version: 'b', fecha: '2026-12-30' },
    versiones: { a: 'Webpay primero (como estaba)', b: 'Mercado Pago primero' },
    cortos: { a: 'A (Webpay primero)', b: 'B (Mercado Pago primero)' },
    checkout: { parte: 'Qué medio de pago va primero', a: 'con Webpay primero', b: 'con Mercado Pago primero' },
  },
  // Quien abrió la compra, no compró y vuelve (idea aprobada por el dueño, 27-dic-2026). En 7 días la abrieron 264 y
  // 184 se fueron sin escribir nada. Desde el 28-dic-2026, solo con su descuento de la ruleta puesto. Entra de 3 minutos a 7 días después de abrirla, cuando le tocaría ver el aviso.
  // Simulado con 10 personas al día: nunca eligió la peor (14 de 14) y, si una es mejor, decide en unos dos meses.
  vuelve: {
    familia: 'tienda', exito: 'ventas', paso: 'vuelven a abrir la compra',
    nombre: '«Tu DEUS Band te espera» para quien vuelve sin haber comprado',
    prefijo: 'te1', mide: 'ventas por cada 100 que vuelven', quienes: 'personas con descuento de la ruleta que abrieron la compra, no compraron y volvieron',
    arranque: 40, decidir: 150, ventasMin: 40,
    versiones: { a: 'Sin aviso (como estaba)', b: 'Abajo, su banda con su color y su precio, y «Comprar»' },
    cortos: { a: 'A (sin aviso)', b: 'B (te espera)' },
    // El dueño la sacó el 30-dic-2026 («saca eso de tu DEUS Band color negra te espera, no está funcionando o sí?»): con
    // el aviso, de 15 personas 6 volvieron a abrir la compra y ninguna compró; sin él, compró 1 de 13.
    elegida: { version: 'a', fecha: '2026-12-30' },
  },
  // El dueño, 27-dic-2026: «que los lleve al checkout cuando terminen de girar la ruleta… el 50% de las veces, para
  // testear». En 7 días 449 dejaron su correo en la ruleta y 145 usaron su premio. Ojo al leerla: del 6 al 26-dic, de los
  // que pasaban de la ruleta al checkout compraba 1 de cada 10, y de los que lo abrían por su cuenta, 1 de cada 5. Por eso
  // decide la venta, no cuántos lo abren. Quien está en la b no entra a «usar».
  lleva: {
    familia: 'tienda', exito: 'ventas', paso: 'aprietan pagar',
    nombre: 'Al terminar de girar, ¿lo lleva solo a la compra?',
    prefijo: 'tl1', mide: 'ventas por cada 100 que giran', quienes: 'personas que giraron la ruleta',
    arranque: 60, decidir: 300, ventasMin: 40,
    versiones: { a: 'Se queda en su premio y decide (como estaba)', b: 'Ve su premio y la compra se abre sola, con el descuento puesto' },
    cortos: { a: 'A (decide)', b: 'B (lo lleva)' },
    // La cerró el dueño el 30-dic-2026 («esas cosas que no venden nada, sácalas»; «dale las 3»): abrirse sola no vendió
    // más (compraron 7 de 204 personas que giraron; sin abrirse sola, 8 de 234) y es algo que salta sin que lo pidan.
    elegida: { version: 'a', fecha: '2026-12-30' },
  },
  // En qué orden van las reseñas (el dueño, 2-ene-2027: «testea cómo quedan mejor las reseñas, en qué orden; el video siempre
  // déjalo primero»). El video de Marcelo va primero para todos y cambia lo que viene después: la mayoría mira las dos o tres
  // primeras y no desliza más. Hasta ese día salían al azar en cada visita (30-dic-2026). Del 26-dic al 1-ene llegaron a las
  // reseñas unas 300 visitas al día, así que cada versión junta unas 100 personas diarias. Qué reseña va primero en la b y la
  // c está en ORDEN_RESENAS (index.html). Entra quien llega a verlas; el paso es abrir el checkout.
  resenas: {
    familia: 'tienda', exito: 'ventas', paso: 'abren el checkout',
    nombre: 'En qué orden van las reseñas (el video siempre primero)',
    prefijo: 'tr1', mide: 'ventas por cada 100 que llegan a las reseñas', quienes: 'personas que llegaron a las reseñas',
    arranque: 200, decidir: 1500, ventasMin: 100,
    versiones: { a: 'Después del video, al azar en cada visita (como estaba)', b: 'Después del video, las que cuentan que llegó bien y cómo los atendieron', c: 'Después del video, una de cada color: gris, rosada y negra' },
    cortos: { a: 'A (al azar)', b: 'B (llegó bien)', c: 'C (los 3 colores)' },
  },
};
// Familias: «ruleta» (las dos de la página), «correos» (las de los correos de la ruleta) y
// «tienda» (las de la página de la tienda, que deciden con ventas).
const familiaDe = k => PRUEBAS[k].familia || 'ruleta';
// Lo que cuenta como éxito para decidir: ventas en las de la tienda; en las demás, correos o clics.
const exitosDe = (k, x) => (PRUEBAS[k].exito === 'ventas' ? x.ventas : x.correos);

const EVENTO = new RegExp('^accion:(' + Object.keys(PRUEBAS).map(k => PRUEBAS[k].prefijo).join('|') + ')-([a-z])(?:-(giro|cli|tira))?(-ig)?$');
// ── Instagram manda en el checkout ── (el dueño, 27-dic-2026: «por gente, donde más llega: por Instagram llegan más
// y tiene la mayoría de las ventas; tómalo como referencia para el sistema del checkout, solo si es aplicable y
// conveniente»). Llegan por ahí 8 de cada 10 visitas y 469 de las 758 compras registradas. En las pruebas del
// checkout cuentan todas las personas y, si los de Instagram dicen otra cosa, mandan ellos. Simulado (31
// checkouts al día, 100 días): decide bien más seguido que mirando a todos juntos (62 contra 56 de cada 100 veces
// si todos se comportan igual; 49 contra 12 si Instagram es distinto) y más rápido que mirando solo a Instagram.
// La de los medios de pago no: esa va por separado en cada navegador (ver evaluar).
const mandaIG = k => !!PRUEBAS[k].checkout && !PRUEBAS[k].guiada;
const IG_MIN = 30;      // personas de Instagram por versión para que su opinión cuente
const IG_PARTE = 0.75;  // con esta parte de los mínimos (personas y ventas), Instagram decide solo
// Pruebas que ya no corren: sus marcas (de quien quedó con la página abierta) se botan, no se cuentan como
// una acción más de la visita.
// tf1-b: la versión b del formulario, sacada el 28-dic-2026. tg1: qué ve quien usa su premio de la ruleta (a = directo
// al checkout, b = primero la banda con su precio rebajado). La cerró el dueño el 29-dic-2026 («A, ya defínelo») antes
// de que alcanzara a decidir sola: compraron 6 de 18 personas con la a y 1 de 19 con la b. Todos van directo.
// tn1: un solo medio de pago a la vista en Instagram, Facebook y TikTok, con el otro en un link chico (27 al 29-dic-2026).
// La cerró el dueño («dejar las dos opciones de pago es lo mejor»): no se notó diferencia. Con los dos compraron 3 de 49
// personas y apretaron pagar 7; con uno solo, 5 de 58 y 8.
// tp1: la garantía de 10 días sobre los botones de pago. La dejó fija el dueño el 29-dic-2026 («pone el B, déjalo
// definitivo»), antes de que alcanzara a decidir sola: con ella compraron 12 de 24 personas y sin ella 6 de 14 (en
// Instagram, 7 de 17 y 4 de 12). La ven todos, desde que abren la compra.
// tu1: dónde va «Únete a +1.000 usuarios». La dejó fija el dueño el mismo día, justo bajo la compra («déjalo fijo»), con
// 87% de seguridad: ahí compraron 12 de 594 personas y al final de la página, 3 de 324.
// rpm-b, rpc-c y rpc-d: la b del momento (a los 10 s) y la c y la d del correo (giran primero), sacadas el 30-dic-2026.
// rpd-b y rpd-d: la banda asomada en el aviso de abajo, en celeste y en rosado, sacadas el 2-ene-2027.
// rpt: la ruleta que se abre sola, grande o chica abajo sin tapar la página. La pidió el dueño el 1-ene-2027 y la sacó ese
// mismo día, a la hora de publicada («vuelve a como antes lo de la ruleta»): la grande la vieron 6 personas y la chica, 9.
// Va siempre la grande.
// ts3: decir o no, en la compra, que si ganas el sorteo y eres cliente te llevas 3. Corrió solo el 1-ene-2027: compraron 4 de
// 148 personas sin decírselo y 3 de 136 con el aviso. Ese día el dueño cambió el premio a 3 ganadores, una banda cada uno.
const RETIRADAS = /^accion:(td1-|rpx-|tg1-|tn1-|tp1-|tu1-|rpt-|ts3-|tf1-b(-|$)|rpm-b(-|$)|rpc-[cd](-|$)|rpd-[bd](-|$))/;
const r3 = x => Math.round(x * 1000) / 1000;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaCorta = f => { const d = new Date(f + 'T12:00:00Z'); return d.getUTCDate() + '-' + MESES[d.getUTCMonth()]; };
const por100 = (x, n, dec = 1) => (n > 0 ? Math.round(100 * x / n * 10 ** dec) / 10 ** dec : null);
const coma = x => (x == null ? '—' : String(x).replace('.', ','));
const deCuantos = (x, n) => `${x.toLocaleString('es-CL')} de ${n.toLocaleString('es-CL')}`;
// Nunca dice 100%: con datos reales siempre queda algo de duda.
const pct = x => Math.min(99, Math.round(100 * x)) + '%';

function hoyChile() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}

// Las versiones que cuentan un paso aparte (def.tira): cuántos giraron o cuántos dejaron su correo.
const conTira = (k, v) => (PRUEBAS[k].tira || '').includes(v);
// ¿Es un evento de estas pruebas? { prueba, version, que: 'entra' | 'giro' | 'cli' | 'tira' } o null.
function leerEvento(ev) {
  const m = EVENTO.exec(String(ev || '').trim().toLowerCase());
  if (!m) return null;
  const prueba = Object.keys(PRUEBAS).find(k => PRUEBAS[k].prefijo === m[1]);
  if (!prueba || !(m[2] in PRUEBAS[prueba].versiones)) return null;
  if (m[3] === 'tira' && !conTira(prueba, m[2])) return null;
  return { prueba, version: m[2], que: m[3] || 'entra', ...(m[4] ? { ig: true } : {}) };
}
const esEvento = ev => !!leerEvento(ev) || RETIRADAS.test(String(ev || '').trim().toLowerCase());

// ── Muestreo de Thompson ──
// Generador con semilla (mulberry32): el reparto de un día no cambia cada vez que se pide.
function generador(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function semillaDe(txt) {
  let h = 2166136261;
  for (const ch of String(txt)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function normal(r) {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
// Gamma(k) con k >= 1 (Marsaglia y Tsang).
function gamma(k, r) {
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { x = normal(r); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = r();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function beta(a, b, r) { const x = gamma(a, r), y = gamma(b, r); return x / (x + y); }
const forma = (exitos, n) => [1 + exitos, 1 + Math.max(0, Math.max(n, exitos) - exitos)];

// Probabilidad de que cada versión sea la que más convierte. lista: [{ v, exitos, n }].
function probMejor(lista, semilla) {
  const r = generador(semilla);
  const gana = {};
  for (const x of lista) gana[x.v] = 0;
  const formas = lista.map(x => forma(x.exitos, x.n));
  for (let i = 0; i < SORTEOS; i++) {
    let mejor = null, max = -1;
    for (let j = 0; j < lista.length; j++) {
      const s = beta(formas[j][0], formas[j][1], r);
      if (s > max) { max = s; mejor = lista[j].v; }
    }
    gana[mejor]++;
  }
  const out = {};
  for (const x of lista) out[x.v] = r3(gana[x.v] / SORTEOS);
  return out;
}
// Probabilidad de que x convierta menos que a.
function probPeor(x, a, semilla) {
  const r = generador(semilla), fx = forma(x.exitos, x.n), fa = forma(a.exitos, a.n);
  let peor = 0;
  for (let i = 0; i < SORTEOS; i++) if (beta(fx[0], fx[1], r) < beta(fa[0], fa[1], r)) peor++;
  return r3(peor / SORTEOS);
}

// ── Estado ──
function vacio(hoy) {
  const pruebas = {};
  // desde: la que parte sola un día fijo.
  for (const k of Object.keys(PRUEBAS)) pruebas[k] = { inicio: PRUEBAS[k].desde > hoy ? PRUEBAS[k].desde : hoy, dias: {}, evaluaciones: [], ganador: null };
  return { pruebas, ordenes: [] };
}
function normalizar(g, hoy) {
  const st = vacio(hoy);
  if (g && typeof g === 'object') {
    if (Array.isArray(g.ordenes)) st.ordenes = g.ordenes.filter(x => typeof x === 'string').slice(-ORDENES_GUARDADAS);
    for (const k of Object.keys(PRUEBAS)) {
      const p = g.pruebas && g.pruebas[k];
      if (!p || typeof p !== 'object') continue;
      if (typeof p.inicio === 'string') st.pruebas[k].inicio = p.inicio;
      if (p.dias && typeof p.dias === 'object') st.pruebas[k].dias = p.dias;
      if (Array.isArray(p.evaluaciones)) st.pruebas[k].evaluaciones = p.evaluaciones.slice(-EVALUACIONES_GUARDADAS);
      if (p.ganador && p.ganador.version in PRUEBAS[k].versiones) st.pruebas[k].ganador = p.ganador;
    }
  }
  elegidas(st, hoy);
  return st;
}
// Las que eligió el dueño (`elegida`): desde ese día quedan como ganadoras, con la seguridad que llevaban. Devuelve true
// si cambió algo.
function elegidas(st, hoy) {
  let cambio = false;
  for (const k of Object.keys(PRUEBAS)) {
    const el = PRUEBAS[k].elegida, p = st.pruebas[k];
    if (!el || p.ganador || !(el.version in PRUEBAS[k].versiones) || String(hoy) < el.fecha) continue;
    // En las guiadas cada navegador tiene su reparto: la cuenta con todos juntos compara a la gente, no las versiones.
    // Y si la eligió antes de terminar de arrancar, con tan pocas personas un % engaña: el panel dice las personas.
    const t = totales(st, k, null), corto = Math.min(...Object.keys(PRUEBAS[k].versiones).map(v => t[v].n)) < PRUEBAS[k].arranque;
    const ult = p.evaluaciones[p.evaluaciones.length - 1], q = ult && ult.pMejor ? ult.pMejor[el.version] : null;
    const seg = !corto && !PRUEBAS[k].guiada && typeof q === 'number' ? q : null;
    p.ganador = { version: el.version, fecha: el.fecha, seguridad: seg, porElDueno: true };
    cambio = true;
  }
  return cambio;
}
function cuenta(st, prueba, version, fecha) {
  const dias = st.pruebas[prueba].dias;
  if (!dias[fecha]) {
    dias[fecha] = {};
    const fechas = Object.keys(dias).sort();
    while (fechas.length > DIAS_GUARDADOS) delete dias[fechas.shift()];
  }
  return dias[fecha][version] || (dias[fecha][version] = { n: 0, correos: 0, ventas: 0 });
}
// Suma uno; `ig`, si la persona llegó por Instagram: va en el total y también aparte.
function sumar(c, que, ig) {
  c[que]++;
  if (!ig) return;
  if (!c.ig) c.ig = { n: 0, correos: 0, ventas: 0 };
  c.ig[que]++;
}
// Lo juntado por versión: todo, o solo los días antes de `hasta` (ayer y antes). En `ig`, los de Instagram.
function totales(st, prueba, hasta) {
  const t = {};
  for (const v of Object.keys(PRUEBAS[prueba].versiones)) t[v] = { n: 0, correos: 0, ventas: 0, ig: { n: 0, correos: 0, ventas: 0 } };
  for (const [f, d] of Object.entries(st.pruebas[prueba].dias || {})) {
    if (hasta && f >= hasta) continue;
    for (const v of Object.keys(t)) {
      const x = d && d[v];
      if (!x) continue;
      for (const c of ['n', 'correos', 'ventas']) { t[v][c] += Number(x[c]) || 0; t[v].ig[c] += Number(x.ig && x.ig[c]) || 0; }
      if (conTira(prueba, v)) t[v].tiran = (t[v].tiran || 0) + (Number(x.tiran) || 0);
    }
  }
  return t;
}
function pesosParejos(versiones) {
  const p = {};
  for (const v of versiones) p[v] = r3(1 / versiones.length);
  return p;
}
// Reparto: cada una con su piso de 10% y el resto según la probabilidad de ser la mejor. Las
// frenadas se quedan en el piso.
function pesosDe(versiones, pm, frenadas) {
  const libres = versiones.filter(v => !frenadas[v]);
  const resto = 1 - PISO * versiones.length;
  const tot = libres.reduce((s, v) => s + (pm[v] || 0), 0);
  const p = {};
  for (const v of versiones) p[v] = r3(PISO + (frenadas[v] ? 0 : resto * (tot > 0 ? (pm[v] || 0) / tot : 1 / libres.length)));
  return p;
}
// ── La guía de una prueba guiada ──
// Cuánto se cree que cada versión es la mejor antes de mirar las ventas. En «medios» sale de los pagos de verdad
// (el dueño, 27-dic-2026: «según el que se ocupe más y tenga menos errores»): el que más se usa parte con ventaja
// y la probabilidad de que el otro se caiga menos la puede dar vuelta. Si fallan parecido, manda el uso; si uno
// falla mucho más, mandan los errores. El uso pesa la mitad mientras no se haya medido con los dos órdenes
// (`justo`): el que va primero se elige más solo por ir primero. Nunca más de 95% (son personas que eligieron, no un sorteo), así que las ventas la pueden dar vuelta. Con menos de 20
// pagos por medio en un tipo de navegador, usa los de todos; con menos de 20 en total, no guía.
const ANALISIS = 3; // cambia cuando el análisis trae algo nuevo: la cuenta de hoy se rehace sola
const CREER_MAX = 0.95;
const GUIA_MIN = 20;
function guiaMedios(c, semilla = 1) {
  const creer = g => {
    if (!g || g.mercadopago.intentos < GUIA_MIN || g.webpay.intentos < GUIA_MIN) return null;
    const x = m => ({ exitos: g[m].pagaron, n: g[m].intentos });
    const entre = n => Math.min(CREER_MAX, Math.max(1 - CREER_MAX, n));
    let b = probPeor(x('webpay'), x('mercadopago'), semilla);
    if (g.uso) {
      const u = entre(g.uso.mercadopago / 100), peso = g.uso.justo ? 2 : 1, si = b * u ** peso, no = (1 - b) * (1 - u) ** peso;
      b = si / (si + no);
    }
    b = r3(entre(b));
    return { a: r3(1 - b), b };
  };
  const todos = c && creer(c.todos);
  if (!todos) return null;
  return { todos, app: creer(c.app) || todos, normal: creer(c.normal) || todos, analisis: { desde: c.desde || null, version: ANALISIS, todos: c.todos, app: c.app || c.todos, normal: c.normal || c.todos } };
}
// Las ventas corrigen la guía: lo que se creía por lo que dicen las ventas (con dos versiones, es Bayes).
function conGuia(pm, creencia) {
  const tot = Object.keys(creencia).reduce((s, v) => s + (pm[v] || 0) * creencia[v], 0), out = {};
  for (const v of Object.keys(creencia)) out[v] = tot > 0 ? (pm[v] || 0) * creencia[v] / tot : creencia[v];
  return out;
}
// Freno: versiones que dejan claramente menos ventas que la de antes (a). Con `parejo`, también la de antes: la que se
// queda no puede ser la que vende menos (si todas quedaran frenadas, no frena a ninguna).
function frenadasDe(t, semilla, parejo) {
  const fr = {}, vs = Object.keys(t);
  for (const v of vs) {
    for (const u of parejo ? vs : ['a']) {
      if (u === v || fr[v] || t[v].n < FRENO_MIN || t[u].n < FRENO_MIN || t[u].ventas < FRENO_VENTAS_MIN) continue;
      const p = probPeor({ exitos: t[v].ventas, n: t[v].n }, { exitos: t[u].ventas, n: t[u].n }, semilla + 7);
      if (p >= FRENO) fr[v] = p;
    }
  }
  return Object.keys(fr).length < vs.length ? fr : {};
}

// Probabilidad de ser la mejor entre las que pueden ganar (las frenadas quedan en 0).
function probEntreLibres(versiones, t, frenadas, semilla, k) {
  const libres = versiones.filter(v => !frenadas[v]);
  const pm = probMejor(libres.map(v => ({ v, exitos: k ? exitosDe(k, t[v]) : t[v].correos, n: t[v].n })), semilla);
  for (const v of versiones) if (!(v in pm)) pm[v] = 0;
  return pm;
}

// Lo que dicen los que llegan por Instagram: null si en alguna versión todavía son muy pocos.
function segunIG(k, versiones, t, semilla) {
  if (!mandaIG(k)) return null;
  const de = {};
  for (const v of versiones) de[v] = t[v].ig;
  const minN = Math.min(...versiones.map(v => de[v].n));
  if (minN < IG_MIN) return null;
  const pm = probEntreLibres(versiones, de, {}, semilla + 3, k), lider = versiones.reduce((m, v) => (pm[v] > pm[m] ? v : m), versiones[0]);
  return { pMejor: pm, lider, seguridad: pm[lider], minN };
}

// En la de los medios de pago el grupo aparte (`ig`) son los navegadores de Instagram, Facebook y TikTok; el resto,
// Safari, Chrome y los demás.
const deNavegador = (t, app) => Object.fromEntries(Object.entries(t).map(([v, x]) => [v, app ? x.ig : { n: x.n - x.ig.n, correos: x.correos - x.ig.correos, ventas: x.ventas - x.ig.ventas }]));
// El reparto de todas las visitas juntas: el de cada navegador, según cuánta gente trae.
function mezclar(en, analisis) {
  const g = gente(analisis.app) / Math.max(1, gente(analisis.app) + gente(analisis.normal)), out = {};
  for (const v of Object.keys(en.app)) out[v] = r3(g * en.app[v] + (1 - g) * en.normal[v]);
  return out;
}

// ¿Está hecha la cuenta de hoy? Se rehace si entró una versión nueva (para que reciba gente desde ya), si se sacó
// una (para que su parte vaya a las que quedan) o si el análisis de los medios de pago es de una versión anterior.
const mismasVersiones = (k, pesos) => { const vs = Object.keys(PRUEBAS[k].versiones), ps = Object.keys(pesos || {}); return vs.every(v => ps.includes(v)) && ps.every(v => vs.includes(v)); };
const cuentaHecha = (k, ev, hoy) => !!ev && ev.fecha === hoy && mismasVersiones(k, ev.pesos) && !(ev.analisis && ev.analisis.version !== ANALISIS);
// ¿Falta la cuenta de hoy en alguna prueba guiada? Recién ahí se busca la guía.
const faltaGuia = (st, hoy) => Object.keys(PRUEBAS).some(k => {
  const e = st.pruebas[k].evaluaciones;
  return PRUEBAS[k].guiada && !st.pruebas[k].ganador && !cuentaHecha(k, e[e.length - 1], hoy);
});

// La cuenta del día: una vez por día y por prueba, con lo juntado hasta ayer. Devuelve true si
// cambió algo (para guardarlo). guias: { medios: guiaMedios(…) }.
function evaluar(st, hoy, guias = {}) {
  let cambio = elegidas(st, hoy);
  for (const k of Object.keys(PRUEBAS)) {
    const def = PRUEBAS[k], p = st.pruebas[k], versiones = Object.keys(def.versiones);
    if (p.ganador) continue;
    const ult = p.evaluaciones[p.evaluaciones.length - 1];
    if (cuentaHecha(k, ult, hoy)) continue;
    if (ult && ult.fecha === hoy) p.evaluaciones.pop();
    const t = totales(st, k, hoy);
    const semilla = semillaDe(k + hoy);
    // Las de la tienda ya deciden con ventas: no necesitan freno.
    const frenadas = def.exito === 'ventas' ? {} : frenadasDe(t, semilla, !!def.frenoParejo);
    const pm = probEntreLibres(versiones, t, frenadas, semilla, k);
    const minN = Math.min(...versiones.map(v => t[v].n));
    const arrancando = minN < def.arranque;
    const guia = (def.guiada && guias && guias[k]) || null;
    // La guiada: cada navegador con su guía y SUS ventas. Cada uno tiene su reparto, así que juntar las ventas
    // compararía a la gente de Instagram con la de Safari, y no un orden con el otro.
    const pesosCon = (creencia, app) => pesosDe(versiones, conGuia(probEntreLibres(versiones, deNavegador(t, app), {}, semilla, k), creencia), {});
    const enCada = guia && { app: pesosCon(guia.app, true), normal: pesosCon(guia.normal, false) };
    const libres = versiones.filter(v => !frenadas[v]);
    const lider = libres.reduce((m, v) => (pm[v] > pm[m] ? v : m), libres[0]);
    const ig = segunIG(k, versiones, t, semilla), otra = ig && ig.lider !== lider;
    const pesos = guia ? mezclar(enCada, guia.analisis) : arrancando ? pesosParejos(versiones) : pesosDe(versiones, otra ? ig.pMejor : pm, frenadas);
    const ev = { fecha: hoy, pMejor: pm, pesos, lider, seguridad: pm[lider], minN, arrancando };
    if (Object.keys(frenadas).length) ev.frenadas = frenadas;
    if (guia) { ev.pesosEn = enCada; ev.analisis = guia.analisis; }
    if (ig) ev.ig = ig;
    p.evaluaciones.push(ev);
    while (p.evaluaciones.length > EVALUACIONES_GUARDADAS) p.evaluaciones.shift();
    // ¿Ganó? La misma, con 95% o más, en las últimas tres cuentas, y con datos suficientes. Con todos, si Instagram
    // no dice otra cosa; o con los de Instagram solos.
    const ultimas = p.evaluaciones.slice(-DIAS_SEGUIDOS), tres = f => ultimas.length === DIAS_SEGUIDOS && ultimas.every(f);
    const suma = f => versiones.reduce((x, v) => x + f(t[v]), 0), min = def.ventasMin || 0;
    const conTodos = !otra && !arrancando && minN >= def.decidir && suma(x => x.ventas) >= min && tres(e => e.lider === lider && e.seguridad >= SEGURIDAD && !e.arrancando);
    const conIG = !!ig && ig.minN >= def.decidir * IG_PARTE && suma(x => x.ig.ventas) >= min * IG_PARTE && tres(e => e.ig && e.ig.lider === ig.lider && e.ig.seguridad >= SEGURIDAD);
    // El orden de los medios de pago no queda fijo: se revisa todos los días, por si uno empieza a fallar.
    if ((conTodos || conIG) && !def.guiada) p.ganador = conTodos ? { version: lider, fecha: hoy, seguridad: pm[lider] } : { version: ig.lider, fecha: hoy, seguridad: ig.seguridad, porInstagram: true };
    cambio = true;
  }
  return cambio;
}

// Lo que pide la página: el reparto de hoy y, si ya hay, la que ganó.
function configDe(st) {
  const out = {};
  for (const k of Object.keys(PRUEBAS)) {
    const p = st.pruebas[k], versiones = Object.keys(PRUEBAS[k].versiones);
    const ult = p.evaluaciones[p.evaluaciones.length - 1];
    out[k] = { pesos: p.ganador ? { [p.ganador.version]: 1 } : (ult && mismasVersiones(k, ult.pesos) ? ult.pesos : pesosParejos(versiones)), ganador: p.ganador ? p.ganador.version : null };
    // Las guiadas: un reparto para los navegadores de Instagram, Facebook y TikTok y otro para los normales.
    if (!p.ganador && ult && ult.pesosEn) out[k].pesosEn = ult.pesosEn;
  }
  return out;
}

// La prueba de los medios de pago en palabras: cuál va primero en cada navegador y por qué (cuál se usa más y cuál
// falla menos), y qué dicen las ventas. En personas y partiendo por donde llega más gente (el dueño, 27-dic-2026:
// «no por %, por gente; por Instagram llegan más y tiene la mayoría de las ventas»).
const NOM_MEDIO = { a: 'Webpay', b: 'Mercado Pago' }, CLAVE_MEDIO = { a: 'webpay', b: 'mercadopago' };
const otroMedio = v => (v === 'a' ? 'b' : 'a'), ladoDe = p => (p.b >= 0.5 ? 'b' : 'a');
const gente = g => g.webpay.intentos + g.mercadopago.intentos;
function porQueVa(g, v) {
  const o = otroMedio(v), V = g[CLAVE_MEDIO[v]], O = g[CLAVE_MEDIO[o]], dif = V.pct - O.pct, ventas = 'con él primero se cierran más ventas';
  if (V.intentos >= O.intentos) return 'es el que más se usa' + (dif >= 5 ? ' y el que menos falla' : dif > -5 ? ' y fallan parecido' : `, y que ${NOM_MEDIO[o]} falle menos todavía puede ser suerte`);
  return dif > 0 ? `${NOM_MEDIO[o]} se usa más, pero falla más` : ventas;
}
// Los navegadores que comparar, del que trae más gente al que trae menos. Si en los dos va primero el mismo medio, juntos.
function gruposDe(analisis, en, pesos) {
  const app = { g: analisis.app, p: en.app, donde: 'En Instagram' }, normal = { g: analisis.normal, p: en.normal, donde: 'En Safari o Chrome' };
  if (ladoDe(en.app) === ladoDe(en.normal)) return [{ g: analisis.todos, p: pesos || en.app, donde: 'En todos los navegadores' }];
  const l = gente(app.g) >= gente(normal.g) ? [app, normal] : [normal, app];
  l[0].donde += ', donde llega más gente,';
  return l;
}
function textoMedios(ev, t) {
  const l = gruposDe(ev.analisis, ev.pesosEn, ev.pesos);
  const s = l.map(x => `${x.donde} va primero ${NOM_MEDIO[ladoDe(x.p)]}: ${porQueVa(x.g, ladoDe(x.p))}.`).join(' ');
  const ventas = ventasMedios(t);
  return s + ' A unos pocos les sale el otro orden, para comprobarlo con ventas.' + (ventas || ' Las ventas recién se están juntando.');
}
// Las compras con cada orden, por navegador: cada uno se compara solo con su gente. Con 30 personas en cada orden ya
// se puede mirar si las ventas dicen lo mismo.
function ventasMedios(t) {
  return [[true, 'En Instagram'], [false, 'En Safari o Chrome']].map(([app, donde]) => {
    const x = deNavegador(t, app);
    return Math.min(x.a.n, x.b.n) < IG_MIN ? '' : ` ${donde} han comprado ${deCuantos(x.b.ventas, x.b.n)} personas con Mercado Pago primero y ${deCuantos(x.a.ventas, x.a.n)} con Webpay primero.`;
  }).join('');
}
// Lo que alcanzó a juntar la de los medios hasta que el dueño la cerró, en una frase y aunque sea poco.
function juntadoMedios(t) {
  const partes = [[true, 'en Instagram'], [false, 'en Safari o Chrome']].map(([app, donde]) => ({ donde, x: deNavegador(t, app) })).filter(q => q.x.a.n || q.x.b.n);
  return partes.length ? ' Hasta ese día, ' + partes.map((q, i) => `${q.donde}${i ? ',' : ' compraron'} ${deCuantos(q.x.b.ventas, q.x.b.n)}${i ? '' : ' personas'} con Mercado Pago primero y ${deCuantos(q.x.a.ventas, q.x.a.n)} con Webpay primero`).join('; ') + '.' : '';
}

// Una que el dueño eligió antes de terminar de arrancar: lo que alcanzó a juntar cada versión, en personas.
function juntadoVersiones(t, def, versiones) {
  const ventas = def.exito === 'ventas', que = ventas ? 'compraron' : def.paso || 'dejaron su correo';
  // Las de los correos sin otro paso dicen además cuántos compraron (el correo de la ruleta se cerró por las ventas).
  const partes = versiones.filter(v => t[v] && t[v].n).map((v, i) => `${def.cortos[v]}, ${que} ${deCuantos(ventas ? t[v].ventas : t[v].correos, t[v].n)}${i ? '' : ' personas'}` +
    (ventas && def.paso ? ` y ${t[v].correos.toLocaleString('es-CL')} ${def.paso}` : '') + (!ventas && !def.paso ? ` y compraron ${t[v].ventas.toLocaleString('es-CL')}` : ''));
  return partes.length ? ' Hasta ese día: ' + partes.join('; ') + '.' : '';
}

// Para el panel y la IA DEUS: cada prueba con sus versiones, lo que va juntando (con hoy), el
// reparto de hoy, cuál va ganando y en palabras.
function resumenDe(st, hoy, familia = 'ruleta', contexto = null) {
  const pruebas = Object.keys(PRUEBAS).filter(k => familiaDe(k) === familia).map(k => {
    const def = PRUEBAS[k], p = st.pruebas[k], versiones = Object.keys(def.versiones);
    const t = totales(st, k, null);
    const ult = p.evaluaciones[p.evaluaciones.length - 1] || null;
    const pesos = configDe(st)[k].pesos;
    // La probabilidad de ser la mejor con todo lo de hoy incluido (la del reparto usa hasta ayer),
    // entre las que pueden ganar.
    const frenadas = (ult && ult.frenadas) || {};
    const deTodos = probEntreLibres(versiones, t, frenadas, semillaDe('ahora' + k + hoy), k);
    const mayor = q => versiones.filter(v => !frenadas[v]).reduce((m, v) => (m == null || q[v] > q[m] ? v : m), null);
    // Si los que llegan por Instagram dicen otra cosa, manda lo de ellos.
    const ig = segunIG(k, versiones, t, semillaDe('ahora' + k + hoy)), otra = !!ig && ig.lider !== mayor(deTodos), pm = otra ? ig.pMejor : deTodos;
    const minN = Math.min(...versiones.map(v => t[v].n));
    const estado = p.ganador ? 'decidida' : minN < def.arranque && !(ult && ult.analisis) ? 'arrancando' : 'aprendiendo';
    const lista = versiones.map(v => ({
      version: v, nombre: def.versiones[v], corto: def.cortos[v],
      n: t[v].n, correos: t[v].correos, correosPor100: por100(t[v].correos, t[v].n),
      ...(conTira(k, v) ? { [def.aparte]: t[v].tiran || 0 } : {}),
      ...(def.exito === 'clics' ? { enviados: t[v].n, clics: t[v].correos, clicsPor100: por100(t[v].correos, t[v].n) } : {}),
      ...(def.exito === 'ventas' ? { visitantes: t[v].n, pasos: t[v].correos, pasosPor100: por100(t[v].correos, t[v].n) } : {}),
      // En la tienda van con dos decimales: ahí se compara 1,27 con 1,41.
      ventas: t[v].ventas, ventasPor100: por100(t[v].ventas, t[v].n, def.exito === 'ventas' ? 2 : 1),
      probMejor: pm[v], reparto: pesos[v] || 0, frenada: !!frenadas[v],
      ...(mandaIG(k) ? { instagram: { personas: t[v].ig.n, pasos: t[v].ig.correos, ventas: t[v].ig.ventas } } : {}),
    }));
    const lider = mayor(pm);
    const L = lista.find(x => x.version === lider), A = lista.find(x => x.version === 'a');
    // Lo que decide: ventas en las de la tienda, correos o clics en las demás. Las de la tienda se dicen en personas
    // (el dueño: «no por %, por gente»).
    const tasa = x => x.correosPor100, seguro = q => `Seguridad: ${pct(q)} (para quedar hace falta ${pct(SEGURIDAD)} tres días seguidos).`;
    const enIG = x => (ig ? ` De los que llegan por Instagram, ${deCuantos(x.instagram.ventas, x.instagram.personas)}` + (x === A ? '' : `; con la de antes, ${deCuantos(A.instagram.ventas, A.instagram.personas)}`) + (otra ? ': manda Instagram, que es por donde llega más gente.' : '.') : '');
    let texto;
    if (p.ganador && p.ganador.porElDueno) {
      // Un % solo si llegó al 95%; si no, lo que juntó cada versión, en personas (el dueño: «no por %, por gente»).
      const conPct = p.ganador.seguridad != null && p.ganador.seguridad >= SEGURIDAD && !def.guiada;
      texto = `La eligió el dueño el ${fechaCorta(p.ganador.fecha)}: ${def.cortos[p.ganador.version]}` +
        (conPct ? `, con ${pct(p.ganador.seguridad)} de ser la mejor` : '') + `. Ahora la ven todos (${def.versiones[p.ganador.version]}).` +
        // La de los medios: lo que alcanzó a juntar, cada navegador con su gente (todos juntos mezclaría a Instagram con Safari).
        (def.guiada ? juntadoMedios(t) : conPct ? '' : juntadoVersiones(t, def, versiones));
    } else if (p.ganador) {
      texto = `Ganó ${def.cortos[p.ganador.version]} el ${fechaCorta(p.ganador.fecha)} con ${pct(p.ganador.seguridad)} de seguridad: ahora la ven todos (${def.versiones[p.ganador.version]}).`;
    } else if (def.desde > hoy) {
      texto = `Parte sola el ${fechaCorta(def.desde)}.`;
    } else if (estado === 'arrancando') {
      texto = `Arrancó el ${fechaCorta(p.inicio)}. Reparte parejo hasta que cada versión tenga ${def.arranque} ${def.quienes} (la que menos lleva va en ${minN}).`;
    } else if (def.exito === 'ventas' && pm[lider] < SEGURO_PARA_DECIR) {
      texto = 'Van parejos: con tan poca diferencia todavía puede ser suerte.'; // las cuentas van en cada versión
    } else if (def.exito === 'ventas') {
      texto = (def.sinAntes ? `Va ganando ${def.cortos[lider]}: compraron ${deCuantos(L.ventas, L.n)} personas; ${lista.filter(x => x !== L).map(x => `con ${x.corto}, ${deCuantos(x.ventas, x.n)}`).join('; ')}.` : lider === 'a' ? `Por ahora gana la de antes: compraron ${deCuantos(A.ventas, A.n)} personas.` : `Va ganando ${def.cortos[lider]}: compraron ${deCuantos(L.ventas, L.n)} personas; con la de antes, ${deCuantos(A.ventas, A.n)}.`) + enIG(L) + ' ' + seguro(pm[lider]);
    } else if (def.sinAntes) {
      texto = `Va ganando ${def.cortos[lider]}: ${def.paso} ${deCuantos(L.correos, L.n)} personas. ${seguro(pm[lider])}`;
    } else if (lider === 'a') {
      texto = `Por ahora gana la de antes: ${coma(tasa(A))} ${def.mide}. ${seguro(pm.a)}`;
    } else {
      texto = `Va ganando ${def.cortos[lider]}: ${coma(tasa(L))} ${def.mide}, contra ${coma(tasa(A))} de la de antes. ${seguro(pm[lider])}`;
    }
    if (ult && ult.analisis && !p.ganador) texto = textoMedios(ult, t);
    const fr = versiones.filter(v => frenadas[v]);
    if (fr.length) texto += ' Frenada' + (fr.length > 1 ? 's' : '') + ' por dejar menos ventas: ' + fr.map(v => def.cortos[v]).join(', ') + '.';
    return {
      clave: k, familia: familiaDe(k), nombre: def.nombre, mide: def.mide, quienes: def.quienes, inicio: p.inicio, estado, texto,
      ...(def.paso ? { paso: def.paso } : {}), ...(def.unidad ? { unidad: def.unidad } : {}), ...(otra ? { mandaInstagram: true } : {}),
      ...(ult && ult.analisis && !p.ganador ? { analisis: ult.analisis, repartoEn: ult.pesosEn } : {}),
      ganador: p.ganador ? { ...p.ganador, nombre: def.versiones[p.ganador.version] } : null,
      lider: { version: lider, nombre: def.versiones[lider], seguridad: pm[lider] },
      versiones: lista,
      historial: p.evaluaciones.slice(-14).map(e => ({ fecha: e.fecha, reparto: e.pesos, lider: e.lider, seguridad: e.seguridad })),
    };
  });
  if (familia === 'tienda') {
    return {
      ok: true,
      explicacion: 'La tienda aprende sola (pedido del dueño, 26-dic-2026): ' + pruebas.length + ' pruebas a la vez en la página y el checkout. Cada persona ve siempre la misma versión de cada una y decide la VENTA de bandas (una compra de solo correas no cuenta). ' +
        'Cada día la que va ganando recibe más visitas (ninguna baja de 10%) y queda para todos con 95% de seguridad tres días seguidos y un mínimo de personas y de ventas. ' +
        'En las del checkout cuentan todas las personas y, si no coinciden, manda Instagram, que es por donde llega la mayoría de la gente y de las ventas (`instagram` en cada versión). Al dueño se lo cuentas en personas, no en porcentajes. ' +
        'Con ~8 ventas al día, cada una demora de uno a dos meses. La de los medios de pago va guiada: cada día mira cuál se usa más y cuál falla menos y lo pone primero, por separado en Instagram y en Safari o Chrome, y comprueba con ventas a los que les sale el otro; no queda fija, se revisa todos los días. ' +
        'Antes de eso el líder puede cambiar y no hay que sacar conclusiones. Si dos versiones venden lo mismo, puede quedar cualquiera de las dos. A = la página como estaba.',
      mejorCheckout: mejorCheckout(pruebas),
      pruebas: pruebas.map(x => Object.assign({ delCheckout: !!PRUEBAS[x.clave].checkout }, impactoDe(x, contexto, Object.keys(st.pruebas[x.clave].dias).length))),
    };
  }
  if (familia === 'correos') {
    return {
      ok: true,
      explicacion: 'Los correos de la ruleta aprenden solos (pedido del dueño, 25-dic-2026). Cada correo (recordatorio 1 y 2, rescate 1 y 2) prueba ganchos distintos en el asunto ' +
        'y la línea de vista previa, que es lo que se ve en la notificación. Se mide en clics por cada 100 enviados; cada día el gancho que va ganando sale más (ninguno baja de 10%) ' +
        'y con 95% de seguridad tres días seguidos queda para todos. Si uno deja claramente menos ventas que el de antes, no gana. A = el asunto de antes.',
      pruebas,
    };
  }
  return {
    ok: true,
    explicacion: 'Las pruebas de la ruleta que se ajustan solas (pedido del dueño, 23-dic-2026). A cada visitante le toca una versión de cada una. ' +
      'Cada día la que va ganando recibe más visitas (ninguna baja de 10%); cuando una es la mejor con 95% de seguridad tres días seguidos y con datos suficientes, queda para todos. ' +
      'Si una deja claramente menos ventas que la de antes, no gana. «Seguridad» = probabilidad de que sea la mejor con lo juntado hasta ahora. ' +
      'En la C y la D del correo la persona gira primero y deja su correo después (en la D gira sola apenas se abre): `giraron` es cuántas giraron, y `correos` cuántas lo dejaron. ' +
      'En la de «Usarlo ahora» lo que decide (`correos`) es cuántas abrieron la compra con su premio, y `dejaron` es cuántas dejaron su correo.',
    pruebas,
  };
}

// ── Lo que muestra el panel ── (el dueño, 1-ene-2027: «saca todas las decididas del dashboard, que entre dentro de cómo se
// tiene que comportar el razonamiento en el dashboard»). Solo las que corren: la que se decide sale sola ese mismo día, con
// la ganadora ya puesta para todos. Lo juntado no se borra: sigue en resumenDe() y en /admin/metricas.
const decidida = p => !!p && p.estado === 'decidida';
function corriendo(r) {
  if (!r || !Array.isArray(r.pruebas)) return r;
  const pruebas = r.pruebas.filter(p => !decidida(p)), del = r.mejorCheckout && pruebas.some(p => p.delCheckout);
  return { ...r, pruebas, decididas: r.pruebas.length - pruebas.length, ...(r.mejorCheckout && !del ? { mejorCheckout: null } : {}) };
}

// ── El mejor checkout hasta ahora (pedido del dueño, 26-dic-2026: «un sistema de aprendizaje de cuál sería el
// mejor checkout») ── El checkout se arma con las pruebas que traen `checkout`. Corren a la vez y cada persona ve
// una combinación, así que se comparan todas las formas de armarlo sin repartir la gente en ocho grupos. Junta lo
// que va ganando en cada parte. Con menos de 75% de seguridad dice que van parejos: no nombra un mejor a la suerte.
function mejorCheckout(pruebas) {
  const partes = pruebas.filter(p => PRUEBAS[p.clave].checkout).map(p => {
    const def = PRUEBAS[p.clave], v = x => p.versiones.find(y => y.version === x), t = x => (p.mandaInstagram ? deCuantos(v(x).instagram.ventas, v(x).instagram.personas) : deCuantos(v(x).ventas, v(x).n));
    let gana = null, dice = null, estado = 'comparando', detalle;
    if (p.ganador) {
      gana = p.ganador.version; estado = 'decidida';
      detalle = p.ganador.porElDueno ? `Lo eligió el dueño el ${fechaCorta(p.ganador.fecha)}: ahora lo ven todos.`
        : `Decidido el ${fechaCorta(p.ganador.fecha)} con ${pct(p.ganador.seguridad)} de seguridad: ahora lo ven todos.`;
    } else if (p.analisis) {
      const l = gruposDe(p.analisis, p.repartoEn), pagan = (g, v) => `${g[CLAVE_MEDIO[v]].pagaron} de ${g[CLAVE_MEDIO[v]].intentos}`;
      gana = ladoDe(l[0].p); estado = 'va-ganando';
      if (l.length > 1) dice = `con ${l.map(x => `${NOM_MEDIO[ladoDe(x.p)]} primero en ${x === l.find(y => y.g === p.analisis.app) ? 'Instagram' : 'Safari o Chrome'}`).join(' y ')}`;
      detalle = l.map(x => { const v = ladoDe(x.p), o = otroMedio(v); return `${x.donde.replace(/([^,])$/, '$1,')} con ${NOM_MEDIO[v]} pagaron ${pagan(x.g, v)} personas y con ${NOM_MEDIO[o]}, ${pagan(x.g, o)}.`; }).join(' ') + ' Es en el primer intento: algunos pagan después.';
    } else if (p.estado === 'arrancando') {
      detalle = `Recién comparando: van ${Math.min(...p.versiones.map(x => x.n))} de ${def.arranque} personas en la versión con menos gente.`;
    } else if (p.lider.seguridad >= SEGURO_PARA_DECIR) {
      gana = p.lider.version; estado = 'va-ganando';
      detalle = `${p.mandaInstagram ? 'De los que llegan por Instagram compraron' : 'Compraron'} ${t(gana)} personas; ${p.versiones.filter(x => x.version !== gana).map(x => `con ${x.corto}, ${t(x.version)}`).join('; ')}. Lleva ${pct(p.lider.seguridad)} de seguridad: queda fijo con ${pct(SEGURIDAD)} tres días seguidos y ventas suficientes.`;
    } else {
      detalle = `Van parejos. Compraron ${p.versiones.map((x, i) => `${t(x.version)}${i ? '' : ' personas'} con ${x.corto}`).join('; ')}.`;
    }
    return { clave: p.clave, parte: def.checkout.parte, version: gana, dice: dice || (gana ? def.checkout[gana] : null), estado, detalle };
  });
  const sabe = partes.filter(p => p.dice).map(p => p.dice), falta = partes.length - sabe.length;
  const junta = l => (l.length > 1 ? l.slice(0, -1).join(', ') + ', y ' + l[l.length - 1] : l[0]);
  return {
    texto: (sabe.length ? `Hasta ahora, el mejor va ${junta(sabe)}.` : 'Todavía no hay uno claramente mejor.') +
      (falta ? ` ${falta === 1 ? 'Una parte se sigue comparando' : (falta === partes.length ? 'Todas las partes' : falta + ' partes') + ' se siguen comparando'}.` : partes.every(p => p.estado === 'decidida') ? ' Todas las partes están decididas.' : ''),
    partes,
  };
}

// Con lo que deja una venta en el panel (antes de publicidad): cuánto más dejaría al mes la que va
// ganando si la vieran todos los que pasan por esa prueba. Con pocas ventas, buena parte de la
// diferencia es suerte: se achica según cuánto se sabe (como si lo normal fuera que un cambio así
// mueva las ventas ±15%). Solo con 80% de seguridad, 60 ventas y una semana: antes es ruido.
const MUEVE_NORMAL = 0.15;
function impactoDe(x, contexto, dias) {
  const utilidad = contexto && contexto.utilidadPorVenta;
  const L = x.versiones.find(v => v.version === (x.ganador ? x.ganador.version : x.lider.version));
  const A = x.versiones.find(v => v.version === 'a');
  const n = x.versiones.reduce((s, v) => s + v.n, 0), ventas = x.versiones.reduce((s, v) => s + v.ventas, 0);
  if (!(utilidad > 0) || !(dias >= 7) || L.version === 'a' || !L.n || !A.n || ventas < 60 || !(L.probMejor >= 0.8)) return x;
  const tasa = (L.ventas + A.ventas) / (L.n + A.n);
  const normal = (MUEVE_NORMAL * tasa) ** 2, suerte = tasa * (1 - tasa) * (1 / L.n + 1 / A.n);
  const extra = Math.round((L.ventas / L.n - A.ventas / A.n) * normal / (normal + suerte) * n / dias * 30);
  if (extra <= 0) return x;
  const plata = Math.round(extra * utilidad / 1000) * 1000;
  return { ...x, impacto: { ventasMes: extra, utilidadMes: plata,
    texto: `Si ${L.corto} la vieran todos: unas ${extra} ventas más al mes (~$${plata.toLocaleString('es-CL')} de utilidad antes de publicidad). Es un cálculo prudente: descuenta lo que puede ser suerte.` } };
}

// Guarda a los 5 s del último cambio (no en cada evento): si el servidor se reinicia, se pierden
// como mucho esos segundos.
// guias: función que trae las de las pruebas guiadas ({ medios }). Si falla, esa prueba reparte como las demás.
function servicio({ load, save, hoy = hoyChile, esperaGuardarMs = 5000, guias = null } = {}) {
  let estado = null, cargando = null, timer = null;
  async function leer() {
    if (estado) return estado;
    if (!cargando) cargando = (async () => { estado = normalizar(await load(ARCHIVO, null), hoy()); return estado; })();
    return cargando;
  }
  async function guardarYa() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (estado) await save(ARCHIVO, estado);
  }
  function guardarLuego() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; save(ARCHIVO, estado).catch(e => console.error('[ruleta-pruebas] guardar:', e.message)); }, esperaGuardarMs);
    if (timer.unref) timer.unref();
  }
  // Un evento de la página (/track/event). Devuelve true si era de estas pruebas.
  async function anotarEvento(ev, esOwner) {
    const x = leerEvento(ev);
    if (!x) return false;
    if (esOwner || x.que === 'cli') return true;
    const st = await leer();
    const c = cuenta(st, x.prueba, x.version, hoy());
    if (x.que === 'tira') c.tiran = (c.tiran || 0) + 1;
    else sumar(c, x.que === 'entra' ? 'n' : 'correos', x.ig);
    guardarLuego();
    return true;
  }
  // Una compra con las acciones de su visita (success.html o el aviso de la pasarela): suma una
  // venta a la versión que traiga cada prueba. Una vez por orden.
  async function anotarVenta(acciones, orden, esOwner) {
    if (esOwner || !Array.isArray(acciones)) return false;
    const marcas = acciones.map(leerEvento).filter(x => x && x.que === 'cli');
    if (!marcas.length) return false;
    const st = await leer();
    const ord = String(orden || '').trim();
    if (ord) {
      if (st.ordenes.includes(ord)) return false;
      st.ordenes.push(ord);
      while (st.ordenes.length > ORDENES_GUARDADAS) st.ordenes.shift();
    }
    const vistas = new Set();
    for (const m of marcas) {
      if (vistas.has(m.prueba + m.version)) continue;
      vistas.add(m.prueba + m.version);
      sumar(cuenta(st, m.prueba, m.version, hoy()), 'ventas', m.ig);
    }
    guardarLuego();
    return true;
  }
  async function alDia() {
    const st = await leer();
    let g = {};
    if (guias && faltaGuia(st, hoy())) try { g = (await guias()) || {}; } catch (e) { console.error('[ruleta-pruebas] guía:', e.message); }
    if (evaluar(st, hoy(), g)) guardarLuego();
    return st;
  }
  async function config() { return configDe(await alDia()); }
  async function resumen(familia, contexto) { return resumenDe(await alDia(), hoy(), familia, contexto); }
  return { leer, anotarEvento, anotarVenta, config, resumen, guardarYa };
}

module.exports = {
  PRUEBAS, PISO, SEGURIDAD, DIAS_SEGUIDOS, ARCHIVO, familiaDe, impactoDe,
  corriendo, decidida, leerEvento, esEvento, probMejor, probPeor, pesosDe, guiaMedios, conGuia, mejorCheckout, evaluar, configDe, resumenDe, totales, normalizar, vacio, servicio,
};
