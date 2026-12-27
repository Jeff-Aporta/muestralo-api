#!/usr/bin/env bash
# Prepara el dsh AISLADO que genera las respuestas públicas de WhatsApp. Idempotente: se puede correr siempre que
# cambie algo de esta carpeta, del perfil base, de las raíces. Es la ÚNICA forma de instalarlo.
#
# - usuario sin privilegios wa-dsh
# - perfil dsh-whatsapp-minimax = el asistente con MiniMax M3 (NO M3.1), sin razonamiento, con max_tokens bajo y
#   SIN herramientas, MCP, skills ni equipo: su capa está en dsh-perfiles (perfiles/dsh-whatsapp-minimax/) y sus
#   reglas (public-profile.md) se instalan también como /var/lib/wa-dsh/AGENTS.md (la cadena global que el harness
#   lee ANTES del mensaje del bot: el «system prompt» del asistente, estable y cacheable).
# - perfil dsh-whatsapp-minimax-raiz = el mismo + bash y fs (las apps con raíz consultan precios con ellas).
# - el perfil viejo dsh-whatsapp-publico queda instalado (respaldo), pero el bot ya no lo usa.
# - las RAÍCES de las apps: copia de solo lectura de la raíz de cada app (en la API: `agents/raices/<slug>/`) en /var/lib/wa-dsh/raices/<app>, su tabla
#   en /var/lib/whatsapp-bot/raices.json y WA_RAICES en el entorno del bot
# - lanzador /usr/local/bin/dsh-wa-publico (sandbox de systemd) y WA_DSH_BIN apuntando a él
#
#   RAICES="demo=/opt/muestralo/muestralo-api/agents/raices/demo" infra/install-public-dsh.sh     (EJEMPLO: una app concreta; ese es el valor por defecto)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
BASE="${DSH_PERFIL_BASE:-/root/.dsh/profiles/dsh-chat-assistant-consulta}"
ENTORNO=/etc/whatsapp-bot/whatsapp.env
PERFILES_REPO="${DSH_PERFILES_REPO:-/opt/dsh-perfiles}"
RAICES="${RAICES:-demo=/opt/muestralo/muestralo-api/agents/raices/demo}"   # EJEMPLO por defecto (una app concreta): al corte lo da el registro general
DENO_DIR="${DENO_DIR:-/var/lib/whatsapp-bot/deno}"   # la MISMA caché de módulos que el bot: la raíz y el bot comparten DER
P=/var/lib/wa-dsh/profiles/dsh-whatsapp-publico

# 1. Usuario y carpetas.
id wa-dsh >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin wa-dsh
install -d -o wa-dsh -g wa-dsh -m 700 /var/lib/wa-dsh /var/lib/wa-dsh/profiles /var/lib/wa-dsh/trabajo

# 2. El perfil público con sus reglas.
rm -rf "$P"; cp -a "$BASE" "$P"
rm -rf "$P/skills" "$P/PERFIL-TG.md" "$P/public-profile.md" "$P/runbooks" "$P/pruebas"
install -m 644 "$AQUI/public-profile.md" "$P/public-profile.md"
python3 - "$P/cordis.patch.yml" <<'PY'
import sys, re
p = sys.argv[1]; s = open(p).read()
s = re.sub(r'(?s)# El plugin del perfil:.*\Z', '', s)
s = re.sub(r'(?s)- id: skill-filesystem.*?(?=- id: llm-deepseek)', '', s)
s = re.sub(r'(?ms)^- id: llm-deepseek\b.*?(?=^- id: |\Z)', '', s)  # solo el bloque de primer nivel
s = re.sub(r'(?s)    presets:.*?defaultPreset: read-only', '    presets:\n      read-only:\n        sandbox: read-only\n        approval: ask\n    defaultPreset: read-only', s)
s = '# Perfil dsh-whatsapp-publico: atiende a desconocidos por WhatsApp. Sin estudio/skills/MCP/equipo; read-only; aislado por dsh-wa-public.\n' + s
open(p, 'w').write(s)
PY

# 2b. LOS PERFILES DEL ASISTENTE (MiniMax M3, mínimos). Su capa y sus reglas viven en dsh-perfiles
# (perfiles/dsh-whatsapp-minimax{,-raiz}): aquí solo se instalan (la base aporta node_modules y el resto).
instalar_perfil() {
  local destino="$1" fuente="$2"
  [ -d "$PERFILES_REPO/perfiles/$fuente" ] || { echo "falta el perfil en dsh-perfiles: $fuente" >&2; exit 1; }
  rm -rf "$destino"; cp -a "$BASE" "$destino"
  rm -rf "$destino/skills" "$destino/PERFIL-TG.md" "$destino/public-profile.md" "$destino/runbooks" "$destino/pruebas"
  install -m 644 "$PERFILES_REPO/perfiles/$fuente/cordis.patch.yml" "$destino/cordis.patch.yml"
  install -m 644 "$PERFILES_REPO/perfiles/$fuente/perfil.yml" "$destino/perfil.yml"
  install -m 644 "$PERFILES_REPO/perfiles/$fuente/public-profile.md" "$destino/public-profile.md"
}
instalar_perfil /var/lib/wa-dsh/profiles/dsh-whatsapp-minimax dsh-whatsapp-minimax
instalar_perfil /var/lib/wa-dsh/profiles/dsh-whatsapp-minimax-raiz dsh-whatsapp-minimax-raiz
# EL «SYSTEM PROMPT» DEL ASISTENTE: las reglas del perfil en la cadena global que el harness lee ANTES del
# mensaje del bot (/var/lib/wa-dsh/AGENTS.md = $DSH_HOME/AGENTS.md). Es estable: MiniMax lo cachea.
install -m 644 "$PERFILES_REPO/perfiles/dsh-whatsapp-minimax/public-profile.md" /var/lib/wa-dsh/AGENTS.md
chown -R wa-dsh:wa-dsh /var/lib/wa-dsh

# 3. Los modelos y sus llaves los pone `dsheco` (repo dsh-agentes, herramientas/dsheco): aquí no se guarda ninguna.
command -v dsheco >/dev/null || { echo "falta dsheco: bash <dsh-agentes>/herramientas/dsheco/instalar.sh" >&2; exit 1; }

# 5. Las raíces (solo lectura para el agente) y su tabla.
install -d -o root -g wa-dsh -m 750 /var/lib/wa-dsh/raices
tabla="{"
for par in $RAICES; do
  app="${par%%=*}"; origen="${par#*=}"
  [ -f "$origen/AGENTS.md" ] || { echo "la raíz de $app ($origen) no tiene AGENTS.md" >&2; exit 1; }
  destino="/var/lib/wa-dsh/raices/$app"
  rm -rf "$destino"; cp -a "$origen" "$destino"
  # La raíz desplegada es una COPIA de solo lectura, no un clon: el .git no hace falta ahí (y pesa).
  rm -rf "$destino/.git"
  # Los vectores del catálogo (el casado de productos POR SIGNIFICADO, en cualquier idioma) se calculan ahora, no en
  # el primer mensaje de un cliente: con el embebedor local tarda un par de minutos.
  if [ -f "$destino/herramientas/comun.mjs" ] && grep -q productoPorSignificado "$destino/herramientas/comun.mjs"; then
    # El runtime lo declara la raíz: si tiene deno.json, sus herramientas son de Deno (consumen DER por CDN).
    if [ -f "$destino/deno.json" ]; then
      ( cd "$destino" && deno run -A --quiet herramientas/calentar.mjs "$app" ) || true
    else
      ( cd "$destino" && node -e "import('./herramientas/comun.mjs').then(async (m) => { const r = await m.productoPorSignificado(m.abrir(), 'pizza'); console.log('vectores del catálogo de $app:', r ? 'listos' : 'sin embebedor') })" ) || true
    fi
  fi
  chown -R root:wa-dsh "$destino"; chmod -R u=rwX,g=rX,o= "$destino"
  tabla="$tabla\"$app\":\"$destino\","
done
install -d -m 755 /var/lib/whatsapp-bot
printf '%s}\n' "${tabla%,}" > /var/lib/whatsapp-bot/raices.json

# 6. El lanzador y el entorno del bot.
install -m 755 "$AQUI/dsh-wa-public" /usr/local/bin/dsh-wa-publico
fijar() { grep -q "^$1=" "$ENTORNO" && sed -i "s|^$1=.*|$1=$2|" "$ENTORNO" || echo "$1=$2" >> "$ENTORNO"; }
fijar WA_DSH_BIN /usr/local/bin/dsh-wa-publico
fijar WA_DSH_PERFIL_RESPALDO ""
fijar WA_RAICES /var/lib/whatsapp-bot/raices.json

# 7. La prueba de humo: si el agente público no contesta, la instalación FALLA (no se deja el bot mudo).
respuesta="$(echo 'Responde solo: ok' | /usr/local/bin/dsh-wa-publico 2>&1 | grep -o '"final".*' | head -c 200 || true)"
[ -n "$respuesta" ] || { echo "el agente público NO contesta: revisa /var/lib/wa-dsh/profiles/dsh-whatsapp-minimax/cordis.patch.yml" >&2; exit 1; }
echo "dsh público listo: $respuesta"
