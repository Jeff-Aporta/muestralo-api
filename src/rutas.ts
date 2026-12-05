/**
 * rutas.ts — LAS RUTAS GENÉRICAS DE LA BASE.
 *
 * Son las mismas en todas las apps (por eso son de la base y no de la app):
 *
 * | Ruta               | Qué dice                                                        | Puerta   |
 * |--------------------|-----------------------------------------------------------------|----------|
 * | `GET info`         | Qué app es, qué versión y qué plugins trae mounted.             | pública  |
 * | `GET salud`        | Que el proceso está vivo.                                       | pública  |
 * | `GET salud/listo`  | Que el servicio ya puede recibir trabajo (503 si todavía no).   | pública  |
 * | `GET reglas`       | Las reglas de negocio que registró la app (con nombre).         | sesión   |
 *
 * Las rutas de negocio de la app las registra la app (ver `src/extension.ts`).
 */

import type { ExtraRoute } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { ArchivoApp } from "./config.ts";
import type { ReglaApp } from "./extension.ts";
import type { Monitor } from "./salud.ts";
import type { Supervisor } from "./worker.ts";

/** Lo que necesitan las rutas genéricas. */
export type OpcionesRutas = {
  /** La configuración de la app. */
  config: ArchivoApp;
  /** El monitor de salud. */
  monitor: Monitor;
  /** El supervisor de tareas (para el estado). */
  supervisor: Supervisor;
  /** La versión de la base. */
  version: string;
  /** Los plugins genéricos montados. */
  plugins: string[];
  /** Las reglas que registró la app. */
  reglas: ReglaApp[];
};

/** Las rutas genéricas de la base. */
export function rutasGenericas(o: OpcionesRutas): ExtraRoute[] {
  const salud = () =>
    o.monitor.estado({
      app: { nombre: o.config.nombre, prefijo: o.config.prefijo },
      version: o.version,
      tareas: o.supervisor.estado(),
    });

  return [
    {
      method: "GET",
      path: "info",
      security: "public",
      handler: () => ({
        app: { nombre: o.config.nombre, prefijo: o.config.prefijo },
        version: o.version,
        basePath: "/api",
        plugins: o.plugins,
        reglas: o.reglas.map((r) => r.nombre),
      }),
    },
    {
      method: "GET",
      path: "salud",
      security: "public",
      handler: () => salud(),
    },
    {
      method: "GET",
      path: "salud/listo",
      security: "public",
      handler: () => {
        const estado = salud();
        return estado.listo ? estado : new Response(JSON.stringify(estado), {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      },
    },
    {
      method: "GET",
      path: "reglas",
      security: "protected",
      handler: () => ({ reglas: o.reglas }),
    },
  ];
}
