---
title: "muestralo-api — la base privada del backend de las apps de la familia Muéstralo"
description: "La base privada del backend de las apps de la familia Muéstralo: servidor Deno sobre DER, plugins genéricos, configuración por app y punto de extensión."
---

# muestralo-api

> La **base privada** del backend de las apps de la familia Muéstralo. Sobre [DER](https://github.com/Jeff-Aporta/DER),
> sin una línea de negocio de ninguna app concreta. Corre como un proceso de larga vida: **no se cae**, se reinicia solo
> y lo dice con su propia salud.

Este repo es **privado** y **no lleva secretos ni datos de clientes**. Es la BASE: lo que es igual en todas las apps
vive aquí; lo que es de cada app vive en su API privada (`muestralo-<prefijo>-api`), que se apoya en esta base.

El plan que manda en todo esto está en `muestralo-full/specs/PLAN-REORGANIZACION.md`.

---

## 1. Qué es esto

Una base de API sobre DER con tres cosas:

| Pieza                        | Qué es                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Los plugins genéricos**    | Identidad, permisos, tiquetes, mensajes, archivos, notificaciones, URLs cortas y la bandeja de errores. Los mismos en todas las apps. |
| **La configuración por app** | Un archivo (`app.json`) con el nombre de la app, su prefijo y dónde vive su `root/`.                                                  |
| **El punto de extensión**    | La puerta por la que cada app registra **sus** entidades, **sus** reglas y **sus** rutas de negocio.                                  |

Y alrededor de eso, lo que hace que el servicio **no se caiga**:

- **Salud**: `GET /api/salud` (vivo) y `GET /api/salud/listo` (listo). Son públicas: un watchdog no tiene usuario.
- **Reinicio automático**: el servicio systemd declara `Restart=always`; si el proceso **muere**, el sistema lo vuelve a
  levantar a los 5 segundos. La detección del proceso **colgado** (el watchdog) **no está**: systemd avisa por un socket de
  datagramas y en este runtime no hay forma de escribir en él (ver [`agents/specs/worker.md`](agents/specs/worker.md) §3).
- **Sin dependencias frágiles**: si falta un secreto, el API **arranca igual** (en modo degradado) y lo avisa por log.
  Ninguna variable opcional puede tumbar el arranque.

## 2. Cómo lo usa una app

Tres pasos. La app NO modifica esta base: la extiende.

**1. El archivo de app** (`app.json`, en la raíz del repo de la API de la app):

```json
{
  "nombre": "Nombre de la app",
  "prefijo": "miapp",
  "root": "./root",
  "extension": "./extension.ts",
  "puerto": 8432
}
```

| Campo          | Qué es                                     | Por defecto                     |
| -------------- | ------------------------------------------ | ------------------------------- |
| `nombre`       | Cómo se llama la app.                      | — (obligatorio)                 |
| `prefijo`      | Identificador corto y único (`[a-z0-9-]`). | — (obligatorio)                 |
| `root`         | Dónde vive la carpeta `root/` de la app.   | — (obligatorio)                 |
| `extension`    | Módulo `.ts` con el punto de extensión.    | sin extensión                   |
| `puerto`       | Puerto HTTP.                               | `8431`                          |
| `adminUsuario` | Usuario administrador inicial.             | `root`                          |
| `basePublica`  | URL pública del API (la usa el acortador). | `http://127.0.0.1:<puerto>/api` |

**2. El punto de extensión** (`extension.ts`, en el repo de la app):

```ts
import { defineEntity, defineSchema } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

export const extension: ExtensionApp = {
  entidades: [MiEntidad],
  reglas: [{ nombre: "mi-regla", descripcion: "Qué hace y cuándo" }],
  rutas: [{ method: "GET", path: "mi-cosa", handler: () => ({ ok: true }) }],
  // tareas: [{ nombre: "mi:tarea", cron: "0 * * * *", handler: () => {} }],
};
```

El detalle está en [`agents/specs/extension.md`](agents/specs/extension.md).

**3. Arrancar**:

```bash
MUESTRALO_APP_DIR=/ruta/al/repo/muestralo-<prefijo>-api deno task serve
```

Sin `MUESTRALO_APP_DIR` (y sin un `app.json` en el directorio actual), el proceso arranca en **modo base**: la base
pelada, sin negocio. Sirve para comprobar que la base está viva.

> **Un proceso, una app.** El registro de seguridad de DER es global por proceso: el `extract` que se registra es el del
> primer API armado. Por eso cada app corre en su propio proceso (y así lo hace systemd).

## 3. La convención `root/`

La base espera que la app tenga esta carpeta, en la raíz de su repo de API:

```
muestralo-<prefijo>-api/
  root/
    db/         las bases SQLite de la app (la principal: app.sqlite)
    md/         el contexto en markdown (lo que leen la app y sus agentes)
    rag/        el índice de recuperación (RAG) de la app
    scripts/    scripts de la app (migraciones, sembrados, mantenimiento)
    runbooks/   runbooks de la app (procedimientos repetibles)
    agentes/    instrucciones y perfiles de agentes de la app
  app.json      el archivo de app
  extension.ts  el punto de extensión
```

- La **base de datos vive en `root/db/`** (`app.sqlite`). La base la crea y la siembra al arrancar.
- `root/` es **privada de la app**: no se versiona lo que tenga datos de clientes ni secretos.
- `root/secrets.json` (ignorado por git) guarda los secretos de la app, si no vienen del entorno.

El detalle está en [`agents/specs/root.md`](agents/specs/root.md).

## 4. Los plugins genéricos

| Plugin           | Qué da                                                                      | Tablas                          |
| ---------------- | --------------------------------------------------------------------------- | ------------------------------- |
| `auth`           | Login, sesiones, JWT, auditoría de intentos, endurecimiento del login.      | `id_usuarios`, `id_sesiones`, … |
| `permisos`       | RBAC: roles, catálogo de acciones, matriz y asignaciones (todo en la base). | `id_roles`, `id_acciones`, …    |
| `tiquetes`       | El tablero y el tiquete de negocio, con catálogo declarativo por ámbito.    | `ops_tks`, `ops_tks_tipos`, …   |
| `mensajes`       | Hilos comentados sobre cualquier entidad.                                   | `com_mensajes`, …               |
| `archivos`       | Subidas, caducidad (30 días) y almacén en disco.                            | `dat_archivos`, …               |
| `notificaciones` | La campana: avisos por usuario, preferencias y no leídas.                   | `com_notificaciones`, …         |
| `urls`           | Enlaces cortos con caducidad.                                               | `dat_urls`, …                   |
| `errores`        | La bandeja de lo que falló (nada se pierde en silencio).                    | `ops_errores`, …                |

Se arman en [`src/plugins.ts`](src/plugins.ts). Lo que **no** está aquí (catálogos, textos, precios, flujos de negocio)
está en [`agents/specs/limites.md`](agents/specs/limites.md), con su origen.

## 5. El worker

- Corre las tareas de la base (`salud:latido`, `archivos:purgar-vencidos`, la purga de errores atendidos) y las que
  registre la app.
- Una tarea que falla **no tumba el API**: se anota, se avisa por log y se sigue.
- Una tarea lenta **no se solapa** consigo misma.
- El worker no depende de nadie: no usa red, ni servicios externos, ni librerías raras. Solo el reloj.

El detalle está en [`agents/specs/worker.md`](agents/specs/worker.md).

## 6. Comandos

```bash
deno task check     # comprueba los tipos de todo (main, mod, src, tests, raíces)
deno task test      # humo: sin red, con SQLite en memoria (y las pruebas de las raíces)
deno task serve     # arranca el proceso (HTTP + worker)
deno task pin:der   # el SHA de DER es el MISMO en todos los deno.json del repo
deno task test:all  # check + lint + test + pin:der
```

## 7. Despliegue (VPS)

El servicio vive en [`deploy/systemd/`](deploy/systemd/):

- `muestralo-api@.service`: unidad con `Restart=always` y reinicio manual documentado.
- `instalar.sh`: **no instala nada por sí solo**; `--simular` imprime el plan y `--instalar` lo aplica. El corte de los
  servicios en producción lo hace el orquestador, no este repo.

## 8. Secretos y datos

| Qué               | Dónde                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`      | Variable de entorno, o `jwt_secret` en `root/secrets.json`. Sin él: se genera uno efímero y se avisa (las sesiones no sobreviven al reinicio). |
| `ADMIN_PASSWORD`  | Variable de entorno, o `admin_password` en `root/secrets.json`. Sin él: el API arranca sin administrador.                                      |
| Datos de clientes | Solo en `root/db/` de la app. Nunca en este repo.                                                                                              |

Nunca se escriben secretos en un `.md`, ni en el código, ni en el log: el log dice **que** falta, no su valor.

## 9. Mapa del repo

```
muestralo-api/
  main.ts              el proceso (HTTP + worker + watchdog)
  mod.ts               la API pública de la base (lo que importa una app)
  src/
    api.ts             el armado: base + extensión = API
    config.ts          el archivo de app
    extension.ts       el punto de extensión (sus tipos)
    plugins.ts         los plugins genéricos
    root.ts            la convención root/
    rutas.ts           las rutas genéricas (info, salud, salud/listo, reglas)
    salud.ts           el estado de salud
    worker.ts          el supervisor de tareas
    entorno.ts         el entorno y los secretos
    sdnotify.ts        el latido para el watchdog de systemd
    cargar.ts          cargar la app (archivo + extensión)
  tests/               el humo (sin red, SQLite en memoria)
  deploy/systemd/      la unidad de servicio y su instalador
  agents/              el material de los agentes (specs, runbooks, scripts y las raíces)
    specs/             el QUÉ (root, extensión, worker, límites, raíz de una app)
    runbooks/          los procedimientos repetibles (crear la API de una app, montar una raíz)
    scripts/           las herramientas que ejecutan los agentes (verificadores, pins)
    raices/<slug>/     la raíz de cada app (la carpeta que monta el bot de WhatsApp)
```

## 10. El material de los agentes

Todo lo que un agente necesita para **administrar esta API** y para **atender lo que llega por WhatsApp** vive en
[`agents/`](agents/):

| Carpeta | Qué es |
| ------- | ------ |
| [`agents/specs/`](agents/specs/) | El **QUÉ**: el comportamiento observable y los contratos. |
| [`agents/runbooks/`](agents/runbooks/) | El **CÓMO**: los encargos repetibles, con pasos numerados y verificación por paso. |
| [`agents/scripts/`](agents/scripts/) | Las herramientas que ejecutan los agentes (verificadores, pins). |
| [`agents/raices/`](agents/raices/) | La **raíz de cada app**: la carpeta que el bot de WhatsApp monta en solo lectura. |

### La raíz de una app

La raíz es lo que el bot (`muestralo-wpp`) monta: las reglas de conversación del agente, sus datos y las herramientas
que le dejan consultar precios y productos. Antes vivía en un repo aparte (`riogo24-raiz`, hoy `zz-vacio-riogo24-raiz`:
apartado, no borrado); ahora es
una unidad más de esta API:

| Slug | App | Carpeta |
| ---- | --- | ------- |
| `riogo24` | Rio Go 24 S.A.S. (Armenia, Quindío) | [`agents/raices/riogo24/`](agents/raices/riogo24/) |

El contrato con el bot está en [`agents/specs/raiz-de-app.md`](agents/specs/raiz-de-app.md) y el procedimiento para
montarla y refrescarla, en [`agents/runbooks/raiz-de-app-para-el-bot.md`](agents/runbooks/raiz-de-app-para-el-bot.md).

## 11. Licencia

MIT. Ver [`LICENSE`](LICENSE).
