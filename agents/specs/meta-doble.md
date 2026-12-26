---
title: El doble de Meta (valida como Meta y devuelve sus errores reales)
description: "Un simulador de la Graph API de Meta: valida el cuerpo del mensaje como lo haría Meta y devuelve sus errores reales (131009, 131047, 131026, 131053…). Lo usan el bot y el CRM."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, specs, whatsapp, meta]
aliases: [doble, meta, graph]
---

# El doble de Meta (valida como Meta y devuelve sus errores reales)

## Qué es

Un **doble** de `POST /{phone_number_id}/messages` (la Cloud API de WhatsApp). Recibe el **cuerpo** que se iba a
mandar y contesta lo que contestaría Meta: el `wamid` del mensaje, o el
**error real de Meta** con su código, su mensaje, su tipo y su traza.

No llama a Meta: sirve para probar el bot y el CRM **sin gastar cuota** y sin necesitar una cuenta de verdad.

| Qué | Dónde |
|---|---|
| El doble | `agents/scripts/messaging/whatsapp/src/gateway/meta-doble.ts` |
| Sus tipos | `agents/scripts/messaging/whatsapp/src/gateway/schemas.ts` |
| Sus pruebas | `agents/scripts/messaging/whatsapp/tests/gateway/meta-doble.test.ts` |
| Quién lo usa | el bot (`src/gateway/graph.ts`) y el CRM (por CDN, con su SHA pineado) |
| Quién arma los cuerpos que juzga | el traductor: [traductor-mensaje.md](traductor-mensaje.md) |

## Qué garantiza

1. **Valida como Meta**: los campos obligatorios, los tipos y los largos, con los límites que Meta publica.
2. **Devuelve sus errores reales**: `131008` (falta un campo obligatorio), `131009` (un valor no vale), `131051`
   (tipo de mensaje que no existe), `131026`, `131047`, `131053`, `132000`, `130429`… con el formato de la Graph API
   (`error.code`, `error.message`, `error.type`, `error.details`, `error.fbtrace_id`).
3. **No gasta nada**: el bot juzga el cuerpo **antes** de llamar a Meta. Un rechazo definitivo se intenta **una** vez.
4. **El asesor lee palabras**: el CRM traduce el código a una frase (nunca ve el código).

## Los límites que hace cumplir (y de dónde salen)

Todos de la documentación oficial de Meta
([`messages`](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api)
y [los errores](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)):

| Qué | Límite |
|---|---|
| El texto de un mensaje suelto (`text.body`) | 4096 caracteres |
| El texto de un mensaje de botones o de un enlace | 1024 caracteres |
| El texto de un mensaje de lista | 4096 caracteres |
| El pie de un medio (`caption`) | 1024 caracteres |
| Los botones de respuesta | 3, con el título de 20 caracteres y el `id` de 256 |
| El texto del botón que abre la lista | 20 caracteres |
| Las secciones de una lista | 10 |
| Las filas de una lista | 10 **en total** (no por sección), con el título de 24, la descripción de 72 y el `id` de 200 |
| El título de una sección | 24 caracteres |
| El texto del botón de un enlace (`display_text`) | 20 caracteres |
| Una imagen | 5 MB |
| Un audio o un video | 16 MB |
| Un documento | 100 MB |
| Un sticker | 512 KB (webp) |

## La tabla de casos (CRM → petición → cuerpo del bot → doble)

La cadena completa: lo que pide el asesor en el CRM, la petición que el CRM manda al bot, el cuerpo que el bot
arma para Meta y lo que el doble contesta. **Sin recortar** el cuerpo (lo que el doble juzga tal cual); el bot
manda el cuerpo **recortado** a los límites de Meta (eso se marca en la última columna).

| # | Lo que pide el CRM | La petición del CRM | El cuerpo del bot | El doble contesta |
|---|---|---|---|---|
| 1 | Un texto | `{tipo:"texto", texto:"hola"}` | `text.body: "hola"` | 200 (wamid) |
| 2 | Un texto de 5000 caracteres | `{tipo:"texto", texto:"x"×5000}` | `text.body` de 5000 | **131009**: el texto tiene 5000 caracteres y Meta admite 4096 |
| 3 | Tres botones | `{tipo:"botones", texto:"elige", botones:[3]}` | `interactive/button` con 3 | 200 |
| 4 | Cuatro botones | `{tipo:"botones", botones:[4]}` | 4 botones | **131009** (sin recortar) / 200 con 3 botones (recortado) |
| 5 | Un botón de 25 caracteres | `{tipo:"botones", botones:[{titulo:"x"×25}]}` | `reply.title` de 25 | **131009** / 200 con el título de 20 (recortado) |
| 6 | Una lista | `{tipo:"lista", boton:"Ver opciones", secciones:[filas]}` | `interactive/list` con `action.button` | 200 |
| 7 | Una lista **sin** el botón que la abre | `{tipo:"lista", secciones:[filas]}` (el botón sale vacío) | `action.button` vacío | **131008**: la lista necesita el texto del botón que la abre |
| 8 | Una lista de 11 secciones | `{tipo:"lista", secciones:[11]}` | 11 secciones | **131009**: Meta admite 10 secciones |
| 9 | Una lista de 11 filas repartidas en dos secciones | `{tipo:"lista", secciones:[3 + 8]}` | 11 filas | **131009**: Meta admite 10 filas **en total** |
| 10 | Una fila de 25 caracteres | `{tipo:"lista", filas:[{titulo:"x"×25}]}` | `rows[].title` de 25 | **131009** / 200 con 20 (recortado) |
| 11 | Una descripción de 73 caracteres | `{tipo:"lista", filas:[{descripcion:"y"×73}]}` | `rows[].description` de 73 | **131009** / 200 con 72 (recortado) |
| 12 | Un enlace | `{tipo:"enlace", botones:[{url}]}` | `interactive/cta_url` | 200 |
| 13 | Un enlace cuyo botón de texto lleva 21 caracteres | (el texto del botón) | `display_text` de 21 | **131009** (este era un fallo real: el texto viejo llevaba 21) |
| 14 | Una imagen | `{tipo:"imagen", contenido:<bytes>}` | `image: {id: "media_id"}` (el bot la sube antes) | 200 |
| 15 | Una imagen de 6 MB | `{tipo:"imagen", contenido:<bytes>}` | (la subida) | **131053**: el archivo pesa 6 MB y WhatsApp admite hasta 5 MB |
| 16 | Una imagen de un tipo que no vale (un PDF como imagen) | `{tipo:"imagen", mime:"application/pdf"}` | (la subida) | **131053** |
| 17 | Una ubicación | `{tipo:"ubicacion", latitud, longitud}` | `location` | 200 |
| 18 | Una ubicación sin latitud | `{tipo:"ubicacion", longitud}` | `location` sin latitud | **131008** |
| 19 | Una tarjeta de contacto | `{tipo:"contacto", nombre, telefonos}` | `contacts` | 200 |
| 20 | Una tarjeta sin nombre | `{tipo:"contacto", telefonos}` | `contacts[].name` vacío | **131008** |
| 21 | Una reacción | `{tipo:"reaccion", emoji, idMensaje}` | `reaction` | 200 |
| 22 | Una reacción sin emoji | `{tipo:"reaccion", idMensaje}` | `reaction` sin emoji | **131008** |
| 23 | Una plantilla | `{tipo:"plantilla", nombre, idioma, parametros}` | `template` | 200 |
| 24 | Una plantilla con un parámetro de más | (la plantilla espera 2) | `components` con 1 | **132000**: la plantilla espera 2 parámetros y el mensaje lleva 1 |
| 25 | Un texto, 25 horas después del último mensaje del cliente | (idem) | (idem) | **131047**: han pasado más de 24 horas |
| 26 | Un texto a un número que no es de WhatsApp | (idem) | (idem) | **131026**: ese destinatario no es un número de WhatsApp |
| 27 | Un texto con el número sin cuota | (idem) | (idem) | **130429** (HTTP 429): demasiados mensajes seguidos |

## Los errores: cuándo sale cada uno

| Código | Cuándo | ¿Se reintenta? |
|---|---|---|
| `131008` | falta un campo obligatorio (`to`, `type`, `text.body`, `action.button`, `template.language.code`…) | No (es definitivo) |
| `131009` | un valor no vale: demasiado largo, demasiados botones, demasiadas filas o secciones | No |
| `131051` | el tipo de mensaje no lo admite la Cloud API | No |
| `131026` | el destinatario no es un número de WhatsApp (o no aceptó los términos) | No |
| `131047` | han pasado más de 24 horas desde el último mensaje del cliente (salvo plantilla) | No |
| `131053` | el medio no se pudo subir (tipo de archivo o peso) | No |
| `132000` | los parámetros de la plantilla no son los que la plantilla espera | No |
| `130429` | el número se pasó de cuota (HTTP 429) | Sí (con la espera que pida Meta) |

La regla de qué se reintenta es la del bot (`decide()` de `graph.ts`): el doble solo dice **qué** pasó.

## Cómo lo usa el bot

`createEnviador()` (en `src/gateway/graph.ts`) juzga el cuerpo **antes** de la primera llamada:

- si el doble dice que el cuerpo vale, se manda como siempre;
- si dice que no, se devuelve el error real de Meta (con su código) **sin llamar a Meta** y **sin reintentar**.

El doble **solo juzga**: los cuerpos los arma el traductor ([traductor-mensaje.md](traductor-mensaje.md), `aMeta()`), que ya recorta
a los límites de Meta lo que no cabe (así un texto de botón largo sale corto en vez de fallar) y pasa a lista las opciones que no
caben en botones. Para probar un cuerpo que Meta rechazaría, la prueba escribe el cuerpo a mano. (Antes el doble tenía `bodyOf()` con
una petición neutra; se borró al pasar al traductor.)

## Cómo lo usa el CRM

El CRM lo consume **por CDN** (jsDelivr, con el SHA pineado en su `deno.json`): el mismo módulo, los mismos errores.
Con él, el CRM puede

1. **validar antes de gastar**: arma el cuerpo de la petición (con el traductor) y se lo pasa al doble; si no vale, el asesor lee el
   motivo **en palabras** (y no se gastó una llamada ni una cuota);
2. **traducir el error**: cuando el bot devuelve un código de Meta, el API lo traduce a una frase (el código nunca
   se guarda tal cual).

## La trampa de los pines (por qué este módulo no importa nada)

El doble se baja por CDN: si arrastrara el alias desnudo de un repo que el CRM ya consume con OTRO pin, el CRM
mixaría dos versiones de ese repo en el mismo import map (la trampa que `check-pines.mjs` del CRM vigila). Por eso:

- `meta-doble.ts` no importa nada (juzgar no necesita el contrato de DER: armar cuerpos es del traductor, que sí lo importa);
- sus tipos viven en `src/gateway/schemas.ts` (que tampoco importa nada) y **no** en `src/core/schemas.ts`, que sí
  arrastra el alias desnudo de DER.

## Los fallos reales que encontró

El doble no es un adorno: encontró dos cosas que el bot mandaba y Meta rechazaba.

1. **El texto del botón del enlace** («Abrir el link de pago») tenía **21 caracteres** y Meta admite **20**: todos los
   enlaces (los de pago) se rechazaban con `131009`. Ahora es «Abrir el link».
2. **Una lista podía llevar más de 10 filas** (el bot recortaba a 10 **por sección**, y Meta admite 10 **en total**):
   se rechazaba con `131009`. Ahora el doble lo ve antes de gastar.
