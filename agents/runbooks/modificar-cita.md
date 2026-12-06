---
name: modificar-cita
description: "Modificar la solicitud o el horario de una cita existente por los controllers de DER, con las herramientas get y update."
disparadores:
  - "cambiar la hora de mi cita"
  - "modificar la cita"
  - "cambiar la solicitud de la cita"
  - "reprogramar"
perfil: dsh-agente-cola
---

# RUNBOOK: modificar una cita (solicitud u horario)

> Verbos `get` y `update` de [herramientas-der](herramientas-der.md). Es una **escritura sobre un registro que ya
> existe**: se modifica la cita, no se crea otra.

## Rutas

| Qué            | Dónde                                                                |
| -------------- | -------------------------------------------------------------------- |
| La herramienta | [`agents/scripts/herramienta-der.ts`](../scripts/herramienta-der.ts) |
| La entidad     | `app.cita` (campos: `GET /api/catalogo/tablas`)                      |

## Pasos

1. **Localice la cita** (y confirme que es del cliente de la sesión):
   ```sh
   deno run -A agents/scripts/herramienta-der.ts --app-dir <app> --canal wpp --cliente <id-de-la-sesión> get '{"sistema":"app","entidad":"cita","pks":{"icita":7}}'
   ```
2. **Repita al cliente** qué cambia («de las 10:00 a las 15:30») y pida confirmación.
3. **Modifique solo lo pedido**: el horario, la solicitud, o ambos.
   ```sh
   deno run -A agents/scripts/herramienta-der.ts --app-dir <app> --canal wpp --cliente <id-de-la-sesión> update '{"sistema":"app","entidad":"cita","pks":{"icita":7},"cambios":{"horario":"15:30"}}'
   ```
4. **Verifique:** `"ok": true` y la fila devuelta trae el valor nuevo **y conserva el resto** (solo cambia lo que va en
   `cambios`).
5. Confirme al cliente con **los valores de la fila devuelta**, no con los que usted esperaba.

## Reglas por canal

| Canal | Alcance                                                                                                                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wpp` | Solo las citas del cliente de la sesión; solo `solicitud` y `horario`. Un horario fuera de la agenda de la app se rechaza y se ofrecen los disponibles (los lee de la agenda, no los inventa). |
| `tg`  | Cualquier cita, para administración.                                                                                                                                                           |

## Si falla

`No existe el registro…`: la cita no existe o el código está mal; vuelva al paso 1. Si el cliente pide **cancelar**, no
es este runbook: el asistente de WhatsApp no cancela, lo pasa a una persona.
