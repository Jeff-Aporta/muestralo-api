---
name: base-api-privada-app
description: Crear la API privada de una app (muestralo-<prefijo>-api) sobre la base muestralo-api, con su archivo de app, su extensión, su root/ y su despliegue que no se cae.
disparadores:
  - api privada de una app
  - crear la api de la app
  - extension de la api
  - archivo de app
  - root de la app
  - backend de la app
  - worker que no se cae
  - servicio que se reinicia solo
---

# Runbook: la API privada de una app sobre `muestralo-api`

> **Qué resuelve**: dejar el backend de una app (`muestralo-<prefijo>-api`) montado sobre la base `muestralo-api`: su
> archivo de app, su punto de extensión, su `root/` y su servicio que no se cae. Es lo mismo para **toda** app, así que
> este runbook vale para la primera y para la décima.

## Rutas por equipo

| Qué                                | PC                                                      | VPS                                       |
| ---------------------------------- | ------------------------------------------------------- | ----------------------------------------- |
| La base (backend base)             | `D:/VPS/transversales/muestralo-full/base/muestralo-api`                    | `/opt/muestralo/muestralo-api`            |
| La API de la app                   | `D:/VPS/transversales/muestralo-<prefijo>-api`          | `/opt/moustralo/muestralo-<prefijo>-api`  |
| El meta repo (el plan y las specs) | `D:/VPS/transversales/muestralo-full`                   | `/root/work/transversales/muestralo-full` |
| El perfil dsh de este runbook      | `D:/VPS/transversales/dsh-perfiles/profiles/dsh-iswc/runbooks/` | el mismo                                  |

> Ojo con la ruta del VPS: la que vale es la que tenga el `muestralo-<prefijo>-api` desplegado. Confírmala con `ls /opt`
> antes de escribir nada (esta tabla es una guía, no la verdad).

## Reglas que no se rompen

1. **La base no se modifica para meter negocio.** Si la app necesita algo que no está en el punto de extensión, se sube
   a la base (con su gate) o se resuelve en la app. Nunca se mete una app concreta en `muestralo-api`.
2. **Un proceso, una app.** El registro de seguridad de DER es global por proceso: dos APIs en el mismo proceso se pisan
   las sesiones. Cada app tiene su unidad systemd.
3. **Ni secretos ni datos en el repo.** Los secretos: entorno o `root/secrets.json` de la app. Los datos: `root/db/`.
4. **El arranque no puede depender de un secreto.** Si falta, se genera un valor efímero o se deja la función fuera, y
   se avisa.
5. **El gate de la base va en verde antes de tocar la app**: `deno task check && deno task test`.
6. **Nada de commit ni push**: los hace el orquestador.

## To-do (los pasos, en orden)

### 1. Comprobar la base (antes de nada)

```bash
bash agents/runbooks/scripts/base-api-privada-app/verificar.sh --base <ruta-de-la-base>
```

- **Verificación**: la salida JSON trae `"ok": true` y `"base.gate": "verde"`.
- **Si falla**: NO sigas. Arregla la base (o descarga sus dependencias) y vuelve al paso 1.

### 2. Crear el repo de la app y su archivo de app

Si el repo de la app todavía no existe, su andamiaje (el contenedor, los repos hijos y los ficheros base) lo crea el
**create-app**, que es un script de CDN:

```bash
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \
  --simular --nombre "<nombre de la app>" --prefijo <prefijo> --destino <raiz>
```

Después, el archivo de app de la API:

```bash
mkdir -p <ruta-de-la-api>/root/{db,md,rag,scripts,runbooks,agentes}
cat > <ruta-de-la-api>/app.json <<'JSON'
{ "nombre": "Nombre de la app", "prefijo": "<prefijo>", "root": "./root", "extension": "./extension.ts", "puerto": 8432 }
JSON
```

- **Verificación**: `deno eval 'const c=await import("./src/config.ts")'` no vale (es TS); usa el script:
  `bash agents/runbooks/scripts/base-api-privada-app/verificar.sh --app-dir <ruta-de-la-api>` y mira `"app.archivo": true`.
- **Si falla**: el error dice QUÉ falta (el nombre del campo). Se corrige el `app.json`; no se sigue con un `app.json` a
  medias.

### 3. Escribir la extensión de la app

```bash
cat > <ruta-de-la-api>/extension.ts <<'TS'
import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

export const extension: ExtensionApp = {
  entidades: [],
  reglas: [{ nombre: "<prefijo>.regla", descripcion: "Qué hace" }],
  rutas: [],
  tareas: [],
};
TS
```

- **Verificación**: `deno check <ruta-de-la-api>/extension.ts` (con el `deno.json` de la base en el `imports`).
- **Si falla**: el error dice el campo que no encaja. La forma exacta está en `muestralo-api/agents/specs/extension.md`.

### 4. Enlazar la base con la app (imports)

En el `deno.json` de la API de la app:

```json
{ "imports": { "@jeff-aporta/muestralo-api": "https://…/muestralo-api/mod.ts" } }
```

(o una ruta local si se trabaja en el mismo disco).

- **Verificación**: `deno check <ruta-de-la-api>/extension.ts` sale con código 0.
- **Si falla**: si es «no encontrado», el alias está mal; si es de red, no hay paso de red: mira la caché.

### 5. Arrancar y mirar la salud

```bash
cd <ruta-de-la-api> && MUESTRALO_APP_DIR=<ruta-de-la-api> deno task serve
curl -s http://127.0.0.1:<puerto>/api/info
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<puerto>/api/salud/listo   # 200
```

- **Verificación**: `info` devuelve el nombre y el prefijo de la app; `salud/listo` responde **200**.
- **Si falla**:
  - `503` en `salud/listo` → no se sembró: mira el log (`arranque_fallido`).
  - `404` en todo → el proceso arrancó en modo base: falta `MUESTRALO_APP_DIR` o el `app.json`.
  - `Address already in use` → otro proceso en ese puerto: cambia el `puerto` del `app.json`.

### 6. El servicio (reinicio automático)

La unidad de servicio se instala con un **script de CDN** (no hay scripts de shell que se desincronicen):

```bash
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/instalar.ts \
  --simular --app <prefijo> --puerto <puerto>
```

- **Verificación**: el script imprime el plan y la unidad que se generaría, y **no toca nada** (es el modo por defecto).
- **Si falla**: `--instalar` requiere root; el corte de producción lo hace el orquestador, no este runbook.

### 7. El cierre

```bash
bash agents/runbooks/scripts/base-api-privada-app/verificar.sh --base <ruta-de-la-base> --app-dir <ruta-de-la-api>
```

- **Verificación**: `"ok": true` y `"app.archivo": true`.
- **Si falla**: mira qué campo trae `"ok": false` y vuelve al paso que lo arregla.

## Lo que NO se hace aquí

- No se toca `/opt` ni se arrancan servicios de producción: el orquestador hace el corte.
- No se mete lógica de negocio en la base.
- No se commitea ni se pushea: lo hace el orquestador.
- No se borra nada: lo que se descarta, se archiva.

## Informe (formato fijo)

Al terminar, el informe tiene esta forma exacta:

```
== Informe: API privada de <prefijo> ==
Ficheros tocados: <lista>
Criterio del plan que queda cumplido: <sección 7 del plan> — <qué> — <cómo se comprobó>
Pendiente: <lista> (o "nada")
== FIN ==
```

La última línea del informe del encargo es `[[ENCARGO TERMINADO]]`.
