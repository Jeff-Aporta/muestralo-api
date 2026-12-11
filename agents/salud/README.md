# Salud de la API (muestralo-api)

Esta carpeta es el **semillero de los chequeos de salud** de esta API: el contexto `consistencia`
del sistema de pruebas del kit ISWC (chequeos periódicos de salud de una API ya en
funcionamiento).

- `suite.json` — los casos base de la API, con su intervalo y su reconfirmación.
- `logs.sqlite` — el SQLite de logs de tests del repo (tablas `salud_corridas`,
  `salud_chequeos`, `salud_cooldowns`, `salud_reconfirmaciones`; columna `contexto`;
  retención 30 días). Va trackeado en el repo.

## Cómo se corre

El runner es el del kit, por CDN con el SHA pineado (nunca `@main`):

```bash
deno run -A --no-check "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@6b7488df9558e5ae175912a9961a7471caa5eaa2/agents/scripts/salud.ts" \
  correr --suite agents/salud/suite.json --sqlite agents/salud/logs.sqlite --reportar http://127.0.0.1:8432
```

- `estado` — el último estado por contexto.
- `purgar` — saca los registros con más de 30 días.

Si la falla se confirma tras la reconfirmación, el runner la reporta al sistema de errores de la
API (`--reportar <baseUrl>`), que despierta al admin.

## Dar de alta un caso nuevo

1. Copia un `checks[]` del ejemplo y cambia `caso`, `criterio` y el comando o el endpoint.
2. `intervaloMin` es el intervalo prudente del caso (30 min por defecto).
3. `reconfirmacion` es su temporizador propio: cada cuánto se vuelve a mirar (`cadaMin`) y cuánto
   dura la holgura (`holguraMin`). Si la falla persiste al acabar la holgura, se reporta.
