---
title: El worker, la salud y el reinicio (muestralo-api/agents/specs/worker.md)
description: "El worker de la base: salud, tareas y reinicio automático, y cómo garantiza que el servicio no se caiga."
tags: [muestralo-api, specs, worker, salud]
aliases: [worker, worker.md, salud]
---

# El worker, la salud y el reinicio

> Lo que **manda**: el servicio es un proceso de larga vida que **no se cae**. Si algo falla, se anota y se sigue; si el
> proceso se cuelga, el sistema lo reinicia.

## 1. La salud

| Ruta                   | Qué dice                                  | Estado                                               |
| ---------------------- | ----------------------------------------- | ---------------------------------------------------- |
| `GET /api/salud`       | Que el proceso está vivo.                 | Siempre `200` (si llegó la respuesta, está vivo).    |
| `GET /api/salud/listo` | Que el servicio ya puede recibir trabajo. | `200` si la base está sembrada; `503` si todavía no. |

Las dos son **públicas** (un watchdog no tiene usuario) y **no dicen nada del negocio**: ni nombres de clientes, ni
cifras, ni secretos.

La carga de `salud`:

```json
{
  "ok": true,
  "listo": true,
  "app": { "nombre": "...", "prefijo": "..." },
  "version": "0.1.0",
  "arranque": "2026-01-01T10:00:00.000Z",
  "uptimeSeg": 123,
  "avisos": ["..."],
  "tareas": [
    {
      "nombre": "salud:latido",
      "cron": "*/1 * * * *",
      "ultimo": "...",
      "ultimoOk": true,
      "ejecuciones": 42,
      "fallos": 0,
      "ultimoError": null
    }
  ]
}
```

`avisos` son avisos de arranque (por ejemplo, que falta un secreto). No son errores: el API funciona igual.

## 2. Las tareas

| #      | Regla                                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `T-01` | Una tarea que lanza **no** tumba el proceso: el error se anota (`fallos`, `ultimoError`), se avisa por log y se sigue. Además, el fallo queda en la **bandeja de errores** (la tabla `ops_errores`), que se llena sola y no invoca a nadie. |
| `T-02` | Una tarea que sigue viva **no** se solapa consigo misma: la nueva se salta y se avisa.                                                                                                                  |
| `T-03` | El cron es de 5 campos en **UTC** (el de DER: `*`, número, lista `a,b`, rango `a-b`, paso `a-b/n`; día de la semana 0–6 con domingo = 0).                                                               |
| `T-04` | Una tarea se corre **una vez por minuto**, como máximo.                                                                                                                                                 |
| `T-05` | El worker no depende de nadie: no usa red, ni servicios externos, ni librerías raras. Solo el reloj.                                                                                                    |
| `T-06` | Las tareas de la base son: `salud:latido` (cada minuto), `archivos:purgar-vencidos` (los archivos caducados) y la purga de errores atendidos (la del plugin de errores). Las de la app se suman a esas. |

## 3. El reinicio automático

El reinicio **no lo hace la base**: lo hace el sistema. La base solo se lo deja fácil.

| Pieza                                               | Qué hace                                                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Restart=always` + `RestartSec=5`                   | Si el proceso muere, el sistema lo vuelve a levantar a los 5 segundos.                                                                  |
| `Type=simple` + `Restart=on-failure` en el arranque | Un arranque en falso no entra en un bucle de reinicios: se para y se avisa.                                                             |
| `/api/salud/listo`                                  | Quienvigila el arranque (el balanceador, si lo hay) sabe cuándo se puede mandar trabajo.                                                |

### El watchdog (detectar que el proceso se cuelga): NO está, y por qué

La idea era poner `WatchdogSec=60` y que el proceso latiera cada 20 s (`src/servicio.ts`). **En este runtime no
funciona**, y se comprobó en producción (el 2-dic-2026, en el canario del VPS):

- systemd recibe los avisos por un socket Unix de **DATAGRAMAS** (`SOCK_DGRAM`).
- `src/servicio.ts` (el bloque del latido) abría ese socket con `node:net`, que es de **stream**: la conexión se hacía y los avisos **no
  llegaban** (el proceso no avisaba de nada).
- Con `WatchdogSec` declarado y `Type=simple`, systemd **mataba el proceso cada minuto** («Watchdog timeout (limit
  1min)!» + SIGABRT) y era un bucle de reinicios (44 reinicios en 20 minutos).
- Con `Type=notify`, el servicio se quedaba esperando el `READY=1` que nunca llegaba: «start operation timed out».
- En Deno 2.9 **no hay API de datagramas unix** (`Deno.UnixDatagramSocket` ya no existe) y `node:dgram` no trae
  `unixgram` (solo `udp4`/`udp6`).

Por eso la unidad **no declara `WatchdogSec`**: lo que queda es el reinicio por **muerte** (`Restart=always`), que sí
funciona. Para recuperar la detección de «colgado» hace falta una vía de avisos que funcione en este runtime (un
ayudante que escriba en el socket, o una API de datagramas en Deno).

## 4. Lo que no puede tumbar el arranque

| Situación                       | Qué hace el proceso                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| Falta `JWT_SECRET`              | Arranca con un secreto **efímero** y avisa (las sesiones no sobreviven al reinicio).            |
| Falta `ADMIN_PASSWORD`          | Arranca **sin** usuario administrador y avisa.                                                  |
| Falta la base de datos          | Se crea la carpeta y la base; si el disco no deja, el proceso avisa y sigue (sin persistencia). |
| Falla una tarea al arrancar     | Se anota y se sigue.                                                                            |
| Falla una petición              | Se responde con error y se anota en el log; el proceso sigue.                                   |
| Una promesa suelta sin capturar | Se anota en el log y el proceso termina: systemd lo vuelve a levantar (`Restart=always`).       |

## 5. Lo que se mira cuando algo va mal

1. `GET /api/salud` → ¿vivo? ¿qué avisos? ¿qué tareas fallan?
2. `journalctl -u 'muestralo-api@*'` → el log (una línea JSON por evento).
3. `systemctl status 'muestralo-api@*'` → ¿reinicios? ¿watchdog?
4. `GET /api/info` → ¿qué plugins tiene montados? ¿qué reglas registró la app?
