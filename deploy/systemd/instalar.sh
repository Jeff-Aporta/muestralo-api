#!/usr/bin/env bash
# instalar.sh — instala (o SIMULA la instalación de) la unidad de servicio de una app.
#
# IMPORTANTE: sin `--instalar` NO hace NADA: solo imprime el plan (modo `--simular`, que es el de fábrica).
# El corte de los servicios en producción lo hace el orquestador, no este script por su cuenta.
#
# Uso:
#   ./instalar.sh --simular  --app <prefijo> [--base <ruta>] [--app-dir <ruta>] [--puerto <n>]
#   ./instalar.sh --instalar --app <prefijo> [--base <ruta>] [--app-dir <ruta>] [--puerto <n>]
#
# Códigos: 0 ok · 1 error · 2 datos inválidos.

set -euo pipefail

MODO="simular"
APP=""
BASE="/opt/muestralo/muestralo-api"
APP_DIR=""
PUERTO="8431"
USUARIO="muestralo"

while [ $# -gt 0 ]; do
  case "$1" in
    --simular) MODO="simular"; shift ;;
    --instalar) MODO="instalar"; shift ;;
    --app) APP="${2:-}"; shift 2 ;;
    --base) BASE="${2:-}"; shift 2 ;;
    --app-dir) APP_DIR="${2:-}"; shift 2 ;;
    --puerto) PUERTO="${2:-}"; shift 2 ;;
    --usuario) USUARIO="${2:-}"; shift 2 ;;
    --ayuda|-h)
      sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "ERROR: opción desconocida: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$APP" ]; then
  echo "ERROR: falta --app <prefijo> (ejemplo: --app miapp)" >&2
  exit 2
fi
if ! printf '%s' "$APP" | grep -Eq '^[a-z0-9][a-z0-9-]*$'; then
  echo "ERROR: el prefijo '$APP' no vale (solo minúsculas, dígitos y guiones)" >&2
  exit 2
fi
if ! printf '%s' "$PUERTO" | grep -Eq '^[0-9]{1,5}$'; then
  echo "ERROR: el puerto '$PUERTO' no vale" >&2
  exit 2
fi
if [ -z "$APP_DIR" ]; then
  APP_DIR="/opt/muestralo/muestralo-${APP}-api"
fi

UNIDAD="/etc/systemd/system/muestralo-api@.service"
ORIGEN="$(cd "$(dirname "$0")" && pwd)/muestralo-api@.service"

echo "== Plan de instalación =="
echo "  modo        : $MODO"
echo "  app         : $APP"
echo "  usuario     : $USUARIO"
echo "  base (API)  : $BASE"
echo "  app dir     : $APP_DIR"
echo "  puerto      : $PUERTO"
echo "  unidad      : $UNIDAD"
echo "  instancia   : moustralo-api@$APP.service"
echo "  reinicio    : Restart=always (5 s) + WatchdogSec=60 (latido del proceso)"
echo

if [ "$MODO" = "simular" ]; then
  echo "== Modo simular: no se toca nada =="
  echo "  (para aplicarlo de verdad: --instalar)"
  exit 0
fi

# ---- Modo instalar: aquí sí se toca el sistema (lo hace el orquestador, no el agente). ----
if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: hace falta root para instalar la unidad" >&2
  exit 1
fi
if [ ! -f "$ORIGEN" ]; then
  echo "ERROR: no se encuentra la unidad de origen: $ORIGEN" >&2
  exit 1
fi
if [ ! -d "$BASE" ]; then
  echo "ERROR: no existe la base: $BASE" >&2
  exit 1
fi
if [ ! -d "$APP_DIR" ]; then
  echo "ERROR: no existe el directorio de la app: $APP_DIR" >&2
  exit 1
fi

echo "== Aplicando =="
if ! id -u "$USUARIO" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "$USUARIO"
  echo "  usuario creado: $USUARIO"
fi
install -m 0644 "$ORIGEN" "$UNIDAD"
echo "  unidad copiada a $UNIDAD"
systemctl daemon-reload
systemctl enable "muestralo-api@$APP.service"
echo "  habilitada: moustralo-api@$APP.service"
echo
echo "== Arrancar (lo decide el orquestador) =="
echo "  systemctl start 'muestralo-api@$APP.service'"
echo "  journalctl -u 'muestralo-api@$APP.service' -f"
