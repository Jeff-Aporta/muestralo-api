/**
 * ROL DE QUIEN ESCRIBE: `root`, `admin` o `usuario`.
 *
 *   - `root`: los números de `WA_ROOTS` (por defecto, el autor). Mandan siempre, sin consultar a nadie.
 *   - `admin`: lo dice api-crm (`GET bot/rol?telefono=`). Si la API no responde, el número NO es admin.
 *   - `usuario`: todos los demás.
 *
 * Solo root/admin pueden pedir que se anote un error de forma directa; con un usuario común, el modelo decide
 * si el error es verídico. El veredicto de la API se cachea 10 minutos.
 */
import type { ClienteCrm } from "../payments/crm-api.ts";
import { logError } from "../core/log.ts";

/** Los roles que entiende el bot. */
export type Rol = "root" | "admin" | "usuario";

/** Resuelve el rol de un teléfono (E.164 sin +). */
export type ResolvedorRoles = (telefono: string | null, iapp: string | null) => Promise<Rol>;

/** Solo los dígitos (para comparar teléfonos). */
const digitos = (t: string | null | undefined): string => String(t ?? "").replace(/\D/g, "");

/** Crea el resolvedor: roots fijos por configuración + consulta a api-crm con caché. */
export function crearResolvedorRoles(roots: string[], crm: ClienteCrm, ms = 600_000): ResolvedorRoles {
  const fijos = new Set(roots.map(digitos).filter(Boolean));
  const cache = new Map<string, { hasta: number; rol: Rol }>();
  return async (telefono, iapp) => {
    const t = digitos(telefono);
    if (!t) return "usuario";
    if (fijos.has(t)) return "root";
    if (!crm.hay) return "usuario";
    const clave = `${iapp ?? ""}|${t}`;
    const previo = cache.get(clave);
    if (previo && previo.hasta > Date.now()) return previo.rol;
    let rol: Rol = "usuario";
    try {
      const r = await crm.pedir(`/bot/rol?telefono=${encodeURIComponent(t)}`, { iapp });
      const dado = String(r?.rol ?? "").toLowerCase();
      if (dado === "root" || dado === "admin") rol = dado;
    } catch (e) {
      logError("rol_consulta", e);
    }
    cache.set(clave, { hasta: Date.now() + ms, rol });
    return rol;
  };
}
