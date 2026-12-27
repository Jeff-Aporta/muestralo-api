/**
 * estados-crm.ts — EL REENVIO DE LOS AVISOS DE ESTADO DE META AL CRM.
 *
 * QUÉ ES: Meta avisa al bot de cada paso de un mensaje nuestro (enviado, entregado, visto, fallido). El bot
 * guarda CADA aviso en su propia base (con la hora que dijo Meta) y se lo entrega al CRM por `POST bot/estado`.
 *
 * POR QUÉ ESTO VIVE EN EL BOT (y no en un puente aparte):
 *  - El bot es el dueno del webhook de Meta: el aviso nace ahi y se guarda ahi.
 *  - Con el CRM caido, el aviso NO se pierde: queda guardado y se reintenta (1 s, 5 s, 30 s, 5 min, 1 h).
 *  - Al arrancar, el bot retoma los pendientes: no se pierde ni uno.
 *  - Un aviso que el CRM no reconoce (Todavia no guardo el `wamid`) se reintenta; si el CRM no lo reconoce nunca,
 *    se deja (se registra y se ignora): no se reintenta para siempre. Con el CRM CAIDO no se deja ninguno.
 *
 * LA HORA: la que mando Meta (`fh`), no la de llegada: es la hora real de cada paso.
 */
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/index.ts";
import type { WaNotice } from "../../plugin/whatsapp/schemas.ts";
import type { MissingConfig } from "./error-reporter.ts";

/** Lo que necesita el reenvio: el plugin (donde estan los avisos), el API del CRM y el token del canal. */
export type DepsNotices = {
  wa: ServerPlugin;
  crmApi: string;
  canalToken: string;
  log: (evento: string, datos?: Record<string, unknown>) => void;
};

/** La espera entre intentos: 1 s, 5 s, 30 s, 5 min y 1 h (la ultima se repite). */
export const ESPERAS_MS = [1_000, 5_000, 30_000, 300_000, 3_600_000];

/** Cuantos intentos se dan antes de dejar un aviso (el CRM no lo reconoce nunca). */
export const INTENTOS_MAXIMOS = 12;

/** Lo que se espera a que el CRM conteste: una peticion colgada no puede parar el reenvio. */
const TIMEOUT_MS = 10_000;

/** Lo que devuelve una pasada del reenvio. */
export type NoticeResult = {
  entregados: number;
  pendientes: number;
  descartados: number;
  /** Lo que le falta al bot para entregar (si falta algo): el reenvío queda en pausa, sin reintentar en bucle. */
  missing: MissingConfig[];
  /** Los avisos que NO se pudieron entregar en esta pasada (por eso el CRM no los pudo recibir). */
  failed: number;
  /** El motivo del primer fallo de entrega (el que se avisa y se reporta al CRM). */
  deliveryReason: string | null;
};

/** Cuando se vuelve a intentar un aviso (la espera segun los intentos que lleva). */
export function esperaDe(intentos: number): number {
  const i = Math.max(0, intentos - 1);
  return ESPERAS_MS[Math.min(i, ESPERAS_MS.length - 1)];
}

/**
 * UNA PASADA DEL REENVIO: le entrega al CRM los avisos que todavia no tiene.
 *
 * No se manda nada si no hay API configurada o no hay token del canal: el bot avisa una vez y sigue (los avisos
 * quedan guardados para cuando el CRM vuelva).
 */
export async function forwardNotices(deps: DepsNotices): Promise<NoticeResult> {
  const r: NoticeResult = { entregados: 0, pendientes: 0, descartados: 0, missing: [], failed: 0, deliveryReason: null };
  // SIN CONFIGURACION: no se intenta nada (ni una peticion) y se dice UNA vez por causa. Los avisos siguen
  // guardados: cuando la configuracion vuelva, se entregan (no se pierde ninguno).
  if (!deps.crmApi) {
    r.missing.push("missing_crm_url");
    return r;
  }
  if (!deps.canalToken) {
    r.missing.push("missing_channel_token");
    return r;
  }
  let avisos: WaNotice[];
  try {
    avisos = await deps.wa.pendingNotices(50);
  } catch (e) {
    r.failed = 1;
    r.deliveryReason = e instanceof Error ? e.message : String(e);
    return r;
  }
  for (const aviso of avisos) {
    if (!aviso.iphone) {
      r.pendientes++;
      await reintentar(deps, aviso, "no se sabe a que numero pertenece");
      continue;
    }
    try {
      const res = await fetch(`${deps.crmApi.replace(/\/+$/, "")}/bot/estado`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${deps.canalToken}` },
        body: JSON.stringify({
          canal: "whatsapp",
          icuenta: aviso.iphone,
          iexterno: aviso.wamid,
          estado: aviso.estado,
          ...(aviso.error ? { error: aviso.error.slice(0, 500) } : {}),
          fh: aviso.fh,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel();
        r.pendientes++;
        r.failed++;
        if (!r.deliveryReason) r.deliveryReason = `el CRM respondio ${res.status}`;
        // 400 y 422: el CRM contesto y no lo quiere. Lo demas (5xx, 401, 404...) es que ahora no puede atenderlo.
        await reintentar(deps, aviso, `el CRM respondio ${res.status}`, res.status !== 400 && res.status !== 422);
        continue;
      }
      const cuerpo = await res.json() as { ok?: boolean; motivo?: string };
      if (cuerpo.ok !== true) {
        // EL CRM NO LO RECONOCE (todavia no guardo el `wamid`): se reintenta, no se pierde.
        r.pendientes++;
        await reintentar(deps, aviso, cuerpo.motivo ?? "el CRM no lo reconocio");
        continue;
      }
      await deps.wa.markNotice(aviso.id, true, aviso.intentos, aviso.espera);
      r.entregados++;
    } catch (e) {
      r.pendientes++;
      r.failed++;
      if (!r.deliveryReason) r.deliveryReason = e instanceof Error ? e.message : String(e);
      await reintentar(deps, aviso, e instanceof Error ? e.message : String(e), true);
    }
  }
  return r;
}

/**
 * Un aviso que no se pudo entregar: cuenta el intento y programa el siguiente. Con el CRM caido (`down`) la cuenta no
 * pasa de la ultima espera: se reintenta cada hora hasta que vuelva y nunca se descarta por eso.
 */
async function reintentar(deps: DepsNotices, aviso: WaNotice, motivo: string, down = false): Promise<void> {
  const intentos = down ? Math.min(aviso.intentos + 1, Math.max(aviso.intentos, ESPERAS_MS.length)) : aviso.intentos + 1;
  if (intentos >= INTENTOS_MAXIMOS) {
    // El CRM no lo reconoce NUNCA: se deja (se registra y se ignora). No se reintenta para siempre.
    await deps.wa.markNotice(aviso.id, true, intentos, aviso.espera);
    deps.log("estado_descartado", { wamid: aviso.wamid, estado: aviso.estado, intentos, motivo });
    return;
  }
  const espera = new Date(Date.now() + esperaDe(intentos)).toISOString();
  await deps.wa.markNotice(aviso.id, false, intentos, espera);
  deps.log("estado_reintentado", { wamid: aviso.wamid, estado: aviso.estado, intentos, motivo, espera });
}
