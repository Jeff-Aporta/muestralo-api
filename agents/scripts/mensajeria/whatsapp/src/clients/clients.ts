/**
 * SESIONES DE CLIENTE: los tokens que el CRM emite para el cliente final (`crm-cliente`).
 *
 * El cliente de una app se identifica por su teléfono de WhatsApp; el token que devuelve `POST cliente/verificar`
 * vale 30 días para esa app. Se guardan aquí para no pedir el código otra vez en cada pedido.
 */
import { logError } from "../core/log.ts";

/** Una sesión de cliente guardada. */
export type SesionCliente = { iapp: string; telefono: string; token: string; expira: string; fh: string };

/** El almacén de sesiones. */
export type AlmacenClientes = {
  /** El token vivo de (app, teléfono). */
  token: (iapp: string, telefono: string) => Promise<string | null>;
  /** Guarda una sesión. */
  guardar: (s: { iapp: string; telefono: string; token: string; expira?: string }) => Promise<void>;
  /** Todas las sesiones (para depurar). */
  todas: () => Promise<SesionCliente[]>;
};

type Fichero = { sesiones: SesionCliente[] };

async function leer(ruta: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(ruta));
    return { sesiones: Array.isArray(bruto?.sesiones) ? bruto.sesiones : [] };
  } catch {
    return { sesiones: [] };
  }
}

async function escribir(ruta: string, f: Fichero): Promise<void> {
  try {
    const carpeta = ruta.replace(/[\\/][^\\/]*$/, "");
    if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(ruta, JSON.stringify(f, null, 2));
  } catch (e) {
    logError("clientes_guardar", e, { ruta });
  }
}

/** Crea el almacén de sesiones de cliente. */
export function crearAlmacenClientes(ruta: string): AlmacenClientes {
  return {
    async token(iapp, telefono) {
      const f = await leer(ruta);
      const s = f.sesiones.find((x) => x.iapp === iapp && x.telefono === telefono);
      if (!s) return null;
      if (s.expira && new Date(s.expira).getTime() <= Date.now()) return null;
      return s.token;
    },
    async guardar(s) {
      const f = await leer(ruta);
      f.sesiones = f.sesiones.filter((x) => !(x.iapp === s.iapp && x.telefono === s.telefono));
      f.sesiones.push({
        iapp: s.iapp,
        telefono: s.telefono,
        token: s.token,
        expira: s.expira ?? new Date(Date.now() + 29 * 24 * 3600_000).toISOString(),
        fh: new Date().toISOString(),
      });
      await escribir(ruta, f);
    },
    async todas() {
      return (await leer(ruta)).sesiones;
    },
  };
}
