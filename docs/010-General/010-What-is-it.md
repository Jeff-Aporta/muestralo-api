---
title: Qué es muestralo-api
description: "Qué es la base muestralo-api, qué resuelve y qué NO trae: la lógica de cada app vive en su API privada."
Estado: vigente
Autor: Jeff Aporta
tags: [docs, general]
aliases: [que es, general]
---

# Qué es muestralo-api

`muestralo-api` es la **base** del backend de las apps de la familia Muéstralo. Corre como un proceso de
larga vida sobre [DER](https://github.com/Jeff-Aporta/DER): **no se cae**, se reinicia solo y lo dice con su propia salud.

Este repo es **público**: por eso **no lleva secretos, teléfonos reales ni datos de clientes**. Es la BASE: lo que es igual en todas las apps
vive aquí; lo que es de cada app vive en su API privada (`muestralo-<prefijo>-api`), que se apoya en esta base.

El plan que manda en todo esto está en `muestralo-full/agents/specs/PLAN-REORGANIZACION.md`.

## Qué trae

| Pieza | Qué es |
|---|---|
| **Los plugins genéricos** | Identidad, permisos, tiquetes, mensajes, archivos, notificaciones, URLs cortas y la bandeja de errores: los mismos en todas las apps. |
| **La configuración por app** | Un archivo (`app.json`) con el nombre de la app, su prefijo y dónde vive su `root/`. |
| **El punto de extensión** | La puerta por la que cada app registra **sus** entidades, **sus** reglas y **sus** rutas de negocio. |
| **El proceso que no se cae** | Salud pública (`GET /api/salud` y `GET /api/salud/listo`), reinicio automático y arranque degradado si falta un secreto. |

## La semilla: los roles y las acciones son de la base, no de la librería

El catálogo de permisos (las **acciones**) y los **roles** base (`root`, `gerente`, `admin`, `auditor`, `agente`,
`wrkr`, `lector`, `cliente`) son **dato de la base**: la librería ([DER](https://github.com/Jeff-Aporta/DER)) no trae
ni un rol ni una acción quemados, solo el mecanismo de sembrarlos.

`src/semilla.ts` los deja en la base **con INSERT SI NO EXISTE**: si la acción, el rol o la celda ya están (porque el
dueño los cambió por API o a mano), no se tocan; solo se inserta lo que falta. Es idempotente: sembrar dos veces
deja lo mismo. El administrador de la base recibe además el rol `admin` (global).

Cada app declara encima sus propias acciones (`cfg.accionesExtra` del plugin de permisos) y sus propios roles.

## Qué NO trae

- **Lógica de negocio**: lo que es de una app concreta vive en su API privada (ver [`agents/specs/limits.md`](../../agents/specs/limits.md)).
- **Secretos ni datos de clientes**: los secretos van en el entorno o en `root/secrets.json` de la app; los datos, en `root/db/` de la app.
- **Un frontend**: el front del cliente vive en `muestralo-cli`; aquí solo el backend.

## Cómo se usa

| Comando | Qué hace |
|---|---|
| `deno task check` | `deno check main.ts mod.ts src/ tests/ utils/ docs/999-Attachments/` |
| `deno task test` | `deno test -A tests/` |
| `deno task serve` | `deno run -A main.ts` |
| `deno task lint` | `deno lint` |
| `deno task fmt` | `deno fmt` |
| `deno task test:all` | `deno task check && deno lint && deno task test && deno task pin:der` |

El gate de este repo son esas cuatro comprobaciones (`check`, `lint`, `test` y `pin:der`): antes de dar algo por
terminado, las dos últimas tareas van en verde.

## Qué manda

- El plan del ecosistema: `muestralo-full/agents/specs/PLAN-REORGANIZACION.md`.
- El estándar de estructura de esta carpeta: `docs/`, `agents/` y `AGENTS.md` (ver [[030-Documentos-y-adjuntos|Documentos y adjuntos]]).
- Cómo se documenta en Muéstralo: [[020-Documentar-con-ISWC|Documentar con ISWC]].
- El índice de la documentación: [[README|README]].
- `AGENTS.md` (en la raíz del repo): el índice maestro, sin huérfanos.
