---
title: La autonomía de esta app (qué puede hacer un script sin nadie)
description: "Las capacidades de esta base que un SCRIPT tiene que poder hacer solo (la salud, la bandeja de errores, los runbooks con script y ninguna tarea periódica que dependa de un agente) y cuál de ellas ya lo hace. Lo comprueba agents/scripts/verificar-autonomia.mjs y el gate de la cola 4399."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, specs, autonomia]
aliases: [autonomia]
---

# La autonomía de esta app (qué puede hacer un script sin nadie)

> El objetivo del autor (5-dic-2026): «que todo el sistema quede completamente autónomo y no dependa de agentes
> nunca, que los agentes puedan descansar o morir por falta de tokens y el sistema quede sin errores ni
> inconsistencias».

Este documento dice **qué capacidades tiene que poder hacer un script** —sin nadie— para que esta base se sostenga
sola, y **cuál de ellas ya lo hace**. No dice el cómo: el cómo está en el script que la comprueba.

La declaración (la lista, versionada) está en [`agents/autonomia.json`](../autonomia.json). El que la comprueba es
[`agents/scripts/verificar-autonomia.mjs`](../scripts/verificar-autonomia.mjs). El gate de la cola 4399
(`herramientas/autonomia.mjs`, en el repo `dsh-agentes`) lee esa misma declaración y sale en **rojo** si una
capacidad depende de un agente.

## Las capacidades (cada una con su script)

| Capacidad | Qué significa | Script que la comprueba | Cómo se verifica | Estado |
|---|---|---|---|---|
| `salud` | La app está en pie | `agents/scripts/verificar-autonomia.mjs` | el arranque (`src/index.ts`) existe (salud **local**: sin red) | **YA ES AUTÓNOMA** |
| `errores` | La bandeja de errores está drenada (pendientes ≤ 0) | `agents/scripts/verificar-errores.mjs` | `deno run -A agents/scripts/verificar-errores.mjs` → `total` | **YA ES AUTÓNOMA** |
| `runbooks` | Cada runbook tiene su script (y no delega en el admin) | `agents/scripts/verificar-autonomia.mjs` | se busca el script de cada runbook y se lee su texto | **NO ES AUTÓNOMA** |
| `tareas-periodicas` | Ninguna tarea periódica de la app depende de un agente | `agents/scripts/verificar-autonomia.mjs` | escaneo de las frases que delatan la dependencia | **YA ES AUTÓNOMA** |

## Lo que todavía NO es autónomo (las tareas del admin)

- `runbooks`: dos runbooks no tienen script propio y lo dicen en su propio texto:
  - [`agents/runbooks/catalogo-de-la-raiz.md`](../runbooks/catalogo-de-la-raiz.md) — usa `scripts/ensayo.ts`, que no está.
  - [`agents/runbooks/raiz-de-app-para-el-bot.md`](../runbooks/raiz-de-app-para-el-bot.md) — idem (`scripts/ensayo.ts`).

  Lo que hay que hacer: escribir ese script (o cambiar el runbook por uno que ya exista). **Un runbook sin script es
  una tarea que depende de una persona**: justo lo que este gate marca en rojo.

## Cómo se comprueba

```bash
# En la app (Deno, sin red: ni HTTP ni SSH; solo ficheros y la base, en solo lectura):
deno run -A agents/scripts/verificar-autonomia.mjs

# El gate de la cola 4399 (todo lo que hay que hacer, app por app):
node herramientas/autonomia.mjs --app muestralo-api --simular
```

El verificador de la app escribe un **JSON** con una línea por capacidad (`id`, `ok`, `motivo`, `fichero`, `linea`) y
sale con código 0 si todas están en verde y 1 si alguna falla. El gate de la 4399 hace lo mismo por app, escribe el
informe en `autonomia-<app>.md` (que es la lista de tareas del admin) y sale con 0 o 1.

## Qué NO hace

- **No** invoca a nadie: ni a un admin, ni a un agente. Comprueba y lo dice.
- **No** llama a la red: la salud de esta base se comprueba en local (el gate de la 4399 es el que mira la red).
- **No** inventa capacidades: las lee de `agents/autonomia.json`. Una capacidad sin script no es una capacidad.
