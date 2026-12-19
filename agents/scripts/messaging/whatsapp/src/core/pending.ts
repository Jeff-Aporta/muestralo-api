/**
 * FLUJOS A MEDIO HACER: lo que el bot dejó pendiente en cada conversación.
 *
 * Ejemplos: el cliente pidió un plato pero no dio la dirección; el CRM mandó un código y el cliente tiene
 * que responderlo. Sin esto, cada mensaje empezaria de cero. Se guarda en un fichero JSON (sobrevive a
 * un reinicio) y caduca a los 30 minutos: un flujo viejo no se reanuda.
 */
import { logFailure } from "./log.ts";

/** Un flujo pendiente. */
export type Pending = {
  /** Id de la rama (`tiquetes`, `reserva`…). */
  rama: string;
  /** `iapp` de api-crm del flujo. */
  iapp: string | null;
  /** Qué falta (`direccion`, `codigo`, `productos`…). */
  paso: string;
  /** Lo que ya se sabe (ítems, teléfono, notas…). */
  datos: Record<string, unknown>;
  /** Cuándo se creó. */
  fh: string;
};

/** El almacén de flujos pendientes. */
export type PendingItems = {
  guardar: (iconversacion: string, p: Pending) => Promise<void>;
  leer: (iconversacion: string) => Promise<Pending | null>;
  borrar: (iconversacion: string) => Promise<void>;
};

const CADUCA_MIN = 30;

type Fichero = { flujos: Record<string, Pending> };

async function read(route: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(route));
    return { flujos: bruto?.flujos && typeof bruto.flujos === "object" ? bruto.flujos : {} };
  } catch {
    return { flujos: {} };
  }
}

async function write(route: string, f: Fichero): Promise<void> {
  try {
    const folder = route.replace(/[\\/][^\\/]*$/, "");
    if (folder) await Deno.mkdir(folder, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(route, JSON.stringify(f, null, 2));
  } catch (e) {
    logFailure("pendientes_guardar", e, { ruta: route });
  }
}

/** Crea el almacén de flujos pendientes. */
export function createPending(route: string): PendingItems {
  return {
    async guardar(iconversacion, p) {
      const f = await read(route);
      f.flujos[iconversacion] = p;
      await write(route, f);
    },
    async leer(iconversacion) {
      const f = await read(route);
      const p = f.flujos[iconversacion];
      if (!p) return null;
      const edad = Date.now() - new Date(p.fh).getTime();
      if (edad > CADUCA_MIN * 60_000) {
        delete f.flujos[iconversacion];
        await write(route, f);
        return null;
      }
      return p;
    },
    async borrar(iconversacion) {
      const f = await read(route);
      if (!f.flujos[iconversacion]) return;
      delete f.flujos[iconversacion];
      await write(route, f);
    },
  };
}
