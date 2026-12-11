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
| [`scripts/`](scripts/) | Las **herramientas** que los agentes ejecutan: escaneos, verificadores, pins, los **scripts CDN de Deno** (el create-app y la instalación) y los **bots de mensajería** ([`agents/scripts/mensajeria/`](agents/scripts/mensajeria/): los intermediarios de WhatsApp y Telegram). |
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

## Los bots de mensajería

Los bots de **WhatsApp** y **Telegram** son **agentes** (razonan y muestran su razonamiento; no hay plantillas) y
**están anclados a este repo**:

| Documento | Qué es |
|---|---|
| [`agents/specs/bots-anclados-a-agents.md`](agents/specs/bots-anclados-a-agents.md) | El QUÉ: qué son, dónde vive la personalidad, qué son los intermediarios y qué NO está en el repo. |
| [`agents/runbooks/anclar-bots-a-agents.md`](agents/runbooks/anclar-bots-a-agents.md) | El CÓMO: el estado previo de las unidades, los drop-ins, la verificación y cómo volver atrás. |
| [`agents/scripts/mensajeria/`](agents/scripts/mensajeria/) | El código: los intermediarios de cada canal (el webhook de Meta, el envío por Graph API, el bus, la voz, los enlaces de pago). |
| [`agents/assistant-cli/`](assistant-cli/) | La personalidad: lo común (`assistant.md`) y lo de cada canal (`assistant-wpp.md`, `assistant-tg.md`). El código **la lee**: cambiarla es editar un `.md`. |

## La autonomía

| Documento | Qué es |
|---|---|
| [`agents/specs/autonomia.md`](agents/specs/autonomia.md) | Qué capacidades de esta base tiene que poder hacer un **script** sin nadie, y cuál ya lo hace. |
| [`agents/scripts/verificar-autonomia.ts`](agents/scripts/verificar-autonomia.ts) | El verificador (Deno, **sin red**): una línea por capacidad y un JSON. |

## Los comandos

```bash
deno task check      # tipos (la base)
deno task test       # pruebas (la base)
deno task lint
deno task pin:der    # cada ambito (la base y cada bot) declara UN SHA de DER
deno task check:mensajeria  # tipos de los bots (con su propio deno.json)
deno task test:mensajeria   # pruebas de los bots
deno task test:all   # todo lo anterior
```
