# El bot de WhatsApp

> El gateway multi-número de la **Cloud API de Meta** con el bot de agente detrás: recibe el webhook, encola,
> razona y manda lo que el modelo redactó (con su razonamiento a la vista).

- **Qué es** (el QUÉ): [`../../specs/bots-anclados-a-agents.md`](../../specs/bots-anclados-a-agents.md).
- **Cómo se despliega** (el CÓMO): [`../../runbooks/anclar-bots-a-agents.md`](../../runbooks/anclar-bots-a-agents.md).
- **Su personalidad**: [`../../assistant-cli/assistant-wpp.md`](../../assistant-cli/assistant-wpp.md) (y lo común en
  [`assistant.md`](../../assistant-cli/assistant.md)).

## Cómo se ejecuta

```bash
deno run -A --config=deno.json src/index.ts
```

El servicio del VPS es `whatsapp-bot.service` (drop-in `80-agentes.conf`).

## Lo que hay dentro

| Carpeta | Qué es |
| --- | --- |
| `src/` | El bot: el gateway (`gateway.ts`), el envío por Graph API (`graph.ts`), el bus (`bus.ts`), la voz (`stt.ts`), las ramas (`ramas.ts`, `enrutador.ts`), el prompt del canal (`bot-dsh.ts`) y la **personalidad** (`personalidad.ts`) |
| `plugin/whatsapp/` | El plugin DER del canal: las tablas `whatsapp_*` (apps, números, contactos, conversaciones, mensajes, eventos) |
| `config/ramas.yml` | El registro de ramas: lo **mecánico** (el lineamiento de cada una está en `assistant-wpp.md`) |
| `tests/` | Las pruebas del bot (sin red y sin cuota) |
| `scripts/` | Las tareas: `enviar.ts` (por el bus), `migrar-bus.ts`, `errores.ts`, `ramas.ts`, `ensayo.ts` |
| `infra/` | Las plantillas de las unidades systemd (incluido el drop-in `80-agentes.conf`, el que ancla el bot a este repo) y del lanzador del agente público |
| `vendor/` | No hay carpeta `vendor/`: el módulo compartido (`deno-utils`: voz y reintentos) se consume por CDN con pin por SHA (alias `@jeff-aporta/deno-utils/` del `deno.json`) |

## Lo que NO está aquí

- **Las apps** (`app.yml`, `contrato.md`): cada app en el repo de su API privada. El bot las carga de `WA_APPS_DIR`.
- **El estado**: `WA_ESTADO_DIR` (en el VPS, `/var/lib/whatsapp-bot`).
- **Los secretos**: el fichero de entorno del servicio.
