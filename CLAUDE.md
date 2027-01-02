# DEUS Band — guía para el asistente

## Idioma: SIEMPRE en español

El dueño pidió (2-dic-2026): **nunca hablarle en inglés**. Todas las
respuestas, resúmenes, preguntas y explicaciones van en español, aunque
el razonamiento interno, los nombres de herramientas o los mensajes de
error estén en inglés. Esto vale también para el texto que se le muestra
en descripciones de comandos y tarjetas.

## Ahorro de tokens: usa el grafo ANTES de leer archivos

Para cualquier pregunta sobre el código (dónde está algo, qué llama a qué, qué
se rompe si toco X), consulta Graphify primero y lee **solo** el rango exacto
`archivo:línea` que devuelva — nunca archivos completos.

**Flujo más barato (≈750 tokens en vez de ~48k):**

```bash
graphify explain "funcion()"     # ~100 tok: da la línea EXACTA + vecinos
graphify query "pregunta" --budget 500   # cuando no sabés el nombre de la función
graphify affected "funcion()"    # impacto inverso (qué depende de esto)
graphify path "A()" "B()"        # cómo se conectan dos piezas
```

Después de `explain`/`query`, hacé un `Read` acotado (offset+limit, ~40 líneas)
en la línea que indicó, y editá ahí.

- **Frontend — mapeo 1:1 (clave):** el JS inline de `index.html`/`admin.html`
  está indexado vía `graphify-src/*-inline.js` (generado, **line-preserving**).
  La línea que reporta el grafo para ese archivo **ES la misma línea del HTML
  original** (p. ej. `index-inline.js:L1667` = `index.html:L1667`). Así que
  **abrí y editá `index.html`/`admin.html` en esa línea directamente** — nunca
  el archivo generado, y sin cálculos de offset.
- El grafo se construye al iniciar la sesión (SessionStart hook) y se refresca
  solo tras cada commit (git hook). Manual: `graphify update .`
- `.graphifyignore` excluye `img/` (assets pesados). No corras extracción
  semántica sobre `img/`.
- `index.html` mide ~2.900 líneas (~48k tokens): leerlo entero es el
  anti-patrón que este setup evita.

## Estructura de repos (importante)

Producción despliega desde el repo **`deus-band` rama `main`**
(`/workspace/deus-band` → Netlify frontend + Render backend). El repo
**`DEUS-Brand`** (rama `claude/...`) es espejo de desarrollo. Todo cambio se
commitea en ambos.

> ⚠️ **Un push a cualquier rama `claude/**` de DEUS-Brand se publica solo**: el
> workflow `sync-to-production` copia el repo entero a `deus-band` `main`, y de
> ahí sale el sitio y el backend (Render). Antes de tocar nada, partí de la
> versión que está en producción (todas las ramas `claude/*` se mantienen
> iguales a ella); una rama vieja pisa la tienda con una versión antigua.

## Ergonomía de la web: proponer sin que lo pidan

El dueño quiere que el asistente proponga por iniciativa propia mejoras de
comodidad para el visitante, como la pestaña de la ruleta que se arrastra o el
checkout que se despliega de arriba hacia abajo (22-nov-2026). Al tocar una
parte de la web, si ves algo que molesta, tapa contenido o se puede hacer más
cómodo, menciónalo en una línea al final de la respuesta, sin aplicarlo hasta
que lo apruebe.

## Bitácora de cambios para la IA DEUS (con cada cambio)

La IA DEUS del panel sabe lo que hemos cambiado en la tienda y el panel porque
lee `services/datos/cambios.json` (va en su prompt del sistema, ver
`services/asistente.js`). **Con cada cambio que se publique en la web, el panel,
la ruleta, los correos, los envíos o la IA, agregá una entrada al final**:
`fecha` (AAAA-MM-DD), `area` (panel, tienda, ruleta, checkout, envios, correos
o ia), `cambio` (qué cambió, en una o dos frases para el dueño) y, si aplica,
`mide` (qué número debería moverse). Así la IA cruza cada cambio con los
números. Repositorio público: nada de nombres, correos, RUT ni teléfonos (lo
verifica `test/ia-bitacora.test.js`).

## Cartola de Falabella y devoluciones (todos los meses)

El dueño sube cada mes la cartola de su cuenta corriente de Banco Falabella,
desde la que paga las devoluciones a clientes. Con cada cartola:

1. Actualizar su artifact privado **"Cartola Falabella"** (pedirle el link, o
   buscarlo con `Artifact` → `list`): agregar el mes y marcar con la categoría
   `devolucion` las transferencias que son devoluciones a clientes.
2. Anotar esas MISMAS devoluciones en `services/datos/devoluciones-falabella.json`
   (fecha `AAAA-MM-DD`, monto y una nota genérica) y sumar el mes a
   `mesesRevisados`, aunque no tenga ninguna. El panel las resta en
   "📅 Utilidad por mes" (ver `services/devoluciones.js`); las que el dueño
   haya cargado a mano y calcen con la cartola dejan de contarse solas.

Cómo reconocer una devolución en la cartola: una "Transf. para <persona>" cuyo
monto es un precio de venta de esa época ($68.990; antes $62.990 y $54.990) o
ese precio menos el envío de vuelta ($6.000 o $6.150). Las transferencias a
personas por otros montos son gastos personales. Ante la duda, preguntarle al
dueño antes de restarla.

**Este repositorio es público.** En ese JSON va solo fecha, monto y nota
genérica: nunca nombres, RUT ni números de cuenta (lo verifica
`test/devoluciones.test.js`). El detalle con nombres queda en el artifact.

La publicidad que trajo a un cliente devuelto ya está restada completa en «Ads +IVA»: **no la restes otra
vez con la devolución** (se contaría dos veces). Lo que sí cambia (pedido del dueño, 28-dic-2026: «es un cliente
menos») es «Costo por venta» y «Utilidad por venta», que cuentan solo las ventas que se quedaron: las
devoluciones pagadas esos días (`porDia`, que la utilidad diaria trae como `devolN` y `devolMonto`).
Y cada banda que vuelve sana sale de «Bandas» en «Utilidad por mes» (pedido del mismo día: «descontar las bandas»):
vuelve al stock y se vende de nuevo, así que su costo no se cuenta dos veces. «Devoluc.» sigue igual a la cartola. Cada
devolución lleva `bandas` (1 si no se dice; el panel y la IA preguntan si volvió). Al anotar la cartola, pon `"bandas": 0`
si el dueño dice que no volvió o llegó mala, o `2` si eran dos; si no se sabe, no lo pongas.

## Métricas de la tienda (para analizar la conversión)

Lo normal es que la clave esté como **secreto de red** del entorno (host
`deusbrand.cl`, cabecera `X-Metricas-Key`; el servidor acepta también
`METRICAS_KEY`, con o sin «Bearer » delante, que es como la manda hoy el
secreto del entorno): el proxy la agrega solo y basta con
`curl -sS https://deusbrand.cl/admin/metricas` (sin cabecera). Si en cambio la
sesión tiene la variable `DEUS_METRICAS_KEY`, se leen así (solo lectura, sin
datos de clientes):

```bash
curl -sS -H "X-Metricas-Key: $DEUS_METRICAS_KEY" https://deusbrand.cl/admin/metricas
curl -sS -H "X-Metricas-Key: $DEUS_METRICAS_KEY" "https://deusbrand.cl/admin/metricas/utilidad?dias=30"
curl -sS -H "X-Metricas-Key: $DEUS_METRICAS_KEY" https://deusbrand.cl/admin/metricas/anuncios
```

La proyección de las ventas de hoy (tarjeta «📈 Proyección de hoy» del panel,
pedido del dueño del 23-dic-2026; modelo en `services/proyeccion.js`: gasto de
Meta → visitas desde Instagram/Facebook → conversión, × fatiga de los anuncios,
× día de la semana, × fechas, × checkouts, × ritmo de hoy, con tope de stock; con
los próximos 7 días, su acierto de 14 días y el simulador de gasto) se lee igual:
`curl -sS https://deusbrand.cl/admin/metricas/proyeccion`. Las fechas (pedido del
mismo día: «análisis complejo de fechas, multifactorial») viven en
`services/calendario-ventas.js`: cada fecha trae partes que pueden tirar para
lados distintos (el 23-dic: último momento + y «ya no llega a Navidad» −), con un
supuesto que se corrige con lo vendido en días iguales desde junio-2026. Las que
no salen de una regla (CyberDay, una promo propia) se anotan en
`services/datos/fechas-ventas.json`: cuando se sepan las fechas del CyberDay,
agrégalas ahí. Su efectividad con días reales (pedido del mismo día: «un % de
efectividad a medida que pasen los días») sale de `services/proyeccion-registro.js`:
el servidor guarda solo lo que proyecta cada día al empezar, a mediodía y a las
6 de la tarde (`proyecciones.json` en la base) y lo compara con lo vendido; viene
en `efectividad` de la misma ruta. Y se retroalimenta (pedido del mismo día: «que
se vaya retroalimentando»): con esos días (y la prueba hacia atrás mientras no
haya) corrige su nivel solo si corregirse le habría subido la efectividad, aprende
cuánto creerle al ritmo del día y saca el rango de sus errores (`aprende` en la
respuesta, factor «🔁 Aprende de sus errores»).

La ruleta también aprende sola (pedido del dueño del 23-dic-2026: «que se
retroalimente para darme mejores resultados en absorción de datos»; tarjeta
«🎯 La ruleta aprende» en la sección Ruleta del panel, herramienta
`ruleta_aprende` de la IA DEUS, modelo en `services/ruleta-pruebas.js`). Hay
nueve pruebas (las ya decididas lo dicen en su parte): **momento** (cuándo se abre sola al entrar: a = 3 s, la de antes;
b = 10 s; c = al bajar a las reseñas o a los 20 s; se mide en correos por cada
100 visitantes nuevos que se quedan 3 s; **se decidió sola el 2-ene-2027 con la a**, 14 correos por cada 100 contra 12
con la c, y va con `g` en la página y `decidida` en el servicio) y **correo** (cómo pide el correo; el
dueño, 27-dic-2026: «la posición donde va el correo, en la parte de
arriba, como sistema, e identificar cuál le va mejor»; a = bajo la ruleta, la de
antes; b = arriba, bajo el título; c = primero gira, ve lo que ganó y ahí deja su
correo para guardarlo («dale la 1, hagámoslo como sistema para ver cuál es mejor»);
correos por cada 100 que ven la ruleta, y en la c además `giraron`). Con «Participar» del
aviso de abajo o la pestaña dorada, la c gira sola (`girarSola`, pedido del dueño); la a y la b no, porque piden el correo antes.
**Desde el 30-dic-2026 el correo va abajo (la a) para todos**: la cerró el dueño («esas cosas que no venden nada, sácalas»;
«dale las 3»). Arriba juntaba los mismos correos (111) entre menos gente, pero compraron 4 de 537 personas, contra 8 de 586.
d = como la c, pero gira sola siempre, también cuando se abre sola (el dueño, 27-dic-2026: «dale la 1 con una versión de
testeo»; 47 de las primeras 64 personas de la c no giraron). En la c el
premio lo sortea `POST /ruleta/tirar`, con las mismas probabilidades, y viaja en un
boleto firmado que dura 24 h y sirve una vez (`tirar` en `services/ruleta.js`): quien
giró y no dejó su correo queda en estado `gano` en su navegador, no gira de nuevo, y la
barra de abajo y la pestaña le recuerdan qué premio le espera. La tercera, **reloj**, es dónde va el contador del
sorteo (el dueño, 27-dic-2026: «quizás el contador podría quedar abajo de la ruleta, hazlo como otra opción»; a = sobre
la ruleta, como estaba; b = abajo de todo, antes de «No, gracias»; c = en la etiqueta de arriba, en una línea, y la ruleta
más grande; se mira con `/?ruleta=reloj:b`). Desde el 30-dic-2026 la b es para todos: la eligió el dueño («dejémosla abajo no más»). La cuarta, **usar** (el mismo día), es para quien ganó sin dejar su correo (c y
d): a = solo guardarlo con su correo; b = además «Usarlo ahora», que cambia el boleto por un código `libre`
(`POST /ruleta/usar`, `usarBoleto`) y abre la compra con el precio rebajado. Sirve una vez, con cualquier correo o sin
ninguno; si escribe su correo en el checkout, el código pasa a ser suyo (`deusCorreoCompra`) y recibe los recordatorios.
Decide cuántos abren la compra con su premio, y aparte se ve cuántos dejan su correo. Desde el 30-dic-2026 la b es para
todos («déjalo, es mejor»: 4 compras de 55 que ganaron, contra ninguna de 67). **Desde el 30-dic-2026** (el dueño: «armar
las cuatro») la b del momento y la c y la d del correo ya no se reparten: juntaban menos correos (la b, 57 de 583; la c y la
d, la mitad que la a y la b) y vendían menos (3 de 550, contra 12 de 1.015). Quien las tenía entra de nuevo a una de las que
quedan, como persona nueva (`suVersion` en `index.html`), y sus eventos se botan (`RETIRADAS`); el código de la c y la d queda
solo para quien ya giró y tiene su premio por guardar (`pantallaGuardar` no mira la versión). Ese día se sumaron dos:
**aviso** (qué dice el aviso de abajo a quien cerró la ruleta sin dejar su correo: a = «Gana una DEUS Band», como estaba (desde el
1-ene-2027 dice «Gana una de las 3 DEUS Band gratis»);
b = «🎁 1 giro gratis», con la ruletita girando y «Girar»; correos por cada 100 que lo ven: del 24 al 30-dic lo
vieron 1.744 y lo tocaron 47; **la cerró él ese mismo día**: «queda raro giro gratis, mejor solo deja gana una DEUS Band
gratis en las dos situaciones». No vuelvas a poner «giro gratis» en el aviso ni en la pestaña), **diseno** (cómo se ve ese aviso, los cuatro que eligió él el
30-dic-2026: a = la ruleta asomada en celeste, b = la banda asomada en celeste, c y d = las mismas en rosado; `DISENOS` y
`.rl-abajo.asoma` en `index.html`. Decide cuántos lo tocan de cada 100 que lo ven, y aparte se ve cuántos dejan su correo.
**Desde el 2-ene-2027 quedan solo la a y la c** (la ruleta asomada): la b y la d las sacó él («dale»), porque con la banda lo
tocaron 4 de 306 personas y con la ruleta, 14 de 289; van en `RETIRADAS`) e **interes** (al minuto de ver el precio sin dejar su correo: a = se abre la ruleta encima, como
estaba; b = se ilumina la pestaña dorada con «🎁 Gana una de las 3 DEUS Band gratis», sin tapar nada, `iluminarPestana`; las dos gastan la
misma única reaparición). El 2-ene-2027 se sumaron dos para que no cierren tanto la ruleta que se abre sola (el dueño: «hace la 1
y la 2»): **afuera** (tocar afuera de la tarjeta: a = la cierra, como estaba; b = no la cierra, quedan la ✕ y «No, gracias», y la
tarjeta da un saltito y marca la ✕, `avisarCerrar`; correos por cada 100 que ven la ruleta) y **dedo** (cuando toca abrirse sola: a =
a los 3 s aunque esté deslizando la página; b = si está deslizando, espera a que pare y se abre 1,5 s después, como mucho a los 10 s,
`moviendoDedo`; el dueño, el mismo día: «que se abra hasta que deje de scrollear, 1 a 2 segundos»; hasta esa tarde esperaba 0,6 s y
hasta los 6 s; correos por cada 100 visitantes nuevos que se quedan 3 s). El aviso de abajo se esconde mientras la página se mueve
hacia arriba o abajo, pero no con lo que se mueve de lado (el dueño, el mismo día: «que cuando muevan las reseñas lateralmente no se
cierre»): el rollo de fotos de las reseñas, que avanza solo, lo tenía escondido todo el rato que estaba en pantalla (`seMueveDeLado`). Cómo la cierra quien no dejó su correo queda anotado (`ruleta-cerro-x`, `-no`, `-afuera`, y
`ruleta-cerro-ya` si fue en sus primeros 2 s; `ruleta-abierta-se-fue` si se fue de la página con ella abierta). La tercera idea, que al
cerrarla «vuele» a la pestaña dorada, no se hizo: el dueño recordó que el aviso de abajo y la pestaña ya se la recuerdan.
**Cuando se abre sola va siempre en grande**: una más chica, abajo, sin tapar la página (`tamano`), estuvo
una hora el 1-ene-2027; la pidió el dueño y la sacó él mismo al verla («vuelve a como antes lo de la ruleta»): no la propongas de
nuevo. En interes el freno va en las dos direcciones (`frenoParejo`): la que vende claramente menos no gana,
sea cual sea (el dueño aprobó «esta no puede bajar las ventas»). Para que el dueño elija una versión sin esperar
el 95%, se pone `elegida: { version, fecha }` en su prueba: desde ese día la ven todos, como una ganadora, y sale del panel
(ver «Una prueba decidida sale del panel»). Desde
ese día es **un solo giro por persona** («deja solo un giro, no dos»): no hay giro
de regalo ni se anuncia (`OTRO_LANZAMIENTO` en `index.html` y `RULETA_OTRO` en el
servidor); los pares que ya existían siguen sirviendo. Para mirar una versión sin
que cuente: `/?ruleta=correo:b` (o `diseno:c`, `interes:b`, `afuera:b`, `dedo:b`). A cada visitante le toca una versión de cada una y siempre
ve esa (`deus-ruleta-prueba` en su navegador); cada día la que va ganando recibe
más visitas, ninguna baja de 10%, y con 95% de seguridad tres días seguidos (y
800 por versión) queda para todos. Si una junta más correos pero vende
claramente menos que la de antes, no gana. **Cuando se abre sola se ve igual que cuando vuelve a salir**: la luz de neón
rosada de la primera vez (clase `estreno`, del 27-dic-2026) la sacó el dueño el 2-ene-2027 («que cuando se abra sola sea
como la segunda foto, ya que el primero es muy invasivo»). No le vuelvas a poner luz ni brillo alrededor. Antes de cambiar cuándo se abre la
ruleta o su texto de entrada, mirá cómo van (es lo que la prueba está midiendo):
`curl -sS https://deusbrand.cl/admin/metricas/ruleta-pruebas`. Para una prueba
nueva, agregala en `PRUEBAS` del servicio y en `PRUEBAS_RL` de `index.html`.

El embudo de correos (pedido del dueño del 30-dic-2026, la cuarta de «armar las cuatro»: «una tarjeta en la sección Ruleta
del panel, con este mismo recorrido semana a semana, partiendo por Instagram»; tarjeta «📩 Embudo de correos», arriba en
Ruleta, y `embudo` en la herramienta `ruleta_aprende` de la IA DEUS): por persona y por semana (de lunes a domingo, según
cuándo llegó por primera vez), por Instagram, el resto y todos, cuántos llegaron, se fueron antes de 3 s sin verla, la vieron
(se abrió sola al entrar, volvió a salir más tarde o la abrieron ellos con la pestaña o el aviso, con los correos de cada
camino), vieron y tocaron el aviso de abajo, dejaron su correo y compraron con y sin él. Sale de las fichas (bits nuevos en
`services/fichas.js`, anotados desde el 31-dic-2026; la semana de ese día va en dos columnas para que cada una cuente a las
mismas personas) y lo calcula `services/embudo-correos.js` (unos 7 ms con 50.000 fichas):
`curl -sS https://deusbrand.cl/admin/metricas/embudo-correos`. En el panel, `pintarEmbudo` es el embudo de ventas del
Dashboard; el de correos es `pintarEmbudoCorreos` (con el mismo nombre se pisaban).

Los correos de la ruleta también aprenden (pedido del dueño del 25-dic-2026: «un sistema de
aprendizaje de correos para que se autoalimenten de información y aprendan solos»; tarjeta
«📨 Los correos aprenden» en la sección Ruleta del panel, herramienta `correos_aprenden` de la IA
DEUS). El recordatorio 1 y 2 y el rescate 1 y 2 prueban ganchos en el asunto y la vista previa
(`services/correos-ganchos.js`; a = el asunto de antes) con el mismo motor de la ruleta, familia
«correos» en `services/ruleta-pruebas.js`: el servidor anota cada envío, el link lleva `&g=<versión>`
y la tienda cuenta el clic y marca la compra de las próximas 72 h. Reglas de los asuntos (del dueño):
el gancho en las primeras 4-5 palabras (la notificación corta a ~35-40 caracteres), emoji al
principio, el premio o el precio final temprano, la vista previa sigue al asunto sin repetirlo y
solo promesas reales de la tienda. Cómo van: `curl -sS https://deusbrand.cl/admin/metricas/correos-aprenden`.
Para un gancho nuevo, agrégalo en `GANCHOS` y en las `versiones` de su prueba.

La tienda también aprende (pedido del dueño del 26-dic-2026: «que la página completa se arme un sistema
de aprendizaje de optimización para ventas en conjunto con los datos del dashboard»; tarjeta «🛒 La tienda
aprende» en Hoy, herramienta `tienda_aprende` de la IA DEUS). Mismo motor, familia «tienda» en
`services/ruleta-pruebas.js`, pero decide con VENTAS de bandas (una compra de solo correas no cuenta):
**orden** (qué va a la izquierda, los 20 días de batería o la suscripción $0; **cerrada el 30-dic-2026 con la a, los 20 días**,
por el dueño: con «$0» primero compraron 8 de 577 personas y con «20 días», 11 de 568), **formulario** (cuántos datos pide el checkout: a = todos a la vista, con región
y comuna para escribir o elegir; c = solo
nombre y correo, que cabe en una pantalla; la b, solo nombre y teléfono, se sacó el 28-dic-2026 porque era la que menos
vendía: «saca el de nombre y teléfono, es el que menos deja». El dueño: «unos nombre y teléfono, otros
nombre y correo, y que se mantenga la mejor». **Cerrada el 31-dic-2026 con la a**, por el dueño («deja solo la a»): sospechaba
que sin la dirección a la vista la gente desconfiaba. Iban parejas (13 de 125 compraron con la a y 14 de 133 con la c), pero en
Instagram ganaba la a (11 de 100 contra 7 de 104), y con la c la compra le llegaba a Meta sin teléfono ni comuna. Después de
apretar pagar se iban igual con las dos, así que lo que se pierde en Mercado Pago y Webpay no es por la dirección. Con la a hay
que bajar un poco para ver los botones de pago en los iPhone que no son Plus ni Pro Max (desde el 2-ene-2027, en el celular el
checkout parte más arriba y las casillas van más juntas, y el borde de abajo se difumina en vez de cortar el botón blanco de
Webpay: «no queda bien cuadrada la parte de abajo de pagar con Webpay»); para pagar sigue bastando el teléfono o el correo) y **medios** (qué medio de pago va primero). **La garantía de 10 días va fija
sobre los botones de pago** (`.co-garantia`): se probó del 26 al 29-dic-2026 y la cerró el dueño («pone el B, déjalo
definitivo»): con ella compraron 12 de 24 personas que empezaron a llenar sus datos y sin ella 6 de 14. **«Únete a +1.000 usuarios» va
fijo justo bajo la compra** (`.join-line`, sobre las cifras): lo cerró el dueño el mismo día («déjalo fijo»). Ahí compraron
12 de 594 personas y al final de la página, bajo la app, 3 de 324. **pildora** (30-dic-2026, «testeemos la 12 y la 13»): cómo se ve
esa línea, una píldora luminosa montada en el borde de la caja de compra: a = con la banda asomada, b = de lado a lado con el
número grande (la que se ve si no llega el reparto). La banda va del color elegido (`pintarPildora`,
`img/pildora-negra.webp` y `img/pildora-rosada.webp`, en la misma pose; con la gris va la negra, porque trae la misma banda de
silicona). No hay una «de antes»: `sinAntes`. **La cerró el dueño el 1-ene-2027 con la a** («ya ganó»): con la banda compraron
10 de 199 personas que bajaron hasta ahí y de lado a lado, 2 de 224; va escrita así en la página. La b iba más chica y más angosta que la fila de
«Comprar ahora», con luz suave: grande y brillante lo opacaba (el dueño, el mismo día: «se ve opacado… pero tampoco que quede
fome»). **La a no se toca**: va grande y con toda su luz, como la eligió («esta no me la modifiques»). El botón de esa caja lleva la misma luz, más fuerte, para que se entienda que al comprar se unen a los 1.000 (pedido suyo); sigue
blanco, quieto y con su texto. La de qué ve quien toca «Usar mi descuento» en la ruleta la cerró el dueño el
29-dic-2026 («A (directo al checkout), ya defínelo»): todos van directo al checkout. Ver primero la banda con su precio
rebajado vendió menos (1 de 19 personas; directo, 6 de 18): no lo propongas de nuevo. Formulario y medios arman el checkout y tienen su tarjeta, «💳 El checkout
aprende» (pedido del dueño: «un sistema de aprendizaje de cuál sería el mejor checkout»): `mejorCheckout` junta lo
que va ganando en cada parte y no nombra una con menos de 75% de seguridad. Si cambias los checkouts cortos, los dos
botones de pago tienen que seguir viéndose sin bajar en un iPhone (664 px de alto), también con el premio de la ruleta
aplicado. Las tres usan las mismas casillas, para que la prueba compare cuántos datos pedir y nada más: el
nombre va adentro del rectángulo y, al escribir, sube chiquito dentro del mismo. El dueño (27-dic-2026) no quiere el
nombre arriba ni títulos («saca lo de tus datos y dirección de envío, deja los rectángulos»). Ninguna abre el teclado
sola al entrar: en Android tapaba los botones de pago (aprobado el mismo día). La foto del checkout son las dos correas
del color elegido, con «2 correas» escrito (opción 2 de 3, elegida por él ese día; se arma con `scripts/foto-checkout.py`). El teléfono y el correo
dicen para qué son: exigir el teléfono sin explicarlo hace abandonar a 14% (Baymard). Cada una demora de uno a dos meses. **Desde el 30-dic-2026 Mercado Pago va primero para todos**, también en Safari
y Chrome, con los dos botones a la vista: lo eligió el dueño («muestra las dos opciones de pago, solo deja Mercado Pago
primera; parece que la gente le da más confianza cuando ve dos opciones de pago»), con `elegida` en la prueba y como
respaldo en `index.html`. Lo que sigue es cómo la guiaba antes, por si la reabre (se saca `elegida`). La de los medios va GUIADA (el dueño:
«que el sistema lo analice: cuál es el sistema de pago que menos problemas ofrece y ponerlo primero»; y el
27-dic-2026, «primero o segundo según el que se ocupe más y tenga menos errores»): decidirla solo con ventas tomaría
más de un año, así que cada día mira cuál se usa más y cuál termina pagado más veces (`comparar()` en
`services/motivos-pago.js`, por separado en el navegador de Instagram/Facebook/TikTok y en los normales), lo pone
primero para la mayoría y deja el otro orden a unos pocos para comprobarlo con ventas. Si fallan parecido manda el
uso; si uno falla mucho más, los errores (`guiaMedios`). El que va primero se elige más solo por ir primero: por eso
cada pago anota qué medio iba arriba (`medioPrimero`) y el uso se mide en los dos órdenes. **Explícaselo en
personas, no en porcentajes, y partiendo por Instagram** (el dueño: «no por %, por gente; por Instagram llegan más y
tiene la mayoría de las ventas»). Del 6 al 26-dic-2026 salieron a pagar 133 personas en Instagram: con Mercado Pago
pagaron 31 de 45 y con Webpay 30 de 88 (va primero Mercado Pago); y 79 en Safari o Chrome: con Webpay 42 de 54 y con
Mercado Pago 16 de 25 (va primero Webpay). Eso es en el primer intento: de los 93 que fallaron, 45 pagaron en otro
(`despues`), así que se perdieron 48 personas en tres semanas. No propongas mandar a Safari a quien elige Webpay en
Instagram antes de pagar: el botón «Abrir en Safari» ya sale al volver sin pagar y lo tocó 1 de 58 personas. Donde más
se va la gente es antes: del 6 al 26-dic abrieron el checkout 1.196 y apretaron pagar 269. No cambies el orden a mano en `index.html`.
Cada navegador se compara solo con su gente (`deNavegador`): como cada uno recibe un reparto distinto, juntar las
ventas compararía a la gente de Instagram con la de Safari y no un orden con el otro. Mientras estuvo abierta no quedaba
fija: se revisaba todos los días, por si uno empezaba a fallar.
**Instagram es la referencia del checkout** (el dueño, mismo día: «por Instagram llegan más y tiene la mayoría de las
ventas, tómalo como referencia para el sistema del checkout, solo si es aplicable y conveniente»; 469 de las 758
compras registradas llegaron por ahí): en **formulario** cuentan todas las personas y, si los de Instagram
dicen otra cosa, mandan ellos (`segunIG`). Simulado antes de aplicarlo: decide bien más seguido que mirando a todos
juntos y más rápido que mirando solo a Instagram. La página marca con `-ig` a quien llegó por ahí. El dueño quiere que evalúe más opciones de este tipo (orden y lugar de
lo que ya está en la página, el checkout), pero descartó probar el texto del botón de compra (lo quiere blanco y
con «Comprar ahora») y una reseña junto al botón. Con ~8 ventas al día, máximo 2 o 3 versiones por prueba. Antes
de cambiar una de esas partes, mirá cómo van (cambiarla a mano ensucia la prueba):
`curl -sS https://deusbrand.cl/admin/metricas/tienda-aprende`. Para ver una versión sin que cuente:
`/?tienda=orden:b,pildora:a,formulario:c,medios:a,vuelve:b,lleva:b`. Los **dos medios de pago se ven siempre**, también dentro de Instagram: esconder uno se probó del 27 al 29-dic-2026 y el dueño lo cerró («parece que dejar las dos opciones de pago es lo mejor»). No se notó diferencia (con uno solo compraron 5 de 58 personas; con los dos, 3 de 49): no lo propongas de nuevo. **vuelve** (27-dic-2026, idea aprobada por el dueño): quien abrió la
compra de la banda, no fue a pagar y vuelve (de 3 minutos a 7 días) ve abajo «Tu DEUS Band negra te espera», con su precio
y su premio, y «Comprar» lo deja donde quedó; desde el 28-dic-2026 solo si giró y tiene su descuento puesto (pedido del dueño; al resto le toca «Gana una DEUS Band») (`porEsperar` y `recordarCompra` en `index.html`). **Desde el 30-dic-2026 no le
sale a nadie**: la sacó el dueño («saca eso… no está funcionando, ¿o sí?»), con `elegida` en la prueba. Con el aviso, de 15
personas 6 volvieron a abrir la compra y ninguna compró; sin él, compró 1 de 13. Además tapaba las estrellas. **triple** (decir o no, en
la compra, que si ganas el sorteo y eres cliente te llevas 3) corrió solo el 1-ene-2027 y no se notó (3 de 136 personas
compraron con el aviso y 4 de 148 sin él); ese día el premio pasó a 3 ganadores y se retiró. **lleva** (pedido del dueño, 27-dic-2026,
«el 50% de las veces»): al terminar de girar, la compra se abre sola con el premio puesto a los 3,5 s, salvo que la persona
toque algo (`llevarSolo`). **Desde el 30-dic-2026 no se abre sola para nadie** (la a, la cerró el dueño con «dale las 3»):
compraron 7 de 204 personas que giraron con ella y 8 de 234 sin ella. Si el reparto no llega en 2 s, esa visita ve la página de siempre, también quien tenía guardada otra versión (desde el
1-ene-2027: con señal lenta se seguía viendo el checkout corto ya cerrado). Cuando una prueba se cierra sin llegar al 95%, el panel
dice lo que juntó cada versión, en personas, y no un % (`juntadoVersiones`; solo en `/admin/metricas`, el panel ya no la muestra).
Prueba nueva: en `PRUEBAS` del servicio y en `PRUEBAS_T` de `index.html`; al decidirse, su ganadora va en `g` (ahí o en
`PRUEBAS_RL`), que es lo que se ve si el reparto no llega a tiempo; una que se retira, su prefijo a `RETIRADAS`. Al leer el embudo, ojo: 6 de cada 10
checkouts abiertos (12 al 25-dic-2026) vienen de «Usar mi premio» de la ruleta, que lo abre solo.

## La web razona su propia coherencia

Pedido del dueño del 1-ene-2027: «que la web esté en constante razonamiento de coherencia». `services/coherencia.js` tiene una sola
lista de verdades (`PROMESAS` y lo que sale de `precio.js`, `ruleta.js` y `ruleta-pruebas.js`) y un revisor que lee la tienda, las
páginas de después de pagar, las bases, los correos, el chat armado, el panel y las páginas internas, y dice qué no calza, en qué
línea y qué debería decir: precios y cuotas, plazo de envío, garantía, batería, correas y usuarios, sorteo del mes, un solo giro,
premios de la ruleta, pruebas (la que ganó queda puesta), español de Chile (tú, no vos) y fotos o enlaces rotos.
- **Mira el sentido, no una palabra** (el dueño, 2-ene-2027, al ver «🎁 Otra oportunidad» sobre «1 giro por persona»: «te dije que la
  página tenga conciencia sobre esos detalles sin coherencia»). La regla «un solo giro» (`OFRECE_OTRO`) no deja nada visible que
  ofrezca otro giro u otra oportunidad, con otras palabras también; volver a girar sí vale cuando el premio venció. Lo que solo corre
  con un interruptor apagado no cuenta (`sinSegundoGiro`: las pantallas del segundo giro, apagado con `OTRO_LANZAMIENTO`). Cuando
  el dueño saca o cambia algo, agrega la regla de esa verdad: así no vuelve a aparecer por otro lado.
- **Antes de publicar**: `node --test test/coherencia.test.js`. Si falla, no publiques: corrige el lugar que nombra. Si lo que
  cambió es la verdad (un precio, un plazo, el premio), cámbiala en `PROMESAS` o en su servicio y el test te dice cada lugar que
  quedó atrás. Una promesa nueva que se diga en más de una parte lleva su regla en `REGLAS`.
- **Todo el día en el servidor** (cada 20 minutos y al abrir el panel), porque hay verdades que cambian solas: el mes del sorteo,
  una prueba que se decide, lo que de verdad demoran los envíos (`demoraReal`: con 30 entregas medidas compara lo prometido con lo
  real y avisa si llegan a tiempo menos de 8 de cada 10). Sale en «🧠 El sistema aprende en conjunto» (una línea si todo calza), en
  la herramienta `coherencia` de la IA DEUS (y en `noCalza` de sus números, solo si hay algo) y en
  `curl -sS https://deusbrand.cl/admin/metricas/coherencia`. Ahí `mejoras` trae lo que no ve el dueño: una prueba que se decidió
  sola y todavía no lleva su `g` en la página. Ponla la próxima vez que publiques, y anota en su prueba del servicio
  `decidida: { version, fecha }` (como la del momento): la decisión vive en la base, y sin eso el test, que corre sin ella,
  cree que la prueba sigue corriendo y reclama por la `g`.
- **El plazo de envío es uno**: «1-2 días» y, donde cabe, «hasta 3 en las regiones más lejanas». Hasta ese día las políticas,
  la descripción de Google y dos correos decían «1 a 3». El chat les decía a los clientes cerca de 9 días hábiles: la lectura
  del Historial de Starken marcó 177 envíos antiguos como entregados el mismo día y la cuenta creyó que llegaron entonces
  (`DE_GOLPE` en `services/llegada-starken.js` los descarta).

## Una prueba decidida sale del panel

Pedido del dueño del 1-ene-2027: «saca todas las decididas del dashboard, que entre dentro de cómo se tiene que comportar el
razonamiento en el dashboard». En «La ruleta aprende», «Los correos aprenden», «El checkout aprende», «La tienda aprende» y «El
sistema aprende en conjunto» salen solo las pruebas que están corriendo (`corriendo` en `services/ruleta-pruebas.js`, que usa
`/admin/ruleta`). La que se decide, porque la eligió él o porque llegó sola al 95%, se va ese mismo día con la ganadora puesta
para todos, y una tarjeta sin pruebas corriendo desaparece entera: no le dejes un «todavía no hay pruebas». Lo que juntó no se
borra: sigue en `/admin/metricas/ruleta-pruebas` y `tienda-aprende`, y la IA DEUS lo recibe aparte (`yaDecididas`) para responder
solo si él pregunta.

## El sistema aprende en conjunto

Pedido del dueño del 28-dic-2026 («un mejor motor de aprendizaje de cambios en conjunto de nuestro sistema para tratar de
unificar los datos e identificar cambios positivos»; aprobó las partes 1 y 2: «dale arma las dos»; la 3, «qué probar
ahora», NO está aprobada). Tarjeta «🧠 El sistema aprende en conjunto» en Hoy, herramienta `sistema_aprende` de la IA DEUS:
`curl -sS https://deusbrand.cl/admin/metricas/sistema-aprende`.
- **Fichas** (`services/fichas.js`): una por persona, con un número al azar de su navegador (`deus-ficha`, nunca nombre,
  correo, teléfono ni IP), 45 días, guardadas por día (`fichas-AAAA-MM-DD.json`). Salen de los mismos eventos de
  `/track/event` (lleva `fi`), del correo del checkout y de los pagos confirmados (la `ficha` viaja en el pedido de Flow y
  en la metadata de Mercado Pago; `success.html` la manda y espera a que la pasarela confirme). Las pruebas de los correos
  no van en la ficha. Una prueba nueva de la ruleta o la tienda entra sola.
- **El análisis** (`services/sistema-aprende.js`): ventas y contactos por cada 1.000 personas en todas las pruebas,
  comparando gente parecida (de dónde llegó y si entró por el navegador de Instagram), si dos pruebas se estorban (solo
  con 99% en los dos lados) y cuántas compras trae un correo. No cambia cómo deciden las pruebas: es una segunda mirada.
- **La bitácora con números**: los días con cambios de `cambios.json` en tienda, checkout, ruleta y correos (panel, ia y
  envíos no se miden) van todos juntos en una regresión que descuenta la gente de Meta y Google, el gasto, el día de la
  semana y las fechas. Dice «subió» o «bajó» solo con 95% de seguridad y si sigue así la semana siguiente; si no, «no se
  nota», que no es «no sirvió». Simulado con los días reales: casi nunca da una falsa alarma, pero con ~8 ventas al día y
  cambios casi a diario las ventas de un día no se separan de las de otro: lo que sí se ve son los correos, abrir la
  compra y apretar pagar. Por eso el área de cada entrada de `cambios.json` importa: decide qué paso se mira.
- Antes de cambiar lo que recorre las fichas, pruébalo con 50.000 (`test/sistema-aprende.test.js`): hoy el análisis tarda
  unos 0,3 s y se calcula como mucho cada 15 minutos.

## La primera pantalla del celular vende

Pedido del dueño del 27-dic-2026: «déjala como oficial, no la dejes como prueba». Del 13 al 26-dic, de cada 1.000 visitas
344 se iban sin ver el precio (8 de cada 10 visitas llegan de Instagram). Hasta 860 px de ancho la barra con el precio y
«Comprar ahora» está a la vista desde que entra y va antes de `<main>`; en el computador sale al bajar, porque el precio
ya se ve. Sobre el nombre dice qué hace la banda, y el chat es un círculo que no tapa «reseñas ›». Quien ya dejó su correo y
giró (estado `giro`, cuando ya no le sale el aviso de abajo) lo ve con «IA DEUS» escrito (el dueño, 2-ene-2027), salvo mientras
así taparía las estrellas y «reseñas ›» (`chatTaparia`: la primera pantalla de un Android chico o de un iPhone en Instagram). Si tocas esta parte,
revisa que en un iPhone dentro de Instagram (390 × 672) se vean sin bajar la foto, el nombre, las estrellas, el precio y
el botón (`test/primera-pantalla.test.js`). Desde ese día `hito:precio` cuenta quién bajó hasta la caja de compra, no
quién vio el precio.

Desde el 30-dic-2026 (ideas 1 y 2 que aprobó el dueño: «la 1 y la 2 no más»), con eso entran también «DEUS BAND», las
estrellas y «reseñas»:
- **La franja de arriba va en una línea** hasta 699 px: «🇨🇱 Envío gratis 1-2 días · 🎁 Sorteo DEUS Band» o, con un código
  vivo, «🇨🇱 Envío gratis · ⏳ tu código vence en …» (`.ab-dias` y `.ab-cod1`, en las dos copias de la barra: el HTML y
  `htmlTopBar()`). Antes eran dos líneas, y tres con el código, fijas arriba al bajar. Con el código, «1-2 días» queda en el
  checkout: bajo «Total a pagar» dice «🚚 1-2 días de envío» (pedido del dueño: «en la parte de finalizar compra pone 1-2
  días»), sin agregar alto. Junto a «Envío gratis» no cabía con el premio, y una línea más dejaba fuera de la pantalla el
  botón de Webpay del iPhone (le sobran 3 px). La IA DEUS pidió el 7-dic revisar si «1-2 días» es el plazo real de Starken:
  si se cambia, va en la barra, en el checkout y en los textos de la página a la vez.
- **Con el premio ya en el precio, la pestaña dorada queda solo en la ruletita** (`.rl-flota.mini`, 34 × 44 px, a la misma
  altura): el precio y la barra de abajo ya dicen el premio, y entera tapaba el costado de la foto y de la caja de compra.
  Dice el premio del precio, aunque la ruleta tenga otro código (`premioEnPrecio`), y se aparta mientras pasa junto a «Únete
  a +1.000 usuarios» (`apartarPastilla`; el dueño: «recuerda lo de los 1000 usuarios en lo de la pastilla»). Quien no ha
  girado, o ganó una correa o unos tapones, la sigue viendo entera.

## Velocidad: la foto principal en menos de 2 segundos

Pedido del dueño del 27-dic-2026: «arregla la velocidad a 1, 2 segundos con la señal lenta o con wifi, a veces igual pasa».
Con señal lenta (1,6 Mbps) la foto tardaba 3,4 s: esperaba a que bajara todo el HTML y después competía con los píxeles.
Ahora 1,7 s, y el nombre, el precio y el botón, 1,2. Cómo se mantiene:
- `index.html` se edita igual que siempre, con sus comentarios. Lo que sale en «/» es una copia sin comentarios ni espacios,
  comprimida al máximo, que `services/pagina.js` arma sola al partir el servidor (en otro proceso, para no gastarle
  memoria). Si algo falla, sale `index.html` normal. `test/pagina-liviana.test.js` avisa si pasa de 125 KB.
- Los píxeles van por turnos (`deusTrasFoto`): Meta apenas la foto terminó de bajar (o a los 2,5 s), y Google y TikTok cuando
  Meta ya bajó. Así la foto llega antes y el píxel de Meta también. Un script externo nuevo va en el segundo turno, nunca
  suelto en el `<head>`.
- Las fotos de portada se guardan en WebP a calidad 78 (800 px, menos de 62 KB) y 80 (1200 px).
- **El teléfono guarda las fotos 7 días, y las letras y lo que lleva `?v=` un año** (`guardarPor`). Una foto que cambia va con
  otro nombre o sube su `?v=`: nunca encima de una publicada, o la gente sigue viendo la antigua.

## El sorteo: desde enero de 2027, 3 ganadores y cada uno elige su color

Pedido del dueño del 1-ene-2027 («que muestre en 3 colores, gris, rosada y negra, y pone que es para 3 ganadores; no es necesario
comprar, pero no lo pongas»; «pone en las bases que podrán elegir el color»). `GANADORES` en `services/ruleta.js`: desde el
sorteo de enero son 3, una DEUS Band para cada uno, negra, gris o rosada, la que elija entre las disponibles. El de diciembre
de 2026 es de 1. Le cuesta 2 bandas más al mes (cerca de $42.000 con el envío).
- **Quién participa**: quien deja su correo en la ruleta y, desde enero, toda compra pagada en la web, sola (sale de los tickets de
  `metrics.js`; sin correo participa con su n° de orden y se le avisa por teléfono). Comprar no hace falta ni da más
  probabilidades. Eso se dice **solo en las bases**, y el chat si lo preguntan: en la tienda no va, pero tampoco escribas nada
  que haga creer lo contrario.
- **«Si eres cliente te llevas 3» ya no existe**: fue la regla del 27-dic-2026 al 1-ene-2027. A quien participó el 1 o el 2 de enero
  y es cliente se le cumple (`PROMESA_3_HASTA`; las bases lo dicen y el panel avisa si sale uno).
- **Cómo se dice**: «Gana una DEUS Band gratis» o «Gana una de las 3», con «3 ganadores» cerca. En la ruleta van arriba las tres
  bandas de color en grande (`.rl-tres`, `img/tres-bandas.webp`, que arma `scripts/tres-bandas.py`; la gris es la de verdad: negra
  con la correa de tela gris), sin «Un premio por visitarnos», y el título en tres líneas: la banda, «3 ganadores · tú eliges el
  color» y «premio seguro de hasta $10.000». Está medido para que en un iPhone dentro de Instagram (390 × 672) y en un Android
  chico (360 × 640) se vean sin bajar las bandas, el correo, el botón y el contador: si agregas una línea, sácala de otra parte.
  Entre los tramos de alto del CSS el contador se cortaba (el dueño, 2-ene-2027: «¿es mi idea o queda recortado el contador?»; en un
  iPhone 13 a 16 dentro de Instagram, 390 × 664, no se veían «DÍAS · HORAS · MIN · SEG»): desde ese día `encajarRueda` achica la rueda
  lo justo para que el contador quepa entero (nunca bajo 0,56) y la tarjeta termina bajo lo último que se ve entero, sin nada cortado
  a la mitad («No, gracias» y las bases se ven bajando). En los celulares altos no cambia nada (`test/ruleta-contador-entero.test.js`).
  También en el aviso de abajo, la pestaña, bajo el premio (`bloqueSorteo`), bajo la compra (`.s3-pag`), `success.html` y el correo
  de la compra (`notaSorteo`). **En el checkout no va** (el dueño, el mismo día: «no es necesario poner participa por otra gratis»).
- **Las bases** (`bases-sorteo.html`) se cambian **antes** de que parta el mes, nunca a mitad. La de los 3 ganadores fue la
  excepción, con enero recién partido: a todos les mejora la opción y a quien ya participaba se le cumple lo de antes.
- **El panel**: un solo sorteo, en Ruleta (`#ru-sorteo-caja`; el menú «Sorteo» lleva ahí). Un botón sortea a los 3 y a cada uno le llega su
  correo; «Volver a sortear a este» cambia solo a ese. El sorteo antiguo «una banda y tapones entre los compradores» ya no
  existe: el 1-ene-2027 se sacaron su ventana, los «Tickets del sorteo» del panel y `POST /sorteo`.

## Estrellas doradas y limpias

Opción 1 que eligió el dueño el 27-dic-2026 (descartó seis formas recargadas: diamante, medalla, infladas…). ★ y ☆ salen de
una letra propia de medio KB («Estrella», metida en `index.html`), así se ven igual en todos los teléfonos; siguen siendo
texto y el código las cuenta. Una estrella nueva en la tienda lleva la clase `est-oro`. Nunca blancas ni celestes.

## La reseña se pide cuando la banda ya llegó

Pedido del dueño del 27-dic-2026: «pedirle su reseña a cada comprador… pero solo cuando le llegue la banda a su casa,
agradeciendo por su compra y con la opción de enviar una foto en el correo». `services/pedir-resena.js` manda UN correo por
comprador, 2 días después de que Starken marca su envío como «Entregado» (hasta 21 días después; el dueño: «unos dos días
después de que les llegue la banda, para que tengan tiempo de ponérsela y usarla un poco»). **Nunca por la fecha
estimada**, y nunca si no se sabe de quién es el envío. Solo compras con banda, de 9:00 a 22:00, sin los que se dieron de baja,
y parte con los despachados desde 10 días antes de publicarse: no le escribe a los compradores antiguos (a ellos va una vuelta
aparte, una sola vez, ver «Correos a todos»). **Desde el 30-dic-2026 también les llega a los que pagaron con Webpay o
Flow** (pedido del dueño: «Arreglar Webpay y Flow»): sus pedidos no quedan en `pedidos.json`, así que salen de su venta y su
ticket (`deOtrasPasarelas` con `metrics.comprasConCorreo`; la venta guarda su comuna y su color desde ese día, y los
últimos 10 días también salen de `pedidos-pasarela.json`). Para este correo el cruce es más estricto que el del panel: el
primer nombre y la comuna sirven solo si uno de los dos no trae apellido, y entran también los envíos de esas compras que
salieron antes del corte, para que una compra vieja no se quede con un envío ajeno (`enviosDe`; con datos inventados, el
cruce anterior le habría escrito a 32 de 72 personas por un envío que no era suyo). El cliente la deja en `resena.html` (estrellas, foto, opinión y cómo sale su
nombre) o responde el correo, que le llega al dueño. Entra **por aprobar** en Reseñas del panel y, publicada, sale con
«✓ Compra verificada»: ese sello es solo para estas, nunca para una que se carga a mano. El promedio de estrellas que muestra
la tienda se calcula de las tarjetas: no lo escribas fijo en ninguna parte.
El único lugar donde Starken dice «Entregado» es el Historial de la cuenta del dueño: lo lee solo `deus-starken.user.js` (su
script de Tampermonkey, que se actualiza solo desde deusbrand.cl; como mucho cada 12 h, mientras tiene Starken abierto) o el
marcador. En esa tabla el estado del envío es «Seguimiento»; «Estado de pago» es otra cosa. Cómo va (correos mandados,
respuestas, estados del último mes y si el script pudo leer o por qué no): `curl -sS https://deusbrand.cl/admin/metricas/envios`
(`pedirResena` y `estados30dias`).

> ⚠️ **Antes de publicar algo que recorra pedidos o envíos, pruébalo con cientos** (hoy 488 y 803), midiendo memoria y tiempo,
> no con los 3 o 5 de una prueba. El 27-dic-2026 este correo cruzaba todos con todos y armaba un `Intl.DateTimeFormat` por
> cruce: gastó 1,8 GB y botó el servidor de la tienda (y con él los pagos) unos 2 minutos.

Las reseñas de la tienda salen **en otro orden en cada visita** (pedido del dueño del 30-dic-2026: «que las reseñas queden
aleatorias cada vez que alguien entre»; `barajarResenas` en `index.html`): las con foto o video primero y las de solo texto
con «Ver más reseñas», cada grupo barajado aparte, al armarse la página (están más abajo: no se mueve nada en pantalla). Las
del panel entran en un lugar al azar de su grupo. El panel ya no las ordena: el orden que guardaba (`/admin/resenas/orden`) no
se usa. **El video va siempre primero** (el dueño, 2-ene-2027: «el video siempre déjalo primero»), y lo que va después lo
decide la prueba **resenas** de «La tienda aprende» (tr1; «testea cómo quedan mejor las reseñas, en qué orden»): a = al azar,
como estaba; b = primero las que cuentan que llegó bien y cómo los atendieron; c = primero una de cada color (gris, rosada y
negra). Qué reseña va en cada una está en `ORDEN_RESENAS` (`index.html`) y lo pone `ordenarResenas`, también cuando llegan las
del panel. Entra quien llega a ver las reseñas; el paso es abrir la compra. Mírala con `/?tienda=resenas:b`.

## Fotos de la web, todas a la vez: «De la pega a la Patagonia»

Pedido del dueño del 31-dic-2026 («un sistema para que pueda ponerlas todas a la vez»). Sección de la tienda justo debajo de
las reseñas (`#llevala` y `pintarLlevala` en `index.html`), que no existe para nadie hasta que él publica fotos en el panel:
Reseñas → «📸 Fotos en la web · todas a la vez» (`gl…` en `admin.html`, `services/galeria.js`). Ahí marca las que ya vienen
listas (`services/datos/galeria-lista.json`, archivos en `img/llevala/`, 800 × 1000) o elige varias del celular, les cambia
título y texto y las publica con un botón. **No las publiques tú: las publica él.**
**Una foto de IA nunca va como reseña**: ni con nombre, ni con Instagram, ni con una opinión inventada. Las reseñas son solo
de compradores reales. En esta sección van con un título y una frase cierta de la banda, y la página dice que son de IA (una
nota al pie si todas lo son; si hay de las dos, una etiqueta en cada una). Los paisajes tienen que parecer de Chile. Para
sumar fotos listas, agrégalas a `galeria-lista.json` con `ia: true`; con `aviso` parten sin marcar y se ve por qué.

## Correos a todos: «¿Qué te faltó?» y la reseña a compradores antiguos

Pedido del dueño del 30-dic-2026 («sacarle más provecho a los correos enviando a todos los correos que tenemos almacenados sin
contar a los que nos hayan comprado»; aprobó la propuesta con «arma los dos»). Tarjeta «📣 Correos a todos» en Ruleta del
panel, bajo el rescate: con cada uno, «Ver el correo», «Mandarme una prueba» (llega solo al dueño) y «Enviar». **Nada sale
hasta que el dueño aprieta «Enviar»**: no lo aprietes tú ni lo actives por otro lado. La única excepción la pidió él: la
reseña a compradores antiguos partió el 30-dic-2026 («enviale a la mayoría de compradores el correo»), iniciada por el
servidor al publicarse (`iniciarAntiguos(true)`: solo hasta el 31-dic-2026 y solo si no había partido; una pausa suya se
respeta). «¿Qué te faltó?» sigue esperando su «Enviar». Se puede pausar; lo que salió no se deshace. Cómo van, solo cuentas: `curl -sS https://deusbrand.cl/admin/metricas/correos-todos`; la IA DEUS los lee con
`correos_a_todos` (ahí sí van las líneas que escribieron, sin correos). Cuando esa ruta muestre su `inicio`, agrega en
`cambios.json` una entrada «correos» con esa fecha (la IA cruza el día con los números; antes de «Enviar» no cambió nada).
- **«¿Qué te faltó?»** (`services/que-falto.js`, asunto «🤔 ¿Qué te faltó? Te regalamos 10% OFF»): una pregunta con seis
  respuestas de un toque (el precio, no sé si me sirve, el envío, no confío todavía, la compro más adelante, otra cosa). A los
  mismos del 11:11 (`promo.audiencia`: dejó su correo en la ruleta o en un pago y no compró), sin bajas, sin quien está
  pagando, sin el dueño ni los correos de respaldo. Quien dejó su correo hace menos de **4 días** o tiene un premio vigente
  espera: le están llegando su premio, los recordatorios y el rescate (termina al tercer día). La lista queda fija al apretar
  «Enviar». Sale de 9:00 a 22:00, de a 20 cada 10 minutos, hasta 500 al día mientras no hayan salido 500 y después 1.000, los
  más nuevos primero, con el freno de Gmail. Cada correo lleva un número al azar de esa persona (nunca su correo) y la
  respuesta va después del «#» de `opinion.html`, que la manda por `POST /ruleta/opinion`: así un revisor de enlaces no
  responde por nadie. Al responder, su 10% por 48 h, solo con su correo (`ruleta.generar('p10', { campana: 'que-falto' })`,
  una sola vez aunque cambie la respuesta). Lo que dice la página a cada respuesta son solo promesas reales de la tienda. No
  habla del sorteo: la pregunta es una sola.
- **Reseña a compradores antiguos** (`elegirAntiguos` en `services/pedir-resena.js`): una vuelta, una vez por persona, a
  quien compró una banda en la web y nunca recibió el correo de reseñas, de todas las pasarelas (los tickets de `metrics.js`,
  `comprasConCorreo`), si su última compra fue hace al menos 12 días. De a 12 cada 30 minutos, hasta 150 al día, con su propio
  tope (no le quita al correo de siempre). Dice «Ya llevas un tiempo». Lo guardado no lleva correos: cada fila anota una
  huella (`h`), con la que el correo de siempre tampoco le escribe de nuevo.

## Para comprar basta un teléfono o un correo

Pedido del dueño del 26-dic-2026: «permite que pase la compra igual; con que tenga el número puedo pedirle los
datos después; quiero absorber más ventas», y después «unos nombre y teléfono, otros nombre y correo». Lo único que
frena un pago es no tener cómo contactarlo: un teléfono de 8 dígitos o más, o un correo bien escrito. En la página, el
que pide su versión del checkout (`contactoListo`); en el servidor, cualquiera de los dos. **No vuelvas a exigir más que
eso antes de pagar** (el nombre se pide en todas, pero si lo dejan vacío la compra pasa igual).
La región y la comuna se escriben o se eligen (el dueño, 29-dic-2026: «dar la opción de poder escribir en comuna o región sin
seleccionar»): al escribir salen hasta 4 sugerencias y la flecha abre la lista completa. `services/lugar.js` las deja con su
nombre oficial en el servidor («rm», «viña», «pto montt»), pone la región si basta la comuna y no adivina las que pueden ser
varias; lo que no reconoce pasa tal cual. La casilla es `deusLugar`, con el MISMO texto en `index.html` y `datos.js`
(`test/lugar.test.js`). Las sugerencias se cierran al salir y no llevan scroll propio: las de antes quedaban abiertas y tapaban
el formulario (4-dic-2026).
Lo que falte se pide después (`services/datos-envio.js`, `routes/datos.js`): en la página de pago exitoso
(`datos.js`, que también usan `pending.html` y el link `datos.html#p=…&d=…`), en el correo del cliente si dejó
uno, y el dueño con el WhatsApp (o el correo, si no dejó teléfono) ya escrito de su correo «⚠️ FALTAN DATOS DE
ENVÍO» o de «📱 Pagaron y faltan datos» en Pedidos del panel. Si solo falta el teléfono, el botón de Starken va igual.
Cuando los llena, al dueño le llega «📦 Llegaron sus datos» con el botón de
Starken. Cada pedido incompleto lleva una clave al azar: con ella se completan los datos de ESE pedido, y nunca
devuelve los que ya hay. Flow no abre un pago sin correo: si el cliente no dejó uno (o lo escribió mal) va uno de
la tienda (`RESPALDOS` en `services/correo.js`), que nunca cuenta como correo del cliente (`delCliente`). La
compra completa, con pasarelas y correos falsos, se prueba en `test/compra-solo-telefono.test.js`.

## Píxel de Meta: cada evento sale del navegador Y del servidor

Pedido del dueño del 23-dic-2026 («que el píxel aprenda al 100»). `ViewContent`
(3 s en la página con el precio a la vista, uno por color), `AddToCart`,
`InitiateCheckout` y el `Lead` de la ruleta salen del píxel y también del
servidor (`POST /track/meta` y `/ruleta/girar`, ver `services/meta-capi.js`) con
el MISMO `event_id` (`vc-`, `atc-`, `ic-`, `lead-<código>`): Meta cuenta uno. La
compra (`Purchase`, solo desde el servidor) lleva `contents` con el color y la
cantidad, y `order_id`. La persona: `external_id` = RUT cifrado + `deus-vid` (+ el
del navegador de Instagram si siguió en Safari), teléfono con el 56 y comuna y
región con tilde y ñ, como las normaliza Meta. Si cambias un evento, cambialo en
los dos lados con el mismo id (lo revisa `test/meta-pixel.test.js`). Nunca se
manda un correo o teléfono sin cifrar desde el navegador.

## Diseño del panel: mirá cómo lo usa el dueño ANTES de tocar admin.html

El dueño pidió (4-dic-2026) que la IA DEUS estudie sus clics y su scroll en el
celular y en el PC, le recomiende cómo reestructurar el panel y **te mande esa
información a vos** para optimizar el diseño. El panel mide, por aparato y sin
datos de clientes, qué secciones usa y su mapa de clics y scroll; la IA deja
pedidos de diseño concretos. Antes de cambiar el diseño de `admin.html`, leelo
(solo lectura, misma clave de métricas):

```bash
curl -sS https://deusbrand.cl/admin/metricas/panel
```

- `uso.movil` / `uso.pc`: `secciones` (saltos, aperturas, clics, minutos) y
  `mapa`: controles que más toca (sección>función del botón), zona de la
  pantalla donde toca, pantallas que baja, vueltas buscando algo, hasta dónde
  llega, segundos hasta el primer clic, secciones que pasa de largo, a cuáles
  llega bajando, de cuál pasa a cuál, clics que no hacen nada y clics
  repetidos de frustración. Con menos de 3 sesiones en un aparato es poco dato.
- `pedidosDeLaIA.pendientes`: lo que la IA pide cambiar, con el dato que lo
  respalda. Al hacer uno, la entrada de `cambios.json` dice qué pedido de la
  IA resolvió (por su título) para que la IA lo cierre.

## Tienda: mirá lo que pide la IA ANTES de tocar index.html

El dueño pidió (6-dic-2026) que la IA DEUS lo ayude a vender más con cambios en
la web, para un negocio rentable a mediano plazo y sostenible: estudia qué le
gusta al visitante (`queLlevaAComprar`, `actividadWeb`, embudo, ruleta, color)
y las tendencias del nicho, y deja pedidos concretos con el dato que los
respalda y qué número deberían mover. Antes de cambiar la tienda, el checkout,
la ruleta, los correos o los envíos, leelos (misma clave de métricas):

```bash
curl -sS https://deusbrand.cl/admin/metricas/pedidos-web
```

Proponéselos al dueño antes de hacerlos. Al hacer uno, la entrada de
`cambios.json` dice qué pedido de la IA resolvió (por su título) para que la IA
lo cierre. La IA también mira las imágenes de las tandas (`ver_imagenes`) y le
encarga imágenes a la tarea de ideas (`pedidosDeImagenes` en
`/admin/metricas/ideas-anuncios`, que la tanda hace primero).

Qué mensajes de la IA DEUS califica mejor el dueño (estrellas por tipo y por
modelo, solo cuentas; antes de cambiar el modelo de la IA DEUS mirá esto: el
6-dic-2026 se probó Haiku en los vistazos y se volvió atrás porque esos
mensajes son los mejor calificados; `ASISTENTE_MODELO_EVENTOS`): `curl -sS https://deusbrand.cl/admin/metricas/ia-deus`.

La seguridad (lo que vigila el servidor, sin IPs) se lee igual:
`curl -sS https://deusbrand.cl/admin/metricas/seguridad`.

Por qué se cae cada pago (pedido #219 de la IA, 6-dic-2026: medio, navegador
de Instagram/Facebook/TikTok, aparato, cómo terminó y el motivo de Flow o
Mercado Pago, ver `services/motivos-pago.js`) y cuántos dejaron su correo en
el checkout, solo cuentas: `curl -sS "https://deusbrand.cl/admin/metricas/pagos?dias=7"`.
El rescate al volver sin pagar (`/?pago=no`, «Abrir en Safari/Chrome» con
`/?seguir=<id>`) vive en `index.html` (`revisarVueltaPago`).

Los N° de seguimiento de Starken (leídos de las etiquetas que manda el script
`automatizacion/gmail-etiquetas-starken.gs`, ver `services/etiquetas-starken.js`)
se revisan igual, solo cantidades: `curl -sS https://deusbrand.cl/admin/metricas/envios`
(tandas leídas, en espera, último error y cuántos pedidos pagados ya tienen su N°).

Las ideas de anuncios con imágenes de Higgsfield (`services/ideas-anuncios.js`,
pedido del dueño del 5-dic-2026: ideas + imágenes, tope de 1.000 créditos de
Higgsfield por semana, 3 tandas al día; desde el 6-dic también 1 video al día) las hace una tarea
programada de Claude con los conectores de Meta Ads y Higgsfield. Antes de
generar lee cuánto queda del tope y qué ideas ya dio:
`curl -sS https://deusbrand.cl/admin/metricas/ideas-anuncios`; los anuncios con
gasto, sus números y la imagen de cada uno (desde aquí no se llega a las
imágenes de Meta, las trae el servidor):
`curl -sS https://deusbrand.cl/admin/metricas/creativos` y su `imagen` (trae también `correos`, `costoPorCorreo` y
`visitas`: cuántos correos de la ruleta le anota Meta a cada anuncio; en el panel, «📩 Qué anuncio junta más correos»); al final manda la
tanda con `POST https://deusbrand.cl/admin/ideas-anuncios` (misma clave de
métricas: es la única ruta con esa clave que escribe, y solo agrega ideas o el
video del día).
Salen en el panel («🎨 Ideas de anuncios») y la IA DEUS las lee con
`ideas_anuncios`. El dueño califica cada imagen estilo Tinder, en el panel y
en el chat de la IA (6-dic-2026): → le gusta, ← no, y estrellas según cómo
quedó puesta la banda en la muñeca (5 perfecta, 4 bien puesta pero le falta
algo, 1 a 3 mal puesta). La tarea las recibe en `calificaciones` de esa misma
ruta de métricas, con `comoUsarlas` (las instrucciones van ahí porque el prompt
de la tarea solo se puede cambiar desde la sesión despachador, y el dueño
prefirió no recrearla: lo nuevo para la tarea va en `pedidosNuevosDelDueno`).
También mira toda la biblioteca de fotos de la cuenta de Meta, de campañas
activas y pasadas, con lo que vendió cada una:
`curl -sS https://deusbrand.cl/admin/metricas/imagenes-meta` (las que más
vendieron y 8 distintas del resto en cada tanda; la imagen en su `imagen`).
Desde el 6-dic-2026 la tanda también pone textos cortos y llamativos en al
menos 2 imágenes, con letra estilo Eurostile Bold Extended (`textoEnImagen` y
`tipografia` en cada idea), anota las letras de las fotos de Meta que más
vendieron (`tipografias`) y, si hay una tendencia nueva clara que esté
subiendo esa semana, hace como mucho 1 idea con ella (el estilo GTA 6 fue solo
un ejemplo del dueño y ya pasó: lo que importa es lo que viene), tomando solo
la vibra y nunca logos ni marcas ajenas. El dueño califica aparte, con
estrellas, cómo quedó el texto de cada imagen (`texto` en la calificación). Desde el 6-dic-2026 la IA DEUS ya NO tiene las herramientas de imágenes
(`ASISTENTE_IMAGENES=si` las vuelve a prender): el dueño pide imágenes en el panel
con «🖼 Pedir imágenes» (`POST /admin/ideas-anuncios/pedir-imagenes`, clave del
panel) y la tanda (por su plan) las hace primero. Con ese interruptor prendido, la IA DEUS ve esas
fotos de Meta con `ver_imagenes` (`meta_mas_vendieron` / `meta_otras`, el
servidor las baja en base64) y cada martes revisa competencia y productos
nuevos del nicho. Nunca crea, cambia ni publica anuncios en Meta. La tarea
programada se llama «Ideas de anuncios DEUS» (14:40 de Chile, 1 vez al día desde el
6-dic-2026 para ahorrar).
Las tareas programadas que se crean desde aquí no llevan conectores (esta
organización no lo permite), así que la tarea despierta a una sesión
«despachador» («Ideas de anuncios DEUS — despachador», etiqueta
`ideas-anuncios`), que en cada disparo archiva las tandas viejas y crea una
sesión nueva con `create_session`. Las sesiones creadas así sí reciben el
conector de Higgsfield, a veces con un código en vez de «DEUS»
(`mcp__70d20743-…__generate_image_batch`): se buscan con ToolSearch por el
nombre corto. Si llegan ideas sin imágenes, revisá el despachador y la última
sesión «Ideas de anuncios — tanda» con `list_sessions` y `list_events`.

Video del día y carruseles (pedido del dueño del 6-dic-2026: «1 al día con un
conjunto de imágenes que seleccione de las que me haga», números dorados sin
abusar y carruseles). Otra tarea programada, «Video del día DEUS» (16:50 de
Chile, con su propio despachador «Video del día DEUS — despachador»,
etiqueta `video-del-dia`), lee
`curl -sS https://deusbrand.cl/admin/metricas/video-del-dia`: si toca hoy
(`tocaHoy`: 1 al día, 2 si el dueño pidió uno, y nada si quedan menos de 100
créditos), las imágenes bien calificadas que no salieron en otro video, los
videos pedidos y `comoHacerlo` (sus instrucciones viven ahí, no en el prompt
guardado). Hace 10 s en 9:16 con Seedance 2.5 (unos 70 créditos, del mismo tope),
le monta los textos con `automatizacion/video-textos.js` (palabra por palabra,
letra Michroma en negrita, cifras en dorado #D4AF37 y el precio al final; el
servidor lo entrega en `/admin/metricas/video-del-dia/video-textos.js`), lo
sube a Higgsfield (`media_upload` → PUT → `media_confirm`, que da un link
público) y lo manda con el mismo POST como `{video: {...}}`. El dueño lo ve,
lo descarga y le pone 👍/👎 en el panel, y pide uno con «🎬 Pedir video» en
una idea (`POST /admin/ideas-anuncios/pedir-video`, clave del panel); la IA
DEUS con `pedir_imagenes` tipo `video` y lo mira con `ver_imagenes` (`videos`,
un mosaico de 6 cuadros). Del video de referencia del dueño (un aromatizante)
se toma solo el formato. Una vez al día la tanda de imágenes hace un carrusel
de 3 láminas (`carrusel: true`, cada imagen con su `textoEnImagen`), y prueba
los escenarios creativos que mandó el dueño (ciudad de noche estilo Miami,
concierto, casino «mejora tu suerte y tu salud» sin que parezca apuestas, la
banda girando en cámara lenta), siempre sin logos ni marcas ajenas.

Los correos (por qué un aviso de venta no llegó) se leen igual:
`curl -sS https://deusbrand.cl/admin/metricas/correos`. Trae `diagnostico` en
palabras, si cada correo de venta llegó (`entrega`: en Resend «sent» NO es
«delivered»: Gmail todavía no lo acepta), los registros DKIM/SPF que pide
Resend y si de verdad están en el DNS (`enDns`), `panorama` (los últimos 100
correos por estado y por proveedor: Gmail, Microsoft...), la cola de reintentos
y la prueba al dueño. Sin correos de clientes. Si se configura
`MAIL_FROM_MARKETING` (un subdominio verificado aparte en Resend), la ruleta y
las promos salen desde ahí y su reputación no arrastra a los avisos de venta.
`frenoGmail`: mientras Gmail retenga la mitad o más de los correos, el
marketing masivo a Gmail (recordatorios, rescate, carrito abandonado) espera
solo, y el premio de un giro nuevo de la ruleta a Gmail no se manda: el código
queda en la pantalla, que pide guardarlo (`correoEnPausa`, suma a `frenados`).
Cuando Gmail vuelve a entregar, se reanuda de a poco: como mucho 50
correos masivos a Gmail por hora los dos primeros días (`vuelveDeAPoco`,
`rampa`; el dueño eligió 25 el 5-dic-2026 y esa tarde lo subió a 50) y desde el tercero sin tope
(`FRENO_GMAIL=0` apaga todo esto). Si se estancan, el vigía de correos
(`services/vigia-correos.js`) le avisa al dueño por la IA DEUS. La ruleta además
pregunta «¿Quisiste decir …@gmail.com?» si el dominio parece mal escrito; el checkout también, pero solo cuando la persona lleva
un segundo sin escribir. Nunca a un correo que existe (`CORREO_REAL`: yahoo.es, hotmail.fr…): el dueño lo vio bajo un
yahoo.es y dijo que está de más (29-dic-2026).
Si el Gmail de respaldo conecta (`gmailSmtpDesdeServidor.ok`), los avisos al
dueño salen por su propio Gmail (`AVISOS_POR_GMAIL=0` lo apaga).
