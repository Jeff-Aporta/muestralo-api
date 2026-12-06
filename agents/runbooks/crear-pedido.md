---
name: crear-pedido
description: "Crear un pedido a partir de lo que el cliente confirmó, por los controllers de DER, con la herramienta insert."
disparadores:
  - "quiero hacer un pedido"
  - "crear pedido"
  - "confirmar el pedido"
perfil: dsh-agente-cola
---

# RUNBOOK: crear un pedido

> Verbo `insert` de [herramientas-der](herramientas-der.md). Es una **escritura**: en WhatsApp solo se hace con la
> confirmación explícita del cliente y con el total que calculó el sistema.

## Rutas

| Qué            | Dónde                                                                |
| -------------- | -------------------------------------------------------------------- |
| La herramienta | [`agents/scripts/herramienta-der.ts`](../scripts/herramienta-der.ts) |
| La entidad     | `app.pedido` (campos y obligatorios: `GET /api/catalogo/tablas`)     |

## Pasos

1. **Reúna los datos** de la conversación: qué lleva, cuántos, a nombre de quién. Las **cantidades las cuenta la
   herramienta**, no el modelo; los **precios y totales salen del catálogo**, nunca de la memoria.
2. **Repita el resumen al cliente** (productos, cantidades, total) y pida confirmación. Sin un «sí» claro, no se crea.
3. **Cree el pedido**:
   ```sh
   deno run -A agents/scripts/herramienta-der.ts --app-dir <app> --canal wpp --cliente <id-de-la-sesión> insert '{"sistema":"app","entidad":"pedido","datos":{"icliente":"<id de la sesión>","total":15000}}'
   ```
4. **Verifique:** `"ok": true` y la fila devuelta trae su código (`ipedido`). Confírmelo con un
   [consultar-pedido](consultar-pedido.md) por ese código.
5. Dé al cliente **el código que devolvió el sistema**. Los enlaces de cobro y los recibos los pone el sistema, no el
   agente.

## Reglas por canal

| Canal | Alcance                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------- |
| `wpp` | Crea pedidos **a nombre del cliente de la sesión**, solo tras confirmación. Nunca para otra persona.    |
| `tg`  | Puede crearlos a mano para administración (por ejemplo, un pedido telefónico), anotando de dónde viene. |

## Si falla

Un `Los datos no son válidos.` no se «arregla» inventando el dato: se le pide al cliente lo que falta. Nunca se crea un
segundo pedido «por si el primero no quedó»: primero se consulta.
