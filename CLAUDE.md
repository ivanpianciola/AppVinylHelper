# VinylBPM: reglas del proyecto

Antes de trabajar, leer `docs/PROYECTO.md`: estado actual, hallazgos de los diagnósticos reales del usuario,
pendientes y cómo probar y publicar. Actualizarlo al cerrar cada tanda de cambios.

## Textos de la interfaz
- Español con tuteo ("Toca Escuchar", "Baja el pitch"), nunca voseo.
- **Toda frase empieza con mayúscula**, también cada frase después de un separador "·" o de un punto:
  "Instantáneo 126.40", "B +3.0 BPM · Baja el pitch 2.3 %", "TAP · Auto 126.4".
  Si una frase empezaría con una marca en minúscula (iOS, iPhone), reescribirla ("El sistema cortó…").
- Usar espacio que no se corta (`\u00a0`) entre número y unidad ("2.3 %", "128 BPM").

## Diseño (pensado para cabinas oscuras)
- Botones siempre con relleno y borde de 2 px; nada de botones "ghost".
- Contraste mínimo: bordes de controles 3:1 contra el fondo (hoy 7,9:1), texto 4,5:1.
- El modo activo va relleno (AUTO claro, TAP naranja, A azul).
- Probar en pantallas chicas (320×460 = iPhone SE con barras de Safari) y en horizontal:
  todos los botones dentro de la pantalla y el número sin cortar. Los controles no deben
  moverse cuando cambia un texto (alto fijo, una línea o líneas reservadas).

## Código
- El motor de detección existe dos veces y debe mantenerse igual:
  `Sources/BPMCore` (Swift) y `web/bpm-core.js` (JavaScript). Un cambio en uno va en el otro,
  con su test en los dos (`swift test`, `node --test web/test/*.test.mjs`).
- La web app (`web/`) es la versión principal; se publica en GitHub Pages con cada push a `main`.
- Al cambiar archivos de `web/`, subir `VERSION` en `web/sw.js` y `VERSION_TAG` en `web/app.js` (el mismo número;
  se muestra en la app como "Versión vN" para saber qué versión corre en el iPhone).
