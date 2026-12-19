---
title: Documentar con ISWC
description: "Cómo se documenta en Muéstralo: el visor del kit ISWC con el pin quemado, el frontmatter de las hojas, los wikilinks, los embeds y el índice en JSON."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, general, iswc]
aliases: [documentar, iswc]
---

# Documentar con ISWC

En Muéstralo **toda la documentación se abre en el mismo visor**: `docs/index.html`. Ese visor no es una página escrita
a mano: es el componente `iswc-md-docs-vault` del kit ISWC (`Jeff-Aporta/is-webcomponents`), cargado por CDN.

## El QUÉ: las piezas del visor

| Pieza | Qué es | De dónde sale |
|---|---|---|
| `iswc-md-docs-vault` | El libro: el panel de hojas, el lector y la marca. | Kit ISWC (CDN) |
| `iswc-theme-toggle` | El conmutador de tema claro/oscuro. | Kit ISWC (CDN) |
| `iswc-palette-selector` | El selector de paleta. | Kit ISWC (CDN) |
| `iswc-prefs-clear` | El botón que borra la caché de preferencias. | Kit ISWC (CDN) |

**Ninguna hoja lleva componentes escritos a mano.** El `index.html` es el único fichero que declara las piezas, y lo
hace citando el kit: si aparece un `<iswc-…>` en una hoja `.md`, está mal.

## El CÓMO: las reglas

1. **El visor siempre es el del kit, con el pin quemado.** El pin va escrito en todas las URL del CDN
   (`https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@<SHA de 40 hex>/dist/cdn/…`): un SHA, nunca una rama ni
   una etiqueta. El pin de este visor es `7ebfd622f11afbd0a8708517493d13c0aa8bb117`, uno de los pines del CDN que el
   ecosistema conserva (los pines del kit no se borran nunca). Si algún día sube, se cambian **todas** las URL a la
   vez y se comprueba que cada una sigue respondiendo `200`.
2. **Las hojas son `.md` con frontmatter.** La clave que el visor lee es `title` (en disco); el visor la pide como
   `Titulo`, y una capa de traducción se encarga de eso. Las hojas de este repo llevan además `Estado`, `Autor` y
   `tags` (ver [[030-Documentos-y-adjuntos|Documentos y adjuntos]]).
3. **Los enlaces internos son wikilinks**: `[[nombre-de-la-hoja]]` o `[[nombre-de-la-hoja|texto que se ve]]`. El
   destino se busca por nombre de fichero, sin carpeta: `[[020-Documentar-con-ISWC]]` apunta a
   `010-General/020-Documenting-with-ISWC.md`. Dentro de una tabla, el separador va escapado (`\|`), porque un pipe
   suelto partiría la celda en dos.
4. **Los embeds son `![[adjunto]]`**: `![[999-Attachments/010-Diagramas/capas.svg]]` mete la imagen dentro de la hoja.
   Los adjuntos van en `999-Attachments/`.
5. **El índice se escribe en el bloque JSON `#lista`**: el `<script type="application/json" id="lista">` que lleva el
   `iswc-md-docs-vault` enumera las hojas del libro, con rutas **relativas a `docs/`** y en orden de lectura. La lista
   tiene que coincidir con los ficheros en disco: si se añade una hoja, se añade a la lista (ver
   [[030-Documentos-y-adjuntos|Documentos y adjuntos]]).
6. **La hoja principal es `README.md`**: el atributo `main="README.md"` del vault dice cuál se abre primero.
7. **El kit manda.** Del tema y de la paleta decide el kit (y la preferencia guardada del usuario): el `index.html`
   solo pone el punto de partida (`initApp({ theme: 'light', palette: 'delfin' })`) y los tokens de sus variables CSS.
   No se reimplementa ningún control.

## La capa de traducción

El visor pide las hojas con `fetch`, así que el `index.html` intercepta `window.fetch` y traduce cada hoja al formato
que el kit entiende:

- `title` → `Titulo` (la clave que el visor lee).
- `[[hoja]]` → enlace relativo dentro del libro.
- `![[adjunto]]` → imagen con la ruta relativa correcta.

Ese script va como **clásico** (no módulo) y en la cabecera: tiene que estar puesto antes de que el vault se monte,
porque el vault pide las hojas en cuanto se construye.

## Lo que NO se hace

- No se escribe un visor propio (ni con otro framework): el visor es del kit.
- No se deja un componente hecho a mano en el `index.html` ni en una hoja.
- No se sube el pin a medias: el SHA va en todas las URL del CDN a la vez.
- No se rompe la lista JSON: el visor solo abre las hojas que están en ella.
