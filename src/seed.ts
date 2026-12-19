/**
 * seed.ts — LA SIEMBRA DE LA BASE: el catalogo de acciones y los roles base, con INSERT SI NO EXISTE.
 *
 * La libreria (DER) no trae ni un rol ni una accion quemados: el catalogo de permisos es DATO de la app. Aqui
 * esta el de la base (el que comparten todas sus apps) y la mecanica que lo deja en la base:
 *
 * 1. Cada accion que no exista se inserta (con su orden); las que ya estan NO se tocan.
 * 2. Cada rol que no exista se inserta (global, de sistema) con su matriz; los que ya estan NO se tocan.
 * 3. Las celdas de la matriz que falten se insertan; las que esten NO se tocan.
 *
 * Es idempotente: correrla dos veces deja lo mismo (la segunda vez no cambia nada). Por eso el dueno puede
 * cambiar cualquier permiso por API o por base y no pierde sus cambios al reiniciar.
 */

import { ahora, ctrl, porPk } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { SEED_ACTIONS, type SeedRole, SEED_ROLES } from "./schemas.ts";
import { ADMIN_ROLE } from "./plugins.ts";

/** Una fila de rol tal como la guarda la base. */
type RowRol = { irol: string; clave: string; nivel: number };

/** Las celdas de la matriz de un rol segun su semilla ("*" = el comodin: todo el catalogo). */
function cellsOf(rol: SeedRole): { clave: string; allowed: boolean }[] {
  if (rol.permisos === "*") return [{ clave: "*", allowed: true }];
  return rol.permisos.map((key) => ({ clave: key, allowed: true }));
}

/**
 * Siembra el catalogo de acciones y los roles base en el plugin de permisos, y le da el rol de administrador al
 * usuario administrador de la base (si existe).
 *
 * No falla si el plugin no esta montado (la app puede no llevar permisos): no hace nada.
 */
export async function seedPermissions(permissions: ServerPlugin | undefined, adminUser?: string): Promise<void> {
  if (!permissions) return;
  const cAcc = permissions.controllers?.["acciones"];
  const cRoles = permissions.controllers?.["roles"];
  const cMatriz = permissions.controllers?.["rolAccion"];
  const cAsig = permissions.controllers?.["usuariosRoles"];
  if (!cAcc || !cRoles || !cMatriz) return;

  const existing = await ctrl(permissions, "acciones").query({ orderBy: ["orden", "clave"], pageSize: 1000 } as never);
  const keys = new Set(existing.map((a) => String((a as unknown as { clave: string }).clave)));
  let order = existing.reduce((max, a) => Math.max(max, Number((a as unknown as { orden: number }).orden ?? 0)), 0);
  for (const action of SEED_ACTIONS) {
    if (keys.has(action.clave)) continue;
    order += 10;
    await cAcc.post(cAcc.pojo({ clave: action.clave, grupo: action.grupo, descripcion: action.descripcion, orden: order, sistema: true }));
    keys.add(action.clave);
  }

  for (const rol of SEED_ROLES) {
    const existe = await porPk<RowRol>(permissions, "roles", { irol: rol.clave });
    if (!existe) {
      await cRoles.post(cRoles.pojo({ irol: rol.clave, iempresa: null, clave: rol.clave, nombre: rol.nombre, descripcion: rol.descripcion, etiqueta: rol.etiqueta, nivel: rol.nivel, sistema: true, bactivo: true, fhcre: ahora() }));
    }
    for (const cell of cellsOf(rol)) {
      if (cell.clave !== "*" && !keys.has(cell.clave)) continue;
      const yaEsta = await porPk<{ irol: string; clave: string }>(permissions, "rolAccion", { irol: rol.clave, clave: cell.clave });
      if (yaEsta) continue;
      await cMatriz.post(cMatriz.pojo({ irol: rol.clave, clave: cell.clave, allowed: cell.allowed }));
    }
  }

  // el administrador de la base lleva el rol de administrador (global): INSERT si no existe
  if (adminUser && cAsig) {
    const yaEsta = await porPk<{ iusuario: string; iempresa: string; irol: string }>(permissions, "usuariosRoles", { iusuario: adminUser, iempresa: "*", irol: ADMIN_ROLE });
    if (!yaEsta) {
      await cAsig.post(cAsig.pojo({ iusuario: adminUser, iempresa: "*", irol: ADMIN_ROLE, fhcre: ahora(), fhasigno: ahora() }));
    }
  }
}
