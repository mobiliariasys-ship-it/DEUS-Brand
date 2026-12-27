#!/usr/bin/env python3
"""La foto chica del checkout: las dos correas del color elegido, grandes.

Opción 2 de 3, elegida por el dueño (27-dic-2026), para que se vea que la banda
trae las dos: la de silicona con el dispositivo y la de nylon. Antes iba la
portada encogida a 64 px, con letras que no se alcanzaban a leer.

Se arma con los recortes de la portada (img/hero-bandas2, ver
recortar-bandas.py). Si cambia la portada, correrlo de nuevo y subir la versión
(?v=) en bandThumbs de index.html. La franja de abajo queda tapada por el texto
«2 correas», que va en el HTML: por eso el dispositivo se centra más arriba.

Uso (desde la raíz del repo): python3 scripts/foto-checkout.py
"""
from PIL import Image, ImageFilter

LADO = 216        # 72 px en pantalla, a 3x
ALTURA = 0.385    # dónde queda el centro del dispositivo
# Centro del dispositivo dentro del recorte de la silicona (la rosada lo trae más abajo).
DISPOSITIVO = {'negra': 0.475, 'gris': 0.475, 'rosada': 0.545}


def pegar(foto, recorte, ancho, x, centro):
    s = Image.open(recorte).convert('RGBA')
    w = round(ancho * LADO)
    s = s.resize((w, round(s.height * w / s.width)), Image.LANCZOS)
    en = (round(x * LADO - w / 2), round(ALTURA * LADO - centro * s.height))
    sombra = Image.new('RGBA', foto.size)
    sombra.paste((0, 0, 0, 150), (en[0] + 6, en[1] + 5), s.getchannel('A'))
    foto.alpha_composite(sombra.filter(ImageFilter.GaussianBlur(5)))
    capa = Image.new('RGBA', foto.size)
    capa.paste(s, en, s)
    foto.alpha_composite(capa)


for color, centro in DISPOSITIVO.items():
    base = 'img/hero-bandas2/' + color
    f = Image.open(base + '-fondo-1200.webp').convert('RGBA')
    f = f.resize((LADO, round(f.height * LADO / f.width)), Image.LANCZOS)
    y = (f.height - LADO) // 3
    foto = f.crop((0, y, LADO, y + LADO))
    pegar(foto, base + '-silicona-1200.webp', 0.325, 0.31, centro)
    pegar(foto, base + '-nylon-1200.webp', 0.29, 0.69, 0.62)
    foto.convert('RGB').save(f'img/dos-correas-{color}.webp', quality=84, method=6)
