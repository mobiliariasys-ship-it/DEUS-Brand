#!/usr/bin/env python3
"""Fotos con las dos correas del color elegido: la de silicona con el dispositivo y la de nylon.

1. img/dos-correas-<color>.webp: la foto chica del checkout. Opción 2 de 3, elegida
   por el dueño (27-dic-2026), para que se vea que la banda trae las dos. Antes
   iba la portada encogida a 64 px, con letras que no se alcanzaban a leer. La
   franja de abajo queda tapada por el texto «2 correas», que va en el HTML: por
   eso el dispositivo se centra más arriba.
2. img/tu-banda-<color>.webp: la foto ancha. La mostraba la prueba «premio» de la
   tienda, que se cerró el 29-dic-2026: hoy solo sirve de base para la del correo.
3. img/correo-banda-<color>.jpg: la misma, para el correo que pide la reseña. En JPG
   porque el Outlook de escritorio no muestra WebP.

Se arman con los recortes de la portada (img/hero-bandas2, ver
recortar-bandas.py). Si cambia la portada, correrlo de nuevo y subir la versión
(?v=) donde se usan en index.html.

Uso (desde la raíz del repo): python3 scripts/foto-checkout.py
"""
from PIL import Image, ImageFilter

# Centro del dispositivo dentro del recorte de la silicona (la rosada lo trae más abajo).
DISPOSITIVO = {'negra': 0.475, 'gris': 0.475, 'rosada': 0.545}


def pegar(foto, recorte, ancho, x, y, centro, k):
    """Pega una correa de `ancho` px, con su punto `centro` (0 a 1 del alto) en (x, y), y su sombra (k: su tamaño)."""
    s = Image.open(recorte).convert('RGBA')
    s = s.resize((ancho, round(s.height * ancho / s.width)), Image.LANCZOS)
    en = (round(x - ancho / 2), round(y - centro * s.height))
    sombra = Image.new('RGBA', foto.size)
    sombra.paste((0, 0, 0, 150), (en[0] + round(6 * k), en[1] + round(5 * k)), s.getchannel('A'))
    foto.alpha_composite(sombra.filter(ImageFilter.GaussianBlur(5 * k)))
    capa = Image.new('RGBA', foto.size)
    capa.paste(s, en, s)
    foto.alpha_composite(capa)


def armar(color, w, h, silicona, nylon, destino, calidad):
    base = 'img/hero-bandas2/' + color
    f = Image.open(base + '-fondo-1200.webp').convert('RGBA')
    f = f.resize((w, round(f.height * w / f.width)), Image.LANCZOS)
    y = (f.height - h) // 3
    foto = f.crop((0, y, w, y + h))
    k = silicona[0] / 70
    pegar(foto, base + '-silicona-1200.webp', *silicona, DISPOSITIVO[color], k)
    pegar(foto, base + '-nylon-1200.webp', *nylon, 0.62, k)
    foto.convert('RGB').save(f'img/{destino}-{color}.webp', quality=calidad, method=6)
    return foto.convert('RGB')


for color in DISPOSITIVO:
    # 72 px en pantalla, a 3x. (ancho, x, y) de cada correa.
    armar(color, 216, 216, (70, 66.96, 83.16), (63, 149.04, 83.16), 'dos-correas', 84)
    # 318 x 150 px en pantalla, a 2,8x.
    ancha = armar(color, 900, 424, (176, 318, 206), (158, 590, 206), 'tu-banda', 80)
    ancha.save(f'img/correo-banda-{color}.jpg', quality=82, optimize=True, progressive=True)
