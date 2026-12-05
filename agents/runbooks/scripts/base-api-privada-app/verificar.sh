#!/usr/bin/env bash
# verificar.sh — comprueba que la API privada de una app está bien montada sobre la base.
#
# Uso:
#   verificar.sh --base <ruta-de-la-base> [--app-dir <ruta-de-la-api>] [--nombres-prohibidos "<regex>"] [--simular]
#   verificar.sh --ayuda
#
# Códigos de salida: 0 ok · 1 error · 2 datos inválidos.
# Salida: una línea JSON.

set -uo pipefail

BASE=""
APP_DIR=""
Nombres=""
SIMULAR=0

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --app-dir) APP_DIR="${2:-}"; shift 2 ;;
    --nombres-prohibidos) Nombres="${2:-}"; shift 2 ;;
    --simular) SIMULAR=1; shift ;;
    --ayuda|-h)
      sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "ERROR: opción desconocida: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$BASE" ] && [ -z "$APP_DIR" ]; then
  echo "ERROR: falta --base o --app-dir" >&2
  exit 2
fi

fallos=()
aviso=""

# ---------------------------------------------------------------- la base
base_presente=false
base_gate="no-comprobado"
base_grep="no-comprobado"

if [ -n "$BASE" ]; then
  if [ ! -d "$BASE" ]; then
    fallos+=("la base no está en: $BASE")
  else
    base_presente=true
    if [ "$SIMULAR" -eq 1 ]; then
      base_gate="simulado"
    elif command -v deno >/dev/null 2>&1; then
      if (cd "$BASE" && deno task check >/dev/null 2>&1 && deno task test >/dev/null 2>&1); then
        base_gate="verde"
      else
        base_gate="rojo"
        fallos+=("el gate de la base no está en verde (deno task check && deno task test)")
      fi
    else
      base_gate="sin-deno"
      fallos+=("no hay deno en el PATH: no se puede comprobar el gate de la base")
    fi

    if [ -n "$Nombres" ]; then
      if (cd "$BASE" && grep -rqE "$Nombres" . --exclude-dir=.git --exclude-dir=node_modules 2>/dev/null); then
        base_grep="con-nombres"
        fallos+=("la base contiene nombres de apps concretas (grep: $Nombres)")
      else
        base_grep="limpio"
      fi
    else
      base_grep="sin-comprobar"
      aviso="sin --nombres-prohibidos no se ha comprobado el grep de apps concretas"
    fi
  fi
fi

# ---------------------------------------------------------------- la app
app_presente=false
app_archivo=false
app_root=false
app_extension=false

if [ -n "$APP_DIR" ]; then
  if [ ! -d "$APP_DIR" ]; then
    fallos+=("la API de la app no está en: $APP_DIR")
  else
    app_presente=true
    if [ -f "$APP_DIR/app.json" ] || [ -f "$APP_DIR/app.config.json" ]; then
      app_archivo=true
      if command -v deno >/dev/null 2>&1 && [ "$SIMULAR" -eq 0 ]; then
        if (cd "$BASE" 2>/dev/null && deno eval --quiet "const c = await import('$BASE/src/config.ts'); await c.cargarArchivoApp('$APP_DIR');" >/dev/null 2>&1); then
          :
        else
          fallos+=("el archivo de app no se valida (mira el error de 'cargarArchivoApp')")
        fi
      fi
    else
      fallos+=("falta el archivo de app (app.json o app.config.json) en: $APP_DIR")
    fi

    if [ -d "$APP_DIR/root" ]; then
      app_root=true
      faltan=""
      for sub in db md rag scripts runbooks agentes; do
        [ -d "$APP_DIR/root/$sub" ] || faltan="$faltan $sub"
      done
      if [ -n "$faltan" ]; then
        fallos+=("faltan subcarpetas de root/:$faltan")
      fi
    else
      fallos+=("falta la carpeta root/ en: $APP_DIR")
    fi

    if [ -f "$APP_DIR/extension.ts" ]; then
      app_extension=true
    fi
  fi
fi

# ---------------------------------------------------------------- salida
ok=true
[ ${#fallos[@]} -eq 0 ] || ok=false

printf '{"ok":%s,"base":{"presente":%s,"gate":"%s","grep":"%s"},"app":{"presente":%s,"archivo":%s,"root":%s,"extension":%s},"fallos":[' \
  "$ok" "$base_presente" "$base_gate" "$base_grep" "$app_presente" "$app_archivo" "$app_root" "$app_extension"
primero=true
for f in "${fallos[@]:-}"; do
  [ -z "$f" ] && continue
  if [ "$primero" = true ]; then primero=false; else printf ','; fi
  printf '"%s"' "$(printf '%s' "$f" | sed 's/"/\\"/g')"
done
printf ']'
[ -n "$aviso" ] && printf ',"aviso":"%s"' "$(printf '%s' "$aviso" | sed 's/"/\\"/g')"
printf '}\n'

[ "$ok" = true ] && exit 0
exit 1
