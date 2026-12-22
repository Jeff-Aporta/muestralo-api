#!/usr/bin/env bash
# VIGIA DEL WEBHOOK DE WHATSAPP: comprueba que la URL que Meta tiene registrada SIGUE respondiendo y, si no,
# vuelve a registrar una que funcione.
#
# POR QUE: la URL del webhook de Meta es la puerta de entrada de los mensajes. Con un tunel rapido (el hostname
# cambia en cada reinicio) o con el tunel de otro servicio (que puede reiniciar), esa URL se queda MUERTA sin que
# nada lo diga: los mensajes de los clientes dejan de llegar y no se ve ningun error (el sintoma: "los mensajes no
# llegan al CRM"). Esta vigia lo detecta y lo arregla sola.
#
# QUE HACE, en orden:
#   1) lee la URL que Meta tiene registrada (GET /{app_id}/subscriptions);
#   2) si esa URL responde a la verificacion de Meta (GET con hub.mode=subscribe), no hace nada;
#   3) si no, prueba las candidatas (WA_WEBHOOK_CANDIDATOS, separadas por comas) y registra la primera que
#      responda (POST /{app_id}/subscriptions) y avisa en el log.
#
# Las llaves van por stdin a curl (nunca en la linea de comandos ni en el log).
set -uo pipefail
SECRETOS="${WA_SECRETS:-/etc/whatsapp-bot/secrets.json}"
VERSION="${WA_VERSION:-v25.0}"
LOG="${WA_ESTADO:-/var/lib/whatsapp-bot}/vigia-webhook.log"
CANDIDATOS="${WA_WEBHOOK_CANDIDATOS:-}"
LOG_TUNEL_GATEWAY="${WA_GATEWAY_TUNEL_LOG:-/run/wompi/tunel.log}"
mkdir -p "$(dirname "$LOG")"
anotar() { echo "[$(date -u +%FT%TZ)] $*" >>"$LOG"; }

[ -r "$SECRETOS" ] || { anotar "ERROR: no se puede leer el fichero de secretos ($SECRETOS)"; exit 0; }
app_id="$(jq -r '.whatsapp.app_id // ""' "$SECRETOS" 2>/dev/null)"
verify="$(jq -r '.whatsapp.verify_token // ""' "$SECRETOS" 2>/dev/null)"
[ -n "$app_id" ] && [ -n "$verify" ] || { anotar "ERROR: el fichero de secretos no tiene app_id/verify_token"; exit 0; }

# La URL que Meta tiene registrada ahora mismo.
# El token de la APP (app_id|app_secret) es el que puede LEER las suscripciones. Va por stdin (curl lo pone en la
# consulta al vuelo: no aparece en la linea de comandos ni en el log).
registrada="$(jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$SECRETOS" | curl -sS --max-time 30 -G --data-urlencode "access_token@-" "https://graph.facebook.com/$VERSION/$app_id/subscriptions?object=whatsapp_business_account" | jq -r '.data[0].callback_url // ""' 2>/dev/null)"

# ¿Responde una URL de webhook a la verificacion de Meta?
responde() {
  local url="$1" host ruta
  host="${url#https://}"
  ruta="/${host#*/}"
  host="${host%%/*}"
  [ -n "$host" ] || return 1
  [ -n "$ruta" ] || ruta="/webhook"
  local ip
  ip="$(curl -fsS --max-time 20 -H 'accept: application/dns-json' "https://dns.google/resolve?name=$host&type=A" 2>/dev/null | jq -r '[.Answer[]?|select(.type==1)|.data][0] // ""' 2>/dev/null)"
  if [ -n "$ip" ]; then
    curl -fsS -o /dev/null --max-time 20 --resolve "$host:443:$ip" "https://$host$ruta?hub.mode=subscribe&hub.verify_token=$verify&hub.challenge=vigia" && return 0
    return 1
  fi
  curl -fsS -o /dev/null --max-time 20 "https://$host$ruta?hub.mode=subscribe&hub.verify_token=$verify&hub.challenge=vigia" && return 0
  return 1
}

if [ -n "$registrada" ] && responde "$registrada"; then
  exit 0
fi
anotar "la URL registrada en Meta no responde: ${registrada:-<ninguna>}"

# El hostname actual del tunel DEL GATEWAY (el unico punto publico): se lee de su log, asi que cuando ese
# tunel se reinicia y cambia de hostname, la vigia registra el nuevo sin que nadie se entere.
if [ -r "$LOG_TUNEL_GATEWAY" ]; then
  host_gateway="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG_TUNEL_GATEWAY" | tail -1)"
  if [ -n "$host_gateway" ]; then
    CANDIDATOS="https://${host_gateway#https://}/whatsapp/webhook${CANDIDATOS:+,$CANDIDATOS}"
  fi
fi

IFS=',' read -r -a lista <<<"$CANDIDATOS"
for url in "${lista[@]}"; do
  [ -n "$url" ] || continue
  if ! responde "$url"; then
    anotar "la candidata $url tampoco responde"
    continue
  fi
  r="$(jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$SECRETOS" | curl -sS --max-time 30 -X POST "https://graph.facebook.com/$VERSION/$app_id/subscriptions" \
    --data-urlencode "object=whatsapp_business_account" \
    --data-urlencode "callback_url=$url" \
    --data-urlencode "verify_token=$verify" \
    --data-urlencode "fields=messages,calls" \
    --data-urlencode "access_token@-")"
  anotar "registrada de nuevo $url -> $(printf '%s' "$r" | head -c 200)"
  if printf '%s' "$r" | jq -e '.success == true' >/dev/null 2>&1; then
    exit 0
  fi
done
anotar "ERROR: no se pudo dejar ninguna URL de webhook viva en Meta"
exit 0
