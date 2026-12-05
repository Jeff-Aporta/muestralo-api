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

La raíz es de **una** app y lo dice: su carpeta se llama con el **slug de la app** (el mismo `iapp` que usa la API
privada de esa app). La base **no** trae ninguna raíz: no hay apps en esta base, solo el contrato y el procedimiento.

| Slug | Qué es | Dónde vive |
|---|---|---|
| `<iapp>` | La raíz de **una** app: su perfil de asistente, sus datos y sus herramientas. | En el repo de la API privada de esa app (su `root/`, ver [`root.md`](root.md)), no en la base. |

## 2. Los ficheros que la forman (contrato con el bot)

El bot no busca por nombre: **exige esta forma**.

| Ruta | Qué es | ¿La usa el bot? |
|---|---|---|
| `AGENTS.md` | El **perfil de asistente** de la app (personalidad, reglas, runbooks, formato de la marca). | Sí: si no está, el bot **ignora la raíz**. |
| `herramientas/` | Las herramientas deterministas de la app (`buscar`, `cotizar`, `turno`, …), **siempre en TypeScript**. | Sí: las corre con el runtime de la raíz. |
| `datos/` | Los datos de la app (el catálogo copiado de la API). | Sí: las herramientas los leen. |
| `deno.json` | Declara el **runtime** y el import map (DER por CDN con SHA fijo). | Sí: decide cómo se corren las herramientas. |
| `pruebas/` | Las pruebas de las herramientas. | No (es material de agentes). |

## 3. El runtime lo declara la raíz

- Si la raíz tiene `deno.json`: sus herramientas son de **Deno** (`deno run -A`) y consumen **DER por CDN con SHA
  fijo**.
- Si no lo tiene: son de **Node** (`node`).

El bot solo ejecuta y lee el JSON: **no decide** el runtime, no reescribe argumentos y no arregla salidas.

## 4. La salida JSON (no cambia)

- la herramienta de turno → `{ accion, cotizacion: { lineas, no_existen, dudosas, total, total_texto, marca },
  estado: { lista, dudosas }, necesita_cantidades }`
- la herramienta de cotización → `{ lineas, no_existen, dudosas, total, total_texto, completo, marca, nota }`

Los nombres de las claves, su orden y su tipo son **contrato**: el bot los lee tal cual.

## 5. La marca de cotización

La última línea de la respuesta del agente: `[[cotizacion: 2 #100000628; 1 #122100001]]`. Solo códigos y
cantidades de las líneas confirmadas de la última cotización. El bot la quita del mensaje (el cliente no la ve) y la
guarda por conversación. **El total nunca sale del modelo**: lo recalcula el bot con la herramienta de cotización.

## 6. Las reglas que no se rompen

1. **El catálogo se abre en solo lectura.** La raíz no escribe en la base: la copia la deja la herramienta de
   exportación desde la API de la app.
2. **El pin de DER es el mismo en todo el repo.** Cada raíz lleva su `deno.json` (es una unidad autónoma y el bot
   la monta sola), así que el SHA aparece en más de un fichero: el gate `deno task pin:der` verifica que **todos**
   declaren el mismo SHA de 40 hex. Nunca `@main`, nunca una etiqueta.
3. **Los datos de la raíz son de la app**, no de la base: precios, catálogo, textos. La base (`src/`) no los
   mentiona.
4. **El bot no hereda nada del repo**: la raíz se monta sola. Lo que la raíz necesita va dentro de ella.
5. **El vector de significado (`datos/catalogo-vectores.json`) no se versiona**: lo calcula el embebedor y se
   recalcula solo.
6. **Las herramientas son TypeScript y son controllers de DER.** En `agents/` **no hay código suelto**: una
   herramienta se apoya en los controllers del servidor (el punto de acceso único es `src/index.ts`) o es un
   **runbook** (un procedimiento repetible). Nunca un `.mjs` suelto, nunca una lectura de la base por su cuenta.
7. **En la base no hay ninguna raíz concreta.** Cada app monta la suya; la base guarda el contrato y el
   procedimiento, no los datos ni las herramientas de ninguna app.

## 7. Dónde se declara cada raíz

- En el bot: la tabla `WA_RAICES` (JSON `{ "<slug>": "<ruta>" }`) y la copia de solo lectura en
  `/var/lib/wa-dsh/raices/<slug>`.
- En la app: su carpeta de raíz, en el repo de su API privada.

El procedimiento de montaje, refresco y despliegue está en
[`agents/runbooks/raiz-de-app-para-el-bot.md`](../runbooks/raiz-de-app-para-el-bot.md), y lo que el agente hace con el
catálogo (buscar, cotizar, exportar, calentar) está en
[`agents/runbooks/catalogo-de-la-raiz.md`](../runbooks/catalogo-de-la-raiz.md).
