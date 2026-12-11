---
title: anclar-bots-a-agents.md — Anclar los bots a agents/ y desplegarlos
description: "Anclar los bots a agents/ y desplegarlos: el estado previo de las unidades, los drop-ins con su .bak, la verificacion y como volver atras."
tags: [muestralo-api, agents, bots, runbook, systemd]
aliases: [anclar bots, anclar-bots-a-agents, bots anclados]
---

# Anclar los bots a `agents/` y desplegarlos

> Runbook (el **CÓMO**): cómo se deja el bot de WhatsApp y el de Telegram arrancando desde
> `agents/scripts/mensajeria/`, cómo se comprueba y **cómo se vuelve atrás**. El QUÉ está en
> [`../specs/bots-anclados-a-agents.md`](../specs/bots-anclados-a-agents.md).

## Cuándo se usa

- Los bots tienen que vivir en este repo (no en repos aparte).
- Cambia la personalidad (`agents/assistant-cli/*.md`) y hay que reiniciar para que se vea.
- Un bot no arranca, o hay que devolverlo a su sitio anterior.

## Las rutas

| Qué | PC | VPS |
| --- | --- | --- |
| El repo | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| Los bots | `<repo>/agents/scripts/mensajeria/{whatsapp,telegram}` | idem |
| Las unidades | — | `/etc/systemd/system/whatsapp-bot.service.d/`, `/etc/systemd/system/telegram-cadena.service.d/` |

## 1. Antes de tocar nada: el estado de las unidades

Se anota lo que hay (sin valores secretos: **nombres** de variables y rutas):

```bash
systemctl cat whatsapp-bot telegram-cadena > /tmp/units-antes.txt
systemctl is-active whatsapp-bot telegram-cadena
```

Con lo anotado se escribe la fila «units antes» del informe. En este VPS, antes del anclaje:

| Unidad | `WorkingDirectory` | `ExecStart` | Entorno |
| --- | --- | --- | --- |
| `whatsapp-bot.service` | `/root/.dsh/profiles/dsh-chat-assistant/apps/whatsapp` (drop-in `70-perfil.conf`) | `deno run -A src/index.ts` | `EnvironmentFile=/etc/whatsapp-bot/whatsapp.env`, `DENO_DIR=/var/lib/whatsapp-bot/deno` |
| `telegram-cadena.service` | `/root/.dsh/profiles/dsh-chat-assistant/apps/telegram` (drop-in `70-perfil.conf`) | `deno run -A --config=…/apps/telegram/deno.json …/scripts/iniciar.ts` | `EnvironmentFile=/opt/estudio-videos/telegram.env` (+ `50-entorno.conf`, `canal.conf`) |

Los drop-ins `50-entorno.conf`, `60-modelo.conf` y `canal.conf` **NO se tocan**: son de otra cosa (el DSH, el canal, el rol).

## 2. Los ficheros del bot

El bot de cada canal es una carpeta con su `deno.json` (su import map y su pin de DER), su `deno.lock`, `src/`,
`tests/`, `scripts/`, `config/`, `vendor/` y su `deno.json`:

```
agents/scripts/mensajeria/whatsapp/    → el bot de WhatsApp (gateway multi-número de Meta)
agents/scripts/mensajeria/telegram/    → el bot de Telegram (notificaciones y administración)
```

La **personalidad** no está ahí: se lee de `agents/assistant-cli/` (común + el fichero del canal). Si el bot no la
encuentra, avisa por el log y sigue con los textos de reserva: **no se cae**.

### El estado y los secretos (no están en el repo)

- El bot de WhatsApp escribe su estado donde le digan: `WA_ESTADO_DIR` (por defecto `datos/` del bot). En el VPS es
  `/var/lib/whatsapp-bot`.
- El bot de Telegram usa `TELEGRAM_ESTADO_DIR` (en el VPS, `/opt/estudio-videos/telegram`).
- Los secretos **solo** en el fichero de entorno del servicio. **Nunca** se imprimen, ni se copian al repo.

## 3. Los pasos

1. **El repo al día**: `git pull --rebase` en `<repo>`.
2. **El gate en verde**: `deno task test:all` (incluye `check:mensajeria`, `test:mensajeria` y `pin:der`).
3. **El drop-in nuevo** (el viejo se guarda como `.bak`, no se borra):

   ```bash
   # WhatsApp
   cd /etc/systemd/system/whatsapp-bot.service.d
   cp 70-perfil.conf 70-perfil.conf.bak
   cat > 80-agentes.conf <<'CONF'
   [Service]
   WorkingDirectory=/root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/whatsapp
   ExecStart=
   ExecStart=/usr/local/bin/deno run -A --config=/root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/whatsapp/deno.json /root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/whatsapp/src/index.ts
   CONF

   # Telegram
   cd /etc/systemd/system/telegram-cadena.service.d
   cp 70-perfil.conf 70-perfil.conf.bak
   cat > 80-agentes.conf <<'CONF'
   [Service]
   WorkingDirectory=/root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/telegram
   ExecStart=
   ExecStart=/usr/local/bin/deno run -A --config=/root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/telegram/deno.json /root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/mensajeria/telegram/scripts/iniciar.ts
   CONF
   ```

   > El `WorkingDirectory` del bot de Telegram lo usa `cargarConfig(process.cwd())`: no cambiarlo sin revisar la config.

4. **Recargar y reiniciar**:

   ```bash
   systemctl daemon-reload
   systemctl restart whatsapp-bot telegram-cadena
   ```

5. **Comprobar**:

   ```bash
   systemctl is-active whatsapp-bot telegram-cadena
   journalctl -u whatsapp-bot -u telegram-cadena --since '-3min' -p err
   journalctl -u whatsapp-bot --since '-3min' | grep '"evento":"arranque"'
   ```

   El log de arranque del bot de WhatsApp tiene que decir `"apps":[]` (o las apps que haya) y la lista de ramas: si
   dice `"apps":[]` y antes también, el comportamiento es el mismo.

6. **Prueba simulada** (sin escribir a personas reales):
   - **WhatsApp**: `curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:8787/webhook'` (la verificación del
     webhook de Meta; no manda nada a nadie). Y el juego completo de mensajes, en las pruebas del bot
     (`deno task test:mensajeria`).
   - **Telegram**: el bot tiene modo de una vuelta (`--una-vez`), con la API de Telegram apuntando a un **stub local**
     (`TELEGRAM_API_BASE`), para no hablar con el canal real.

## 4. Si falla: volver atrás

```bash
cd /etc/systemd/system/whatsapp-bot.service.d
mv 80-agentes.conf 80-agentes.conf.roto     # se guarda, no se borra
cp 70-perfil.conf.bak 70-perfil.conf
systemctl daemon-reload && systemctl restart whatsapp-bot
# igual para telegram-cadena.service.d
```

Y en el repo: `git revert <commit>` (o `git checkout <commit-anterior> -- agents/scripts/mensajeria/`), más
`git pull --rebase` en el nodo que lo despliega.

**El `.bak` no se borra**: hasta que el bot lleve una semana en verde con el anclaje, el camino viejo está a una
copia de distancia.

## 5. La lista de verificación (qué mira el autor)

| Qué | Cómo se comprueba |
| --- | --- |
| El bot arranca desde `agents/` | `systemctl show whatsapp-bot -p WorkingDirectory -p ExecStart` |
| No hay errores | `journalctl -u <svc> --since '-3min' -p err` vacío |
| El bot habla con su razonamiento | Un mensaje real al número de pruebas: responde el texto redactado por el modelo y se ve el razonamiento |
| La personalidad sale del `.md` | Editar `agents/assistant-cli/assistant-wpp.md`, reiniciar y ver el cambio en la respuesta |
| El rollback está a mano | El `.bak` existe en el `…service.d/` |

## 6. Lo que aprendimos

1. **Los bots son despliegues, no carpetas**: cada uno tiene su `deno.json`, su pin y su estado. El `pin:der` del repo
   pasó a ser **por ámbitos** (`PINES.json`), porque un solo SHA para la base y para los bots era untrue.
2. **Las apps no están en el repo**: el bot las carga de `WA_APPS_DIR`. Las pruebas usan **fixtures** sintéticos
   (`tests/fixtures/apps/`), nunca una app real.
3. **La personalidad se cambia en un `.md`**: el código la lee (`src/personalidad.ts`). Si el bot no la encuentra,
   avisa y sigue: nunca se cae por un fichero que falta.
4. **El estado no se escribe en el repo**: `WA_ESTADO_DIR` lo pone fuera (`/var/lib/whatsapp-bot`).
5. **Los repos archivados son de solo lectura**: `muestralo-wpp` y `muestralo-tg` no se desarchivan ni se les hace push;
   su código se lee para migrar y ya.
