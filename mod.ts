/**
 * mod.ts — LA API PÚBLICA DE LA BASE.
 *
 * Este fichero es la puerta del paquete (`"exports": "./mod.ts"`). Lo que sale por él sale **todo** por el punto
 * de acceso único (`src/index.ts`): no hay una segunda puerta.
 *
 * Lo que importa una API privada de app (`muestralo-<prefijo>-api`):
 *
 * ```ts
 * import { construirApi, type ExtensionApp } from "@jeff-aporta/muestralo-api";
 *
 * export const extension: ExtensionApp = {
 *   entidades: [MiEntidad],
 *   reglas: [{ nombre: "mi-regla", descripcion: "Qué hace" }],
 *   rutas: [{ method: "GET", path: "mi-cosa", handler: () => ({ ok: true }) }],
 * };
 * ```
 *
 * Y lo que importa OTRA app que quiera interactuar con esta (sin tocar la base de datos):
 *
 * ```ts
 * import { definiciones } from "@jeff-aporta/muestralo-api";
 * const { controllers, defs, catalogo } = definiciones({ plugins });
 * ```
 *
 * Lo que NO sale por aquí: la base de datos (`abrirBase` es interno), el SQL y los secretos.
 */

export * from "./src/index.ts";
