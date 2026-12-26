---
title: bots-anchored-to-agents.md — Los bots de mensajería, anclados a agents/
description: "Los bots de WhatsApp y Telegram anclados a agents/: la personalidad en assistant-cli, los intermediarios en agents/scripts/messaging y lo que NO vive en el repo."
tags: [muestralo-api, agents, bots, whatsapp, telegram]
aliases: [bots anclados, bots, mensajeria]
---

# Los bots de mensajería, anclados a `agents/`

> Esta spec es el **QUÉ**: qué son los bots de mensajería, dónde vive cada cosa y qué garantiza el anclaje.
> El **CÓMO** (migrar, desplegar, volver atrás) está en [`../runbooks/anchor-bots-to-agents.md`](../runbooks/anchor-bots-to-agents.md).

## 1. Qué es esto

Los bots de **WhatsApp** (`whatsapp-bot.service`) y de **Telegram** (`telegram-cadena.service`) del VPS son **agentes**:
reciben un mensaje, se lo pasan al modelo y **mandan lo que el modelo redactó**, con su razonamiento a la vista. **No
hay plantillas**: lo que ve quien escribe lo escribe el agente, con las reglas de `agents/assistant-cli/`.

Antes vivían en repos aparte (`muestralo-wpp` y `muestralo-tg`, hoy **archivados** y de solo lectura). **Ahora están
anclados a este repo**: el código en `agents/scripts/messaging/` y la personalidad en `agents/assistant-cli/`.

## 2. El árbol

```
agents/
├── assistant-cli/                     LA PERSONALIDAD (qué dice el agente)
│   ├── assistant.md                   lo común: personalidad, tono, estilo, seguridad, calma, idioma
│   ├── assistant-wpp.md               el canal de WhatsApp: reglas, política, derivación y los lineamientos de las ramas
│   ├── assistant-tg.md                el canal de Telegram: reglas y qué es ese bot
│   └── invoke.ts                      la invocación del asistente (sesión, perfil concatenado, modelo)
└── scripts/
    └── mensajeria/                    LOS INTERMEDIARIOS (el código)
        ├── README.md                  qué es cada intermediario y qué NO es
        ├── PINES.json                 el pin de DER de cada bot (declarado, no accidental)
        ├── whatsapp/                  el bot de WhatsApp: webhook de Meta, envío por Graph API, bus, voz, enlaces
        └── telegram/                  el bot de Telegram: bus de Telegram, envío, voz, hilos
```

## 3. La personalidad: en `agents/assistant-cli/`, no en el código

**El código no lleva la personalidad escrita.** Los bots la **leen** de los `.md` (`src/personality.ts` de cada bot):

| Fichero | Qué contiene | Quién lo lee |
| --- | --- | --- |
| `assistant.md` | La personalidad común: qué es un asistente aquí, el tono, el estilo, la seguridad, la calma, el idioma | Los dos bots |
| `assistant-wpp.md` | El canal de WhatsApp: qué es este canal, el trato, las reglas, la política, la derivación, qué sabe hacer por la app y **el lineamiento de cada rama** | El bot de WhatsApp |
| `assistant-tg.md` | El canal de Telegram: qué es este canal, el trato, las reglas y qué es ese bot | El bot de Telegram |

**Cambiar el tono, las reglas o los límites es editar un `.md`**: no es tocar TypeScript ni desplegar código.

Las secciones que el bot lee por nombre (las que importan para el prompt) son: `Qué es un asistente aquí`, `Tono`,
`Trato`, `Estilo`, `Seguridad`, `Calma`, `Idioma`, `Reglas del canal`, `Herramientas`, `Herramientas con raíz` y
`Política del canal`. El bot **avisa por el log** y sigue con un texto de reserva si un fichero no está (un bot que no
arranca es peor que un bot sin personalidad).

## 4. Los intermediarios: en `agents/scripts/messaging/`

Los intermediarios **no son bots**: son las herramientas de mensajería que conectan el canal con el agente.

| Intermediario | Dónde | Qué hace |
| --- | --- | --- |
| Webhook de Meta | `whatsapp/src/gateway.ts` | Recibe el webhook, verifica la firma, normaliza el mensaje y encola |
| Traductor Meta ↔ mensaje de DER | `whatsapp/src/gateway/traductor.ts` | El único que conoce la forma de Meta: traduce lo que llega y lo que sale al mensaje de DER ([traductor-mensaje.md](traductor-mensaje.md)) |
| Envío por Graph API | `whatsapp/src/graph.ts` | Manda los cuerpos que arma el traductor (y sube medios); reintenta lo reintentable |
| Acortador y CDN | `whatsapp/src/shortener.ts`, `whatsapp/src/public.ts` | El enlace corto del cobro y el CDN propio del bot |
| Firma y BSUID | `whatsapp/src/firma.ts`, `whatsapp/src/bsuid.ts` | La firma del webhook y el identificador de Meta |
| Bus de mensajería | `whatsapp/src/bus.ts`, `whatsapp/src/central.ts` | El único camino de salida del sistema central |
| Cola de respuestas | `whatsapp/src/queue.ts` | Serializa las respuestas por conversación |
| Transcripción de voz | `whatsapp/src/stt.ts`, `telegram/src/stt.ts` | La nota de voz, transcrita (Groq, con respaldo) |
| Enlace de pago | `whatsapp/src/router.ts` (+ `crm-api.ts`) | El enlace de cobro lo crea **la API**, nunca el bot |
| Ramas como datos | `whatsapp/config/branches.yml` | Lo mecánico de cada rama (modelo, perfil, canal, acción) |
| Bus de Telegram | `telegram/src/telegram-api.ts` | La API de Telegram (recepción y envío) |
| Recepción e hilos | `telegram/src/reception.ts`, `telegram/src/threads.ts` | Normaliza el mensaje y sabe quién puede hablar |

El **registro de ramas** (`config/branches.yml`) se queda con lo **mecánico**. El **lineamiento** de cada rama (qué tiene
que hacer el agente en ese caso) está en `assistant-wpp.md`, en la sección `### rama <id>`: el bot lo lee de ahí
(`src/branches.ts`). Lo que antes eran textos fijos de rama son **lineamientos**: los escribe quien manda, en el `.md`.

## 5. Lo que NO está en este repo (y por qué)

| Qué | Dónde vive | Por qué |
| --- | --- | --- |
| Las definiciones de cada app (`app.yml`, `contract.md`) | El repo de la API privada de cada app | Son **lógica de negocio**: en la base no entra (ver [`limits.md`](limits.md)) |
| El estado del bot (base, contadores, trabajo) | `/var/lib/whatsapp-bot/`, `/opt/estudio-videos/telegram/` | Son datos de clientes: nunca en el repo |
| Los secretos | El entorno (`/etc/whatsapp-bot/whatsapp.env`) | Nunca en el repo, ni en un `.md`, ni en el log |
| El pin de DER de cada bot | [`PINES.json`](../scripts/messaging/PINES.json) | Cada bot es un despliegue con su runtime: su pin es una **decisión declarada** |

El bot carga las apps de `WA_APPS_DIR` (si no está, de `apps/` junto a él). En el VPS **no hay** carpeta `apps/` en el
repo: cada app trae la suya.

## 6. Los pins de DER (y por qué no hay uno solo)

Cada bot es un **proceso y un despliegue** con su propio runtime: por eso cada uno tiene su `deno.json` y su **pin de
DER**. El pin **no es un descuido**: está declarado en `PINES.json` y el gate `deno task pin:der` lo comprueba:

- todo `deno.json` del repo declara un **SHA de 40 hex** (nunca `@main`, nunca una etiqueta);
- **un solo SHA por ámbito**: la base tiene el suyo y cada bot el suyo;
- cada pin declarado en `PINES.json` es **exactamente** el que tiene su `deno.json`.

Un día, cuando los bots se actualicen a la misma DER que la base, `PINES.json` queda con un solo ámbito y el gate
vuelve a ser el de antes.

## 7. Los servicios (unidades systemd)

| Servicio | Qué es | Dónde arranca |
| --- | --- | --- |
| `whatsapp-bot.service` | El bot de WhatsApp (gateway multi-número de Meta) | `agents/scripts/messaging/whatsapp/` |
| `telegram-cadena.service` | El bot de Telegram (notificaciones y administración) | `agents/scripts/messaging/telegram/` |

Las unidades **no** cambian de comportamiento: cambian **dónde arrancan** (el `WorkingDirectory` y el `ExecStart` del
drop-in `80-agentes.conf`). Todo lo demás (el entorno, el estado, el perfil dsh, el canal, el rol) sigue igual.

El drop-in **está en el repo**, en `infra/80-agentes.conf` de cada bot (`agents/scripts/messaging/<bot>/infra/`): se
copia al `…service.d/` del VPS. El anterior (`70-perfil.conf`, el perfil dsh) queda guardado como `.bak`.

El procedimiento (con el **qué hacer si falla**) está en
[`../runbooks/anchor-bots-to-agents.md`](../runbooks/anchor-bots-to-agents.md).

## 8. Los límites (lo que este anclaje NO cambia)

- **WhatsApp es asistencia, Telegram es soporte.** La política está en `assistant-wpp.md` y en `assistant-tg.md`, y en
  el guard determinista del bot: por WhatsApp no se modifica el sistema.
- **El bot no inventa**: precios, estados, referencias ni enlaces salen de la API. Los enlaces de pago los crea la API.
- **El bot no se queda mudo**: si el modelo no puede responder, el bot lo dice (o usa el texto de reserva) y sigue.
- **Los textos de reserva** (el lamento, el aviso de fuera de tema, la voz que no se entendió) siguen en el código: son
  el **relevo** cuando no hay modelo. Lo que el agente redacta es lo que se ve cuando hay modelo.
- **El estado y los secretos** no están en el repo: están en `/var/lib/…` y en el entorno.

## 9. Las pruebas

Las de los bots son las suyas (`agents/scripts/messaging/<bot>/tests/`), y el gate del repo las corre:

```bash
deno task check:messaging   # tipos de los dos bots (con su propio deno.json)
deno task test:messaging    # las pruebas de los dos bots
deno task pin:der            # los pins
```

Lo que se comprueba de este anclaje: `tests/personality.test.ts` de cada bot (la personalidad sale del `.md` y el
código no la lleva escrita) y el gate de los pins.
