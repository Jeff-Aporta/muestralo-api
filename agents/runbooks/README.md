---
title: Los runbooks (el CÓMO)
description: "Los procedimientos repetibles de este repo, uno por archivo, con su disparador y su script."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, runbooks]
aliases: [runbooks]
---

# Los runbooks (el CÓMO)

Los **runbooks** describen el CÓMO: los encargos repetibles ya resueltos, con pasos numerados, verificación por paso y
qué hacer si falla.

Los procedimientos de esta base son «a prueba de modelo»: un comando por acción, verificación explícita, qué hacer si
falla, rutas por equipo e informe con formato fijo.

> El estándar completo: `dsh-agentes/agents/ESTANDAR-AGENTES.md` (§3: qué va en cada carpeta).

## Los runbooks de esta API

| Runbook                                                  | Cuándo usarlo                                                                                                                                                                                                                    | Scripts                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [admin-muestralo-api.md](admin-muestralo-api.md)         | El turno del administrador de una app: la salud, la bandeja de errores (que se llena sola y no invoca a nadie), las dos formas de consultarla, qué hacer con cada tipo de error, el handoff y qué hacer cuando no hay nada.      | [agents/scripts/verificar-errores.ts](../scripts/verificar-errores.ts) |
| [base-api-privada-app.md](base-api-privada-app.md)       | Crear la API privada de una app (`muestralo-<prefijo>-api`) sobre esta base: archivo de app, extensión, `root/`, salud y despliegue que no se cae.                                                                               | [scripts/base-api-privada-app/](scripts/base-api-privada-app/)  |
| [herramientas-der.md](herramientas-der.md)               | Leer, crear o modificar datos de una app por los controllers de DER (`get`, `insert`, `update`), con la política y el alcance de cada canal.                                                                                     | [agents/scripts/herramienta-der.ts](../scripts/herramienta-der.ts)     |
| [consultar-pedido.md](consultar-pedido.md)               | Consultar un pedido o los de un cliente (solo lectura).                                                                                                                                                                          | [agents/scripts/herramienta-der.ts](../scripts/herramienta-der.ts)     |
| [crear-pedido.md](crear-pedido.md)                       | Crear un pedido tras la confirmación del cliente.                                                                                                                                                                                | [agents/scripts/herramienta-der.ts](../scripts/herramienta-der.ts)     |
| [modificar-cita.md](modificar-cita.md)                   | Modificar la solicitud o el horario de una cita existente.                                                                                                                                                                       | [agents/scripts/herramienta-der.ts](../scripts/herramienta-der.ts)     |
| [raiz-de-app-para-el-bot.md](raiz-de-app-para-el-bot.md) | Montar y refrescar la raíz de una app en el bot de WhatsApp: catálogo, vectores, tabla de raíces y prueba de humo.                                                                                                               | —                                                               |
| [anclar-bots-a-agents.md](anclar-bots-a-agents.md)       | Anclar los bots de WhatsApp y Telegram a `agents/scripts/mensajeria/` y desplegarlos: el estado previo de las unidades, los drop-ins (con su `.bak`), la verificación y **cómo volver atrás**. | —                                                               |
| [repos-al-dia.md](repos-al-dia.md)                       | Poner al día los repos de la app (la base y luego la app) con el script `repos-al-dia.mjs`: fetch, `pull --rebase --autostash` y push, sin tocar un working tree con cambios sin commitear y sin resolver conflictos a lo bruto. | `dsh-agentes/herramientas/repos-al-dia.mjs`                     |
