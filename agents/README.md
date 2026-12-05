---
title: "agents/ — el material de los agentes y las raíces"
description: "Qué hay en agents/: las specs (el QUÉ), los runbooks (el CÓMO), los scripts de los agentes y las raíces de cada app."
---

# agents/ — el material de los agentes

> Todo lo que un agente necesita para **administrar esta API** y para **atender lo que llega por WhatsApp** vive aquí.
> El resto del repo es el producto: la base de la API (`src/`), sus pruebas (`tests/`) y su despliegue
> (`deploy/`).

## Qué hay aquí

| Carpeta | Qué es |
|---|---|
| [`specs/`](specs/) | El **QUÉ**: el comportamiento observable, los contratos y los criterios de aceptación. |
| [`runbooks/`](runbooks/) | El **CÓMO**: los encargos repetibles ya resueltos, con pasos numerados, verificación por paso y qué hacer si falla. |
| [`scripts/`](scripts/) | Las **herramientas** que los agentes ejecutan: escaneos, verificadores y pins. |
| [`raices/`](raices/) | La **raíz de cada app**: la carpeta que el bot monta en solo lectura para que el agente de WhatsApp sepa quién es, qué vende y cómo se le pregunta. |

## La raíz de una app

La raíz es lo que el bot de WhatsApp monta. Antes vivía en un repo aparte (`riogo24-raiz`, hoy `zz-vacio-riogo24-raiz`:
apartado, no borrado); ahora
es una unidad más de esta API:

| Slug | App | Carpeta |
|---|---|---|
| `riogo24` | Rio Go 24 S.A.S. (Armenia, Quindío) | [`raices/riogo24/`](raices/riogo24/) |

El contrato (qué ficheros la forman, qué JSON espera el bot, cómo declara su runtime) está en
[`agents/specs/raiz-de-app.md`](specs/raiz-de-app.md). El procedimiento para montarla y refrescarla está en
[`agents/runbooks/raiz-de-app-para-el-bot.md`](runbooks/raiz-de-app-para-el-bot.md).

## Los comandos

```bash
deno task check      # tipos (base + raíces)
deno task test       # pruebas (base + raíces)
deno task lint
deno task pin:der    # el SHA de DER es el MISMO en todos los deno.json del repo
deno task test:all   # todo lo anterior
deno task turno      # el runbook hecho script de la raíz de Rio Go 24
deno task buscar
deno task cotizar
deno task exportar   # refresca la copia del catálogo desde la API de la app
deno task calentar   # precalienta los vectores (el emparejamiento por significado)
```
