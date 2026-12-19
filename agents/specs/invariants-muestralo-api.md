---
title: "Invariantes de muestralo-api — el catálogo de casos base de inconsistencia"
Estado: vigente
Autor: Jeff Aporta
tags: [agents, invariantes, consistencia, salud, muestralo-api]
aliases: [invariantes-muestralo-api, invariantes de la api base, catalogo de invariantes]
---

# Las invariantes de `muestralo-api` (la API base)

> **Qué es esto**: el catálogo de **casos base de inconsistencia** de la API base de Muéstralo: los fallos fáciles de
> detectar que, si se dan, son una avería real. Cada caso se comprueba cada 30 minutos; si se rompe, se **reconfirma a
> 1 min y a 2 min** y, si sigue roto, **se reporta al sistema de errores**, que despierta al **admin de ESTA API**
> (`admin-muestralo-api`).
>
> El QUÉ (esta tabla) está aquí. El CÓMO (cómo se mira el estado real, cómo se da de alta un caso y cómo se enciende)
> está en [`../runbooks/invariants-muestralo-api.md`](../runbooks/invariants-muestralo-api.md).

## Las tres piezas

| Pieza | Dónde | Qué es |
|---|---|---|
| Los **detectores** | `src/invariants/cases.ts` | funciones **puras**: reciben filas y devuelven `Violation[]`. No escriben nada. Los tipos en `src/invariants/schemas.ts`; lo que declara el ensamblado, en `src/invariants/declared.ts`. |
| El **inspector** | `agents/scripts/invariants.ts` | la CLI: mira una base de datos en **solo lectura** y dice, por caso, `OK` / `roto` / `no evaluable` (códigos 0/1/0). Es el comando de la suite. |
| La **suite** | `agents/salud/muestralo-api.json` | un caso por invariante, con su intervalo (30 min) y su reconfirmación (1 + 2 min), y el `admin` de destino. |

El **runner** (el que corre cada 30 min, reconfirma y reporta) **no es de este repo**: es el sistema de salud del kit
ISWC (contexto `consistencia`), que consume esta suite. La CLI de este repo (`agents/scripts/salud.ts`) es el motor
del kit con **una diferencia**: el reporte lleva `apporigin` (sin él, el error entra sin app y nadie lo atiende).

## El catálogo

Cada fila: nombre · **condición exacta** · fuente · coste · acción segura.

| Caso | Condición exacta | Fuente | Coste | Acción |
|---|---|---|---|---|
| `salud-api` | `GET /api/salud` ≠ 200 **o** el servicio systemd no está `active` | endpoint + `systemctl is-active` | barato | reportar |
| `plugin-registrado-pero-no-cargado` | un plugin declarado en el ensamblado no aparece en la lista de plugins cargados (`GET /api/info`) | ensamblado + API viva | barato | reportar |
| `entidad-sin-tabla` | una entidad declarada por el ensamblado no tiene tabla en la base desplegada | ensamblado + `sqlite_master` | medio | reportar |
| `replica-desfasada` | la tabla desplegada no tiene las columnas que declara el ensamblado (la réplica está desfasada) | ensamblado + `sqlite_master` | medio | reportar |
| `operacion-lenta` | una operación abierta (`ops_tks`) pasó de su presupuesto declarado (el SLA de su paso: `fhsla`) | `ops_tks` | medio | reportar |
| `error-cola-abierta` | `ops_errores` tiene errores pendientes (`recibiendo`/`pendiente`/`en_proceso`) de **más de 1 h** | `ops_errores` | barato | **reportar y marcar** (el `avance`: un campo derivado, nunca su estado ni su cierre) |
| `token-de-sesion-vencido-aceptado` | una petición con un token **vencido** devuelve 200 (en vez de 401) | API viva + `id_sesiones` + `JWT_SECRET` | barato | reportar |
| `permiso-fuera-de-catalogo` | una clave usada en `id_matriz` que no está en `id_acciones` (el comodín `*` no cuenta: no es una acción) | `id_matriz` + `id_acciones` | barato | reportar |
| `pago-transicion-ilegal` | un `pag_eventos` con `(estadoAnterior, estado)` fuera de `TRANSICIONES_PAGO` | `pag_eventos` | barato | reportar |

El **admin de destino** de los nueve es `admin-muestralo-api` (está en la cabecera de la suite y en el registro de
administradores).

## El protocolo

```
detectar (t0) → reconfirmar (t0 + 1 min) → reconfirmar (t0 + 2 min) → REPORTAR
```

- Si el caso **se arregla** antes de que acabe la holgura: se cierra **sin ruido** y no se avisa a nadie.
- Si el error **se resuelve solo** antes del reporte: igual (no hay aviso).
- **Deduplicación por huella**: la misma invariante sobre el mismo objeto no genera dos errores (la huella es
  `caso::objeto`, y el reporte al sistema de errores va con `tipo: "sistema"`: el sistema cuenta la repetición en vez
  de multiplicar las filas).
- **Reapertura**: si vuelve a romperse, es un error nuevo.
- **El detector NO repara**: solo observa y reporta. La única excepción es el caso «reportar y marcar», que solo toca
  un campo **derivado** (`avance` del error), y solo cuando se pide (`--marcar` + `--sin-copia`).
- Un detector que falla se registra y el ciclo sigue: **nunca tumba el servicio**.
- La ronda de comprobación es **cada 30 min** (el `intervaloMin` de la suite); la reconfirmación de cada caso tiene su
  propio temporizador (1 min y 2 min).

## De dónde sale cada dato (y qué pasa si no está)

| Caso | De dónde sale | Si el dato no está |
|---|---|---|
| `salud-api` | el API vivo y `systemctl` | sin `systemctl` se mira solo la mitad del HTTP (el detalle lo dice) |
| `plugin-registrado-pero-no-cargado` | el ensamblado (el código) y `GET /api/info` | si el API no contesta: **no evaluable** (que esté vivo es cosa de `salud-api`) |
| `entidad-sin-tabla`, `replica-desfasada` | las definiciones de los plugins (el código) y la base desplegada | — |
| `operacion-lenta` | `ops_tks.fhsla` (el SLA del paso) | si la tabla no tiene `fhsla`: **no evaluable** (no hay presupuesto que mirar) |
| `error-cola-abierta` | `ops_errores` | si la tabla no existe: **no evaluable** |
| `token-de-sesion-vencido-aceptado` | el API, una sesión de `id_sesiones` y el `JWT_SECRET` | sin secreto o sin sesiones: **no evaluable**; si el token de control tampoco vale, **no evaluable** (no se puede concluir) |
| `permiso-fuera-de-catalogo` | `id_matriz` + `id_acciones` | si falta una tabla: **no evaluable** |
| `pago-transicion-ilegal` | `pag_eventos` | si el plugin de pagos no está montado: **no evaluable** (no es verde ni rojo) |

**No evaluable ≠ verde**: un caso que no se puede comprobar no se reporta nunca (no es una avería: es que el dato no
está). Un caso **roto** sí se reporta.

## Qué cambió del plan maestro (y por qué)

El plan (`dsh-agentes/agents/specs/plan-invariantes-apis.md#muestralo-api`) lista nueve invariantes. Dos se han
**redefinido** para que miren algo que esta API tiene de verdad:

| En el plan | Aquí | Por qué |
|---|---|---|
| `replica-avatar-desfasada` | `replica-desfasada` | la base **no** tiene ninguna tabla «de avatar» ni un registro de réplicas con SHA: el caso del plan no tenía fuente real. El caso que sí la tiene es el **mismo en su versión genérica**: la tabla desplegada frente a la que declara el código (si le faltan columnas, la base es más vieja que el código). |
| `operacion-lenta` («el tope de 45 viajes de red») | `operacion-lenta` (el SLA de la operación) | en esta API **no** existe ni el log de operaciones ni el tope de 45 viajes. Lo que sí hay y es real es el **presupuesto declarado de cada operación**: el SLA de su paso (`ops_tks.fhsla`), que el plugin de tiquetes escribe al cambiar de paso. |

El resto de los siete casos se implementan tal y como los define el plan.

## La evaluación en vivo (estado real)

Contra la instancia desplegada del VPS (`muestralo-api@riogo24`, `/opt/muestralo/muestralo-riogo24-api`, API en
`127.0.0.1:8432`, base `root/db/app.sqlite`), el 18-dic-2026:

| Caso | Veredicto | Detalle |
|---|---|---|
| `salud-api` | OK | http 200 · servicio `active` |
| `plugin-registrado-pero-no-cargado` | OK | 10 declarados · 10 montados |
| `entidad-sin-tabla` | OK | 24 entidades declaradas · 25 tablas |
| `replica-desfasada` | OK | 24 entidades declaradas · 25 tablas (ninguna columna falta) |
| `operacion-lenta` | **no evaluable** | la tabla desplegada no tiene `fhsla`: esa versión del esquema no declara el SLA |
| `error-cola-abierta` | OK | 0 errores pendientes |
| `token-de-sesion-vencido-aceptado` | OK | el token de control vale (200) y el vencido devuelve 401 |
| `permiso-fuera-de-catalogo` | OK | 219 celdas · 55 acciones (el comodín `*` no cuenta) |
| `pago-transicion-ilegal` | **no evaluable** | el plugin de pagos no está montado (no hay `pag_eventos`) |

**7 OK · 0 roto(s) · 2 no evaluable(s)**. Los dos «no evaluable» son datos, no averías: se pueden volver evaluables
sembrando el SLA en el esquema (`fhsla`) y montando el plugin de pagos.

## Lo que NO hace (y por qué)

- **No repara**: el inspector solo mira. El `--marcar` (opt-in) solo escribe el `avance` del error, un campo derivado.
- **No enciende nada**: los detectores están **inactivos** hasta que el autor lo pida (el runner corre a mano).
- **No toca producción**: el inspector trabaja sobre una **copia** de la base (salvo `--sin-copia`, que solo se usa
  con `--marcar`).
- **No invoca a nadie**: el reporte lo hace el runner del kit, que es quien despierta al admin.
