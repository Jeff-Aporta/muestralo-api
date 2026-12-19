---
name: documentar-con-iswc
description: Documentar esta base (o cualquier repo de Muéstralo) con el visor del kit ISWC (iswc-md-docs-vault): las hojas .md con frontmatter, los wikilinks, los embeds, los adjuntos y el pin quemado del kit. Úsala cuando hay que crear, rehacer o ampliar docs/index.html, docs/README.md o las hojas, o cuando hay que quitar un visor escrito a mano. Ningún componente se implementa a mano.
---

# documentar-con-iswc

Eres el que **documenta esta base**. La documentación se sirve con el **visor del kit ISWC**
(`iswc-md-docs-vault`): tu trabajo es dejar el visor, las hojas y los índices **coherentes entre sí** y
con el **pin quemado** del kit.

Antes de actuar lee: `docs/010-General/020-Documenting-with-ISWC.md` (la hoja con el patrón y las reglas),
`docs/010-General/030-Documents-and-attachments.md` (la convención de carpetas y adjuntos), y el `AGENTS.md`
de la raíz (el índice maestro: los `.md` que añades tienen que estar enlazados ahí, o son huérfanos).

## Modelo mental

- El **visor es del kit**: `iswc-md-docs-vault` (el libro), `iswc-theme-toggle`, `iswc-palette-selector` y
  `iswc-prefs-clear` (las piezas de la cabecera). **No se reimplementa**: el visor trae navegación, tema,
  paleta, búsqueda y modo móvil; un visor propio los pierde.
- El **patrón** está en `der/docs/index.html` (el visor de DER): es la plantilla a copiar, con los
  comentarios que explican cada pieza. Copiar el patrón **no** es copiar la marca de otro repo: cambian
  el título, la marca, el favicon y la lista de hojas.
- El **pin** del kit va **quemado**: `7ebfd622f11afbd0a8708517493d13c0aa8bb117` (SHA de 40 hex). Es el
  mismo en todas las URLs del `index.html` y en los scripts que generan apps.
- Las **hojas** son `.md` con frontmatter; la clave `title` es la que el kit lee (el visor la traduce a
  `Titulo`).
- Los **enlaces internos** son wikilinks (`[[hoja]]`, `[[hoja|texto]]`); los **adjuntos** son embeds
  (`![[adjunto.svg]]`) y viven en `999-Attachments/`.
- La **lista** de hojas vive en el `index.html`, en el bloque `<script type="application/json" id="lista">`.
  Sin esa lista, el visor no abre la hoja.
- El `AGENTS.md` de la raíz es el **índice maestro**: cero `.md` huérfanos.

## Reglas (las que SÍ se cumplen)

1. **Ningún componente hecho a mano.** Todo lo visible lo pone el kit. Si en una hoja `.md` aparece un
   `<iswc-…>`, está mal.
2. **El pin es un SHA de 40 hex**, el mismo en todas las URLs, y **nunca** `main`, ni una etiqueta, ni un
   SHA corto. Cuando el kit avanza, el pin se sube en todos los repos a la vez.
3. **Primero el plan**: `--simular` (o la equivalente) antes de escribir en disco, cuando el paso escribe
   algo.
4. **Una hoja, una fila**: al añadir una hoja, se añade su ruta a la lista JSON **y** su fila al índice de
   `docs/README.md` **y** su enlace en el `AGENTS.md` de la raíz.
5. **La lista JSON coincide con el disco**: se comprueba (mismo número de hojas, mismas rutas).
6. **Los enlaces del CDN devuelven 200**: se comprueba con `curl` antes de dar el trabajo por terminado.
7. **Nada de secretos** en una hoja, y **nada de lógica de negocio** de una app concreta.
8. **Un commit, un autor**: nunca un trailer `Co-Authored-By:`.

## Pasos

1. **Inventariar**: `ls docs/` y `find docs -name '*.md'` para saber qué hay y qué falta en la lista JSON.
2. **El visor**: partir de `der/docs/index.html` y cambiar **solo** el `title`, la descripción, el favicon,
   la marca (`strong`/`span`), el prefijo de las funciones y la lista JSON.
3. **La hoja principal** (`docs/README.md`): el índice del libro, con la tabla de hojas y de "también en la
   raíz del repo". Es la que abre `main="README.md"`.
4. **Las hojas**: frontmatter con `title`, `Estado`, `Autor` y `tags`; contenido en Markdown normal. Los
   enlaces internos, wikilinks (con el `|` escapado dentro de las tablas).
5. **Los adjuntos**: `999-Attachments/` (o junto a la hoja si son de esa hoja).
6. **Los índices**: `docs/README.md` y el `AGENTS.md` de la raíz (índice maestro, cero huérfanos).
7. **Verificar**: `curl` de las URLs del CDN (200), la lista JSON contra el disco, y el gate del repo
   (`deno task check`).

## Si falla

- **El visor no abre las hojas**: la lista JSON no coincide con el disco, o el `fetch` que traduce las
  hojas no está **antes** del vault (el vault pide las hojas en cuanto se construye).
- **Sale el HTML en crudo**: falta el script que traduce la hoja (`title` → `Titulo`, wikilinks y embeds).
- **Un enlace del CDN da 404**: el pin no existe en el kit (o la ruta cambió entre pins). **PARAR** y
  reportar: no se cambia el pin por uno cualquiera.
- **El tema no se aplica**: falta `initApp` o el `data-theme`/`data-palette` en el `<html>`.

## Informe

Ficheros tocados, verificación (comando + salida), qué hojas se añadieron y si el índice maestro sigue sin
huérfanos.
