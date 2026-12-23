# Pruebas

## Motor (Node)
```bash
cd web && node --test test/*.test.mjs
```
`synth.mjs` genera pistas sintéticas (bombo, hats, bajo, ruido, crujido de vinilo).

## En el navegador (`e2e/`, Playwright)
Usan Chromium con micrófono simulado (`--use-file-for-fake-audio-capture`) o `?testaudio=archivo.wav`,
que reproduce un archivo por el detector en vez del micrófono (con `window.__testStart` = momento del inicio,
para medir la fase contra los beats reales). Varios simulan iOS reemplazando `enumerateDevices` y `getUserMedia`
(etiquetas "Micrófono del iPhone" / "iRig Stream").

```bash
cd web
node test/tools/make-wavs.mjs /tmp/prueba          # crea /tmp/prueba/track126.wav y web/_*.wav (ignorados por git)
python3 -m http.server 8765 --bind 127.0.0.1 &     # servir web/
node test/e2e/e2e.cjs /tmp/prueba/track126.wav /tmp/prueba/captura
```

| Script | Qué comprueba |
|---|---|
| `e2e.cjs <wav> <prefijo>` | Escuchar marca 126,4 estable, sin errores; capturas |
| `pulse.cjs <wav>` | Intervalo del destello ≈ el período real |
| `cal.cjs` | Calibración de fase con TAP (usa `_t125.wav`) |
| `tapphase.cjs` | Modo TAP: el destello sigue los toques (usa `_t125.wav`) |
| `modes.cjs <wav> <carpeta>` | Flujo AUTO / TAP / Escuchar |
| `perm.cjs <wav>` | Parar y Escuchar no vuelven a pedir el micrófono |
| `offline.cjs` | Abre sin conexión y con señal mala |
| `decks2.cjs <carpeta>` | Escala A/B en 4 tamaños (usa `_ab128.wav`) |
| `ramp.cjs` | Seguimiento de B moviendo el pitch (usa `_ramp.wav`) |
| `fit.cjs <carpeta> [land]` | Todo entra en 6 tamaños (o solo horizontales); el ojo no se mueve |
| `plug.cjs <wav>` | Pasa al iRig al enchufarlo, escuchando o parado |
| `sel.cjs <wav>` | Menú de entrada y lista de entradas en el diagnóstico |
| `micwarn.cjs <wav>` | Aviso de micrófono con A fijado |
| `compat.cjs <wav>` | Modo compatible si la entrada externa da silencio |
| `diag.cjs <wav>` | Diagnóstico: pantalla, toques, marcas, nota y resumen (`?diag=20`) |

Los scripts escritos durante la sesión tienen rutas de ejemplo; revisar `process.argv` en cada uno.

## Análisis de diagnósticos reales (`tools/`)
```bash
python3 test/tools/nivel-por-tramo.py diag.wav    # nivel y reparto graves/medios/agudos cada 2 s
python3 test/tools/zumbido-y-tempo.py diag.wav    # frecuencias dominantes (zumbido de 50 Hz) y tempo
python3 test/tools/bandas.py diag.wav             # nivel por banda y tempo solo con agudos
node test/tools/tune-real.mjs diag.wav            # compara variantes del seguimiento de B contra una referencia no causal
node test/tools/tune.mjs                          # lo mismo con bajadas de pitch sintéticas
node test/tools/mix.mjs                           # qué mide el detector con dos discos mezclados
```
Los diagnósticos del usuario (`.wav` + `.json` con `registro`, `resumen`, `nota`) no se guardan en el repo.
