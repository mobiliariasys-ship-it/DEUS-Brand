'use strict';
// La web razona su propia coherencia (pedido del dueño, 1-ene-2027: «que la web esté en constante razonamiento de coherencia»).
//
// Una sola lista de verdades, que sale del mismo código que cobra (precio.js), sortea (ruleta.js) y reparte las pruebas
// (ruleta-pruebas.js), y un revisor que lee lo que ve la gente (la tienda, las páginas de pago, las bases, los correos y el
// chat), el panel y las pruebas, y dice qué no calza, dónde está y qué debería decir. Corre dos veces:
//  - antes de publicar: test/coherencia.test.js no deja pasar una contradicción;
//  - todo el tiempo en el servidor, porque hay verdades que cambian solas sin que nadie publique nada: el mes del sorteo, una
//    prueba que se decide, lo que de verdad demoran los envíos. Sale en la tarjeta «🧠 El sistema aprende en conjunto», en la
//    IA DEUS (`coherencia`) y en /admin/metricas/coherencia.
//
// Para cambiar algo que se dice en varias partes (un precio, el plazo de envío, el premio del sorteo), se cambia acá en VERDADES
// o en el servicio de donde sale, se corre el test y él dice cada lugar que quedó atrás. Una regla nueva va en REGLAS.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const precio_ = require('./precio');
const ruleta_ = require('./ruleta');
const P = require('./ruleta-pruebas');

const RAIZ = path.join(__dirname, '..');

// ── Lo que es verdad ──
// Lo que no sale de otro servicio vive acá. Cada una: quién lo decidió y cuándo.
const PROMESAS = {
  // «1-2 días» (el dueño, 30-dic-2026: «en la parte de finalizar compra pone 1-2 días»). Donde cabe, se agrega «hasta 3 en las
  // regiones más lejanas», que es lo que siempre dijo el chat. Hasta el 1-ene-2027 las políticas y dos correos decían «1 a 3».
  envio: { desde: 1, hasta: 2, regiones: 3 },
  bateria: 20,                     // días por carga
  correas: 2,                      // incluidas en la caja
  cuotas: 3,                       // sin interés, con Webpay y con Mercado Pago
  probar: 10,                      // días para probarla (19-nov-2026)
  tecnica: 60,                     // días, ante cualquier falla técnica
  legal: 6,                        // meses, garantía legal
  usuarios: 1000,                  // «+1.000 usuarios»
  giros: 1,                        // por persona (27-dic-2026: «deja solo un giro, no dos»)
};
const clp = n => '$' + Math.round(n).toLocaleString('es-CL').replace(/,/g, '.');
function verdades(ahora = Date.now()) {
  const banda = precio_.precioBanda(ahora), mes = ruleta_.mesChile(ahora);
  // La cuota se dice redondeada hacia abajo a la decena ($22.990), como en la tienda.
  const cuota = Math.floor(banda / PROMESAS.cuotas / 10) * 10;
  const montos = new Set([banda, cuota, precio_.CORREAS_PRICE, precio_.TAPONES_PRICE, precio_.UPSELL_TAPONES, banda + precio_.CORREAS_PRICE, banda + 2 * precio_.CORREAS_PRICE]
    .concat(ruleta_.PREMIOS.map(p => p.monto).filter(Boolean)));
  return { ...PROMESAS, banda, cuota, montos, mes, nombreMes: ruleta_.nombreMes(mes), ganadores: ruleta_.ganadoresDe(mes) };
}

// ── Dónde mira ──
// publico: lo ve la gente. El chat va armado (lo que de verdad lee la IA del chat) y los demás, su archivo sin comentarios.
const LUGARES = [
  { id: 'tienda', nombre: 'la tienda', publico: true, archivos: ['index.html'] },
  { id: 'pago', nombre: 'las páginas de después de pagar', publico: true, archivos: ['success.html', 'pending.html', 'failure.html', 'datos.html', 'datos.js'] },
  { id: 'bases', nombre: 'las bases del sorteo', publico: true, archivos: ['bases-sorteo.html'] },
  { id: 'otras', nombre: 'las páginas de reseñas, opinión y avisos', publico: true, archivos: ['resena.html', 'resena.js', 'opinion.html', 'opinion.js', 'wa.html', 'aviso-envio.html', '404.html'] },
  { id: 'correos', nombre: 'los correos', publico: true, archivos: ['services/email.js', 'services/correos-ganchos.js'] },
  { id: 'chat', nombre: 'el chat', publico: true, armar: v => require('./chat').construirPrompt({ precio: v.banda, stock: 1, ahora: v.ahora }) },
  { id: 'panel', nombre: 'el panel', archivos: ['admin.html'] },
  { id: 'internas', nombre: 'las páginas internas', archivos: ['sync.html', 'equipo.html'] },
];

// Comentarios fuera, sin mover las líneas (para decir dónde está cada cosa). Lo que va entre comillas no se toca.
const lineas = s => s.replace(/[^\n]+/g, '');
const sinComentariosJs = js => js.replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|(^|[\s;{}(),])\/\/[^\n]*/g, (m, comillas, antes) => comillas || (m.startsWith('/*') ? lineas(m) : antes || ''));
const TROZOS = /(<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>)/;
const sinComentarios = (t, archivo) => (/\.js$/.test(archivo) ? sinComentariosJs(t)
  : t.split(TROZOS).map(x => (x.startsWith('<!--') || x.startsWith('<style') ? lineas(x) : x.startsWith('<script') ? sinComentariosJs(x) : x)).join(''));
// Lo que se lee: sin etiquetas (un <b> no corta una frase) y con los espacios parejos. Mismo número de líneas.
const ENTIDADES = { '&nbsp;': ' ', '&amp;': '&', '&middot;': '·', '&ndash;': '–' };
// De una etiqueta queda lo que también se lee: la descripción para Google, el texto de una foto o de una casilla.
const deEtiqueta = x => [...x.matchAll(/\b(?:content|alt|title|placeholder|aria-label)="([^"]*)"/g)].map(m => ' ‖ ' + m[1]).join('') + ' ‖ ';
const leido = t => t.replace(/<\/?(?:b|strong|em|i|span|small|a|u|br)\b[^<>]*>/gi, x => (/^<(?:br|\/small|small)/i.test(x) ? ' ' : '')).replace(/<[^<>\n]{0,1200}>/g, deEtiqueta).replace(/&(?:nbsp|amp|middot|ndash);/g, x => ENTIDADES[x]).replace(/[ \t\u00a0]+/g, ' ');

function leerLugares(v, leer) {
  return LUGARES.map(l => ({ ...l, partes: l.armar ? [{ archivo: l.nombre, crudo: l.armar(v) }] : l.archivos.map(a => ({ archivo: a, crudo: sinComentarios(leer(a), a) })) }))
    .map(l => ({ ...l, partes: l.partes.map(p => ({ ...p, texto: leido(p.crudo) })) }));
}

// ── Las reglas ── Cada una devuelve lo que no calza: { lugar, archivo, linea, dice, deberia }.
const numero = s => ({ una: 1, un: 1, dos: 2, tres: 3 })[String(s).toLowerCase()] || Number(String(s).replace(/\./g, ''));
const lineaDe = (t, i) => t.slice(0, i).split('\n').length;
const recorte = (t, i, largo) => t.slice(Math.max(0, i - 28), i + largo + 28).replace(/\s+/g, ' ').replace(/ ?‖ ?/g, ' · ').trim();
// Busca `re` en cada lugar; `mal(m, texto, i)` devuelve qué debería decir, o nada si está bien.
function buscar(lugares, re, mal, solo = l => l.publico) {
  const out = [];
  for (const l of lugares) if (solo(l)) for (const p of l.partes) {
    for (const m of p.texto.matchAll(re)) {
      const deberia = mal(m, p.texto, m.index, l, p);
      if (deberia) out.push({ lugar: l.nombre, archivo: p.archivo, linea: lineaDe(p.texto, m.index), dice: recorte(p.texto, m.index, m[0].length), deberia });
    }
  }
  return out;
}
const todos = () => true;
const dias = ({ desde, hasta }) => `${desde} a ${hasta} días`;
// «2 a 3 días hábiles en regiones más lejanas» no contradice: habla de una región aparte y no pasa de lo que se promete ahí.
const lejos = (t, i, m, v) => Number(m[1]) > v.envio.desde && Number(m[2]) <= v.envio.regiones && /regi[oó]n|lejan/i.test(t.slice(Math.max(0, i - 75), i + m[0].length + 45).replace(/regi[oó]n metropolitana/gi, ''));

// Frases que ofrecen otro giro u otra oportunidad de girar.
const OFRECE_OTRO = /otra oportunidad|segunda oportunidad|giros? de regalo|regalamos (?:1|un) giro|(?:1|un) giro m[aá]s\b|otro giro|segundo giro|otro lanzamiento|(?:lanza|gira)(?:r|s)? otra vez|vuelves? a girar|gira(?:r|s)? de nuevo/gi;
// Lo que solo corre con el segundo giro prendido (OTRO_LANZAMIENTO en index.html, RULETA_OTRO en el servidor; el dueño lo apagó
// el 27-dic-2026: «deja solo un giro, no dos»): sus dos pantallas y la rama `regalo` de la del premio. Se deja en blanco sin
// mover las líneas.
const enBlanco = s => s.replace(/[^\n]/g, ' ');
function sinSegundoGiro(crudo) {
  let t = crudo;
  for (const f of ['pantallaOtroLanzamiento', 'lanzarOtraVez']) {
    const i = t.indexOf('function ' + f + '('), fin = i < 0 ? -1 : t.indexOf('\n  }\n', i);
    if (fin > i) t = t.slice(0, i) + enBlanco(t.slice(i, fin)) + t.slice(fin);
  }
  return t.replace(/\(regalo \? ((?:'(?:[^'\\\n]|\\.)*'(?:\s*\+\s*)?)+)\s*:\s*''\)/g, (m, x) => m.replace(x, enBlanco(x)));
}

const REGLAS = [
  {
    id: 'precio', nombre: 'precios', verdad: v => `${clp(v.banda)}, o ${v.cuotas} cuotas de ${clp(v.cuota)}; correas extra a ${clp(precio_.CORREAS_PRICE)}`,
    revisar: ({ v, lugares }) => buscar(lugares, /\$ ?(\d{1,3}(?:\.\d{3})+)(?!\.?\d)/g, m => (v.montos.has(numero(m[1])) ? '' : `un monto de verdad: ${clp(v.banda)}, ${clp(v.cuota)}, ${clp(precio_.CORREAS_PRICE)} o un premio de la ruleta`))
      .concat(buscar(lugares, /"price": ?"?(\d+)/g, m => (Number(m[1]) === v.banda || Number(m[1]) === precio_.CORREAS_PRICE ? '' : clp(v.banda))))
      .concat(buscar(lugares, /(\d+) cuotas sin inter[eé]s/gi, m => (Number(m[1]) === v.cuotas ? '' : `${v.cuotas} cuotas sin interés`))),
  },
  {
    id: 'envio', nombre: 'plazo de envío', verdad: v => `gratis a todo Chile, ${dias(v.envio)} (hasta ${v.envio.regiones} en las regiones más lejanas)`,
    revisar: ({ v, lugares }) => {
      const habla = /env[ií]o|llega|despach|entrega|plazo|todo chile|starken/i;
      return buscar(lugares, /(\d+) ?(?:a|-|–|y) ?(\d+) d[ií]as?/gi, (m, t, i) => (!habla.test(t.slice(Math.max(0, i - 90), i + m[0].length + 60)) || (Number(m[1]) === v.envio.desde && Number(m[2]) === v.envio.hasta) || lejos(t, i, m, v) ? '' : dias(v.envio)))
        .concat(buscar(lugares, /hasta (\d+) (?:d[ií]as? )?en las? regi/gi, m => (Number(m[1]) === v.envio.regiones ? '' : `hasta ${v.envio.regiones} en las regiones más lejanas`)))
        // Lo que le dice a Google, que es para todo Chile: hasta el plazo de las regiones.
        .concat(buscar(lugares, /"transitTime": ?\{[^}]*?"minValue": ?(\d+), ?"maxValue": ?(\d+)/g, m => (Number(m[1]) === v.envio.desde && Number(m[2]) === v.envio.regiones ? '' : `${v.envio.desde} a ${v.envio.regiones}`)));
    },
  },
  {
    id: 'garantia', nombre: 'garantía', verdad: v => `${v.probar} días para probarla, ${v.tecnica} días ante fallas técnicas y ${v.legal} meses de garantía legal`,
    revisar: ({ v, lugares }) => buscar(lugares, /(\d+) meses de garant[ií]a|garant[ií]a(?: legal)?(?: de| ·| \()? ?(\d+) meses/gi, m => (Number(m[1] || m[2]) === v.legal ? '' : `${v.legal} meses de garantía`))
      .concat(buscar(lugares, /(\d+) d[ií]as (?:para probarla|de satisfacci[oó]n)|satisfacci[oó]n(?: ·| \()? ?(\d+) d[ií]as/gi, m => (Number(m[1] || m[2]) === v.probar ? '' : `${v.probar} días para probarla`)))
      .concat(buscar(lugares, /(\d+) d[ií]as de garant[ií]a ante|garant[ií]a t[eé]cnica(?: ·| \()? ?(\d+) d[ií]as/gi, m => (Number(m[1] || m[2]) === v.tecnica ? '' : `${v.tecnica} días de garantía técnica`))),
  },
  {
    id: 'producto', nombre: 'batería, correas y usuarios', verdad: v => `${v.bateria} días de batería, ${v.correas} correas incluidas y +${v.usuarios.toLocaleString('es-CL').replace(/,/g, '.')} usuarios`,
    revisar: ({ v, lugares }) => buscar(lugares, /(\d+) d[ií]as de bater[ií]a|bater[ií]a(?:(?!llevo|—)[^.\n]){0,40}?(\d+) d[ií]as/gi, m => (Number(m[1] || m[2]) === v.bateria ? '' : `${v.bateria} días de batería`))
      .concat(buscar(lugares, /(\d+|una|dos|tres) correas? incluidas?/gi, m => (numero(m[1]) === v.correas ? '' : `${v.correas} correas incluidas`)))
      .concat(buscar(lugares, /\+ ?(\d{1,3}(?:\.\d{3})*) (?:usuarios|personas en chile|en chile)/gi, m => (numero(m[1]) === v.usuarios ? '' : '+1.000 usuarios'))),
  },
  {
    id: 'sorteo', nombre: 'sorteo del mes', verdad: v => `${v.nombreMes}: ${v.ganadores} ganadores, 1 DEUS Band para cada uno`,
    revisar: ({ v, lugares }) => {
      const bien = `${v.ganadores} ganadores, una DEUS Band para cada uno`, fuera = l => l.publico || l.id === 'panel';
      const cerca = (t, i, re) => re.test(t.slice(Math.max(0, i - 260), i + 260));
      // Lo de antes («si eres cliente, te llevas 3») solo se cuenta con su fecha, en las bases, el chat y el panel: se le cumple a
      // quien ya participaba (PROMESA_3_HASTA en services/ruleta.js).
      return buscar(lugares, /(?:te llevas|se lleva|gana hasta|participas? por hasta) (\d+)\b|\d+ bandas si eres cliente|si (?:lo |la )?gana un cliente/gi, (m, t, i) => (Number(m[1]) === 1 || cerca(t, i, /2 de enero|todavía prometía/) ? '' : bien), fuera)
        .concat(buscar(lugares, /(\d+) ganador(?:es)?\b/gi, (m, t, i) => (Number(m[1]) === v.ganadores || Number(m[1]) === 1 && cerca(t, i, /diciembre/) ? '' : bien), fuera))
        .concat(buscar(lugares, /giros? gratis/gi, () => 'es un solo giro: «Gana una DEUS Band gratis»'))
        .concat(buscar(lugares, /(\d+) giros? por persona/gi, m => (Number(m[1]) === v.giros ? '' : `${v.giros} giro por persona`)))
        .concat(buscar(lugares, /entre nuestros compradores|tickets? (?:del sorteo|autom[aá]tico)/gi, () => 'el sorteo antiguo entre compradores ya no existe', fuera))
        // Que no hace falta comprar es cierto y va en las bases; en la tienda el dueño pidió no ponerlo (1-ene-2027).
        .concat(buscar(lugares, /sin comprar tambi[eé]n|no (?:hace falta|es necesario|necesitas) comprar/gi, () => 'dejarlo solo en las bases', l => l.publico && !['bases', 'chat'].includes(l.id)));
    },
  },
  {
    // «Otra oportunidad» quedó arriba de la ruleta cuando vuelve a salir, al lado de «1 giro por persona», y lo vio el dueño
    // (2-ene-2027: «te dije que la página tenga conciencia sobre esos detalles sin coherencia»). Lo que se mira es el sentido,
    // no una palabra: nada visible ofrece otro giro u otra oportunidad. Volver a girar sí es verdad cuando el premio venció.
    id: 'giro', nombre: 'un solo giro', verdad: v => `${v.giros} giro por persona; se vuelve a girar solo cuando el premio venció`,
    revisar: ({ lugares }) => {
      const t = lugares.find(l => l.id === 'tienda').partes[0];
      const prendido = /\bvar OTRO_LANZAMIENTO = true\b/.test(t.crudo), servidor = process.env.RULETA_OTRO === 'si';
      // Con el segundo giro apagado, lo que solo corre con él prendido no lo ve nadie: no cuenta.
      const vivos = prendido ? lugares : lugares.map(l => (l.id !== 'tienda' ? l : { ...l, partes: l.partes.map(p => (p === t ? { ...p, texto: leido(sinSegundoGiro(p.crudo)) } : p)) }));
      const out = buscar(vivos, OFRECE_OTRO, (m, x, i) => (/^(?:vuelves? a girar|gira(?:r|s)? de nuevo)$/i.test(m[0]) && /venci/i.test(x.slice(Math.max(0, i - 160), i + 160))
        ? '' : prendido && servidor ? '' : 'un solo giro por persona: nada ofrece otro giro (se vuelve a girar solo cuando el premio venció)'));
      if (prendido && !servidor && !out.length) out.push({ lugar: 'la ruleta', archivo: t.archivo, linea: lineaDe(t.crudo, t.crudo.indexOf('var OTRO_LANZAMIENTO')), dice: 'la página ofrece un segundo giro (OTRO_LANZAMIENTO)', deberia: 'el servidor lo rechaza: prender RULETA_OTRO=si o apagarlo en la página' });
      return out;
    },
  },
  {
    id: 'premios', nombre: 'premios de la ruleta', verdad: () => ruleta_.PREMIOS.map(p => p.etiqueta).join(', '),
    revisar: ({ lugares }) => {
      // Los gajos que dibuja la página son los premios que sortea el servidor: mismo id, mismo monto o porcentaje.
      const t = lugares.find(l => l.id === 'tienda').partes[0], i = t.crudo.indexOf('var GAJOS = ['), fin = t.crudo.indexOf('];', i), out = [];
      const gajos = i < 0 ? [] : [...t.crudo.slice(i, fin).matchAll(/\{[^{}]*?id: ?'(\w+)'[^{}]*\}/g)].map(m => ({ id: m[1], dice: m[0] }));
      const mal = (dice, deberia) => out.push({ lugar: 'la ruleta', archivo: t.archivo, linea: lineaDe(t.crudo, Math.max(0, i)), dice, deberia });
      for (const p of ruleta_.PREMIOS) {
        const g = gajos.find(x => x.id === p.id), va = p.monto ? clp(p.monto) : p.pct ? p.pct + '%' : '';
        if (!g) mal(`no dibuja «${p.etiqueta}»`, 'mostrar todos los premios que se sortean');
        else if (va && !g.dice.includes(va)) mal(g.dice.slice(0, 60), va);
      }
      for (const g of gajos) if (!ruleta_.PREMIOS.some(p => p.id === g.id)) mal(`dibuja «${g.id}»`, 'un premio que el servidor sortee');
      return out;
    },
  },
  {
    id: 'pruebas', nombre: 'pruebas', verdad: () => 'la página y el servidor corren las mismas, y la que ganó queda puesta',
    revisar: ({ lugares, ganadores }) => {
      const t = lugares.find(l => l.id === 'tienda').partes[0], out = [];
      const mal = (clave, dice, deberia, mejora) => out.push({ lugar: 'las pruebas', archivo: t.archivo, linea: lineaDe(t.crudo, Math.max(0, t.crudo.indexOf(clave + ': { p:'))), dice, deberia, ...(mejora ? { mejora: true } : {}) });
      const enPagina = {};
      for (const nombre of ['PRUEBAS_RL', 'PRUEBAS_T']) {
        const m = new RegExp('var ' + nombre + ' = (\\{.*\\});').exec(t.crudo);
        try { Object.assign(enPagina, vm.runInNewContext('(' + m[1] + ')', {}, { timeout: 200 })); } catch (e) { mal(nombre, 'no encuentro ' + nombre, 'las pruebas de la página'); }
      }
      for (const [k, d] of Object.entries(P.PRUEBAS)) {
        if (d.familia === 'correos') { continue; }
        const x = enPagina[k], g = ganadores[k] || null, nom = `«${d.nombre}»`, letra = s => String(s).toUpperCase();
        if (!x) { mal(k, `${nom} no está en la página`, 'estar en los dos lados'); continue; }
        if (x.p !== d.prefijo || String(x.v) !== String(Object.keys(d.versiones))) mal(k, `${nom} tiene otras versiones en la página`, 'las mismas que en el servidor');
        // La que se decide sola ya la ven todos; falta escribirla en la página (`g`) para quien tiene señal lenta. No es algo que
        // el dueño tenga que ver: queda en /admin/metricas/coherencia para la próxima vez que se publique.
        if (g && !x.g) mal(k, `${nom} ya se decidió: ganó la ${letra(g)}`, `g: '${g}' en la página`, true);
        else if (x.g && x.g !== g) mal(k, `la página deja fija la ${letra(x.g)} de ${nom}`, g ? `la ${letra(g)}, que es la que ganó` : 'seguir repartiendo: esa prueba está corriendo');
      }
      for (const k of Object.keys(enPagina)) if (!P.PRUEBAS[k]) mal(k, `la página reparte «${k}», que el servidor no conoce`, 'sacarla o agregarla al servidor');
      return out;
    },
  },
  {
    id: 'idioma', nombre: 'español de Chile', verdad: () => 'tú, no vos',
    // «Girá», «Elegí»: el dueño los encontró en la tienda el 27-dic-2026.
    revisar: ({ lugares }) => buscar(lugares, VOSEO, m => 'en chileno: ' + aChileno(m[0]), todos),
  },
  {
    id: 'enlaces', nombre: 'fotos y enlaces', verdad: () => 'todos existen',
    revisar: ({ lugares, existe }) => {
      const out = [], vistos = new Set();
      for (const l of lugares) if (!l.armar) for (const p of l.partes) if (/\.html$/.test(p.archivo) || /\.js$/.test(p.archivo) && !/^services/.test(p.archivo)) {
        for (const m of p.crudo.matchAll(/(?:src|href|poster|data-src)="(\/?[\w./-]+\.(?:webp|png|jpe?g|svg|mp4|webm|html|js|css|woff2?|ico|webmanifest))(?:[?#][^"]*)?"|["'(](\/?(?:img|fonts)\/[\w./-]+\.(?:webp|png|jpe?g|svg|mp4|webm|woff2?))/g)) {
          const a = (m[1] || m[2]).replace(/^\//, ''), k = p.archivo + a;
          if (vistos.has(k)) continue; vistos.add(k);
          if (!existe(a)) out.push({ lugar: l.nombre, archivo: p.archivo, linea: lineaDe(p.crudo, m.index), dice: a, deberia: 'un archivo que exista: así sale una foto rota o una página 404' });
        }
      }
      return out;
    },
  },
];
// «Girá», «elegí», «revisala», «tenés»: imperativos y verbos de vos. Sin las formas que también son de tú («dame», «dime») ni
// los futuros («llegará»), que terminan igual que «mirá»: por eso los que llevan r van uno por uno.
const AR = 'agreg|toc|complet|lleg|us|baj|guard|prob|revis|dej|cambi|pag|busc|carg|prend|apag|apret|sac|mand|marc|avis|cont|pas|llev|calific|descarg|copi|actualiz|conect|gir|mir|entr|compr|esper|prepar|cerr';
const VOSEO = new RegExp([
  '(?:gir|mir|entr|compr|esper|prepar|cerr)á', '(?!(?:est|ac|all|ojal|quiz|mam|pap|sof|panam|canad|bogot|tarapac|combarbal)á)\\p{L}{2,}[^\\Wraeiouáéíóú]á',
  '(?:eleg|escrib|segu|ped|sub|abr|dec)í(?=[ .,:;!?]+(?:[a-zñ«¿\\d]|$))', '(?:pon|respond|hac|volv|tra|met|le|corr|vend|mov)é',
  `(?:(?:${AR})a(?:l[oa]s?|les?|me|te)|(?:pon|hac|tra|volv)e(?:l[oa]s?|les?|me|te)|(?:dec|escrib|ped|eleg|abr|sub)i(?:l[oa]s?|les?|me|te))(?!['"])`,
  '(?:ten|pod|quer|sab|pon|hac|mov)és', '(?:us|mir|compr|llev|necesit|busc|entren)ás', '(?:dec|dorm|sent|viv)ís', 'sos', 'vos', 'fijate', 'andá', 'vení',
].map(x => `(?<![\\p{L}«])(?:${x})(?![\\p{L}])`).join('|'), 'giu');
const RAROS = { 'tenés': 'tienes', 'podés': 'puedes', 'querés': 'quieres', 'sabés': 'sabes', sos: 'eres', vos: 'tú', 'ponés': 'pones', 'hacés': 'haces', 'movés': 'mueves', 'decís': 'dices', fijate: 'fíjate', 'andá': 'anda', 'vení': 'ven', 'poné': 'pon', 'elegí': 'elige', 'probá': 'prueba', 'seguí': 'sigue', 'pedí': 'pide', 'decí': 'di', 'hacé': 'haz', 'cerrá': 'cierra', 'apretá': 'aprieta', 'volvé': 'vuelve', 'contá': 'cuenta', decilo: 'dilo', decile: 'dile', ponelo: 'ponlo', hacelo: 'hazlo' };
const aChileno = s => RAROS[s.toLowerCase()] || s.toLowerCase().replace(/á$/, 'a').replace(/é$/, 'e').replace(/í$/, 'e');

// ── Lo que dicen los datos ── Solo en el servidor: lo prometido contra lo que pasa de verdad.
const MIN_ENTREGAS = 30;  // con menos no dice nada
const CUMPLE = 0.8;
function revisarPlazo(v, demora) {
  const t = demora && demora.todos;
  if (!t || t.entregas < MIN_ENTREGAS) return { problemas: [], dato: t && t.entregas ? `Van ${t.entregas} entregas medidas: con ${MIN_ENTREGAS} comparo el plazo prometido con el real.` : null };
  const d = { santiago: demora.santiago, regiones: demora.regiones }, aTiempo = x => x['en' + v.envio.hasta] || 0;
  const dato = `De ${t.entregas} envíos medidos, ${aTiempo(t)} llegaron en ${v.envio.hasta} días hábiles o menos (Santiago, ${aTiempo(d.santiago)} de ${d.santiago.entregas}; regiones, ${aTiempo(d.regiones)} de ${d.regiones.entregas}).`;
  return { dato, problemas: aTiempo(t) / t.entregas >= CUMPLE ? [] : [{ lugar: 'los envíos', archivo: null, linea: null, dice: `la tienda promete ${dias(v.envio)} y llegaron a tiempo ${aTiempo(t)} de ${t.entregas}`, deberia: 'prometer lo que de verdad demora' }] };
}

// Los archivos no cambian hasta que se publica de nuevo: lo que sale de leerlos se guarda y se vuelve a mirar solo si cambió
// una verdad (el mes del sorteo, el precio, una prueba que se decidió). Así revisar a cada rato no le cuesta nada a la tienda.
let guardado = { clave: null, reglas: null, lugares: null };
/**
 * @param {object} o  { ahora, ganadores: { prueba: versión que ganó }, demora: llegada-starken.demoraReal(filas), raiz, leer, existe }
 *                    (leer y existe, para probarlo con textos inventados)
 * @returns {{ ok, texto, revisado, reglas: [{ nombre, verdad, ok, problemas }], problemas, mejoras, dato }}
 */
function revisar({ ahora = Date.now(), ganadores = null, demora = null, raiz = RAIZ, leer = null, existe = null } = {}) {
  const v = { ...verdades(ahora), ahora };
  // Sin la base (al probar antes de publicar): las que eligió el dueño y las que se decidieron solas y ya se anotaron.
  const gana = ganadores || Object.fromEntries(Object.entries(P.PRUEBAS).filter(([, d]) => d.elegida || d.decidida).map(([k, d]) => [k, (d.elegida || d.decidida).version]));
  const clave = JSON.stringify([raiz, v.mes, v.banda, gana]), sirve = !leer && !existe;
  if (!sirve || guardado.clave !== clave) {
    const lugares = leerLugares(v, leer || (a => fs.readFileSync(path.join(raiz, a), 'utf8')));
    const ctx = { v, lugares, ganadores: gana, existe: existe || (a => fs.existsSync(path.join(raiz, decodeURIComponent(a)))) };
    const nuevo = { clave, lugares: lugares.map(l => l.nombre), reglas: REGLAS.map(r => {
      let problemas;
      try { problemas = r.revisar(ctx); } catch (e) { problemas = [{ lugar: 'el revisor', archivo: 'services/coherencia.js', linea: null, dice: `no pude revisar ${r.nombre}: ${e.message}`, deberia: 'poder leerlo' }]; }
      return { id: r.id, nombre: r.nombre, verdad: r.verdad(v), ok: !problemas.length, problemas };
    }) };
    if (!sirve) return armar(nuevo, v, ahora, demora);
    guardado = nuevo;
  }
  return armar(guardado, v, ahora, demora);
}
function armar(base, v, ahora, demora) {
  const reglas = base.reglas.slice();
  const plazo = revisarPlazo(v, demora);
  if (plazo.problemas.length) reglas.push({ id: 'plazo-real', nombre: 'plazo prometido y real', verdad: dias(v.envio), ok: false, problemas: plazo.problemas });
  const cosas = reglas.flatMap(r => r.problemas.map(p => ({ regla: r.nombre, ...p }))), problemas = cosas.filter(p => !p.mejora);
  const junta = l => l.slice(0, -1).join(', ') + ' y ' + l[l.length - 1];
  return {
    ok: !problemas.length, revisado: new Date(ahora).toISOString(), reglas: reglas.map(r => ({ ...r, ok: r.problemas.every(p => p.mejora) })), problemas, mejoras: cosas.filter(p => p.mejora), dato: plazo.dato,
    texto: problemas.length
      ? (problemas.length === 1 ? 'Una cosa no calza.' : `${problemas.length} cosas no calzan.`)
      : `Todo calza: ${junta(base.lugares)} dicen lo mismo.`,
  };
}

module.exports = { revisar, verdades, PROMESAS, LUGARES, REGLAS, sinComentarios, leido, revisarPlazo, sinSegundoGiro };
