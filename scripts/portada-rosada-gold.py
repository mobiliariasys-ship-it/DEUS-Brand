#!/usr/bin/env python3
"""Foto principal de la banda rosada con las bandas «rose gold» nuevas y un fondo
rosado oscuro difuminado (pedido del dueño, 22-dic-2026).

El dueño encontró que las bandas de la imagen de anuncio rose gold (generada el
22-dic: correa rosada, dispositivo oro rosa y nylon rosado) se ven mejor que
las de la web, y que el rosado pastel del fondo no hacía contraste con ellas.
Este script rehace la rosada por capas:
  - fondo: un rosado oscuro difuminado (VARIANTES), con grano fino para que
    el WebP no arme escalones;
  - textos e íconos: los mismos de la foto original (img/img-rosada.webp),
    sacados con su borde suave y pintados claros para que se lean;
  - bandas: recortadas de la imagen generada (silicona y nylon por separado),
    al mismo alto que las de antes, alargadas arriba en espejo (cuelgan por
    encima de la foto) y con una sombra igual a la que les pone la web.
Escribe img/portada/rosada-{800,1200}.webp, img/hero-bandas2/rosada-{fondo,
silicona,nylon}-{800,1200}.webp e imprime el BANDAS_HERO.rosada nuevo.

Uso (desde la raíz del repo):
    python3 scripts/portada-rosada-gold.py <imagen-generada.png> [variante] [salida]
"""
import importlib.util
import json
import os
import sys

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

AQUI = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('recolorear', os.path.join(AQUI, 'recolorear-portada.py'))
rp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rp)

ORIGINAL = 'img/img-rosada.webp'   # 1178×1280: de acá salen los textos
# Por variante: degradé (izquierda, derecha), brillo detrás de las bandas,
# color del texto, sombra de las bandas y luces difuminadas (bokeh).
VARIANTES = {
    # El dueño descartó los fondos burdeo (22-dic-2026: «no me gusta el burdeo»).
    # 1. Rosa empolvado: rosado de tono medio, más oscuro que el pastel para que
    #    las bandas resalten, con los textos claros.
    'empolvado': dict(izq=(170, 112, 126), der=(178, 122, 136), halo=(198, 148, 160), halo_k=0.12,
                      texto=(250, 241, 243), sombra=(64, 24, 38), sombra_a=0.30, luces=0),
    # 2. Malva: un rosado más frío y grisáceo, con los textos claros.
    'malva': dict(izq=(118, 94, 112), der=(140, 114, 132), halo=(164, 140, 156), halo_k=0.18,
                  texto=(248, 240, 244), sombra=(36, 20, 32), sombra_a=0.32, luces=0),
    # 3. Grafito rosado: oscuro como el resto de la tienda (#262a33), con un
    #    toque rosado y un brillo suave detrás de las bandas; textos claros.
    'grafito': dict(izq=(44, 40, 48), der=(78, 64, 74), halo=(122, 96, 108), halo_k=0.45,
                    texto=(246, 234, 237), sombra=(14, 10, 16), sombra_a=0.36, luces=0),
}
# Dónde iban las bandas (BANDAS_HERO.rosada de antes): se mantiene el centro y el alto.
CENTRO = {'silicona': 0.5798 + 0.16553 / 2, 'nylon': 0.76655 + 0.15365 / 2}
ARRIBA = 0.07031          # cuánto cuelgan por encima de la foto (fracción del alto)
PUNTA = 0.965             # dónde termina la punta de la silicona (fracción del alto)
# Columnas de cada banda en la imagen generada (1328 de ancho) y su borde real.
COLS = {'silicona': (760, 990), 'nylon': (1026, 1189)}
MARGEN = 6                # px de aire a cada lado del recorte (a la escala de la foto)


def mascara(A, pieza):
    R, G, B = A[..., 0], A[..., 1], A[..., 2]
    # Rosado = rojo sobre verde sin tirar a amarillo (el fondo de la tienda es beige).
    p = (R - G) - 0.8 * np.maximum(G - B, 0)
    # Se mira un poco más ancho (8 px por lado, siempre vacíos) para que el
    # recorte tenga aire aunque la banda llegue al borde de su zona.
    x0, x1 = COLS[pieza]
    m = np.zeros((A.shape[0], x1 - x0 + 16), bool)
    m[:, 8:-8] = ndi.binary_opening(p[:, x0:x1] > 17, iterations=1)
    x0 -= 8
    lab, k = ndi.label(m)
    if k > 1:
        m = lab == (1 + int(np.argmax(ndi.sum(m, lab, range(1, k + 1)))))
    m = ndi.binary_fill_holes(m)
    lleno = np.zeros_like(m)
    for y in range(m.shape[0]):
        xs = np.where(m[y])[0]
        if len(xs):
            lleno[y, xs[0]:xs[-1] + 1] = True
    return lleno, x0


def recorte(A, pieza, escala, extra):
    """Banda con fondo transparente, a la escala de la foto y alargada arriba."""
    m, x0 = mascara(A, pieza)
    ys, xs = np.where(m)
    C = A[:ys.max() + 3, x0 + xs.min() - 4:x0 + xs.max() + 5]
    M = m[:ys.max() + 3, xs.min() - 4:xs.max() + 5]
    # Borde sin el gris del fondo: cada píxel del contorno toma el color del
    # píxel de adentro más cercano; el alfa sale de la máscara suavizada.
    dentro = ndi.binary_erosion(M, iterations=2)
    _, (iy, ix) = ndi.distance_transform_edt(~dentro, return_indices=True)
    C = C[iy, ix]
    alfa = ndi.gaussian_filter(M.astype(float), 0.8)
    rgba = np.dstack([C, alfa * 255]).clip(0, 255).astype(np.uint8)
    im = Image.fromarray(rgba, 'RGBA')
    w = round(im.width * escala)
    h = round(im.height * escala)
    im = im.resize((w, h), Image.LANCZOS)
    # Cuelga por encima de la foto: arriba, el comienzo de la banda en espejo.
    a = np.asarray(im)
    a = np.concatenate([a[:extra][::-1], a], axis=0)
    im = Image.fromarray(a, 'RGBA')
    # Aire a los lados (sin cambiar el alto).
    lienzo = Image.new('RGBA', (im.width + 2 * MARGEN, im.height), (0, 0, 0, 0))
    lienzo.alpha_composite(im, (MARGEN, 0))
    return lienzo


def fondo(H, W, v, semilla=7):
    yy, xx = np.mgrid[0:H, 0:W]
    x, y = xx / W, yy / H
    t = np.clip((x - 0.05) / 0.9, 0, 1)
    f = (t * t * (3 - 2 * t))[..., None]
    out = np.array(v['izq'], float) * (1 - f) + np.array(v['der'], float) * f
    # Halo más claro detrás de las bandas (difuminado, alargado en vertical).
    # Centro, tamaño y caída se pueden cambiar por variante (la negra, desde el
    # 23-dic-2026, lleva una luz glaciar más amplia); si no, los de siempre.
    d = (((x - v.get('halo_x', 0.77)) / v.get('halo_rx', 0.30)) ** 2
         + ((y - v.get('halo_y', 0.42)) / v.get('halo_ry', 0.62)) ** 2)
    halo = (np.exp(-d * v.get('halo_caida', 1.6)) * v['halo_k'])[..., None]
    out = out * (1 - halo) + np.array(v['halo'], float) * halo
    # Sombra suave abajo para dar piso.
    out *= (1 - 0.18 * np.clip((y - 0.55) / 0.45, 0, 1) ** 1.5)[..., None]
    if v['luces']:
        rng = np.random.default_rng(semilla)
        capa = np.zeros((H, W))
        for _ in range(v['luces']):
            cx, cy = rng.uniform(0.05, 1.0) * W, rng.uniform(0.02, 0.98) * H
            r = rng.uniform(0.06, 0.16) * W
            capa += np.exp(-(((xx - cx) ** 2 + (yy - cy) ** 2) / (r * r)) ** 2) * rng.uniform(0.4, 0.9)
        capa = ndi.gaussian_filter(capa, W * 0.015)
        capa = np.clip(capa, 0, 1)[..., None] * 0.34
        out = out * (1 - capa) + np.array([246, 196, 184], float) * capa
    return out + np.random.default_rng(semilla).normal(0, 0.6, (H, W, 1))


def textos(Aorig, N, color):
    """Pega los textos e íconos de la foto original, en el color nuevo."""
    H, W, _ = Aorig.shape
    x0 = int(round(rp.ZONA[0] * W))
    izq = Aorig[:, :x0]
    bl = rp.lum(rp.fondo_textos(Aorig, x0))
    L = rp.lum(izq)
    tinta = np.percentile(L, 0.5)
    a_tinta = np.clip((bl - L - 8) / np.maximum(bl - tinta - 8, 1), 0, 1)[..., None]
    a_claro = np.clip((L - bl - 8) / np.maximum(250 - bl - 8, 1), 0, 1)[..., None]
    # Las letras de la original tapan ~82% por dentro y más en el borde: sobre
    # un fondo oscuro eso se veía como un contorno. Desde 0,8 tapan entero.
    a = np.clip(np.maximum(a_tinta, a_claro) / 0.8, 0, 1)
    out = N.copy()
    out[:, :x0] = N[:, :x0] * (1 - a) + np.array(color, float) * a
    return out, x0


def procesar(generada, variante, salida):
    v = VARIANTES[variante]
    Aorig = np.asarray(Image.open(ORIGINAL).convert('RGB')).astype(float)
    H, W, _ = Aorig.shape
    G = np.asarray(Image.open(generada).convert('RGB')).astype(float)
    N = fondo(H, W, v)
    out, x0 = textos(Aorig, N, v['texto'])
    fondo_sin = out.copy()
    m_sil, _ = mascara(G, 'silicona')
    escala = PUNTA * H / np.where(m_sil.any(1))[0].max()
    extra = round(ARRIBA * H)
    # La capa de las bandas incluye lo que cuelga por encima de la foto: así la
    # sombra (que baja unos píxeles) llega pareja hasta el borde de arriba.
    capa = Image.new('RGBA', (W, H + extra), (0, 0, 0, 0))
    conf = {}
    os.makedirs(f'{salida}/hero-bandas2', exist_ok=True)
    for pieza in ('silicona', 'nylon'):
        im = recorte(G, pieza, escala, extra)
        x = round(CENTRO[pieza] * W - im.width / 2)
        conf[pieza] = {'x': round(x / W, 5), 'w': round(im.width / W, 5),
                       'y': round(-extra / H, 5), 'h': round(im.height / H, 5)}
        im.save(f'{salida}/hero-bandas2/rosada-{pieza}-1200.webp', 'WEBP', quality=86, method=6)
        im.resize((max(1, round(im.width * 800 / W)), max(1, round(im.height * 800 / W))), Image.LANCZOS).save(
            f'{salida}/hero-bandas2/rosada-{pieza}-800.webp', 'WEBP', quality=86, method=6)
        capa.alpha_composite(im, (x, 0))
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
    foto.save(f'{salida}/portada/rosada-1200.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    foto.resize((800, round(H * 800 / W)), Image.LANCZOS).save(f'{salida}/portada/rosada-800.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    x1 = x0 + int(round((rp.ZONA[1] - rp.ZONA[0]) * W))
    pl = Image.fromarray(np.clip(fondo_sin[:, x0:x1], 0, 255).astype(np.uint8))
    pl.save(f'{salida}/hero-bandas2/rosada-fondo-1200.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    pl.resize((round(pl.width * 800 / W), round(H * 800 / W)), Image.LANCZOS).save(
        f'{salida}/hero-bandas2/rosada-fondo-800.webp', 'WEBP', quality=rp.CALIDAD, method=6)
    conf['placa'] = {'x': round(x0 / W, 5), 'w': round((x1 - x0) / W, 5)}
    print(json.dumps(conf, separators=(',', ':')))
    return conf


if __name__ == '__main__':
    generada = sys.argv[1]
    variante = sys.argv[2] if len(sys.argv) > 2 else 'empolvado'
    salida = sys.argv[3] if len(sys.argv) > 3 else 'img'
    procesar(generada, variante, salida)
