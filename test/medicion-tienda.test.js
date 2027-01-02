'use strict';
// La tienda mide lo que dice medir. El chat llamaba a window.deusEv, que nunca existió (la función es deusEvento), así que
// hasta el 2-ene-2027 no se sabía cuántos lo abrían: lo vio el dueño al preguntar «qué cosas se usan y qué cosas no».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { sinComentarios } = require('../services/coherencia');
const html = sinComentarios(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), 'index.html');

test('cada función window.deus… que llama la tienda existe', () => {
  const definidas = new Set([...html.matchAll(/window\.(deus\w+) *=/g)].map(m => m[1]));
  const llamadas = new Set([...html.matchAll(/window\.(deus\w+) *\(/g)].map(m => m[1]));
  const faltan = [...llamadas].filter(f => !definidas.has(f));
  assert.deepStrictEqual(faltan, [], 'la tienda llama a funciones que no existen: ' + faltan.join(', '));
});

test('el chat se mide: al abrirlo y al pedir hablar con una persona', () => {
  const EVENTO_OK = /^(hito|accion|disp|fuente|co):[a-z0-9_-]{1,24}$/;   // el mismo de services/metrics.js
  for (const ev of ['accion:chat', 'accion:chat-persona']) {
    assert.ok(html.includes(`window.deusEvento('${ev}')`), ev);
    assert.match(ev, EVENTO_OK);
  }
  assert.ok(!/window\.deusEv\(/.test(html));
  const panel = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.ok(panel.includes("'accion:chat':'Abrió el chat'"), 'el panel lo nombra');
});
