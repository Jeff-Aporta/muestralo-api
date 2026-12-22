---
title: Dejar vivo el webhook de WhatsApp (Meta → gateway → bot)
description: Cómo se averigua la URL que Meta tiene registrada, cómo se deja una URL que responda y cómo se vigila para que no vuelva a morir en silencio.
---

# Dejar vivo el webhook de WhatsApp

> Procedimiento repetible: el webhook de Meta es la puerta de entrada de los mensajes. Cuando esa URL muere
> (un túnel rápido cambia de hostname, un servicio se renombra, un reinicio), los mensajes de los clientes
> dejan de llegar al CRM **y no sale ningún error**. Este runbook es el COMO para diagnosticarlo y dejar
> una URL viva.

## Las piezas

| Pieza | Dónde | Qué hace |
| --- | --- | --- |
| `infra/tunnel.sh` | el repo, desplegado en `/opt/whatsapp-bot/infra/tunnel.sh` | levanta el túnel rápido, espera a que su hostname responda y **registra el webhook en Meta** |
| `infra/vigia-webhook.sh` | el repo, desplegado en `/opt/whatsapp-bot/infra/vigia-webhook.sh` | cada 5 min: si la URL que Meta tiene registrada no responde, registra una que sí |
| El gateway | `http://127.0.0.1:8080` (`/whatsapp/...` → el bot) | el unico punto publico: el túnel del gateway publica `/whatsapp/webhook` |

## Pasos

1. **Averiguar la URL que tiene Meta** (con el token de la app: `app_id|app_secret`; NUNCA el token del
   sistema, que no puede leer las suscripciones de la app).

   ```bash
   S=/etc/whatsapp-bot/secrets.json
   app=$(jq -r .whatsapp.app_id $S)
   jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$S" | curl -sS -G --data-urlencode "access_token@-" \
     "https://graph.facebook.com/v25.0/$app/subscriptions?object=whatsapp_business_account" | jq -r '.data[0].callback_url'
   ```

   Verifica: sale la `callback_url` (si sale vacío, Meta no tiene ninguna: hay que registrarla).

2. **Comprobar que esa URL responde** (la verificación de Meta: `hub.mode=subscribe`).

   ```bash
   VT=$(jq -r .whatsapp.verify_token "$S")
   curl -s -o /dev/null -w '%{http_code}\n' "https://<host>/webhook?hub.mode=subscribe&hub.verify_token=$VT&hub.challenge=1"
   ```

   Verifica: `200` (con el token) y `403` (con uno malo). Si no resuelve, mira el DNS (paso 4).

3. **Registrarla** (si esta muerta o no es la del gateway):

   ```bash
   jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$S" | curl -sS -X POST "https://graph.facebook.com/v25.0/$app/subscriptions" \
     --data-urlencode "object=whatsapp_business_account" \
     --data-urlencode "callback_url=https://<host>/webhook" \
     --data-urlencode "verify_token=$VT" --data-urlencode "fields=messages,calls" \
     --data-urlencode "access_token@-"
   ```

   Verifica: `{"success":true}` y el GET del paso 1 devuelve esa URL.

4. **Si el hostname del túnel no resuelve**: en este nodo el resolver local **solo devuelve los AAAA** de los
   hostnames de `trycloudflare.com` (y la máquina no tiene IPv6 con salida), así que `curl https://<host>`
   nunca conecta aunque el túnel esté publicado. La IPv4 sale por **DoH**:

   ```bash
   curl -fsS -H 'accept: application/dns-json' "https://dns.google/resolve?name=<host>&type=A" | jq -r '[.Answer[]?|select(.type==1)|.data][0]'
   curl -fsS -o /dev/null --resolve "<host>:443:<ip>" "https://<host>/salud"
   ```

   Verifica: la IP sale y el `--resolve` responde 200.

5. **Dejar la vigía puesta** (cada 5 min): `whatsapp-vigia-webhook.timer` → `whatsapp-vigia-webhook.service`.

   ```bash
   systemctl is-enabled whatsapp-vigia-webhook.timer && systemctl list-timers whatsapp-vigia-webhook
   ```

   Verifica: el timer está activo y el log (`/var/lib/whatsapp-bot/vigia-webhook.log`) solo escribe cuando
   algo falla (la URL registrada no responde).

## Qué hacer si falla

| Síntoma | Causa | Arreglo |
| --- | --- | --- |
| El registro en Meta responde `Unsupported post request` (error 100) | el `app_id` salió vacío: el fichero de secretos no se pudo leer | el servicio corre con `ProtectHome=true`: que lea `/etc/whatsapp-bot/secrets.json` (600), no `/root/...` |
| `no se puede leer el fichero de secretos` en el log del túnel | el `EnvironmentFile=` del drop-in se lee DESPUÉS del de la unidad (el último gana) | que el drop-in del túnel tenga su propio `EnvironmentFile=` |
| La URL de Meta no responde pero el túnel está bien | el hostname del túnel no resuelve en esta máquina | el DoH del paso 4 (el script ya lo hace) |
| El túnel cambia de hostname en cada reinicio | es un túnel rápido | la vigía lo re-registra sola (paso 5) |

## Trampas (22-dic-2026)

- **El token del sistema NO lee las suscripciones de la app** (`error 104`): solo el token de la app
  (`app_id|app_secret`) puede.
- **Un GET con el token en el CUERPO no vale** (Meta lo ignora): con `-G --data-urlencode "access_token@-"` el
  valor se sustituye al vuelo y NO aparece en la línea de comandos.
- **El `EnvironmentFile=` de un drop-in gana al de la unidad** (se leen en orden y el último sobrescribe): por
  eso `WA_SECRETS` del entorno general no sirvía y hacía falta un fichero propio del túnel.
- **El túnel rápido tarda MINUTOS en publicar su DNS**: registrar antes de tiempo deja una URL muerta en Meta.
- **El bot no debe contestar solo**: con `WA_AUTORESPUESTA=0` en su entorno, el bot nunca responde por su
  cuenta (regla 1 del PLAN-CRM-ASESOR).
