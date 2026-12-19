/**
 * SESIONES DE CLIENTE: los tokens que el CRM emite para el cliente final (`crm-cliente`).
 *
 * El cliente de una app se identifica por su teléfono de WhatsApp; el token que devuelve `POST cliente/verificar`
 * vale 30 días para esa app. Se guardan aquí para no pedir el código otra vez en cada pedido.
 */
import { logFailure } from "../core/log.ts";

/** Una sesión de cliente guardada. */
export type SessionCliente = { iapp: string; telefono: string; token: string; expira: string; fh: string };

/** El almacén de sesiones. */
export type StorageClientes = {
  /** El token vivo de (app, teléfono). */
  token: (iapp: string, phone: string) => Promise<string | null>;
  /** Guarda una sesión. */
  guardar: (s: { iapp: string; telefono: string; token: string; expira?: string }) => Promise<void>;
  /** Todas las sesiones (para depurar). */
  todas: () => Promise<SessionCliente[]>;
};

type Fichero = { sesiones: SessionCliente[] };

async function read(route: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(route));
    return { sesiones: Array.isArray(bruto?.sesiones) ? bruto.sesiones : [] };
  } catch {
    return { sesiones: [] };
  }
}

async function write(route: string, f: Fichero): Promise<void> {
  try {
    const folder = route.replace(/[\\/][^\\/]*$/, "");
    if (folder) await Deno.mkdir(folder, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(route, JSON.stringify(f, null, 2));
  } catch (e) {
    logFailure("clientes_guardar", e, { ruta: route });
  }
}

/** Crea el almacén de sesiones de cliente. */
export function createClientsStorage(route: string): StorageClientes {
  return {
    async token(iapp, phone) {
      const f = await read(route);
      const s = f.sesiones.find((x) => x.iapp === iapp && x.telefono === phone);
      if (!s) return null;
      if (s.expira && new Date(s.expira).getTime() <= Date.now()) return null;
      return s.token;
    },
    async guardar(s) {
      const f = await read(route);
      f.sesiones = f.sesiones.filter((x) => !(x.iapp === s.iapp && x.telefono === s.telefono));
      f.sesiones.push({
        iapp: s.iapp,
        telefono: s.telefono,
        token: s.token,
        expira: s.expira ?? new Date(Date.now() + 29 * 24 * 3600_000).toISOString(),
        fh: new Date().toISOString(),
      });
      await write(route, f);
    },
    async todas() {
      return (await read(route)).sesiones;
    },
  };
}
