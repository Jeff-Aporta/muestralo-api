#!/usr/bin/env bash
# Tunel rapido de Cloudflare hacia whatsapp-bot (127.0.0.1:$PORT). Cada vez que cloudflared entrega un hostname
# nuevo (arranque o reinicio):
#   1) espera a que https://<host>/salud responda;
#   2) registra la URL del webhook en la app de Meta: POST /{app_id}/subscriptions (token de app = app_id|app_secret);
#   3) suscribe la app a cada WABA del secrets.json (waba_id + wabas[]): POST /{waba}/subscribed_apps.
# Los tokens van por stdin a curl (nunca en la linea de comandos ni en el log).
set -uo pipefail
ESTADO="${WA_ESTADO:-/var/lib/whatsapp-bot}"
SECRETOS="${WA_SECRETS:-/etc/whatsapp-bot/secrets.json}"
ORIGEN="http://127.0.0.1:${PORT:-8787}"
VERSION="${WA_VERSION:-v25.0}"
LOG="$ESTADO/tunel.log"
mkdir -p "$ESTADO/.cloudflared"
export HOME="$ESTADO/.cloudflared"
[ -f "$LOG" ] && mv -f "$LOG" "$LOG.1"; : > "$LOG"

registrar() {
  local url="https://$1/webhook"
  local app_id verify r
  app_id="$(jq -r '.whatsapp.app_id' "$SECRETOS")"
  verify="$(jq -r '.whatsapp.verify_token' "$SECRETOS")"
  # Meta valida la URL con un GET al registrarla: esperar a que el tunel resuelva.
  for _ in $(seq 1 30); do curl -fsS -o /dev/null "https://$1/salud" && break; sleep 2; done
  r="$(jq -rj '.whatsapp | "\(.app_id)|\(.app_secret)"' "$SECRETOS" | curl -sS -X POST "https://graph.facebook.com/$VERSION/$app_id/subscriptions" \
        --data-urlencode "object=whatsapp_business_account" \
        --data-urlencode "callback_url=$url" \
        --data-urlencode "verify_token=$verify" \
        --data-urlencode "fields=messages" \
        --data-urlencode "access_token@-")"
  echo "[$(date -u +%FT%TZ)] registrar $url -> $r" >>"$LOG"
  printf '%s\n' "$url" > "$ESTADO/webhook-url.txt"
  for waba in $(jq -r '.whatsapp | ([.waba_id] + (.wabas // [])) | map(select(. != null)) | unique | .[]' "$SECRETOS"); do
    r="$(jq -rj '"Authorization: Bearer \(.whatsapp.tokens[0].token)"' "$SECRETOS" | curl -sS -X POST -H @- "https://graph.facebook.com/$VERSION/$waba/subscribed_apps")"
    echo "[$(date -u +%FT%TZ)] waba $waba subscribed_apps -> $r" >>"$LOG"
  done
}

/usr/local/bin/cloudflared tunnel --no-autoupdate --url "$ORIGEN" 2>&1 | tee -a "$LOG" &
PID=$!
trap 'pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null' TERM INT
ULTIMO=""
while kill -0 "$PID" 2>/dev/null; do
  H="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | tail -1)"
  if [ -n "$H" ] && [ "${H#https://}" != "$ULTIMO" ]; then
    ULTIMO="${H#https://}"; registrar "$ULTIMO"
  fi
  sleep 5
done
echo "[$(date -u +%FT%TZ)] cloudflared salio: systemd lo relanza" >>"$LOG"
exit 1
