/**
 * error-reporter.ts — LOS AVISOS DE ESTADO QUE EL BOT NO PUEDE ENTREGAR AL CRM.
 *
 * QUÉ ES: Meta avisa al bot de cada paso de un mensaje nuestro (enviado, entregado, visto, fallido) y el bot
 * le entrega esos avisos al CRM por `POST bot/estado`. Cuando eso no se puede hacer (falta la dirección del
 * CRM, falta el token del canal, o el CRM no contesta) el bot lo dice UNA vez por causa y por ventana, en vez
 * de dejar un `{"evento":"..._error"}` cada 30 segundos que nadie mira (pasó: 815 veces seguidas).
 *
 * LAS TRES REGLAS:
 *  1. Si falta la DIRECCIÓN del CRM o el TOKEN del canal: una línea clara y accionable (`crm_sin_config`) y
 *     el reenvío queda en pausa. No se pierde nada: los avisos siguen guardados y se entregan cuando la
 *     configuración vuelva.
 *  2. El motivo se registra UNA VEZ por causa y por ventana (`NOTICE_WINDOW_MS`): el registro no se llena de ruido.
 *  3. Cuando el bot NO puede entregar los avisos, lo reporta al CRM por su puerta de errores
 *     (`POST {crmApi}/errores/fuente`) con la clave del catálogo `puente_bot_sin_token`. Si el reporte tampoco se
 *     puede hacer (no hay CRM, no hay token), NO es un fallo nuevo: se deja como aviso en el registro, sin
 *     reintentar en bucle.
 *
 * LO QUE NO HACE: no lanza, no espera a nadie y no frena el reenvío. Un aviso que no se puede reportar nunca
 * rompe el bot.
 */

/** La clave del catálogo de errores del CRM para este problema (la implementa el CRM, no se cambia aquí). */
export const SOURCE_FAILURE_KEY = "puente_bot_sin_token";

/** La ventana en la que el mismo motivo se avisa UNA vez (30 minutos). */
export const NOTICE_WINDOW_MS = 30 * 60_000;

/** Lo que le falta al bot para poder entregar los avisos de estado al CRM. */
export type MissingConfig = "missing_crm_url" | "missing_channel_token";

/** El texto en claro de cada causa: qué falta y qué hacer (lo lee quien mira el registro del bot). */
export const MISSING_REASONS: Record<MissingConfig, string> = {
  missing_crm_url: "falta la direccion del CRM (WA_CRM_API vacio): los avisos de estado de Meta no se pueden entregar",
  missing_channel_token: "falta el token del canal (WA_CANAL_TOKEN vacio): los avisos de estado de Meta no se pueden entregar",
};

/** Lo que espera a que el CRM conteste el reporte: una petición colgada no puede parar el bot. */
const TIMEOUT_MS = 10_000;

/** Lo que necesita el avisador: la dirección del CRM, el token del canal y el registro del bot. */
export type ErrorReporterDeps = {
  crmApi: string;
  canalToken: string;
  log: (evento: string, datos?: Record<string, unknown>) => void;
  /** El reloj (se inyecta en las pruebas para abrir la ventana sin esperar). */
  now?: () => number;
};

/** El avisador: avisa una vez por causa y por ventana, y reporta al CRM cuando puede. */
export type ErrorReporter = {
  /** Falta la dirección del CRM o el token del canal: una línea clara, una vez por causa y por ventana. */
  missingConfig: (cause: MissingConfig) => void;
  /** El bot tiene todo pero no pudo entregar: una línea clara, una vez por motivo y por ventana. */
  deliveryFailure: (reason: string) => void;
  /** El reporte al CRM (`POST {crmApi}/errores/fuente`). `true` si el CRM lo aceptó. */
  report: (reason: string) => Promise<boolean>;
};

/**
 * EL AVISADOR DE LOS ERRORES DE FUENTE.
 *
 * El throttle (una vez por causa y por ventana) vive aquí: el bot es un proceso solo, así que la memoria del
 * proceso es la ventana. Si el bot se reinicia, vuelve a avisar (no es un problema: el aviso es accionable).
 */
export function createFailureReporter(deps: ErrorReporterDeps): ErrorReporter {
  const lastNotice = new Map<string, number>();
  const now = deps.now ?? (() => Date.now());
  /** Dice si este motivo se puede volver a avisar (una vez por ventana). */
  const once = (key: string): boolean => {
    const t = now();
    const previous = lastNotice.get(key);
    if (previous !== undefined && t - previous < NOTICE_WINDOW_MS) return false;
    lastNotice.set(key, t);
    return true;
  };
  return {
    missingConfig: (cause) => {
      if (!once(`missing:${cause}`)) return;
      deps.log("crm_sin_config", { cause, reason: MISSING_REASONS[cause] });
    },
    deliveryFailure: (reason) => {
      if (!once(`failure:${reason}`)) return;
      deps.log("crm_estados_no_entregados", { reason });
    },
    report: async (reason) => {
      // Sin dirección no hay a quién reportar; sin token no hay con qué: en los dos casos solo queda el aviso.
      if (!deps.crmApi || !deps.canalToken) return false;
      if (!once(`report:${reason}`)) return false;
      const url = `${deps.crmApi.replace(/\/+$/, "")}/errores/fuente`;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${deps.canalToken}` },
          body: JSON.stringify({ clave: SOURCE_FAILURE_KEY, contexto: { motivo: reason, canal: "whatsapp" } }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          await res.body?.cancel();
          deps.log("crm_error_fuente_no_reportado", { reason, status: res.status });
          return false;
        }
        return true;
      } catch (e) {
        deps.log("crm_error_fuente_no_reportado", { reason, error: e instanceof Error ? e.message : String(e) });
        return false;
      }
    },
  };
}
