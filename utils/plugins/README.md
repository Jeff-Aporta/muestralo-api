---
title: "plugins/ — los plugins DER transversales"
description: "El contrato de un plugin DER transversal: qué es, cómo se declara, cómo se monta y qué no puede traer."
tags: [muestralo-api, utils, plugins, der]
aliases: [README, readme]
---

# `plugins/` — los plugins DER transversales

> Un plugin **transversal** es el que usan **más de una** app y es **igual en todas**. Cada uno se declara con su
> definición (tipos + JSON) y expone sus **controllers**: los verbos que se pueden pedirle.

## El contrato

| Regla | Qué significa |
|---|---|
| **Autónomo** | El plugin no sabe de ninguna app concreta: recibe lo que necesita por configuración o por inyección (el `Enviador`, el `Crm`, el `AlmacenOtp`…). |
| **Con sus datos** | Declara sus entidades (tablas, columnas, tipos) y sus rutas. Los datos son **de la app que lo monta**, pero el plugin no los guarda por su cuenta: usa los controllers de DER. |
| **Con su estado** | `seed()` crea las tablas en el motor que sea (SQLite, PostgreSQL, PGlite, D1…) y es **idempotente**: se puede volver a correr (para cambiar de motor o sumar columnas). |
| **Con sus verbos** | Los verbos son **observables**: quien lo usa sabe qué puede pedirle y qué garantiza. Lo que garantiza va escrito en el `README.md` del plugin. |
| **Sin negocio** | Ni nombres de apps, ni precios, ni catálogos, ni contratos de empresa. Eso va en la API privada de cada app. |

## Cómo se declara

1. **`index.ts`**: la definición del plugin (el `PluginJson` de [`schemas.ts`](schemas.ts), que encaja en el `PluginDef`
   de DER): las entidades con sus columnas y sus tipos, y las rutas que expone. Nada de lógica: es la **forma**.
2. **`schemas.ts`**: los **tipos** y los **esquemas** (Zod) del plugin. Sin lógica: es la **forma** de lo que entra y
   sale. Los tipos se **derivan** de los Zod (`z.infer<typeof Z…>`); la lógica solo los importa (`import type`).
3. **`server.ts`**: el **lado servidor**: los verbos, sobre los controllers de DER. Las filas se leen y se escriben
   con [`tablas.ts`](tablas.ts) (`filaPorPk`, `filasDe`, `guardarFila`): **siempre validadas con Zod**, nunca
   casteadas. Aquí sí hay lógica, y solo del plugin.
4. **`README.md`**: qué garantiza y cómo se monta (el **qué**, no el **cómo**).

## Los plugins que hay

| Plugin | Qué es | Su README |
|---|---|---|
| `whatsapp` | El canal de WhatsApp (Cloud API de Meta): apps, números, contactos, conversaciones, mensajes y eventos. | [`whatsapp/README.md`](whatsapp/README.md) |
| `clientes` | El DER de los clientes de una app: clientes, contactos (cómo se les reconoce) y contextos por cliente (resúmenes, mapas, embeddings). | [`clientes/README.md`](clientes/README.md) |

## Lo que entra y lo que no

- **Entra**: lo que dos o más apps usan igual (un canal, un tipo de entidad genérica, unas utilidades de negocio
  comunes).
- **No entra**: lo que usa una sola app (eso vive en su API privada), ni lo que es de una empresa concreta.
- Si no está claro en cuál de los dos lados cae algo, se anota en
  `muestralo-full/agents/specs/PENDIENTES-NEGOCIO.md` y se pregunta.
