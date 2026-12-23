<img src="ui/logo.svg" width="120" alt="Logo de Atomic Send">

# Atomic Send

Pasa fotos, vídeos y archivos entre todos tus aparatos por la wifi. No se sube nada a internet y no hacen falta cuentas.

El programa va en un **ordenador**. Los demás (móviles, tabletas, otros ordenadores) entran escaneando un QR: se abre en su
navegador, sin instalar nada. En Android hay además una app. Todos pueden mandarse cosas entre todos.

- **Varios a la vez.** Eliges a quién va cada cosa: a uno, a varios o a todos.
- Lo que llega al ordenador se guarda en `Descargas/Atomic Send`. Nunca pisa un archivo que ya exista.
- En el móvil: «Guardar», «Ver» sin guardarlo, o todo de golpe en un zip.
- También se puede arrastrar a la ventana o pegar con Ctrl+V.

## Windows

`Atomic-Send-….exe` es portátil: se abre con doble clic, sin instalar, y vale llevarlo en un USB. La primera vez Windows pregunta por el
cortafuegos: hay que darle a **Permitir**, o los móviles no llegarán.

## Android

Android 10 o más nuevo. Con la app, frente a la página del navegador:

- **Compartir → Atomic Send** desde la galería o cualquier otra app. Con un solo aparato conectado lo manda directo; con más, pregunta a quién.
- Lo que te mandan se guarda solo (se quita en la propia app): fotos y vídeos a la galería, lo demás a `Descargas/Atomic Send`.
- Lo que está pasando sigue aunque cambies de app o apagues la pantalla. Para que empiece a llegarte algo nuevo tiene que estar abierta.

Para compilarla (JDK 17 o más nuevo y SDK de Android):

    npm install && npm run build
    cd android && ./gradlew assembleRelease

Para firmar siempre con la misma clave, crea `android/firma.properties` con `archivo`, `alias` y `clave`. No subas nunca ese archivo ni el `.jks`.

## Compilación automática

Con cada cambio, GitHub Actions (`.github/workflows/versiones.yml`) compila y prueba las dos apps: la de Windows abriéndola de verdad y la de
Android en un emulador. Los archivos quedan 7 días en la pestaña **Actions**. Con el secreto `FIRMA` (el mismo que en Atomic Convert) el APK
sale con tu firma; sin él, con una provisional.

## Límites

- Todos tienen que estar en la misma wifi. Las de invitados, hoteles o institutos a veces no dejan que los aparatos se vean:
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
