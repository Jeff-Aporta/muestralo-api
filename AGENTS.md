---
title: AGENTS.md — Cerebro de agentes para muestralo-api
tags: [muestralo-api, agents]
aliases: [AGENTS, agents]
---

# AGENTS.md — Cerebro de agentes para `muestralo-api`

> **Lee este archivo ANTES de tocar nada.** Es la BASE del backend de las apps de la familia Muéstralo: aquí vive lo que
> es **igual en todas**. Lo que es de **una app concreta** no entra aquí, ni por un ejemplo, ni por un «es que solo es
> un texto».
>
> El plan que manda: `muestralo-full/agents/specs/PLAN-REORGANIZACION.md` (si algo de aquí choca con él, gana él).

## 1. Qué es este repo

|             |                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------- |
| Qué         | La base privada del backend: servidor Deno sobre DER, plugins genéricos, configuración por app y punto de extensión. |
| Para quién  | Las APIs privadas de cada app (`muestralo-<prefijo>-api`), que la extienden.                                         |
| Dónde       | `D:/VPS/transversales/muestralo-full/base/muestralo-api` (VPS) y su equivalente en el PC.                                                |
| Visibilidad | **Privado**. Aun así: sin secretos y sin datos de clientes.                                                          |

## 2. Las reglas que no se rompen

### 2.1 Aquí no entra lógica de negocio

Si algo nombra una app, una industria, un producto, un precio, un texto de marketing o un flujo de una empresa concreta,
**no va aquí**. Va en la API privada de esa app (su `extension.ts`), y si esa app todavía no existe, se anota en
`muestralo-full/agents/specs/PENDIENTES-NEGOCIO.md` del meta repo.

La prueba es la del gate: el `grep` de nombres de apps concretas (el del encargo `mf-02-api` y el del plan) tiene que
salir vacío en este repo. Si alguna vez hace falta un ejemplo, va marcado como tal en `agents/specs/limites.md` y con la
marca visible en la línea.

**La excepción, y es una sola**: la **raíz de cada app** — la carpeta que el bot de WhatsApp monta en solo lectura para
que el agente de esa app sepa quién es, qué vende y cómo se le pregunta. Cada raíz es de **una** app y lo dice (el slug
es el nombre de la carpeta). **En esta base no hay ninguna**: la raíz vive en el repo de la API privada de esa app (su
`root/`); aquí solo quedan el **contrato** (`agents/specs/raiz-de-app.md`) y los **procedimientos**
(`agents/runbooks/`). El resto del repo (`src/`, `agents/specs/`, `agents/runbooks/`) es genérico: una raíz no es
lógica de negocio de la base, es el **contexto del agente** de esa app.

### 2.2 Lo transversal sí entra, pero con el pelo corto

Un plugin de DER entra en la base si lo usan **más de una** app y es **igual en todas**. Si solo lo usa una, vive en esa
app.

### 2.3 Secretos y datos

- Los secretos: entorno o `root/secrets.json` de la app. **Nunca** en el repo, ni en un `.md`, ni en el log.
- Los datos de clientes: solo en `root/db/` de la app.
- El log dice **qué** falta, nunca su valor.

### 2.4 El servicio no se cae

- Ninguna variable opcional puede impedir el arranque: si falta, se genera un valor efímero o se deja la función fuera,
  y se avisa.
- Ninguna tarea puede tumbar el proceso: el supervisor aísla los errores.
- La salud (`/api/salud`, `/api/salud/listo`) es pública y no dice nada del negocio.

### 2.5 El gate

```bash
deno task check     # tipos (la base)
deno task test      # humo (sin red, SQLite en memoria)
deno task pin:der   # cada ambito (la base y cada bot) declara UN SHA de DER
deno task check:mensajeria  # tipos de los bots de mensajeria (con su deno.json)
deno task test:mensajeria   # pruebas de los bots de mensajeria
deno task test:all  # check + lint + test + check:mensajeria + test:mensajeria + pin:der
```

Los dos en verde antes de decir que está. Si una prueba se rompe por un cambio de estructura, se **borra** (no se adapta
una a una) y se siembran solo las pruebas mínimas del encargo.

### 2.6 El proceso

- **El contrato de los administradores**: [`agents/OBJETIVO-COMUN-ADMINS.md`](agents/OBJETIVO-COMUN-ADMINS.md) es el
  objetivo común de los administradores de esta app: **lo lee todo agente** que la toque.
- **WIP antes de tocar**: se reclama en el WIP compartido (`wip_reclamar`) y se cierra con la prueba.
- **MD obligatorio**: lo que se aprenda se escribe en el `.md` que corresponda, **en el mismo commit**.
- **No se toca `/opt` ni los servicios en producción**: el corte lo hace el orquestador. `agents/scripts/instalar.ts`
  existe, pero sin `--instalar` no hace nada (y nunca arranca el servicio).
- **Un commit, un autor**: nunca un trailer `Co-Authored-By:`.

## 3. Mapa del repo

| Documento                                              | Qué responde                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| [`README.md`](README.md)                               | Cómo se usa la base (archivo de app, extensión, worker, despliegue). |
| [`agents/README.md`](agents/README.md)                 | Qué hay en `agents/`: el material de los agentes y los perfiles.      |
| [`agents/OBJETIVO-COMUN-ADMINS.md`](agents/OBJETIVO-COMUN-ADMINS.md) | El contrato de los administradores de esta app: el objetivo común (dejar el sistema autónomo). |
| [`agents/specs/root.md`](agents/specs/root.md)         | La convención `root/` (dónde vive cada cosa de la app).              |
| [`agents/specs/extension.md`](agents/specs/extension.md) | El punto de extensión (qué puede registrar una app).                 |
| [`agents/specs/worker.md`](agents/specs/worker.md)       | El worker: salud, tareas y reinicio automático.                      |
| [`agents/specs/limites.md`](agents/specs/limites.md)     | Qué NO trae la base, y de dónde salió lo que sí trae.                |
| [`agents/specs/raiz-de-app.md`](agents/specs/raiz-de-app.md) | La raíz de una app: qué ficheros la forman y qué espera el bot.    |
| [`agents/assistant-cli/assistant-app.md`](agents/assistant-cli/assistant-app.md) | El patrón del perfil de asistente de una app. |
| [`agents/assistant-cli/assistant.md`](agents/assistant-cli/assistant.md) | La personalidad común de los asistentes (la leen los bots, no está en el código). |
| [`agents/assistant-cli/assistant-wpp.md`](agents/assistant-cli/assistant-wpp.md) | Las reglas del asistente de WhatsApp (el canal, la política y el lineamiento de cada rama). |
| [`agents/assistant-cli/assistant-tg.md`](agents/assistant-cli/assistant-tg.md) | Las reglas del asistente de Telegram. |
| [`agents/specs/bots-anclados-a-agents.md`](agents/specs/bots-anclados-a-agents.md) | Los bots de mensajería anclados a `agents/`: qué son y dónde vive cada cosa. |
| [`agents/runbooks/base-api-privada-app.md`](agents/runbooks/base-api-privada-app.md) | Crear la API privada de una app sobre esta base. |
| [`agents/runbooks/raiz-de-app-para-el-bot.md`](agents/runbooks/raiz-de-app-para-el-bot.md) | Montar y refrescar la raíz en el bot. |
| [`agents/runbooks/catalogo-de-la-raiz.md`](agents/runbooks/catalogo-de-la-raiz.md) | El catálogo de la raíz: exportar, calentar, buscar y cotizar. |
| [`agents/runbooks/admin-muestralo-api.md`](agents/runbooks/admin-muestralo-api.md) | El turno del admin de una app: salud, bandeja de errores, handoff y dormir. |
| [`agents/runbooks/anclar-bots-a-agents.md`](agents/runbooks/anclar-bots-a-agents.md) | Anclar los bots a `agents/` y desplegarlos: las unidades, los drop-ins y cómo volver atrás. |
| [`agents/runbooks/public-controllers.md`](agents/runbooks/public-controllers.md) | Los controllers de cliente los sirve el API por un solo endpoint (`GET /api/public-controllers`): el manifiesto, el núcleo y un módulo ES por plugin y por las entidades de la app. |

## 4. El DER se consume por CDN con SHA fijo

`deno.json` fija el SHA de DER y el del kit `iswc`. **Nunca** `@main`, nunca una etiqueta: un SHA es una decisión, no un
efecto secundario. Al subir de SHA se cambian los dos a la vez y se vuelve a pasar el gate.

El SHA de DER **tiene que traer `public-controllers`** (el plugin que sirve los controllers de cliente por
`GET /api/public-controllers`): se comprueba en el repo de DER con `git log -- src/02-controllers/public-controllers`.
El núcleo de ese plugin NO se versiona aquí: se baja del pin por HTTP (ver `src/public-controllers.ts`).

Lo mismo vale para el **módulo compartido `deno-utils`** (`ia-gratis`, `reintentos`): los bots lo consumen por CDN con
pin por SHA, con el alias `@jeff-aporta/deno-utils/` en el `deno.json` de cada bot. **Este repo no guarda copias**
(no hay carpetas `vendor/`): una sola implementación para todo el ecosistema.

Cada **raíz** (la carpeta de una app) lleva su propio `deno.json`: el bot monta la raíz sola y usa su config para
saber con qué runtime correr sus herramientas (si hay `deno.json`, Deno). Por eso el SHA aparece en más de un
fichero: el gate `deno task pin:der` comprueba que **todos** los `deno.json` del repo declaren un SHA de 40 hex y que
**un ámbito tenga un solo SHA**. La base es un ámbito; **cada bot de mensajería es otro** (son despliegues con su
runtime, y su pin está declarado en `agents/scripts/mensajeria/PINES.json`): un SHA distinto dentro de un ámbito = rojo.

Si el gate falla por una descarga, no es un fallo del código: mira la red antes de tocar nada.

## 5. Un proceso, una app

El registro de seguridad de DER es global por proceso. Si en el mismo proceso se arman dos APIs, el segundo hereda las
puertas del primero y sus sesiones no se reconocen. Por eso cada app tiene su propio proceso (y su unidad systemd). No
lo intentes arreglar en la base: es la forma de DER.

## 6. La raíz de cada app

Cada app que habla por WhatsApp tiene una **raíz**: la carpeta con sus reglas de conversación, sus datos y sus
herramientas. El bot (`muestralo-wpp`) la monta en solo lectura y arranca el agente dentro de ella.

- Vive en el **repo de la API privada de esa app** (su `root/`), **no en la base**: una app concreta no necesita su
  propio repo y su raíz tampoco está en la base. Aquí solo están el contrato y los procedimientos.
- Cada raíz es **autónoma** (el bot la copia sola: `AGENTS.md`, `herramientas/`, `datos/`, `deno.json`).
- El contrato con el bot (ficheros, runtime, salida JSON) está en `agents/specs/raiz-de-app.md`; el procedimiento de
  montaje y refresco, en `agents/runbooks/raiz-de-app-para-el-bot.md`; lo que el agente hace con el catálogo, en
  `agents/runbooks/catalogo-de-la-raiz.md`; el patrón del perfil de asistente, en
  `agents/assistant-cli/assistant-app.md`.
- Las herramientas de una raíz son **TypeScript** y se apoyan en los **controllers de DER del servidor** (el punto de
  acceso único es `src/index.ts`): en `agents/` no hay código suelto.
- La raíz **no** escribe en el catálogo: la copia la deja la herramienta de exportación desde la API de la app.

<!-- INICIO ÍNDICE GENERADO POR migrar-agents.mjs -->
## Runbooks

- [README](agents/runbooks/README.md) — Los procedimientos repetibles de este repo, uno por archivo, con su disparador y su script.
- [admin-muestralo-api](agents/runbooks/admin-muestralo-api.md) — El turno del administrador de una app sobre esta base: mirar la salud, vaciar la bandeja de errores (la tabla que se llena sola), escribir el handoff y dormir cuando no hay nada.
- [anclar-bots-a-agents](agents/runbooks/anclar-bots-a-agents.md) — Anclar los bots a agents/ y desplegarlos: el estado previo de las unidades, los drop-ins con su .bak, la verificacion y como volver atras.
- [base-api-privada-app](agents/runbooks/base-api-privada-app.md) — Crear la API privada de una app (muestralo-<prefijo>-api) sobre la base muestralo-api, con su archivo de app, su extensión, su root/ y su despliegue que no se cae.
- [catalogo-de-la-raiz](agents/runbooks/catalogo-de-la-raiz.md) — El catalogo de una app en la raiz que monta el bot: exportarlo desde la API, leerlo con los controllers de DER en solo lectura, Preheat los vectores y cotizar un pedido sin que el modelo calcule nada.
- [consultar-pedido](agents/runbooks/consultar-pedido.md) — Consultar el estado de un pedido (o los pedidos de un cliente) por los controllers de DER, con la herramienta get.
- [crear-pedido](agents/runbooks/crear-pedido.md) — Crear un pedido a partir de lo que el cliente confirmó, por los controllers de DER, con la herramienta insert.
- [herramientas-der](agents/runbooks/herramientas-der.md) — Las herramientas de los agentes (get, insert, update) sobre los controllers de DER de una app: qué hacen, cómo se llaman, cómo se restringen por canal y qué devuelven.
- [modificar-cita](agents/runbooks/modificar-cita.md) — Modificar la solicitud o el horario de una cita existente por los controllers de DER, con las herramientas get y update.
- [public-controllers](agents/runbooks/public-controllers.md) — Los controllers de cliente los sirve el API por un solo endpoint (`GET /api/public-controllers`): el manifiesto, el nucleo y un modulo ES por plugin y por las entidades de la app. Como se comprueba, como lo consume un front (sin vendor de DER) y que se rompe si algo falla.
- [raiz-de-app-para-el-bot](agents/runbooks/raiz-de-app-para-el-bot.md) — Montar, refrescar y desplegar la raiz de una app (la carpeta que el bot de WhatsApp monta en solo lectura): actualizar el catalogo desde la API, precalentar los vectores, apuntar la tabla de raices al sitio nuevo, instalar la copia de solo lectura y comprobar que el bot responde.
- [repos-al-dia](agents/runbooks/repos-al-dia.md) — Poner al día los repos de la app (la base y luego la app) con el script determinista repos-al-dia: fetch, pull --rebase --autostash y push, sin tocar nunca un working tree con cambios sin commitear y sin resolver conflictos a lo bruto.

## Especificaciones

- [README](agents/specs/README.md) — Las especificaciones de la base muestralo-api: qué hace, qué garantiza y qué contrato cumple.
- [autonomia](agents/specs/autonomia.md) — Las capacidades de esta base que un SCRIPT tiene que poder hacer solo (la salud, la bandeja de errores, los runbooks con script y ninguna tarea periódica que dependa de un agente) y cuál de ellas ya lo hace. Lo comprueba agents/scripts/verificar-autonomia.ts y el gate de la cola 4399.
- [bots-anclados-a-agents](agents/specs/bots-anclados-a-agents.md) — Los bots de WhatsApp y Telegram anclados a agents/: la personalidad en assistant-cli, los intermediarios en agents/scripts/mensajeria y lo que NO vive en el repo.
- [extension](agents/specs/extension.md) — El contrato que cumple la extension.ts de una API privada de una app para registrar su extensión sobre esta base.
- [limites](agents/specs/limites.md) — Qué NO trae la base muestralo-api y de dónde sale lo que sí trae: la lógica de la app, sus datos y su raíz.
- [raiz-de-app](agents/specs/raiz-de-app.md) — Que es la raiz de una app (la carpeta que el bot monta para el agente de WhatsApp), que ficheros la forman, como declara su runtime, que salida JSON espera el bot y donde vive.
- [root](agents/specs/root.md) — La convención root/: dónde vive cada cosa de una app (datos, contexto, scripts, runbooks y agentes) y qué se monta en el bot.
- [worker](agents/specs/worker.md) — El worker de la base: salud, tareas y reinicio automático, y cómo garantiza que el servicio no se caiga.

## Skills

- [README](agents/skills/README.md) — Las skills (las reglas que se cargan)
- [SKILL](agents/skills/documentar-iswc/SKILL.md) — Documentar esta base (o cualquier repo de Muéstralo) con el visor del kit ISWC (iswc-md-docs-vault): las hojas .md con frontmatter, los wikilinks, los embeds, los adjuntos y el pin quemado del kit. Úsala cuando hay que crear, rehacer o ampliar docs/index.html, docs/README.md o las hojas, o cuando hay que quitar un visor escrito a mano. Ningún componente se implementa a mano.

## Herramientas y scripts

- [OBJETIVO-COMUN-ADMINS](agents/OBJETIVO-COMUN-ADMINS.md) — Contrato de los administradores de todas las APIs con admin. Lo lee **todo** agente que toque esta app.
- [README](agents/README.md) — Qué hay en agents/: las specs (el QUÉ), los runbooks (el CÓMO), los scripts de los agentes y los perfiles de asistente.
- [assistant-app](agents/assistant-cli/assistant-app.md) — Qué es el perfil de asistente de una app (el AGENTS.md que el bot monta en su raíz), qué reglas tiene y dónde vive.
- [assistant-tg](agents/assistant-cli/assistant-tg.md) — Las reglas del asistente de Telegram: el canal de notificaciones y administracion, y a quien responde.
- [assistant-wpp](agents/assistant-cli/assistant-wpp.md) — Las reglas del asistente de WhatsApp: el canal, la politica de asistencia, la derivacion y el lineamiento de cada rama.
- [assistant](agents/assistant-cli/assistant.md) — La personalidad comun de los asistentes: lo que tienen en comun el bot de WhatsApp y el de Telegram.
- [](agents/assistant-cli/storage/db/.md) — Aquí se guarda el **registro de todos los chats del sistema** (WhatsApp y Telegram), para poder verificar el contexto de
- [](agents/assistant-cli/storage/files/recive/.md) — Aquí se organizan los archivos que los usuarios envían (imágenes, PDF, audios, videos y demás), en carpetas por
- [](agents/assistant-cli/storage/files/to-send/.md) — Aquí van los archivos generales que el asistente **envía** a los usuarios: **menús y catálogos en PDF**, **guías y
- [README](agents/salud/README.md) — Esta carpeta es el **semillero de los chequeos de salud** de esta API: el contexto `consistencia`
- [README](agents/scripts/README.md) — Los scripts que ejecutan los agentes: el create-app, el instalador (scripts CDN de Deno), el verificador del pin de DER, el verificador de los errores de la app (solo lectura) y los bots de mensajería (los intermediarios).
- [AGENTS](agents/scripts/mensajeria/AGENTS.md) — Los bots de mensajeria son un subproyecto: su estructura y sus rutas relativas no se tocan.
- [README](agents/scripts/mensajeria/README.md) — Aquí viven los **bots de mensajería** del estudio: el de **WhatsApp** (`whatsapp/`) y el de **Telegram**
- [README](agents/scripts/mensajeria/telegram/README.md) — El bot de **notificaciones y administración**: habla con el autor por hilos, razona sobre lo que le escriben y
- [README](agents/scripts/mensajeria/whatsapp/README.md) — El gateway multi-número de la **Cloud API de Meta** con el bot de agente detrás: recibe el webhook, encola,
- [definiciones](agents/scripts/mensajeria/whatsapp/infra/perfil-publico/definiciones.md) — Atiendes a personas DESCONOCIDAS por WhatsApp en nombre de un negocio. Este archivo lo instala
- [README](agents/scripts/mensajeria/whatsapp/plugin/whatsapp/README.md) — El plugin whatsapp (de este repo)
- [contrato](agents/scripts/mensajeria/whatsapp/tests/fixtures/apps/otra/contrato.md) — Eres el WhatsApp de la otra app de prueba.
- [contrato](agents/scripts/mensajeria/whatsapp/tests/fixtures/apps/prueba/contrato.md) — Eres el WhatsApp de la app de prueba.

## Subproyectos

- [010-Que-es](docs/010-General/010-Que-es.md) — Qué es la base muestralo-api, qué resuelve y qué NO trae: la lógica de cada app vive en su API privada.
- [020-Documentar-con-ISWC](docs/010-General/020-Documentar-con-ISWC.md) — Cómo se documenta en Muéstralo: el visor del kit ISWC con el pin quemado, el frontmatter de las hojas, los wikilinks, los embeds y el índice en JSON.
- [030-Documentos-y-adjuntos](docs/010-General/030-Documentos-y-adjuntos.md) — La convención de carpetas de la documentación (NN-Nombre/ y 999-Adjuntos/), cómo se nombra una hoja y los pasos para añadir una hoja nueva.
- [README](docs/README.md) — El índice de la documentación de muestralo-api: qué es, cómo se usa y dónde está cada cosa.
- [README](utils/README.md) — La carpeta utils/ de la base muestralo-api: los plugins DER que usa más de una app y es igual en todas (el canal de WhatsApp, los clientes y la vista del agente administrador). Se consume por CDN desde el repo muestralo-api, con el SHA quemado.
- [README](utils/plugins/README.md) — El contrato de un plugin DER transversal: qué es, cómo se declara, cómo se monta y qué no puede traer.
- [README](utils/plugins/clientes/README.md) — Qué guarda y qué garantiza el plugin transversal de clientes: clientes, contactos y contextos por cliente.
- [README](utils/plugins/vista-admin-agentes/README.md) — La vista protegida del agente administrador de una app y su endpoint de datos, con politica de roles global y por app, validacion Zod y rechazo de datos de otra app.
- [README](utils/plugins/whatsapp/README.md) — El plugin DER que guarda lo que pasa por la Cloud API de Meta: apps, números, contactos, conversaciones, mensajes y eventos. Es transversal: lo monta cualquier API que hable con WhatsApp.

## Documentación

- [README](README.md) — La base privada del backend de las apps de la familia Muéstralo: servidor Deno sobre DER, plugins genéricos, configuración por app y punto de extensión.

## Excepciones

- `utils/scripts/` no se mueve: utils/scripts/ no se mueve: es codigo del producto (el detector de tipado fuerte y sus schemas): lo invocan las tareas de deno.json (check:tipado) y su ruta es contrato con el gate. No son scripts de agentes.

<!-- FIN ÍNDICE GENERADO POR migrar-agents.mjs -->
