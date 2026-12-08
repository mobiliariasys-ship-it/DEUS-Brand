# Despliegue: Frontend en Netlify + Backend en Render

## Parte 1 — Backend en Render

1. Sube el proyecto a un repositorio de GitHub (incluye todo MENOS `.env` y `node_modules`, que ya están en `.gitignore`).
2. Entra a https://render.com → **New** → **Web Service** → conecta tu repo.
3. Render detecta `render.yaml` automáticamente. Si no, usa:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. En **Environment** agrega estas variables (las mismas de tu `.env`):
   - `NODE_ENV` = `production`
   - `PUBLIC_KEY` = tu public key de MercadoPago
   - `ACCESS_TOKEN` = tu access token de MercadoPago
   - `PUBLIC_URL` = (déjala vacía por ahora; la llenas en el paso 6)
   - `ALLOWED_ORIGIN` = la URL de tu sitio Netlify, ej: `https://deusband.netlify.app`
   - (opcional) credenciales de couriers
5. Deploy. Render te dará una URL, ej: `https://deus-band-backend.onrender.com`
6. Vuelve a las variables de Render y pon `PUBLIC_URL` = esa URL. Redeploy.

## Parte 2 — Conectar el Frontend (Netlify)

1. Abre `index.html` y reemplaza la URL de ejemplo por la de Render:
   ```js
   window.DEUS_API_BASE = location.hostname.includes('localhost')
     ? ''
     : 'https://deus-band-backend.onrender.com';   // ← tu URL real de Render
   ```
2. Sube el cambio a Netlify (git push o arrastrar el archivo).

## Listo

- **Local:** `npm start` → todo apunta al backend local automáticamente.
- **Producción:** Netlify sirve el HTML y las llamadas van al backend en Render.

## Nota sobre el plan gratis de Render

El backend "se duerme" tras 15 min de inactividad. La primera petición tras dormir tarda ~30s en despertar. Para una tienda con tráfico bajo es aceptable; si necesitas que esté siempre activo, sube al plan de pago.

## Si un despliegue de Render se traba

Si en Render → Events un despliegue queda en "Building… / Awaiting logs" o
"Build not found" por más de 5 minutos, o "Manual Deploy" responde
"Internal Server Error", la falla es de Render y no del código (pasó el
14-10-2026, antes de una mantención suya). Qué hacer:

1. Cancelar el despliegue trabado.
2. Manual Deploy → Deploy latest commit.
3. Si sigue igual, esperar y reintentar más tarde, o escribir a soporte
   (Help → Contact support) con el link del despliegue.

Mientras tanto la web sigue funcionando con la última versión publicada.

## Métricas de solo lectura (para analizar la conversión)

El servidor tiene tres rutas que entregan **solo números** (visitas, embudo,
checkout, conducta, canales, ventas, utilidad y campañas), nunca nombres,
correos ni direcciones:

- `GET /admin/metricas`
- `GET /admin/metricas/utilidad?dias=7|14|30|iva`
- `GET /admin/metricas/anuncios`

Usan una clave aparte, `METRICAS_KEY`, que **no sirve para cambiar nada**. Para
activarlas:

1. Inventa una clave larga (por ejemplo, 30 letras y números al azar).
2. Render → servicio de la web → **Environment** → agrega `METRICAS_KEY` con esa clave.
3. En el entorno de Claude Code en la nube (Edit del entorno): agrega la misma
   clave como variable `DEUS_METRICAS_KEY` y, en Network access → Allowed
   domains, `deusbrand.cl`.

La clave va en la cabecera `X-Metricas-Key`, nunca en la URL:

    curl -H "X-Metricas-Key: $DEUS_METRICAS_KEY" https://deusbrand.cl/admin/metricas

Sin `METRICAS_KEY` en Render las rutas no existen (404).

## IA DEUS del panel: lectura de internet

La IA del panel busca y lee páginas web con las herramientas de búsqueda y
lectura web de Claude (corren en los servidores de Anthropic, con la misma
`ANTHROPIC_API_KEY`). Los martes, desde las 11, lee sobre un tema (Meta Ads,
competencia, ideas para vender más, lo que dice la gente…), guarda lo útil en
su biblioteca y deja ideas (solo gold o legendarias) que el dueño califica de
1 a 3 estrellas.

- La búsqueda web tiene que estar permitida en la consola de Anthropic
  (Settings → Capabilities, `https://platform.claude.com/settings/capabilities`).
  Si está apagada, la IA contesta igual sin internet y el panel lo avisa en 🧠.
- Costo: cada búsqueda ~US$0,01, más lo que lee. Tope diario de búsquedas.
- Variables opcionales en Render:
  - `ASISTENTE_WEB=no` apaga internet.
  - `ASISTENTE_MAX_BUSQUEDAS` (10): búsquedas por día.
  - `ASISTENTE_LECTURA_HORA` (11): hora de la lectura; `no` la apaga.
  - `ASISTENTE_LECTURA_DIAS` (martes): días que lee, separados por coma;
    `todos` = cada día.

### Ahorro (pedido del dueño, 8-dic-2026: «que gaste un 80% menos»)

Por defecto la IA del panel usa Sonnet (`ASISTENTE_MODELO`, antes Opus), hace
un solo informe al día a las 9 (`ASISTENTE_HORAS`, antes `9,13,17,21`), mira
las novedades como mucho 4 veces al día (`ASISTENTE_MAX_EVENTOS`, antes 20),
cada 2 h o a los 20 min si es urgente, tiene 30 turnos de chat al día
(`ASISTENTE_MAX_DIA`, antes 60) y piensa con esfuerzo medio como máximo. Si
en Render está puesta `ASISTENTE_MODELO` u otra de estas, manda la de Render:
bórrala para que valga el ahorro. Lo que gasta (estimado en dólares, por día y
por tipo de turno) sale en `gasto` de `/admin/metricas/ia-deus`. El chat de la
web (`services/chat.js`) no cambia: Haiku, y Sonnet solo para lo complejo.
