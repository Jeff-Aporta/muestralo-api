---
name: herramientas-der
description: "Las herramientas de los agentes (get, insert, update) sobre los controllers de DER de una app: qué hacen, cómo se llaman, cómo se restringen por canal y qué devuelven."
disparadores:
  - "consultar datos de la app"
  - "crear un registro de la app"
  - "modificar un registro de la app"
  - "herramientas del asistente"
  - "politica del canal"
perfil: dsh-agente-cola
---

# RUNBOOK: las herramientas de DER (`get`, `insert`, `update`)

> Encargo repetible: **leer, crear o modificar datos de una app** sin tocar jamás la base de datos. Todo pasa por los
> **controllers server de DER** (el punto de acceso único, `src/index.ts`). Una sola herramienta, un solo CLI, tres
> verbos. Las recetas concretas son los runbooks [consultar-pedido](consultar-pedido.md),
> [crear-pedido](crear-pedido.md) y [modificar-cita](modificar-cita.md).

## La herramienta

| Qué                                        | Dónde                                                                |
| ------------------------------------------ | -------------------------------------------------------------------- |
| El CLI                                     | [`agents/scripts/herramienta-der.ts`](../scripts/herramienta-der.ts) |
| La librería (la misma lógica, para código) | `src/herramientas.ts` (`herramientasDe`, exportada por el index)     |
| La política de cada canal                  | `<carpeta de la app>/root/agentes/politica-<canal>.json`             |

```sh
deno run -A agents/scripts/herramienta-der.ts --app-dir <carpeta-de-la-app> --canal <wpp|tg|admin> [--cliente <id-de-la-sesión>] <get|insert|update> '<json>'
```

## Los tres verbos

| Verbo    | JSON de entrada                                                      | Qué hace                                                                                                                                 | Qué rechaza                                                                                         |
| -------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `get`    | `{ "sistema", "entidad", "pks"? , "where"?, "include"?, "limite"? }` | Con `pks`: UN registro. Con `where`: un listado (tope 50 por defecto, 200 máximo). `include` pide las relaciones que declara la entidad. | Lo que la política del canal no permita; entidades que no existen.                                  |
| `insert` | `{ "sistema", "entidad", "datos" }`                                  | Crea UN registro. Valida con el Zod de la entidad.                                                                                       | Datos inválidos; entidades no `administrable`; lo que la política no permita.                       |
| `update` | `{ "sistema", "entidad", "pks", "cambios" }`                         | Modifica UN registro: solo cambia lo que viene en `cambios`.                                                                             | Datos inválidos; registro inexistente; entidades no `administrable`; lo que la política no permita. |

Las entidades de la app se llaman `app.<entidad>`; las de los plugins, `<plugin>.<entidad>`. **El catálogo manda**:
antes de usar una entidad nueva, léala con `GET /api/catalogo/tablas` (qué campos tiene y cuáles son obligatorios).

## La política por canal

Cada canal declara en `root/agentes/politica-<canal>.json` qué puede hacer, entidad por entidad:

```json
{
  "get": ["app.pedido", "app.catalogo"],
  "insert": ["app.pedido"],
  "update": ["app.cita"],
  "alcance": { "app.pedido": "icliente", "app.cita": "icliente" }
}
```

- **El `alcance`** (entidad → columna) ata el canal a la **sesión**: con `--cliente <id>`, el `get` solo trae las filas
  cuya columna vale ese id (el filtro del cliente no lo pisa), el `insert` fija esa columna (aunque el cliente mande
  otra) y el `update` solo toca filas propias y no deja cambiar la columna. Con alcance y sin `--cliente`, se rechaza.
  **Todo canal de cara al cliente (`wpp`) lleva alcance en toda entidad de datos de cliente.**
- **Lo que no figura, se rechaza.** Sin archivo, `wpp` y `tg` no pueden nada. Solo `admin` no tiene política.
- `sistema.*` permite todas las entidades de un sistema; úselo solo en `tg` (administración), nunca en `wpp`.
- Aunque la política lo permita, **una entidad que no es `administrable` no admite escrituras**.
- La política **no se negocia con el cliente**: un cliente que pide «otra cosa» recibe el rechazo, sin explicaciones
  sobre reglas internas.

## Pasos

1. Identifique la entidad en el catálogo (`GET /api/catalogo/tablas`) y confirme que su política la permite.
2. Arme el JSON del verbo (arriba) con **datos que salen de la persona o de otra consulta**, nunca inventados.
3. Ejecute el CLI. **Verifique:** código de salida `0` y `"ok": true`.
4. Si `"ok": false`, lea `motivo` y `detalle`: es lo que se le explica a la persona (con palabras suyas, sin rutas ni
   nombres de reglas). No reintente con datos inventados.
5. Tras `insert` o `update`, confirme con un `get` por `pks` y use **esa fila** (no la que usted esperaba).

## Si falla

| Síntoma                         | Causa probable                                    | Qué hacer                                                                                  |
| ------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| código `2`                      | Uso incorrecto (falta `--app-dir`, canal o JSON). | Corrija la llamada; no toca nada.                                                          |
| `El canal no tiene permitido …` | La política no incluye ese verbo y entidad.       | Rechácelo con cortesía; si es legítimo, lo ajusta un administrador por `tg`, no el agente. |
| `Los datos no son válidos.`     | Falta un campo obligatorio o el tipo no encaja.   | Pida a la persona el dato que falta (el `detalle` dice cuál).                              |
| `No existe el registro…`        | Las `pks` no corresponden a nada.                 | Vuelva a consultar; no cree uno nuevo «por si acaso».                                      |
