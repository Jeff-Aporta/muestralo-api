---
title: "El plugin whatsapp (el canal de WhatsApp)"
description: "El plugin DER que guarda lo que pasa por la Cloud API de Meta: apps, números, contactos, conversaciones, mensajes y eventos. Es transversal: lo monta cualquier API que hable con WhatsApp."
tags: [muestralo-api, utils, plugins, der, whatsapp]
aliases: [README, readme]
---

# El plugin `whatsapp`

El plugin que guarda lo que pasa por la **Cloud API de Meta**: las apps, los números, los contactos, las
conversaciones, los mensajes y los eventos (todo lo que llega, en crudo).

Es **transversal**: lo monta **cualquier** API que hable con WhatsApp (la base `muestralo-api` y las APIs privadas de
cada app). El bot es su primer consumidor, pero el plugin **no depende** del bot: el que **manda** los mensajes (el
`Enviador`) lo inyecta quien lo monta.

> **Origen**: este plugin venía del bot de WhatsApp (`Jeff-Aporta/whatsapp-bot`, hoy apartado como
> `zz-vacio-muestralo-wpp`). Aquí vive su **casa canónica**: la de un plugin transversal de DER.

- **El contrato general de un plugin**: [`../README.md`](../README.md).
- **Las pruebas**: [`../../tests/plugin-whatsapp.test.ts`](../../tests/plugin-whatsapp.test.ts).

## Montarlo

```ts
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "@jeff-aporta/muestralo-api/utils/plugins/whatsapp/server.ts";

const db = sqliteDatabase("datos/whatsapp.sqlite");
const wa = crearWhatsapp({
  db,
  cfg: {
    apps: [{ slug: "miapp", nombre: "Mi app", perfil: "dsh-chat-assistant", contrato: "# Contrato" }],   // EJEMPLO
    numeros: [{ iphone: "1522115044307992", app: "miapp" }],                                            // EJEMPLO
  },
});
await wa.seed();   // crea las tablas y deja creadas las apps y los números de `cfg`
```

El `seed` es idempotente: se puede volver a correr (sirve para cambiar de motor o para sumar columnas).

## Las entidades

| Entidad | Tabla | Columnas |
|---|---|---|
| `apps` | `whatsapp_apps` | `slug` (pk), `nombre`, `perfil`, `contrato`, `jconfig`, `bautorespuesta`, `bactivo`, `fhcre` |
| `numeros` | `whatsapp_numeros` | `iphone` (pk), `app`, `display`, `nombre`, `tipo` (`prueba`/`produccion`), `bactivo`, `fhcre` |
| `contactos` | `whatsapp_contactos` | `id` (pk), `waid` (único), `nombre`, `fhcre`, `fhult` |
| `conversaciones` | `whatsapp_conversaciones` | `id` (pk), `icontacto`, `iphone`, `app`, `estado` (`abierta`/`cerrada`), `fhventana`, `fhabierta`, `fhult` |
| `mensajes` | `whatsapp_mensajes` | `id` (pk), `wamid` (único), `iconversacion`, `direccion` (`entrante`/`saliente`), `tipo`, `texto`, `estado`, `error`, `jpayload`, `fhcre`, `fhestado` |
| `eventos` | `whatsapp_eventos` | `id` (pk), `iphone`, `campo`, `jpayload`, `fhcre` |

Los estados de un mensaje: `recibido`, `pendiente`, `enviado`, `entregado`, `leido`, `fallido`.

El listado de cada entidad sale con sus **datos públicos** (los marcados con `listar`): el contrato de una app y su
configuración no se publican.

## Los verbos

Lo que se le puede pedir (los verbos de servidor; en el cliente son las rutas de más abajo):

`vincularApp` · `vincularNumero` · `numeros` · `appDeNumero` · `registrarEntrante` · `abrirConversacion` ·
`guardarSaliente` · `actualizarEstado` · `historial` · `ventanaAbierta` · `registrarEvento` · `procesarWebhook` ·
`conversaciones`

`procesarWebhook` **valida** el payload con el Zod del webhook de Meta (`ZMetaWebhook`): lo que no es un webhook de
Meta se rechaza con un 400 y no se guarda nada (ni evento, ni mensaje). Lo que sí llega se guarda tal cual: el evento
crudo, los entrantes (una sola vez por `wamid`) y los estados.

## Las rutas

| Ruta | Qué hace |
|---|---|
| `GET whatsapp/conversaciones` | las últimas conversaciones (`?iphone=`, `?limite=`) |
| `GET whatsapp/historial` | los turnos de una conversación (`?iconversacion=`, `?max=`) |
| `POST whatsapp/vincular` | vincula (o mueve) un número a una app |

## La configuración

| Campo | Qué es |
|---|---|
| `ventanaHoras` | las horas de la ventana de servicio (24 por defecto) |
| `historial` | cuántos turnos guarda el historial (20 por defecto) |
| `apps[]` | las apps que deja creadas el seed |
| `numeros[]` | los números que deja creados el seed |

## La frontera

- **En este plugin**: lo que es del canal de WhatsApp (números, apps, conversaciones, mensajes, eventos).
- **En el core** (`@Jeff-Aporta/DER`): lo transversal —el servidor y la base—, y los plugins `url` y `cdn`.
- **En `whatsapp-bot`** (el vendor público): las **utilidades de envío** (la Graph API de Meta, la firma del webhook,
  los reintentos): el `Enviador` que se le inyecta a este plugin.
