#!/usr/bin/env python3
"""Fotos principales de la negra y la gris sobre un fondo oscuro de su propio
color, como la rosada (pedido del dueño, 22-dic-2026: «ahora hacé lo mismo con
los dos colores en su propio color»).

La rosada pasó a grafito rosado (scripts/portada-rosada-gold.py). Este script
hace lo mismo con las otras dos, por capas:
  - fondo: grafito negro para la negra y el azul de la página para la gris, con
    un brillo suave detrás de las bandas para que se despeguen del fondo (desde el
    23-dic-2026 la negra lleva una luz celeste glaciar amplia: en el celular la
    banda negra se perdía en el grafito casi negro);
  - textos e íconos: los de la foto original, pintados claros;
  - bandas: las mismas recortadas de hoy (img/hero-bandas2), en el mismo lugar
    (BANDAS_HERO de index.html), con el borde limpio (sin el claro del fondo
    viejo) y la sombra que les pone la web.
Escribe img/portada/{c}-{800,1200}.webp, img/hero-bandas2/{c}-{fondo,silicona,
nylon}-{800,1200}.webp e img/thumb-{c}.webp (los recortes de las bandas solo si
la salida es otra carpeta: en img ya están limpios). Las bandas no cambian de
lugar, así que BANDAS_HERO queda igual.

Uso (desde la raíz del repo):
    python3 scripts/portada-oscura.py [negra|gris ...] [salida]
"""
import importlib.util
import json
import os
import re
import sys

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

AQUI = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('rosada', os.path.join(AQUI, 'portada-rosada-gold.py'))
pg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pg)
rp = pg.rp

ORIGINALES = {'negra': 'img/img-afadcb86.webp', 'gris': 'img/img-80cd4240.webp'}
# Mismas llaves que las VARIANTES de la rosada (degradé, brillo detrás de las
# bandas, texto, sombra). La sombra es la misma que les pone la web al mecerse
# (.sl-banda img en index.html).
VARIANTES = {
    # Grafito con luz glaciar (23-dic-2026, la opción 11 de 14 que eligió el
    # dueño: «se ve muy oscuro el fondo y se pierden las bandas»). Los textos
    # siguen sobre el lado oscuro y detrás de las bandas va una luz amplia del
    # celeste de la tienda (#9dd7f4), para que la banda negra se despegue.
    # Antes (22-dic): izq=(26, 28, 33), der=(50, 54, 62), halo=(112, 120, 134), halo_k=0.50.
    'negra': dict(izq=(22, 27, 35), der=(40, 50, 64), halo=(157, 215, 244), halo_k=0.70,
                  halo_x=0.79, halo_y=0.45, halo_rx=0.36, halo_ry=0.85, halo_caida=1.3,
                  texto=(242, 244, 248), sombra=(4, 5, 8), sombra_a=0.45, luces=0),
    # Azul de la página (26-dic-2026, opción 2 de 3 que eligió el dueño: con la paleta Glaciar «ese fondo
    # gris queda raro»). El lado de los textos es el mismo azul de las tarjetas (#1c2735), así la foto se
    # funde con la página, y detrás de las bandas va un resplandor azul acero: ni tan oscuro que se pierda
    # la banda negra ni tan claro que se pierda el nylon gris.
    # Antes (22-dic): izq=(54, 57, 63), der=(80, 84, 92), halo=(126, 131, 140), halo_k=0.30.
    'gris': dict(izq=(28, 39, 53), der=(35, 49, 66), halo=(112, 136, 160), halo_k=0.66,
                 halo_x=0.77, halo_y=0.45, halo_rx=0.33, halo_ry=0.80, halo_caida=1.3,
                 texto=(244, 247, 251), sombra=(4, 5, 8), sombra_a=0.45, luces=0),
}
THUMB = (177, 193)


def bandas_hero():
    html = open('index.html', encoding='utf-8').read()
    return json.loads(re.search(r'var BANDAS_HERO = (\{.*?\});', html).group(1))


def limpiar(im):
    """El borde de cada banda toma el color de la banda (no el del fondo claro viejo)."""
    a = np.asarray(im.convert('RGBA')).astype(float)
    dentro = a[..., 3] >= 250
    _, (iy, ix) = ndi.distance_transform_edt(~dentro, return_indices=True)
    rgb = a[..., :3][iy, ix]
    return Image.fromarray(np.dstack([rgb, a[..., 3]]).clip(0, 255).astype(np.uint8), 'RGBA')


def procesar(c, conf, salida):
    v = VARIANTES[c]
    Aorig = np.asarray(Image.open(ORIGINALES[c]).convert('RGB')).astype(float)
    H, W, _ = Aorig.shape
    N = pg.fondo(H, W, v)
    out, x0 = pg.textos(Aorig, N, v['texto'])
    fondo_sin = out.copy()
    extra = max(round(-conf[p]['y'] * H) for p in ('silicona', 'nylon'))
    capa = Image.new('RGBA', (W, H + extra), (0, 0, 0, 0))
    os.makedirs(f'{salida}/hero-bandas2', exist_ok=True)
    for pieza in ('silicona', 'nylon'):
        im = limpiar(Image.open(f'img/hero-bandas2/{c}-{pieza}-1200.webp'))
        k = conf[pieza]
        im = im.resize((round(k['w'] * W), round(k['h'] * H)), Image.LANCZOS)
        capa.alpha_composite(im, (round(k['x'] * W), extra + round(k['y'] * H)))
        # Los recortes quedaron limpios el 22-dic-2026: si la salida es la misma
        # carpeta de donde se leen (img), no se vuelven a guardar, porque cada
        # pasada por WEBP con pérdida les quitaría un poco de calidad.
        if os.path.abspath(f'{salida}/hero-bandas2') == os.path.abspath('img/hero-bandas2'):
            continue
        im.save(f'{salida}/hero-bandas2/{c}-{pieza}-1200.webp', 'WEBP', quality=86, method=6)
        im.resize((max(1, round(im.width * 800 / W)), max(1, round(im.height * 800 / W))), Image.LANCZOS).save(
            f'{salida}/hero-bandas2/{c}-{pieza}-800.webp', 'WEBP', quality=86, method=6)
    alfa = np.asarray(capa.getchannel('A')).astype(float) / 255
    # Sombra como la de la web (drop-shadow 6px 5px 7px) con la foto a 358 px.
    k = W / 358
    s = np.asarray(Image.fromarray((alfa * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3.5 * k))).astype(float) / 255
    s = np.roll(np.roll(s, int(round(6 * k)), 1), int(round(5 * k)), 0)[extra:, :, None] * v['sombra_a']
    out = out * (1 - s) + np.array(v['sombra'], float) * s
    rgb = np.asarray(capa.convert('RGB')).astype(float)[extra:]
    alfa = alfa[extra:]
    out = out * (1 - alfa[..., None]) + rgb * alfa[..., None]
    os.makedirs(f'{salida}/portada', exist_ok=True)
    foto = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
    foto.save(f'{salida}/portada/{c}-1200.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    foto.resize((800, round(H * 800 / W)), Image.LANCZOS).save(f'{salida}/portada/{c}-800.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    foto.resize(THUMB, Image.LANCZOS).save(f'{salida}/thumb-{c}.webp', 'WEBP', quality=90, method=6)
    x1 = x0 + int(round((rp.ZONA[1] - rp.ZONA[0]) * W))
    assert abs(x0 / W - conf['placa']['x']) < 1e-3 and abs((x1 - x0) / W - conf['placa']['w']) < 1e-3
    pl = Image.fromarray(np.clip(fondo_sin[:, x0:x1], 0, 255).astype(np.uint8))
    pl.save(f'{salida}/hero-bandas2/{c}-fondo-1200.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    pl.resize((round(pl.width * 800 / W), round(H * 800 / W)), Image.LANCZOS).save(
        f'{salida}/hero-bandas2/{c}-fondo-800.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    print(c, 'listo')


if __name__ == '__main__':
    colores = [a for a in sys.argv[1:] if a in VARIANTES] or list(VARIANTES)
    resto = [a for a in sys.argv[1:] if a not in VARIANTES]
    salida = resto[0] if resto else 'img'
    conf = bandas_hero()
    for c in colores:
        procesar(c, conf[c], salida)
