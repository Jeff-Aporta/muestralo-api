---
title: "muestralo-api — la base del backend de las apps de la familia Muéstralo"
description: "La base del backend de las apps de la familia Muéstralo: servidor Deno sobre DER, plugins genéricos, configuración por app y punto de extensión."
---

# muestralo-api

> La **base** del backend de las apps de la familia Muéstralo. Sobre [DER](https://github.com/Jeff-Aporta/DER),
> sin una línea de negocio de ninguna app concreta. Corre como un proceso de larga vida: **no se cae**, se reinicia solo
> y lo dice con su propia salud.

Este repo es **público**: por eso **no lleva secretos, teléfonos reales ni datos de clientes**. Es la BASE: lo que es igual en todas las apps
vive aquí; lo que es de cada app vive en su API privada (`muestralo-<prefijo>-api`), que se apoya en esta base.

El plan que manda en todo esto está en `muestralo-full/agents/specs/PLAN-REORGANIZACION.md`.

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

### El init: quién monta los plugins

El **init** es [`src/plugins.ts`](src/plugins.ts) y arma **todos** los plugins de una app:

| Qué                                            | De dónde sale                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------- |
| Los **genéricos** de la base (`auth`, `permisos`, `tiquetes`, `mensajes`, `archivos`, `notificaciones`, `urls`, `errores`) | De DER, por CDN con el SHA quemado. |
| Los **transversales** (`whatsapp`, …)          | De [`utils/`](utils/) (los plugins DER transversales), por CDN con el SHA quemado de esta base. Se **consumen**, no se reimplementan. |
| El de la **propia app**                         | Lo registra la app en su extensión (`plugins`).                     |

La app pide un transversal **por su clave** (no lo copia):

```ts
export const extension: ExtensionApp = {
  transversales: ["whatsapp"],
  plugins: [miPlugin],
};
```

Cada plugin queda registrado con **su definición** (sus tipos y su JSON de esquema) y **sus controllers**.

### Otra app que quiera interactuar

El **punto de acceso único** es [`src/index.ts`](src/index.ts) (la API pública del paquete es `mod.ts`, que solo
re-exporta el index). Ahí está el init (`assemblePlugins`), los controllers del server (`controllersOf`) y las
**definiciones de una vez** (`definiciones`: los plugins, sus definiciones, sus controllers y el catálogo).

```ts
import { definiciones } from "@jeff-aporta/muestralo-api";

const { controllers, defs, catalogo } = definiciones({ plugins });
const productos = controllers["miapp"]?.["producto"];
await productos?.post({ nombre: "Pan" });
const listado = await productos?.list();
```

**Ninguna app toca la base de datos por su cuenta**: la base no se expone (ni se abre) desde el index; todo pasa por
los controllers de DER. El ejemplo real, que arranca la app y llama a un controller, está en
[`docs/999-Attachments/other-app-via-index.ts`](docs/999-Attachments/other-app-via-index.ts) (`deno task example`).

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

Se arman en [`src/plugins.ts`](src/plugins.ts) (el init, que además monta los transversales y el plugin de la app). Lo
que **no** está aquí (catálogos, textos, precios, flujos de negocio) está en
[`agents/specs/limits.md`](agents/specs/limits.md), con su origen.

Los **transversales** (los que usan más de una app y son iguales en todas: hoy, el canal de WhatsApp, los clientes y
la vista del agente administrador) viven en [`utils/`](utils/) —la carpeta de los plugins DER transversales, que antes
era el repo `muestralo-api-utils` y ahora está archivado—, se **consumen** por CDN con el SHA quemado de esta base y la
app los pide por su clave (`transversales`).

### La bandeja: los errores se acumulan solos

La tabla `ops_errores` (la del plugin `errores` de DER) **se llena sola**: el `onError` del router es el del plugin
(`onErrorRegistrando`), así que cada fallo ≥ 500 del server deja su fila con su `huella` y su contador de `repeticiones`;
las tareas que fallan y las promesas sin capturar también dejan la suya (ver [`src/errors.ts`](src/errors.ts)). Los
4xx no entran (son de quien llama).

Y la bandeja **no invoca a nadie**: en esta base no hay triggers ni lanzadores de admins. La consulta es de quien
vigila, y tiene dos formas: por el controller del servidor (`GET /api/errores/cola`, con sesión) o con el script de
solo lectura ([`agents/scripts/verify-errors.ts`](agents/scripts/verify-errors.ts)). El turno de quien la
consulta está en [`agents/runbooks/admin-muestralo-api.md`](agents/runbooks/admin-muestralo-api.md).

## 5. Los controllers de cliente: un solo endpoint

El API sirve por **un único endpoint** los controllers de cliente de DER, para que **ningún front tenga que traerse su
propia copia** (vendor) del lado cliente de DER: los carga desde el API.

| Ruta                                        | Qué es                                                              |
| ------------------------------------------- | ------------------------------------------------------------------- |
| `GET /api/public-controllers`               | el **manifiesto**: el contrato del API, el núcleo y los módulos.     |
| `GET /api/public-controllers/core.<hash>.js`  | el **núcleo**: el lado cliente de DER + zod (UNA sola copia).        |
| `GET /api/public-controllers/<modulo>.<hash>.js` | un **módulo ESM** por plugin montado y por las entidades de la app. |

- Todo es **público** (como `GET /api/contratos`): el front carga los módulos antes de tener sesión.
- El **hash va en el nombre**: la URL ES la versión (los módulos se cachean para siempre; el manifiesto se revalida).
- Un módulo se importa por su URL: `const { crear } = await import(`${api}/${modulo.url}`)`, y `crear({ baseUrl, token })`
  devuelve lo mismo que `createClient` con el JSON del plugin.
- El módulo de las entidades propias de la app se llama **`app`** (el mismo nombre que su sistema en el catálogo).

**El núcleo no está versionado en este repo**: la base importa DER por CDN con un SHA fijo, así que el núcleo se baja
de ese pin por HTTP (una vez, a memoria). Esta API es solo Deno (no hay Worker): **no hay artefacto**
(`public-controllers.gen.json`); el runtime genera el manifiesto del estado montado y DER lo resuelve **una vez por
router**, así que la primera petición paga la generación y las siguientes son un mapa ya hecho
(`x-der-origen: generado`). Si el `deno.json` sube de pin, el núcleo sube con él: no hay dos copias que puedan
desincronizarse. Todo el montaje está en [`src/public-controllers.ts`](src/public-controllers.ts).

Hoja de DER: [Public-controllers](https://cdn.jsdelivr.net/gh/Jeff-Aporta/DER@253f230e3e0a6a7d10f23698ed87362d2717ffbf/docs/050-Plugins/270-Public-controllers.md) ·
runbook: [`agents/runbooks/public-controllers.md`](agents/runbooks/public-controllers.md).

## 6. El worker

- Corre las tareas de la base (`salud:latido`, `archivos:purgar-vencidos`, la purga de errores atendidos) y las que
  registre la app.
- Una tarea que falla **no tumba el API**: se anota, se avisa por log y se sigue.
- Una tarea lenta **no se solapa** consigo misma.
- El worker no depende de nadie: no usa red, ni servicios externos, ni librerías raras. Solo el reloj.

El detalle está en [`agents/specs/worker.md`](agents/specs/worker.md).

## 7. Comandos

```bash
deno task check     # comprueba los tipos de todo (main, mod, src, tests, utils, adjuntos, raíces)
deno task test      # humo: sin red, con SQLite en memoria (y las pruebas de las raíces)
deno task serve     # arranca el proceso (HTTP + worker)
deno task example   # el ejemplo real: arranca la app y llama a un controller por el index
deno task pin:der   # el SHA de DER es el MISMO en todos los deno.json del repo
deno task check:typing # el detector del estándar de tipado fuerte (sobre utils/)
deno task test:all  # check + lint + check:tipado + test + pin:der
```

> **El lock y el BOM de DER**: el fichero de DER `src/03-plugins/ops-errores/index.ts` lleva BOM (los tres bytes de
> orden de marcas al principio del fichero). Deno **escribe** en `deno.lock` el hash de ese URL **sin** el BOM, pero lo
> **verifica** **con** el BOM: por eso `deno task test` se caía con «Integrity check failed for remote specifier». El
> `deno.lock` de este repo lleva ese hash **con** el BOM (el que verifica). Si alguien regenera el lock entero, ese
> hash hay que volver a ponerlo con el BOM (`sha256sum` del fichero servido por el CDN), o el `deno task test` se cae
> otra vez.

### Crear una app (script de CDN)

El **create-app** también es un script de CDN ([`agents/scripts/create-app.ts`](agents/scripts/create-app.ts)): crea
el contenedor `apps/muestralo-<prefijo>-full/` y sus cuatro repos hijos, con sus ficheros base y con los pins
**quemados** en el propio script (SHA de 40 hex, nunca `main` ni `latest`). La misma entrada produce los mismos bytes.

```bash
# el plan primero: no toca nada (es el modo de fábrica)
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \
  --simular --nombre "Prueba" --prefijo prueba --destino <dir>

# crear de verdad
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \
  --nombre "Prueba" --prefijo prueba --destino <dir>
```

- `--destino` es la raíz donde vive `apps/` (si el destino ya es la carpeta `apps/`, la app se crea dentro de ella).
- **La creación no toca GitHub**: publicar los repos y empujar es otro paso (la luz verde).
- Los repos que se crean no se borran: lo que se descarta, se aparta.

## 8. Despliegue (VPS)

El servicio se instala con un **script de CDN**: no hace falta clonar nada y no hay scripts de shell que se puedan
desincronizar.

```bash
# simular (no toca nada): es el modo de fábrica
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/install.ts \
  --simular --app <prefijo> --puerto <puerto>

# instalar de verdad (lo hace el orquestador): instala y habilita la unidad
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/install.ts \
  --instalar --app <prefijo> --puerto <puerto>
```

- [`agents/scripts/install.ts`](agents/scripts/install.ts): genera la unidad de plantilla `muestralo-api@.service`
  (una instancia por app: `%i` es el prefijo) **de forma determinista**: la plantilla va **quemada** en el script, así
  que las mismas opciones producen el mismo fichero, byte a byte.
- **Sin `--instalar` no se toca nada** (el script imprime el plan y la unidad que se generaría). Y **no arranca** el
  servicio: el corte de los servicios en producción lo hace el orquestador, no este repo.
- El servicio tiene `Restart=always`: si el proceso **muere**, el sistema lo vuelve a levantar a los 5 segundos.

## 9. Secretos y datos

| Qué               | Dónde                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`      | Variable de entorno, o `jwt_secret` en `root/secrets.json`. Sin él: se genera uno efímero y se avisa (las sesiones no sobreviven al reinicio). |
| `ADMIN_PASSWORD`  | Variable de entorno, o `admin_password` en `root/secrets.json`. Sin él: el API arranca sin administrador.                                      |
| Datos de clientes | Solo en `root/db/` de la app. Nunca en este repo.                                                                                              |

Nunca se escriben secretos en un `.md`, ni en el código, ni en el log: el log dice **que** falta, no su valor.

## 10. Mapa del repo

```
muestralo-api/
  main.ts              el proceso (HTTP + worker + watchdog)
  mod.ts               la API pública de la base (solo re-exporta el index)
  src/
    index.ts           EL PUNTO DE ACCESO ÚNICO: el init, los controllers del server y las definiciones
    schemas.ts         LA FORMA: todos los tipos y el JSON de esquema (tablas, campos, relaciones, acciones)
    der.ts             LA LÓGICA DE DER: la base de datos, los controllers del servidor y las semillas
    api.ts             el armado: base + extensión = API (y las rutas genéricas)
    config.ts          la configuración: el archivo de app, el entorno, los secretos, root/ y su carga
    extension.ts       el punto de extensión de la app
    plugins.ts         el init: los plugins genéricos, los transversales y el de la propia app
    public-controllers.ts  el endpoint único de los controllers de cliente (el manifiesto, el núcleo y los módulos)
    service.ts        el servicio: la salud, las tareas y el latido
  utils/               los plugins DER TRANSVERSALES (los que usa más de una app): whatsapp, clientes, admin
    plugins/           un plugin transversal por carpeta (index.ts, schemas.ts, server.ts y su README)
    scripts/           el detector del estándar de tipado fuerte
    tests/             las pruebas de los transversales
  docs/                el libro de la documentación (hojas en 010-General/ y adjuntos en 999-Attachments/)
  tests/               el humo (sin red, SQLite en memoria)
  agents/              el material de los agentes (specs, runbooks, scripts y las raíces)
    specs/             el QUÉ (root, extensión, worker, límites, raíz de una app)
    runbooks/          los procedimientos repetibles (crear la API de una app, montar una raíz)
    scripts/           las herramientas que ejecutan los agentes (el instalador, el create-app, los verificadores)
    raices/<slug>/     la raíz de cada app (la carpeta que monta el bot de WhatsApp)
```

### Las dos reglas de `src/`

1. **Un fichero, una responsabilidad.** `src/` está aplanado: cada fichero tiene una sola tarea y su nombre la dice.
2. **La FORMA va en `src/schemas.ts`; la LÓGICA, en su sitio.** Todos los tipos (y el JSON de esquema: sistemas,
   tablas, campos, relaciones y acciones) están en `schemas.ts`, que no tiene ni una línea de lógica. `src/der.ts` es
   la lógica de DER: la base de datos, los controllers del servidor (listar, consultar, crear, modificar y relacionar)
   y las semillas.

### El catálogo del sistema

`GET /api/catalogo` (con sesión) dice **qué puede hacer el API**: los sistemas montados, las tablas con sus campos y
sus relaciones, y las acciones con su verbo y su ruta. Las partes también van sueltas: `/api/catalogo/sistemas`,
`/api/catalogo/tablas`, `/api/catalogo/relaciones` y `/api/catalogo/acciones`. Es la forma fidedigna de lo que el API
expone: si algo no está en el catálogo, no existe.

### Un plugin, un fichero

Un plugin declara **su definición (tipos + JSON) y sus controllers** en un solo fichero, al estilo de
`der/src/03-plugins/com-mensajes/index.ts`. En esta base, el que se arma es `src/plugins.ts` (los plugins genéricos
que monta en cualquier app); el de una app concreta va en su API privada.

## 11. El material de los agentes

Todo lo que un agente necesita para **administrar esta API** y para **atender lo que llega por WhatsApp** vive en
[`agents/`](agents/):

| Carpeta | Qué es |
| ------- | ------ |
| [`agents/specs/`](agents/specs/) | El **QUÉ**: el comportamiento observable y los contratos. |
| [`agents/runbooks/`](agents/runbooks/) | El **CÓMO**: los encargos repetibles, con pasos numerados y verificación por paso. |
| [`agents/scripts/`](agents/scripts/) | Las herramientas que ejecutan los agentes (verificadores, pins). |
| [`agents/assistant-cli/`](agents/assistant-cli/) | Los **perfiles de asistente**: la personalidad común, las reglas de cada canal y el patrón del perfil de una app. |

### La raíz de una app

La **raíz** de una app es la carpeta que el bot (`muestralo-wpp`) monta en solo lectura: las reglas de conversación del
agente, sus datos y las herramientas que le dejan consultar precios y productos.

**En esta base no hay ninguna raíz**: la raíz es de **una** app y vive en el repo de la API privada de esa app (su
`root/`). Aquí quedan el **contrato** ([`agents/specs/app-root.md`](agents/specs/app-root.md)) y los
**procedimientos** ([`agents/runbooks/app-root-for-the-bot.md`](agents/runbooks/app-root-for-the-bot.md) ·
[`agents/runbooks/root-catalog.md`](agents/runbooks/root-catalog.md)).

## 12. Qué no entra en un repo público

- Ninguna llave, token ni contraseña: van en el entorno o en `root/secrets.json`, que git ignora.
- Ningún teléfono real, ni en las pruebas: los de ejemplo empiezan por `300000` o repiten cifras. Lo comprueba
  [`tests/public-repo.test.ts`](tests/public-repo.test.ts).
- Ninguna base con datos de una app: las de cada app viven en su repo privado.

## 13. Licencia

MIT. Ver [`LICENSE`](LICENSE).
