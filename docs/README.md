---
title: muestralo-api · Documentación
description: "El índice de la documentación de muestralo-api: qué es, cómo se usa y dónde está cada cosa."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, indice]
aliases: [README, readme]
---

# muestralo-api · Documentación

> **Para agentes LLM:** lee primero esta página y después solo la hoja del tema que necesites.

Este repo es **privado** y **no lleva secretos ni datos de clientes**. Es la BASE: lo que es igual en todas las apps
vive aquí; lo que es de cada app vive en su API privada (`muestralo-<prefijo>-api`), que se apoya en esta base.

Esta carpeta es el libro de la documentación. Todas las hojas se abren en **un solo visor** (`docs/index.html`), que
está hecho con el kit ISWC: el visor, la marca, el selector de paleta y el conmutador de tema son componentes del
kit, no hay nada escrito a mano. El pin del kit está **quemado** en el `index.html` (un SHA de 40 hex, nunca una
rama): si algún día sube de SHA, se cambia en todas las URL a la vez.

## Secciones

| Sección | Qué contiene |
|---|---|
| `010-General/` | Qué es la base y cómo se documenta en ella: la guía de uso y las reglas de las hojas. |
| `999-Adjuntos/` | Lo que no es guía de uso: diagramas e imágenes que las hojas embeben. |

## Documentos

### `docs/` (esta carpeta)

| Documento | Para qué sirve |
|---|---|
| [[README\|README]] | Este índice: el punto de entrada de la documentación de `muestralo-api` y el listado de sus hojas. |

### `010-General/`

| Documento | Para qué sirve |
|---|---|
| [[010-Que-es\|Qué es muestralo-api]] | Qué es la base, cómo se usa (las tareas de Deno) y qué reglas la mandan: no entra lógica de negocio ni secretos. |
| [[020-Documentar-con-ISWC\|Documentar con ISWC]] | Cómo se documenta en Muéstralo: el visor del kit con el pin quemado, el frontmatter de las hojas, los wikilinks, los embeds y el índice en JSON. |
| [[030-Documentos-y-adjuntos\|Documentos y adjuntos]] | La convención de carpetas (`NN-Nombre/`, `999-Adjuntos/`), cómo se nombra una hoja y los pasos para añadir una hoja nueva. |

Total: 4 hojas (este README incluido).

## También en la raíz del repo

| Documento | Para qué sirve |
|---|---|
| [README.md](../README.md) | Cómo se usa la base: el archivo de app, la extensión, el worker y el despliegue. |
| [AGENTS.md](../AGENTS.md) | El índice maestro de los agentes: qué manda en este repo y dónde está cada documento. |
