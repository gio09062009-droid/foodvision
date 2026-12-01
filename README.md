# FoodVision

Beta web independiente de menú digital con una experiencia preparada para 3D y realidad aumentada.

## Archivos principales

- `index.html`: interfaz responsive, filtros, búsqueda, detalles de platos y pedido de demostración.
- `menu.json`: datos del restaurante y sus tres platos de ejemplo.
- `validate-menu.mjs`: validador de estructura y coherencia del menú (Node.js 18+, sin dependencias).

## Probar localmente

Abrí el repositorio con un servidor estático o publicalo con GitHub Pages. Como la página carga `menu.json` mediante `fetch()`, no conviene abrir `index.html` directamente como archivo local (`file://`).

Para validar los datos desde una terminal:

```bash
node validate-menu.mjs menu.json
```

## Estado de la beta

- Restaurante y contenido ficticios: Aurea Bistró.
- Los precios, ingredientes, alérgenos y reseñas son demostrativos.
- El pedido funciona solo dentro de la página; no envía órdenes ni procesa pagos.
- Los modelos 3D/AR todavía no están habilitados: solo se activarán después de inspeccionar y validar los archivos GLB y probar la compatibilidad del dispositivo.
- El validador comprueba el JSON; no inspecciona GLB, no verifica hashes reales ni garantiza compatibilidad AR.

