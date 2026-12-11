---
title: Los scripts (las herramientas)
description: "Los scripts que ejecutan los agentes: el create-app, el instalador (scripts CDN de Deno), el verificador del pin de DER, el verificador de los errores de la app (solo lectura) y los bots de mensajería (los intermediarios)."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, scripts]
aliases: [scripts]
---

# Los scripts (las herramientas)

Los **scripts** son las herramientas: escaneos, verificadores y pins. Con `--ayuda`, salida JSON y códigos 0/1/2.

> El estándar completo: `dsh-agentes/agents/ESTANDAR-AGENTES.md` (§3: qué va en cada carpeta).

## Los scripts de esta API

| Script                                           | Para qué sirve                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [verificar-pin-der.ts](verificar-pin-der.ts)     | El gate del pin de DER: comprueba que **todos** los `deno.json` del repo declaren un SHA de 40 hex y que **un ámbito tenga un solo SHA**: la base y cada bot (cada bot es un despliegue con su runtime, y su pin está declarado en [`mensajeria/PINES.json`](mensajeria/PINES.json)). Rojo (código 1) si hay dos SHA en el mismo ámbito, si el pin no es un SHA, si alguna raíz no declara pin o si un pin declarado no es el de su `deno.json`. Se corre con `deno task pin:der`. |
| [mensajeria/](mensajeria/)                          | Los **bots de mensajería** (WhatsApp y Telegram): los intermediarios del canal (webhook de Meta, envío por Graph API, bus, voz, enlaces de pago) con su personalidad en [`../assistant-cli/`](../assistant-cli/). Ver [el README](mensajeria/README.md) y la [spec](../specs/bots-anclados-a-agents.md). |
| [herramienta-der.ts](herramienta-der.ts)         | La **herramienta de los agentes**: `get`, `insert` y `update` sobre los controllers de DER de una app, con la política y el alcance del canal (`--canal`, `--cliente`). Ver el runbook [herramientas-der](../runbooks/herramientas-der.md).                                        |
| [create-app.ts](create-app.ts)                   | El **create-app**: crea una app completa (el contenedor y sus cuatro repos hijos) con sus ficheros base. Script de CDN, determinista, con los pins **quemados** dentro.                                                                                                            |
| [instalar.ts](instalar.ts)                       | La **instalación**: genera la unidad systemd `muestralo-api@.service` de una app. Script de CDN, determinista, con la plantilla **quemada** dentro. Por defecto **simula**.                                                                                                        |
| [verificar-errores.ts](verificar-errores.ts)     | La **bandeja por consulta**: abre la base de la app (`root/db/app.sqlite`) en **solo lectura** y dice qué errores hay **pendientes**, agrupados por `huella` (con su `repeticiones`, `tipo`, `severidad`, `ruta`, `titulo` y `fhcre`). No escribe ni borra (borrar es «atendido»). |
| [verificar-autonomia.ts](verificar-autonomia.ts) | El **gate de autonomía** de la app: comprueba las capacidades que declara `agents/autonomia.json` (la salud local, la bandeja de errores, que cada runbook tenga su script y que ninguna tarea periódica dependa de un agente) y escribe un JSON. Sin red: ni HTTP ni SSH.         |

## La bandeja por consulta (los errores de la app)

La tabla de errores de la app (`ops_errores`, la de DER) **se llena sola** (cada fallo ≥ 500 del server deja su fila) y
**no invoca a nadie**: es un buzón, no un botón. Este script es la consulta más simple, sin red y sin sesión:

```bash
# la bandeja de la app (su base, en solo lectura): lo pendiente, agrupado por huella
deno run -A agents/scripts/verificar-errores.ts --app.sqlite /ruta/de/la/app/root/db/app.sqlite
```

Qué hace:

- Abre la base en **solo lectura** (`readOnly: true`): no escribe, no borra y no cambia el mtime.
- Saca lo **pendiente** (`estado` ∈ `recibiendo|pendiente|en_proceso`) y lo agrupa por `huella` (el mismo fallo no se
  multiplica: se cuenta en `repeticiones`).
- Imprime un JSON por stdout (por defecto; `--json` lo dice igual).
- **Nunca borra**: borrar es «atendido» y lo hace quien atiende (o la purga de medianoche del plugin).

Opciones: `--app.sqlite <ruta>` (la base que se consulta; por defecto `root/db/app.sqlite`), `--json` (por defecto),
`--ayuda`.

La otra forma de consultar la bandeja es el **controller del servidor** (la API viva): `GET /api/errores/cola` con la
sesión del administrador. El turno de quien consulta está en
[`../runbooks/admin-muestralo-api.md`](../runbooks/admin-muestralo-api.md).

## Los scripts de CDN (sin clonar nada)

Los dos scripts de Deno se ejecutan desde el repo publicado, por URL (el `<sha>` es el commit publicado de esta base):

### `create-app.ts` — crear una app

```bash
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/create-app.ts \
  --simular --nombre "Prueba" --prefijo prueba --destino <dir>
```

Qué hace:

- Crea `apps/muestralo-<prefijo>-full/` (el contenedor) y sus cuatro repos hijos: `muestralo-<prefijo>-cli/`,
  `muestralo-<prefijo>-crm/`, `muestralo-<prefijo>-api/` y `muestralo-<prefijo>-app/` (el hueco de Android).
- Genera los **ficheros base** de cada repo (los que antes estaban en `plantillas/` del meta repo): el contenedor
  (`README.md`, `AGENTS.md`, `.muestralo-app.json`, `.gitignore`), los dos fronts (`index.html`, `app.config.json`,
  `.gitignore`, `README.md`), la API (`deno.json`, `app.json`, `extension.ts`, `mod.ts`, `.gitignore`, `README.md` y
  `root/{db,md,rag,scripts,runbooks,agentes}/README.md`) y el hueco de Android (`README.md`, `.gitignore`).
- Sustituye los marcadores (`{{NOMBRE}}`, `{{PREFIJO}}`, `{{OWNER}}`, `{{PIN_*}}`, `{{REPO_*}}`, `{{PREFIX_TAGS_*}}`).
  Un marcador desconocido es un **error**: se sabe al generar, no seis meses después.
- Es **determinista**: la misma entrada produce los mismos bytes.
- **No toca GitHub**: publicar los repos y empujar es otro paso (la luz verde).

Opciones: `--nombre`, `--prefijo` (solo `[a-z0-9-]`), `--destino`, `--simular` (el de fábrica), `--sin-git`, `--ayuda`.

### `instalar.ts` — instalar el servicio de una app

```bash
deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/instalar.ts \
  --simular --app <prefijo> --puerto <puerto>
```

Qué hace:

- Genera la unidad de plantilla `muestralo-api@.service` (una instancia por app: `%i` es el prefijo) de forma
  **determinista**: la plantilla va **quemada** en el script, así que las mismas opciones producen el mismo fichero,
  byte a byte.
- **Por defecto simula**: imprime el plan y la unidad que se generaría, y no toca nada.
- Con `--instalar` (hace falta root) escribe la unidad, crea el usuario del servicio si no existe, recarga systemd y
  **habilita** la instancia. **No arranca** el servicio: eso lo decide el orquestador.

Opciones: `--app`, `--base`, `--app-dir`, `--puerto`, `--usuario`, `--simular`, `--instalar`, `--ayuda`.

> **Por qué «un proceso, una app»**: el registro de seguridad de DER es global por proceso: si dos APIs vivieran en el
> mismo proceso, la segunda heredaría las puertas de la primera y sus sesiones no se reconocerían. Por eso cada app
> tiene su unidad (y su instancia `muestralo-api@<prefijo>.service`).

### Comprobar que vive

```bash
curl -s http://127.0.0.1:<puerto>/api/salud        | head -c 400
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<puerto>/api/salud/listo   # 200 = listo
systemctl status 'muestralo-api@<prefijo>.service'
journalctl -u 'muestralo-api@<prefijo>.service' -f
```

### Los secretos

Van en el entorno del servicio (`root/secrets.env` de la app, que la unidad carga con `EnvironmentFile=-`) o en
`root/secrets.json`. **Nunca** en el repo ni en la unidad.

## Los dos modos y los códigos

| Modo                        | Qué hace                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| `--simular` (el de fábrica) | Imprime el plan (y, en el instalador, la unidad que se generaría) y **no toca nada**.      |
| Sin `--simular`             | El `create-app` crea la app; el `instalar` instala y habilita la unidad (hace falta root). |

Códigos de salida de los dos: **0** correcto · **1** error · **2** datos inválidos.

## Los pins van quemados

Los pins (el kit ISWC, la base del backend, las bases de los dos fronts y los transversales) están **quemados dentro de
`create-app.ts`**: un SHA de 40 hex, nunca una rama, nunca `main`, nunca `latest`.

Así una actualización de este repo **no** cambia los repos ya generados: cada app conserva sus bytes. Para subir un pin:
se cambia la constante del script, se publica el commit nuevo y se generan las apps nuevas.

## La idempotencia

El `create-app` no rompe lo que ya existe: si el contenedor de la app ya está, avisa y sale con código 0 sin tocar nada.
