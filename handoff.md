# SendIt! - Handoff

## Estado actual

La app en `app/` usa Next.js para la interfaz y WebRTC DataChannel para transferir texto/archivos directamente. `scripts/server.mjs` monta Next y el WebSocket de señalización en un solo proceso/origen (`/signal`), además de `/health`, `/ice-servers` y endpoints push. El backend reenvía SDP/ICE, genera credenciales TURN temporales y nunca recibe el contenido del envío.

El canal de datos WebRTC negocia DTLS. No se implementó cifrado adicional a nivel de aplicación ni verificación de identidad firmada. El ID del dispositivo tiene formato legible `adjetivo-nombre` (por ejemplo `flaming-strawberry`) y funciona como un secreto bearer: compartirlo permite que alguien intente iniciar una conexión.

El ID no se crea al abrir la app: el usuario debe pulsar «Generar ID». El ID elegido se guarda en `localStorage` y, al recargar, la interfaz ofrece «Usar ID guardado (...)» sin activarlo automáticamente. Enviar o activar push exige un ID activo.

Los datos recibidos se ensamblan en memoria del navegador y se ofrecen como descarga. Archivos muy grandes pueden consumir mucha memoria. El servidor push guarda suscripciones solo en RAM; al reiniciar, los navegadores deben re-registrarlas. Push avisa de un intento, pero no entrega mensajes/archivos offline.

Supabase y las rutas de almacenamiento/descarga en el servidor se quitaron del código. Los datos preexistentes en `app/data/` se dejaron intactos por precaución y esa carpeta quedó ignorada por Git.

## Archivos

- `app/src/app/page.tsx` — IDs guardados localmente, WebRTC, envío/recepción y alta de push.
- `app/src/app/globals.css` — sistema visual (tinta + cobre) y layout app-shell móvil.
- `app/src/app/layout.tsx` — metadata y `viewport` con `viewport-fit=cover`.
- `app/scripts/server.mjs` — servidor integrado de Next + señalización.
- `app/scripts/signaling.mjs` — WebSocket, Web Push y credenciales ICE/TURN efímeras.
- `app/Dockerfile`, `app/docker-compose.yml`, `app/Caddyfile` — despliegue de una réplica con TLS y coturn opcional.
- `app/public/sw.js` — notificación genérica y apertura de la app.
- `app/.env.example` — STUN, TURN, VAPID y dominio para despliegue.
- `app/src-tauri/tauri.conf.json` — objetivo de empaquetado Linux AppImage.

## Diseño

Sistema visual "tinta + cobre": fondo `#0b0d14`, superficies `#11141c`/`#1a1e28`, texto `#eef0f5`/`#a3a9b8`/`#7a8296`, acento cobre `#e08d4f`. Sin glassmorphism ni tarjetas repetitivas. El selector compacto de dispositivos aparece encima del título de envío; el indicador de conexión aparece en el encabezado.

## Layout móvil (PWA instalada)

Por debajo de 768px la app usa un shell nativo, no una página web estrecha:

- Cabecera fija de 52px con el wordmark y el estado de señalización.
- Barra inferior fija de 62px con tres pestañas: Enviar, Dispositivos y Recibido. Cada pestaña muestra una sola vista; el contenido no se desplaza en scroll largo.
- Solo `.app-frame` hace scroll (`overflow-y:auto`), entre cabecera y barra de pestañas.
- `100dvh`, `env(safe-area-inset-*)` y `viewport-fit=cover` para notch y barras del sistema.
- Controles con `min-height:44px` y `font-size:16px` para evitar zoom de iOS; estado `:active` en cada elemento pulsable.
- Sin scroll horizontal a 360px ni 390px.
- El selector de destino permanece dentro del formulario de envío y sus tarjetas se desplazan horizontalmente en móvil.

En escritorio (>=768px) la barra de pestañas se oculta y se recupera la rejilla de dos columnas: compositor a la izquierda, panel de dispositivos a la derecha.

## Desarrollo local

1. Copiar `.env.example` como `.env.local`.
2. Ejecutar `npm run dev`; Next y señalización comparten `http://localhost:3000`.
3. Abrir la app en dos perfiles/dispositivos, generar IDs y guardar el del receptor como destino.

Para producción, `Dockerfile` + Compose ejecutan una sola réplica Node detrás de Caddy, que proporciona HTTPS/WSS. `docker compose up -d --build` levanta la web. Para redes restrictivas, configura `TURN_SHARED_SECRET` y activa `docker compose --profile turn up -d --build`; abre UDP 3478 y 49160-49200 y define `TURN_EXTERNAL_IP`. Sin TURN algunas redes no podrán establecer WebRTC. No desplegar como serverless/múltiples réplicas sin un backend compartido: el mapa de peers está en memoria.

## Push

Generar claves con `npx web-push generate-vapid-keys` y configurar `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT` en el proceso integrado. Push requiere HTTPS (excepto localhost) y permiso del usuario. La notificación no contiene el texto ni el archivo.

## Pendiente antes de producción

- Señalización autenticada, límites antiabuso y persistencia/rotación de suscripciones push.
- Manejo de colisiones de ofertas WebRTC y pruebas automatizadas entre navegadores.
- Monitorizar y dimensionar el relay TURN: retransmite contenido DTLS cifrado y revela metadatos de conexión.
- Guardado en disco local del destinatario para archivos grandes (File System Access API donde exista) y límites de memoria para el fallback web.
- Confirmación explícita de recepción y claves de dispositivo rotables.
- Tauri: coordinar el arranque del servicio y definir cómo el escritorio conecta a la URL pública; la configuración AppImage previa aún no integra este backend como servicio.

## Monetización sugerida

- Donaciones voluntarias con Ko-fi, Buy Me a Coffee o GitHub Sponsors; la transferencia directa básica permanece gratuita.
- Aporte recurrente para mantener un servicio de señalización/push público o financiar TURN. Explicar que STUN/TURN implica infraestructura y metadatos de conexión.
- No cobrar por almacenamiento/entrega offline a menos que se diseñe explícitamente un buzón cifrado con retención y costos transparentes.
