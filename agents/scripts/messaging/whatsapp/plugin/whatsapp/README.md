---
title: El plugin whatsapp (de este repo)
tags: [muestralo-wpp, plugin]
aliases: [README, readme]
---

# El plugin `whatsapp` (de este repo)

El plugin que guarda lo que pasa por la **Cloud API de Meta**: las apps, los números, los contactos, las
conversaciones, los mensajes y los eventos (todo lo que llega, en crudo).

Antes vivía en el core (`@Jeff-Aporta/DER`); ahora es **de esta app**: el bot es su único dueño y su base es la
del bot. Del core solo se toma lo transversal (el servidor y la base).

- **El contrato (qué se garantiza y con qué reglas)**: [[whatsapp|agents/specs/whatsapp.md]].
- **Las pruebas**: `tests/plugin-whatsapp.test.ts` (el plugin), `tests/gateway.test.ts` (el canal),
  `tests/shortener.test.ts` y `tests/links.test.ts` (los enlaces cortos y el CDN).

## Montarlo

```ts
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "./plugin/whatsapp/server.ts";

const db = sqliteDatabase("datos/whatsapp.sqlite");
const wa = crearWhatsapp({
  db,
  cfg: {
    apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" }],   // EJEMPLO: una app concreta
    numeros: [{ iphone: "1522115044307992", app: "demo" }],   // EJEMPLO: una app concreta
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
| `estados` | `whatsapp_estados` | `id` (pk), `wamid`, `estado` (`enviado`/`entregado`/`leido`/`fallido`), `error`, `fh` (la hora que dijo Meta), `fhcre`, `iphone`, `intentos`, `espera`, `entregado`, `fhultimo` |

Los estados de un mensaje: `recibido`, `pendiente`, `enviado`, `entregado`, `leido`, `fallido`.

**Los avisos de estado de Meta** (lo que Meta dice de cada mensaje nuestro) se guardan UNO POR AVISO en
`whatsapp_estados`: así cada paso (enviado, entregado, visto) tiene su hora, que es la que dice Meta. De ahí los
entrega el bot al CRM (`POST bot/estado`), con reintentos: si el CRM está caído, el aviso no se pierde (queda
guardado y se vuelve a intentar; al arrancar se retoman los pendientes).

El listado de cada entidad sale con sus **datos públicos** (los marcados con `listar`): el contrato de una app y su
configuración no se publican.

## Los verbos

Lo que se le puede pedir (los verbos de servidor; el mismo contrato en el cliente son las rutas de más abajo):

`vincularApp` · `vincularNumero` · `numeros` · `appDeNumero` · `registrarEntrante` · `abrirConversacion` ·
`guardarSaliente` · `actualizarEstado` · `historial` · `ventanaAbierta` · `registrarEvento` · `procesarWebhook` ·
`conversaciones` · `registrarEstado` · `estadosPendientes` · `marcarEstado`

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
- **En el core**: lo transversal —el servidor y la base (`@Jeff-Aporta/DER`)—, y los plugins `url` (el acortador de
  los enlaces de pago) y `cdn` (los archivos que el bot publica), que son comunes a todas las apps.
