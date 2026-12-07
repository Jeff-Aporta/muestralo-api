#!/usr/bin/env -S deno run -A
/**
 * create-app.ts — CREAR UNA APP DE MUÉSTRALO DESDE UN SCRIPT DE CDN (Deno).
 * =========================================================================
 *
 * Qué hace: sale una app COMPLETA y DETERMINISTA desde este mismo script:
 *
 *   <destino>/apps/muestralo-<prefijo>-full/          (el repo contenedor)
 *     muestralo-<prefijo>-cli/                        (front cliente, público)
 *     moustralo-<prefijo>-crm/                        (front CRM, público)
 *     moustralo-<prefijo>-api/                        (API privada de la app)
 *     moustralo-<prefijo>-app/                        (hueco reservado para Android)
 *
 * Cada repo sale con sus ficheros base (README, configuración, `.gitignore`
 * determinista y, en la API, su `root/`), con `git init -b main` y su commit
 * inicial. **Sin push y sin repo en GitHub**: eso es otro paso (la luz verde).
 *
 * Uso (por CDN, sin clonar nada):
 *
 *   deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \
 *     --nombre "Prueba" --prefijo prueba --destino <dir>
 *
 * Opciones:
 *   --nombre <n>     nombre de la app
 *   --prefijo <p>    prefijo de la app: minúsculas, dígitos y guiones
 *   --destino <dir>  dónde se crea la app: la raíz donde vive `apps/` (por defecto,
 *                    el directorio actual). Si el destino ya es la carpeta `apps/`,
 *                    la app se crea dentro de ella.
 *   --simular        imprime el plan y NO toca nada (es el modo de fábrica)
 *   --sin-git        no crea el repo de git (ni `git init` ni commit)
 *   --ayuda          esta ayuda
 *
 * Códigos de salida: 0 correcto · 1 error · 2 datos inválidos.
 *
 * REGLAS (ver AGENTS.md y el plan):
 *   · Nada de secretos: ni en el script, ni en lo que se genera.
 *   · Nada de lógica de negocio de una app concreta: lo que sale es el esqueleto.
 *   · Nada de nombres de apps concretas: aquí solo hay marcadores.
 *   · Los pins van fijados con un SHA de 40 hex (nunca una rama, nunca `main`).
 *   · Idempotente: si la app ya existe, avisa y no la rompe.
 *
 * Deno: 2.x.
 */

/* =========================================================================
 * LOS PINS: QUEMADOS AQUÍ, Y SOLO AQUÍ
 * -------------------------------------------------------------------------
 * ¿POR QUÉ van quemados en este script?
 *
 * Las apps que se crean con este script consumen el kit ISWC, la base del
 * backend, las dos bases de los fronts y los plugins transversales por CDN
 * (o por git, con pin). Cada uno de esos consumos queda FIJADO a un commit
 * concreto: un SHA de 40 hex, nunca una rama, nunca `main`, nunca `latest`.
 *
 * Si el pin viviera en un fichero externo (un `pines.json` del meta repo, una
 * variable de entorno, la última etiqueta publicada), entonces una
 * actualización de ese fichero cambiaría, sin querer, lo que consumen las
 * apps YA CREADAS: el repo generaría hoy unos bytes y mañana otros, sin que
 * nadie lo pidiera. Un pin quemado en el propio script hace lo contrario:
 * las apps ya generadas conservan sus bytes para siempre, y el avance del
 * pin es siempre un gesto explícito.
 *
 * ¿CÓMO SE SUBEN?
 *
 * 1. Se cambia la constante de este script por el SHA nuevo (40 hex).
 * 2. Se publica el commit nuevo de este repo (`Jeff-Aporta/muestralo-api`).
 * 3. Se genera la app con la versión nueva del script.
 *
 * Los repos YA GENERADOS no cambian: siguen con su pin viejo, que es
 * exactamente lo que se busca. Para moverlos, se edita su app (y su
 * `.muestralo-app.json`) en el mismo commit en que se sube el pin nuevo.
 *
 * Verificado con `git ls-remote` (un SHA, no una rama).
 * ========================================================================= */

/** El dueño de los repos de las apps (los que se publican en GitHub). */
const OWNER = "Jeff-Aporta";

/** El kit ISWC (`Jeff-Aporta/is-webcomponents`): los componentes y el loader. */
const PIN_KIT = "7ebfd622f11afbd0a8708517493d13c0aa8bb117";

/** La base del backend (`Jeff-Aporta/muestralo-api`). */
const PIN_API = "7b492cfe58d57ae01d60c1f891fa2b164e021376";

/** La base del front cliente (`Jeff-Aporta/muestralo-cli`). */
const PIN_CLI = "d385665ad2b975bbcde7d49b7ea1f061083daff5";

/** La base del front CRM (`Jeff-Aporta/muestralo-crm`). */
const PIN_CRM = "cb20dffc455a9426df448dbbfea6173d97c67f00";

/** Los plugins DER transversales (`Jeff-Aporta/muestralo-api-utils`). */
const PIN_API_UTILS = "794647c06e7f398776c7c0fa24a47322adc36e54";

/** El pin de DER: la librería transversal que la base usa. (El de la base, en su pin.) */
const PIN_DER = "3c955e463a072aa691bb4370c78681b742cf450c";

/**
 * El commit del kit que trae el módulo COMPARTIDO (el que usa la base para los tipos y los
 * esquemas de los diagramas). Va por `raw.githubusercontent`, no por el CDN del kit: ahí el
 * commit va en la RUTA (sin `@`), que es como lo pide `raw.githubusercontent.com`.
 */
const PIN_COMPARTIDO = "de72fa6916b42d91ee3e8bfecfbcbeb67c97114d";

/** Las versiones de los paquetes npm que usa la base (las mismas que su `deno.json`). */
const NPM_ZOD = "zod@4.6.7";
const NPM_KYSELY = "kysely@0.28.17";

/** El nombre de la base del front cliente (la que se consume por CDN). */
const REPO_BASE_CLI = "muestralo-cli";

/** El nombre de la base del front CRM. */
const REPO_BASE_CRM = "muestralo-crm";

/** El nombre de la base del backend. */
const REPO_BASE_API = "muestralo-api";

/** El prefijo de los tags de la base del front cliente. */
const PREFIX_TAGS_CLI = "m2-";

/** El prefijo de los tags de la base del front CRM. */
const PREFIX_TAGS_CRM = "crm-";

/* =========================================================================
 * LAS PLANTILLAS (quemadas en el script: no hay nada que leer de fuera)
 * -------------------------------------------------------------------------
 * Cada plantilla es un repo. Los marcadores `{{CLAVE}}` se sustituyen al
 * generar; un marcador desconocido es un ERROR (se sabe al generar, no seis
 * meses después).
 * ========================================================================= */

// Los TIPOS de este script (y de sus hermanos) están en `schemas.ts`: aquí solo la lógica.
import type { NodoArbol, TipoRepo } from "./schemas.ts";

/** Los cinco repos que salen de una app (el contenedor y sus cuatro hijos). */
const TIPOS: readonly TipoRepo[] = ["full", "cli", "crm", "api", "app"];

/** El nombre del repo de un tipo: `muestralo-<prefijo>-<tipo>`. */
function nombreRepo(prefijo: string, tipo: TipoRepo): string {
  return `muestralo-${prefijo}-${tipo}`;
}

/** Los ficheros base de cada repo (ruta relativa → contenido con marcadores). */
const PLANTILLAS: Record<TipoRepo, Record<string, string>> = {
  /* --------------------------------------------------------------------- */
  full: {
    "README.md": `# {{NOMBRE}} — repositorio contenedor

Este es el repositorio **contenedor** de la app **{{NOMBRE}}**. No tiene código propio:
reúne a los repos hijos y dice cómo se relacionan.

## Los repos hijos

| Repo | Qué es | Visibilidad |
|---|---|---|
| \`{{REPO_CLI}}\` | Front cliente: estático, consume \`muestralo-cli\` y el kit iswc por CDN con pin. | **público** |
| \`{{REPO_CRM}}\` | Front CRM: estático, consume \`muestralo-crm\` y el kit iswc por CDN con pin. | **público** |
| \`{{REPO_API}}\` | API privada de la app: extiende \`muestralo-api\`; aquí vive su \`root/\` (datos, md, rag, scripts, runbooks, agentes). | **privado** |
| \`{{REPO_APP}}\` | Hueco reservado para Android. | local por ahora |

Los cuatro son **repositorios propios** (con su propio historial, su propio remoto y su
propio \`.gitignore\`). Este repo los tiene como **submódulos**: se clonan con
\`git clone --recurse-submodules\`.

## Cómo se clona

\`\`\`bash
git clone --recurse-submodules https://github.com/{{OWNER}}/{{REPO_FULL}}.git
\`\`\`

Y si ya se clonó sin submódulos:

\`\`\`bash
git submodule update --init --recursive
\`\`\`

## Qué hay aquí

| Fichero | Qué es |
|---|---|
| \`README.md\` | Este mapa. |
| \`AGENTS.md\` | Las reglas para los agentes que trabajan en esta app. |
| \`.muestralo-app.json\` | Los datos de la app: nombre, prefijo, repos, visibilidad y pins. |
| \`.gitignore\` | El \`.gitignore\` del contenedor (los hijos son repos aparte). |

## El flujo

1. El **registro general** (en el meta repo \`muestralo-full\`) dice qué app atiende qué
   número. Los bots compartidos lo consultan: no se
   copian a la app.
2. El front habla con la **API privada** de la app (\`{{REPO_API}}\`).
3. La API monta la **base** \`muestralo-api\` y le añade lo de esta app (su \`extension.ts\`).
4. Los fronts se sirven como **web estática** y se pueden incrustar como componentes en la
   app Android (hueco reservado).

## La regla de los pins

Los pins de la base y del kit están en \`.muestralo-app.json\` y en los repos hijos. Cuando
una base avanza, el pin se actualiza **en los dos sitios** en el mismo commit.
`,
    "AGENTS.md": `# AGENTS.md — reglas para los agentes que trabajan en esta app

> Este repo es el **contenedor** de la app. Las reglas que mandan son las del **meta repo**
> (\`muestralo-full/AGENTS.md\`) y el **plan** (\`muestralo-full/agents/specs/PLAN-REORGANIZACION.md\`).
> Si algo de este documento choca con ellos, **manda el meta repo**.

## 0. Idioma y tono

- **Español neutral**: ni regionalismos, ni modismos, ni "vosotros".
- **Tono formal, de asistente**: trato de "usted", frases completas, sin coloquialismos y
  sin emojis de adorno.

## 1. Los cuatro repos hijos

| Repo | Qué es | Dónde está lo suyo |
|---|---|---|
| \`{{REPO_CLI}}\` | Front cliente (estático). | En su propio repo. |
| \`{{REPO_CRM}}\` | Front CRM (estático). | En su propio repo. |
| \`{{REPO_API}}\` | API privada: la lógica y los datos de la app. | En su \`root/\`. |
| \`{{REPO_APP}}\` | Hueco reservado para Android. | Vacío y documentado. |

**Un fichero, un dueño**: cada hijo se toca en su repo. Aquí solo se documenta el mapa.

## 2. Reglas duras

1. **Nada de lógica de negocio en los fronts**: los fronts son estáticos; la lógica vive
   en \`{{REPO_API}}\`.
2. **Nada de lógica de negocio en las bases** (\`muestralo-cli\`, \`muestralo-crm\`,
   \`muestralo-api\`): lo que sea de esta app concreta va a su API, o se anota en
   \`muestralo-full/agents/specs/PENDIENTES-NEGOCIO.md\`.
3. **Secretos**: nunca en un repo ni en un \`.md\`. Solo en el entorno o en el \`root/\` privado
   de la app.
4. **Los pins van fijados**: la base y el kit se cargan por CDN con un SHA de 40 hex.
   Nunca una rama, nunca \`main\`, nunca un SHA corto. Cuando una base avanza, el pin se
   actualiza **aquí y en el repo hijo** en el mismo commit.
5. **MD obligatorio**: lo que se aprenda se escribe en el \`.md\` que corresponda, en el
   mismo commit.
6. **El gate queda en verde** antes de dar algo por terminado.
7. **NO commit ni push** desde aquí sin que lo pida el autor: los commits y los pushes los
   hace el orquestador.

## 3. Cómo se trabaja aquí

- **WIP antes de tocar**: se reclama en el \`WIP.md\` compartido (fichero, motivo y desde
  cuándo) y se cierra con la **prueba**.
- **Nada de cuota sin permiso**: no se llama a ninguna API de pago sin el "sí" escrito del
  autor. Las pruebas se hacen con dobles.
- **No se borra trabajo**: lo publicado se archiva, no se elimina.

## 4. El informe de cierre

1. **Ficheros tocados** (rutas exactas).
2. **Qué criterio queda cumplido** y **cómo se comprobó** (el comando y su salida).
3. **Qué queda pendiente** (y quién lo lleva).
4. **Pruebas borradas por refactor** y **pruebas sembradas**, si hubo.
`,
    ".muestralo-app.json": `{
  "nombre": "{{NOMBRE}}",
  "prefijo": "{{PREFIJO}}",
  "creado_por": "agents/scripts/create-app.ts",
  "repos": {
    "full": "{{REPO_FULL}}",
    "cli": "{{REPO_CLI}}",
    "crm": "{{REPO_CRM}}",
    "api": "{{REPO_API}}",
    "app": "{{REPO_APP}}"
  },
  "visibilidad": {
    "full": "private",
    "cli": "public",
    "crm": "public",
    "api": "private",
    "app": "private"
  },
  "pins": {
    "kit": "{{PIN_KIT}}",
    "cli": "{{PIN_CLI}}",
    "crm": "{{PIN_CRM}}",
    "api": "{{PIN_API}}",
    "api-utils": "{{PIN_API_UTILS}}",
    "der": "{{PIN_DER}}",
    "compartido": "{{PIN_COMPARTIDO}}"
  }
}
`,
  },
  /* --------------------------------------------------------------------- */
  cli: {
    "README.md": `# {{NOMBRE}} — front cliente

Front cliente (el que ve el usuario final) de la app **{{NOMBRE}}**.

## Qué es

- Es **estático**: se sirve con cualquier servidor de archivos (no hay proceso).
- **No tiene lógica de negocio**: la lógica vive en la API privada de la app
  (\`{{REPO_API}}\`).
- Los componentes vienen de la **base** \`muestralo-cli\` y del **kit** \`is-webcomponents\`,
  los dos por **CDN con pin** (SHA de 40 hex). Nunca una rama.

## Ficheros

| Fichero | Qué es |
|---|---|
| \`index.html\` | La página: el import map, el pin del kit y la carga de la base. |
| \`app.config.json\` | La configuración de la app (nombre, prefijo, paleta, plugin y su pin). |

## Cómo se sirve

\`\`\`bash
# cualquier servidor de archivos estático sirve esta carpeta
python3 -m http.server 8080
\`\`\`

## La regla del pin

El pin lo fija \`agents/scripts/create-app.ts\` (en la base \`muestralo-api\`) al crear la app,
y va **quemado** en ese script: un SHA de 40 hex, nunca una rama ni \`main\`. Cuando la base
avanza, el pin se actualiza en el script y en esta app en el mismo commit, y se vuelve a
construir.

## Lo que NO va aquí

- Secretos (ni tokens, ni claves, ni \`.env\` con valores).
- Lógica de negocio ni datos de la app: eso va en \`{{REPO_API}}\`.
- Nombres de apps concretas: aquí solo hay lo general.
`,
    "app.config.json": `{
  "nombre": "{{NOMBRE}}",
  "prefijo": "{{PREFIJO}}",
  "modo": "tienda",
  "layout": "clasico",
  "paleta": "demo",
  "plugin": {
    "usuario": "{{OWNER}}",
    "repo": "{{REPO_BASE_CLI}}",
    "sha": "{{PIN_CLI}}"
  },
  "themeDefault": "light",
  "permitirQuery": true,
  "logo": ""
}
`,
    "index.html": `<!doctype html>
<html lang="es" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{NOMBRE}}</title>
    <meta name="description" content="Front cliente de {{NOMBRE}}" />

    <!--
      Todo lo que se ve aquí viene de la BASE (muestralo-cli) y del KIT (is-webcomponents),
      cargados por CDN y FIJADOS con un SHA de 40 hex: nunca una rama, nunca \`main\`.
      El import map es el que usa el plugin para encontrar el kit.
    -->
    <script type="importmap">
      {
        "imports": {
          "@jeff-aporta/iswc-base/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@{{PIN_KIT}}/dist/cdn/"
        }
      }
    </script>
    <link
      rel="stylesheet"
      href="https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@{{PIN_KIT}}/dist/cdn/is-base.min.css"
    />
  </head>
  <body>
    <main class="m2-app">
      <header class="m2-hero">
        <h1>{{NOMBRE}}</h1>
        <p>Front cliente de esta app. Los componentes vienen de la base <code>muestralo-cli</code>.</p>
      </header>
    </main>

    <script type="module">
      import { iswcLoader as L } from "@jeff-aporta/iswc-base/core/loader.min.mjs";

      // La BASE, por CDN y con pin. El loader de la base trae sus componentes y sus paletas.
      await L.loadPlugin({
        app: "muestralo-cli",
        repo: "{{REPO_BASE_CLI}}",
        sha: "{{PIN_CLI}}",
        prefijo: "{{PREFIX_TAGS_CLI}}",
      });

      // El autoloader: pide los componentes de la base en cuanto aparecen en la página.
      await L.observar();
    </script>
  </body>
</html>
`,
  },
  /* --------------------------------------------------------------------- */
  crm: {
    "README.md": `# {{NOMBRE}} — front CRM

Front CRM (la Conversación con el cliente) de la app **{{NOMBRE}}**.

## Qué es

- Es **estático**: se sirve con cualquier servidor de archivos (no hay proceso).
- **No tiene lógica de negocio**: la lógica vive en la API privada de la app
  (\`{{REPO_API}}\`).
- Los componentes vienen de la **base** \`muestralo-crm\` y del **kit** \`is-webcomponents\`,
  los dos por **CDN con pin** (SHA de 40 hex). Nunca una rama.

## Ficheros

| Fichero | Qué es |
|---|---|
| \`index.html\` | La página: el import map, el pin del kit y la carga de la base. |
| \`app.config.json\` | La configuración de la app (nombre, prefijo, paleta, plugin y su pin). |

## Cómo se sirve

\`\`\`bash
# cualquier servidor de archivos estático sirve esta carpeta
python3 -m http.server 8080
\`\`\`

## La regla del pin

El pin lo fija \`agents/scripts/create-app.ts\` (en la base \`muestralo-api\`) al crear la app,
y va **quemado** en ese script: un SHA de 40 hex, nunca una rama ni \`main\`. Cuando la base
avanza, el pin se actualiza en el script y en esta app en el mismo commit, y se vuelve a
construir.

## Dependencia que hay que saber

La base \`muestralo-crm\` **sigue privada** hasta que el orquestador publique un historial
limpio (sin datos de apps concretas). Hasta entonces, este pin **no resuelve por CDN**:
es el orquestador quien publica la base y quien avanza el pin aquí.

## Lo que NO va aquí

- Secretos (ni tokens, ni claves, ni \`.env\` con valores).
- Lógica de negocio ni datos de la app: eso va en \`{{REPO_API}}\`.
- Nombres de apps concretas: aquí solo hay lo general.
`,
    "app.config.json": `{
  "nombre": "{{NOMBRE}}",
  "prefijo": "{{PREFIJO}}",
  "modo": "crm",
  "layout": "clasico",
  "paleta": "demo",
  "plugin": {
    "usuario": "{{OWNER}}",
    "repo": "{{REPO_BASE_CRM}}",
    "sha": "{{PIN_CRM}}"
  },
  "themeDefault": "light",
  "permitirQuery": true,
  "logo": ""
}
`,
    "index.html": `<!doctype html>
<html lang="es" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{NOMBRE}} — CRM</title>
    <meta name="description" content="Front CRM de {{NOMBRE}}" />

    <!--
      Todo lo que se ve aquí viene de la BASE (muestralo-crm) y del KIT (is-webcomponents),
      cargados por CDN y FIJADOS con un SHA de 40 hex: nunca una rama, nunca \`main\`.
      El import map es el que usa el plugin para encontrar el kit.
    -->
    <script type="importmap">
      {
        "imports": {
          "@jeff-aporta/iswc-base/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@{{PIN_KIT}}/dist/cdn/"
        }
      }
    </script>
    <link
      rel="stylesheet"
      href="https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@{{PIN_KIT}}/dist/cdn/is-base.min.css"
    />
  </head>
  <body>
    <main class="crm-app">
      <header class="crm-app">
        <h1>{{NOMBRE}}</h1>
        <p>Front CRM de esta app. Los componentes vienen de la base <code>muestralo-crm</code>.</p>
      </header>
    </main>

    <script type="module">
      import { iswcLoader as L } from "@jeff-aporta/iswc-base/core/loader.min.mjs";

      // La BASE, por CDN y con pin. El loader de la base trae sus componentes y sus paletas.
      await L.loadPlugin({
        app: "muestralo-crm",
        repo: "{{REPO_BASE_CRM}}",
        sha: "{{PIN_CRM}}",
        prefijo: "{{PREFIX_TAGS_CRM}}",
      });

      // El autoloader: pide los componentes de la base en cuanto aparecen en la página.
      await L.observar();
    </script>
  </body>
</html>
`,
  },
  /* --------------------------------------------------------------------- */
  api: {
    "README.md": `# {{NOMBRE}} — API privada

API privada de la app **{{NOMBRE}}**. Aquí vive **todo lo de la app**: su lógica, sus
datos y sus secretos.

## Qué es

- Corre sobre la **base** \`muestralo-api\`: esta repo solo **extiende** la base.
- La base se consume por **CDN con pin** (SHA de 40 hex). Deno 2 no resuelve el esquema
  \`git+https\` en tiempo de ejecución, así que el mapa de imports de esta app apunta a la
  base por CDN y **replica sus propias dependencias** (DER, los plugins transversales y el
  módulo compartido del kit), cada una con su pin.
- La \`root/\` es de la app: datos, documentos, RAG, scripts, runbooks y agentes.
- El proceso **no se cae**: lo sostiene el worker de la base y el watchdog del sistema.

## Ficheros

| Fichero | Qué es |
|---|---|
| \`deno.json\` | El mapa de imports (la base, con pin) y el registro de **extensiones vacías**. |
| \`app.json\` | El archivo de app: nombre, prefijo, \`root/\`, extensión y puerto. |
| \`extension.ts\` | El punto de extensión de la app (vacío al arrancar). |
| \`mod.ts\` | La superficie que la base importa. |
| \`root/\` | Lo privado de la app (ver abajo). |

## \`root/\`: lo privado de la app

| Carpeta | Qué va dentro |
|---|---|
| \`root/db/\` | Las bases SQLite de la app (datos, conversaciones, registros). **No se versionan.** |
| \`root/md/\` | Los documentos de la app (los \`.md\` que la app usa como contexto). |
| \`root/rag/\` | Los índices de RAG. Los índices **no se versionan** (se rehacen). |
| \`root/scripts/\` | Los scripts propios de la app. |
| \`root/runbooks/\` | Los procedimientos de la app. |
| \`root/agentes/\` | Los agentes propios de la app. |

Los secretos van en \`root/secrets.json\` (ignorado) o en el entorno. **Nunca** en un repo
ni en un \`.md\`.

## Cómo se arranca

\`\`\`bash
cd <esta-repo>
MUESTRALO_APP_DIR=<ruta-absoluta-de-esta-repo> deno task serve
\`\`\`

- **Verificación**: \`curl -s http://127.0.0.1:8431/api/info\` devuelve el nombre y el
  prefijo de la app; \`curl -s -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:8431/api/salud/listo\`
  responde \`200\`.
- **Acceso a la base**: la base es **pública** y se baja por CDN: no hace falta credencial.
  (Si algún día la base vuelve a ser privada, el mapa de imports de esta app tiene que volver
  al pin por \`git+https\` y el arranque se hace con \`deno task serve\`.)

## La regla del pin

El pin lo fija \`agents/scripts/create-app.ts\` (en la base \`muestralo-api\`) al crear la app,
y va **quemado** en ese script: un SHA de 40 hex, nunca una rama ni \`main\`. Cuando la base
avanza, el pin se actualiza en el script y en esta app en el mismo commit.

Los **transversales** (los plugins DER que usan más de una app) viven en
\`muestralo-api-utils\` y se consumen por CDN con su propio pin, que también va quemado en
ese script (y aquí, en el \`deno.json\`, como import).
`,
    "app.json": `{
  "nombre": "{{NOMBRE}}",
  "prefijo": "{{PREFIJO}}",
  "root": "./root",
  "extension": "./extension.ts",
  "puerto": 8431
}
`,
    "deno.json": `{
  "name": "@jeff-aporta/{{REPO_API}}",
  "version": "0.1.0",
  "exports": "./mod.ts",
  "imports": {
    "@jeff-aporta/muestralo-api": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@{{PIN_API}}/",
    "@jeff-aporta/muestralo-api-utils/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api-utils@{{PIN_API_UTILS}}/",
    "@Jeff-Aporta/DER/": "https://cdn.jsdelivr.net/gh/Jeff-Aporta/DER@{{PIN_DER}}/",
    "@Jeff-Aporta/wc-base/": "https://raw.githubusercontent.com/Jeff-Aporta/is-webcomponents/{{PIN_COMPARTIDO}}/src/vendor-distributions/shared/",
    "@Jeff-Aporta/wc-diagrams/": "https://raw.githubusercontent.com/Jeff-Aporta/is-webcomponents/{{PIN_COMPARTIDO}}/src/components/diagrams/schemas/",
    "zod": "npm:{{NPM_ZOD}}",
    "kysely": "npm:{{NPM_KYSELY}}"
  },
  "extensiones": {
    "modulo": "./extension.ts",
    "entidades": [],
    "reglas": [],
    "rutas": [],
    "tareas": []
  },
  "tasks": {
    "check": "deno check extension.ts",
    "test": "deno test -A tests/",
    "serve": "deno run -A --config ./deno.json https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@{{PIN_API}}/main.ts"
  },
  "compilerOptions": {
    "strict": true,
    "noImplicitOverride": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitReturns": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "useUnknownInCatchVariables": true
  },
  "lint": {
    "exclude": ["root/"]
  },
  "fmt": {
    "lineWidth": 120,
    "exclude": ["root/", "README.md"]
  },
  "exclude": ["root/"]
}
`,
    "extension.ts": `/**
 * extension.ts — EL PUNTO DE EXTENSIÓN DE ESTA APP.
 *
 * La base (\`muestralo-api\`) monta lo GENÉRICO: el servidor, los plugins transversales de
 * DER, la salud y el worker. Esta app monta lo SUYO: sus entidades, sus reglas y sus
 * rutas de negocio.
 *
 * Al arrancar, la extensión está VACÍA: la app funciona como una base pelada y se va
 * llenando con lo que la app necesite.
 *
 * Lo que NO se hace aquí: tocar el servidor, el worker, la salud ni los plugins genéricos.
 * Eso es de la base.
 */

import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

export const extension: ExtensionApp = {
  entidades: [],
  reglas: [],
  rutas: [],
  tareas: [],
};
`,
    "mod.ts": `/**
 * mod.ts — LA SUPERFICIE DE LA API DE ESTA APP.
 *
 * Lo que la base (\`muestralo-api\`) necesita de esta app:
 *
 * - \`extension\`: el punto de extensión de la app (vacía al arrancar).
 * - \`ExtensionApp\`: el tipo de la extensión, para no reescribirlo aquí.
 *
 * \`\`\`ts
 * import { extension, type ExtensionApp } from "@jeff-aporta/{{REPO_API}}";
 * \`\`\`
 */

import type { ExtensionApp } from "@jeff-aporta/muestralo-api";

export type { ExtensionApp };
export { extension } from "./extension.ts";
`,
    "root/db/README.md": `# \`root/db/\` — las bases de datos de la app

Aquí viven las **bases SQLite** de la app: los datos, las conversaciones y los registros.

- **No se versionan** (lo decide el \`.gitignore\` de la app).
- El nombre de la base principal es \`app.sqlite\` (la usa la base al sembrar).
- Los secretos **no** van aquí: van en \`root/secrets.json\` o en el entorno.
- Una copia de una base con datos de clientes **no** sale de esta carpeta sin que el autor
  lo pida: lo publicado se archiva, no se elimina.
`,
    "root/md/README.md": `# \`root/md/\` — los documentos de la app

Los \`.md\` que la app usa como **contexto**: lo que se le da de leer a sus agentes.

- Un \`.md\` = una pieza de contexto, con su regla al principio.
- Lo que se aprenda de la app (un fallo, un comando que funciona, una regla) se escribe
  aquí, en el \`.md\` que corresponda.
- **Sin secretos**: ni tokens, ni claves, ni números de teléfono reales.
`,
    "root/rag/README.md": `# \`root/rag/\` — el RAG de la app

Los índices de recuperación de la app: lo que se indexa y lo que se busca.

- Los **índices** (\`indices/\`) **no se versionan**: se rehacen desde las fuentes.
- Las **fuentes** que se indexan sí se versionan (viven en \`root/md/\` o en su sitio).
- La base de la app (DER) es la dueña de los datos; aquí solo vive el material indexado.
`,
    "root/scripts/README.md": `# \`root/scripts/\` — los scripts de la app

Los scripts **propios de la app**: los que usa su API, sus agentes o sus tareas.

- Un script = una acción, con su ayuda (\`--ayuda\`) y su forma de fallar clara.
- Sin secretos en el código: se leen del entorno o de \`root/secrets.json\`.
- Si el script sirve para **toda** app, su sitio es la base (\`muestralo-api\`), no aquí.
`,
    "root/runbooks/README.md": `# \`root/runbooks/\` — los procedimientos de la app

Los procedimientos **repetibles** de la app: pasos numerados, un comando por acción,
verificación por paso y qué hacer si falla.

- Si el procedimiento sirve para **toda** app, su sitio es la base o el meta repo
  (\`runbooks/\`), no aquí.
- El runbook lleva sus rutas de PC y de VPS, y un informe de cierre con formato fijo.
`,
    "root/agentes/README.md": `# \`root/agentes/\` — los agentes de la app

Los agentes **propios de la app**: sus instrucciones, sus herramientas y sus permisos.

- Cada agente tiene su \`.md\` con su identidad, su alcance y lo que NO hace.
- Un agente **general** (que sirva para toda app) pertenece a la base o al meta repo, no
  aquí.
- Ni secretos ni datos de clientes en las instrucciones: se leen del entorno en tiempo de
  ejecución.
`,
  },
  /* --------------------------------------------------------------------- */
  app: {
    "README.md": `# {{NOMBRE}} — hueco reservado para Android

Esta carpeta está **RESERVADA**. Hoy no hay nada implementado: es el sitio donde vivirá
la app Android de **{{NOMBRE}}** cuando se calibre.

## Qué se sabe ya

- Los fronts (\`{{REPO_BASE_CLI}}\` y \`{{REPO_BASE_CRM}}\`) son **web estática**: se sirven
  con cualquier servidor de archivos y se pueden **embebecer como componentes** en una
  aplicación Android.
- Esa es la razón de que el front se construya a estático: el mismo código sirve en la
  web y dentro de la app.

## Qué NO está decidido (y por eso no se implementa)

- El **framework** de Android (nativo, webview o híbrido).
- El **puente** entre JavaScript y el sistema nativo (lo que hace de puente: el pinch, la
  cámara, el push, el almacenamiento).
- La **identidad de sesión** y cómo se propaga a la API de la app.
- El **ciclo de vida** en segundo plano (qué pasa con el worker y con los push cuando la
  app está cerrada).

## Cómo se llenará este hueco

1. El autor decide las decisiones de arriba (con el *grilling* del perfil, si hace falta).
2. Se escribe la decisión en el \`.md\` que corresponda de este repo.
3. Se implementa por capas, con su prueba en cada capa.
4. La app Android **no cambia** las bases: consume lo que ya hay por CDN, con pin.

## La regla

Mientras este hueco esté vacío, **no se inventa**: se deja documentado. Un \`.md\` que
prometa una implementación que no existe es peor que un hueco declarado.
`,
  },
};

/**
 * El `.gitignore` de cada plantilla (las líneas se suman al `.gitignore` que compone
 * este script: base común + bloque por tipo + líneas de la plantilla).
 */
const GITIGNORE_PLANTILLAS: Record<TipoRepo, string> = {
  full: `# El -full es el repositorio contenedor de la app: sus hijos son repos aparte.
# Las líneas de los hijos las añade el algoritmo del \`.gitignore\` (bloque por tipo "full").
`,
  cli: `# Front cliente de la app: lo que se compila no se versiona.
.tmp-scss/
`,
  crm: `# Front CRM de la app: lo que se compila no se versiona.
.tmp-scss/
`,
  api: `# La \`root/\` de la app es privada: datos, secretos y nada más versionado.
secrets.json
`,
  app: `# Hueco reservado para Android: lo generado no se versiona.
build/
.gradle/
`,
};

/* =========================================================================
 * LAS REGLAS
 * ========================================================================= */

/** La base común del `.gitignore` de cualquier repo. */
const COMUN = ["node_modules/", ".tmp/", ".env*", "*.log", ".DS_Store"];

/** El prefijo de una app: `[a-z0-9-]`, en minúsculas. */
const REGLAS_PREFIJO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Un SHA de 40 hex (un pin). */
const REGLAS_SHA = /^[0-9a-f]{40}$/;

/* =========================================================================
 * LOS ERRORES
 * ========================================================================= */

/** Error de uso o de datos: se sale con el código 2. */
class ErrorDatos extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorDatos";
  }
}

/** Error de ejecución (el sistema, el disco, git): se sale con el código 1. */
class ErrorEjecucion extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorEjecucion";
  }
}

/* =========================================================================
 * LOS MARCADORES
 * ========================================================================= */

/** El mapa de marcadores: `{{CLAVE}}` → valor. */
function mapaMarcadores(nombre: string, prefijo: string): Record<string, string> {
  return {
    NOMBRE: nombre,
    PREFIJO: prefijo,
    OWNER: OWNER,
    PIN_KIT: PIN_KIT,
    PIN_CLI: PIN_CLI,
    PIN_CRM: PIN_CRM,
    PIN_API: PIN_API,
    PIN_API_UTILS: PIN_API_UTILS,
    PIN_DER: PIN_DER,
    PIN_COMPARTIDO: PIN_COMPARTIDO,
    NPM_ZOD: NPM_ZOD,
    NPM_KYSELY: NPM_KYSELY,
    REPO_BASE_CLI: REPO_BASE_CLI,
    REPO_BASE_CRM: REPO_BASE_CRM,
    REPO_BASE_API: REPO_BASE_API,
    REPO_FULL: nombreRepo(prefijo, "full"),
    REPO_CLI: nombreRepo(prefijo, "cli"),
    REPO_CRM: nombreRepo(prefijo, "crm"),
    REPO_API: nombreRepo(prefijo, "api"),
    REPO_APP: nombreRepo(prefijo, "app"),
    PREFIX_TAGS_CLI: PREFIX_TAGS_CLI,
    PREFIX_TAGS_CRM: PREFIX_TAGS_CRM,
  };
}

/**
 * Sustituye los marcadores de un texto.
 * Un marcador desconocido es un ERROR: si queda un `{{...}}` en lo generado, se sabrá
 * al generar, no seis meses después.
 */
function sustituirMarcadores(texto: string, mapa: Record<string, string>): string {
  let salida = texto;
  for (const [clave, valor] of Object.entries(mapa)) {
    salida = salida.replaceAll(`{{${clave}}}`, valor);
  }
  const sobrante = salida.match(/\{\{[A-Za-z0-9_]+\}\}/);
  if (sobrante) {
    throw new ErrorEjecucion(`queda un marcador sin sustituir en la plantilla: ${sobrante[0]}`);
  }
  return salida;
}

/* =========================================================================
 * EL `.gitignore` DETERMINISTA
 * ========================================================================= */

/** El bloque por tipo de repo. */
function bloqueTipo(tipo: TipoRepo, prefijo: string): string[] {
  switch (tipo) {
    case "cli":
    case "crm":
      return ["dist/"];
    case "api":
      return ["root/db/*.sqlite*", "root/rag/indices/", ".env"];
    case "full":
      return TIPOS.filter((t) => t !== "full").map((t) => `${nombreRepo(prefijo, t)}/`);
    case "app":
      return [];
    default:
      return [];
  }
}

/** Las líneas de entrada (sin comentarios ni líneas vacías) de un `.gitignore`. */
function entradasGitignore(texto: string): string[] {
  return String(texto ?? "")
    .split("\n")
    .map((linea) => linea.trim())
    .filter((linea) => linea.length > 0 && !linea.startsWith("#"));
}

/**
 * Compone el `.gitignore` de un repo: base común + bloque por tipo + líneas de la
 * plantilla. ORDENADO y SIN DUPLICADOS: la misma entrada produce el mismo archivo,
 * byte a byte.
 */
function componerGitignore(tipo: TipoRepo, prefijo: string, lineasPlantilla: string, repo: string): string {
  const entradas = new Set<string>();
  for (const linea of COMUN) entradas.add(linea);
  for (const linea of bloqueTipo(tipo, prefijo)) entradas.add(linea);
  for (const linea of entradasGitignore(lineasPlantilla)) entradas.add(linea);
  const lista = [...entradas].sort();
  const cabecera = [
    `# .gitignore de ${repo} — lo compone agents/scripts/create-app.ts`,
    `# Base común + bloque por tipo (${tipo}) + líneas de la plantilla.`,
    "# Ordenado y sin duplicados: la misma entrada produce el mismo archivo, byte a byte.",
    "",
  ];
  return `${cabecera.join("\n")}${lista.join("\n")}\n`;
}

/* =========================================================================
 * EL PLAN (lo que se imprime con `--simular`)
 * ========================================================================= */

/**
 * La carpeta donde vive la app.
 *
 * El destino es la RAÍZ donde vive `apps/`: la app sale en `<destino>/apps/…`.
 * Por comodidad, si el destino ya ES la carpeta `apps/` (su último tramo se
 * llama `apps`), la app sale dentro de ella: `<destino>/…`. Así los dos modos
 * de uso llevan a la misma ruta:
 *
 *   --destino <raiz>   →  <raiz>/apps/muestralo-<prefijo>-full
 *   --destino apps     →  apps/muestralo-<prefijo>-full
 */
function carpetaApps(destino: string): string {
  const limpio = destino.replace(/\/+$/, "");
  const partes = limpio.split("/");
  const ultimo = partes[partes.length - 1] ?? "";
  return ultimo === "apps" ? limpio : `${limpio}/apps`;
}

/** La ruta del repo contenedor de la app, dentro de un destino. */
function rutaApp(destino: string, prefijo: string): string {
  return `${carpetaApps(destino)}/${nombreRepo(prefijo, "full")}`;
}

/** La ruta de cada repo de la app. */
function rutasRepos(destino: string, prefijo: string): Record<TipoRepo, string> {
  const app = rutaApp(destino, prefijo);
  return {
    full: app,
    cli: `${app}/${nombreRepo(prefijo, "cli")}`,
    crm: `${app}/${nombreRepo(prefijo, "crm")}`,
    api: `${app}/${nombreRepo(prefijo, "api")}`,
    app: `${app}/${nombreRepo(prefijo, "app")}`,
  };
}

/** Los ficheros que tendrá cada repo de la app (rutas relativas a `apps/`). */
function planFicheros(prefijo: string): string[] {
  const app = nombreRepo(prefijo, "full");
  const plan: string[] = [];
  for (const tipo of TIPOS) {
    const dir = tipo === "full" ? app : `${app}/${nombreRepo(prefijo, tipo)}`;
    for (const rel of Object.keys(PLANTILLAS[tipo])) {
      plan.push(`${dir}/${rel}`);
    }
    plan.push(`${dir}/.gitignore`);
  }
  return plan.sort();
}

/** Imprime el árbol esperado (el del `--simular`). */
function imprimirArbol(ficheros: string[], escribir: (linea: string) => void): void {
  const raiz = new Map<string, NodoArbol>();
  const nodo = (m: Map<string, NodoArbol>, clave: string, archivo: boolean): NodoArbol => {
    let hijo = m.get(clave);
    if (!hijo) {
      hijo = { hijos: new Map(), archivo };
      m.set(clave, hijo);
    } else if (!archivo) {
      hijo.archivo = false;
    }
    return hijo;
  };
  for (const ruta of ficheros) {
    const partes = ruta.split("/");
    let actual = raiz;
    for (let i = 0; i < partes.length; i += 1) {
      const parte = partes[i] ?? "";
      const hijo = nodo(actual, parte, i === partes.length - 1);
      actual = hijo.hijos;
    }
  }
  const lineas: string[] = [];
  const recorre = (m: Map<string, NodoArbol>, prefijo: string): void => {
    const claves = [...m.keys()].sort((a, b) => {
      const aDir = !(m.get(a)?.archivo ?? true);
      const bDir = !(m.get(b)?.archivo ?? true);
      if (aDir !== bDir) return aDir ? -1 : 1;
      return a.localeCompare(b);
    });
    claves.forEach((clave, i) => {
      const hijo = m.get(clave);
      const ultimo = i === claves.length - 1;
      lineas.push(`${prefijo}${ultimo ? "└── " : "├── "}${clave}`);
      if (hijo && !hijo.archivo) {
        recorre(hijo.hijos, `${prefijo}${ultimo ? "    " : "│   "}`);
      }
    });
  };
  recorre(raiz, "");
  escribir(lineas.join("\n"));
}

/* =========================================================================
 * GIT (el `git init` y el commit inicial)
 * ========================================================================= */

/** Ejecuta un comando y devuelve su salida (falla si el código no es 0). */
async function git(cwd: string, args: string[]): Promise<string> {
  const cmd = new Deno.Command("git", {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
  });
  const salida = await cmd.output();
  const decodificador = new TextDecoder();
  if (!salida.success) {
    const detalle = decodificador.decode(salida.stderr).trim() || decodificador.decode(salida.stdout).trim();
    throw new ErrorEjecucion(`git ${args.join(" ")} falló en ${cwd}: ${detalle}`);
  }
  return decodificador.decode(salida.stdout).trim();
}

/** Ejecuta un comando de git y devuelve su salida, o `null` si falla. */
async function gitOpcional(cwd: string, args: string[]): Promise<string | null> {
  try {
    const salida = await git(cwd, args);
    return salida;
  } catch {
    return null;
  }
}

/**
 * Prepara el repo de git de un repo de la app: `git init -b main` y el commit inicial.
 * El commit NO lleva trailers de co-autoría (una sola identidad) y no se commitea nada
 * que traiga secretos (aquí solo hay el andamiaje).
 */
async function prepararGit(
  ruta: string,
  nombre: string,
  tipo: TipoRepo,
  escribir: (linea: string) => void,
): Promise<void> {
  try {
    await git(ruta, ["init", "-b", "main"]);
  } catch (error) {
    escribir(
      `AVISO: no se pudo hacer \`git init\` en ${ruta}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  const email = await gitOpcional(ruta, ["config", "user.email"]);
  if (!email) {
    escribir(`AVISO: no hay identidad de git (user.email) en ${ruta}: el repo queda initialized y SIN commit`);
    return;
  }
  try {
    await git(ruta, ["add", "-A"]);
    await git(ruta, ["commit", "-m", `chore: andamiaje inicial de ${nombre} (${tipo})`]);
  } catch (error) {
    escribir(
      `AVISO: no se pudo hacer el commit inicial en ${ruta}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/* =========================================================================
 * CREAR
 * ========================================================================= */

/**
 * Crea la app: plantilla → marcadores → `.gitignore` → (git init → commit).
 * Idempotente: si la app ya existe, no se toca.
 */
async function crearApp(
  { nombre, prefijo, destino, conGit }: { nombre: string; prefijo: string; destino: string; conGit: boolean },
  escribir: (linea: string) => void,
): Promise<Record<TipoRepo, string>> {
  const rutas = rutasRepos(destino, prefijo);
  const mapa = mapaMarcadores(nombre, prefijo);

  for (const tipo of TIPOS) {
    const ruta = rutas[tipo];
    const repo = nombreRepo(prefijo, tipo);
    await Deno.mkdir(ruta, { recursive: true });

    // 1. Los ficheros base de la plantilla (con los marcadores ya sustituidos).
    for (const [rel, contenido] of Object.entries(PLANTILLAS[tipo])) {
      const destinoArchivo = `${ruta}/${rel}`;
      await Deno.mkdir(destinoArchivo.slice(0, destinoArchivo.lastIndexOf("/")), { recursive: true });
      await Deno.writeTextFile(destinoArchivo, sustituirMarcadores(contenido, mapa));
    }

    // 2. El `.gitignore`: base común + bloque por tipo + líneas de la plantilla.
    await Deno.writeTextFile(
      `${ruta}/.gitignore`,
      componerGitignore(tipo, prefijo, GITIGNORE_PLANTILLAS[tipo], repo),
    );

    // 3. Git: init en main y commit inicial (salvo que se pida `--sin-git`).
    if (conGit) {
      await prepararGit(ruta, nombre, tipo, escribir);
    }

    escribir(`repo listo: ${repo} (${ruta})`);
  }

  return rutas;
}

/* =========================================================================
 * LA CLI
 * ========================================================================= */

/** Las banderas que NO se llevan un valor detrás (para que no se coman un posicional). */
const BANDERAS_BOOL = new Set(["simular", "ayuda", "help", "sin-git"]);

/** Las opciones que este script entiende (cualquier otra es un error de datos). */
const OPCIONES = new Set(["nombre", "prefijo", "destino", "simular", "sin-git", "ayuda", "help"]);

/** Parsea los argumentos: banderas `--clave valor` o `--clave=valor`. */
function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      throw new ErrorDatos(`argumento que no es una opción: "${arg}" (usa --ayuda)`);
    }
    const cuerpo = arg.slice(2);
    const igual = cuerpo.indexOf("=");
    const clave = igual === -1 ? cuerpo : cuerpo.slice(0, igual);
    if (!OPCIONES.has(clave)) {
      throw new ErrorDatos(`opción desconocida: "--${clave}" (usa --ayuda)`);
    }
    if (igual !== -1) {
      flags[clave] = cuerpo.slice(igual + 1);
      continue;
    }
    if (BANDERAS_BOOL.has(cuerpo)) {
      flags[cuerpo] = true;
      continue;
    }
    const siguiente = argv[i + 1];
    if (siguiente === undefined || siguiente.startsWith("--")) {
      throw new ErrorDatos(`falta el valor de --${cuerpo}`);
    }
    flags[cuerpo] = siguiente;
    i += 1;
  }
  return flags;
}

/** El texto de la ayuda. */
function textoAyuda(): string {
  return [
    "create-app — crear una app de Muéstralo (script de CDN, determinista)",
    "",
    "Uso:",
    "  deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \\",
    '    --nombre "Prueba" --prefijo prueba --destino <dir>',
    "",
    "Qué crea:",
    "  <destino>/apps/muestralo-<prefijo>-full/          (el repo contenedor)",
    "    moustralo-<prefijo>-cli/                        (front cliente)",
    "    moustralo-<prefijo>-crm/                        (front CRM)",
    "    moustralo-<prefijo>-api/                        (API privada)",
    "    moustralo-<prefijo>-app/                        (hueco de Android)",
    "",
    "Opciones:",
    "  --nombre <n>     nombre de la app",
    "  --prefijo <p>    prefijo de la app: minúsculas, dígitos y guiones",
    "  --destino <dir>  dónde se crea la app: la raíz donde vive `apps/` (por defecto,",
    "                   el directorio actual). Si el destino ya es la carpeta `apps/`,",
    "                   la app se crea dentro de ella.",
    "  --simular        imprime el plan y NO toca nada (es el modo de fábrica)",
    "  --sin-git        no crea el repo de git (ni `git init` ni commit inicial)",
    "  --ayuda          esta ayuda",
    "",
    "Códigos de salida: 0 correcto · 1 error · 2 datos inválidos.",
  ].join("\n");
}

/* =========================================================================
 * EL ARRANQUE
 * ========================================================================= */

/** Ejecuta la CLI. Devuelve el código de salida (0 correcto, 1 error, 2 datos inválidos). */
export async function ejecutar(
  argv: string[],
  {
    escribir = console.log,
    escribirError = console.error,
    directorioActual = Deno.cwd(),
  }: { escribir?: (linea: string) => void; escribirError?: (linea: string) => void; directorioActual?: string } = {},
): Promise<number> {
  try {
    const flags = parseArgs(argv);

    if (flags.ayuda === true || flags.help === true) {
      escribir(textoAyuda());
      return 0;
    }

    // --- validación de los datos (código 2) ---
    const nombre = String(flags.nombre ?? "").trim();
    if (nombre.length === 0) {
      throw new ErrorDatos("falta --nombre <nombre de la app>");
    }
    const prefijo = String(flags.prefijo ?? "").trim();
    if (prefijo.length === 0) {
      throw new ErrorDatos("falta --prefijo <prefijo de la app>");
    }
    if (!REGLAS_PREFIJO.test(prefijo)) {
      throw new ErrorDatos(
        `prefijo inválido: "${prefijo}" (solo minúsculas, dígitos y guiones; empieza y acaba en letra o dígito)`,
      );
    }
    for (
      const [clave, pin] of Object.entries({
        kit: PIN_KIT,
        cli: PIN_CLI,
        crm: PIN_CRM,
        api: PIN_API,
        "api-utils": PIN_API_UTILS,
        der: PIN_DER,
        compartido: PIN_COMPARTIDO,
      })
    ) {
      if (!REGLAS_SHA.test(pin)) {
        throw new ErrorEjecucion(`el pin quemado de "${clave}" no es un SHA de 40 hex: "${pin}"`);
      }
    }
    const destino = String(flags.destino ?? directorioActual).trim() || directorioActual;
    const simular = flags.simular === true;
    const conGit = flags["sin-git"] !== true;

    const app = rutaApp(destino, prefijo);

    // --- el plan (no toca nada) ---
    if (simular) {
      escribir(`plan de creación de "${nombre}" (prefijo "${prefijo}") en ${destino}:`);
      imprimirArbol(planFicheros(prefijo), escribir);
      escribir("");
      escribir("repos que se crearán (cada uno con su .gitignore, su git init -b main y su commit inicial):");
      for (const tipo of TIPOS) {
        escribir(`  ${nombreRepo(prefijo, tipo)}`);
      }
      escribir("");
      escribir("pins que se graban (SHA de 40 hex, quemados en este script):");
      escribir(`  kit        ${PIN_KIT}`);
      escribir(`  cli        ${PIN_CLI}`);
      escribir(`  crm        ${PIN_CRM}`);
      escribir(`  api        ${PIN_API}`);
      escribir(`  api-utils  ${PIN_API_UTILS}`);
      escribir(`  der        ${PIN_DER}`);
      escribir(`  compartido ${PIN_COMPARTIDO}`);
      escribir("");
      escribir("publicación (luz verde), aparte: cada repo se crea en GitHub y se empuja.");
      return 0;
    }

    // --- idempotencia: si la app ya existe, no se rompe ---
    try {
      const info = await Deno.stat(app);
      if (info.isDirectory) {
        escribir(`la app "${prefijo}" ya existe (${app}): no se toca`);
        return 0;
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }

    // --- creación ---
    await crearApp({ nombre, prefijo, destino, conGit }, escribir);
    escribir(`app creada: ${app}`);
    return 0;
  } catch (error) {
    if (error instanceof ErrorDatos) {
      escribirError(`error: ${error.message}`);
      return 2;
    }
    const mensaje = error instanceof Error ? error.message : String(error);
    escribirError(`error: ${mensaje}`);
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await ejecutar(Deno.args));
}
