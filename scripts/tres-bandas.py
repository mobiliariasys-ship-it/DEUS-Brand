#!/usr/bin/env python3
"""Arma img/tres-bandas.webp: la DEUS Band gris, la negra y la rosada en abanico, sin fondo.

Es la foto del sorteo de 3 ganadores (el dueño, 1-ene-2027: «que muestre en 3 colores, gris, rosada y negra»). Sale en la
ruleta (grande, arriba), en la compra, en el checkout y en la página de pago listo. Parte de las tres bandas recortadas en
la misma pose, en scripts/fuentes/. La gris es la de verdad: el aparato negro con la correa de tela gris (no hay una de
silicona gris). Los huecos de las correas van tapados en oscuro: si quedan transparentes,
el brillo rosado de la tienda se cuela por dentro (el dueño lo pidió arreglar el 12-dic-2026).

Uso: python3 scripts/tres-bandas.py   (los teléfonos guardan la foto 7 días: si cambia, sube su ?v= donde se usa)
"""
import os
from PIL import Image, ImageDraw

AQUI = os.path.dirname(os.path.abspath(__file__))
ALTO = 300       # 3 veces los 100 px a los que se ve en la ruleta
COSTADO = .9     # las de los lados, atrás y un poco más chicas
TRASLAPE = .26
HUECO = (21, 21, 26)


def banda(color, alto, giro):
    i = Image.open(os.path.join(AQUI, 'fuentes', f'banda-{color}.webp')).convert('RGBA')
    i = i.crop(i.getbbox())
    i = i.resize((round(i.width * alto / i.height), alto), Image.LANCZOS)
    p = Image.new('RGBA', (i.width + 80, i.height + 80), (0, 0, 0, 0))
    p.paste(i, (40, 40))
    p = p.rotate(-giro, Image.BICUBIC, expand=True)
    return p.crop(p.getbbox())


gris, negra, rosada = banda('gris', round(ALTO * COSTADO), -13), banda('negra', ALTO, 2), banda('rosada', round(ALTO * COSTADO), 14)
x1 = round(gris.width * (1 - TRASLAPE))
x2 = x1 + round(negra.width * (1 - TRASLAPE))
alto = max(gris.height, negra.height, rosada.height)
foto = Image.new('RGBA', (x2 + rosada.width, alto), (0, 0, 0, 0))
for i, x in ((gris, 0), (rosada, x2), (negra, x1)):
    foto.alpha_composite(i, (x, (alto - i.height) // 2))
foto = foto.crop(foto.getbbox())
# Lo transparente que no se alcanza desde afuera es un hueco.
afuera = Image.new('L', (foto.width + 2, foto.height + 2), 0)
afuera.paste(foto.getchannel('A').point(lambda a: 255 if a > 40 else 0), (1, 1))
ImageDraw.floodfill(afuera, (0, 0), 128)
tapa = afuera.crop((1, 1, foto.width + 1, foto.height + 1)).point(lambda a: 0 if a == 128 else 255)
fondo = Image.new('RGBA', foto.size, HUECO + (0,))
fondo.putalpha(tapa)
foto = Image.alpha_composite(fondo, foto)
salida = os.path.join(AQUI, '..', 'img', 'tres-bandas.webp')
foto.save(salida, quality=80, method=6, alpha_quality=90)
print(foto.size, os.path.getsize(salida), 'bytes')
