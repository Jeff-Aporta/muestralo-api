/**
 * errors.ts — LA BANDEJA: los errores de la app se acumulan solos.
 *
 * La tabla de errores es de DER (la `ops_errores` del plugin `errores`): la base no la reimplementa, la consulta y
 * la llena. Lo que vive aquí es lo GENÉRICO de la base, y son tres cosas:
 *
 * 1. **El fallo del server** (un endpoint que revienta): lo registra el `onError` del router con
 *    `onErrorRegistrando` del plugin de DER (ver `src/api.ts`). Cada fallo ≥ 500 deja su fila, con su `huella` y su
 *    contador de `repeticiones` (el mismo fallo no multiplica filas: se cuenta).
 * 2. **El fallo de una tarea programada**: el supervisor aísla el error (el API no se cae por una tarea), pero el
 *    fallo NO se pierde en silencio: queda en la tabla. Y si falla el RELOJ del supervisor (no una tarea: es que las
 *    tareas ya no corren), también queda en la tabla.
 * 3. **La promesa sin capturar y la excepción sin capturar** (en `main.ts`): el proceso no se cae, pero alguien tiene
 *    que enterarse. También quedan en la tabla.
 *
 * La tabla es un BUZÓN, no un botón: **nadie se despierta por un error**. La consulta la hace quien vigila (el
 * watchdog de la app), que además respeta su holgura. El buzón no invoca a nadie, ni a un admin, ni a un agente.
 *
 * Los **reportes de usuario** no pasan por aquí: entran solos por `POST /api/errores/reportar` (el plugin los
 * acepta). Y los **errores que registra un agente**, a mano: `errores.registrarFallo(...)` (o `POST /api/error`).
 */

import type { FalloRegistrable } from "@Jeff-Aporta/DER/src/03-plugins/05-operacion-y-pagos/ops-errores/schemas.ts";
import type { PluginsMontados } from "./schemas.ts";
import { ZPluginWithRegistrar } from "./schemas.ts";

export type { FalloRegistrable };

/**
 * Registra un fallo en la tabla de errores.
 *
 * Nunca lanza: registrar un fallo no puede causar otro fallo (si el plugin no está, se avisa por log y se sigue).
 *
 * @param plugins Los plugins ya armados (el `errores` es el que tiene la tabla).
 * @param fallo Qué falló (método, ruta, estado y mensaje).
 */
export async function registrarFailure(plugins: PluginsMontados, failure: FalloRegistrable): Promise<boolean> {
  // Frontera: lo que el plugin expone se valida con Zod (si no trae registrador, se avisa y se sigue).
  const read = ZPluginWithRegistrar.safeParse(plugins.errores);
  if (!read.success) {
    console.error("[muestralo-api] AVISO: el plugin de errores no está montado: el fallo no se pudo registrar.");
    return false;
  }
  try {
    await read.data.registrarFallo.call(plugins.errores, failure);
    return true;
  } catch (e) {
    console.error("[muestralo-api] no se pudo registrar el fallo:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * Un fallo del sistema (lo que no es un reporte de una persona).
 *
 * @param origen De dónde viene (`servidor`, `tarea`, `proceso`…): sale en el título de la fila.
 * @param mensaje Qué falló.
 * @param app La app (su prefijo): de qué app es el fallo.
 * @param extra La ruta (el endpoint o el nombre de la tarea) y el estado HTTP, si no son los de por defecto.
 */
export function failureOfSystem(
  origin: string,
  message: string,
  app: string,
  extra?: { ruta?: string; status?: number; stack?: string },
): FalloRegistrable {
  return {
    metodo: origin.toUpperCase(),
    ruta: extra?.ruta ?? origin,
    status: extra?.status ?? 500,
    mensaje: message.slice(0, 4000),
    apporigin: app,
    ...(extra?.stack ? { stack: extra.stack } : {}),
  };
}
