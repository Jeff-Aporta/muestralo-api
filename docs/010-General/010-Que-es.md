---
title: Qué es muestralo-api
description: "Qué es la base muestralo-api, qué resuelve y qué NO trae: la lógica de cada app vive en su API privada."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, general]
aliases: [que es, general]
---

# Qué es muestralo-api

Este repo es **privado** y **no lleva secretos ni datos de clientes**. Es la BASE: lo que es igual en todas las apps vive aquí; lo que es de cada app vive en su API privada (`muestralo-<prefijo>-ap…

## Cómo se usa

| Comando | Qué hace |
|---|---|
| `deno task check` | deno check main.ts mod.ts src/ tests/ |
| `deno task test` | deno test -A tests/ |
| `deno task serve` | deno run -A main.ts |
| `deno task lint` | deno lint |
| `deno task fmt` | deno fmt |
| `deno task test:all` | deno task check && deno lint && deno task test |

## Qué manda

- El estándar de estructura vive en el repo `dsh-homogenize` (`agents/specs/estandar-homogenizacion.md`): `docs/`, `agents/` y `AGENTS.md`.
- [El índice de la documentación](../README.md).
- `AGENTS.md` (en la raíz): el índice maestro, sin huérfanos.
