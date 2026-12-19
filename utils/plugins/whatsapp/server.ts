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
 * - `procesarWebhook` recorre el JSON de Meta: guarda el evento crudo, los entrantes y los estados. Lo que llega se
 *   valida con `ZMetaWebhook` ANTES de tocarlo: un payload que no es un webhook de Meta se rechaza con un 400.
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
import type { QuerySpec } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type {
  ExtraRouteInput,
  ServerPlugin,
  ServerPluginDef,
  ServerPluginRuntime,
} from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ahora, ctrl, idNuevo, ms, validado } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { rowPorPk, rowsOf, saveRow } from "../tables.ts";
import { whatsappPlugin } from "./index.ts";
import {
  STATES_META,
  type MetaMessage,
  type MetaValue,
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
  type WaEvent,
  type WaMessage,
  type WaNumber,
  type WaNumberInput,
  type WaOutgoingInput,
  type WaTurn,
  type WaWebhook,
  type WhatsappConfig,
  ZMetaWebhook,
  ZWaApp,
  ZWaAppRow,
  ZWaAssignment,
  ZWaContactRow,
  ZWaConversationRow,
  ZWaIncoming,
  ZWaState,
  ZWaMessageRow,
  ZWaNumber,
  ZWaNumberRow,
  ZWaOutgoing,
  ZWhatsappConfig,
} from "./schemas.ts";

export * from "./index.ts";

/** La configuración del plugin, ya validada (la del runtime, con los valores por defecto del Zod). */
const cfgOf = (plugin: ServerPlugin): WhatsappConfig => ZWhatsappConfig.parse(plugin.cfg ?? {});

/** Alta o cambio de una app (contrato, perfil del bot, autorespuesta). */
async function vincularApp(plugin: ServerPlugin, input: WaAppInput): Promise<WaApp> {
  const d = validado(ZWaApp, input);
  const previa = await rowPorPk(plugin, "apps", { slug: d.slug }, ZWaAppRow);
  const data: Record<string, unknown> = {
    nombre: d.nombre ?? previa?.nombre ?? d.slug,
    fhcre: previa?.fhcre ?? ahora(),
  };
  if (d.perfil !== undefined) data["perfil"] = d.perfil;
  if (d.contrato !== undefined) data["contrato"] = d.contrato;
  if (d.jconfig !== undefined) data["jconfig"] = d.jconfig;
  if (d.bautorespuesta !== undefined) data["bautorespuesta"] = d.bautorespuesta;
  if (d.bactivo !== undefined) data["bactivo"] = d.bactivo;
  if (!previa) data["bautorespuesta"] ??= true;
  if (!previa) data["bactivo"] ??= true;
  return saveRow(plugin, "apps", { slug: d.slug }, data, ZWaAppRow);
}

/** Vincula (o mueve) un número a una app existente: vincular otro número es solo esto. */
async function vincularNumber(plugin: ServerPlugin, input: WaNumberInput): Promise<WaNumber> {
  const d = validado(ZWaNumber, input);
  if (!(await rowPorPk(plugin, "apps", { slug: d.app }, ZWaAppRow))) {
    throw new ValidationError(`La app "${d.app}" no existe: créala antes de vincularle un número`);
  }
  const previo = await rowPorPk(plugin, "numeros", { iphone: d.iphone }, ZWaNumberRow);
  const data: Record<string, unknown> = { app: d.app, fhcre: previo?.fhcre ?? ahora() };
  if (d.display !== undefined) data["display"] = d.display;
  if (d.nombre !== undefined) data["nombre"] = d.nombre;
  if (d.tipo !== undefined) data["tipo"] = d.tipo;
  if (d.bactivo !== undefined) data["bactivo"] = d.bactivo;
  if (!previo) data["tipo"] ??= "prueba";
  if (!previo) data["bactivo"] ??= true;
  return saveRow(plugin, "numeros", { iphone: d.iphone }, data, ZWaNumberRow);
}

/**
 * SEMBRA un número (lo que hace el arranque con el `app.yml` y el `secrets.json`).
 *
 * POR QUÉ NO PISA: la asignación de un número es un DATO CALIENTE (se cambia en caliente, sin reiniciar). Si la fila
 * ya existe, su app se respeta: un `app.yml` que declara el número NO pisa lo que ya se cambió en caliente. Solo se
 * rellenan los datos que faltaban (el teléfono visible y el nombre).
 */
async function sembrarNumber(plugin: ServerPlugin, input: WaNumberInput): Promise<WaNumber> {
  const d = validado(ZWaNumber, input);
  const previo = await rowPorPk(plugin, "numeros", { iphone: d.iphone }, ZWaNumberRow);
  if (!previo) return vincularNumber(plugin, d);
  const data: Record<string, unknown> = {};
  if (!previo.display && d.display) data["display"] = d.display;
  if (!previo.nombre && d.nombre) data["nombre"] = d.nombre;
  // El tipo solo sube (prueba → producción): el `secrets.json` es la autoridad de qué es de producción.
  if (d.tipo === "produccion" && previo.tipo !== "produccion") data["tipo"] = "produccion";
  if (!Object.keys(data).length) return previo;
  return saveRow(plugin, "numeros", { iphone: d.iphone }, data, ZWaNumberRow);
}

/**
 * ASIGNA (o mueve) la app de un número, EN CALIENTE: es el cambio que hace el bot cuando le piden mover un número.
 *
 * - La app tiene que existir: si no, se rechaza (no se guarda una asignación imposible).
 * - No toca el resto de los datos del número (teléfono visible, nombre, tipo).
 */
async function asignarNumber(plugin: ServerPlugin, input: WaAssignmentInput): Promise<WaNumber> {
  const d = validado(ZWaAssignment, input);
  const app = d.app.trim();
  if (!app) throw new ValidationError("Hace falta la app del número (la genérica, si se deja sin app asignada)");
  if (!(await rowPorPk(plugin, "apps", { slug: app }, ZWaAppRow))) {
    throw new ValidationError(`La app "${app}" no existe: no se puede asignar`);
  }
  const previo = await rowPorPk(plugin, "numeros", { iphone: d.iphone }, ZWaNumberRow);
  const data: Record<string, unknown> = { app, fhcre: previo?.fhcre ?? ahora() };
  if (d.display !== undefined) data["display"] = d.display;
  if (d.nombre !== undefined) data["nombre"] = d.nombre;
  if (d.tipo !== undefined) data["tipo"] = d.tipo;
  if (d.activa !== undefined) data["bactivo"] = d.activa;
  if (!previo) data["tipo"] ??= "prueba";
  if (!previo) data["bactivo"] ??= true;
  return saveRow(plugin, "numeros", { iphone: d.iphone }, data, ZWaNumberRow);
}

/** Los números activos. */
function numbers(plugin: ServerPlugin): Promise<WaNumber[]> {
  const query: QuerySpec<WaNumber> = { where: { bactivo: true }, orderBy: ["iphone"] };
  return rowsOf(plugin, "numeros", query, ZWaNumberRow);
}

/** TODOS los números (también los desactivados): la tabla de asignación completa. */
function numbersAll(plugin: ServerPlugin): Promise<WaNumber[]> {
  const query: QuerySpec<WaNumber> = { orderBy: ["iphone"] };
  return rowsOf(plugin, "numeros", query, ZWaNumberRow);
}

/** La fila de un número (su asignación), esté activa o no. */
function phone(plugin: ServerPlugin, iphone: string): Promise<WaNumber | null> {
  return rowPorPk(plugin, "numeros", { iphone }, ZWaNumberRow);
}

/** La app con ese slug (la fila, esté activa o no; `null` si no existe). */
function app(plugin: ServerPlugin, slug: string): Promise<WaApp | null> {
  return rowPorPk(plugin, "apps", { slug }, ZWaAppRow);
}

/** La app activa que atiende un número (null si el número no está vinculado o su app está inactiva). */
async function appOfNumber(plugin: ServerPlugin, iphone: string): Promise<WaApp | null> {
  const n = await rowPorPk(plugin, "numeros", { iphone }, ZWaNumberRow);
  if (!n || !n.bactivo || !n.app) return null;
  const a = await rowPorPk(plugin, "apps", { slug: n.app }, ZWaAppRow);
  return a && a.bactivo ? a : null;
}

/** El contacto de un `wa_id` (lo crea si no existe; refresca nombre y última actividad). */
async function contactOf(
  plugin: ServerPlugin,
  waid: string,
  name: string | null | undefined,
  fh: string,
): Promise<WaContact> {
  const c = ctrl(plugin, "contactos");
  const query: QuerySpec<WaContact> = { where: { waid }, pageSize: 1 };
  const [previo] = await rowsOf(plugin, "contactos", query, ZWaContactRow);
  if (!previo) {
    const created: WaContact = { id: idNuevo(), waid, nombre: name ?? null, fhcre: fh, fhult: fh };
    await c.post(c.pojo(created));
    return created;
  }
  const cambio: WaContact = { ...previo, nombre: name ?? previo.nombre, fhult: fh };
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Reusa la conversación abierta (ventana vigente, o sin ventana aún) o cierra la vencida y abre otra. */
async function openConversation(
  plugin: ServerPlugin,
  icontacto: string,
  iphone: string,
  incoming = true,
  fh?: string,
): Promise<WaConversation> {
  const c = ctrl(plugin, "conversaciones");
  const nowMs = fh ? ms(fh) : Date.now();
  const window = (cfgOf(plugin).ventanaHoras ?? WINDOW_HOURS) * 3600_000;
  const query: QuerySpec<WaConversation> = {
    where: { icontacto, iphone, estado: "abierta" },
    orderBy: ["-id"],
    pageSize: 1,
  };
  const [current] = await rowsOf(plugin, "conversaciones", query, ZWaConversationRow);
  const vigente = !!current?.fhventana && ms(current.fhventana) > nowMs;
  if (current && (vigente || !incoming || !current.fhventana)) {
    if (!incoming) return current;
    const until = Math.max(current.fhventana ? ms(current.fhventana) : 0, nowMs + window);
    const cambio: WaConversation = {
      ...current,
      fhventana: new Date(until).toISOString(),
      fhult: new Date(Math.max(nowMs, current.fhult ? ms(current.fhult) : 0)).toISOString(),
    };
    await c.put(c.pojo(cambio));
    return cambio;
  }
  if (current) await c.put(c.pojo({ ...current, estado: "cerrada" }));
  const phone = await rowPorPk(plugin, "numeros", { iphone }, ZWaNumberRow);
  const createdConv: WaConversation = {
    id: idNuevo(),
    icontacto,
    iphone,
    app: phone?.app || null,
    estado: "abierta",
    fhventana: incoming ? new Date(nowMs + window).toISOString() : null,
    fhabierta: new Date(nowMs).toISOString(),
    fhult: new Date(nowMs).toISOString(),
  };
  await c.post(c.pojo(createdConv));
  return createdConv;
}

/** Un mensaje por su `wamid` (o null). */
async function porWamid(plugin: ServerPlugin, wamid: string): Promise<WaMessage | null> {
  const query: QuerySpec<WaMessage> = { where: { wamid }, pageSize: 1 };
  const [m] = await rowsOf(plugin, "mensajes", query, ZWaMessageRow);
  return m ?? null;
}

/** El resultado de un entrante ya guardado (reintento de Meta): mismas filas, `nuevo: false`. */
async function repetido(plugin: ServerPlugin, message: WaMessage): Promise<WaIncoming> {
  const conversacion = await rowPorPk(plugin, "conversaciones", { id: message.iconversacion }, ZWaConversationRow);
  if (!conversacion) {
    throw new Error(`El mensaje repetido "${message.wamid}" apunta a una conversación que no existe`);
  }
  const contact = await rowPorPk(plugin, "contactos", { id: conversacion.icontacto }, ZWaContactRow);
  if (!contact) throw new Error(`La conversación "${conversacion.id}" apunta a un contacto que no existe`);
  const app = await appOfNumber(plugin, conversacion.iphone);
  return { nuevo: false, mensaje: message, conversacion, contacto: contact, app };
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
    const n = await rowPorPk(plugin, "numeros", { iphone }, ZWaNumberRow);
    if (n) {
      if (tel && !n.display) await saveRow(plugin, "numeros", { iphone }, { display: tel }, ZWaNumberRow);
      return;
    }
    const generic = String(cfgOf(plugin).appGenerica ?? "").trim();
    if (!generic) return;
    if (!(await rowPorPk(plugin, "apps", { slug: generic }, ZWaAppRow))) return;
    await saveRow(plugin, "numeros", { iphone }, {
      app: generic,
      display: tel || null,
      tipo: "prueba",
      bactivo: true,
      fhcre: ahora(),
    }, ZWaNumberRow);
  } catch {
    // El registro del número es un extra: si falla, el mensaje sigue su camino (nadie se queda mudo).
  }
}

/** Guarda un entrante UNA sola vez por `wamid`; abre o reusa la conversación y extiende su ventana. */
async function registrarIncoming(plugin: ServerPlugin, input: WaIncomingInput): Promise<WaIncoming> {
  const d = validado(ZWaIncoming, input);
  const fh = d.fh ?? ahora();
  const previo = await porWamid(plugin, d.wamid);
  if (previo) return repetido(plugin, previo);
  const contact = await contactOf(plugin, d.waid, d.nombre, fh);
  await anotarDisplay(plugin, d.iphone, d.display);
  const conversacion = await openConversation(plugin, contact.id, d.iphone, true, fh);
  const message: WaMessage = {
    id: idNuevo(),
    wamid: d.wamid,
    iconversacion: conversacion.id,
    direccion: "entrante",
    tipo: d.tipo ?? "text",
    texto: d.texto ?? null,
    estado: "recibido",
    error: null,
    jpayload: d.payload ?? null,
    fhcre: fh,
    fhestado: fh,
  };
  const c = ctrl(plugin, "mensajes");
  try {
    await c.post(c.pojo(message));
  } catch (e) {
    // Dos entregas simultáneas del mismo wamid: la segunda choca con el UNIQUE y se trata como repetida.
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return repetido(plugin, ya);
    throw e;
  }
  const app = await appOfNumber(plugin, d.iphone);
  return { nuevo: true, mensaje: message, conversacion, contacto: contact, app };
}

/** Guarda un saliente (enviado con `wamid`, `pendiente` sin él, o `fallido` con su `error`). Idempotente por `wamid`. */
async function saveOutgoing(plugin: ServerPlugin, input: WaOutgoingInput): Promise<WaMessage> {
  const d = validado(ZWaOutgoing, input);
  if (d.wamid) {
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return ya;
  }
  const conv = await rowPorPk(plugin, "conversaciones", { id: d.iconversacion }, ZWaConversationRow);
  if (!conv) throw new ValidationError(`La conversación "${d.iconversacion}" no existe`);
  const fh = ahora();
  const message: WaMessage = {
    id: idNuevo(),
    wamid: d.wamid ?? null,
    iconversacion: d.iconversacion,
    direccion: "saliente",
    tipo: d.tipo ?? "text",
    texto: d.texto ?? null,
    estado: d.estado ?? (d.wamid ? "enviado" : "pendiente"),
    error: d.error ?? null,
    jpayload: d.payload ?? null,
    fhcre: fh,
    fhestado: fh,
  };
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
  const m = await rowPorPk(plugin, "mensajes", { id }, ZWaMessageRow);
  if (!m) return null;
  const cambio: WaMessage = { ...m, texto: t };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Traduce el estado de Meta y lo aplica sin retroceder; null si el `wamid` no es nuestro. */
async function updateState(plugin: ServerPlugin, input: WaStateInput): Promise<WaMessage | null> {
  const d = validado(ZWaState, input);
  const m = await porWamid(plugin, d.wamid);
  if (!m) return null;
  const state = STATES_META[d.status] ?? "fallido";
  if (ORDER_STATES[state] < ORDER_STATES[m.estado]) return m;
  const cambio: WaMessage = { ...m, estado: state, error: d.error ?? m.error, fhestado: d.fh ?? ahora() };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Los últimos `max` turnos con texto de una conversación, en orden cronológico (entrante = user). */
async function history(plugin: ServerPlugin, iconversacion: string, max?: number): Promise<WaTurn[]> {
  const tope = Math.min(Math.max(max ?? cfgOf(plugin).historial ?? 20, 1), 200);
  const query: QuerySpec<WaMessage> = { where: { iconversacion }, orderBy: ["-id"], pageSize: tope };
  const rows = await rowsOf(plugin, "mensajes", query, ZWaMessageRow);
  return rows.filter((m) => m.texto).reverse().map((m) => ({
    role: m.direccion === "entrante" ? "user" : "assistant",
    content: String(m.texto),
    fh: m.fhcre,
  }));
}

/** ¿Se puede mandar texto libre? (ventana de servicio vigente). Fuera de ella solo van plantillas. */
async function windowOpen(plugin: ServerPlugin, iconversacion: string, fh?: string): Promise<boolean> {
  const conv = await rowPorPk(plugin, "conversaciones", { id: iconversacion }, ZWaConversationRow);
  if (!conv?.fhventana || conv.estado !== "abierta") return false;
  return ms(conv.fhventana) > (fh ? ms(fh) : Date.now());
}

/** Guarda el evento crudo del webhook (todo lo que llega, para auditar y reprocesar). */
async function registrarEvent(
  plugin: ServerPlugin,
  field: string,
  payload: unknown,
  iphone?: string | null,
): Promise<WaEvent> {
  const c = ctrl(plugin, "eventos");
  const e: WaEvent = {
    id: idNuevo(),
    iphone: iphone ?? null,
    campo: String(field || "desconocido").slice(0, 60),
    jpayload: payload ?? null,
    fhcre: ahora(),
  };
  await c.post(c.pojo(e));
  return e;
}

/** El texto legible de un mensaje de Meta (texto, botón, lista, pie de foto, reacción o ubicación). */
function textOf(m: MetaMessage): string | null {
  const t = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ??
    m.image?.caption ?? m.video?.caption ?? m.document?.caption ?? m.reaction?.emoji ?? m.location?.name ?? null;
  return t ?? null;
}

/** Fecha ISO de un `timestamp` de Meta (segundos); ahora si no viene o no es válido. */
function fhOf(ts: string | number | null | undefined): string {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : ahora();
}

/** Recorre el JSON del webhook de Meta: evento crudo por cambio, entrantes (idempotentes) y estados. */
async function procesarWebhook(plugin: ServerPlugin, payload: unknown): Promise<WaWebhook> {
  const webhook = ZMetaWebhook.safeParse(payload);
  if (!webhook.success) {
    throw new ValidationError(
      `El payload no es un webhook de Meta: ${webhook.error.issues[0]?.message ?? "forma desconocida"}`,
    );
  }
  const r: WaWebhook = { nuevos: [], entrantes: 0, estados: 0, eventos: 0 };
  for (const entry of webhook.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value: MetaValue = change.value ?? {};
      const iphone = value.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : null;
      await registrarEvent(plugin, String(change.field ?? "desconocido"), value, iphone);
      r.eventos++;
      const contacts = value.contacts ?? [];
      for (const m of value.messages ?? []) {
        if (!iphone || !m.from || !m.id) continue;
        const contact = contacts.find((x) => x.wa_id === m.from) ?? contacts[0];
        const e = await registrarIncoming(plugin, {
          iphone,
          waid: m.from,
          wamid: m.id,
          nombre: contact?.profile?.name ?? null,
          tipo: m.type ?? "text",
          texto: textOf(m),
          payload: m,
          fh: fhOf(m.timestamp),
          display: value.metadata?.display_phone_number ?? null,
        });
        r.entrantes++;
        if (e.nuevo) r.nuevos.push(e);
      }
      for (const s of value.statuses ?? []) {
        if (!s.id || !s.status) continue;
        const err = s.errors?.[0];
        const failure = err ? `${err.code ?? ""} ${err.title ?? err.message ?? ""}`.trim() : null;
        await updateState(plugin, { wamid: s.id, status: s.status, error: failure, fh: fhOf(s.timestamp) });
        r.estados++;
      }
    }
  }
  return r;
}

/** Las últimas conversaciones (de un número o de todos), por última actividad. */
function conversaciones(plugin: ServerPlugin, iphone?: string, limite = 50): Promise<WaConversation[]> {
  const tope = Math.min(Math.max(limite, 1), 200);
  const query: QuerySpec<WaConversation> = iphone
    ? { where: { iphone }, orderBy: ["-fhult"], pageSize: tope }
    : { orderBy: ["-fhult"], pageSize: tope };
  return rowsOf(plugin, "conversaciones", query, ZWaConversationRow);
}

/** Los verbos del plugin, atados a un plugin armado (lo que `setup` y `crearWhatsapp` le cuelgan). */
function verbosOf(plugin: ServerPlugin): WhatsappVerbs {
  return {
    vincularApp: (input) => vincularApp(plugin, input),
    vincularNumero: (input) => vincularNumber(plugin, input),
    numeros: () => numbers(plugin),
    numerosTodos: () => numbersAll(plugin),
    numero: (iphone) => phone(plugin, iphone),
    app: (slug) => app(plugin, slug),
    asignarNumero: (input) => asignarNumber(plugin, input),
    appDeNumero: (iphone) => appOfNumber(plugin, iphone),
    registrarEntrante: (input) => registrarIncoming(plugin, input),
    abrirConversacion: (icontacto, iphone, incoming, fh) => openConversation(plugin, icontacto, iphone, incoming, fh),
    guardarSaliente: (input) => saveOutgoing(plugin, input),
    anotarTranscripcion: (id, text) => anotarTranscripcion(plugin, id, text),
    actualizarEstado: (input) => updateState(plugin, input),
    historial: (iconversacion, max) => history(plugin, iconversacion, max),
    ventanaAbierta: (iconversacion, fh) => windowOpen(plugin, iconversacion, fh),
    registrarEvento: (field, payload, iphone) => registrarEvent(plugin, field, payload, iphone),
    procesarWebhook: (payload) => procesarWebhook(plugin, payload),
    conversaciones: (iphone, limite) => conversaciones(plugin, iphone, limite),
  };
}

/** JSON del server de WhatsApp: `whatsappPlugin` + handlers + verbos de servidor + seed con la configuración. */
export const whatsappServer: ServerPluginDef = Obj.insert(whatsappPlugin, {
  cfg: ZWhatsappConfig,
  entities: {
    conversaciones: {
      indexes: [{ columns: ["icontacto", "iphone", "estado"], name: "ix_whatsapp_conversaciones_contacto" }],
    },
    mensajes: { indexes: [{ columns: ["iconversacion", "id"], name: "ix_whatsapp_mensajes_conversacion" }] },
  },
  irregularPaths: {
    conversaciones: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaConversation[]> {
        return conversaciones(this, i.query.get("iphone") ?? undefined, Number(i.query.get("limite") ?? 50) || 50);
      },
    },
    historial: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaTurn[]> {
        const iconversacion = i.query.get("iconversacion");
        if (!iconversacion) throw new ValidationError("Falta `iconversacion`");
        return history(this, iconversacion, Number(i.query.get("max") ?? 0) || undefined);
      },
    },
    vincular: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaNumber> {
        return vincularNumber(this, validado(ZWaNumber, i.body));
      },
    },
  },
  /** En el server, los verbos son métodos directos (sin HTTP): sustituyen a los `ops` de cliente. */
  setup(this: ServerPlugin) {
    Object.assign(this, verbosOf(this));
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
});

/** `createServer(whatsappServer, runtime)` con los verbos tipados. */
export function createWhatsapp(runtime: ServerPluginRuntime): ServerPlugin & WhatsappVerbs {
  const plugin = createServer(whatsappServer, runtime);
  return Object.assign(plugin, verbosOf(plugin));
}
