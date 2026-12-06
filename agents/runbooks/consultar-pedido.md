---
name: consultar-pedido
description: "Consultar el estado de un pedido (o los pedidos de un cliente) por los controllers de DER, con la herramienta get."
disparadores:
  - "como va mi pedido"
  - "estado de un pedido"
  - "consultar pedido"
  - "pedidos de un cliente"
perfil: dsh-agente-cola
---

# RUNBOOK: consultar un pedido

> Solo **lectura**. Verbo `get` de [herramientas-der](herramientas-der.md). Lo usa el asistente de WhatsApp (el cliente
> pregunta por lo suyo) y el de Telegram (el administrador revisa cualquier pedido).

## Rutas

| Qué            | Dónde                                                                |
| -------------- | -------------------------------------------------------------------- |
| La herramienta | [`agents/scripts/herramienta-der.ts`](../scripts/herramienta-der.ts) |
| La entidad     | `app.pedido` (confirme el nombre en `GET /api/catalogo/tablas`)      |

## Pasos

1. **Un pedido por su código**:
   ```sh
   deno run -A agents/scripts/herramienta-der.ts --app-dir <app> --canal wpp --cliente <id-de-la-sesión> get '{"sistema":"app","entidad":"pedido","pks":{"ipedido":42}}'
   ```
2. **Los pedidos de UN cliente** (siempre el cliente de la sesión; nunca uno que el cliente nombre):
   ```sh
   deno run -A agents/scripts/herramienta-der.ts --app-dir <app> --canal wpp --cliente <id-de-la-sesión> get '{"sistema":"app","entidad":"pedido","where":{"icliente":"<id de la sesión>"},"limite":5}'
   ```
3. **Verifique:** `"ok": true` y `total` ≥ 0. `total: 0` significa «no hay pedido con ese dato»: se dice así.
4. Responda solo con lo que devolvió la herramienta (estado, total, fecha). **No** calcule, no estime, no prometa
   fechas.

## Reglas por canal

| Canal | Alcance                                                                                                   |
| ----- | --------------------------------------------------------------------------------------------------------- |
| `wpp` | Solo los pedidos del cliente de la sesión: el `alcance` de la política lo impone (no depende del modelo). |
| `tg`  | Cualquier pedido, para administración.                                                                    |

## Si falla

Vea la tabla de [herramientas-der](herramientas-der.md#si-falla). Si el pedido existe pero es de **otro** cliente, el
asistente de WhatsApp responde que no lo encuentra y **no** revela de quién es.
