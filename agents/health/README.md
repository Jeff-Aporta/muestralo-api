# Salud (contexto `consistencia`)

Esta carpeta es el **semillero de los chequeos de salud**: el contexto `consistencia` del sistema de pruebas del
kit ISWC (chequeos periódicos de salud de un sistema ya en funcionamiento). Aquí vive **una suite por API**:

- `suite.json` — los casos base de **muestralo-api** (la API de este repo), con su intervalo y su reconfirmación.
- `whatsapp-bot.json` — los casos base del **bot de WhatsApp** (ocho invariantes; el QUÉ está en
  [`agents/specs/invariantes-whatsapp-bot.md`](../specs/invariantes-whatsapp-bot.md)).
- `logs.sqlite` — el SQLite de logs de tests del repo (tablas `salud_corridas`,
  `salud_chequeos`, `salud_cooldowns`, `salud_reconfirmaciones`; columna `contexto`;
  retención 30 días). Va trackeado en el repo.
- `logs-whatsapp-bot.sqlite` — la traza de las vueltas del bot (su propia SQLite, para no mezclarla).

## Cómo se corre

El runner es el del kit. Para el bot se usa la **copia vendorizada** (`agents/scripts/salud.ts` +
`agents/plugins/iswc-salud/`, con la cabecera `// @vendor`), porque el CLI del kit **no manda `apporigin`** en el
reporte: sin el nombre de la app, el error entra en el sistema de errores sin destino y no despierta a nadie. La
copia del bot lo manda (es el `app` de la cabecera de la suite):

```bash
# el bot de WhatsApp (su admin es admin-whatsapp-bot)
deno task salud correr --suite agents/health/whatsapp-bot.json --sqlite agents/health/logs-whatsapp-bot.sqlite --reportar http://127.0.0.1:8787

# la API de este repo (el runner del kit por CDN con el SHA pineado, nunca `@main`)
deno run -A --no-check "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@5467beb57c/agents/scripts/salud.ts" \
  correr --suite agents/health/suite.json --sqlite agents/health/logs.sqlite --reportar http://127.0.0.1:8432
```

- `estado` — el último estado por contexto.
- `purgar` — saca los registros con más de 30 días.

Si la falla se confirma tras la reconfirmación, el runner la reporta al sistema de errores de la
API (`--reportar <baseUrl>`), que despierta al admin.

## El inspector del bot (el detector)

Los casos del bot no son un `endpoint`: los mira el **inspector**, un script de solo lectura que vive con el bot
(`agents/scripts/messaging/whatsapp/scripts/invariantes.ts`):

```bash
cd agents/scripts/messaging/whatsapp
deno task invariantes                                  # los ocho casos, contra los datos de por omisión
deno run -A scripts/invariantes.ts --caso intento-registrado
deno run -A scripts/invariantes.ts --datos /var/lib/whatsapp-bot --todos
deno run -A scripts/invariantes.ts --json
```

| Opción | Qué hace |
|---|---|
| `--caso <nombre>` | Comprueba un caso solo. |
| `--todos` | Comprueba el catálogo entero. |
| `--datos <carpeta>` | Contra qué datos mira (por omisión, `datos/` del bot). |
| `--db` · `--intentos` · `--seguimiento` | Rutas sueltas (si no, salen del entorno: `WA_DB`, `WA_INTENTOS`, `WA_SEGUIMIENTO`). |
| `--url` | La salud del bot (`GET /salud`); por omisión `http://127.0.0.1:$PORT/salud`. |
| `--log` | El log del bot en JSONL (para cruzar los bloqueos con el registro de intentos). |
| `--crm` · `--crm-token` | La API de pagos (por omisión, `WA_CRM_API` y `WA_CRM_TOKEN`). |
| `--json` | Salida en JSON. |
| `--sin-copia` | Trabaja sobre los datos reales en vez de sobre una copia temporal. |

Códigos de salida: **0** sano · **1** con roturas · **2** el detector falló (no se pudo mirar).

- El inspector trabaja sobre una **copia temporal** de los datos (por omisión): los datos reales no se tocan.
- El detector **no repara**: solo observa y dice. Lo único que puede tocar, con `--marcar` explícito, son campos
  derivados (el motivo de un `fallido` sin motivo y el aviso en cola de un estado ya notificado).
- Un caso que no se puede mirar (no hay base, no hay API de pagos, no hay token) sale **OMITIDO**: no es una rotura.
- El detector **no está encendido**: nadie lo corre automáticamente hasta que el autor lo pida.

Los datos que se vigilan (en el VPS): `/var/lib/whatsapp-bot/whatsapp.sqlite`, `/var/lib/whatsapp-bot/intentos.json`,
`/var/lib/whatsapp-bot/seguimiento.json` y `GET /salud` del bot.

## Dar de alta un caso nuevo

1. Copia un `checks[]` del ejemplo y cambia `caso`, `criterio` y el comando o el endpoint.
2. `intervaloMin` es el intervalo prudente del caso (30 min por defecto).
3. `reconfirmacion` es su temporizador propio: cada cuánto se vuelve a mirar (`cadaMin`) y cuánto
   dura la holgura (`holguraMin`). Si la falla persiste al acabar la holgura, se reporta.
4. Si el caso es del bot, el comando apunta al inspector (`agents/scripts/messaging/whatsapp/scripts/invariantes.ts
   --caso <nombre>`) y el caso se añade al catálogo del inspector.
5. Escribe su prueba en `agents/scripts/messaging/whatsapp/tests/health/invariants.test.ts` y su línea en la spec.
