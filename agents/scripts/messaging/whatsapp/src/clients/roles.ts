/**
 * ROL DE QUIEN ESCRIBE: `root`, `admin` o `usuario`.
 *
 *   - `root`: los números de `WA_ROOTS` (sin esa variable no hay ninguno). Mandan siempre, sin consultar a nadie.
 *   - `admin`: lo dice api-crm (`GET bot/rol?telefono=`). Si la API no responde, el número NO es admin.
 *   - `usuario`: todos los demás.
 *
 * Solo root/admin pueden pedir que se anote un error de forma directa; con un usuario común, el modelo decide
 * si el error es verídico. El veredicto de la API se cachea 10 minutos.
 */
import type { ClienteCrm } from "../payments/crm-api.ts";
import { logFailure } from "../core/log.ts";

/** Los roles que entiende el bot. */
export type Role = "root" | "admin" | "usuario";

/** Resuelve el rol de un teléfono (E.164 sin +). */
export type ResolvedorRoles = (phone: string | null, iapp: string | null) => Promise<Role>;

/** Solo los dígitos (para comparar teléfonos). */
const digits = (t: string | null | undefined): string => String(t ?? "").replace(/\D/g, "");

/** Crea el resolvedor: roots fijos por configuración + consulta a api-crm con caché. */
export function createResolvedorRoles(roots: string[], crm: ClienteCrm, ms = 600_000): ResolvedorRoles {
  const fijos = new Set(roots.map(digits).filter(Boolean));
  const cache = new Map<string, { hasta: number; rol: Role }>();
  return async (phone, iapp) => {
    const t = digits(phone);
    if (!t) return "usuario";
    if (fijos.has(t)) return "root";
    if (!crm.hay) return "usuario";
    const key = `${iapp ?? ""}|${t}`;
    const previo = cache.get(key);
    if (previo && previo.hasta > Date.now()) return previo.rol;
    let rol: Role = "usuario";
    try {
      const r = await crm.pedir(`/bot/rol?telefono=${encodeURIComponent(t)}`, { iapp });
      const dado = String(r?.rol ?? "").toLowerCase();
      if (dado === "root" || dado === "admin") rol = dado;
    } catch (e) {
      logFailure("rol_consulta", e);
    }
    cache.set(key, { hasta: Date.now() + ms, rol });
    return rol;
  };
}
