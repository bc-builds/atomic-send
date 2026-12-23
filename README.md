<img src="ui/logo.svg" width="120" alt="Logo de Atomic Send">

# Atomic Send

Pasa fotos, vídeos y archivos entre todos tus aparatos por la wifi. No se sube nada a internet y no hacen falta cuentas.

El programa va en un **ordenador**. Los demás (móviles, tabletas, otros ordenadores) entran escaneando un QR: se abre en su
navegador, sin instalar nada. Todos pueden mandarse cosas entre todos.

- **Varios a la vez.** Eliges a quién va cada cosa: a uno, a varios o a todos.
- Lo que llega al ordenador se guarda en `Descargas/Atomic Send`. Nunca pisa un archivo que ya exista.
- En el móvil: «Guardar», «Ver» sin guardarlo, o todo de golpe en un zip.
- También se puede arrastrar a la ventana o pegar con Ctrl+V.

## Windows

`Atomic-Send-….exe` es portátil: se abre con doble clic, sin instalar, y vale llevarlo en un USB. La primera vez Windows pregunta por el
cortafuegos: hay que darle a **Permitir**, o los móviles no llegarán.

## Límites

- Todos tienen que estar en la misma wifi. Las de invitados, hoteles o institutos a veces no dejan que los aparatos se vean:
  ahí sirve compartir internet desde un móvil y conectar el ordenador a él.
- En el móvil la página tiene que seguir abierta mientras manda. Si se corta, hay que volver a mandarlo.
- Va por http, sin cifrar: el código impide que entre otro, pero úsalo en redes de confianza.

## Por dentro

- `src/centro.ts`: el servidor por el que pasa todo. `src/main.ts`: la app de escritorio (Electron).
- `ui/`: la misma interfaz para el ordenador y el móvil. `ui/puente.ts` es lo que cambia entre uno y otro.

      npm install
      npm start
      npm test        # en Linux sin pantalla: LANG=C.UTF-8 xvfb-run npm test
      npm run dist    # el .exe, en salida/

## Créditos

Electron, qrcode-generator, yazl y la fuente JetBrains Mono (OFL).
