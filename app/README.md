SendIt transfers text and files between browsers over encrypted WebRTC. The server coordinates connections but does not store transfer contents.

## Ejecutar localmente

```sh
cp .env.example .env.local
npm install
npm run dev
```

La aplicación y la señalización quedan en el mismo origen. Abre `http://localhost:3000` en dos dispositivos/perfiles, genera un ID en cada uno y guarda el ID receptor como destino.

## Publicar con Docker y HTTPS

Requisitos: un servidor Linux con Docker Compose, un dominio con DNS `A/AAAA` apuntando al servidor y los puertos TCP `80`/`443` accesibles. Caddy termina TLS automáticamente; la actualización WebSocket queda encaminada por el mismo proxy.

1. Copia `.env.example` a `.env` y cambia `DOMAIN` por tu dominio real. Deja `NEXT_PUBLIC_SIGNAL_URL` vacío para que API y WSS usen el mismo dominio.
2. Para que funcione también tras NAT/firewalls, define `TURN_URL=turn:$DOMAIN:3478?transport=udp`, un `TURN_SHARED_SECRET` aleatorio y `TURN_EXTERNAL_IP` con la IP pública del host. Abre UDP `3478` y `49160-49200` en el firewall/proveedor y ejecuta `docker compose --profile turn up -d --build`. El coturn incluido usa el mismo secreto y emite credenciales temporales. Si ya tienes un proveedor TURN, usa su URL y secreto compartido en vez del perfil `turn`. STUN por sí solo no funciona en todas las redes.
3. Opcionalmente configura claves VAPID para notificaciones. Push solo avisa; no almacena ni entrega contenido cuando el destinatario está desconectado.
4. Ejecuta `docker compose up -d --build` y abre `https://$DOMAIN`.

El backend es stateful: las conexiones WebSocket y los ID están en memoria. Mantén una sola réplica del servicio `app`; escalar horizontalmente requiere añadir un relay compartido y afinidad de conexiones. Las suscripciones Push también son volátiles y se re-registran desde el navegador tras reiniciar el proceso.

Comprueba el servicio con `https://$DOMAIN/health`. El endpoint `/ice-servers` emite credenciales TURN firmadas de corta duración y no-cache; nunca pongas `TURN_SHARED_SECRET` en variables `NEXT_PUBLIC_*` ni en el bundle del cliente.

## Configuración

- `STUN_URL`: URLs STUN separadas por coma; por defecto usa el servicio público de Google.
- `TURN_URL`: una o varias URLs TURN públicas, separadas por coma.
- `TURN_SHARED_SECRET`: secreto compartido con coturn para credenciales temporales HMAC-SHA1.
- `TURN_EXTERNAL_IP`: IP pública del host TURN; si el host está tras NAT usa `public/private`.
- `TURN_CREDENTIAL_TTL`: validez de credenciales en segundos, mínimo 300.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: notificaciones Web Push opcionales.
- `PORT`, `HOST`: puerto y dirección del servidor Node integrado; Docker usa `3000` y `0.0.0.0`.

## Limitaciones importantes

El ID es un secreto bearer: cualquiera que lo conozca puede intentar conectarse. El contenido no se almacena en el servidor y los archivos entrantes se ensamblan en memoria del navegador, por lo que archivos muy grandes pueden agotar memoria. Usa IDs difíciles de compartir fuera del destinatario previsto y protege el servidor/relay con límites de red y monitorización de tráfico.
