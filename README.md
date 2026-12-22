# Logros del Realm

Web con el progreso de logros de cada jugador del Realm (pensada para el pack de BlazeandCave con más de 1000 logros, pero vale para cualquier datapack de logros).

Funciona sola: **cada media hora**, GitHub Actions descarga el mundo del Realm, lee los logros de cada jugador y actualiza la web. Tu PC puede estar apagado.

## Puesta en marcha (una sola vez, unos 10 minutos)

> Tiene que hacerlo **el dueño del Realm**: solo el dueño puede descargar el mundo.

1. **Crea un repositorio público** en GitHub (por ejemplo `logros-realm`) y sube todo el contenido de esta carpeta (en la web: *Add file → Upload files*; arrastra también la carpeta `.github`).
   - Si el primer intento de *Actualizar logros* falla justo después de subir los archivos, es normal: todavía no has iniciado sesión.
2. **Crea la clave que cifra tu sesión:** *Settings → Secrets and variables → Actions → New repository secret*
   - Nombre: `CLAVE_SESION`
   - Valor: una contraseña larga inventada (no hace falta que la recuerdes).
3. **Activa la web:** *Settings → Pages → Source:* **GitHub Actions**.
4. **Inicia sesión con tu cuenta de Microsoft:** *Actions → Actualizar logros → Run workflow*.
   - Abre la ejecución, entra en el paso *Descargar mundo y calcular logros* y verás algo así:
     `INICIA SESIÓN: entra en https://www.microsoft.com/link y escribe el código ABCD1234`
   - Hazlo en el móvil o en el PC con la cuenta de Minecraft del dueño del Realm. Tienes unos 15 minutos.
5. Cuando termine, la web estará en `https://TU-USUARIO.github.io/logros-realm/` (el enlace sale también en *Settings → Pages*).

Desde ese momento se actualiza sola cada media hora y solo publica cuando alguien ha conseguido algo nuevo.

## Opcional

En *Settings → Secrets and variables → Actions → Variables*:

- `REALM_NOMBRE`: el nombre exacto del Realm, si tu cuenta tiene más de uno.
- `MC_VERSION`: la versión de Minecraft (p. ej. `26.3`) para los nombres de los logros vanilla. Si no la pones, se usa la última versión publicada.

## Cada cuánto se actualiza

Cada actualización encarga la siguiente. La espera entre una y otra se cambia en *Settings → Environments → espera → Wait timer* (minutos).
Para pararlo todo: *Actions → Actualizar logros → ··· → Disable workflow*.
Si una actualización falla, la cadena se para hasta la siguiente ejecución programada de GitHub o hasta que pulses *Run workflow*.

## Si algo falla

- **Te llega un correo de GitHub diciendo que ha fallado:** normalmente es que la sesión de Microsoft ha caducado (pasa si el proceso deja de ejecutarse varios días). Repite el paso 4.
- **La web tarda en reflejar un logro:** la descarga trae la última copia que tiene Realms, así que puede ir algo por detrás de lo que pasa en el juego.
- Los nombres de los logros del pack salen en el idioma que traiga el datapack. Los vanilla salen en español.

## Cómo funciona

- `scripts/actualizar.mjs`: inicia sesión (con la librería `prismarine-auth`), descarga el mundo con la API de Realms (`prismarine-realms`), saca `advancements/*.json` y los datapacks, y genera `docs/datos.js` y `docs/datos.json`.
- `scripts/procesar.mjs`: calcula categorías (las pestañas del menú de logros), totales y fechas, y guarda una foto diaria para la gráfica de progreso.
- `docs/index.html`: la web, que funciona sin servidor.
- La sesión se guarda **cifrada** en la caché de GitHub Actions, nunca en el repositorio.

La API de Realms no es oficial para este uso, así que si Mojang la cambia puede dejar de funcionar hasta que se actualicen las librerías.
