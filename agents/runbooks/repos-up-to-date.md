---
name: repos-al-dia
description: "Poner al día los repos de la app (la base y luego la app) con el script determinista repos-al-dia: fetch, pull --rebase --autostash y push, sin tocar nunca un working tree con cambios sin commitear y sin resolver conflictos a lo bruto."
disparadores:
  - "repos al dia"
  - "poner los repos al dia"
  - "pull y push de la app"
  - "el repo tiene un conflicto"
  - "el repo va atrasado"
  - "antes de trabajar en la app"
perfil: dsh-agente-cola
---

# RUNBOOK: los repos de la app, al día

> Encargo repetible: que **los repos queden al día** (nunca haya desfase entre lo que se probó y lo que está
> desplegado) y que eso lo haga **un script**, no el agente.
>
> El script es `repos-al-dia.mjs` (vive en el repo de la cola 4399, `dsh-agentes`: la herramienta es transversal).
> El agente **solo lo ejecuta y lee el informe**: no hace el pull, ni el rebase, ni el push a mano.

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| El script (la herramienta) | `D:/VPS/transversales/dsh-agentes/herramientas/repos-al-dia.mjs` | `/root/.dsh/repos/dsh-agentes/herramientas/repos-al-dia.mjs` |
| **1. La base** (el backend que consume la app) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| **2. La app** (su repo propio, si lo tiene) | `D:/VPS/transversales/muestralo-<prefijo>-api` | `/opt/muestralo/muestralo-<prefijo>-api` |
| El meta repo (el que fija los punteros de las bases) | `D:/VPS/transversales/muestralo-full` | `/root/work/transversales/muestralo-full` |
| El runbook de conflictos | <https://github.com/Jeff-Aporta/dsh-agentes/blob/main/agents/runbooks/resolver-conflicto-sync.md> | el mismo |

> **El orden es fijo**: primero **la base** y luego **la app**. Si la app no tiene repo propio (vive dentro de la
> base), el segundo `--repo` no se pone. Este runbook vive en la base: en el repo de una app, la fila 1 es esta base
> y la fila 2 es el repo de esa app.

## Reglas que no se rompen

1. **El orden dentro del script es fijo**: `git status --porcelain` → `git fetch --all --prune` →
   `git pull --rebase --autostash` → `git push` (solo si hay commits locales por subir).
2. **Un repo con cambios SIN COMITEAR no se toca**: el script lo dice (`sucio`) y sale con código 1. Nunca se
   descarta trabajo de nadie.
3. **Un conflicto no se resuelve a lo bruto**: el script aborta el rebase, deja el repo como estaba y avisa. La
   resolución la hace el [runbook de conflictos](https://github.com/Jeff-Aporta/dsh-agentes/blob/main/agents/runbooks/resolver-conflicto-sync.md).
4. **Nunca**: `git add -A`, `git reset --hard`, `git checkout --`, `git clean`, `git push --force`, ni borrar un repo.
5. **Los commits los hace el agente, con `git add` por rutas** (nunca `git add -A`) y **sin** `Co-Authored-By`.

## Pasos

### 1. Antes de trabajar: poner los repos al día

```bash
# PC
node D:/VPS/transversales/dsh-agentes/herramientas/repos-al-dia.mjs \
  --repo D:/VPS/transversales/muestralo-full/base/muestralo-api --repo D:/VPS/transversales/muestralo-<prefijo>-api
# VPS
node /root/.dsh/repos/dsh-agentes/herramientas/repos-al-dia.mjs \
  --repo /root/work/transversales/muestralo-full/base/muestralo-api --repo /opt/muestralo/muestralo-<prefijo>-api
```

- **Verificación**: el informe en texto (sale por stderr) termina en `RESULTADO: OK` y el JSON (por stdout) trae **una
  entrada por repo** con `repo`, `rama`, `antes`, `despues`, `subida`, `push`, `estado` y `detalle`.
- **Si falla**: el script sale con **código 1** (hay conflictos, repos sucios o fallos) y **código 2** si el uso está
  mal (falta `--repo`, o el fichero de configuración no vale). Si algún repo sale **«sucio»**: no se toca; se mira
  `git status --porcelain` de ese repo, se termina el trabajo a medias (commit selectivo) o se avisa, y se repite el
  paso. Si sale **«conflicto»**: al paso 3.

### 2. Simular (opcional, antes de tocar nada)

```bash
node D:/VPS/transversales/dsh-agentes/herramientas/repos-al-dia.mjs --repo <ruta> --simular
```

- **Verificación**: el estado `git status --porcelain` y `git rev-parse HEAD` del repo son **exactamente los mismos**
  antes y después, y el informe dice qué haría («haría fetch…», «traería N commit(s)», «pushearía N commit(s)»).
- **Si falla**: si el repo cambia con `--simular`, es un fallo del script: **no se sigue**, se avisa y se arregla.

### 3. Al terminar: volver a poner al día (y push)

Se repite el **paso 1** con las mismas rutas: el script hace el `pull --rebase --autostash` de lo que llegara mientras
se trabajaba y el `push` del commit propio.

- **Verificación**: en cada repo, `git log -1 --oneline` es el commit del trabajo y `git status -sb` **no** dice
  `ahead` (si lo dice, el push no se hizo: se repite el paso 1).
- **Si falla**: si el push falla (credenciales, red), el commit **queda hecho y no se pierde**: se arregla la credencial
  y se repite el paso 1 (que solo pushea, sin tocar el working tree).

### 4. Si hay conflicto: el runbook de conflictos

El script **no** lo resuelve: aborta el rebase, deja el repo como estaba, lo nombra en el informe y avisa por
Telegram. La resolución la hace el runbook de conflictos de `dsh-agentes`:

<https://github.com/Jeff-Aporta/dsh-agentes/blob/main/agents/runbooks/resolver-conflicto-sync.md>

- **Verificación**: `git status` sale **sin marcadores de conflicto** y sin «rebase en curso», y el trabajo de los dos
  lados sigue ahí.
- **Si falla**: si los dos lados cambian lo mismo con intención distinta, **no se adivina**: se aborta el rebase
  (`git rebase --abort`) y se escribe el motivo exacto en el informe.

## Informe

```
== Informe: repos al dia ==
nodo:      <PC|VPS>
modo:      <real|simulacion>
repos:     <n>
repo:      <ruta>
  rama:    <rama>
  antes:   <sha>
  despues: <sha>
  subida:  <n>
  push:    <n>
  estado:  <al-dia|actualizado|publicado|simulado|sucio|conflicto|error>
  detalle: <una línea>
RESULTADO: <OK|HAY PROBLEMAS>
== fin ==
```
