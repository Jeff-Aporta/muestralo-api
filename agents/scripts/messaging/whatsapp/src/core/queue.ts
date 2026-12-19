/**
 * Cola de respuestas: SERIE por conversación (nunca dos respuestas a la vez al mismo chat, en orden de llegada) y
 * un tope global de trabajos simultáneos (cada uno lanza un dsh). Si llegan varios mensajes seguidos de la misma
 * conversación, solo responde el último (el historial ya incluye los anteriores): `vigente()` lo dice.
 * Un trabajo que falla no frena a los demás ni tumba el proceso.
 */
import { logFailure } from "./log.ts";
import type { Queue } from "./schemas.ts";
import type { StateQueue } from "./schemas.ts";
import type { Work } from "./schemas.ts";

/** Crea una cola con `concurrencia` trabajos activos como máximo. */
export function createQueue(concurrencia: number): Queue {
  const cadenas = new Map<string, Promise<void>>();
  const last = new Map<string, string>();
  const espera: (() => void)[] = [];
  let activos = 0;
  let pending = 0;

  const turn = async (): Promise<void> => {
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
    encolar(t: Work): Promise<void> {
      last.set(t.iconversacion, t.idMensaje);
      pending++;
      const previa = cadenas.get(t.iconversacion) ?? Promise.resolve();
      const next = previa.then(async () => {
        await turn();
        try {
          await t.ejecutar();
        } catch (e) {
          logFailure("cola_trabajo", e, { iconversacion: t.iconversacion, idMensaje: t.idMensaje });
        } finally {
          liberar();
          pending--;
        }
      });
      cadenas.set(t.iconversacion, next);
      next.then(() => {
        if (cadenas.get(t.iconversacion) === next) cadenas.delete(t.iconversacion);
      });
      return next;
    },
    /** ¿Este mensaje sigue siendo el último de su conversación? (si no, otro trabajo responderá por todos). */
    vigente(iconversacion: string, idMessage: string): boolean {
      return last.get(iconversacion) === idMessage;
    },
    /** Espera a que se vacíe (apagado ordenado), como mucho `ms`. */
    async drenar(ms: number): Promise<void> {
      await Promise.race([Promise.all([...cadenas.values()]), new Promise((r) => setTimeout(r, ms))]);
    },
    /** Estado para `/salud`. */
    estado(): StateQueue {
      return { pendientes: pending, activos, conversaciones: cadenas.size };
    },
  };
}
