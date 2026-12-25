/**
 * Plugin de WhatsApp del bot (lado servidor): los comportamientos del gateway como verbos.
 *
 * QUÉ GARANTIZA (lo observable):
 * - `registrarEntrante` es IDEMPOTENTE por `wamid`: un reintento de Meta devuelve `nuevo: false` y no duplica nada.
 * - `abrirConversacion` reusa la conversación abierta del contacto con ESE número mientras su ventana de 24 h siga
 *   vigente (cada entrante la extiende); vencida, la cierra y abre otra. Un saliente nunca abre ni extiende ventana.
 * - `actualizarEstado` traduce `sent`/`delivered`/`read`/`failed` y nunca retrocede (un `delivered` tardío no pisa
 *   un `read`).
 * - `historial` da los turnos (user/assistant) en orden cronológico para el modelo.
 * - `procesarWebhook` recorre el JSON de Meta: guarda el evento crudo, los entrantes y los estados.
 * - `seed()` crea las tablas en el motor que sea (SQLite, PostgreSQL, PGlite, D1…) y deja creadas las apps y los
 *   números de `cfg`: cambiar de base es volver a correr el seed.
 *
 * ```ts
 * const wa = crearWhatsapp({ db, cfg: { apps: [{ slug: "chat", nombre: "Chat" }], numeros: [{ iphone: "1522115044307992", app: "chat" }] } });
 * await wa.seed();
 * const { nuevos } = await wa.procesarWebhook(JSON.parse(cuerpoCrudo));
 * ```
 */
import { Obj, ValidationError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ExtraRouteInput, ServerPlugin, ServerPluginDef, ServerPluginRuntime } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ahora, ctrl, fila, guardar, idNuevo, ms, porPk, validado } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { whatsappPlugin } from "./index.ts";
import {
  STATES_META,
  ORDER_STATES,
  WINDOW_HOURS,
  type WhatsappVerbs,
  type WaApp,
  type WaAppInput,
  type WaAssignmentInput,
  type WaContact,
  type WaConversation,
  type WaIncoming,
  type WaIncomingInput,
  type WaStateInput,
  type WaNotice,
  type WaNoticeInput,
  type WaEvent,
  type WaMessage,
  type WaNumber,
  type WaNumberInput,
  type WaOutgoingInput,
  type WaTurn,
  type WaWebhook,
  type WhatsappConfig,
  ZWaApp,
  ZWaAssignment,
  ZWaNotice,
  ZWaIncoming,
  ZWaState,
  ZWaNumber,
  ZWaOutgoing,
  ZWhatsappConfig,
} from "./schemas.ts";

export * from "./index.ts";

/** La configuración del plugin (con los valores por defecto del Zod). */
const cfgOf = (plugin: ServerPlugin): WhatsappConfig => (plugin.cfg ?? {}) as WhatsappConfig;

/** Alta o cambio de una app (contrato, perfil del bot, autorespuesta). */
async function vincularApp(plugin: ServerPlugin, input: WaAppInput): Promise<WaApp> {
  const d = validado<WaAppInput>(ZWaApp, input);
  const previa = await porPk<WaApp>(plugin, "apps", { slug: d.slug });
  const data: Record<string, unknown> = { nombre: d.nombre ?? previa?.nombre ?? d.slug, fhcre: previa?.fhcre ?? ahora() };
  for (const k of ["perfil", "contrato", "jconfig", "bautorespuesta", "bactivo"] as const) if (d[k] !== undefined) data[k] = d[k];
  if (!previa) data["bautorespuesta"] ??= true;
  if (!previa) data["bactivo"] ??= true;
  return await guardar<WaApp>(plugin, "apps", { slug: d.slug }, data);
}

/** Vincula (o mueve) un número a una app existente: vincular otro número es solo esto. */
async function vincularNumber(plugin: ServerPlugin, input: WaNumberInput): Promise<WaNumber> {
  const d = validado<WaNumberInput>(ZWaNumber, input);
  if (!(await porPk<WaApp>(plugin, "apps", { slug: d.app }))) throw new ValidationError(`La app "${d.app}" no existe: créala antes de vincularle un número`);
  const previo = await porPk<WaNumber>(plugin, "numeros", { iphone: d.iphone });
  const data: Record<string, unknown> = { app: d.app, fhcre: previo?.fhcre ?? ahora() };
  for (const k of ["display", "nombre", "tipo", "bactivo"] as const) if (d[k] !== undefined) data[k] = d[k];
  if (!previo) data["tipo"] ??= "prueba";
  if (!previo) data["bactivo"] ??= true;
  return await guardar<WaNumber>(plugin, "numeros", { iphone: d.iphone }, data);
}

/**
 * SEMBRA un número (lo que hace el arranque con el `app.yml` y el `secrets.json`).
 *
 * POR QUÉ NO PISA: la asignación de un número es un DATO CALIENTE (se cambia en caliente, sin reiniciar). Si la fila
 * ya existe, su app se respeta: un `app.yml` que declara el número NO pisa lo que ya se cambió en caliente. Solo se
 * rellenan los datos que faltaban (el teléfono visible y el nombre).
 */
async function sembrarNumber(plugin: ServerPlugin, input: WaNumberInput): Promise<WaNumber> {
  const d = validado<WaNumberInput>(ZWaNumber, input);
  const previo = await porPk<WaNumber>(plugin, "numeros", { iphone: d.iphone });
  if (!previo) return await vincularNumber(plugin, d);
  const data: Record<string, unknown> = {};
  if (!previo.display && d.display) data["display"] = d.display;
  if (!previo.nombre && d.nombre) data["nombre"] = d.nombre;
  // El tipo solo sube (prueba → producción): el `secrets.json` es la autoridad de qué es de producción.
  if (d.tipo === "produccion" && previo.tipo !== "produccion") data["tipo"] = "produccion";
  if (!Object.keys(data).length) return previo;
  return await guardar<WaNumber>(plugin, "numeros", { iphone: d.iphone }, data);
}

/**
 * ASIGNA (o mueve) la app de un número, EN CALIENTE: es el cambio que hace el bot cuando le piden mover un número.
 *
 * - La app tiene que existir: si no, se rechaza (no se guarda una asignación imposible).
 * - No toca el resto de los datos del número (teléfono visible, nombre, tipo).
 */
async function asignarNumber(plugin: ServerPlugin, input: WaAssignmentInput): Promise<WaNumber> {
  const d = validado<WaAssignmentInput>(ZWaAssignment, input);
  const app = String(d.app ?? "").trim();
  if (!app) throw new ValidationError("Hace falta la app del número (la genérica, si se deja sin app asignada)");
  if (!(await porPk<WaApp>(plugin, "apps", { slug: app }))) throw new ValidationError(`La app "${app}" no existe: no se puede asignar`);
  const previo = await porPk<WaNumber>(plugin, "numeros", { iphone: d.iphone });
  const data: Record<string, unknown> = { app, fhcre: previo?.fhcre ?? ahora() };
  if (d.display !== undefined) data["display"] = d.display;
  if (d.nombre !== undefined) data["nombre"] = d.nombre;
  if (d.tipo !== undefined) data["tipo"] = d.tipo;
  if (d.activa !== undefined) data["bactivo"] = d.activa;
  if (!previo) data["tipo"] ??= "prueba";
  if (!previo) data["bactivo"] ??= true;
  return await guardar<WaNumber>(plugin, "numeros", { iphone: d.iphone }, data);
}

/** Los números activos. */
async function numbers(plugin: ServerPlugin): Promise<WaNumber[]> {
  return (await ctrl(plugin, "numeros").query({ where: { bactivo: true }, orderBy: ["iphone"] } as never)).map(fila) as WaNumber[];
}

/** TODOS los números (también los desactivados): la tabla de asignación completa. */
async function numbersAll(plugin: ServerPlugin): Promise<WaNumber[]> {
  return (await ctrl(plugin, "numeros").query({ orderBy: ["iphone"] } as never)).map(fila) as WaNumber[];
}

/** La fila de un número (su asignación), esté activa o no. */
async function phone(plugin: ServerPlugin, iphone: string): Promise<WaNumber | null> {
  return await porPk<WaNumber>(plugin, "numeros", { iphone });
}

/** La app con ese slug (la fila, esté activa o no; `null` si no existe). */
async function app(plugin: ServerPlugin, slug: string): Promise<WaApp | null> {
  return await porPk<WaApp>(plugin, "apps", { slug });
}

/** La app activa que atiende un número (null si el número no está vinculado o su app está inactiva). */
async function appOfNumber(plugin: ServerPlugin, iphone: string): Promise<WaApp | null> {
  const n = await porPk<WaNumber>(plugin, "numeros", { iphone });
  if (!n || !n.bactivo || !n.app) return null;
  const a = await porPk<WaApp>(plugin, "apps", { slug: n.app });
  return a && a.bactivo ? a : null;
}

/** El contacto de un `wa_id` (lo crea si no existe; refresca nombre y última actividad). */
async function contactOf(plugin: ServerPlugin, waid: string, name: string | null | undefined, fh: string): Promise<WaContact> {
  const c = ctrl(plugin, "contactos");
  const [previo] = (await c.query({ where: { waid }, pageSize: 1 } as never)).map(fila) as WaContact[];
  if (!previo) {
    const created: WaContact = { id: idNuevo(), waid, nombre: name ?? null, fhcre: fh, fhult: fh };
    await c.post(c.pojo(created));
    return created;
  }
  const cambio = { ...previo, nombre: name ?? previo.nombre, fhult: fh };
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Reusa la conversación abierta (ventana vigente, o sin ventana aún) o cierra la vencida y abre otra. */
async function openConversation(plugin: ServerPlugin, icontacto: string, iphone: string, incoming = true, fh?: string): Promise<WaConversation> {
  const c = ctrl(plugin, "conversaciones");
  const nowMs = fh ? ms(fh) : Date.now();
  const window = (cfgOf(plugin).ventanaHoras ?? WINDOW_HOURS) * 3600_000;
  const [current] = (await c.query({ where: { icontacto, iphone, estado: "abierta" }, orderBy: ["-id"], pageSize: 1 } as never)).map(fila) as WaConversation[];
  const vigente = !!current?.fhventana && ms(current.fhventana) > nowMs;
  if (current && (vigente || !incoming || !current.fhventana)) {
    if (!incoming) return current;
    const until = Math.max(current.fhventana ? ms(current.fhventana) : 0, nowMs + window);
    const cambio: WaConversation = { ...current, fhventana: new Date(until).toISOString(), fhult: new Date(Math.max(nowMs, current.fhult ? ms(current.fhult) : 0)).toISOString() };
    await c.put(c.pojo(cambio));
    return cambio;
  }
  if (current) await c.put(c.pojo({ ...current, estado: "cerrada" }));
  const phone = await porPk<WaNumber>(plugin, "numeros", { iphone });
  const createdConv: WaConversation = { id: idNuevo(), icontacto, iphone, app: phone?.app || null, estado: "abierta", fhventana: incoming ? new Date(nowMs + window).toISOString() : null, fhabierta: new Date(nowMs).toISOString(), fhult: new Date(nowMs).toISOString() };
  await c.post(c.pojo(createdConv));
  return createdConv;
}

/** Un mensaje por su `wamid` (o null). */
async function porWamid(plugin: ServerPlugin, wamid: string): Promise<WaMessage | null> {
  const [m] = (await ctrl(plugin, "mensajes").query({ where: { wamid }, pageSize: 1 } as never)).map(fila) as WaMessage[];
  return m ?? null;
}

/** El resultado de un entrante ya guardado (reintento de Meta): mismas filas, `nuevo: false`. */
async function repetido(plugin: ServerPlugin, message: WaMessage): Promise<WaIncoming> {
  const conversacion = (await porPk<WaConversation>(plugin, "conversaciones", { id: message.iconversacion }))!;
  const contact = (await porPk<WaContact>(plugin, "contactos", { id: conversacion.icontacto }))!;
  return { nuevo: false, mensaje: message, conversacion, contacto: contact, app: await appOfNumber(plugin, conversacion.iphone) };
}

/**
 * EL TELÉFONO VISIBLE DEL NÚMERO: el webhook lo dice (`metadata.display_phone_number`).
 *
 * Si el número todavía no lo tenía guardado, se guarda: así el estado de los números muestra de dónde sale cada
 * uno (con su teléfono y su nombre) sin tener que preguntarle a Meta otra vez.
 *
 * Y si el número NO ESTÁ en la tabla, se registra con la app GENÉRICA (la que lo atiende mientras no se le
 * asigne otra): así aparece en el estado y se le puede asignar una app de inmediato. Sin la app genérica
 * configurada, el número no se registra (la columna `app` no puede quedar vacía).
 *
 * NUNCA ROMPE EL MENSAJE: si el registro falla (la base va ocupada, la app genérica no está…), el mensaje se sigue
 * guardando y respondiendo: registrar un número es un extra, no la condición para atender a alguien.
 */
async function anotarDisplay(plugin: ServerPlugin, iphone: string, display: string | undefined | null): Promise<void> {
  try {
    const tel = String(display ?? "").trim().slice(0, 40);
    const n = await porPk<WaNumber>(plugin, "numeros", { iphone });
    if (n) {
      if (tel && !n.display) await guardar<WaNumber>(plugin, "numeros", { iphone }, { display: tel });
      return;
    }
    const generic = String(cfgOf(plugin).appGenerica ?? "").trim();
    if (!generic) return;
    if (!(await porPk<WaApp>(plugin, "apps", { slug: generic }))) return;
    await guardar<WaNumber>(plugin, "numeros", { iphone }, { app: generic, display: tel || null, tipo: "prueba", bactivo: true, fhcre: ahora() });
  } catch {
    // El registro del número es un extra: si falla, el mensaje sigue su camino (nadie se queda mudo).
  }
}

/** Guarda un entrante UNA sola vez por `wamid`; abre o reusa la conversación y extiende su ventana. */
async function registrarIncoming(plugin: ServerPlugin, input: WaIncomingInput): Promise<WaIncoming> {
  const d = validado<WaIncomingInput>(ZWaIncoming, input);
  const fh = d.fh ?? ahora();
  const previo = await porWamid(plugin, d.wamid);
  if (previo) return await repetido(plugin, previo);
  const contact = await contactOf(plugin, d.waid, d.nombre, fh);
  await anotarDisplay(plugin, d.iphone, d.display);
  const conversacion = await openConversation(plugin, contact.id, d.iphone, true, fh);
  const message: WaMessage = { id: idNuevo(), wamid: d.wamid, iconversacion: conversacion.id, direccion: "entrante", tipo: d.tipo ?? "text", texto: d.texto ?? null, estado: "recibido", error: null, jpayload: d.payload ?? null, fhcre: fh, fhestado: fh };
  const c = ctrl(plugin, "mensajes");
  try {
    await c.post(c.pojo(message));
  } catch (e) {
    // Dos entregas simultáneas del mismo wamid: la segunda choca con el UNIQUE y se trata como repetida.
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return await repetido(plugin, ya);
    throw e;
  }
  return { nuevo: true, mensaje: message, conversacion, contacto: contact, app: await appOfNumber(plugin, d.iphone) };
}

/** Guarda un saliente (enviado con `wamid`, `pendiente` sin él, o `fallido` con su `error`). Idempotente por `wamid`. */
async function saveOutgoing(plugin: ServerPlugin, input: WaOutgoingInput): Promise<WaMessage> {
  const d = validado<WaOutgoingInput>(ZWaOutgoing, input);
  if (d.wamid) {
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return ya;
  }
  const conv = await porPk<WaConversation>(plugin, "conversaciones", { id: d.iconversacion });
  if (!conv) throw new ValidationError(`La conversación "${d.iconversacion}" no existe`);
  const fh = ahora();
  const message: WaMessage = { id: idNuevo(), wamid: d.wamid ?? null, iconversacion: d.iconversacion, direccion: "saliente", tipo: d.tipo ?? "text", texto: d.texto ?? null, estado: d.estado ?? (d.wamid ? "enviado" : "pendiente"), error: d.error ?? null, jpayload: d.payload ?? null, fhcre: fh, fhestado: fh };
  const c = ctrl(plugin, "mensajes");
  await c.post(c.pojo(message));
  const cc = ctrl(plugin, "conversaciones");
  await cc.put(cc.pojo({ ...conv, fhult: fh }));
  return message;
}

/**
 * LA TRANSCRIPCIÓN DE UNA NOTA DE VOZ: se guarda como el TEXTO del mensaje (lo que se oyó).
 *
 * POR QUÉ: el historial que ve el modelo solo lee los mensajes con texto (`historial`). Sin la transcripción
 * guardada, la nota de voz no cuenta como turno: el bot contestaría al mensaje anterior (o a nada).
 *
 * NO TOCA NADA MÁS: el tipo sigue siendo el del medio (`audio`) y el JSON crudo se queda: el historial ya
 * tiene el texto y el tipo dice de dónde salió.
 */
async function anotarTranscripcion(plugin: ServerPlugin, id: string, text: string): Promise<WaMessage | null> {
  const t = String(text ?? "").trim();
  if (!id || !t) return null;
  const m = await porPk<WaMessage>(plugin, "mensajes", { id });
  if (!m) return null;
  const cambio: WaMessage = { ...m, texto: t };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Traduce el estado de Meta y lo aplica sin retroceder; null si el `wamid` no es nuestro. */
async function updateState(plugin: ServerPlugin, input: WaStateInput): Promise<WaMessage | null> {
  const d = validado<WaStateInput>(ZWaState, input);
  const m = await porWamid(plugin, d.wamid);
  if (!m) return null;
  const state = STATES_META[d.status] ?? "fallido";
  if (ORDER_STATES[state] < ORDER_STATES[m.estado]) return m;
  const cambio: WaMessage = { ...m, estado: state, error: d.error ?? m.error, fhestado: d.fh ?? ahora() };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Los estados de Meta que son AVISO DE UN MENSAJE NUESTRO (los que se le delivered al CRM). */
const NOTICE_STATES: Record<string, WaNotice["estado"]> = { sent: "enviado", delivered: "entregado", read: "leido", failed: "fallido" };

/**
 * EL IDENTIFICADOR DE UN AVISO DE ESTADO: el mismo aviso da siempre el mismo id (asi se guarda UNA vez).
 *
 * Es el hash de `wamid|estado|hora`: dos avisos del mismo mensaje con estados distintos son distintos, y un
 * aviso repetido (Meta reintenta el webhook) es el mismo.
 */
async function noticeId(wamid: string, estado: string, fh: string): Promise<string> {
  // SHA-256 (128 bits): con un hash corto, dos avisos distintos acaban coincidiendo y uno se pierde.
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${wamid}|${estado}|${fh}`)));
  return `e${[...bytes.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * GUARDA UN AVISO DE ESTADO DE META (uno por aviso: cada paso tiene su hora).
 *
 * Un aviso repetido NO crea otra fila (el id es el mismo): asi el reenvio al CRM no duplica nada y el aviso
 * conserva si el CRM ya lo tiene.
 */
async function registerNotice(plugin: ServerPlugin, input: WaNoticeInput): Promise<WaNotice> {
  const d = validado<WaNoticeInput>(ZWaNotice, input);
  const fh = d.fh ?? ahora();
  const id = await noticeId(d.wamid, d.estado, fh);
  const previous = await porPk<WaNotice>(plugin, "estados", { id });
  if (previous) return previous;
  const row: WaNotice = {
    id,
    wamid: d.wamid,
    estado: d.estado,
    error: d.error ?? null,
    fh,
    fhcre: ahora(),
    iphone: d.iphone ?? null,
    intentos: 0,
    espera: ahora(),
    entregado: false,
    fhultimo: null,
  };
  await guardar<WaNotice>(plugin, "estados", { id }, row as unknown as Record<string, unknown>);
  return row;
}

/** Los avisos de estado que el CRM todavia no tiene (los que hay que reenviarle). */
async function pendingNotices(plugin: ServerPlugin, limite = 50): Promise<WaNotice[]> {
  // La espera se filtra EN LA CONSULTA: si no, los que estan esperando llenan el lote y los nuevos no salen nunca.
  return (await ctrl(plugin, "estados").query({ where: { entregado: false, espera: { lte: ahora() } }, orderBy: ["fhcre"], pageSize: Math.min(Math.max(limite, 1), 200) } as never)).map(fila) as WaNotice[];
}

/** Cambia el estado de un aviso de estado (entregado al CRM, intentos y espera del siguiente reintento). */
async function markNotice(plugin: ServerPlugin, id: string, entregado: boolean, intentos: number, espera: string): Promise<WaNotice | null> {
  const previous = await porPk<WaNotice>(plugin, "estados", { id });
  if (!previous) return null;
  const fhultimo = ahora();
  await guardar<WaNotice>(plugin, "estados", { id }, { entregado, intentos, espera, fhultimo } as unknown as Record<string, unknown>);
  return { ...previous, entregado, intentos, espera, fhultimo };
}

/** Los últimos `max` turnos con texto de una conversación, en orden cronológico (entrante = user). */
async function history(plugin: ServerPlugin, iconversacion: string, max?: number): Promise<WaTurn[]> {
  const tope = Math.min(Math.max(max ?? cfgOf(plugin).historial ?? 20, 1), 200);
  const rows = (await ctrl(plugin, "mensajes").query({ where: { iconversacion }, orderBy: ["-id"], pageSize: tope } as never)).map(fila) as WaMessage[];
  return rows.filter((m) => m.texto).reverse().map((m) => ({ role: m.direccion === "entrante" ? "user" : "assistant", content: String(m.texto), fh: m.fhcre }));
}

/** ¿Se puede mandar texto libre? (ventana de servicio vigente). Fuera de ella solo van plantillas. */
async function windowOpen(plugin: ServerPlugin, iconversacion: string, fh?: string): Promise<boolean> {
  const conv = await porPk<WaConversation>(plugin, "conversaciones", { id: iconversacion });
  if (!conv?.fhventana || conv.estado !== "abierta") return false;
  return ms(conv.fhventana) > (fh ? ms(fh) : Date.now());
}

/** Guarda el evento crudo del webhook (todo lo que llega, para auditar y reprocesar). */
async function registrarEvent(plugin: ServerPlugin, field: string, payload: unknown, iphone?: string | null): Promise<WaEvent> {
  const c = ctrl(plugin, "eventos");
  const e: WaEvent = { id: idNuevo(), iphone: iphone ?? null, campo: String(field || "desconocido").slice(0, 60), jpayload: payload ?? null, fhcre: ahora() };
  await c.post(c.pojo(e));
  return e;
}

/** El texto legible de un mensaje de Meta (texto, botón, lista, pie de foto, reacción o ubicación). */
function textOf(m: Record<string, any>): string | null {
  const t = m["text"]?.body ?? m["button"]?.text ?? m["interactive"]?.button_reply?.title ?? m["interactive"]?.list_reply?.title ?? m["image"]?.caption ?? m["video"]?.caption ?? m["document"]?.caption ?? m["reaction"]?.emoji ?? m["location"]?.name ?? null;
  return t === null || t === undefined ? null : String(t);
}

/** Fecha ISO de un `timestamp` de Meta (segundos); ahora si no viene o no es válido. */
function fhOf(ts: unknown): string {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : ahora();
}

/** Recorre el JSON del webhook de Meta: evento crudo por cambio, entrantes (idempotentes) y estados. */
async function procesarWebhook(plugin: ServerPlugin, payload: unknown): Promise<WaWebhook> {
  const r: WaWebhook = { nuevos: [], entrantes: 0, estados: 0, eventos: 0 };
  const inputs = ((payload as { entry?: unknown[] } | null)?.entry ?? []) as Record<string, any>[];
  for (const entry of inputs) {
    for (const change of (entry?.["changes"] ?? []) as Record<string, any>[]) {
      const value = (change?.["value"] ?? {}) as Record<string, any>;
      const iphone = value["metadata"]?.phone_number_id ? String(value["metadata"].phone_number_id) : null;
      await registrarEvent(plugin, String(change?.["field"] ?? "desconocido"), value, iphone);
      r.eventos++;
      const contacts = (value["contacts"] ?? []) as Record<string, any>[];
      for (const m of (value["messages"] ?? []) as Record<string, any>[]) {
        if (!iphone || !m?.["from"] || !m?.["id"]) continue;
        const contact = contacts.find((x) => x?.["wa_id"] === m["from"]) ?? contacts[0];
        const e = await registrarIncoming(plugin, { iphone, waid: String(m["from"]), wamid: String(m["id"]), nombre: contact?.["profile"]?.name ?? null, tipo: String(m["type"] ?? "text"), texto: textOf(m), payload: m, fh: fhOf(m["timestamp"]), display: value["metadata"]?.["display_phone_number"] ?? null });
        r.entrantes++;
        if (e.nuevo) r.nuevos.push(e);
      }
      for (const s of (value["statuses"] ?? []) as Record<string, any>[]) {
        if (!s?.["id"] || !s?.["status"]) continue;
        const err = (s["errors"] ?? [])[0] as Record<string, any> | undefined;
        const fh = fhOf(s["timestamp"]);
        const reason = err ? `${err["code"] ?? ""} ${err["title"] ?? err["message"] ?? ""}`.trim() : null;
        await updateState(plugin, { wamid: String(s["id"]), status: String(s["status"]), error: reason, fh });
        // EL AVISO SE GUARDA UNO POR UNO (con su hora de Meta): el CRM lo quiere saber de cada paso, no solo del
        // ultimo. Un aviso repetido no crea otra fila.
        // Un estado que Meta estrene (o `deleted`, `warning`) NO es un fallo: no se le cuenta al CRM.
        const notice = NOTICE_STATES[String(s["status"])];
        if (notice) await registerNotice(plugin, { wamid: String(s["id"]), estado: notice, error: reason, fh, iphone });
        r.estados++;
      }
    }
  }
  return r;
}

/** Las últimas conversaciones (de un número o de todos), por última actividad. */
async function conversaciones(plugin: ServerPlugin, iphone?: string, limite = 50): Promise<WaConversation[]> {
  const where: Record<string, unknown> = {};
  if (iphone) where["iphone"] = iphone;
  return (await ctrl(plugin, "conversaciones").query({ where, orderBy: ["-fhult"], pageSize: Math.min(Math.max(limite, 1), 200) } as never)).map(fila) as WaConversation[];
}

/** JSON del server de WhatsApp: `whatsappPlugin` + handlers + verbos de servidor + seed con la configuración. */
export const whatsappServer: ServerPluginDef = Obj.insert(whatsappPlugin, {
  cfg: ZWhatsappConfig,
  entities: {
    conversaciones: { indexes: [{ columns: ["icontacto", "iphone", "estado"], name: "ix_whatsapp_conversaciones_contacto" }] },
    mensajes: { indexes: [{ columns: ["iconversacion", "id"], name: "ix_whatsapp_mensajes_conversacion" }] },
  },
  irregularPaths: {
    conversaciones: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaConversation[]> {
        return await conversaciones(this, i.query.get("iphone") ?? undefined, Number(i.query.get("limite") ?? 50) || 50);
      },
    },
    historial: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaTurn[]> {
        const iconversacion = i.query.get("iconversacion");
        if (!iconversacion) throw new ValidationError("Falta `iconversacion`");
        return await history(this, iconversacion, Number(i.query.get("max") ?? 0) || undefined);
      },
    },
    vincular: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaNumber> {
        return await vincularNumber(this, i.body as WaNumberInput);
      },
    },
  },
  /** En el server, los verbos son métodos directos (sin HTTP): sustituyen a los `ops` de cliente. */
  setup(this: ServerPlugin) {
    const v: WhatsappVerbs = {
      vincularApp: (input) => vincularApp(this, input),
      vincularNumero: (input) => vincularNumber(this, input),
      numeros: () => numbers(this),
      numerosTodos: () => numbersAll(this),
      numero: (iphone) => phone(this, iphone),
      app: (slug) => app(this, slug),
      asignarNumero: (input) => asignarNumber(this, input),
      appDeNumero: (iphone) => appOfNumber(this, iphone),
      registrarEntrante: (input) => registrarIncoming(this, input),
      abrirConversacion: (icontacto, iphone, incoming, fh) => openConversation(this, icontacto, iphone, incoming, fh),
      guardarSaliente: (input) => saveOutgoing(this, input),
      anotarTranscripcion: (id, text) => anotarTranscripcion(this, id, text),
      actualizarEstado: (input) => updateState(this, input),
      historial: (iconversacion, max) => history(this, iconversacion, max),
      ventanaAbierta: (iconversacion, fh) => windowOpen(this, iconversacion, fh),
      registrarEvento: (field, payload, iphone) => registrarEvent(this, field, payload, iphone),
      registerNotice: (input) => registerNotice(this, input),
      pendingNotices: (limite) => pendingNotices(this, limite),
      markNotice: (id, entregado, intentos, espera) => markNotice(this, id, entregado, intentos, espera),
      procesarWebhook: (payload) => procesarWebhook(this, payload),
      conversaciones: (iphone, limite) => conversaciones(this, iphone, limite),
    };
    Object.assign(this, v);
  },
  /** Crea sus tablas (y les suma columnas nuevas) en cualquier motor y deja creadas las apps y números de `cfg`. */
  async seed(this: ServerPlugin) {
    for (const c of this.list) {
      await c.seed();
      await c.syncSchema({ keepExtra: true });
    }
    const cfg = cfgOf(this);
    for (const a of cfg.apps ?? []) await vincularApp(this, a);
    // La siembra RESPETA la asignación que ya está en caliente: un app.yml que declara el número no lo pisa.
    for (const n of cfg.numeros ?? []) await sembrarNumber(this, n);
  },
}) as ServerPluginDef;

/** `createServer(whatsappServer, runtime)` con los verbos tipados. */
export function createWhatsapp(runtime: ServerPluginRuntime): ServerPlugin & WhatsappVerbs {
  return createServer(whatsappServer, runtime) as ServerPlugin & WhatsappVerbs;
}
