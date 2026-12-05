---
name: raiz-de-app
description: "Que es la raiz de una app (la carpeta que el bot monta para el agente de WhatsApp), que ficheros la forman, como declara su runtime, que salida JSON espera el bot y donde vive."
disparadores:
  - "la raiz de una app"
  - "que es la raiz"
  - "el bot monta la raiz"
  - "WA_RAICES"
  - "raices.json"
  - "el runtime de la raiz"
  - "la marca de cotizacion"
---

# SPEC: la raíz de una app (la carpeta que monta el bot)

## 1. Qué es

La **raíz de una app** es la carpeta donde su agente se contextualiza: sus reglas de conversación, sus datos y las
herramientas que le dejan consultar precios y productos. El bot de WhatsApp (`muestralo-wpp`) la monta **en solo
lectura** y arranca el agente **dentro** de ella.

Vive en **este repo**, en `agents/raices/<slug>/`. No es un repo aparte: es una unidad más de la API, con su
propio `AGENTS.md`, sus herramientas y sus datos.

| Slug | App | Raíz |
|---|---|---|
| `riogo24` | Rio Go 24 S.A.S. (Armenia, Quindío) | `agents/raices/riogo24/` |

## 2. Los ficheros que la forman (contrato con el bot)

El bot no busca por nombre: **exige esta forma**.

| Ruta | Qué es | ¿La usa el bot? |
|---|---|---|
| `AGENTS.md` | La guía del agente (personalidad, reglas, runbooks, formato de la marca). | Sí: si no está, el bot **ignora la raíz**. |
| `herramientas/` | Las herramientas deterministas (`buscar`, `cotizar`, `turno`, …). | Sí: las corre con el runtime de la raíz. |
| `datos/` | Los datos de la app (el catálogo copiado de la API). | Sí: las herramientas los leen. |
| `deno.json` | Declara el **runtime** y el import map (DER por CDN con SHA fijo). | Sí: decide cómo se corren las herramientas. |
| `pruebas/` | Las pruebas de las herramientas. | No (es material de agentes). |

## 3. El runtime lo declara la raíz

- Si la raíz tiene `deno.json`: sus herramientas son de **Deno** (`deno run -A`) y consumen **DER por CDN con SHA
  fijo**. Es el caso de `riogo24`.
- Si no lo tiene: son de **Node** (`node`). Es el caso viejo (la raíz que vivía en el CRM).

El bot solo ejecuta y lee el JSON: **no decide** el runtime, no reescribe argumentos y no arregla salidas.

## 4. La salida JSON (no cambia)

- `herramientas/turno.mjs` → `{ accion, cotizacion: { lineas, no_existen, dudosas, total, total_texto, marca },
  estado: { lista, dudosas }, necesita_cantidades }`
- `herramientas/cotizar.mjs` → `{ lineas, no_existen, dudosas, total, total_texto, completo, marca, nota }`

Los nombres de las claves, su orden y su tipo son **contrato**: el bot los lee tal cual.

## 5. La marca de cotización

La última línea de la respuesta del agente: `[[cotizacion: 2 #100000628; 1 #122100001]]`. Solo códigos y
cantidades de las líneas confirmadas de la última ejecución de `cotizar.mjs`. El bot la quita del mensaje (el
cliente no la ve) y la guarda por conversación. **El total nunca sale del modelo**: lo recalcula el bot con
`cotizar.mjs`.

## 6. Las reglas que no se rompen

1. **El catálogo se abre en solo lectura.** La raíz no escribe en la base: la copia la deja `exportar.mjs` desde la
   API de la app.
2. **El pin de DER es el mismo en todo el repo.** Cada raíz lleva su `deno.json` (es una unidad autónoma y el bot
   la monta sola), así que el SHA aparece en más de un fichero: el gate `deno task pin:der` verifica que **todos**
   declaren el mismo SHA de 40 hex. Nunca `@main`, nunca una etiqueta.
3. **Los datos de la raíz son de la app**, no de la base: precios, catálogo, textos. La base (`src/`) no los
   mentiona.
4. **El bot no hereda nada del repo**: la raíz se monta sola. Lo que la raíz necesita va dentro de ella.
5. **El vector de significado (`datos/catalogo-vectores.json`) no se versiona**: lo calcula el embebedor y se
   recalcula solo.

## 7. Dónde se declara cada raíz

- En el bot: la tabla `WA_RAICES` (JSON `{ "<slug>": "<ruta>" }`) y la copia de solo lectura en
  `/var/lib/wa-dsh/raices/<slug>`.
- En la API: la carpeta `agents/raices/<slug>/` de este repo.

El procedimiento de montaje, refresco y despliegue está en
[`agents/runbooks/raiz-de-app-para-el-bot.md`](../runbooks/raiz-de-app-para-el-bot.md).
