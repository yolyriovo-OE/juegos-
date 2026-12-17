# Carrera Navideña

Juego navideño en tiempo real. Cualquier persona entra desde el celular con el link o el QR; no necesita cuenta.

- Jugadores: `https://TU-DOMINIO/`
- Pantalla para TV: `https://TU-DOMINIO/#tv`
- Anfitrión: `https://TU-DOMINIO/#anfitrion` (pide la clave `HOST_PIN`)

## Subirlo a Railway

1. Crea un repositorio en GitHub y sube todo el contenido de esta carpeta.
2. En Railway: **New Project → Deploy from GitHub repo** y elige el repositorio.
3. En el servicio, pestaña **Variables**, agrega `HOST_PIN` con la clave que quieras para el anfitrión.
4. En **Settings → Networking**, pulsa **Generate Domain**. Ese link es el del juego.
5. (Opcional) Para que la partida y las fotos no se borren si vuelves a desplegar: agrega un **Volume** montado en `/data` y la variable `DATA_DIR=/data`.

Con la CLI de Railway también sirve: `railway login`, `railway init` y `railway up` desde esta carpeta.

## Probarlo en tu computador

```
npm install
HOST_PIN=1234 npm start
```
Abre http://localhost:3000
