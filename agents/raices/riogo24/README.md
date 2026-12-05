---
title: "Raíz de Rio Go 24 — la carpeta que monta el bot de WhatsApp"
description: "Qué es la raíz de Rio Go 24, qué ficheros la forman y cómo el bot de WhatsApp la monta en solo lectura para contextualizar al agente."
---

# Raíz de Rio Go 24 — la carpeta que monta el bot de WhatsApp

La **raíz** de una app es la carpeta donde su agente se contextualiza: sus reglas de conversación, sus datos y las
herramientas que le dejan consultar precios y productos. Esta es la de **Rio Go 24 S.A.S.** (restaurante de comida
rápida de Armenia, Quindío).

Vive en la **API** (`muestralo-api`), en `agents/raices/riogo24/`: no es un repo aparte. El bot de WhatsApp la
monta en **solo lectura** y arranca el agente dentro de ella.

## Qué hay aquí

| Ruta | Qué es |
|---|---|
| `AGENTS.md` | la guía del agente: personalidad, reglas de seguridad, runbooks y el formato de la marca de cotización |
| `datos/catalogo.sqlite` | el catálogo del menú (copia local, la deja `herramientas/exportar.mjs` desde la API de la app) |
| `datos/catalogo-vectores.json` | los vectores del catálogo para el emparejamiento **por significado** (se regeneran solos; NO se versiona) |
| `herramientas/` | las herramientas deterministas: `buscar`, `cotizar`, `turno` (el runbook hecho script), `exportar`, `calentar` y el controlador DER `catalogo` |
| `pruebas/` | las pruebas de las herramientas |

## El catálogo se lee con un controlador DER de solo lectura

El catálogo **no** se lee con `node:sqlite` a mano: se declara como entidad y se lee con el **controlador de DER**
(`herramientas/catalogo.mjs`):

- `productos` y `categorias` son entidades de DER (`defineEntity`), con su relación `productos.categoria` →
  `categorias.icategoria`.
- La base se abre en **solo lectura** (`readOnly: true`) con el adaptador de DER (`nodeSqliteAdapter`), así que la raíz
  nunca escribe en el catálogo.
- Las filas salen como POJOs y la relación `cat` viene ya resuelta.

DER se consume **por CDN con el SHA fijo**, igual que el resto de la familia: el pin vive en el `deno.json` de la
raíz y en el del repo, y el gate `deno task pin:der` verifica que **los dos sean el mismo SHA** de 40 hex.

El camino de **escritura** (`herramientas/exportar.mjs`, que deja la copia del catálogo que trae la API) sí crea la
base con `node:sqlite`: es una copia del catálogo de la API, no el esquema de la app, y DER no lo siembra.

## Cómo se ejecuta

El runtime es **Deno** (como el resto de la familia: DER, la API y el bot son Deno). Desde la raíz:

```bash
deno run -A herramientas/turno.mjs --mensaje "2 hamburguesa doble; 1 coca cola 400"
deno run -A herramientas/buscar.mjs --categorias
deno run -A herramientas/cotizar.mjs "2 #100000628; 1 #122100001"
deno task test          # las pruebas de las herramientas
```

Desde la raíz del repo, las mismas herramientas están en tareas: `deno task turno`, `deno task buscar`,
`deno task cotizar`, `deno task exportar`, `deno task calentar`.

## Contrato con el bot de WhatsApp

El bot (`muestralo-wpp`) corre las herramientas de esta raíz **desde esta carpeta** y lee su **JSON de salida**.
Ese contrato **no cambia**:

- `herramientas/turno.mjs` → `{ accion, cotizacion: { lineas, no_existen, dudosas, total, total_texto, marca },
  estado: { lista, dudosas }, necesita_cantidades }`
- `herramientas/cotizar.mjs` → `{ lineas, no_existen, dudosas, total, total_texto, completo, marca, nota }`

El bot llama a la raíz porque la app tiene raíz (`WA_RAICES`); si esta carpeta tiene `deno.json`, el bot corre sus
herramientas con Deno (`deno run -A`), y si no, con Node (`node`).

## Cómo se monta en el bot

El bot (`muestralo-wpp`) es el único que sabe qué raíces hay: su instalador copia esta carpeta en solo lectura y
deja su tabla.

```bash
# 1) el repo de la API, en /opt (el bot lo clona; es PRIVADO: necesita la llave de despliegue)
git clone https://github.com/Jeff-Aporta/muestralo-api /opt/muestralo-api

# 2) el instalador del bot: copia la raíz en solo lectura y deja su tabla
cd /opt/muestralo-wpp && RAICES="riogo24=/opt/muestralo-api/agents/raices/riogo24" bash infra/instalar-dsh-publico.sh
```

El instalador deja la raíz en `/var/lib/wa-dsh/raices/riogo24` (de `root`, legible por el usuario `wa-dsh`), escribe su
tabla en `/var/lib/whatsapp-bot/raices.json` y **precalienta los vectores del catálogo** (el emparejamiento por
significado), para que el primer mensaje de un cliente no espere al embebedor.

El procedimiento completo (con verificación por paso y qué hacer si falla) está en
[`agents/runbooks/raiz-de-app-para-el-bot.md`](../../runbooks/raiz-de-app-para-el-bot.md), y el contrato en
[`agents/specs/raiz-de-app.md`](../../specs/raiz-de-app.md).
