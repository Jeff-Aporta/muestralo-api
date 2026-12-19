# Los intermediarios de mensajería

> Aquí viven los **bots de mensajería** del estudio: el de **WhatsApp** (`whatsapp/`) y el de **Telegram**
> (`telegram/`). Son **agentes**, no plantillas: reciben el mensaje, razonan y mandan lo que redactaron, con su
> razonamiento a la vista.
>
> El **QUÉ** (qué son y qué garantizan) está en [`../../specs/bots-anchored-to-agents.md`](../../specs/bots-anchored-to-agents.md).
> El **CÓMO** (desplegar y volver atrás) está en [`../../runbooks/anchor-bots-to-agents.md`](../../runbooks/anchor-bots-to-agents.md).
> La **personalidad** (qué dice el agente) está en [`../../assistant-cli/`](../../assistant-cli/).

## Qué hay aquí

| Carpeta | Qué es | Cómo arranca |
| --- | --- | --- |
| `whatsapp/` | El bot de WhatsApp: el gateway multi-número de la Cloud API de Meta, el envío por Graph API, el bus, la voz, los enlaces de pago y las ramas | `deno run -A --config=…/whatsapp/deno.json …/whatsapp/src/index.ts` |
| `telegram/` | El bot de Telegram: el bus con la API de Telegram, el envío, los hilos, la voz y las citas | `deno run -A --config=…/telegram/deno.json …/telegram/scripts/start.ts` |

Y un fichero de decisiones: [`PINES.json`](PINES.json) (el pin de DER de cada bot).

## El despliegue (las unidades)

Cada bot es un servicio systemd del VPS que arranca **desde aquí**:

| Servicio | Unidad | Drop-in | Qué cambia |
| --- | --- | --- | --- |
| WhatsApp | `whatsapp-bot.service` | [`whatsapp/infra/80-agentes.conf`](whatsapp/infra/80-agentes.conf) | Solo `WorkingDirectory` y `ExecStart` (y `WA_ESTADO_DIR`) |
| Telegram | `telegram-cadena.service` | [`telegram/infra/80-agentes.conf`](telegram/infra/80-agentes.conf) | Solo `WorkingDirectory` y `ExecStart` |

El drop-in **está en el repo**: se copia al `/etc/systemd/system/<svc>.service.d/` (el anterior queda como `.bak`). Todo lo
demás (el entorno, los secretos, el estado, los drop-ins viejos) no se toca. El procedimiento, con la verificación y el
rollback, está en [`../../runbooks/anchor-bots-to-agents.md`](../../runbooks/anchor-bots-to-agents.md).

## Los intermediarios (lo que hay dentro)

Son **herramientas de mensajería**, no bots: conectan el canal con el agente.

| Intermediario | Dónde | Qué hace |
| --- | --- | --- |
| Webhook de Meta | `whatsapp/src/gateway.ts` | Recibe el webhook, verifica la firma, normaliza y encola |
| Envío por Graph API | `whatsapp/src/graph.ts` | Manda texto, medios, botones y plantillas; reintenta lo reintentable |
| Acortador y CDN | `whatsapp/src/shortener.ts`, `whatsapp/src/public.ts` | El enlace corto del cobro y el CDN propio del bot |
| Firma y BSUID | `whatsapp/src/firma.ts`, `whatsapp/src/bsuid.ts` | La firma del webhook y el identificador de Meta |
| Bus de mensajería | `whatsapp/src/bus.ts`, `whatsapp/src/central.ts` | El único camino de salida del sistema central |
| Cola de respuestas | `whatsapp/src/queue.ts` | Serializa las respuestas por conversación |
| Transcripción de voz | `*/src/stt.ts` | La nota de voz, transcrita (Groq, con respaldo) |
| Bus de Telegram | `telegram/src/telegram-api.ts` | La API de Telegram: recepción y envío |
| Recepción e hilos | `telegram/src/reception.ts`, `telegram/src/threads.ts` | Normaliza el mensaje y sabe quién puede hablar |

Lo que **antes eran textos fijos de rama** son ahora **lineamientos**: están en
[`../../assistant-cli/assistant-wpp.md`](../../assistant-cli/assistant-wpp.md), en la sección `### rama <id>`, y el bot
los lee (`whatsapp/src/branches.ts`). El registro `whatsapp/config/branches.yml` se queda con lo **mecánico** (modelo,
perfil, canal, acción).

## Qué NO está aquí

- **Las apps**: cada app (su `app.yml` y su `contract.md`) vive en el repo de su API privada. El bot las carga de
  `WA_APPS_DIR`.
- **El estado**: la base, los contadores y el trabajo van a `/var/lib/whatsapp-bot/` (WhatsApp) y
  `/opt/estudio-videos/telegram/` (Telegram).
- **Los secretos**: en el entorno del servicio. Nunca aquí.
- **La personalidad**: en [`../../assistant-cli/`](../../assistant-cli/).

## Las pruebas

```bash
deno task check:messaging   # tipos de los dos bots (con su propio deno.json)
deno task test:messaging    # las pruebas de los dos bots
```

Cada bot trae sus pruebas en su carpeta (`tests/`). Las de este anclaje son `tests/personality.test.ts`: la
personalidad sale del `.md` y el código no la lleva escrita.
