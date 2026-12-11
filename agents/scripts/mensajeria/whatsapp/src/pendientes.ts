/**
 * FLUJOS A MEDIO HACER: lo que el bot dejó pendiente en cada conversación.
 *
 * Ejemplos: el cliente pidió un plato pero no dio la dirección; el CRM mandó un código y el cliente tiene
 * que responderlo. Sin esto, cada mensaje empezaria de cero. Se guarda en un fichero JSON (sobrevive a
 * un reinicio) y caduca a los 30 minutos: un flujo viejo no se reanuda.
 */
import { logError } from "./log.ts";

/** Un flujo pendiente. */
export type Pendiente = {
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
export type Pendientes = {
  guardar: (iconversacion: string, p: Pendiente) => Promise<void>;
  leer: (iconversacion: string) => Promise<Pendiente | null>;
  borrar: (iconversacion: string) => Promise<void>;
};

const CADUCA_MIN = 30;

type Fichero = { flujos: Record<string, Pendiente> };

async function leer(ruta: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(ruta));
    return { flujos: bruto?.flujos && typeof bruto.flujos === "object" ? bruto.flujos : {} };
  } catch {
    return { flujos: {} };
  }
}

async function escribir(ruta: string, f: Fichero): Promise<void> {
  try {
    const carpeta = ruta.replace(/[\\/][^\\/]*$/, "");
    if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(ruta, JSON.stringify(f, null, 2));
  } catch (e) {
    logError("pendientes_guardar", e, { ruta });
  }
}

/** Crea el almacén de flujos pendientes. */
export function crearPendientes(ruta: string): Pendientes {
  return {
    async guardar(iconversacion, p) {
      const f = await leer(ruta);
      f.flujos[iconversacion] = p;
      await escribir(ruta, f);
    },
    async leer(iconversacion) {
      const f = await leer(ruta);
      const p = f.flujos[iconversacion];
      if (!p) return null;
      const edad = Date.now() - new Date(p.fh).getTime();
      if (edad > CADUCA_MIN * 60_000) {
        delete f.flujos[iconversacion];
        await escribir(ruta, f);
        return null;
      }
      return p;
    },
    async borrar(iconversacion) {
      const f = await leer(ruta);
      if (!f.flujos[iconversacion]) return;
      delete f.flujos[iconversacion];
      await escribir(ruta, f);
    },
  };
}
