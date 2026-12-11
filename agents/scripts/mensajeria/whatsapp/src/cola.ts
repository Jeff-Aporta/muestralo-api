/**
 * Cola de respuestas: SERIE por conversación (nunca dos respuestas a la vez al mismo chat, en orden de llegada) y
 * un tope global de trabajos simultáneos (cada uno lanza un dsh). Si llegan varios mensajes seguidos de la misma
 * conversación, solo responde el último (el historial ya incluye los anteriores): `vigente()` lo dice.
 * Un trabajo que falla no frena a los demás ni tumba el proceso.
 */
import { logError } from "./log.ts";
import type { Cola } from "./schemas.ts";
import type { EstadoCola } from "./schemas.ts";
import type { Trabajo } from "./schemas.ts";

/** Crea una cola con `concurrencia` trabajos activos como máximo. */
export function crearCola(concurrencia: number): Cola {
  const cadenas = new Map<string, Promise<void>>();
  const ultimo = new Map<string, string>();
  const espera: (() => void)[] = [];
  let activos = 0;
  let pendientes = 0;

  const turno = async (): Promise<void> => {
    if (activos < concurrencia) {
      activos++;
      return;
    }
    await new Promise<void>((r) => espera.push(r));
    activos++;
  };

  const liberar = (): void => {
    activos--;
    espera.shift()?.();
  };

  return {
    /** Encola un trabajo detrás de los de su conversación. */
    encolar(t: Trabajo): Promise<void> {
      ultimo.set(t.iconversacion, t.idMensaje);
      pendientes++;
      const previa = cadenas.get(t.iconversacion) ?? Promise.resolve();
      const siguiente = previa.then(async () => {
        await turno();
        try {
          await t.ejecutar();
        } catch (e) {
          logError("cola_trabajo", e, { iconversacion: t.iconversacion, idMensaje: t.idMensaje });
        } finally {
          liberar();
          pendientes--;
        }
      });
      cadenas.set(t.iconversacion, siguiente);
      siguiente.then(() => {
        if (cadenas.get(t.iconversacion) === siguiente) cadenas.delete(t.iconversacion);
      });
      return siguiente;
    },
    /** ¿Este mensaje sigue siendo el último de su conversación? (si no, otro trabajo responderá por todos). */
    vigente(iconversacion: string, idMensaje: string): boolean {
      return ultimo.get(iconversacion) === idMensaje;
    },
    /** Espera a que se vacíe (apagado ordenado), como mucho `ms`. */
    async drenar(ms: number): Promise<void> {
      await Promise.race([Promise.all([...cadenas.values()]), new Promise((r) => setTimeout(r, ms))]);
    },
    /** Estado para `/salud`. */
    estado(): EstadoCola {
      return { pendientes, activos, conversaciones: cadenas.size };
    },
  };
}
