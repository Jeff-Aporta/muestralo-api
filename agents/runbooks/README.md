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
| [admin-muestralo-api.md](admin-muestralo-api.md)         | El turno del administrador de una app: la salud, la bandeja de errores (que se llena sola y no invoca a nadie), las dos formas de consultarla, qué hacer con cada tipo de error, el handoff y qué hacer cuando no hay nada.      | [agents/scripts/verify-errors.ts](../scripts/verify-errors.ts) |
| [base-private-app-api.md](base-private-app-api.md)       | Crear la API privada de una app (`muestralo-<prefijo>-api`) sobre esta base: archivo de app, extensión, `root/`, salud y despliegue que no se cae.                                                                               | [scripts/base-api-private-app/](scripts/base-api-private-app/)  |
| [der-tools.md](der-tools.md)               | Leer, crear o modificar datos de una app por los controllers de DER (`get`, `insert`, `update`), con la política y el alcance de cada canal.                                                                                     | [agents/scripts/der-tool.ts](../scripts/der-tool.ts)     |
| [consult-order.md](consult-order.md)               | Consultar un pedido o los de un cliente (solo lectura).                                                                                                                                                                          | [agents/scripts/der-tool.ts](../scripts/der-tool.ts)     |
| [create-order.md](create-order.md)                       | Crear un pedido tras la confirmación del cliente.                                                                                                                                                                                | [agents/scripts/der-tool.ts](../scripts/der-tool.ts)     |
| [modify-appointment.md](modify-appointment.md)                   | Modificar la solicitud o el horario de una cita existente.                                                                                                                                                                       | [agents/scripts/der-tool.ts](../scripts/der-tool.ts)     |
| [webhook-whatsapp.md](webhook-whatsapp.md) | Dejar vivo el webhook de WhatsApp: averiguar la URL que Meta tiene registrada, comprobarla, registrarla y vigilar que no muera en silencio (túnel rápido, DoH y vigía de 5 min). | [agents/scripts/messaging/whatsapp/infra/vigia-webhook.sh](../scripts/messaging/whatsapp/infra/vigia-webhook.sh) |
| [app-root-for-the-bot.md](app-root-for-the-bot.md) | Montar y refrescar la raíz de una app en el bot de WhatsApp: catálogo, vectores, tabla de raíces y prueba de humo.                                                                                                               | —                                                               |
| [anchor-bots-to-agents.md](anchor-bots-to-agents.md)       | Anclar los bots de WhatsApp y Telegram a `agents/scripts/messaging/` y desplegarlos: el estado previo de las unidades, los drop-ins (con su `.bak`), la verificación y **cómo volver atrás**. | —                                                               |
| [repos-up-to-date.md](repos-up-to-date.md)                       | Poner al día los repos de la app (la base y luego la app) con el script `repos-al-dia.mjs`: fetch, `pull --rebase --autostash` y push, sin tocar un working tree con cambios sin commitear y sin resolver conflictos a lo bruto. | `dsh-agentes/herramientas/repos-al-dia.mjs`                     |
| [perfil-negocio-del-crm.md](perfil-negocio-del-crm.md)   | El perfil del negocio de un numero de WhatsApp: las dos rutas que el CRM usa contra el bot (`GET`/`POST /perfil-negocio`), el contrato, los errores (400 del usuario, 502 de Meta) y como se comprueba con un doble local de la Graph API. | `agents/scripts/messaging/whatsapp/tests/gateway/business-profile.test.ts` |
