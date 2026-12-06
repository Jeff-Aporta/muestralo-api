---
title: El punto de extensión (muestralo-api/agents/specs/extension.md)
description: "El contrato que cumple la extension.ts de una API privada de una app para registrar su extensión sobre esta base."
tags: [muestralo-api, specs, extension]
aliases: [extension, extension.md, extension.ts]
---

# El punto de extensión

> Lo que **manda**: la base es igual en todas las apps; la app es lo que registra en su `extension.ts`. La base monta el
> servidor, los plugins genéricos, la salud y el worker, y **da la puerta** para lo de la app.

## 1. El contrato

El módulo `extension.ts` de la app exporta un objeto (`export const extension` o `export default`):

```ts
import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

export const extension: ExtensionApp = {
  entidades: [],
  reglas: [],
  rutas: [],
  plugins: [],
  transversales: [],
  contexto: undefined,
  seed: undefined,
  tareas: [],
};
```

| Campo           | Qué registra                                                                | Notas                                                                               |
| --------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `entidades`     | Las entidades de la app.                                                    | Cada una se publica con el CRUD de DER (su tabla, sus rutas, su seguridad).         |
| `reglas`        | Las reglas de negocio **con nombre** (`{ nombre, descripcion, ambito? }`).  | La base las publica en `GET /api/reglas`. Los nombres no se repiten.                |
| `rutas`         | Las rutas de negocio: `{ method, path, security?, handler }`.               | La ruta es relativa a `/api`. `security` acepta `"public"`, `"protected"` o `true`. |
| `plugins`       | Plugins de DER que la app además necesita.                                  | Se arman con el mismo `createServer` de DER.                                        |
| `transversales` | Los plugins **transversales** que la app necesita, **por su clave**.        | Se montan tal cual (no se reimplementan): `["whatsapp"]`. Uno desconocido se ignora con un aviso. |
| `contexto`      | Quién es la sesión y en qué **ámbito** actúa: `{ iusuario, iambito, rol }`. | Sin esto, la app es de un solo ámbito (el de su prefijo).                           |
| `seed`          | La siembra de la app (idempotente).                                         | Se corre **después** de sembrar las tablas.                                         |
| `tareas`        | Las tareas programadas de la app: `{ nombre, cron, handler }`.              | El cron es de 5 campos en UTC. Los nombres no se repiten.                           |

## 2. Lo que la base garantiza

| #      | Garantía                                                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E-01` | La base siembra las tablas **antes** de llamar a `seed` de la app.                                                                                             |
| `E-02` | La base llama a `seed` una sola vez, al arrancar. La semilla de la app tiene que ser **idempotente** (se puede arrancar mil veces y el resultado es el mismo). |
| `E-03` | El `handler` de una ruta devuelve un valor (se responde JSON) o una `Response` (se responde tal cual, con su estado).                                          |
| `E-04` | Las reglas se publican en `GET /api/reglas`, que **pide sesión**.                                                                                              |
| `E-05` | Las tareas de la app se corren con el mismo supervisor que las de la base: si una falla, no tumba el API.                                                      |
| `E-06` | El ámbito (`iambito`) es lo que aísla los datos: el mismo valor que usa el plugin de tiquetes y el de permisos.                                                |
| `E-07` | Un transversal que la app pide por su clave se monta con **su** definición (la de `muestralo-api-utils`, no una copia): sus tablas, sus rutas y sus verbs. |

## 3. Lo que la app NO puede hacer

- **No** modifica el servidor, el worker, la salud ni los plugins genéricos: para eso está la base.
- **No** mete reglas de la base en la app ni al revés: si algo sirve a dos apps, se sube a DER o a esta base.
- **No** pone secretos en el código: los secretos vienen del entorno o de `root/secrets.json`.
- **No** arranca un segundo API en el mismo proceso (el registro de seguridad de DER es global por proceso).

## 4. Un ejemplo completo (el que usa la app de prueba)

```ts
import { defineEntity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import { defineSchema } from "@Jeff-Aporta/DER/src/01-objects/meta.ts";
import { autoincrement, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

const CosaSchema = defineSchema({
  columns: {
    icosa: { type: "int", pk, autoincrement },
    nombre: { type: "string", length: 80, nullable: false },
  },
});
const Cosa = defineEntity({ schema: CosaSchema, singular: "cosa", plural: "cosas" });

export const extension: ExtensionApp = {
  entidades: [Cosa],
  reglas: [{ nombre: "cosas.todas", descripcion: "La app lista sus cosas." }],
  rutas: [{ method: "GET", path: "cosas/hola", security: "public", handler: () => ({ hola: "mundo" }) }],
  tareas: [{ nombre: "cosas:contar", cron: "7 * * * *", handler: () => undefined }],
};
```

## 5. Cómo se carga

El proceso lee el `extension` del archivo de app (`extension`, la ruta del módulo, relativa al repo de la API de la
app). Si el módulo no existe, el proceso **no arranca** y lo dice con el error exacto (no se lo come: un API sin la
extensión de su app no es el API de su app).
