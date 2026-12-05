---
title: "agents/ — el material de los agentes"
description: "Qué hay en agents/: las specs (el QUÉ), los runbooks (el CÓMO), los scripts de los agentes y los perfiles de asistente."
---

# agents/ — el material de los agentes

> Todo lo que un agente necesita para **administrar esta API** y para **atender lo que llega por WhatsApp** vive aquí.
> El resto del repo es el producto: la base de la API (`src/`), sus pruebas (`tests/`) y su documentación
> (`docs/`, servida con el visor del kit ISWC).
>
> El **contrato de los administradores** de esta app está en
> [`OBJETIVO-COMUN-ADMINS.md`](OBJETIVO-COMUN-ADMINS.md): el objetivo común que lee todo agente (dejar el sistema
> autónomo, no que dependa de los agentes).

## Qué hay aquí

| Carpeta | Qué es |
|---|---|
| [`specs/`](specs/) | El **QUÉ**: el comportamiento observable, los contratos y los criterios de aceptación. |
| [`runbooks/`](runbooks/) | El **CÓMO**: los encargos repetibles ya resueltos, con pasos numerados, verificación por paso y qué hacer si falla. |
| [`scripts/`](scripts/) | Las **herramientas** que los agentes ejecutan: escaneos, verificadores, pins y los **scripts CDN de Deno** (el create-app y la instalación). |
| [`skills/`](skills/) | Las **skills**: lo que un agente carga antes de actuar (modelo mental, reglas, pasos y qué hacer si falla). |
| [`assistant-cli/`](assistant-cli/) | Los **perfiles de asistente**: la personalidad común, las reglas de cada canal y el patrón del perfil de una app. |

## La raíz de una app

La **raíz** de una app es la carpeta que el bot de WhatsApp monta en solo lectura para que el agente de esa app sepa
quién es, qué vende y cómo se le pregunta (su perfil de asistente, sus datos y sus herramientas).

**En esta base no hay ninguna raíz**: la raíz es de **una** app y vive en el repo de la API privada de esa app (su
`root/`). Aquí quedan solo el **contrato** y los **procedimientos**:

| Documento | Qué es |
|---|---|
| [`agents/specs/raiz-de-app.md`](agents/specs/raiz-de-app.md) | El contrato: qué ficheros forman una raíz, qué JSON espera el bot, cómo declara su runtime. |
| [`agents/runbooks/raiz-de-app-para-el-bot.md`](agents/runbooks/raiz-de-app-para-el-bot.md) | Montar, refrescar y desplegar la raíz en el bot. |
| [`agents/runbooks/catalogo-de-la-raiz.md`](agents/runbooks/catalogo-de-la-raiz.md) | El catálogo de la raíz: exportarlo, calentar los vectores, buscar y cotizar. |
| [`agents/runbooks/admin-muestralo-api.md`](agents/runbooks/admin-muestralo-api.md) | El turno del admin de una app: salud, bandeja de errores, handoff y dormir. |
| [`agents/assistant-cli/assistant-app.md`](assistant-cli/assistant-app.md) | El patrón del **perfil de asistente** de una app. |

## La autonomía

| Documento | Qué es |
|---|---|
| [`agents/specs/autonomia.md`](agents/specs/autonomia.md) | Qué capacidades de esta base tiene que poder hacer un **script** sin nadie, y cuál ya lo hace. |
| [`agents/scripts/verificar-autonomia.mjs`](agents/scripts/verificar-autonomia.mjs) | El verificador (Deno, **sin red**): una línea por capacidad y un JSON. |

## Los comandos

```bash
deno task check      # tipos (la base)
deno task test       # pruebas (la base)
deno task lint
deno task pin:der    # el SHA de DER es el MISMO en todos los deno.json del repo
deno task test:all   # todo lo anterior
```
