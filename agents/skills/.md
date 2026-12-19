---
title: Las skills (las reglas que se cargan)
Estado: vigente
Autor: Jeff Aporta
tags: [agents, skills]
aliases: [skills]
---

# Las skills (las reglas que se cargan) — `agents/skills/`

Una **skill** es lo que un agente **carga antes de actuar**: el modelo mental, las reglas que sí se
cumplen, los pasos y qué hacer si falla. Es lo que evita que un agente descontextualizado improvise.

## Índice

| Skill | Qué hace | Cuándo se usa |
|---|---|---|
| [document-with-iswc](document-with-iswc/SKILL.md) | Documenta esta base con el **visor del kit ISWC**: `iswc-md-docs-vault`, las hojas con frontmatter, los wikilinks, los adjuntos y el pin quemado. | Al crear, rehacer o ampliar la documentación de la base, o al quitar un visor escrito a mano. |

## Dónde viven las hojas

Las hojas que explican el QUÉ están en `docs/` (y se abren en el visor del kit):
[`docs/010-General/020-Documenting-with-ISWC.md`]](../../docs/010-General/020-Documenting-with-ISWC.md) y
[`docs/010-General/030-Documents-and-attachments.md`]](../../docs/010-General/030-Documents-and-attachments.md).
La skill es la versión **accionable** de esas hojas: la hoja explica, la skill manda.
