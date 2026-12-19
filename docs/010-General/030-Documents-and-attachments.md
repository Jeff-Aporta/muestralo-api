---
title: Documentos y adjuntos
description: "La convención de carpetas de la documentación (NN-Nombre/ y 999-Attachments/), cómo se nombra una hoja y los pasos para añadir una hoja nueva."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, general, convenciones]
aliases: [documentos, adjuntos, convenciones]
---

# Documentos y adjuntos

La carpeta `docs/` es el libro de la documentación de este repo. Su estructura es fija, y el visor la respeta.

## Las carpetas

| Carpeta | Qué contiene |
|---|---|
| `docs/` | La raíz del libro: `README.md` (la hoja principal) e `index.html` (el visor). |
| `docs/NN-Nombre/` | Una sección. El prefijo de dos dígitos da el **orden de lectura**; el nombre dice de qué va. |
| `docs/999-Attachments/` | Lo que **no** es guía de uso: diagramas, imágenes y archivos que las hojas embeben. |

Los números de sección son correlativos y con dos dígitos (`010-General/`), para que al ordenar por nombre salga el
orden de lectura. `999-Attachments/` va el último a propósito: los adjuntos no se leen, se miran.

## Cómo se nombra una hoja

Una hoja es un `.md` con el nombre de la sección y un número de orden dentro de ella:

```
docs/
  README.md                        (la hoja principal del libro)
  index.html                       (el visor)
  010-General/
    010-What-is-it.md
    020-Documenting-with-ISWC.md
    030-Documents-and-attachments.md
  999-Attachments/
```

| Regla | Detalle |
|---|---|
| Sección y orden en el nombre | El fichero se llama `NN-Nombre/NN-Titulo.md`: el número de la sección y el orden dentro de ella (`010-General/020-Documenting-with-ISWC.md`). |
| Nombre en `kebab-case` y en español | Sin espacios ni acentos en el nombre del fichero: `020-Documenting-with-ISWC.md`. |
| Una hoja, un tema | Si el tema no cabe en una hoja, se parte en dos hojas (no en dos secciones). |
| Frontmatter siempre | `title` (la que lee el visor), `description`, `Estado`, `Autor` y `tags`. |
| Una idea, un párrafo | Cada párrafo es una idea; el texto se ajusta a unas 120 columnas, como el resto del repo. |

## El frontmatter

```markdown
---
title: Documentar con ISWC
description: "Cómo se documenta en Muéstralo: el visor del kit ISWC con el pin quemado, los wikilinks y el índice en JSON."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, general, iswc]
aliases: [documentar, iswc]
---
```

- `title`: el título de la hoja. Es la clave que el visor lee (la pide como `Titulo`; ver
  [[020-Documentar-con-ISWC|Documentar con ISWC]]).
- `description`: una frase, la que el índice maestro (`AGENTS.md`) usa como resumen.
- `Estado`: `vigente` (el estado normal) o el que corresponda.
- `Autor`: quién la escribió.
- `tags`: las etiquetas de la hoja.
- `aliases`: nombres alternativos para buscarla.

## Cómo se añade una hoja nueva

1. **Elegir la sección** (o crear una nueva con `NN-Nombre/`, con su número correlativo).
2. **Escribir el fichero** `NN-Nombre/NN-Titulo.md`, con el frontmatter de arriba.
3. **Añadir la hoja a la lista del visor**: el bloque `<script type="application/json" id="lista">` de
   `docs/index.html`, con la ruta **relativa a `docs/`** y en orden de lectura. Sin esto, el visor no la abre.
4. **Enlazarla desde el índice**: `docs/README.md` lista las hojas por sección, con su wikilink
   (`[[030-Documentos-y-adjuntos|Documentos y adjuntos]]`).
5. **Comprobar** que la lista JSON coincide con los ficheros en disco (mismo número de entradas y mismos nombres) y que
   el enlace abre la hoja nueva.
6. **Subir el cambio**: la documentación va en el mismo commit que lo que documenta.

## Los adjuntos

- Van en `docs/999-Attachments/`, con su propia carpeta si son varios (`999-Attachments/010-Diagramas/`).
- Se embeben con `![[999-Attachments/010-Diagramas/capas.svg]]`: el visor resuelve esa ruta desde la raíz de `docs/`. La
  otra forma admitida es una ruta **relativa a la hoja** (`![[mi-imagen.svg]]` para un archivo que vive junto a ella).
- Un adjunto nunca se versiona fuera de `docs/`: la documentación se lee desde el repo.

## Lo que NO se hace

- No se dejan hojas fuera de la lista del visor: el libro y el disco tienen que ser lo mismo.
- No se numeran los adjuntos como si fueran hojas (`999-Attachments/` no lleva subsecciones numeradas).
- No se escribe una hoja sin frontmatter: el visor necesita `title` para el título y el índice.
- No se duplica el mismo texto en dos hojas: se enlaza con un wikilink.
