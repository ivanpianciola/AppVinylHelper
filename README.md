# VinylBPM

Medidor de BPM en tiempo real por micrófono, pensado para usar desde el iPhone.

Hay dos versiones con el mismo algoritmo:

- **Web app** (`web/`): se abre en Safari y se agrega a la pantalla de inicio. No requiere Mac ni cuenta de desarrollador. **Es la versión principal.**
- **App nativa** (`App/` + `Sources/`): SwiftUI. Requiere Mac con Xcode para instalarla.

## Web app en el iPhone

1. Publica la carpeta `web/` en cualquier hosting con **https**, que Safari exige para usar el micrófono. Opciones gratuitas:
   - **GitHub Pages**: requiere repo público (o GitHub Pro). Settings › Pages › Source: *GitHub Actions*, y cada push a `main` publica solo (`.github/workflows/pages.yml`).
   - **Netlify** o **Cloudflare Pages**: funcionan con el repo privado. Conecta el repo, con directorio de publicación `web` y sin comando de build (`netlify.toml` ya lo configura).
2. Abre la URL (publicada en https://ivanpianciola.github.io/AppVinylHelper/; la ruta distingue mayúsculas) en **Safari**, toca *Compartir › Agregar a pantalla de inicio* y abre VinylBPM desde el ícono.
3. Toca **Escuchar** y acepta el permiso de micrófono.

Una vez abierta, funciona sin conexión (útil en clubes sin señal). Después de cambiar archivos, sube `VERSION` en `web/sw.js`.

Tests del motor JavaScript (el mismo algoritmo y las mismas tolerancias que la versión Swift):

```bash
cd web && node --test test/*.test.mjs
```

Para probarla en la computadora: `cd web && python3 -m http.server 8000` y abre http://localhost:8000 (localhost cuenta como contexto seguro).

### Limitaciones propias de la web app

- iOS corta el micrófono si bloqueas la pantalla o cambias de app. La app mantiene la pantalla encendida mientras escucha (iOS 16.4+); si se corta, avisa y basta con tocar Escuchar de nuevo.
- Instalada en la pantalla de inicio, iOS puede volver a pedir el permiso de micrófono en cada apertura.
- Safari no garantiza que se apliquen todas las opciones "sin procesamiento de voz" del micrófono. Si la lectura es peor que la esperada, prueba primero con el volumen más bajo y el teléfono más cerca del parlante.

## Estructura

```
web/                     Web app (HTML + JS, sin dependencias ni build)
  bpm-core.js            Port 1:1 del motor Swift
  app.js / worklet.js    Captura de micrófono (AudioWorklet) e interfaz
  test/                  Tests en Node con audio sintético
Package.swift            Paquete Swift con el motor (sin dependencias, compila en macOS/iOS/Linux)
Sources/BPMCore/         Detección de BPM
  OnsetDetector.swift    Audio → envolvente de ataques (graves / banda completa / agudos, ~200 cuadros/s)
  TempoEstimator.swift   Autocorrelación + "peine" de múltiplos + refinamiento subcuadro
  BPMDetector.swift      Streaming: ventana deslizante, mediana, detección de cambio de tema, fase del beat
  TapTempo.swift         Tap tempo por regresión lineal
  WAVReader.swift        Lector WAV para la herramienta de línea de comandos
Sources/bpm-cli/         Analiza un .wav desde la terminal (para validar con temas reales)
Tests/BPMCoreTests/      Tests con audio sintético (house con bombo, hats, bajo, ruido y crujido de vinilo)
App/                     App SwiftUI (iOS 17+)
```

## App nativa (opcional, requiere Mac)

Requisitos: Mac con Xcode 15 o posterior. Con un Apple ID gratuito alcanza para instalarla en tu propio iPhone; la firma vence cada 7 días y hay que reinstalarla.

```bash
brew install xcodegen
cd App && xcodegen        # genera VinylBPM.xcodeproj
open VinylBPM.xcodeproj
```

En Xcode: target **VinylBPM** › *Signing & Capabilities* › elige tu *Team*. Si el bundle id está tomado, cámbialo (`com.personal.vinylbpm`). Conecta el iPhone y dale a Run. El micrófono no funciona en el simulador: hay que probarla en el teléfono.

## Validar con temas reales (importante)

Los tests usan audio sintético, que es mucho más limpio que un vinilo grabado con el micrófono. Antes de confiar en la app, compara contra temas cuyo BPM conozcas:

```bash
afconvert -f WAVE -d LEI16 tema.mp3 /tmp/tema.wav     # convierte cualquier formato en Mac
swift run -c release bpm-cli /tmp/tema.wav            # rango 80–160
swift run -c release bpm-cli /tmp/tema.wav 90         # rango 90–180 (drum & bass, etc.)
swift test -c release -Xswiftc -enable-testing
```

## Cómo usarla

- **Rango**: siempre abarca una octava (máximo = 2 × mínimo). Así se evita la confusión entre mitad y doble: un tema a 174 se lee como 87 en el rango 80–160 y como 174 en 90–180. Elige el rango según el género.
- **Rápido / Preciso**: analiza 6 o 10 segundos. "Rápido" se adapta antes a un tema nuevo o a un movimiento del pitch; "Preciso" es más estable.
- **Destello**: aparece en cada beat que predice la app. Si no cae con el bombo, no confíes en la lectura.
- **AUTO | TAP**: Escuchar siempre arranca en AUTO (detección automática). Con 3 toques o más de TAP pasa a modo manual: el número grande (en naranja) es tu tap, el destello sigue tus toques y debajo se sigue viendo la lectura automática, para notar si mueves el pitch. Uno o dos toques no cambian el modo. AUTO vuelve a la detección. Al volver, AUTO aprende la diferencia entre su destello y tus toques (la demora del micrófono) y la corrige desde entonces; el ajuste se ve como "BPM · ajuste +N ms" y se guarda entre usos, por separado para cada entrada (micrófono, iRig, etc.), porque cada una tiene su propia demora (mediana de las últimas 3 calibraciones).
- **↺**: borra el historial al cambiar de disco y vuelve a AUTO.
- **Fijar A / escala A–B**: con el disco que suena medido, toca **Fijar A**. Pon CUE en el disco que entra (B): la escala muestra las rayas de A arriba (fijas) y las de B abajo, alineadas en la primera; si B va más rápido se juntan, si va más lento se separan (la diferencia se dibuja ×10). Cuando coinciden, todo se pone verde. El texto dice cuánto subir o bajar el pitch; el ojo lo oculta. **A ✕** suelta A.

### Diagnóstico
Abre la app con `?diag` al final de la dirección (`…/AppVinylHelper/?diag`). Aparece un botón amarillo **Grabar diagnóstico (30 s)**: con la app escuchando, graba el audio que entra y todo lo que la app calcula (cada lectura, toques, Fijar A). Al terminar, **Compartir diagnóstico** genera un `.wav` y un `.json` para analizarlos fuera del teléfono. Nada sale del iPhone salvo que lo compartas.

### Escuchar los auriculares por cable
Para medir el disco que tienes en CUE, la salida de auriculares del mixer puede entrar al iPhone por cable (con un divisor para seguir escuchando). Ojo con dos cosas:
- El adaptador USB-C a 3,5 mm del iPhone toma audio solo por el contacto de micrófono de un conector **TRRS** (4 contactos). Un cable estéreo común **TRS** (3 contactos, 2 anillos) no sirve: el iPhone sigue usando su micrófono interno. Hace falta un adaptador TRS a TRRS (tipo Rode SC4) o una interfaz tipo iRig.
- La salida de auriculares es mucho más fuerte que un micrófono: baja el volumen de auriculares hasta que el medidor de nivel no llegue al rojo.
- La app muestra qué entrada está usando ("Entrada: …"): así se ve si escucha por el cable.
- **⇅**: da vuelta la pantalla 180°.

## Limitaciones conocidas

- Necesita unos 5 segundos de ritmo claro para la primera lectura, y unos 5 s para seguir un cambio brusco de tempo.
- Funciona mejor con música de bombo marcado (house, techno). Con breakbeats, swing o intros sin percusión es menos fiable: la confianza baja y la app no muestra valor en vez de inventarlo.
- Durante una mezcla con dos discos sonando lee el ritmo dominante.
- El micrófono del iPhone satura con volumen de club. Si el medidor de nivel se pone rojo, aleja el teléfono o usa una entrada de línea.
