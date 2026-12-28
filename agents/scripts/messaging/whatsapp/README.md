# El bot de WhatsApp

> El gateway multi-número de la **Cloud API de Meta** con el bot de agente detrás: recibe el webhook, encola,
> razona y manda lo que el modelo redactó (con su razonamiento a la vista).

- **Qué es** (el QUÉ): [`../../specs/bots-anchored-to-agents.md`](../../../specs/bots-anchored-to-agents.md).
- **Cómo se despliega** (el CÓMO): [`../../runbooks/anchor-bots-to-agents.md`](../../../runbooks/anchor-bots-to-agents.md).
- **Su personalidad**: [`../../assistant-cli/assistant-wpp.md`](../../../assistant-cli/assistant-wpp.md) (y lo común en
  [`assistant.md`](../../../assistant-cli/assistant.md)).

## Cómo se ejecuta

```bash
deno run -A --config=deno.json src/index.ts
```

El servicio del VPS es `whatsapp-bot.service` (drop-in `80-agentes.conf`).

## Lo que hay dentro

| Carpeta | Qué es |
| --- | --- |
| `src/` | El bot: el gateway (`gateway.ts`), el envío por Graph API (`graph.ts`), el **traductor Meta ↔ mensaje de DER** (`gateway/traductor.ts` y `gateway/contrato.ts`: lo único que conoce la forma de Meta), el **doble de Meta** (`gateway/meta-doble.ts`), el bus (`bus.ts`), la voz (`stt.ts`), las ramas (`branches.ts`, `router.ts`), el prompt del canal (`dsh-bot.ts`), la **personalidad** (`personality.ts`) y la **cascada de respuesta con dsh** (`agent/acp.ts`, `agent/cascade.ts`) |
| `plugin/whatsapp/` | El plugin DER del canal: las tablas `whatsapp_*` (apps, números, contactos, conversaciones, mensajes, eventos) |
| `config/branches.yml` | El registro de ramas: lo **mecánico** (el lineamiento de cada una está en `assistant-wpp.md`) |
| `config/modelos-aprobados.json` | Los modelos que pasaron la prueba de entrada (los que pueden entrar en la cascada); lo escribe `scripts/prueba-entrada.ts` |
| `tests/` | Las pruebas del bot (sin red y sin cuota) |
| `scripts/` | Las tareas: `send.ts` (por el bus), `migrate-bus.ts`, `errors.ts`, `branches.ts`, `ensayo.ts` y `prueba-entrada.ts` (la prueba de entrada de los modelos) |
| `infra/` | Las plantillas de las unidades systemd (incluido el drop-in `80-agentes.conf`, el que ancla el bot a este repo) y del lanzador del agente público |
| `vendor/` | No hay carpeta `vendor/`: el módulo compartido (`deno-utils`: voz y reintentos) se consume por CDN con pin por SHA (alias `@jeff-aporta/deno-utils/` del `deno.json`) |

## Lo que NO está aquí

- **Las apps** (`app.yml`, `contract.md`): cada app en el repo de su API privada. El bot las carga de `WA_APPS_DIR`.
- **El estado**: `WA_ESTADO_DIR` (en el VPS, `/var/lib/whatsapp-bot`).
- **Los secretos**: el fichero de entorno del servicio.

## Lo que queda despierto (el webhook) y lo que ya no

Lo único que sigue despierto es el **webhook**: recibe el evento de Meta, **valida la firma**, **lo guarda en su
SQLite primero**, identifica la **app por su número** (`phone_number_id`) y, si esa app lo atiende, **despierta un
`dsh` con una sesión acotada** (`src/agent/despertador.ts`): el perfil de la app, su carpeta, un corte de tiempo y un
contexto mínimo (los md de `agents/` de la app + los últimos turnos). Lo que esa sesión devuelve son
**recomendaciones** (textos y acciones) para el asesor en el CRM. **Nunca se envía nada**.

| Variable | Defecto | Qué hace |
|---|---|---|
| `WA_RESPUESTA_AUTOMATICA` | `0` (apagada) | el bot que contesta solo. **Apagada** desde el 22-dic-2026: nada sale sin que un asesor lo decida |
| `WA_DESPERTADOR` | `1` (encendido) | el despertador (las recomendaciones para el asesor) |
| `WA_DESPERTADOR_TIMEOUT_MS` | el de `WA_DSH_TIMEOUT_MS` | el corte de la sesión acotada |
| `WA_DESPERTADOR_MAX_CHARS` | `24000` | el tope del contexto que se le da |
| `WA_APPS_DIR` | `apps/` | dónde están las apps (`app.yml` + `agents/*.md`): cada app, en el repo de su API |

El QUÉ (el contrato de la recomendación y las rutas del CRM) está en el repo del CRM:
`agents/specs/wpp-webhook-bajo-demanda.md`, y el corte en el VPS, en
`agents/runbooks/wpp-webhook-bajo-demanda.md`.

## Mensajes peligrosos (lo decide el CRM)

Antes de que un agente lea un mensaje, el bot le pregunta al CRM qué es (`GET bot/guardia`, por el id de Meta;
`src/core/guard.ts`). Hay **un solo guardián**, el del CRM: aquí no hay prompt ni listas de palabras.

| Clase | Qué hace el bot |
|---|---|
| `normal` | sigue como siempre |
| `ajeno` | vuelve al negocio con un texto fijo |
| `manipulacion` | rechaza y marca; al 2.º intento cierra la sesión |
| `inyeccion` | rechaza sin decir qué detectó |
| sin clase (CRM caído, más de 8 s, sin revisar) | ningún agente lo lee: queda en el chat del CRM para una persona |

El despertador solo abre sesión con un mensaje `normal`. En los turnos anteriores, lo marcado y lo no revisado se cambia por
`[mensaje retirado por seguridad]`, y el texto del cliente va siempre entre marcas con un valor al azar. El registro de
intentos guarda el id del mensaje, no su texto.

**Requisitos:** `WA_CRM_API` y `WA_CANAL_TOKEN` (el `CANAL_TOKEN` del CRM) en el bot, y `CRM_GUARDIA=1` en el CRM. Si falta
alguno no hay clase, y sin clase el bot no recomienda ni contesta.

## Los avisos de estado y el CRM (y lo que pasa cuando no se pueden entregar)

Meta avisa al bot de cada paso de un mensaje nuestro (enviado, entregado, visto, fallido). El bot guarda cada
aviso en su propia base (con la hora que dijo Meta) y se lo entrega al CRM por `POST bot/estado`
(`src/gateway/estados-crm.ts`). Con el CRM caído no se pierde ninguno: el aviso queda guardado y se reintenta.

Para entregarlo hacen falta dos cosas del entorno del bot: **`WA_CRM_API`** (la dirección del CRM, con el
prefijo `/api`) y **`WA_CANAL_TOKEN`** (el token del canal). Si falta una de las dos:

| Qué falta | Qué hace el bot |
|---|---|
| la dirección del CRM | una línea `crm_sin_config` (con el motivo) y el reenvío **en pausa**: no se pierde ningún aviso, se entregan cuando vuelva la configuración |
| el token del canal | igual: una línea `crm_sin_config` y el reenvío en pausa |

El aviso sale **una vez por causa y por ventana de 30 minutos** (`NOTICE_WINDOW_MS` en
`src/gateway/error-reporter.ts`): el registro no se llena de ruido. Antes, este fallo se repetía cada 30 segundos
(`estados_crm_error`, 815 veces seguidas) y nadie lo vio: ese evento **ya no existe en el código del bot**.

Cuando el bot sí tiene la dirección y el token pero **no puede entregar** los avisos (el CRM no contesta, contesta
con error, o la petición falla), lo reporta al CRM por su puerta de errores:

```
POST {WA_CRM_API}/errores/fuente
authorization: Bearer {WA_CANAL_TOKEN}
content-type: application/json

{"clave":"puente_bot_sin_token","contexto":{"motivo":"…","canal":"whatsapp"}}
```

Si ese reporte tampoco se puede hacer (no hay CRM, no hay token), **no es un fallo nuevo**: queda como aviso en el
registro del bot (`crm_error_fuente_no_reportado`), sin reintentar en bucle.

Los eventos que quedan en el registro del bot, con su regla:

| Evento | Cuándo sale | Regla |
|---|---|---|
| `crm_sin_config` | falta la dirección del CRM o el token del canal | una vez por causa y por ventana de 30 min |
| `crm_estados_no_entregados` | el bot tenía todo y no pudo entregar | una vez por motivo y por ventana de 30 min |
| `crm_error_fuente_no_reportado` | el reporte al CRM tampoco se pudo hacer | una vez por motivo y por ventana de 30 min |

`GET /salud` dice si falta cada cosa (`crm`: la dirección, `crm_token`: el token del canal).

## El perfil del negocio (lo que el CRM pide)

El CRM no tiene el token de Meta: lo pide al bot por dos rutas de administración (`x-admin-token`):

- `GET /medio?phoneId=<id>&id=<archivo>` — un archivo que mandó el cliente (foto, nota de voz, documento), descargado de Meta;
- `GET /perfil-negocio?phoneId=<id>` — el perfil del negocio y los datos del número;
- `POST /perfil-negocio` — cambia el perfil (los campos y la foto) y devuelve cómo quedó.

Un número que este servicio no conoce, o un campo que no vale, es `400` con su motivo; si Meta falla es `502`
con su motivo (nunca con el token). El CÓMO está en
[`../../runbooks/perfil-negocio-del-crm.md`](../../../runbooks/perfil-negocio-del-crm.md).

## El doble de Meta (el cuerpo se juzga antes de gastarlo)

`src/gateway/meta-doble.ts` es un **simulador de la Graph API de Meta**: valida el cuerpo del mensaje como lo haría
Meta (los campos obligatorios, los tipos y los largos) y devuelve sus errores reales (`131009`, `131047`, `131026`,
`131053`…). El bot lo usa **antes** de llamar a Meta (un rechazo definitivo se intenta una vez y no gasta cuota), y
el CRM lo consume **por CDN** para poder validar lo que va a mandar y traducir el error a palabras.

Los tipos del doble están en `src/gateway/schemas.ts` (y no en `src/core/schemas.ts`) porque este módulo se baja por
CDN: si arrastrara el alias desnudo de DER, el CRM mezclaría dos versiones de DER en su import map.

El QUÉ (con la tabla de casos completa: CRM → petición → cuerpo del bot → doble) está en
[`../../specs/meta-doble.md`](../../../specs/meta-doble.md).

## El traductor del mensaje

`src/gateway/traductor.ts` es el **único** módulo que conoce la forma de Meta: traduce lo que llega al mensaje de DER (`ZMensaje`) y lo que
sale (`Contenido`) a los cuerpos de Meta, decide con `ajustarA` qué cabe en el canal (botones, lista o texto numerado) y toma la hora y el
estado de los que registra Meta. El contrato se importa de DER (`src/gateway/contrato.ts`, pin `contrato` de `PINES.json`) y nunca se redefine.
Detalle y tabla tipo de Meta → campo del contrato: [`../../specs/traductor-mensaje.md`](../../../specs/traductor-mensaje.md).
