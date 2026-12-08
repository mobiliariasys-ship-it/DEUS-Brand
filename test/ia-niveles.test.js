'use strict';
// Niveles de las recomendaciones (pedido del dueño, 4-dic-2026: "que él mismo
// evalúe cuán buenas son sus recomendaciones: las legendarias (ahora moradas neón), después
// las gold y las silver; las legendarias por circunstancias específicas de
// lectura, que sí o sí debería hacerlas o estudiarlas"). Cuida que:
//  - cada idea lleve el nivel que le puso la IA y por qué;
//  - una legendaria tenga su fuente, sea máximo una por semana y llegue al
//    celular con su propio aviso;
//  - la IA vea cómo le fue a cada nivel (estrellas del dueño y resultados) para
//    calibrar su criterio;
//  - el panel las muestre distintas (la legendaria morada neón con brillo, que se
//    apaga con "reducir movimiento");
//  - desde el 8-dic-2026 solo se proponen gold o legendarias (moradas): una
//    silver se rechaza y el panel no muestra las silver viejas.
// La IA se simula: estas pruebas no gastan nada.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const a = require('../services/asistente');

const HORA = 3600000, DIA = 24 * HORA;
const H1305 = Date.parse('2026-12-04T16:05:00Z');
const ADMIN = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

function almacen() {
  const datos = {};
  return {
    datos,
    load: async (k, def) => (k in datos ? JSON.parse(JSON.stringify(datos[k])) : def),
    save: async (k, v) => { datos[k] = JSON.parse(JSON.stringify(v)); }
  };
}
const usar = (name, input = {}, id = name) => ({ type: 'tool_use', id: 'tu_' + id, name, input });
const conHerramientas = (...usos) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...usos] });
const texto = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const idea = (titulo, nivel, extra = {}) => usar('proponer_idea', { titulo, detalle: 'Detalle de ' + titulo + '.', tipo: 'nueva', esfuerzo: 'bajo', impacto: 'Más ventas.', nivel, porQueNivel: 'Porque sí.', ...extra }, titulo.replace(/\W/g, ''));

function armar({ respuestas = [], t = H1305, ...extra } = {}) {
  const reloj = { t };
  const st = almacen();
  st.datos['asistente.json'] = { revisiones: { dia: '2026-12-04', horas: [9, 13] } };
  const pedidos = [], avisos = [];
  const asis = a.crearAsistente({
    load: st.load, save: st.save, ahora: () => reloj.t, configurado: () => true, horas: [9, 13, 17, 21], horaLectura: null,
    crear: async params => {
      pedidos.push(JSON.parse(JSON.stringify(params)));
      const r = respuestas.shift();
      if (!r) throw new Error('la prueba no esperaba otra llamada');
      return typeof r === 'function' ? r(params) : r;
    },
    juntarDatos: async () => a.armarDatos({ resumen: { hoy: { visitas: 80 }, stock: 10 }, ahoraMs: reloj.t }),
    avisar: async av => { avisos.push(av); },
    ...extra
  });
  return { asis, reloj, st, pedidos, avisos };
}

test('cada idea lleva el nivel que le puso la IA y por qué; una legendaria llega al celular con su propio aviso', async () => {
  const h = armar({ respuestas: [
    conHerramientas(
      idea('Pack para el CyberDay', 'legendaria', { fuente: 'cyber.cl (dic-2026)', porQueNivel: 'Las inscripciones cierran en 10 días y tus packs ya venden el 30%.' }),
      idea('Video en la ficha', 'gold'),
      idea('Probar otro color de botón', 'silver')
    ),
    texto('Te dejo dos ideas; la primera no la dejes pasar.')
  ] });
  await h.asis.mensaje('¿qué hago para el CyberDay?');
  await h.asis.esperar();
  const st = await h.asis.estado();
  const tarjetas = st.mensajes.filter(m => m.idea);
  assert.deepStrictEqual(tarjetas.map(m => m.idea.nivel), ['legendaria', 'gold'], 'la silver no llega: el dueño quiere solo gold o legendarias');
  const res = h.pedidos[1].messages.at(-1).content;
  assert.strictEqual(res[2].is_error, true);
  assert.match(res[2].content, /solo recomendaciones gold o legendarias/);
  assert.strictEqual(tarjetas[0].idea.porQueNivel, 'Las inscripciones cierran en 10 días y tus packs ya venden el 30%.');
  assert.deepStrictEqual(h.avisos, [{ tipo: 'ia', title: '👑 IA DEUS · Recomendación legendaria', body: '«Pack para el CyberDay» Detalle de Pack para el CyberDay.', tag: 'deus-ia-' + tarjetas[0].id, url: '/admin.html#ia' }]);
  assert.deepStrictEqual(st.ideas.map(i => i.nivel), ['gold', 'legendaria']);
});

test('una legendaria necesita su fuente y su porqué, y es máximo una por semana', async () => {
  const h = armar({ respuestas: [
    conHerramientas(idea('Sin fuente', 'legendaria'), idea('Con fuente', 'legendaria', { fuente: 'meta.com' }), idea('Otra más', 'legendaria', { fuente: 'meta.com' })),
    texto('Listo.'),
    conHerramientas(idea('A la semana', 'legendaria', { fuente: 'sernac.cl' })),
    texto('Otra.')
  ] });
  await h.asis.mensaje('ideas');
  await h.asis.esperar();
  const res = h.pedidos[1].messages.at(-1).content;
  assert.strictEqual(res[0].is_error, true);
  assert.match(res[0].content, /Una legendaria necesita su fuente/);
  assert.ok(!res[1].is_error);
  assert.strictEqual(res[2].is_error, true);
  assert.match(res[2].content, /Ya hubo una legendaria el 04-12 \(#\d+ «Con fuente»\): son máximo una por semana\. Si esta no es claramente de ese nivel, márcala gold\./);
  h.reloj.t += 7 * DIA + HORA;
  await h.asis.mensaje('¿algo nuevo?');
  await h.asis.esperar();
  assert.ok(!h.pedidos[3].messages.at(-1).content[0].is_error, 'a la semana se puede otra');
  assert.strictEqual(h.avisos.length, 2);
});

test('la IA ve cómo le va a su criterio: las estrellas del dueño y si funcionaron las que hizo', async () => {
  const h = armar({ respuestas: [
    conHerramientas(idea('Legendaria floja', 'legendaria', { fuente: 'x.com' }), idea('Gold buena', 'gold')),
    texto('Ideas.'),
    p => {
      const ctx = p.messages.at(-1).content[0].text;
      const id = Number(/#(\d+) 🥇 gold «Gold buena»/.exec(ctx)[1]);
      return conHerramientas(usar('marcar_idea', { id, estado: 'hecha' }), usar('agendar_seguimiento', { que: 'Gold buena', comoMedir: 'conversión', revisarEnHoras: 48, ideaId: id }));
    },
    texto('Anotado, lo mido en 48 h.'),
    p => {
      const ctx = p.messages.at(-1).content[0].text;
      const id = Number(/#(\d+) «Gold buena» · medir/.exec(ctx)[1]);
      return conHerramientas(usar('cerrar_seguimiento', { id, funciono: 'si', resultado: 'La conversión subió de 1,2% a 1,8%.' }));
    },
    texto('Funcionó.'),
    texto('Ok.')
  ] });
  await h.asis.mensaje('ideas');
  await h.asis.esperar();
  let st = await h.asis.estado();
  const t = st.mensajes.filter(m => m.idea);
  await h.asis.valorar(t[0].id, 1);
  await h.asis.valorar(t[1].id, 3);
  await h.asis.mensaje('hice la gold');
  await h.asis.esperar();
  h.reloj.t += 49 * HORA;
  await h.asis.mensaje('¿funcionó?');
  await h.asis.esperar();
  await h.asis.mensaje('gracias');
  await h.asis.esperar();
  const ctx = h.pedidos.at(-1).messages.at(-1).content[0].text;
  assert.match(ctx, /Cómo le va a tu criterio \(tu nivel contra las estrellas del dueño y lo que pasó de verdad\):\n👑 legendaria: 1 idea · ⭐ promedio 1 de 1 calificada · 0 hechas\n🥇 gold: 1 idea · ⭐ promedio 3 de 1 calificada · 1 hecha \(1 funcionó, 0 no\)\n/);
  assert.doesNotMatch(ctx, /🥈 silver: 0 ideas/, 'sin silver guardadas, la línea no aparece');
  assert.match(ctx, /🥇 gold «Gold buena» \(nueva\) → ✅ la hizo · funcionó/);
  st = await h.asis.estado();
  assert.deepStrictEqual(st.criterio.gold, { total: 1, calificadas: 1, promedio: 3, hechas: 1, funcionaron: 1, noFuncionaron: 0 });
  // La rúbrica que la hace exigente con su propio criterio.
  assert.match(a.SISTEMA, /👑 legendaria: nace de una circunstancia específica que leíste/);
  assert.match(a.SISTEMA, /el dueño sí o sí debería hacerla o estudiarla ya\. Es rara: máximo una por semana/);
  assert.match(a.SISTEMA, /Si tus legendarias o gold sacan pocas estrellas o no funcionan, estás inflando el nivel/);
  assert.ok(a.HERRAMIENTAS.find(x => x.name === 'proponer_idea').input_schema.required.includes('nivel'));
});

test('una idea silver, sin nivel o con uno inventado no se guarda; las silver viejas siguen contando para su criterio', async () => {
  const h = armar({ respuestas: [conHerramientas(
    usar('proponer_idea', { titulo: 'Vieja', detalle: 'd', tipo: 'nueva', esfuerzo: 'bajo', impacto: 'x', nivel: 'diamante' }, 'v1'),
    usar('proponer_idea', { titulo: 'Sin nivel', detalle: 'd', tipo: 'nueva', esfuerzo: 'bajo', impacto: 'x' }, 'v2'),
    idea('Floja', 'silver')
  ), texto('ok')] });
  await h.asis.mensaje('idea');
  await h.asis.esperar();
  const res = h.pedidos[1].messages.at(-1).content;
  assert.deepStrictEqual(res.map(r => r.is_error), [true, true, true]);
  assert.strictEqual((await h.asis.estado()).ideas.length, 0);
  assert.deepStrictEqual(a.NIVELES_PROPONER, ['legendaria', 'gold']);
  assert.deepStrictEqual(a.HERRAMIENTAS.find(x => x.name === 'proponer_idea').input_schema.properties.nivel.enum, ['legendaria', 'gold']);
  // Una idea guardada antes sin nivel sigue contando como silver.
  const v = armar({ respuestas: [texto('ok')] });
  v.st.datos['asistente.json'].ideas = [{ id: 1, titulo: 'De antes', detalle: 'd', tipo: 'nueva', fecha: new Date(H1305 - DIA).toISOString(), estado: 'propuesta' }];
  await v.asis.mensaje('hola');
  await v.asis.esperar();
  assert.match(v.pedidos[0].messages.at(-1).content[0].text, /🥈 silver: 1 idea/);
});

test('el panel muestra cada nivel distinto: la legendaria morada neón con brillo (que respeta "reducir movimiento")', () => {
  assert.match(ADMIN, /\.ia-msg\.bot\.idea\.nv-legendaria\{[^}]*border-left:3px solid #c04cff;/, 'morada neón');
  assert.match(ADMIN, /var NIVEL_IA = \{ legendaria: '👑 Legendaria · hazla o estúdiala sí o sí', gold: '🥇 Gold', silver: '🥈 Silver' \};/);
  assert.match(ADMIN, /\(idea \? ' idea nv-' \+ nivel/);
  assert.match(ADMIN, /\.ia-msg\.bot\.idea\.nv-legendaria::after\{[^}]*animation:iaBrillo/);
  assert.match(ADMIN, /@media \(prefers-reduced-motion:reduce\)\{\.ia-msg\.bot\.idea\.nv-legendaria::after\{display:none;\}\}/);
  assert.match(ADMIN, /\.ia-msg\.bot\.idea\.nv-silver\{border-left-color:#c3cad6;\}/);
  assert.match(ADMIN, /Su criterio: /);
});
