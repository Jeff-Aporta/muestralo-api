---
title: AGENTS.md — Los bots de mensajería (subproyecto)
description: "Los bots de mensajeria son un subproyecto: su estructura y sus rutas relativas no se tocan."
tags: [muestralo-api, agents, bots]
aliases: [AGENTS mensajeria, bots]
---

# AGENTS.md — Los bots de mensajería (subproyecto)

> **ESTA CARPETA ES UN SUBPROYECTO**: `agents/scripts/mensajeria/` es el código de los bots de WhatsApp y Telegram,
> con su **propia estructura** (su `deno.json`, su `deno.lock`, su `src/`, sus `tests/`, sus `scripts/`, su `config/`,
> su `vendor/`) y sus **rutas relativas** (por ejemplo, `scripts/enviar.ts` es el emisor **de este bot**, no el de la
> base).
>
> **NO se reescriben sus enlaces**: la herramienta que indexa `agents/` (`migrar-agents.mjs`) respeta este fichero y no
> toca lo que hay dentro. Sus rutas son relativas al bot, y sus tareas (`deno task …`) son las suyas.
>
> Lo que hay dentro:
>
> - [`whatsapp/`](whatsapp/) — el bot de WhatsApp (el gateway multi-número de la Cloud API de Meta).
> - [`telegram/`](telegram/) — el bot de Telegram (notificaciones y administración).
> - [`PINES.json`](PINES.json) — el pin de DER de cada bot (declarado: el gate lo comprueba).
>
> La **personalidad** de los bots no está aquí: está en [`../../assistant-cli/`](../../assistant-cli/) (lo común y lo
> de cada canal), y el bot la **lee**. El QUÉ del anclaje está en
> [`../../specs/bots-anclados-a-agents.md`](../../specs/bots-anclados-a-agents.md) y el CÓMO en
> [`../../runbooks/anclar-bots-a-agents.md`](../../runbooks/anclar-bots-a-agents.md).
