#!/usr/bin/env bash
# Tunel rapido de Cloudflare hacia whatsapp-bot (127.0.0.1:$PORT). Cada vez que cloudflared entrega un hostname
# nuevo (arranque o reinicio):
#   1) espera a que https://<host>/salud responda (el DNS del tunel rapido tarda MINUTOS en publicar: sin
#      esperar de mas, la URL se registra en Meta antes de existir y el mensaje se pierde);
#   2) registra la URL del webhook en la app de Meta: POST /{app_id}/subscriptions (token de app = app_id|app_secret);
#   3) suscribe la app a cada WABA del secrets.json (waba_id + wabas[]): POST /{waba}/subscribed_apps.
# Los tokens van por stdin a curl (nunca en la linea de comandos ni en el log).
#
# POR QUE NO SE REGISTRA A LA BORDA: si el registro falla (secrets ilegibles, Meta sin contestar, DNS que aun no
# publica) NO se escribe webhook-url.txt y NO se da por bueno nada: el bucle vuelve a intentarlo. Antes, un
# `app_id` vacio producia un POST a /v25.0//subscriptions (error 100 de Meta) y el webhook se quedaba apuntando
# al hostname de un tunel muerto: los mensajes NO llegaban.
set -uo pipefail
ESTADO="${WA_ESTADO:-/var/lib/whatsapp-bot}"
SECRETOS="${WA_SECRETS:-/etc/whatsapp-bot/secrets.json}"
ORIGEN="http://127.0.0.1:${PORT:-8787}"
VERSION="${WA_VERSION:-v25.0}"
LOG="$ESTADO/tunel.log"
# Espera maxima a que el hostname del tunel rapido responda (intentos x segundos).
ESPERA_SALUD="${WA_TUNEL_ESPERA_SALUD:-240}"
ESPERA_SALUD_S="${WA_TUNEL_ESPERA_SALUD_S:-5}"
# Reintentos del registro en Meta (intentos x segundos).
ESPERA_REGISTRO="${WA_TUNEL_ESPERA_REGISTRO:-6}"
ESPERA_REGISTRO_S="${WA_TUNEL_ESPERA_REGISTRO_S:-20}"
mkdir -p "$ESTADO/.cloudflared"
export HOME="$ESTADO/.cloudflared"
[ -f "$LOG" ] && mv -f "$LOG" "$LOG.1"; : > "$LOG"

anotar() {
  echo "[$(date -u +%FT%TZ)] $*" >>"$LOG"
}

# El fichero de secretos: si no se puede leer, NO se registra nada (un POST sin app_id no vale).
secrets_ok() {
  [ -r "$SECRETOS" ] || { anotar "ERROR: no se puede leer el fichero de secretos ($SECRETOS)"; return 1; }
  local app_id
  app_id="$(jq -r '.whatsapp.app_id // ""' "$SECRETOS" 2>/dev/null)"
  [ -n "$app_id" ] || { anotar "ERROR: el fichero de secretos no tiene whatsapp.app_id ($SECRETOS)"; return 1; }
  return 0
}

# La IP IPv4 del hostname del tunel, resuelta por DoH (dns.google).
#
# POR QUE DoH Y NO EL RESOLVER DE LA MAQUINA: en este nodo el resolver local solo devuelve los AAAA del hostname
# del tunel rapido (y la maquina no tiene IPv6 con salida), asi que `curl https://<host>` nunca connectaba: el
# tunel estaba publicado y el script creía que no. Por DoH sale la IPv4 (la que publica Cloudflare) y con ella se
# puede comprobar la salud con `--resolve`.
ip_del_tunel() {
  local host="$1" ips
  ips="$(curl -fsS --max-time 20 -H 'accept: application/dns-json' "https://dns.google/resolve?name=$host&type=A" 2>/dev/null | jq -r '[.Answer[]?|select(.type==1)|.data]|join(",")' 2>/dev/null)"
  printf '%s' "$ips"
}

# Espera a que el tunel responda por su hostname publico (el DNS del tunel rapido tarda en publicar).
esperar_salud() {
  local host="$1" i ips
  for i in $(seq 1 "$ESPERA_SALUD"); do
    ips="$(ip_del_tunel "$host")"
    if [ -n "$ips" ]; then
      local ip
      ip="${ips%%,*}"
      if curl -fsS -o /dev/null --max-time 20 --resolve "$host:443:$ip" "https://$host/salud"; then
        anotar "salud lista: https://$host/salud (intento $i, ip $ip)"
        return 0
      fi
    fi
    sleep "$ESPERA_SALUD_S"
  done
  anotar "ERROR: https://$host/salud no respondio en $((ESPERA_SALUD * ESPERA_SALUD_S)) s: el tunel no esta publicable"
  return 1
}

# Registra la URL del webhook en la app de Meta. Repite hasta que Meta conteste success:true.
registrar_app() {
  local host="$1" app_id verify r i ok
  app_id="$(jq -r '.whatsapp.app_id' "$SECRETOS")"
  verify="$(jq -r '.whatsapp.verify_token' "$SECRETOS")"
  for i in $(seq 1 "$ESPERA_REGISTRO"); do
    r="$(jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$SECRETOS" | curl -sS -X POST "https://graph.facebook.com/$VERSION/$app_id/subscriptions" \
        --data-urlencode "object=whatsapp_business_account" \
        --data-urlencode "callback_url=https://$host/webhook" \
        --data-urlencode "verify_token=$verify" \
        --data-urlencode "fields=messages,calls" \
        --data-urlencode "access_token@-")"
    ok="$(printf '%s' "$r" | jq -r '.success // false' 2>/dev/null)"
    anotar "registrar https://$host/webhook (intento $i) -> $(printf '%s' "$r" | head -c 300)"
    if [ "$ok" = "true" ]; then
      printf '%s\n' "https://$host/webhook" > "$ESTADO/webhook-url.txt"
      return 0
    fi
    sleep "$ESPERA_REGISTRO_S"
  done
  return 1
}

# Suscribe la app a cada WABA (sin esto, Meta no entrega los eventos de esa WABA).
suscribir_wabas() {
  local waba r i ok fallos=0
  for waba in $(jq -r '.whatsapp | ([.waba_id] + (.wabas // [])) | map(select(. != null)) | unique | .[]' "$SECRETOS"); do
    ok=0
    for i in $(seq 1 "$ESPERA_REGISTRO"); do
      r="$(jq -rj '"Authorization: Bearer \(.whatsapp.tokens[0].token)"' "$SECRETOS" | curl -sS -X POST -H @- "https://graph.facebook.com/$VERSION/$waba/subscribed_apps")"
      anotar "waba $waba subscribed_apps (intento $i) -> $(printf '%s' "$r" | head -c 200)"
      ok="$(printf '%s' "$r" | jq -r '.success // false' 2>/dev/null)"
      [ "$ok" = "true" ] && break
      sleep "$ESPERA_REGISTRO_S"
    done
    [ "$ok" = "true" ] || fallos=$((fallos + 1))
  done
  return "$fallos"
}

# El ciclo: cloudflared entrega un hostname; se registra; si el hostname cambia, se vuelve a registrar.
registrar() {
  local host="$1"
  secrets_ok || return 1
  esperar_salud "$host" || return 1
  registrar_app "$host" || { anotar "ERROR: Meta no acepto la URL del webhook"; return 1; }
  if ! suscribir_wabas; then
    anotar "ERROR: alguna WABA quedo sin suscribir"
    return 1
  fi
  anotar "listo: el webhook de https://$host/webhook queda registrado en Meta"
  return 0
}

/usr/local/bin/cloudflared tunnel --no-autoupdate --url "$ORIGEN" 2>&1 | tee -a "$LOG" &
PID=$!
trap 'pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null' TERM INT
ULTIMO=""
while kill -0 "$PID" 2>/dev/null; do
  H="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | tail -1)"
  if [ -n "$H" ] && [ "${H#https://}" != "$ULTIMO" ]; then
    ULTIMO="${H#https://}"
    registrar "$ULTIMO" || anotar "ERROR: no se pudo registrar https://$ULTIMO/webhook (se reintenta con el siguiente hostname)"
  fi
  sleep 5
done
echo "[$(date -u +%FT%TZ)] cloudflared salio: systemd lo relanza" >>"$LOG"
exit 1
