/**
 * EL PERFIL EMBEBIDO DEL CLIENTE: el «embebedor de usuarios» del CRM (plugin `embeddings` de DER, perfiles en
 * `embeddings_usuarios`), por las rutas del canal de api-crm (`bot/perfil`, token del canal).
 *
 * QUÉ GARANTIZA:
 *   - ALIMENTAR (`POST bot/perfil`): cada mensaje del cliente se embebe en su perfil (vector multilingüe bge-m3: lo
 *     que pide, consulta o repite, en el idioma que sea; sin listas de frases) y las PREFERENCIAS que da el sistema
 *     (lo que cotizó, la marca de riesgo) se mezclan con las que ya había.
 *   - LEER (`GET bot/perfil`): lo que ya se sabe de la persona y las preferencias de los clientes PARECIDOS (para
 *     recomendar), nunca quiénes son. Va al prompt como contexto.
 *   - NUNCA rompe la conversación: si el CRM o el embebedor fallan, el turno sigue (y queda en el log).
 *   - La marca de riesgo (`riesgo`) se guarda en el perfil del sistema pero NO va al contexto de recomendación.
 */
import { log, logFailure } from "../core/log.ts";
import type { ClienteCrm } from "../payments/crm-api.ts";

/** Lo que el CRM sabe de una persona. */
export type ContextProfile = {
  preferencias: Record<string, unknown>;
  parecidos: { score: number; preferencias: Record<string, unknown> }[];
};

/** El cliente del perfil embebido. */
export type ClienteProfile = {
  hay: boolean;
  alimentar: (p: { telefono: string; iapp?: string | null; textos?: string[]; preferencias?: Record<string, unknown> }) => Promise<boolean>;
  leer: (phone: string) => Promise<ContextProfile | null>;
};

/** Claves internas que nunca van al contexto de recomendación. */
const INTERNAS = new Set(["riesgo", "ultima_app"]);

const plano = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

/** Las líneas de contexto para el prompt (vacío si no hay nada útil). */
export function contextDelProfile(c: ContextProfile | null): string[] {
  if (!c) return [];
  const lines: string[] = [];
  const propias = Object.entries(c.preferencias ?? {}).filter(([k]) => !INTERNAS.has(k));
  if (propias.length) lines.push(`Lo que ya se sabe de esta persona: ${propias.map(([k, v]) => `${k}: ${plano(v)}`).join("; ")}.`);
  const gustos = new Set<string>();
  for (const p of c.parecidos ?? []) {
    for (const [k, v] of Object.entries(p.preferencias ?? {})) if (!INTERNAS.has(k)) gustos.add(`${k}: ${plano(v)}`);
  }
  if (gustos.size) lines.push(`A clientes parecidos les gusta (para sugerir, sin inventar precios): ${[...gustos].slice(0, 6).join("; ")}.`);
  return lines;
}

/** Crea el cliente sobre el de la API. */
export function createClientProfile(crm: ClienteCrm): ClienteProfile {
  return {
    hay: crm.hay,
    async alimentar(p) {
      if (!crm.hay) return false;
      const texts = (p.textos ?? []).map((t) => String(t ?? "").trim().slice(0, 2000)).filter(Boolean);
      const preferencias = p.preferencias && Object.keys(p.preferencias).length ? p.preferencias : undefined;
      if (!texts.length && !preferencias) return false;
      try {
        await crm.pedir("/bot/perfil", { metodo: "POST", cuerpo: { telefono: p.telefono, ...(p.iapp ? { iapp: p.iapp } : {}), ...(texts.length ? { textos: texts } : {}), ...(preferencias ? { preferencias } : {}) } });
        return true;
      } catch (e) {
        logFailure("perfil_alimentar", e);
        return false;
      }
    },
    async leer(phone) {
      if (!crm.hay) return null;
      try {
        const r = await crm.pedir(`/bot/perfil?telefono=${encodeURIComponent(phone)}`);
        return { preferencias: r?.preferencias ?? {}, parecidos: Array.isArray(r?.parecidos) ? r.parecidos : [] };
      } catch (e) {
        log("perfil_sin_lectura", { error: e instanceof Error ? e.message.slice(0, 120) : String(e) });
        return null;
      }
    },
  };
}
