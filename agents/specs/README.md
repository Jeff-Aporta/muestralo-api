---
title: Las specs (el QUÉ)
description: "Las especificaciones de la base muestralo-api: qué hace, qué garantiza y qué contrato cumple."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, specs]
aliases: [specs]
---

# Las specs (el QUÉ)

Las **specs** describen el QUÉ: el comportamiento observable, los contratos y los criterios de aceptación. Sobreviven a los refactors.

> El estándar completo: `dsh-agentes/agents/ESTANDAR-AGENTES.md` (§3: qué va en cada carpeta).

## Las specs de esta API

| Documento | Para qué sirve |
|---|---|
| [extension.md](extension.md) | El módulo `extension.ts` de la app exporta un objeto (`export const extension` o `export default`): |
| [autonomy.md](autonomy.md) | Las capacidades de esta base que un **script** tiene que poder hacer solo (la salud, la bandeja de errores, los runbooks con script y ninguna tarea periódica que dependa de un agente) y cuál de ellas ya lo hace. |
| [limits.md](limits.md) | La base se armó con lo **genérico** que había en el API de CRM (`api-crm`), no con el API entero. |
| [root.md](root.md) | La API de una app (su repo privado `muestralo-<prefijo>-api`) tiene esta forma: |
| [worker.md](worker.md) | Las dos son **públicas** (un watchdog no tiene usuario) y **no dicen nada del negocio**: ni nombres de clientes, ni cifras, ni secretos. |
| [app-root.md](app-root.md) | La raíz de una app: qué ficheros la forman, cómo declara su runtime y qué salida JSON espera el bot. |
| [bots-anchored-to-agents.md](bots-anchored-to-agents.md) | Los bots de mensajería (WhatsApp y Telegram) anclados a `agents/`: qué son, dónde vive la personalidad, qué son los intermediarios, qué NO está en el repo y qué garantiza el anclaje. |
| [meta-doble.md](meta-doble.md) | El doble de la Graph API de Meta: valida el cuerpo del mensaje como lo haría Meta (obligatorios, tipos, largos y pesos) y devuelve sus errores reales (131009, 131047, 131026, 131053…). Lo usan el bot y el CRM; con la tabla de casos completa. |
| [traductor-mensaje.md](traductor-mensaje.md) | El traductor del bot de WhatsApp: el único módulo que conoce la forma de Meta; traduce lo que llega al mensaje de DER y lo que sale a los cuerpos de Meta; qué cabe en el canal se decide con `ajustarA`; la hora y el estado son los de Meta. |
