---
title: El traductor del mensaje (Meta ↔ mensaje de DER)
description: "El único módulo del bot de WhatsApp que conoce la forma de Meta: traduce lo que llega al mensaje de DER (ZMensaje) y lo que sale (Contenido) a los cuerpos de Meta; decide con ajustarA qué cabe en el canal; la hora y el estado son los de Meta."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, specs, whatsapp, meta, contrato]
aliases: [traductor, mensaje-universal]
---

# El traductor del mensaje (Meta ↔ mensaje de DER)

Encargo `bot-mensaje-universal` (U5 de `PLAN-MENSAJE-UNIVERSAL`, §6): el bot de WhatsApp habla el **mensaje de DER** y solo un
módulo, `src/gateway/traductor.ts`, sabe cómo se ve Meta. El resto del bot (el gateway, el plugin, las ramas) no lo sabe.

| Qué | Dónde |
|---|---|
| El traductor (puro: sin red, sin base, sin reloj) | `agents/scripts/messaging/whatsapp/src/gateway/traductor.ts` |
| El contrato de DER (se importa, no se redefine) | `src/gateway/contrato.ts` ← `dist/contrato/mensaje.js` de DER, con el SHA de `PINES.json` (`contrato`) |
| Sus pruebas | `agents/scripts/messaging/whatsapp/tests/gateway/traductor.test.ts` |
| El doble de Meta (solo juzga cuerpos) | [meta-doble.md](meta-doble.md) |

## Los dos sentidos

| Sentido | Función | Qué hace |
|---|---|---|
| Entrada | `leerWebhook()` | Recorre el webhook: por cada cambio, los mensajes (`Entrante`) y los avisos de estado (`EstadoMeta`). Lo que no entiende lo salta. |
| Entrada | `traducirEntrante()` · `aMensaje()` | Un mensaje de Meta → `Entrante` → el `ZMensaje` completo (con `entregas[0]` = el `wamid`). |
| Entrada | `traducirEstado()` | Un aviso de Meta (`sent`, `delivered`, `read`, `failed`) → estado del contrato, hora de Meta, error y motivo. |
| Entrada | `normalizarWebhook()` | Les pone el BSUID de remitente a los mensajes de usuarios con username. |
| Salida | `aMeta(contenido, destino, opciones)` | `ZContenido` → uno o más cuerpos de `POST /{phone_number_id}/messages` (`Envio[]`). |
| Salida | `adaptarAlCanal()` | Decide qué cabe en el canal con `ajustarA` (ver reglas). |
| Fuera del contrato | `cuerpoPlantilla()` · `cuerpoLeido()` · `opciones.enlace` | La plantilla de Meta, el acuse de lectura y el botón de enlace suelto no son mensaje del contrato. |
| Cable del CRM | `deSolicitudCrm()` | La petición `WaRequest` de `POST /enviar` → `Contenido`. Es lo único que se borra cuando el CRM hable el contrato. |

## Tabla: tipo de Meta → campo del contrato

| Meta (entrante) | `tipo` | Dónde queda en el mensaje de DER | Texto legible (historial) |
|---|---|---|---|
| `text` | `texto` | `texto` | el texto |
| `interactive.button_reply` | `eleccion` | `opciones[0]` (`elegida`, `via: boton`, `orden` y `ireply` salen del id `opn:<mensaje>:<n>`); `texto` = título | el título |
| `interactive.list_reply` | `eleccion` | igual, `via: lista`, con su `descripcion` | el título |
| `button` (plantilla) | `eleccion` | igual, con el `payload` como id | el texto del botón |
| `image` · `video` | `imagen` · `video` | `archivos[0]` (`iarchivo` = id de medio de Meta, `pie` = caption, `mime`) | el pie |
| `audio` (también la nota de voz) | `audio` | `archivos[0]` | — |
| `document` | `documento` | `archivos[0]` (`nombre` = filename, `pie`) | el pie |
| `sticker` | `sticker` | `archivos[0]` | — |
| `location` | `ubicacion` | `ubicacion` (`lat`, `lng`, `nombre`, `direccion`) | el nombre del lugar |
| `contacts` | `contacto` | `contactos[]` (una fila por teléfono; `wa_id` si lo trae) | — |
| `reaction` | `reaccion` | `reaccion` (`idestino` = wamid, `emoji`; vacío = la quitó) | el emoji |
| cualquier otro (`order`, `system`, `unsupported`, `interactive` de formulario…) o uno con el cuerpo roto | `texto` sin texto | nada; `conocido: false` y el mensaje intacto en `crudo` | — |

| Contrato (saliente) | Meta |
|---|---|
| `texto` | `text` (en trozos de 4000 si es largo; `ireply`/`citar` → `context.message_id` del primero) |
| `archivos[]` | `image` · `audio` · `video` · `document` · `sticker`, uno por mensaje, con el `media_id`; el texto es el pie del primero que admite pie; un audio con pie manda el pie aparte |
| `opciones[]` | `interactive` `button` (≤ 3), `list` (más) o `text` numerado (ver regla 2) |
| `cobro` | con `enlace`: `interactive` `cta_url`; sin enlace: `text` que dice el valor |
| `ubicacion` | `location` |
| `contactos[]` | `contacts` (una tarjeta por nombre, con todos sus teléfonos) |
| `reaccion` | `reaction` (va sola) |

Un contenido puede salir en varios mensajes de Meta. Orden: archivos, ubicación, contactos, texto, cobro y opciones (lo último, porque a eso
contesta el cliente).

## Las reglas (cada una con su prueba)

1. **Lo desconocido no rompe.** Un tipo que Meta estrene, un tipo conocido con el cuerpo roto o un elemento que no es un objeto se
   traduce como `conocido: false` con el mensaje crudo intacto; el resto del webhook se lee igual.
2. **Lo que el canal no admite se decide ANTES de enviar** con `ajustarA` y `ZCapacidades` (`adaptarAlCanal`): de 1 a 3 opciones cortas
   (título ≤ 20, sin descripción ni sección) van como **botones**; más de 3, o con descripción, sección o título largo, van como **lista**
   (un título que no cabe en la fila pasa entero a su descripción); más de lo que admite el canal, o un canal sin opciones, van como
   **texto numerado** (`1. Título — descripción`). Lo que aún no cabe se devuelve en `faltas` y se recorta a los límites de Meta para que
   el mensaje salga.
3. **La hora y el estado son los de Meta.** `timestamp` del mensaje → `fhenvio`, `hora` y `entregas[0].fhenviado`; el de un aviso →
   su `hora`. Si Meta no la da, queda `null` (nunca se inventa): `hora` cae a la de llegada y quien guarda lo decide. Un estado que Meta
   estrene (`deleted`, `warning`…) no es un fallo y no cambia el mensaje. El estado del mensaje sale de sus entregas (`estadoDeEntregas`).
4. **Los ids de opción son `opn:<mensaje>:<n>`** (`n` desde 1, seguido entre secciones). La elección del cliente vuelve con ese id y se
   traduce como la elección de ESE mensaje (`ireply`) y ESA opción (`orden`). Los ids que decide el CRM en su petición se respetan.

## Lo que sigue pendiente (no es de este encargo)

- **El CRM aún no habla el contrato** (encargo `crm-mensaje-universal`, U3): lo que el bot le entrega por HTTP (`bot/entrante`, `bot/estado`,
  `bot/lectura`…) no cambia, y `POST /enviar` sigue recibiendo `WaRequest`. Cuando el CRM lo hable se borran `deSolicitudCrm` y `WaRequest`.
- El CRM, al subir su pin del doble, deja de tener `bodyOf()` (se borró del doble: armar cuerpos es del traductor).
- `iarchivo` es el id de medio de Meta mientras el bot no tenga almacén de archivos; con el almacén (U4), `opciones.mediaDe` traduce de uno a otro.
- Un cliente que contesta un texto numerado con «2» llega como texto: no se enlaza con la opción (no hay registro de lo que se mandó).
- El estado local de un saliente es `enviado` cuando Meta acepta la petición HTTP; el de Meta (`sent`, `delivered`, `read`) llega por el webhook y lo avanza.
