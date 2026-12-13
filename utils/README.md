---
title: "utils/ — los plugins DER transversales de Muéstralo"
description: "La carpeta utils/ de la base muestralo-api: los plugins DER que usa más de una app y es igual en todas (el canal de WhatsApp, los clientes y la vista del agente administrador). Se consume por CDN desde el repo muestralo-api, con el SHA quemado."
tags: [muestralo-api, utils, plugins, der, transversal, cdn]
aliases: [utils, readme]
---

# `utils/` — los plugins DER transversales

> Lo que usa **más de una** app y es **igual en todas**: el canal de WhatsApp, los clientes y la vista del agente
> administrador. Sin secretos y sin datos de apps, porque la base es **pública**.

**De dónde viene**: esta carpeta era el repo `Jeff-Aporta/muestralo-api-utils` (11-dic-2026). El autor decidió que
«realmente son lo mismo, solo haces una folder de utils, no un proj repo aparte»: el repo queda **archivado** y su
contenido vive aquí, en `muestralo-api/utils/`. Los documentos que lo nombraban apuntan a este sitio (y lo nombran, para
que se sepa de dónde vino).

## 1. Qué hay aquí

| Pieza | Qué es |
|---|---|
| `plugins/whatsapp/` | El **plugin DER del canal de WhatsApp**: las entidades (apps, números, contactos, conversaciones, mensajes, eventos), sus verbos y sus rutas. |
| `plugins/clientes/` | El **plugin DER de clientes**: clientes, contactos y el contexto por cliente. |
| `plugins/vista-admin-agentes/` | La **vista protegida del agente administrador** de UNA app (`GET /views/admin-agentes?app=<app>`) y su endpoint de datos. |
| `plugins/schemas.ts`, `plugins/tablas.ts` | Los contratos y las tablas compartidas por los plugins transversales. |
| `scripts/verificar-tipado.ts` | El detector del estándar de tipado fuerte (lo invoca `deno task check:tipado`). |
| `tests/` | Las pruebas de los transversales. |

Cada plugin es **autónomo**: declara su definición (tipos + JSON), expone sus controllers y **no sabe nada de ninguna
app concreta**. El que manda los mensajes (el `Enviador`) lo inyecta quien lo monta.

## 2. Cómo se consume

**Por CDN, con el SHA quemado** (nunca `latest`): es la forma que usa todo el ecosistema. El SHA es el de
`Jeff-Aporta/muestralo-api` (la base), porque los transversales ya viven dentro de ella.

```ts
// deno.json del repo que lo consume
{
  "imports": {
    "@jeff-aporta/muestralo-api/utils/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<SHA-40>/utils/",
    "@Jeff-Aporta/DER/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/DER@<SHA-40>/"
  }
}
```

```ts
import { whatsappPlugin } from "@jeff-aporta/muestralo-api/utils/plugins/whatsapp/index.ts";
```

> **El pin es siempre un commit publicado**: 40 hexadecimales, nunca una rama, nunca un SHA corto. Cuando la base
> avanza, el consumidor sube su pin **en el mismo commit** en que sube el suyo.

Dentro de la propia base, los transversales se importan **por ruta relativa** (`../utils/plugins/...`): la base es su
propia fuente.

## 3. Montar un plugin

```ts
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "@jeff-aporta/muestralo-api/utils/plugins/whatsapp/server.ts";

const db = sqliteDatabase("datos/whatsapp.sqlite");
const wa = crearWhatsapp({
  db,
  cfg: {
    apps: [{ slug: "miapp", nombre: "Mi app", perfil: "dsh-chat-assistant" }],   // EJEMPLO
    numeros: [{ iphone: "1522115044307992", app: "miapp" }],                      // EJEMPLO
  },
});
await wa.seed();   // crea las tablas y deja creados los apps y los números de `cfg` (idempotente)
```

El detalle de cada plugin está en su `README.md` (el de WhatsApp: [`plugins/whatsapp/README.md`](plugins/whatsapp/README.md)).

## 4. Las reglas

1. **Transversal significa transversal**: entra aquí lo que usan **más de una** app y es **igual en todas**. Lo que
   usa una sola app vive en esa app.
2. **Nada de negocio de una app**: ni nombres de apps, ni precios, ni catálogos, ni contratos. Sin excepciones.
3. **Sin secretos y sin datos de clientes**: la base es pública. Ni tokens, ni números de teléfono reales, ni `.env`.
4. **El pin se quema**: lo que se consume es un SHA publicado, no una rama.
5. **El gate en verde**: `deno task check`, `deno lint`, `deno task check:tipado` y `deno task test` antes de commitear.
   Una prueba roja por un refactor se **borra** (la obsoleta) y se siembra la mínima del encargo; si el fallo es real, se
   arregla el código.

## 5. Lo que NO es esta carpeta

- No es la base del backend: eso es esta misma repo, [`muestralo-api`](https://github.com/Jeff-Aporta/muestralo-api)
  (también pública, también por CDN). Aquí solo los **plugins transversales**.
- No son las utilidades de envío de WhatsApp (la Cloud API de Meta): eso es
  [`Jeff-Aporta/whatsapp-bot`](https://github.com/Jeff-Aporta/whatsapp-bot), el vendor de mensajería.

El plan que manda en todo esto: `muestralo-full/agents/specs/PLAN-REORGANIZACION.md`.
