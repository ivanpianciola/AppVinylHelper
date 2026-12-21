# VinylBPM

App personal de iOS que escucha la música por el micrófono (o una interfaz de audio USB) y muestra el BPM en tiempo real.

## Estructura

```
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

## Correr la app en tu iPhone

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
- **Luz verde**: destella en cada beat que predice la app. Si no cae con el bombo, no confíes en la lectura.
- **Candado**: congela el valor mostrado. **↺**: borra el historial al cambiar de disco.
- **TAP**: tap tempo manual, como referencia.

## Limitaciones conocidas

- Necesita unos 5 segundos de ritmo claro para la primera lectura, y unos 5 s para seguir un cambio brusco de tempo.
- Funciona mejor con música de bombo marcado (house, techno). Con breakbeats, swing o intros sin percusión es menos fiable: la confianza baja y la app no muestra valor en vez de inventarlo.
- Durante una mezcla con dos discos sonando lee el ritmo dominante.
- El micrófono del iPhone satura con volumen de club. Si el medidor de nivel se pone rojo, aleja el teléfono o usa una entrada de línea.
