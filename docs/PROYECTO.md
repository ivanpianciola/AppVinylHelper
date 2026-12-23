# VinylBPM: estado del proyecto

Resumen completo para retomar el trabajo sin perder contexto. Última actualización: versión **v26**
(23/12/2026). Las reglas de textos, diseño y código están en `CLAUDE.md`.

## Qué es

Medidor de BPM en tiempo real para un DJ que pincha vinilo, pensado para usar desde el iPhone.

- **Versión principal:** web app (PWA) en `web/`, publicada en https://ivanpianciola.github.io/AppVinylHelper/
  (la ruta distingue mayúsculas). Se agrega a la pantalla de inicio desde Safari.
- **Versión nativa** en `App/` + `Sources/` (SwiftUI): quedó en lo básico de la v1 y requiere Mac para instalarse.
  Solo el motor (`Sources/BPMCore`) se mantiene igual al de la web.
- **Equipo del usuario:** iPhone con USB-C (iOS 18.7, Safari), mixer Pioneer DJM-450, interfaz IK Multimedia
  iRig Stream (entradas de línea RCA L/R, perilla LEVEL con luces LOW/OK/HIGH, interruptor LOOPBACK en OFF).
  Valida los BPM contra el contador del DJM-450: coinciden.

## Cómo se usa (funciones actuales)

- **Escuchar / Parar.** Parar solo pausa (no cierra el micrófono, para no pedir permiso otra vez); al volver a
  Escuchar se reabre la entrada si cambió algo o si era el micrófono del iPhone.
- **Rango** (60–120, 70–140, 80–160, 90–180: siempre una octava) y **Rápido/Preciso** (ventana de 6 o 10 s).
- **Número grande** (fluido según el espacio, unidades de contenedor), barra de confianza, "Estable/Ajustando",
  "Instantáneo" (lectura sin suavizar), historial (se oculta en pantallas bajas).
- **Destello** en cada beat predicho. Fase automática con histéresis y compensación de 25 ms.
- **AUTO | TAP** debajo del círculo. Escuchar arranca en AUTO. Con 3 toques o más de TAP pasa a modo manual
  (número naranja = tempo tocado, debajo "TAP · Auto N"); 1 o 2 toques no cambian el modo. El destello en TAP
  sigue los toques y usa el tempo de AUTO si coincide (±1,5 BPM). Al volver a AUTO, **aprende el ajuste de fase**
  (diferencia entre AUTO y los toques) y lo guarda **por entrada** (micrófono, iRig…), mediana de 3; solo
  aprende si el tap coincide con el tempo de AUTO.
- **Fijar A / escala A–B.** Fijar A (solo con lectura "Estable", o el tap en modo TAP) guarda el tempo del disco
  que suena. Después se mide B (por el iRig, con el CUE en B). Escala fija: rayas azules de A arriba, rayas de B
  abajo alineadas en la primera; diferencia dibujada ×10 con saturación (tanh, separación entre 0,5 y 1,5),
  animada; verde si |B − A| < 0,1. Texto "B +3.0 BPM · Baja el pitch 2.3 %" con un **ojo** para ocultarlo
  (posición fija). "Midiendo B…" / "Sin ritmo claro en B" dentro de la escala.
  B se mide con ventana de 5 s y seguimiento propio (ver Algoritmo).
- **⇅** da vuelta la interfaz 180° (iOS no rota a vertical invertido). Horizontal: botones en la columna derecha.
- **Menú de entrada**: aparece si el iPhone ofrece más de una; la elección se recuerda.
- **Avisos:** "Señal muy baja (−N dB) por X" (nivel < −60 dB: no se muestran lecturas), "No llega audio por X"
  (4 s sin audio), "Estás usando el micrófono del iPhone…" (con A fijado y micrófono interno),
  "Cambió la entrada de audio", "Sin señal por X: probando el modo compatible…".
- **Línea de entrada:** "Entrada: iRig Stream · Estéreo/Mono · Versión vN". La versión sirve para saber qué
  corre en el iPhone.
- **Diagnóstico** (`?diag`, o `?diag=N` segundos entre 10 y 120; por defecto 60): graba el audio de entrada
  (WAV, 2 canales si es estéreo) y un JSON con cada lectura, lo que muestra la pantalla, cada toque, las entradas
  que ofrecía el iPhone, marcas de un toque (Cambié el CUE, Moví el pitch, Suena alineado, Algo raro), una nota
  opcional y un **resumen automático** que también se muestra en el teléfono. Se comparte con la hoja de iOS.
- Funciona sin conexión (service worker) y abre rápido con señal mala (2,5 s y usa la copia guardada).

## Arquitectura

```
web/index.html        Interfaz y estilos (sin build)
web/app.js            Captura, seguimiento, fase, TAP, A/B, diagnóstico, interfaz
web/bpm-core.js       Motor (igual a Sources/BPMCore)
web/worklet.js        AudioWorklet: bloques de 2048 muestras, mezcla mono + canales L/R si es estéreo
web/sw.js             Service worker (subir VERSION en cada cambio, igual a VERSION_TAG de app.js)
web/test/             Tests del motor (node --test), e2e/ (Playwright) y tools/ (análisis)
Sources/BPMCore/      Motor en Swift + bpm-cli; Tests/ con los mismos tests
App/                  App SwiftUI (XcodeGen), desactualizada respecto de la web
.github/workflows/pages.yml  Tests y publicación en GitHub Pages en cada push a main
```

## Algoritmo

- **Ataques:** energía por cuadro (~200/s) en graves (2 pasa-bajos 150 Hz), banda completa y agudos (pasa-altos
  3 kHz), en escala log, derivada rectificada. Combinada = graves + 0,6·completa + 0,4·agudos.
- **Tempo:** autocorrelación normalizada, "peine" de 4 múltiplos para el BPM grueso (pasos de 0,25), refinamiento
  subcuadro con múltiplos k·L (parábola + mínimos cuadrados). Confianza = pico sobre la mediana (umbral 0,35).
- **Lectura mostrada:** mediana de las últimas 5 lecturas confiables; cambio de tema si llegan 2 lecturas que
  coinciden entre sí y no con la mediana. "Estable" si la dispersión < 0,3.
- **Fase:** sobre graves + 0,25·combinada (funciona con clics sin graves), seguimiento suave (30 %) y salto solo
  si se confirma 4 veces; −25 ms de compensación; reloj de captura sincronizado con performance.now().
- **B en vivo:** ventana 5 s, lectura instantánea, regresión de 1,5 s y proyección de 1 s si la pendiente
  > 0,05 BPM/s, suavizado 0,6, saltos > 4 BPM solo si los confirma la lectura siguiente. Ajustado con audio real:
  movimiento entre lecturas 2,1 → 0,2 BPM; con bajadas rápidas sintéticas error ~1,1 BPM y ~4,4 s para asentarse.
- **Señal:** nivel promedio < −60 dB = señal muy baja (sin lecturas). Canal mudo (40 dB por debajo o < −100)
  se ignora: Safari entrega el micrófono del iPhone como estéreo con el canal derecho mudo.
- **Modo compatible** (v26): si una entrada externa da silencio digital (< −80 dB) 4 s, se reabre sin pedir
  estéreo ni fijar la frecuencia de muestreo (como en la v18) y se recuerda en `prefs.compat`.

## Hallazgos de los diagnósticos reales (23/12/2026)

1. **iRig con −67/−74 dB y zumbido de 50 Hz** (v17–v18): la música llegaba ~55 dB por debajo de lo normal;
   el detector inventaba tempos con el zumbido → se agregó el umbral de −60 dB. Luego, con buena conexión,
   el iRig dio −20 a −50 dB y confianza ~1.
2. **Lectura falsa de 80 en un disco de 120** (2/3 del tempo) descolocaba B → confirmación de saltos.
3. **Primera lectura 80,2 en un disco de 120** → Fijar A exige "Estable".
4. **MONO SPLIT con los dos CUE prendidos** mezclaba discos en un canal → lecturas saltando.
5. **Varias pruebas "con iRig" entraban por el micrófono del iPhone**: la app retomaba la entrada abierta y,
   más tarde, iOS directamente no ofrecía el iRig (lista de entradas = solo micrófono). Con el micrófono, la
   escala A/B mostraba "Mismo tempo" porque oía la sala (disco A). → reapertura al Escuchar, revisión cada 3 s,
   menú de entrada, aviso del micrófono.
6. **Con parlantes apagados**, el micrófono igual oyó ritmo a −60 dB (auriculares o púa) y alternó 116 ↔ 87
   (**confusión de 3/4**).
7. **Último estado (16:04 y 16:25 hora del usuario):** el iPhone **sí reconoce el iRig** ("Entrada: iRig Stream")
   pero llega **silencio (−81/−86 dB)**. El usuario dice que todo está bien conectado. Desde la v20 ningún
   diagnóstico con iRig tuvo señal (la v18 sí) → hipótesis: el pedido de estéreo (`channelCount`) o la frecuencia
   fija → modo compatible de la v26, **sin verificar todavía en el iPhone**.

## Pendiente (en orden)

1. **iRig sin señal:** preguntar si se encienden las luces LOW/OK/HIGH del iRig con música en el CUE
   (si no, el problema es mixer/cable; si sí, es la captura). Probar la v26 (modo compatible) con `?diag` y
   revisar en el JSON `modoCompatible` y el nivel.
2. **Prueba estéreo para medir A y B a la vez:** iRig + MONO SPLIT del DJM (CUE solo en B, A por MASTER).
   Si llega estéreo con un disco por lado, construir el modo de dos discos en vivo (dos detectores, L y R, con
   selector de qué lado es A). Sin mono split: CUE de auriculares a INPUT L y REC OUT/BOOTH a INPUT R.
   Si Safari no entrega estéreo, solo la app nativa podría.
3. **Confusión de 3/4 y 2/3 del tempo** con señal débil (87 ↔ 116, 80 ↔ 120): mejorar la elección en el
   estimador (por ejemplo, penalizar candidatos cuyos múltiplos no aparecen) y probar con los audios reales.
4. **Publicación:** a veces el paso de GitHub Pages falla con "Fetching artifact metadata failed" (error de
   GitHub). Relanzar con `gh api -X POST repos/ivanpianciola/AppVinylHelper/actions/workflows/pages.yml/dispatches -f ref=main`
   (relanzar solo el job falla por artefactos duplicados).
5. Ideas aceptadas en la lista: calculadora de pitch con el BPM de la etiqueta, botones ×2/÷2, contador de
   compás/frase con TAP en el "1", historial de la sesión. La app nativa quedó atrás.

## Cómo probar

```bash
cd web && node --test test/*.test.mjs                 # motor JS (10 tests)
docker run --rm -v $PWD:/src -w /src swift:6.0-noble swift test -c release -Xswiftc -enable-testing   # motor Swift (12)
```
Pruebas en el navegador y análisis de diagnósticos: ver `web/test/README.md`.
Los audios de diagnóstico del usuario no se guardan en el repo (es público y son grabaciones de sus discos).

## Cómo publicar

Commit en la rama de trabajo, push de la rama y de `main` (`git push origin <rama>:main`); el workflow corre los
tests y publica. Verificar con `gh api repos/ivanpianciola/AppVinylHelper/actions/runs?per_page=1`.
Antes, subir `VERSION` (sw.js) y `VERSION_TAG` (app.js). El iPhone toma la versión nueva al cerrar y reabrir la app.

## Sobre el usuario

Escribe en español (tuteo), usa la app desde el iPhone en su cabina, prueba en vivo y manda capturas y
diagnósticos. Prefiere un mentor directo: decir qué está mal, por qué y qué conviene; ofrecer recomendaciones
concretas. Pidió que las frases de la interfaz empiecen con mayúscula (regla en `CLAUDE.md`).
