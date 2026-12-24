<img src="ui/logo.svg" width="120" alt="Logo de Atomic Send">

# Atomic Send

Transfiere fotos, vídeos y archivos entre todos tus dispositivos por la red wifi. Nada se sube a internet y no hacen falta cuentas.

El programa va en un **ordenador**. Los demás (móviles, tabletas, otros ordenadores) se conectan escaneando un código QR: se
abre en su navegador, sin instalar nada. En Android hay además una app. Cualquier dispositivo puede enviar a cualquier otro.

- **Varios a la vez.** Se elige el destino de cada archivo: uno, varios o todos los dispositivos.
- Lo que llega al ordenador se guarda en `Descargas/Atomic Send`. Nunca pisa un archivo que ya exista.
- En el móvil: «Guardar», «Ver» sin guardarlo, o todo junto en un ZIP.
- También se puede arrastrar a la ventana o pegar con Ctrl+V.

## Windows

`Atomic-Send-….exe` es portátil: se abre con doble clic, sin instalar, y se puede llevar en un USB. La primera vez Windows pregunta por el
cortafuegos: hay que seleccionar **Permitir**, o los móviles no podrán conectarse.

## Android

Android 10 o más nuevo. Con la app, frente a la página del navegador:

- **Compartir → Atomic Send** desde la galería o cualquier otra app. Con un solo dispositivo conectado se envía directamente; con más, pregunta el destino.
- Lo recibido se guarda automáticamente (se puede desactivar en la app): fotos y vídeos a la galería, lo demás a `Descargas/Atomic Send`.
- Las transferencias en curso continúan aunque cambies de app o apagues la pantalla. Para recibir algo nuevo, la app tiene que estar abierta.

Para compilarla (JDK 17 o más nuevo y SDK de Android):

    npm install && npm run build
    cd android && ./gradlew assembleRelease

Para firmar siempre con la misma clave, crea `android/firma.properties` con `archivo`, `alias` y `clave`. No subas nunca ese archivo ni el `.jks`.

## Versiones automáticas

Con cada cambio en `main`, GitHub Actions (`.github/workflows/versiones.yml`) compila las dos apps, las prueba (la de Windows abriéndola de verdad,
la de Android en un emulador) y publica una versión en [Releases](https://github.com/bc-builds/atomic-send/releases). Si algo falla, no publica.
El APK solo se publica si existe el secreto `FIRMA`: el zip con `firma.properties` y el `.jks`, en base64, igual que en Atomic Convert.

Las dos apps avisan cuando hay una versión nueva y abren la descarga. También se puede comprobar con **Buscar actualizaciones**, al final de la página. Solo si el repositorio es público: en privado GitHub no deja verla.

## Límites

- Todos tienen que estar en la misma wifi. Las de invitados, hoteles o institutos a veces no dejan que los dispositivos se vean:
  ahí sirve compartir internet desde un móvil y conectar el ordenador a él.
- En el navegador del móvil la página tiene que seguir abierta mientras manda. Si se corta, hay que volver a mandarlo.
- Va por http, sin cifrar: el código impide que entre otro, pero úsalo en redes de confianza.

## Por dentro

- `src/centro.ts`: el servidor por el que pasa todo. `src/main.ts`: la app de escritorio (Electron).
- `ui/`: la misma interfaz para el ordenador y el móvil. `ui/puente.ts` es lo que cambia entre uno y otro.
- `android/`: `Enlace.kt` habla con el ordenador; `MainActivity.kt` enseña la interfaz. `test/enlace.mjs` prueba el primero y `test/android.mjs` la app entera, en un emulador.

      npm install
      npm start
      npm test        # en Linux sin pantalla: LANG=C.UTF-8 xvfb-run npm test
      npm run dist    # el .exe, en salida/

## Créditos

Electron, qrcode-generator, yazl, [zxing-android-embedded](https://github.com/journeyapps/zxing-android-embedded) (Apache 2.0) y la fuente JetBrains Mono (OFL).
