---
name: invariants-muestralo-api
description: "Mirar el estado real de los casos base de inconsistencia de la API base (muestralo-api), correr la vuelta de consistencia con su reconfirmación y su reporte, y dar de alta un caso nuevo."
disparadores:
  - "mirar las invariantes de la api"
  - "los casos base de inconsistencia"
  - "la suite de salud de la api"
  - "correr la vuelta de consistencia"
  - "dar de alta un caso base nuevo"
perfil: dsh-agente-cola
---

# RUNBOOK: las invariantes de `muestralo-api` (mirar el estado real, correr la vuelta, dar de alta un caso)

> **Lo primero que hay que leer**: [`../specs/invariants-muestralo-api.md`](../specs/invariants-muestralo-api.md) — el
> **catálogo** (qué es cada caso base, de dónde sale su dato y a quién se avisa). Este runbook es el CÓMO.
>
> Los detectores **están inactivos**: nada corre solo hasta que el autor lo pida. Este runbook corre la vuelta **a
> mano**.

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| Esta base (la API) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-api` |
| La API de una app (donde vive su `root/`) | `<repo de la API de la app>` | `/opt/muestralo/muestralo-<app>-api` |
| La base de datos de la app | `<repo de la API de la app>/root/db/app.sqlite` | `/opt/muestralo/muestralo-<app>-api/root/db/app.sqlite` |
| La suite de consistencia | `<repo>\agents\salud\muestralo-api.json` | `<repo>/agents/salud/muestralo-api.json` |
| El SQLite de logs (la bitácora) | `<repo>\agents\salud\logs.sqlite` | `<repo>/agents/salud/logs.sqlite` |
| El inspector | `<repo>\agents\scripts\invariants.ts` | `<repo>/agents/scripts/invariants.ts` |
| La CLI de la vuelta | `<repo>\agents\scripts\salud.ts` | `<repo>/agents/scripts/salud.ts` |
| La API viva de la app | `http://127.0.0.1:<puerto>/api` | la misma |

## Reglas que no se rompen

1. **El detector no repara**: solo mira y reporta. Lo único que puede escribir es un campo **derivado** (el `avance`
   del error), y solo con `--marcar` **y** `--sin-copia` (o sea: sobre la base real, y solo si lo pide el autor).
2. **La base real no se toca**: por omisión el inspector trabaja sobre una **copia**.
3. **No evaluable no es rojo**: un caso que no se puede comprobar no se reporta (el dato no está).
4. **Un caso roto se reconfirma**: no se arregla a mano desde aquí: se reporta (y lo atiende el admin).
5. **No se enciende nada sin que lo pida el autor**: la vuelta se corre a mano; el temporizador, cuando lo pida.
6. **Nada de secretos en la salida**: el sondeo del token usa el secreto de la app y **nunca lo imprime**.

## Pasos

### 1. Mirar el estado real (un caso o todos)

```bash
cd <repo>
deno run -A agents/scripts/invariants.ts --todos \
  --app-dir /opt/muestralo/muestralo-<app>-api \
  --base http://127.0.0.1:<puerto> \
  --servicio 'muestralo-api@<app>.service'
```

**Verifica:** sale una línea por caso (`OK`, `ROTO` o `N/A`) y el resumen (`N OK · N roto(s) · N no evaluable(s)`).

**Si falla:**
- `no está la base …` → la ruta de la base no es la de esa app: pásala con `--sqlite <ruta>`.
- `el API no contestó a /api/info` → el API no está en esa URL: mira `--base` (el puerto sale del `app.json`).
- Un `N/A` (no evaluable) → el dato no está en esa base (tabla que no existe, SLA sin declarar, plugin sin montar).
  **No es una avería**: se anota y se sigue.

### 2. Ver los tiempos de cada comprobación

```bash
deno run -A agents/scripts/invariants.ts --todos --json --app-dir <dir de la app> --base <url>
```

**Verifica:** cada caso trae su `duracionMs`.

**Si falla:** el `--json` imprime también el `detalle` de cada caso (por qué no se pudo comprobar).

### 3. Comprobar un caso solo

```bash
deno run -A agents/scripts/invariants.ts --caso error-cola-abierta --app-dir <dir de la app>
```

**Verifica:** sale solo ese caso. Sale con código **1** si está roto (la señal del runner) y **0** si está sano o no es
evaluable.

### 4. Correr la vuelta de consistencia (con reconfirmación y reporte)

```bash
cd <repo>
deno run -A agents/scripts/salud.ts correr \
  --suite agents/salud/muestralo-api.json \
  --sqlite agents/salud/logs.sqlite \
  --reportar http://127.0.0.1:<puerto>
```

**Verifica:** el runner comprueba los 12 casos, reconfirma los rojos a 1 min y a 2 min y reporta los confirmados al
sistema de errores (que despierta a `admin-muestralo-api`). La salida es un resumen JSON (`corridos`, `verdes`,
`rojos`, `reportados`).

**Si falla:**
- `falta la suite …` → la ruta de la suite no es la de esta API (`--suite`).
- `el sistema de errores respondio <n>` → el API no acepta el reporte: mira `--reportar` (la URL del API).
- `el API no dio la llave del dia` → el API no expone `GET /errores/llave`: no se puede reportar (no se inventa la
  llave: se pasa con `--llave` o `--llave` en el entorno `SALUD_LLAVE`).

**SIN `--reportar` la vuelta NO reporta nada** (comprueba y reconfirma, pero no avisa): es lo que se usa para mirar sin
molestar.

### 5. Mirar la bitácora y purgarla

```bash
deno run -A agents/scripts/salud.ts estado --sqlite agents/salud/logs.sqlite
deno run -A agents/scripts/salud.ts purgar --dias 30 --sqlite agents/salud/logs.sqlite
```

**Verifica:** `estado` dice cuántas corridas, chequeos y cooldowns hay por contexto (`e2e` y `consistencia`).

### 6. Dar de alta un caso base nuevo

1. Añade el **detector** (una función pura) en `src/invariants/cases.ts` y su tipo en `src/invariants/schemas.ts`.
2. Añade el **caso** (qué mira, qué tablas necesita, cómo se comprueba) en `agents/scripts/invariants.ts`.
3. Añade el **check** de la suite en `agents/salud/muestralo-api.json` (con `intervaloMin: 30` y
   `reconfirmacion: {cadaMin: 1, holguraMin: 2}`).
4. Añade la **prueba** del caso en `tests/invariantes/casos.test.ts` (estado roto → se ve; estado sano → no se ve).

```bash
deno task check && deno task test
```

**Verifica:** el gate en verde y el inspector con el caso nuevo sale con código 1 cuando se rompe.

**Si falla:** si el caso necesita una tabla que no existe, se declara en `tablas`: el caso sale **no evaluable** (no
roto) hasta que la tabla exista.

## Informe

```
INVARIANTES DE MUESTRALO-API
- suite: agents/salud/muestralo-api.json (<n> casos)
- inspector: agents/scripts/invariants.ts (<n> casos del catálogo)
- base mirada: <ruta> (<fecha>)
- resultado: <n> OK · <n> roto(s) · <n> no evaluable(s)
- rotos: <caso> → <objeto>: <detalle>
- admin de los fallos: admin-muestralo-api
- ficheros tocados: <lista>
- pendientes: <lista>
GATE: <verde|ROJO> (<n> pruebas, <n> saltadas)
RESULTADO: <OK|FALLO>
```
