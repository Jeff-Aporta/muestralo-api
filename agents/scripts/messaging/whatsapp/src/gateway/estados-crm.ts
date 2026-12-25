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
 *    se deja (se registra y se ignora): no se reintenta para siempre.
 *
 * LA HORA: la que mando Meta (`fh`), no la de llegada: es la hora real de cada paso.
 */
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/index.ts";
import type { WaEstado } from "../../plugin/whatsapp/schemas.ts";

/** Lo que necesita el reenvio: el plugin (donde estan los avisos), el API del CRM y el token del canal. */
export type DepsEstados = {
  wa: ServerPlugin;
  crmApi: string;
  canalToken: string;
  log: (evento: string, datos?: Record<string, unknown>) => void;
};

/** La espera entre intentos: 1 s, 5 s, 30 s, 5 min y 1 h (la ultima se repite). */
export const ESPERAS_MS = [1_000, 5_000, 30_000, 300_000, 3_600_000];

/** Cuantos intentos se dan antes de dejar un aviso (el CRM no lo reconoce nunca). */
export const INTENTOS_MAXIMOS = 12;

/** Lo que devuelve una pasada del reenvio. */
export type ResultadoEstados = { entregados: number; pendientes: number; descartados: number; error: string | null };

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
export async function pasarEstadosCrm(deps: DepsEstados): Promise<ResultadoEstados> {
  const r: ResultadoEstados = { entregados: 0, pendientes: 0, descartados: 0, error: null };
  if (!deps.crmApi || !deps.canalToken) {
    r.error = "sin API del CRM o sin token del canal: los avisos de estado no se pueden entregar";
    return r;
  }
  let avisos: WaEstado[];
  try {
    avisos = await deps.wa.estadosPendientes(50);
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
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
      });
      if (!res.ok) {
        await res.body?.cancel();
        r.pendientes++;
        await reintentar(deps, aviso, `el CRM respondio ${res.status}`);
        continue;
      }
      const cuerpo = await res.json() as { ok?: boolean; motivo?: string };
      if (cuerpo.ok !== true) {
        // EL CRM NO LO RECONOCE (todavia no guardo el `wamid`): se reintenta, no se pierde.
        r.pendientes++;
        await reintentar(deps, aviso, cuerpo.motivo ?? "el CRM no lo reconocio");
        continue;
      }
      await deps.wa.marcarEstado(aviso.id, true, aviso.intentos, aviso.espera);
      r.entregados++;
    } catch (e) {
      r.pendientes++;
      await reintentar(deps, aviso, e instanceof Error ? e.message : String(e));
    }
  }
  return r;
}

/** Un aviso que no se pudo entregar: cuenta el intento y programa el siguiente. */
async function reintentar(deps: DepsEstados, aviso: WaEstado, motivo: string): Promise<void> {
  const intentos = aviso.intentos + 1;
  if (intentos >= INTENTOS_MAXIMOS) {
    // El CRM no lo reconoce NUNCA: se deja (se registra y se ignora). No se reintenta para siempre.
    await deps.wa.marcarEstado(aviso.id, true, intentos, aviso.espera);
    deps.log("estado_descartado", { wamid: aviso.wamid, estado: aviso.estado, intentos, motivo });
    return;
  }
  const espera = new Date(Date.now() + esperaDe(intentos)).toISOString();
  await deps.wa.marcarEstado(aviso.id, false, intentos, espera);
  deps.log("estado_reintentado", { wamid: aviso.wamid, estado: aviso.estado, intentos, motivo, espera });
}
