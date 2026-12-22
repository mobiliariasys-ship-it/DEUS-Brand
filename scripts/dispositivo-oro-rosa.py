#!/usr/bin/env python3
"""Dispositivo oro rosa («Gold Rose») en la banda rosada (pedido del dueño, 18-dic-2026).

Ya no se usa (22-dic-2026): la rosada se rehace con scripts/portada-rosada-gold.py,
cuyas bandas ya traen el dispositivo oro rosa. No correrlo sobre la rosada nueva.

La rosada se vende con el dispositivo oro rosa, pero la foto trae el marco
negro. Este paso lo pinta DESPUÉS de recolorear-portada.py, que necesita el
marco negro para encontrarlo (barra_del_marco, bordes_rectos...): si se vuelve
a correr ese script, correr este después.

Cómo: en el recorte de la silicona rosada (hero-bandas2/rosada-silicona-1200)
encuentra el marco (lo único oscuro de la correa) y lo pinta con un degradé
oro rosa que sigue las luces de la foto: lo más claro del negro (los filos del
marco) queda como brillo y lo más oscuro como sombra, más un reflejo en
diagonal de metal pulido. Las letras DEUSBAND quedan grabadas en un tono más
oscuro. El mismo cambio se suma a la portada (donde el recorte va pegado,
BANDAS_HERO), a las versiones de 800 y a la miniatura del checkout: así la
foto quieta y las bandas que se mecen calzan.

Uso: python3 scripts/dispositivo-oro-rosa.py [carpeta img]
"""
import json
import re
import sys

import numpy as np
from PIL import Image, ImageFilter

# Oro rosa: de la sombra al brillo. Tomado de la imagen de referencia del
# dueño (cara champaña, costados cobrizos) un poco más rosado, como pide.
PALETA = [
    (0.00, (120, 72, 58)),
    (0.30, (174, 112, 92)),
    (0.55, (214, 156, 132)),
    (0.78, (240, 200, 178)),
    (1.00, (255, 238, 224)),
]
GRABADO = 0.52      # las letras: el oro rosa de abajo, oscurecido
FILO = 0.42         # el borde de afuera del marco, contra la correa
PARED = 0.36        # la pared de adentro del marco: oro rosa en sombra


def lum(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def morfo(m, filtro, n):
    im = Image.fromarray((m * 255).astype(np.uint8))
    return np.asarray(im.filter(filtro(n))) > 127


def suave(a):
    """Desenfoque chico (1-2-1 en cada eje)."""
    p = np.pad(a, 1, mode='edge')
    a = (p[:-2, 1:-1] + 2 * p[1:-1, 1:-1] + p[2:, 1:-1]) / 4
    p = np.pad(a, 1, mode='edge')
    return (p[1:-1, :-2] + 2 * p[1:-1, 1:-1] + p[1:-1, 2:]) / 4


def paleta(s):
    s = np.clip(s, 0, 1)
    xs = [p[0] for p in PALETA]
    return np.stack([np.interp(s, xs, [p[1][i] for p in PALETA]) for i in range(3)], -1)


def marco(L, rg, A):
    """Filas y columnas del marco: la corrida más larga de filas con oscuro.

    Oscuro y sin rosado: las sombras de los agujeros de la correa también son
    oscuras, pero rosadas (rojo - verde de 30 a 45; el marco, cerca de 0)."""
    osc = (L < 110) & (rg < 14) & (A > 128)
    filas = osc.sum(1) >= 6
    mejor, ini = (0, 0), None
    for y, f in enumerate(list(filas) + [False]):
        if f and ini is None:
            ini = y
        elif not f and ini is not None:
            if y - ini > mejor[1] - mejor[0]:
                mejor = (ini, y)
            ini = None
    y0, y1 = mejor
    xs = np.nonzero(osc[y0:y1].any(0))[0]
    return y0, y1, xs.min(), xs.max() + 1, osc


def ventana(L, rg, y0, y1, x0, x1):
    """La abertura del marco: desde el centro hacia cada lado hasta dar con el
    marco (oscuro y poco rosado, o gris). Las sombras de los agujeros y de la
    correa son oscuras pero rosadas: no cortan."""
    es_marco = ((L < 80) & (rg < 25)) | ((rg < 15) & (L < 200))
    cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
    fil = np.zeros(L.shape, bool)
    col = np.zeros(L.shape, bool)
    izq, der = {}, {}
    for y in range(y0, y1):
        if es_marco[y, cx]:
            continue
        l = cx
        while l > x0 and not es_marco[y, l - 1]:
            l -= 1
        r = cx
        while r < x1 - 1 and not es_marco[y, r + 1]:
            r += 1
        izq[y], der[y] = l, r
    arr, aba = {}, {}
    for x in range(x0, x1):
        if es_marco[cy, x]:
            continue
        t = cy
        while t > y0 and not es_marco[t - 1, x]:
            t -= 1
        b = cy
        while b < y1 - 1 and not es_marco[b + 1, x]:
            b += 1
        arr[x], aba[x] = t, b
    # Mediana de 7 vecinos: un píxel suelto no muerde el borde.
    def parejo(d):
        k = sorted(d)
        return {i: int(np.median([d[j] for j in k[max(0, n - 3):n + 4]])) for n, i in enumerate(k)}
    izq, der, arr, aba = parejo(izq), parejo(der), parejo(arr), parejo(aba)
    for y in izq:
        fil[y, izq[y]:der[y] + 1] = True
    for x in arr:
        col[arr[x]:aba[x] + 1, x] = True
    return fil & col


def pintar(C):
    """Devuelve el cambio (nuevo - viejo) del RGB del recorte, mismo tamaño."""
    rgb, A = C[..., :3], C[..., 3]
    L = lum(rgb)
    rg = rgb[..., 0] - rgb[..., 1]
    y0, y1, x0, x1, osc = marco(L, rg, A)
    caja = np.zeros_like(osc)
    caja[y0:y1, x0:x1] = True
    # El marco: lo oscuro más los brillos grises del metal (sin rosado).
    gris = (rg < 9) & (L < 215) & (A > 128)
    M = (osc | gris) & caja
    ancho = x1 - x0
    # Barras de arriba y de abajo: filas casi enteras de oscuro. Ahí se rellena
    # de punta a punta (las letras van dentro de la de abajo).
    barras = np.zeros_like(M)
    for y in range(y0, y1):
        xs = np.nonzero(M[y])[0]
        if len(xs) and M[y].sum() >= 0.5 * ancho:
            barras[y, xs.min():xs.max() + 1] = True
    M = morfo(morfo(M | barras, ImageFilter.MaxFilter, 3), ImageFilter.MinFilter, 3)
    # La ventana del marco (donde se ve la correa): de ahí para afuera todo es
    # metal y para adentro todo es correa. Pegada al borde de arriba la correa
    # va en sombra (gris rosado) y se confundía con el marco: el filo de adentro
    # quedaba disparejo y con rayas negras (lo vio el dueño el 18-dic).
    adentro = ventana(L, rg, y0, y1, x0, x1)
    # Lo que rodea la ventana es marco aunque traiga algo de rosado (el filo
    # oscuro donde la correa entra por debajo).
    M = (M | (morfo(adentro, ImageFilter.MaxFilter, 7) & caja & (A > 128))) & ~adentro
    forma = morfo(M | adentro, ImageFilter.MinFilter, 3)
    nucleo = (forma & ~adentro & (A > 128)) | (M & (rg < 6))
    anillo = morfo(M, ImageFilter.MaxFilter, 3) & ~nucleo & caja & ~adentro
    negro = np.median(L[nucleo & ~barras]) if (nucleo & ~barras).any() else 35.0
    alrededor = caja & ~morfo(M, ImageFilter.MaxFilter, 9) & (A > 250)
    banda = np.median(L[alrededor]) if alrededor.any() else 218.0
    # Letras: lo claro dentro de la barra de abajo (la de arriba no tiene).
    abajo = barras.copy()
    abajo[:y0 + (y1 - y0) // 2] = False
    if abajo.any():
        claras = np.percentile(L[abajo], 97)
        t = np.clip((L - negro - 18) / max(claras - negro - 18, 1), 0, 1) * abajo
    else:
        t = np.zeros_like(L)
    # Luces del marco (sin las letras): del negro más hondo al filo más claro.
    # Suavizadas: el negro de la foto trae bloques de compresión que, vueltos
    # brillo, se verían como manchas.
    Ls = suave(L)
    base = nucleo & (t < 0.05)
    lo, hi = np.percentile(Ls[base], [3, 98])
    v = np.clip((Ls - lo) / max(hi - lo, 1), 0, 1)
    yy, xx = np.mgrid[0:L.shape[0], 0:L.shape[1]].astype(float)
    u = ((xx - x0) / ancho) * 0.45 + ((yy - y0) / (y1 - y0)) * 0.55
    reflejo = 0.13 * np.cos((u - 0.18) * 2 * np.pi) - 0.04 * u
    s = np.minimum(0.50 + 0.45 * v + reflejo, 0.93)
    pared = morfo(adentro, ImageFilter.MaxFilter, 7) & ~adentro
    s = np.where(pared, np.minimum(s, PARED + 0.5 * reflejo + 0.12), s)
    oro = paleta(s)
    oro = oro * (1 - t[..., None]) + paleta(s * 0.9) * GRABADO * t[..., None]
    nuevo = rgb.copy()
    nuevo[nucleo] = oro[nucleo]
    # Borde: mezcla del marco con la correa según cuán oscuro era el píxel.
    a = np.clip((banda - L) / max(banda - negro, 1), 0, 1)
    filo = paleta(np.full(L.shape, FILO) + reflejo)
    # Solo lo bien oscuro: las sombras de los agujeros de la correa pegados al
    # marco no son marco.
    borde = anillo & (a > 0.3) & (rg < 18)
    nuevo[borde] = rgb[borde] + a[borde, None] * (filo[borde] - negro)
    return np.clip(nuevo, 0, 255) - rgb, (y0, y1, x0, x1)


def achicar(D, ancho, alto):
    """Achica un mapa de cambios (float, 3 canales) igual que las fotos."""
    return np.stack([np.asarray(Image.fromarray(D[..., i].astype(np.float32), 'F')
                                .resize((ancho, alto), Image.LANCZOS)) for i in range(3)], -1)


def sumar(ruta, D, calidad, alfa=None):
    im = Image.open(ruta)
    modo = 'RGBA' if im.mode == 'RGBA' or alfa is not None else 'RGB'
    a = np.asarray(im.convert(modo)).astype(float)
    a[..., :3] = np.clip(a[..., :3] + D, 0, 255)
    Image.fromarray(np.round(a).astype(np.uint8), modo).save(ruta, 'WEBP', quality=calidad, method=6)


def main(img):
    html = open('index.html', encoding='utf-8').read()
    hero = json.loads(re.search(r'var BANDAS_HERO = (\{.*?\});', html).group(1))['rosada']['silicona']
    rec = f'{img}/hero-bandas2/rosada-silicona-1200.webp'
    C = np.asarray(Image.open(rec).convert('RGBA')).astype(float)
    L = lum(C[..., :3])
    y0, y1, x0, x1, _ = marco(L, C[..., 0] - C[..., 1], C[..., 3])
    # El marco negro mide ~300 x 150 px. Si lo más grande que queda oscuro es
    # chico (el pasador de abajo), ya se pintó: no se toca nada.
    if y1 - y0 < 200 or x1 - x0 < 100:
        sys.exit('El marco de la rosada ya no está negro: ¿ya se pintó? No se cambia nada.')
    D, (y0, y1, x0, x1) = pintar(C)
    P = Image.open(f'{img}/portada/rosada-1200.webp')
    W, H = P.size
    bx, extra = int(round(hero['x'] * W)), int(round(-hero['y'] * H))
    # En la portada el recorte va pegado sobre el fondo: el cambio pesa según su alfa.
    Dp = np.zeros((H, W, 3))
    alfa = C[..., 3:] / 255
    Dp[0:C.shape[0] - extra, bx:bx + C.shape[1]] = (D * alfa)[extra:]
    calidad_portada = 93  # CALIDAD de recolorear-portada.py
    sumar(rec, D, 86)
    sumar(f'{img}/hero-bandas2/rosada-silicona-800.webp',
          achicar(D, *Image.open(f'{img}/hero-bandas2/rosada-silicona-800.webp').size), 86)
    sumar(f'{img}/portada/rosada-1200.webp', Dp, calidad_portada)
    sumar(f'{img}/portada/rosada-800.webp', achicar(Dp, *Image.open(f'{img}/portada/rosada-800.webp').size), calidad_portada)
    # Miniatura del checkout: la foto vieja (fondo gris) achicada, mismo encuadre.
    sumar(f'{img}/thumb-rosada.webp', achicar(Dp, *Image.open(f'{img}/thumb-rosada.webp').size), 90)
    print('marco', (x0 + bx, y0 - extra, x1 + bx, y1 - extra), 'en la portada de', W, 'x', H)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'img')
