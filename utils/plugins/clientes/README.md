---
title: "plugins/clientes — el DER de los clientes de una app"
description: "Qué guarda y qué garantiza el plugin transversal de clientes: clientes, contactos y contextos por cliente."
tags: [muestralo-api, utils, plugins, clientes]
aliases: [clientes]
---

# `plugins/clientes` — el DER de los clientes

Toda app tiene que saber **quién es su cliente**. Este plugin lo modela igual en todas: lo monta cualquier API
(`extension.transversales: ["clientes"]`) y la base maestra (`muestralo-full/apps/db`) lo usa para tener a **todos** los
clientes de **todas** las apps.

## Qué guarda

| Entidad     | Qué es                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------- |
| `clientes`  | La persona: su `icliente`, su app (`iapp`), nombre, documento, perfil y **mapa** (`jmapa`).  |
| `contactos` | Cómo se le reconoce: canal (`wpp`, `tg`, `email`, `tel`, `web`) y valor.                     |
| `contextos` | Lo que el asistente necesita recordar: `resumen`, `embedding`, `mapa` o `nota`, por cliente. |

## Qué garantiza

- `registrar` es **idempotente por contacto**: el mismo contacto es el mismo cliente; se actualiza, no se duplica.
- `porContacto` **nunca cruza de una app a otra**: el mismo teléfono en dos apps son dos clientes.
- `ficha` devuelve al cliente con sus contactos y contextos; `null` si no existe.
- Las entidades son **privadas**: se sirven por las rutas del plugin (`GET clientes/por-contacto`, `GET clientes/ficha`,
  `POST clientes/registrar`), todas con sesión.

## Cómo se monta

```ts
import { crearClientes } from "@jeff-aporta/muestralo-api/utils/plugins/clientes/server.ts";
const clientes = crearClientes({ db });
await clientes.seed();
await clientes.registrar({ iapp: "tienda", nombre: "Ana", contacto: { canal: "wpp", valor: "573001234567" } });
```

Sin negocio: nada de precios, catálogos ni reglas de una industria.
