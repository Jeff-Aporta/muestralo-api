#!/usr/bin/env bash
# Instala/actualiza el bot de WhatsApp en el VPS. Idempotente.
# El repo se llama `muestralo-wpp` (antes `whatsapp-bot`); la CARPETA y el servicio siguen `whatsapp-bot`
# hasta el corte (lo hace el orquestador).
# Requiere /etc/whatsapp-bot/secrets.json (solo la seccion whatsapp, chmod 600); si no existe y hay uno del servicio
# anterior (/etc/dsh-chat-assistant/secrets.json) lo copia.
set -euo pipefail
REPO=/opt/whatsapp-bot
ETC=/etc/whatsapp-bot
VIEJO=/etc/dsh-chat-assistant
ESTADO=/var/lib/whatsapp-bot
if [ -d "$REPO/.git" ]; then git -C "$REPO" pull --ff-only; else gh repo clone Jeff-Aporta/muestralo-wpp "$REPO"; fi
install -d -m 700 "$ETC"; install -d "$ESTADO" "$ESTADO/dsh"
[ -f "$ETC/secrets.json" ] || { [ -f "$VIEJO/secrets.json" ] && install -m 600 "$VIEJO/secrets.json" "$ETC/secrets.json"; }
[ -f "$ETC/secrets.json" ] || { echo "falta $ETC/secrets.json"; exit 1; }
chmod 600 "$ETC/secrets.json"
if [ ! -f "$ETC/whatsapp.env" ]; then
  ADMIN="$(grep -s '^WA_ADMIN_TOKEN=' "$VIEJO/whatsapp.env" | cut -d= -f2- || true)"
  [ -n "$ADMIN" ] || ADMIN="$(openssl rand -hex 24)"
  umask 077
  cat > "$ETC/whatsapp.env" <<ENV
WA_SECRETS=$ETC/secrets.json
WA_DB=$ESTADO/whatsapp.sqlite
WA_APPS_DIR=$REPO/agents/apps
PORT=8787
HOST=127.0.0.1
WA_VERSION=v25.0
WA_ADMIN_TOKEN=$ADMIN
WA_DSH_BIN=/usr/bin/dsh
WA_DSH_CWD=$ESTADO/dsh
WA_DSH_ENV=/opt/estudio-videos/fabrica/dsh.env
WA_DSH_PERFIL_RESPALDO=dsh-chat-assistant-respaldo
WA_CONCURRENCIA=2
ENV
fi
chmod +x "$REPO/infra/tunnel.sh"
DENO_DIR="$ESTADO/deno" /usr/local/bin/deno cache --config "$REPO/deno.json" "$REPO/src/core/index.ts" "$REPO/src/core/migrate.ts"
cp "$REPO/infra/whatsapp-bot.service" "$REPO/infra/whatsapp-tunel.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable whatsapp-bot whatsapp-tunel
systemctl restart whatsapp-bot; sleep 3; systemctl restart whatsapp-tunel
systemctl --no-pager --lines=5 status whatsapp-bot whatsapp-tunel | head -30
