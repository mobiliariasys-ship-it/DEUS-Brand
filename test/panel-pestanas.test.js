'use strict';
// Panel en pestañas (opción 2 de 4 de la reestructuración, elegida por el
// dueño el 13-dic-2026: «Y hace la opcion 2 del dachborad»). «Pestañas abajo,
// como una app»: Hoy, Utilidad, Ruleta, IA DEUS y Más. En 14 días usaba 4 de
// los 19 botones del menú y saltaba entre ellos 122 veces en el celular, con
// la mitad de sus toques en el tercio de abajo: en el celular las pestañas van
// abajo, al alcance del pulgar; en el PC, el menú de la izquierda queda corto,
// con «Más». Las tarjetas de Hoy se tocan y llevan a su sección (pedido #202
// de la IA), Utilidad carga sola al abrirla (pedido #313 de la IA) y lo
// pendiente se marca en «Más». «Para hacer hoy», la tarjeta de Hoy con lo
// pendiente, se sacó el mismo día por pedido del dueño, y también el título
// grande de arriba y la campanita del aviso de ventas («ya sé que es hoy»).
// Desde el 14-dic-2026 Hoy, Ruleta y Utilidad van seguidas en una sola página
// y la pestaña marcada sigue a la sección a la vista (ver panel-flujo.test.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
const extraer = nombre => {
  const i = HTML.search(new RegExp('function\\s+' + nombre + '\\s*\\('));
  assert.ok(i >= 0, 'falta ' + nombre);
  let prof = 0;
  for (let k = HTML.indexOf('{', i); k < HTML.length; k++) {
    if (HTML[k] === '{') prof++;
    else if (HTML[k] === '}' && --prof === 0) return HTML.slice(i, k + 1);
  }
};
const variable = nombre => {
  const m = HTML.match(new RegExp('var ' + nombre + ' = (\\{[^}]*\\});'));
  assert.ok(m, 'falta ' + nombre);
  return m[0];
};
// El bloque de una regla @media (o de cualquier llave) desde su comienzo.
const bloque = (texto, inicio) => {
  const i = texto.indexOf(inicio);
  assert.ok(i >= 0, 'falta ' + inicio);
  let prof = 0;
  for (let k = texto.indexOf('{', i); k < texto.length; k++) {
    if (texto[k] === '{') prof++;
    else if (texto[k] === '}' && --prof === 0) return texto.slice(i, k + 1);
  }
};
const CSS = (() => {
  const i = HTML.indexOf('/* ══ Pestañas (opción 2 de 4');
  assert.ok(i >= 0, 'falta el CSS de las pestañas');
  return HTML.slice(i, HTML.indexOf('</style>', i));
})();
const MOVIL = bloque(CSS, '@media(max-width:820px),(max-height:520px) and (pointer:coarse){');

test('en el celular las pestañas van abajo: Hoy, Ruleta, Utilidad, IA DEUS y Más', () => {
  const nav = HTML.match(/<nav class="tabbar" id="tabbar"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'falta la barra de pestañas');
  const tabs = [...nav[1].matchAll(/<button type="button" class="tb[^"]*" data-tab="([a-z]+)" onclick="pestana\('([a-z]+)'\)"/g)];
  assert.deepStrictEqual(tabs.map(m => m[1]), ['hoy', 'ruleta', 'utilidad', 'ia', 'mas']);
  for (const m of tabs) assert.strictEqual(m[1], m[2], 'cada botón abre su pestaña');
  assert.match(nav[1], /IA DEUS<span class="tb-n" id="tb-ia-n" hidden><\/span>/, 'los mensajes nuevos de la IA, en su pestaña');
  assert.match(nav[1], /Más<span class="tb-n" id="tb-mas-n" hidden><\/span>/, 'los pedidos por enviar, en «Más»');
  // data-tab y no data-pest: las reglas que esconden lo de otras pestañas
  // esconderían los botones.
  assert.ok(!nav[1].includes('data-pest'));
  // La IA DEUS sigue con su botón en el menú del PC.
  assert.match(HTML, /<button class="nav-i" onclick="abrirIA\(\)"><span class="ico">🤖<\/span> IA DEUS<\/button>/);
});

test('Hoy, Ruleta y Utilidad se ven juntas y «Más» va aparte; en el celular se esconden el menú de arriba y la burbuja de la IA', () => {
  for (const p of ['hoy', 'ruleta', 'utilidad']) {
    assert.ok(CSS.includes('html.p-' + p + ' [data-pest="mas"]'), 'con ' + p + ' marcada solo se esconde «Más»');
    assert.ok(!CSS.includes('html.p-' + p + ' [data-pest]:not('), 'con ' + p + ' marcada se ven las tres');
  }
  assert.match(CSS, /html\.p-mas \[data-pest\]:not\(\[data-pest="mas"\]\)\{display:none!important;\}/);
  // Los atajos («Lo que más usas») eran lo mismo que hoy hacen las pestañas, y
  // los títulos de grupo de Utilidad y Ruleta repetían el de la pestaña.
  assert.ok(CSS.includes('html.pestanas #atajos,html.pestanas .grupo-h[data-pest="utilidad"],html.pestanas .grupo-h[data-pest="ruleta"]{display:none!important;}'));
  // En el PC la barra de abajo no sale.
  assert.match(CSS, /\n {2}\.tabbar\{display:none;\}/);
  assert.match(MOVIL, /html\.pestanas \.sidebar\{display:none;\}/);
  assert.match(MOVIL, /html\.pestanas \.ia-fab\{display:none;\}/);
  assert.match(MOVIL, /html\.pestanas \.tabbar\{display:flex;[^}]*position:fixed;left:0;right:0;bottom:0;z-index:\d+;padding:6px 6px calc\(6px \+ env\(safe-area-inset-bottom\)\);/);
  // La barra queda bajo las ventanas («Agregar venta» y las demás).
  const zBarra = Number(MOVIL.match(/html\.pestanas \.tabbar\{[^}]*z-index:(\d+)/)[1]);
  const zVentana = Number(HTML.match(/\.vm-fondo\{[^}]*z-index:(\d+)/)[1]);
  assert.ok(zBarra < zVentana, 'la barra no tapa las ventanas');
  // Lo último de cada pestaña no queda escondido detrás de la barra.
  assert.ok(MOVIL.includes('html.pestanas .main{padding-bottom:calc(var(--tabbar-h) + 30px + env(safe-area-inset-bottom));}'));
  // La IA DEUS es una pestaña más: toda la pantalla, sobre la barra.
  assert.ok(MOVIL.includes('html.pestanas .ia-panel{top:0;left:0;right:0;bottom:calc(var(--tabbar-h) + env(safe-area-inset-bottom));'));
  // «Más» en el celular: las secciones de un toque, y abajo «Excluir mis vistas» y «Salir».
  assert.ok(MOVIL.includes('html.pestanas .mas-indice{display:block;}') && MOVIL.includes('html.pestanas .mas-pie{display:flex;}'));
  assert.match(HTML, /<div class="mas-indice" id="mas-indice" data-pest="mas"><\/div>/);
  assert.match(HTML, /<div class="mas-pie" data-pest="mas">[\s\S]{0,400}id="btn-self-2" onclick="toggleSelf\(\)"[\s\S]{0,200}onclick="salir\(\)"/);
});

test('cada bloque del panel queda en su pestaña, sin tocar el orden de las secciones', () => {
  const hijos = [];
  const el = (tag, id, clases = [], pest) => {
    const e = {
      tagName: tag, id: id || '', a: pest ? { 'data-pest': pest } : {},
      classList: { contains: c => clases.includes(c) },
      hasAttribute(n) { return n in this.a; }, getAttribute(n) { return this.a[n]; }, setAttribute(n, v) { this.a[n] = v; },
      nextElementSibling: null
    };
    if (hijos.length) hijos[hijos.length - 1].nextElementSibling = e;
    hijos.push(e);
    return e;
  };
  // El mismo orden que el panel de verdad.
  const header = el('HEADER'), atajos = el('DIV', 'atajos', ['atajos']), alertas = el('DIV', 'alertas');
  const alertasHoy = el('DIV', 'alertas-hoy'), bento = el('DIV', '', ['grid', 'bento']), proy = el('SECTION', 'sec-proy', ['proy']), rango = el('DIV', '', ['rango-bar']);
  const indice = el('DIV', 'mas-indice', ['mas-indice'], 'mas'), graficos = el('DIV', 'sec-graficos', ['graficos']);
  const tPlata = el('DIV', '', ['grupo-h']), util = el('SECTION', 'sec-utilidad'), cascada = el('SECTION', 'sec-cascada');
  const tRuleta = el('DIV', '', ['grupo-h']), ruleta = el('SECTION', 'sec-ruleta'), porMes = el('SECTION', 'sec-utilmes');
  const tPlata2 = el('DIV', '', ['grupo-h']), checkout = el('SECTION', 'sec-checkout', ['plegable', 'cerrada']);
  const ventana = el('DIV', 'vm-fondo', ['vm-fondo']), pedidos = el('SECTION', 'sec-pedidos', ['plegable', 'cerrada']);
  const ctx = vm.createContext({ document: { getElementById: id => (id === 'top' ? { children: hijos } : null) } });
  vm.runInContext(variable('PEST_DE') + extraer('asignarPestanas') + 'asignarPestanas();', ctx);
  const pest = e => e.getAttribute('data-pest');
  for (const e of [header, atajos, alertas, ventana]) assert.strictEqual(pest(e), undefined, 'el encabezado, los avisos y las ventanas salen en todas');
  for (const e of [alertasHoy, bento, proy, rango]) assert.strictEqual(pest(e), 'hoy');
  for (const e of [tPlata, util, cascada, porMes]) assert.strictEqual(pest(e), 'utilidad');
  for (const e of [tRuleta, ruleta]) assert.strictEqual(pest(e), 'ruleta');
  for (const e of [indice, graficos, tPlata2, checkout, pedidos]) assert.strictEqual(pest(e), 'mas');
  // Las secciones siguen con su marcado de siempre: la pestaña la pone el JS.
  assert.match(HTML, /<section id="sec-ruleta">/);
  assert.match(HTML, /<section id="sec-pedidos" class="plegable cerrada">/);
  assert.ok(!/<section[^>]* data-pest=/.test(HTML));
  assert.match(HTML, /asignarPestanas\(\);\s*ordenarFlujo\(\);\s*document\.documentElement\.classList\.add\('pestanas'\);\s*aplicarPestana\(\);\s*window\.addEventListener\('scroll', alScroll, \{ passive: true \}\);/);
});

// Lo justo para correr pestana() sin navegador.
function armarPestanas({ movil = false } = {}) {
  const r = { usos: [], scrolls: [], utilidad: 0, abrirIA: 0, cerrarIA: 0, indice: 0, aplicada: 0 };
  const ctx = vm.createContext({
    PEST: { actual: 'hoy', scroll: {} }, IA: { abierto: false }, utilSt: {},
    window: { pageYOffset: 0, scrollTo: (a, b) => r.scrolls.push(typeof a === 'object' ? 'arriba' : b), dispatchEvent: () => {} },
    Event: function Event() {}, setTimeout: () => {}, Date,
    document: { getElementById: id => ({ 'sec-cascada': { closest: () => ({ getAttribute: () => 'utilidad' }) } })[id] || null },
    marcarUso: (id, t) => r.usos.push(id + ':' + t), aplicarPestana: () => r.aplicada++, pintarMasIndice: () => r.indice++, graficosAlFinal: () => {},
    cargarUtilidad: () => { r.utilidad++; ctx.utilSt.pedida = Date.now(); },
    abrirIA: () => { r.abrirIA++; ctx.IA.abierto = true; }, cerrarIA: () => { r.cerrarIA++; ctx.IA.abierto = false; },
    iaComoPestana: () => movil, marcarSalto: () => {},
    irAGrupo: (p, suave) => r.scrolls.push('grupo:' + p + (suave ? ':suave' : ''))
  });
  vm.runInContext(HTML.match(/var FLUJO = \[[^\]]*\];/)[0] + variable('PEST_NOMBRE') + variable('PEST_USO') +
    ['pestana', 'irAPestana', 'pestDe', 'utilidadAlDia', 'enFlujo', 'fijarDestino'].map(extraer).join('\n'), ctx);
  return { ctx, r, ir: (p, op) => vm.runInContext('pestana(' + JSON.stringify(p) + (op ? ',' + JSON.stringify(op) : '') + ')', ctx) };
}

test('Hoy, Ruleta y Utilidad van seguidas: tocar una baja a su comienzo, «Más» recuerda dónde quedó y Utilidad se pone al día sola', () => {
  const { ctx, r, ir } = armarPestanas();
  // De Hoy a Utilidad: salta directo a su comienzo (como en una app), sin esconder nada.
  ctx.window.pageYOffset = 500;
  assert.strictEqual(ir('utilidad'), false, 'no cambia lo que se ve');
  assert.strictEqual(ctx.PEST.actual, 'utilidad');
  assert.deepStrictEqual(r.scrolls, ['grupo:utilidad']);
  assert.deepStrictEqual(r.usos, ['sec-utilidad:n'], 'cuenta como un salto a Utilidad');
  assert.strictEqual(r.utilidad, 1, 'Utilidad carga sola (pedido #313 de la IA)');
  assert.strictEqual(ctx.PEST.destino, 'utilidad', 'mientras baja, la pestaña no salta por Ruleta');
  // Tocar la que ya está marcada vuelve suave a su comienzo, sin recargar ni contar otro salto.
  assert.strictEqual(ir('utilidad'), false);
  assert.deepStrictEqual(r.scrolls, ['grupo:utilidad', 'grupo:utilidad:suave']);
  assert.strictEqual(r.utilidad, 1);
  assert.strictEqual(r.usos.length, 1);
  // Volver a Utilidad antes de un minuto no la pide de nuevo (no se duplica la consulta)...
  ir('ruleta');
  ir('utilidad');
  assert.strictEqual(r.utilidad, 1);
  ir('hoy');
  assert.strictEqual(r.scrolls.at(-1), 'grupo:hoy', 'Hoy es el comienzo de la página');
  // ...pero con más de un minuto, sí.
  ctx.utilSt.pedida = ctx.utilSt.leida = Date.now() - 61000;
  ir('utilidad');
  assert.strictEqual(r.utilidad, 2);
  // «Más» es otra vista: arma su índice, parte arriba y al volver queda donde lo dejó.
  ir('ruleta');
  ctx.window.pageYOffset = 1800;
  assert.strictEqual(ir('mas'), true);
  assert.strictEqual(r.indice, 1);
  assert.strictEqual(r.scrolls.at(-1), 0);
  ctx.window.pageYOffset = 300;
  assert.strictEqual(ir('ruleta'), true);
  assert.strictEqual(r.scrolls.at(-1), 1800, 'vuelve donde estaba');
  ctx.window.pageYOffset = 1900;
  ir('mas');
  assert.strictEqual(r.scrolls.at(-1), 300, '«Más» también recuerda dónde quedó');
  // Desde «Más» a otra de las tres: a su comienzo, sin animar (la vista cambió).
  ir('utilidad');
  assert.strictEqual(r.scrolls.at(-1), 'grupo:utilidad');
  // Tocar «Más» estando en «Más» vuelve arriba; algo desconocido va a Hoy.
  ir('mas');
  ir('mas');
  assert.strictEqual(r.scrolls.at(-1), 'arriba');
  ir('xx');
  assert.strictEqual(ctx.PEST.actual, 'hoy');
  // Ir a una sección desde una tarjeta: marca su pestaña sin contar otro salto ni mover la pantalla (irA baja a la sección).
  const usos = r.usos.length, scrolls = r.scrolls.length;
  assert.strictEqual(vm.runInContext("irAPestana('sec-cascada')", ctx), false, 'entre las tres no cambia lo que se ve: irA baja suave');
  assert.strictEqual(ctx.PEST.actual, 'utilidad');
  assert.strictEqual(ctx.PEST.destino, 'utilidad');
  assert.strictEqual(r.usos.length, usos);
  assert.strictEqual(r.scrolls.length, scrolls);
  assert.strictEqual(vm.runInContext("irAPestana('top')", ctx), false);
  assert.strictEqual(ctx.PEST.actual, 'hoy');
  // irA pasa primero a la pestaña de la sección y después baja a ella.
  // Anima solo si la vista no cambió y la sección está cerca (lejos salta directo: ver panel-flujo.test.js).
  assert.match(extraer('irA'), /var cambio=irAPestana\(id\); if\(t\) t\.scrollIntoView\(\{behavior:!cambio && cercaParaAnimar\(t\.getBoundingClientRect\(\)\.top\)\?'smooth':'auto',block:'start'\}\); marcarMenu\(id\);/);
});

test('la IA DEUS: en el celular es una pestaña a pantalla completa y se cierra al ir a otra', () => {
  const { ctx, r, ir } = armarPestanas({ movil: true });
  assert.strictEqual(ir('ia'), false, 'abrir la IA no cambia la pestaña de abajo');
  assert.strictEqual(r.abrirIA, 1);
  assert.strictEqual(ctx.PEST.actual, 'hoy');
  ir('ruleta');
  assert.strictEqual(r.cerrarIA, 1, 'ir a otra pestaña cierra la IA');
  assert.strictEqual(ctx.PEST.actual, 'ruleta');
  assert.strictEqual(r.scrolls.at(-1), 'grupo:ruleta', 'saliendo de la IA, salto directo');
  // Con la IA abierta, tocar la pestaña de abajo en que estaba solo cierra la IA, sin mover la pantalla.
  ir('ia');
  const scrolls = r.scrolls.length;
  assert.strictEqual(ir('ruleta'), false);
  assert.strictEqual(r.cerrarIA, 2);
  assert.strictEqual(r.scrolls.length, scrolls);
  // En el PC la IA sigue siendo el panel del costado: cambiar de pestaña no la cierra.
  const pc = armarPestanas({ movil: false });
  pc.ir('ia');
  pc.ir('utilidad');
  assert.strictEqual(pc.r.cerrarIA, 0);
  assert.match(extraer('abrirIA'), /pestanaIA\(true\)/);
  assert.match(extraer('cerrarIA'), /pestanaIA\(false\)/);
});

test('el menú del PC queda corto: Hoy, Ruleta (con Sorteo), Utilidad (con Por mes), IA DEUS y Más con el resto', () => {
  const lado = HTML.slice(HTML.indexOf('<aside class="sidebar"'), HTML.indexOf('</aside>'));
  const principal = lado.replace(/<div class="nav-grupo[^>]*>[\s\S]*?<\/div>/g, '');
  const botones = s => [...s.matchAll(/<button class="nav-i[^"]*"[^>]*>(?:<span class="ico">[^<]*<\/span>)?\s*([^<]+)<\/button>/g)].map(m => m[1].trim());
  assert.deepStrictEqual(botones(principal), ['Hoy', 'Ruleta', 'Utilidad', 'IA DEUS', 'Más', 'Excluir mis vistas', 'Salir']);
  assert.match(lado, /onclick="irA\('sec-utilidad',this\)"><span class="ico">💰<\/span> Utilidad<\/button>\s*<div class="nav-grupo nav-sub"><button class="nav-i" onclick="irA\('sec-utilmes',this\)"><span class="ico">📅<\/span> Por mes<\/button><\/div>/);
  const grupo = lado.match(/<div class="nav-grupo" id="nav-grupo">([\s\S]*?)<\/div>/)[1];
  assert.deepStrictEqual(botones(grupo), ['Gráficos', 'Checkout', 'Gasto por hora', 'Ads', 'Ideas de anuncios', 'Canales', 'Conducta', 'Convierte',
    'Negocio', 'Pedidos', 'Envíos', 'Reseñas', 'Chat', 'Ventas']);
  // El sorteo del mes vive en la Ruleta: «Tickets del sorteo», con su propio «Elegir ganador», se sacó el 1-ene-2027.
  assert.match(lado, /<span class="ico">🎡<\/span> Ruleta<\/button>\s*<div class="nav-grupo nav-sub"><button class="nav-i" onclick="irA\('ru-sorteo-caja',this\)"><span class="ico">🎁<\/span> Sorteo<\/button><\/div>/);
  assert.match(lado, /<button class="nav-i nav-mas" id="nav-mas" onclick="pestana\('mas'\)"><span class="ico">☰<\/span> Más<\/button>/);
});

test('arriba no hay título ni campanita: «ya sé que es hoy» (pedido del dueño)', () => {
  // A la vista queda solo la hora de la última actualización; el h1 con el
  // nombre de la pestaña queda para el lector de pantalla.
  const header = HTML.match(/<header>([\s\S]*?)<\/header>/)[1];
  assert.match(header, /^\s*<h1 class="sr-only" id="pest-h1">Hoy<\/h1>\s*<div class="updated" id="updated">—<\/div>\s*$/);
  assert.ok(!HTML.includes('h-title') && !HTML.includes('PEST_BAJADA'), 'sin título ni bajada por pestaña');
  assert.match(extraer('aplicarPestana'), /var h = document\.getElementById\('pest-h1'\); if \(h\) h\.textContent = PEST_NOMBRE\[p\];/);
  // La campanita va con «Excluir mis vistas» y «Salir»: al pie del menú en el
  // PC y al final de «Más» en el celular.
  const pieMenu = HTML.slice(HTML.indexOf('<div class="nav-sep"></div>'), HTML.indexOf('</aside>'));
  assert.match(pieMenu, /<button class="nav-i" id="aviso-btn" data-aviso="corto" onclick="activarAvisoVentas\(\)"><span class="ico">🔔<\/span> <span class="aviso-txt">Activar aviso<\/span><\/button>\s*<button class="nav-i" id="btn-self"/);
  const pieMas = HTML.match(/<div class="mas-pie" data-pest="mas">([\s\S]*?)<\/div>/)[1];
  assert.match(pieMas, /^\s*<button type="button" class="btn ghost aviso-pie" id="aviso-btn-2" data-aviso onclick="activarAvisoVentas\(\)">🔔 <span class="aviso-txt">Activar aviso de ventas<\/span><\/button>\s*<button type="button" class="btn ghost" id="btn-self-2"/);
  assert.strictEqual((HTML.match(/data-aviso(="corto")? onclick="activarAvisoVentas\(\)"/g) || []).length, 2, 'solo esas dos');
  assert.match(CSS, /\.mas-pie \.aviso-pie\{flex-basis:100%;\}/, 'en «Más», en su propia fila');
});

test('las dos campanitas dicen lo mismo (la del menú, en corto) y no pierden el ícono', () => {
  const boton = tipo => {
    const clases = new Set(), txt = { textContent: '' };
    return { clases, txt, title: '', classList: { toggle: (c, on) => { if (on) clases.add(c); else clases.delete(c); } },
      getAttribute: a => (a === 'data-aviso' ? tipo : null), querySelector: s => (s === '.aviso-txt' ? txt : null) };
  };
  const pintar = (Notification, push) => {
    const bs = [boton('corto'), boton('')];
    const ctx = { document: { querySelectorAll: s => (s === '[data-aviso]' ? bs : []) }, window: Notification ? { Notification } : {}, Notification, avisoVentas: { push } };
    vm.createContext(ctx);
    vm.runInContext(extraer('pintarAvisoBtn') + '\npintarAvisoBtn();', ctx);
    assert.strictEqual(bs[0].title, bs[1].title);
    assert.ok(bs.every(b => b.textContent === undefined), 'escribe en .aviso-txt: el 🔔 queda');
    return { menu: bs[0].txt.textContent, mas: bs[1].txt.textContent, on: bs[0].clases.has('on') && bs[1].clases.has('on'), title: bs[0].title };
  };
  const sinSoporte = pintar(null);
  assert.deepStrictEqual([sinSoporte.mas, sinSoporte.menu, sinSoporte.on], ['Activar aviso de ventas', 'Activar aviso', false]);
  assert.match(sinSoporte.title, /cómo activarlo en este teléfono/);
  const sinPermiso = pintar({ permission: 'default' }, false);
  assert.deepStrictEqual([sinPermiso.mas, sinPermiso.menu, sinPermiso.on], ['Activar aviso de ventas', 'Activar aviso', false]);
  const conPush = pintar({ permission: 'granted' }, true);
  assert.deepStrictEqual([conPush.mas, conPush.menu, conPush.on], ['Aviso de ventas activado', 'Aviso activado', true]);
  const sinPush = pintar({ permission: 'granted' }, false);
  assert.deepStrictEqual([sinPush.mas, sinPush.menu, sinPush.on], ['Aviso activado · solo con el panel abierto', 'Aviso a medias', true]);
  assert.match(sinPush.title, /Toca para reintentar/);
});

test('las tarjetas de Hoy se tocan y llevan a su sección (pedido #202 de la IA)', () => {
  const tarjetas = {
    'Ventas hoy': ["Pedidos", "irA('sec-pedidos')"], 'Conversión hoy': ['Gráficos', "irA('sec-graficos')"],
    'Utilidad hoy': ['Utilidad', 'verUtilHistorica()'], 'Correos hoy': ['Ruleta', "irA('sec-ruleta')"],
    'Viendo ahora': ['Conducta', "irA('sec-conducta')"], 'Visitas hoy': ['Gráficos', "irA('sec-graficos')"],
    'Ventas del periodo': ['Ventas', "irA('sec-ventas')"],
    'Stock restante': ['Negocio', "irA('sec-negocio')"], 'Conversión semana': ['Gráficos', "irA('sec-graficos')"],
    'Conversión mes': ['Gráficos', "irA('sec-graficos')"], 'Conversión histórica': ['Gráficos', "irA('sec-graficos')"],
    'Anuncios hoy': ['Ads', "irA('sec-ads')"]
  };
  for (const [k, [va, oc]] of Object.entries(tarjetas)) {
    const i = HTML.indexOf('>' + k + '</div>');
    assert.ok(i >= 0, 'falta la tarjeta ' + k);
    const abre = HTML.slice(HTML.lastIndexOf('<div class="stat', i), i);
    assert.ok(abre.includes('data-va="' + va + '" onclick="' + oc + '"'), k + ' lleva a ' + va);
  }
  // Se nota que se tocan: «Pedidos ›» arriba a la derecha en las grandes y «›» en las chicas.
  assert.match(CSS, /\.stat\[data-va\]::after\{content:'›';/);
  assert.match(CSS, /\.stat\.hero\[data-va\]::after\{content:attr\(data-va\) ' +›';/);
});

// pintarPendientes y pintarMasIndice con un DOM de juguete.
function armarPendientes() {
  const caja = () => ({ pintadas: 0, _h: '', set innerHTML(v) { this._h = v; this.pintadas++; }, get innerHTML() { return this._h; }, hidden: true, textContent: '' });
  const mas = caja(), indice = caja();
  const nav = [['📈', 'Gráficos', 'sec-graficos'], ['🎨', 'Ideas de anuncios', 'sec-ideas'], ['🚚', 'Pedidos', 'sec-pedidos'], ['💬', 'Chat', 'sec-chat']]
    .map(([ico, txt, id]) => ({ getAttribute: () => "irA('" + id + "',this)", querySelector: () => ({ textContent: ico }), textContent: ico + ' ' + txt }));
  const ahora = Date.now(), hace = h => new Date(ahora - h * 3600000).toISOString();
  const ctx = vm.createContext({
    Date, Number, String, Array,
    PEND: { porEnviar: null, chats: null, chatNuevas: 0, htmlMas: '' }, PEST: { actual: 'hoy' },
    CALIF: { tandas: [] }, pendientes: 0, pendientesCalif: () => ctx.pendientes,
    esc: s => String(s), pestDe: () => 'mas',
    document: { getElementById: id => ({ 'tb-mas-n': mas, 'mas-indice': indice })[id] || null, querySelectorAll: () => nav },
    localStorage: { d: {}, getItem(k) { return this.d[k] || null; }, setItem(k, v) { this.d[k] = v; } }
  });
  vm.runInContext(['pintarPendientes', 'pintarMasIndice', 'chatVistoDesde', 'contarChatNuevas', 'chatVisto'].map(extraer).join('\n'), ctx);
  return { ctx, mas, indice, hace, pintar: () => vm.runInContext('pintarPendientes()', ctx) };
}

// «Saca la sección de para hacer hoy» (pedido del dueño, 13-dic-2026).
test('Hoy ya no tiene «Para hacer hoy»: lo pendiente queda marcado en «Más»', () => {
  assert.ok(!HTML.includes('id="sec-hacer"') && !HTML.includes('class="hacer'), 'sin la tarjeta');
  assert.ok(!HTML.includes('✅ Para hacer hoy') && !HTML.includes('hacer-lista'));
  assert.ok(!/function (pintarHacer|hacerIr|videosSinCalificar)\(/.test(HTML), 'sin su lógica');
  assert.ok(!/\.hacer[\s,{.-]/.test(CSS), 'sin su CSS');
  assert.ok(!HTML.includes("'sec-hacer'"), 'ni en el uso del panel');
  // Los pedidos por enviar siguen en el número de la pestaña «Más».
  const { ctx, mas, indice, pintar } = armarPendientes();
  pintar();
  assert.strictEqual(mas.hidden, true, 'mientras no llegan los pedidos, sin número');
  ctx.PEND.porEnviar = 2;
  pintar();
  assert.strictEqual(mas.hidden, false);
  assert.strictEqual(mas.textContent, '2');
  ctx.PEND.porEnviar = 12;
  pintar();
  assert.strictEqual(mas.textContent, '9+');
  ctx.PEND.porEnviar = 0;
  pintar();
  assert.strictEqual(mas.hidden, true);
  // Con «Más» a la vista, su lista se pone al día.
  assert.strictEqual(indice.pintadas, 0, 'en otra pestaña no arma la lista');
  ctx.PEST.actual = 'mas'; ctx.PEND.porEnviar = 1;
  pintar();
  assert.match(indice.innerHTML, /Pedidos<small class="mi-p">1 por enviar<\/small>/);
  // Se pone al día cuando llegan los pedidos y las calificaciones; los videos ya no avisan.
  assert.match(extraer('pintarPedidos'), /PEND\.porEnviar = porEnviar; pintarPendientes\(\);/);
  assert.match(extraer('pintarResumenCalif'), /pintarPendientes\(\);/);
  assert.ok(!/pintarPendientes|pintarHacer/.test(extraer('pintarVideosIdeas')));
});

test('el chat cuenta solo las conversaciones nuevas desde la última vez que lo abrió', () => {
  const { ctx, indice, hace } = armarPendientes();
  ctx.PEST.actual = 'mas';
  ctx.localStorage.d['deus-chat-visto'] = String(Date.now() - 3 * 3600000);
  ctx.PEND.chats = [{ ultimo: hace(1) }, { inicio: hace(2) }, { ultimo: hace(5) }];
  vm.runInContext('contarChatNuevas()', ctx);
  assert.strictEqual(ctx.PEND.chatNuevas, 2);
  assert.match(indice.innerHTML, /Chat<small class="mi-p">2 nuevas<\/small>/);
  vm.runInContext('chatVisto()', ctx);
  assert.strictEqual(ctx.PEND.chatNuevas, 0, 'al abrir el chat se limpian');
  assert.ok(!indice.innerHTML.includes('nuevas'));
  // La primera vez (sin marca), cuentan las de hoy.
  delete ctx.localStorage.d['deus-chat-visto'];
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  assert.strictEqual(vm.runInContext('chatVistoDesde()', ctx), hoy.getTime());
  assert.match(extraer('irA'), /if\(id==='sec-chat'\) chatVisto\(\);/);
  assert.match(HTML, /PEND\.chats = convs; contarChatNuevas\(\);/);
});

test('«Más» en el celular: las secciones de un toque, con lo pendiente bajo su nombre', () => {
  const { ctx, indice } = armarPendientes();
  ctx.PEND.porEnviar = 2; ctx.PEND.chatNuevas = 1; ctx.pendientes = 3;
  vm.runInContext('pintarMasIndice()', ctx);
  const items = [...indice.innerHTML.matchAll(/<button type="button" class="mi" onclick="irA\('([a-z-]+)'\)">.*?<span class="mi-n">([^<]+)(?:<small class="mi-p">([^<]+)<\/small>)?<\/span><\/button>/g)].map(m => [m[1], m[2], m[3] || '']);
  assert.deepStrictEqual(items, [
    ['sec-graficos', 'Gráficos', ''], ['sec-ideas', 'Ideas de anuncios', '3 por calificar'],
    ['sec-pedidos', 'Pedidos', '2 por enviar'], ['sec-chat', 'Chat', '1 nueva']
  ]);
  const n = indice.pintadas;
  vm.runInContext('pintarMasIndice()', ctx);
  assert.strictEqual(indice.pintadas, n, 'sin cambios no se repinta');
  // Solo lo que de verdad va en «Más» (Por mes está en Utilidad).
  assert.match(extraer('pintarMasIndice'), /if \(!m \|\| pestDe\(m\[1\]\) !== 'mas'\) return;/);
});

test('Utilidad marca cuándo se pidió y cuándo llegó, y se pone al día al volver al panel', () => {
  assert.match(HTML, /utilSt\.pedida = Date\.now\(\);\s*fetch\(BASE\+'\/admin\/utilidad-diaria\?dias='/);
  assert.match(HTML, /utilSt\.leida = Date\.now\(\);/);
  // Utilidad está en la misma página que Hoy y Ruleta: al volver al panel se pone al día.
  assert.match(HTML, /document\.addEventListener\('visibilitychange', function\(\)\{ if \(!document\.hidden && panelListo && enFlujo\(PEST\.actual\)\) utilidadAlDia\(\); \}\);/);
});

test('el uso del panel sigue midiéndose con las pestañas', () => {
  // Los toques en la barra de abajo y en «Más» cuentan como menú, y cada pestaña con su nombre.
  assert.match(HTML, /\.sidebar,#tabbar,#mas-indice,\.mas-pie/);
  assert.match(extraer('nombresUso'), /o\.mas='Más';/);
  assert.match(HTML, /#tabbar \.tb/);
});

// Sin lo redundante (pedido del dueño, 13-dic-2026: «Sácale las cosas
// redundantes para optimizar datos útiles a la vista… sale dos veces ventas y
// ventas histórico»).
test('Hoy no repite números: sin «Ventas totales», y sin el mismo monto ni la misma palabra dos veces', () => {
  // «Ventas del periodo» con «Todo» (como parte) ya es el histórico.
  assert.ok(!HTML.includes('>Ventas totales</div>') && !HTML.includes('s-vent-tot'));
  assert.match(extraer('pintarVentasPeriodo'), /if\(lbl\) lbl\.textContent='Ventas · histórico';/);
  assert.match(HTML, /var RANGO_DIAS = 0;/);
  // «Viendo ahora» va a lo ancho: con 5 tarjetas en la fila, no queda un hueco.
  assert.match(HTML, /<div class="stat live ancha" data-va="Conducta"/);
  // «Anuncios hoy» con una sola venta: el costo por venta era el mismo monto.
  const ads = [];
  const ctx = vm.createContext({
    utilHist: { d: { adsOk: true, filas: [{ fecha: '2026-12-13', ads: 5760, pedidos: 1, ingresos: 62000, utilidad: 1 }] } },
    ponerHTML: (id, h) => { if (id === 't-ads-d') ads.push(h); }, diasElegidosUtil: () => [], lineaUtilHora: () => '',
    sparkSVG: () => '', pintarCascada: () => {}, pintarAlertasHoy: () => {},
    money0: n => '$' + Math.round(n).toLocaleString('es-CL')
  });
  vm.runInContext(['filasUtil', 'pintarHoyUtil'].map(extraer).join('\n'), ctx);
  vm.runInContext('pintarHoyUtil()', ctx);
  assert.match(ads.at(-1), /^1 venta · 10,8x retorno$/);
  ctx.utilHist.d.filas[0].pedidos = 2;
  vm.runInContext('pintarHoyUtil()', ctx);
  assert.match(ads.at(-1), /por venta · /, 'con 2 o más, el costo por venta sí dice algo');
  // «Viendo ahora»: el tramo ya no repite «Última hora» ni «histórico» sale dos veces.
  const html = [];
  const ctx2 = vm.createContext({
    ponerHTML: (id, h) => html.push(h), num0: n => String(n),
    deltaHTML: (a, b, txt) => '▲ +26% ' + txt, Date
  });
  vm.runInContext(extraer('pintarUltimaHora'), ctx2);
  vm.runInContext("pintarUltimaHora({ desde: '00:20', hasta: '01:20', completa: true, visitas: 26, historico: { promedio: 21, dias: 142, desde: '2026-07-23', diasPorHora: 20 } })", ctx2);
  const visible = html.at(-1).replace(/ title="[^"]*"/g, '');
  assert.strictEqual(visible, 'Última hora: <b>26</b><br><span>▲ +26% vs su promedio de 142 días (21)</span>');
  assert.match(html.at(-1), /title="00:20–01:20 · histórico de 142 días \(desde el 23 jul\.?\)\. /);
  // «Correos hoy»: el número de ayer a esta hora va una vez (como en «Ventas hoy»), y sin correos ayer no repite el 0.
  assert.ok(HTML.includes("'%</b> vs ayer a esta hora (' + ch.ayerHastaAhora + ')') +"));
  assert.ok(HTML.includes("(ch.ayerTotal ? '<br>ayer: ' + ch.ayerTotal + ' en el día' : '');"));
  assert.ok(!HTML.includes("' a esta hora · ' + ch.ayerTotal"));
});
