# El bot de Telegram

> El bot de **notificaciones y administración**: habla con el autor por hilos, razona sobre lo que le escriben y
> manda lo que el modelo redactó, con su razonamiento a la vista.

- **Qué es** (el QUÉ): [`../../specs/bots-anchored-to-agents.md`](../../../specs/bots-anchored-to-agents.md).
- **Cómo se despliega** (el CÓMO): [`../../runbooks/anchor-bots-to-agents.md`](../../../runbooks/anchor-bots-to-agents.md).
- **Su personalidad**: [`../../assistant-cli/assistant-tg.md`](../../../assistant-cli/assistant-tg.md) (y lo común en
  [`assistant.md`](../../../assistant-cli/assistant.md)).

## Cómo se ejecuta

```bash
deno run -A --config=deno.json scripts/start.ts
```

El servicio del VPS es `telegram-cadena.service` (drop-in `80-agentes.conf`). Con `--una-vez` hace una sola vuelta
(para las pruebas).

## Lo que hay dentro

| Carpeta | Qué es |
| --- | --- |
| `src/` | El bot: la API de Telegram (`telegram-api.ts`), la recepción (`reception.ts`), los hilos (`threads.ts`), las citas (`citations.ts`), la voz (`stt.ts`), el modelo (`model.ts`) y la **personalidad** (`personality.ts`) |
| `scripts/` | Las tareas: `start.ts` (el arranque), `chat-db.ts`, `chat-query.ts`, `shortcuts.ts` |
| `datos/` | La tabla de cortesías del camino rápido (`shortcuts.json`) |
| `tests/` | Las pruebas del bot (sin red y sin cuota) |
| `infra/`, `plantillas/` | Las plantillas de la unidad systemd (en `infra/`, el drop-in `80-agentes.conf`, el que ancla el bot a este repo) y del fichero de entorno |
| `vendor/` | No hay carpeta `vendor/`: el módulo compartido (`deno-utils`: voz) se consume por CDN con pin por SHA (alias `@jeff-aporta/deno-utils/` del `deno.json`) |

## Lo que NO está aquí

- **El estado** (la base del chat, las sesiones, los permisos, los temas): `TELEGRAM_ESTADO_DIR` (en el VPS,
  `/opt/estudio-videos/telegram`).
- **Los secretos** (el token): el fichero de entorno del servicio.
