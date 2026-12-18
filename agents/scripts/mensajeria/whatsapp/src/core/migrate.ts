/**
 * Migra los SQLite del servicio anterior (`dsh-chat-assistant/apps/<slug>/db/<slug>.sqlite`: tablas contactos,
 * conversaciones, mensajes, eventos_webhook) a las tablas `whatsapp_*` del plugin de este bot. Idempotente: los ids
 * nuevos salen de la fecha original + un hash del origen, así que correrlo dos veces no duplica nada.
 *
 *   deno task migrar <slug>=<ruta.sqlite> [<slug>=<ruta.sqlite>…]
 */
import { DatabaseSync } from "node:sqlite";
import { dirname } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { ESTADOS_WA } from "../../plugin/whatsapp/schemas.ts";
import { cargarApps } from "../gateway/apps.ts";
import { cfgDePlugin } from "../gateway/apps.ts";
import { cargarConfig } from "./config.ts";
import { cargarSecretos } from "./config.ts";
import { log } from "./log.ts";
import type { PluginWhatsapp } from "./schemas.ts";

/** `datetime('now')` de SQLite (UTC sin zona) → ISO. */
function isoDe(v: unknown): string {
  if (!v) return new Date().toISOString();
  const s = String(v);
  const t = Date.parse(/T|Z$/.test(s) ? s : `${s.replace(" ", "T")}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

/** Id ordenable (como los del plugin) pero determinista: fecha original + hash del origen. */
async function idDe(fh: string, origen: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(origen));
  const hex = [...new Uint8Array(h)].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${Date.parse(fh).toString(36).padStart(9, "0")}${hex}`;
}

const json = (v: unknown): unknown => {
  if (v === null || v === undefined) return null;
  try {
    return JSON.parse(String(v));
  } catch {
    return String(v);
  }
};

/** Inserta si no existe (por PK). Devuelve true si insertó. */
async function insertar(wa: PluginWhatsapp, entidad: string, fila: Record<string, unknown>, pk: Record<string, unknown>): Promise<boolean> {
  const c = wa.controllers[entidad]!;
  if (await c.get(c.pojo(pk), { include: {} } as never)) return false;
  await c.post(c.pojo(fila));
  return true;
}

/** Migra un SQLite viejo de la app `slug`. Devuelve cuántas filas nuevas entraron por tabla. */
export async function migrar(wa: PluginWhatsapp, ruta: string, slug: string): Promise<Record<string, number>> {
  const viejo = new DatabaseSync(ruta, { readOnly: true });
  const n = { contactos: 0, conversaciones: 0, mensajes: 0, eventos: 0 };
  const numeros = new Map((await wa.numeros()).map((x) => [x.iphone, x.app]));
  // Un número sin app asignada ("" en la tabla) no da app: la conversación vieja se queda con la app que se migra.
  const appDe = (iphone: string): string => numeros.get(iphone) || slug;
  const contactos = new Map<number, string>();
  for (const c of viejo.prepare("SELECT * FROM contactos").all() as Record<string, any>[]) {
    const ctrl = wa.controllers["contactos"]!;
    const [ya] = (await ctrl.query({ where: { waid: String(c.wa_id) }, pageSize: 1 } as never)).map((p: any) => p.toJSON());
    if (ya) {
      contactos.set(Number(c.id), String(ya.id));
      continue;
    }
    const fh = isoDe(c.creado_en);
    const id = await idDe(fh, `contacto:${c.wa_id}`);
    if (await insertar(wa, "contactos", { id, waid: String(c.wa_id), nombre: c.nombre ?? null, fhcre: fh, fhult: fh }, { id })) n.contactos++;
    contactos.set(Number(c.id), id);
  }
  const convs = new Map<number, string>();
  for (const v of viejo.prepare("SELECT c.*, (SELECT MAX(creado_en) FROM mensajes m WHERE m.conversacion_id = c.id) AS ultimo FROM conversaciones c").all() as Record<string, any>[]) {
    const fh = isoDe(v.abierta_en);
    const id = await idDe(fh, `conversacion:${slug}:${v.id}`);
    const iphone = String(v.wa_phone_id ?? "");
    const fila = { id, icontacto: contactos.get(Number(v.contacto_id)) ?? "", iphone, app: appDe(iphone), estado: v.estado === "cerrada" ? "cerrada" : "abierta", fhventana: v.ventana_hasta ? isoDe(v.ventana_hasta) : null, fhabierta: fh, fhult: v.ultimo ? isoDe(v.ultimo) : fh };
    if (await insertar(wa, "conversaciones", fila, { id })) n.conversaciones++;
    convs.set(Number(v.id), id);
  }
  for (const m of viejo.prepare("SELECT * FROM mensajes ORDER BY id").all() as Record<string, any>[]) {
    if (m.wa_message_id) {
      const [ya] = await wa.controllers["mensajes"]!.query({ where: { wamid: String(m.wa_message_id) }, pageSize: 1 } as never);
      if (ya) continue;
    }
    const fh = isoDe(m.creado_en);
    const id = await idDe(fh, `mensaje:${slug}:${m.id}`);
    const estado = (ESTADOS_WA as readonly string[]).includes(String(m.estado)) ? String(m.estado) : m.direccion === "entrante" ? "recibido" : "enviado";
    const fila = { id, wamid: m.wa_message_id ?? null, iconversacion: convs.get(Number(m.conversacion_id)) ?? "", direccion: m.direccion === "saliente" ? "saliente" : "entrante", tipo: String(m.tipo ?? "text"), texto: m.texto ?? null, estado, error: null, jpayload: json(m.payload), fhcre: fh, fhestado: fh };
    if (await insertar(wa, "mensajes", fila, { id })) n.mensajes++;
  }
  for (const e of viejo.prepare("SELECT * FROM eventos_webhook ORDER BY id").all() as Record<string, any>[]) {
    const fh = isoDe(e.recibido_en);
    const id = await idDe(fh, `evento:${slug}:${e.id}`);
    const payload = json(e.payload) as Record<string, any> | null;
    const iphone = payload?.metadata?.phone_number_id ? String(payload.metadata.phone_number_id) : null;
    if (await insertar(wa, "eventos", { id, iphone, campo: String(e.campo ?? "desconocido"), jpayload: payload, fhcre: fh }, { id })) n.eventos++;
  }
  viejo.close();
  return n;
}

if (import.meta.main) {
  const sec = cargarSecretos();
  const cfg = cargarConfig(sec);
  await Deno.mkdir(dirname(cfg.db), { recursive: true });
  const db = sqliteDatabase(cfg.db);
  const wa = crearWhatsapp({ db, cfg: cfgDePlugin(cargarApps(cfg.appsDir), sec) });
  await wa.seed();
  for (const arg of Deno.args) {
    const [slug, ruta] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : ["", arg];
    log("migrado", { slug, ruta, nuevas: await migrar(wa, ruta, slug || "desconocida") });
  }
  await db.destroy();
}
