/**
 * semilla.ts — LA SIEMBRA DE LA BASE: el catalogo de acciones y los roles base, con INSERT SI NO EXISTE.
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

import { ahora, ctrl, porPk } from "@Jeff-Aporta/DER/src/03-plugins/00-common/tables.ts";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ACCIONES_SEMILLA, type RolSemilla, ROLES_SEMILLA } from "./schemas.ts";
import { ROL_ADMIN } from "./plugins.ts";

/** Una fila de rol tal como la guarda la base. */
type FilaRol = { irol: string; clave: string; nivel: number };

/** Las celdas de la matriz de un rol segun su semilla ("*" = el comodin: todo el catalogo). */
function celdasDe(rol: RolSemilla): { clave: string; permitido: boolean }[] {
  if (rol.permisos === "*") return [{ clave: "*", permitido: true }];
  return rol.permisos.map((clave) => ({ clave, permitido: true }));
}

/**
 * Siembra el catalogo de acciones y los roles base en el plugin de permisos, y le da el rol de administrador al
 * usuario administrador de la base (si existe).
 *
 * No falla si el plugin no esta montado (la app puede no llevar permisos): no hace nada.
 */
export async function sembrarPermisos(permisos: ServerPlugin | undefined, adminUsuario?: string): Promise<void> {
  if (!permisos) return;
  const cAcc = permisos.controllers?.["acciones"];
  const cRoles = permisos.controllers?.["roles"];
  const cMatriz = permisos.controllers?.["rolAccion"];
  const cAsig = permisos.controllers?.["usuariosRoles"];
  if (!cAcc || !cRoles || !cMatriz) return;

  const existentes = await ctrl(permisos, "acciones").query({ orderBy: ["orden", "clave"], pageSize: 1000 } as never);
  const claves = new Set(existentes.map((a) => String((a as unknown as { clave: string }).clave)));
  let orden = existentes.reduce((max, a) => Math.max(max, Number((a as unknown as { orden: number }).orden ?? 0)), 0);
  for (const accion of ACCIONES_SEMILLA) {
    if (claves.has(accion.clave)) continue;
    orden += 10;
    await cAcc.post(cAcc.pojo({ clave: accion.clave, grupo: accion.grupo, descripcion: accion.descripcion, orden, sistema: true }));
    claves.add(accion.clave);
  }

  for (const rol of ROLES_SEMILLA) {
    const existe = await porPk<FilaRol>(permisos, "roles", { irol: rol.clave });
    if (!existe) {
      await cRoles.post(cRoles.pojo({ irol: rol.clave, iempresa: null, clave: rol.clave, nombre: rol.nombre, descripcion: rol.descripcion, etiqueta: rol.etiqueta, nivel: rol.nivel, sistema: true, bactivo: true, fhcre: ahora() }));
    }
    for (const celda of celdasDe(rol)) {
      if (celda.clave !== "*" && !claves.has(celda.clave)) continue;
      const yaEsta = await porPk<{ irol: string; clave: string }>(permisos, "rolAccion", { irol: rol.clave, clave: celda.clave });
      if (yaEsta) continue;
      await cMatriz.post(cMatriz.pojo({ irol: rol.clave, clave: celda.clave, permitido: celda.permitido }));
    }
  }

  // el administrador de la base lleva el rol de administrador (global): INSERT si no existe
  if (adminUsuario && cAsig) {
    const yaEsta = await porPk<{ iusuario: string; iempresa: string; irol: string }>(permisos, "usuariosRoles", { iusuario: adminUsuario, iempresa: "*", irol: ROL_ADMIN });
    if (!yaEsta) {
      await cAsig.post(cAsig.pojo({ iusuario: adminUsuario, iempresa: "*", irol: ROL_ADMIN, fhcre: ahora(), fhasigno: ahora() }));
    }
  }
}
