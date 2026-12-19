---
title: "Salud de la API (muestralo-api) — el semillero de los chequeos de consistencia"
Estado: vigente
Autor: Jeff Aporta
tags: [agents, salud, consistencia, invariantes, muestralo-api]
aliases: [salud, salud-muestralo-api, consistencia, invariantes]
---

# agents/salud — la salud de `muestralo-api` (contexto `consistencia`)

Esta carpeta es el **semillero de los chequeos de salud** de esta API: el contexto `consistencia` del sistema de
pruebas del kit ISWC (chequeos periódicos de salud de una API ya en funcionamiento).

- `muestralo-api.json` — la **suite** de esta API: un caso por invariante, con su intervalo y su reconfirmación, y el
  `admin` de destino (`admin-muestralo-api`).
- `logs.sqlite` — el SQLite de logs de tests del repo (tablas `salud_corridas`, `salud_chequeos`, `salud_cooldowns`,
  `salud_reconfirmaciones`; columna `contexto`; retención 30 días). Va trackeado en el repo.

El QUÉ (el catálogo de invariantes y el protocolo) está en
[`../specs/invariants-muestralo-api.md`](../specs/invariants-muestralo-api.md); el CÓMO, en
[`../runbooks/invariants-muestralo-api.md`](../runbooks/invariants-muestralo-api.md).

## Las tres piezas (y quién manda en cada una)

| Pieza | Dónde | Qué hace |
|---|---|---|
| Los detectores | `src/invariants/cases.ts` | funciones puras: reciben filas y devuelven las violaciones. No escriben nada. |
| El inspector | `agents/scripts/invariants.ts` | la CLI que mira una base de datos de solo lectura y dice, por caso, `OK` / `roto` / `no evaluable`. |
| La suite | `agents/salud/muestralo-api.json` | un caso por invariante (cada 30 min, con reconfirmación de 1 + 2 min) y el `admin` de destino. |

El **runner** (el que corre cada 30 min, reconfirma y reporta) **no es de este repo**: es el sistema de salud del kit
ISWC (contexto `consistencia`), que consume esta suite. La CLI de aquí (`agents/scripts/salud.ts`) es el motor del kit
con **una diferencia**: el reporte lleva `apporigin` (sin él, el error entra en el sistema de errores sin app y el
sistema de atención no sabe a qué admin despertarle).

## Cómo se corre

```bash
# el veredicto de cada caso (sin tocar nada)
deno run -A agents/scripts/invariants.ts --todos --app-dir <dir de la app> --base <url del api>

# la vuelta de consistencia (reconfirma y reporta al sistema de errores)
deno run -A agents/scripts/salud.ts correr \
  --suite agents/salud/muestralo-api.json \
  --sqlite agents/salud/logs.sqlite \
  --reportar http://127.0.0.1:<puerto>

# la bitácora y la purga (retención: 30 días)
deno run -A agents/scripts/salud.ts estado --sqlite agents/salud/logs.sqlite
deno run -A agents/scripts/salud.ts purgar --dias 30 --sqlite agents/salud/logs.sqlite
```

- Sin `--reportar`, la vuelta **no avisa a nadie** (comprueba y reconfirma, y nada más).
- Los detectores **están inactivos**: nada corre solo hasta que el autor lo pida.

## Dar de alta un caso nuevo

1. Copia un `checks[]` de la suite y cambia `caso`, `criterio` y el comando.
2. `intervaloMin` es el intervalo prudente del caso (30 min por defecto).
3. `reconfirmacion` es su temporizador propio: cada cuánto se vuelve a mirar (`cadaMin`) y cuánto dura la holgura
   (`holguraMin`). Si la falla persiste al acabar la holgura, se reporta.
4. El detector del caso vive en `src/invariants/cases.ts` (puro) y su prueba, en `tests/invariantes/`.
