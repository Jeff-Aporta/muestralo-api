/**
 * EL TRADUCTOR DE WHATSAPP: el ÚNICO sitio del bot que conoce la forma de Meta.
 *
 * QUÉ HACE (dos sentidos, los dos puros: sin red, sin base y sin reloj):
 *
 *   ENTRADA  Meta → mensaje de DER   `leerWebhook()` recorre el webhook; `traducirEntrante()` lee un mensaje de
 *                                    Meta (texto, botón, lista, imagen, audio, video, documento, sticker, ubicación,
 *                                    contactos, reacción…) y `aMensaje()` lo arma como `ZMensaje`;
 *                                    `traducirEstado()` lee un aviso de estado (enviado, entregado, leído, fallido).
 *   SALIDA   `Contenido` → Meta      `aMeta()` arma los cuerpos de `POST /{phone_number_id}/messages`; antes decide
 *                                    qué cabe en el canal con `adaptarAlCanal()` (`ajustarA` de DER).
 *
 * EL RESTO DEL BOT NO CONOCE META: el gateway, el plugin y las pruebas hablan en `Contenido` y `MensajeAtencion`
 * (el contrato de DER, que se importa de `./contrato.ts` y nunca se redefine). Lo único de Meta que sale de aquí es el
 * cuerpo que `graph.ts` manda tal cual y el `tipoCanal` (el `type` de Meta) que el bot guarda y entrega al CRM.
 *
 * LAS REGLAS (cada una tiene su prueba en `tests/gateway/traductor.test.ts`):
 *   1. Un tipo que Meta estrene o que no conocemos NO rompe: se traduce como un mensaje sin contenido, con
 *      `conocido: false`, y el mensaje crudo viaja intacto en `crudo` (el bot lo guarda).
 *   2. Lo que el canal no admite se decide ANTES de enviar con `ajustarA`: de 1 a 3 opciones cortas van como botones;
 *      más de 3 (o con descripción, sección o un título de más de 20 caracteres) van como LISTA; si el canal no admite
 *      tantas opciones (o ninguna) van como TEXTO NUMERADO. Un título que no cabe en la fila pasa entero a su
 *      descripción.
 *   3. La HORA y el ESTADO son los que registra Meta (`timestamp` del mensaje y del aviso de estado), nunca los nuestros:
 *      sin hora de Meta, la hora queda en `null` (quien guarda decide el respaldo y lo dice).
 *   4. Los identificadores de opción son `opn:<mensaje>:<n>` (n desde 1): la elección del cliente vuelve con ese id y
 *      el traductor la devuelve como `eleccion` de ese mensaje y esa opción.
 *
 * LO QUE QUEDA FUERA DEL CONTRATO (y por eso va por funciones propias): las plantillas de Meta (`cuerpoPlantilla`), el
 * acuse de lectura (`cuerpoLeido`) y el botón de enlace suelto de la petición del CRM (`opciones.enlace`).
 *
 * LA PETICIÓN DEL CRM (`WaRequest`, la de `POST /enviar`) sigue siendo el cable del CRM mientras éste no hable el
 * contrato (encargo `crm-mensaje-universal`): `deSolicitudCrm()` la traduce a `Contenido` y es lo ÚNICO que habrá que
 * borrar cuando el CRM lo hable.
 */
import { ajustarA, CAPACIDADES, estadoDeEntregas, ZContenido } from "./contrato.ts";
import type { Capacidades, Contenido, Entrega, FaltaContenido, MensajeAtencion } from "./contrato.ts";
import { esBsuid } from "./bsuid.ts";
import { META_LIMITS } from "./meta-doble.ts";
import type { WaRequest } from "../core/schemas.ts";

// ─────────────────────────────────────────────────────────────── utilidades

type Registro = Record<string, unknown>;
type Clase = "imagen" | "audio" | "video" | "documento" | "sticker";
type Tipo = MensajeAtencion["tipo"];

/** El texto del botón que abre una lista (Meta lo exige; el contrato no lo lleva). */
export const LIST_BUTTON = "Ver opciones";

/** El texto del botón de un enlace (Meta admite 20 caracteres). */
export const LINK_BUTTON = "Abrir el link";

/** El tope con el que se parte un texto largo (Meta admite 4096 por mensaje). */
const TEXT_LIMIT = 4000;

const isRecord = (v: unknown): v is Registro => typeof v === "object" && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
const largo = (v: string): number => [...v].length;
const recorta = (v: string, max: number): string => (largo(v) > max ? [...v].slice(0, max).join("") : v);
const numberOf = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const listOf = (v: unknown): Registro[] => (Array.isArray(v) ? v.filter(isRecord) : []);

/** La hora ISO de un `timestamp` de Meta (segundos). `null` si Meta no la dio o no es válida: no se inventa. */
export function metaTime(ts: unknown): string | null {
  const n = numberOf(ts);
  if (n === null || n <= 0) return null;
  const d = new Date(n * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Parte un texto largo en trozos de hasta `max`, por párrafos (Meta admite 4096 caracteres por mensaje). */
export function splitText(t: string, max = TEXT_LIMIT): string[] {
  const chunks: string[] = [];
  let resto = t.trim();
  while (resto.length > max) {
    const corte = Math.max(resto.lastIndexOf("\n\n", max), resto.lastIndexOf("\n", max), resto.lastIndexOf(" ", max));
    const i = corte > max / 2 ? corte : max;
    chunks.push(resto.slice(0, i).trim());
    resto = resto.slice(i).trim();
  }
  if (resto) chunks.push(resto);
  return chunks;
}

// ─────────────────────────────────────────────────────────────── ENTRADA

/** Una elección del cliente entre las opciones de un mensaje nuestro. */
export type Eleccion = {
  /** El id tal cual lo devolvió Meta (`opn:<mensaje>:<n>` si lo armamos nosotros). */
  id: string;
  /** El mensaje nuestro al que responde (`<mensaje>` del id); `null` si el id no es nuestro. */
  idmensaje: string | null;
  /** La posición de la opción, desde 1. */
  orden: number;
  titulo: string;
  descripcion: string | null;
  via: "boton" | "lista";
};

/** Un mensaje entrante ya traducido (todavía sin ids nuestros: eso lo pone `aMensaje`). */
export type Entrante = {
  /** El identificador del mensaje en el canal (`wamid`). */
  iexterno: string;
  /** Quién escribe: el teléfono (`wa_id`) o, si el usuario tiene username, su BSUID. */
  de: string;
  nombre: string | null;
  /** La hora que registró Meta (ISO); `null` si no la dio. */
  hora: string | null;
  /** El `type` de Meta: lo que el bot guarda en su tabla y entrega al CRM. */
  tipoCanal: string;
  /** `false` = un tipo que no entendemos: no tiene contenido y el crudo viaja intacto. */
  conocido: boolean;
  /** Lo que trae, en el contrato (sin opciones: una elección va en `eleccion`). */
  contenido: Contenido;
  tipo: Tipo;
  /** El texto del mensaje (en una elección, el título de la opción). */
  texto: string | null;
  /** El texto legible del mensaje para el historial: texto, título elegido, pie de foto, emoji o nombre del lugar. */
  legible: string | null;
  eleccion: Eleccion | null;
  /** El `wamid` del mensaje que cita (`context.id`), si cita. */
  citaExterna: string | null;
  /** El mensaje de Meta, intacto. */
  crudo: Registro;
};

const CLASE_DE_TIPO: Record<string, Clase> = { image: "imagen", audio: "audio", video: "video", document: "documento", sticker: "sticker" };

const OPTION_ID = /^opn:([^:]+):(\d+)$/;

/** Lee el id de una opción (`opn:<mensaje>:<n>`). Uno que no es nuestro da `idmensaje: null` y orden 1. */
export function readOptionId(id: string): { idmensaje: string | null; orden: number } {
  const m = OPTION_ID.exec(id);
  if (!m) return { idmensaje: null, orden: 1 };
  return { idmensaje: m[1]!, orden: Math.max(1, Number(m[2])) };
}

/** El id de la opción `n` (desde 1) del mensaje `idmensaje`. */
export const optionId = (idmensaje: string, n: number): string => `opn:${idmensaje}:${n}`;

/** Una elección a partir del cuerpo de un `interactive` o de un `button` de plantilla. */
function readChoice(m: Registro): Eleccion | null {
  if (m["type"] === "button" && isRecord(m["button"])) {
    const b = m["button"];
    const title = textOf(b["text"]);
    if (title === null) return null;
    const id = textOf(b["payload"]) ?? "";
    return { id, ...readOptionId(id), titulo: title, descripcion: null, via: "boton" };
  }
  const i = isRecord(m["interactive"]) ? m["interactive"] : null;
  if (!i) return null;
  const answer = isRecord(i["button_reply"]) ? i["button_reply"] : isRecord(i["list_reply"]) ? i["list_reply"] : null;
  if (!answer) return null;
  const theTitle = textOf(answer["title"]);
  if (theTitle === null) return null;
  const id = textOf(answer["id"]) ?? "";
  return { id, ...readOptionId(id), titulo: theTitle, descripcion: textOf(answer["description"]), via: isRecord(i["button_reply"]) ? "boton" : "lista" };
}

/**
 * LEE UN MENSAJE ENTRANTE DE META y lo pone en el contrato. Devuelve `null` solo si no tiene `id` o `from` (un mensaje
 * que no se puede identificar ni contestar); cualquier otro tipo, aunque no lo entendamos, se devuelve con `conocido: false`.
 *
 * `contactos` es la lista `contacts` del mismo cambio del webhook (de ahí sale el nombre del perfil).
 */
export function traducirEntrante(m: unknown, contactos: unknown = []): Entrante | null {
  if (!isRecord(m)) return null;
  const iexterno = textOf(m["id"]);
  const de = textOf(m["from"]);
  if (!iexterno || !de) return null;
  const perfiles = listOf(contactos);
  const perfil = perfiles.find((c) => c["wa_id"] === de) ?? perfiles[0];
  const name = isRecord(perfil?.["profile"]) ? textOf(perfil["profile"]["name"]) : null;
  const tipoCanal = textOf(m["type"]) ?? "text";
  const base = { iexterno, de, nombre: name, hora: metaTime(m["timestamp"]), tipoCanal, citaExterna: isRecord(m["context"]) ? textOf(m["context"]["id"]) : null, crudo: m };
  const hecho = (tipo: Tipo, contenido: Contenido, legible: string | null, extra: Partial<Entrante> = {}): Entrante => ({
    ...base,
    conocido: true,
    tipo,
    contenido,
    texto: contenido.texto ?? null,
    legible,
    eleccion: null,
    ...extra,
  });
  const desconocido = (): Entrante => ({ ...base, conocido: false, tipo: "texto", contenido: {}, texto: null, legible: null, eleccion: null });

  // Texto.
  if (tipoCanal === "text") {
    const cuerpo = isRecord(m["text"]) ? textOf(m["text"]["body"]) : null;
    return cuerpo === null ? desconocido() : hecho("texto", { texto: cuerpo }, cuerpo);
  }
  // Elección: botón de respuesta, fila de lista o botón de plantilla.
  if (tipoCanal === "button" || tipoCanal === "interactive") {
    const e = readChoice(m);
    if (!e) return desconocido();
    return hecho("eleccion", { texto: e.titulo }, e.titulo, { eleccion: e });
  }
  // Archivos: imagen, audio (también la nota de voz), video, documento y sticker.
  const clase = CLASE_DE_TIPO[tipoCanal];
  if (clase) {
    const medio = isRecord(m[tipoCanal]) ? m[tipoCanal] : null;
    const id = medio ? textOf(medio["id"]) : null;
    if (!medio || !id) return desconocido();
    const pie = textOf(medio["caption"]);
    const file = {
      iarchivo: id,
      clase,
      ...(pie !== null ? { pie } : {}),
      ...(textOf(medio["filename"]) ? { nombre: textOf(medio["filename"])! } : {}),
      ...(textOf(medio["mime_type"]) ? { mime: textOf(medio["mime_type"])! } : {}),
    };
    return hecho(clase, { archivos: [file] }, pie);
  }
  // Ubicación.
  if (tipoCanal === "location") {
    const l = isRecord(m["location"]) ? m["location"] : null;
    const lat = l ? numberOf(l["latitude"]) : null;
    const lng = l ? numberOf(l["longitude"]) : null;
    if (!l || lat === null || lng === null) return desconocido();
    const placeName = textOf(l["name"]);
    const direccion = textOf(l["address"]);
    return hecho("ubicacion", { ubicacion: { lat, lng, ...(placeName !== null ? { nombre: placeName } : {}), ...(direccion !== null ? { direccion } : {}) } }, placeName);
  }
  // Tarjetas de contacto: una fila por teléfono (un contacto sin teléfono conserva su nombre).
  if (tipoCanal === "contacts") {
    const rows: { nombre: string; telefono: string }[] = [];
    for (const c of listOf(m["contacts"])) {
      const contactName = isRecord(c["name"]) ? textOf(c["name"]["formatted_name"]) ?? textOf(c["name"]["first_name"]) : null;
      if (contactName === null) continue;
      const telefonos = listOf(c["phones"]);
      if (!telefonos.length) rows.push({ nombre: contactName, telefono: "" });
      for (const t of telefonos) rows.push({ nombre: contactName, telefono: textOf(t["wa_id"]) ?? textOf(t["phone"]) ?? "" });
    }
    return rows.length ? hecho("contacto", { contactos: rows }, null) : desconocido();
  }
  // Reacción (sin emoji = la quitó).
  if (tipoCanal === "reaction") {
    const r = isRecord(m["reaction"]) ? m["reaction"] : null;
    const destino = r ? textOf(r["message_id"]) : null;
    if (!r || !destino) return desconocido();
    const emoji = textOf(r["emoji"]) ?? "";
    return hecho("reaccion", { reaccion: { idestino: destino, emoji } }, textOf(r["emoji"]));
  }
  // Cualquier otro tipo (order, system, unsupported, interactive de formulario…): se guarda crudo y no rompe.
  return desconocido();
}

/** Lo que hace falta para poner un entrante en el mensaje de DER (los identificadores son nuestros, no de Meta). */
export type ContextoMensaje = {
  /** El id del mensaje aquí. */
  id: string;
  iempresa: string;
  ichat: string;
  /** Cuándo se creó aquí: solo es la hora del mensaje si Meta no dio la suya. */
  fhcre: string;
  /** Traduce el `wamid` de un mensaje al id nuestro (para las reacciones). Por defecto, el mismo. */
  idDe?: (iexterno: string) => string | null;
};

/** El mensaje de DER de un entrante. NO lo valida: quien lo guarda lo contrasta con `ZMensaje`. */
export function toMessage(e: Entrante, ctx: ContextoMensaje): MensajeAtencion {
  const c = e.contenido;
  const entregas: Entrega[] = [{ orden: 1, intento: 1, iexterno: e.iexterno, estado: "recibido", motivo: null, error: null, fhenviado: e.hora, fhentregado: null, fhleido: null }];
  const el = e.eleccion;
  return {
    id: ctx.id,
    iempresa: ctx.iempresa,
    ichat: ctx.ichat,
    direccion: "entrante",
    origen: "cliente",
    iusuario: null,
    tipo: e.tipo,
    texto: e.texto,
    ireply: el?.idmensaje ?? null,
    estado: estadoDeEntregas(entregas) ?? "recibido",
    intentos: null,
    fhintento: null,
    fhenvio: e.hora,
    fhcre: ctx.fhcre,
    hora: e.hora ?? ctx.fhcre,
    v: 1,
    archivos: (c.archivos ?? []).map((a, i) => ({ orden: i + 1, iarchivo: a.iarchivo, clase: a.clase, pie: a.pie ?? null, segundos: a.segundos ?? null, nombre: a.nombre ?? null, mime: a.mime ?? null, bytes: a.bytes ?? null })),
    opciones: el
      ? [{ orden: el.orden, titulo: el.titulo, descripcion: el.descripcion, seccion: null, elegida: true, irespuesta: ctx.id, via: el.via, fheleccion: e.hora }]
      : [],
    cobro: null,
    ubicacion: c.ubicacion ? { lat: c.ubicacion.lat, lng: c.ubicacion.lng, nombre: c.ubicacion.nombre ?? null, direccion: c.ubicacion.direccion ?? null } : null,
    contactos: (c.contactos ?? []).map((k, i) => ({ orden: i + 1, nombre: k.nombre, telefono: k.telefono })),
    reaccion: c.reaccion ? { idestino: ctx.idDe?.(c.reaccion.idestino) ?? c.reaccion.idestino, emoji: c.reaccion.emoji } : null,
    entregas,
    propuesta: null,
    textos: [],
    fuentes: [],
  };
}

/** El id del archivo y su clase en un mensaje crudo de Meta (para bajar un audio). `null` si no lleva archivo. */
export function fileOfRaw(crudo: unknown): { iarchivo: string; clase: Clase } | null {
  const e = traducirEntrante(isRecord(crudo) ? { from: "x", id: "x", ...crudo } : null);
  const a = e?.contenido.archivos?.[0];
  return a ? { iarchivo: a.iarchivo, clase: a.clase } : null;
}

// ─────────────────────────────────────────────────────────────── ESTADOS

/** Los estados de un aviso de Meta que cuentan para el mensaje (el resto no es un estado). */
export type EstadoAviso = "enviado" | "entregado" | "leido" | "fallido";

const META_STATES: Record<string, EstadoAviso> = { sent: "enviado", delivered: "entregado", read: "leido", failed: "fallido" };

/** El estado de un aviso de Meta; `null` si es uno que no conocemos (`deleted`, `warning`, uno nuevo): no es un fallo. */
export const stateOfMeta = (status: unknown): EstadoAviso | null => META_STATES[String(status)] ?? null;

/** Un aviso de estado de Meta ya traducido. */
export type EstadoMeta = {
  /** El `wamid` del mensaje nuestro al que se refiere. */
  iexterno: string;
  /** El estado en el vocabulario del contrato; `null` si Meta mandó uno que no conocemos. */
  estado: EstadoAviso | null;
  /** El `status` de Meta, tal cual. */
  status: string;
  /** La hora que registró Meta; `null` si no la dio. */
  hora: string | null;
  /** El error de Meta (`código título`), solo en un fallido. */
  error: string | null;
  motivo: NonNullable<Entrega["motivo"]> | null;
  /** A quién iba (teléfono o BSUID). */
  destinatario: string | null;
};

/** Lee un aviso de estado de Meta (`statuses[]`). `null` si no se puede identificar. */
export function translateState(s: unknown): EstadoMeta | null {
  if (!isRecord(s)) return null;
  const iexterno = textOf(s["id"]);
  const status = textOf(s["status"]);
  if (!iexterno || !status) return null;
  const err = listOf(s["errors"])[0];
  const codigo = err ? numberOf(err["code"]) : null;
  const state = stateOfMeta(status);
  const motivo = state !== "fallido" ? null : codigo === 131047 ? "ventana_cerrada" : codigo === 131026 ? "destinatario_invalido" : "rechazado";
  return {
    iexterno,
    estado: state,
    status,
    hora: metaTime(s["timestamp"]),
    error: err ? `${err["code"] ?? ""} ${err["title"] ?? err["message"] ?? ""}`.trim() : null,
    motivo,
    destinatario: textOf(s["recipient_id"]) ?? textOf(s["recipient_user_id"]),
  };
}

// ─────────────────────────────────────────────────────────────── WEBHOOK

/** Un cambio del webhook de Meta, ya leído. */
export type CambioMeta = {
  /** El `field` del cambio (`messages`…). */
  campo: string;
  /** El valor del cambio, intacto (el bot lo guarda crudo). */
  valor: Registro;
  /** El número del negocio que lo recibió. */
  iphone: string | null;
  /** El teléfono visible de ese número. */
  display: string | null;
  entrantes: Entrante[];
  estados: EstadoMeta[];
};

/** Recorre el JSON del webhook de Meta. Lo que no entiende lo salta sin lanzar. */
export function readWebhook(payload: unknown): CambioMeta[] {
  const cambios: CambioMeta[] = [];
  const entradas = isRecord(payload) ? listOf(payload["entry"]) : [];
  for (const entry of entradas) {
    for (const cambio of listOf(entry["changes"])) {
      const value = isRecord(cambio["value"]) ? cambio["value"] : {};
      const meta = isRecord(value["metadata"]) ? value["metadata"] : {};
      const iphone = textOf(meta["phone_number_id"]);
      const entrantes = (Array.isArray(value["messages"]) ? value["messages"] : [])
        .map((m) => traducirEntrante(m, value["contacts"]))
        .filter((e): e is Entrante => e !== null);
      const states = (Array.isArray(value["statuses"]) ? value["statuses"] : []).map(translateState).filter((s): s is EstadoMeta => s !== null);
      cambios.push({ campo: textOf(cambio["field"]) ?? "desconocido", valor: value, iphone, display: textOf(meta["display_phone_number"]), entrantes, estados: states });
    }
  }
  return cambios;
}

/** El BSUID de un mensaje entrante: `from_user_id`, o el `user_id` del contacto del mismo evento. */
export function bsuidDe(message: Registro, contacts: Registro[]): string | null {
  const propio = message?.["from_user_id"];
  if (typeof propio === "string" && propio) return propio;
  const delContact = contacts.find((c) => typeof c?.["user_id"] === "string" && c["user_id"])?.["user_id"];
  return typeof delContact === "string" && delContact ? delContact : null;
}

/**
 * Normaliza el webhook de Meta antes de leerlo: a los mensajes sin `from` (usuarios con username) les pone el BSUID
 * como `from` y el contacto como `wa_id`, para que se guarden y el bot pueda responderles. Los mensajes que ya traen
 * teléfono no se tocan. Devuelve el payload normalizado y cuántos se arreglaron.
 */
export function normalizarWebhook(payload: unknown): { payload: unknown; bsuid: number } {
  const raiz = payload as { entry?: unknown[] } | null;
  if (!raiz || !Array.isArray(raiz.entry)) return { payload, bsuid: 0 };
  let arreglados = 0;
  const entry = raiz.entry.map((e) => {
    const cambios = Array.isArray((e as { changes?: unknown[] })?.changes) ? (e as { changes: unknown[] }).changes : [];
    const nuevosCambios = cambios.map((c) => {
      const value = ((c as { value?: Registro })?.value ?? {}) as Registro;
      const messages = Array.isArray(value["messages"]) ? (value["messages"] as Registro[]) : [];
      if (!messages.length) return c;
      const contacts = Array.isArray(value["contacts"]) ? (value["contacts"] as Registro[]) : [];
      let hubo = false;
      const nuevos = messages.map((m) => {
        if (!m || typeof m !== "object") return m;
        if (m["from"]) return m;
        const bsuid = bsuidDe(m, contacts);
        if (!esBsuid(bsuid)) return m;
        hubo = true;
        arreglados++;
        return { ...m, from: bsuid };
      });
      if (!hubo) return c;
      const contactsWithWaId = contacts.map((ct) => (ct?.["wa_id"] ? ct : { ...ct, wa_id: ct?.["user_id"] }));
      return { ...(c as Registro), value: { ...value, contacts: contactsWithWaId, messages: nuevos } };
    });
    return { ...(e as Registro), changes: nuevosCambios };
  });
  return { payload: { ...raiz, entry }, bsuid: arreglados };
}

// ─────────────────────────────────────────────────────────────── SALIDA

/** Cómo salen las opciones de un mensaje. */
export type FormaOpciones = "ninguna" | "botones" | "lista" | "texto";

/**
 * DECIDE QUÉ CABE EN EL CANAL, ANTES DE ENVIAR (con `ajustarA` de DER).
 *
 * - Hasta 3 opciones cortas (título de 20 como máximo, sin descripción ni sección): BOTONES.
 * - Más de 3, o con descripción, sección o un título de más de 20: LISTA (hasta lo que admita el canal).
 * - Más de lo que admite el canal, o un canal sin opciones: TEXTO NUMERADO (`1. Título`), y las opciones salen del
 *   contenido porque ya van dentro del texto.
 *
 * Devuelve el contenido ya adaptado, la forma elegida y lo que aún no cabe (`faltas`, vacío si cabe todo).
 */
export function adaptarAlCanal(
  contenido: Contenido,
  canal: Capacidades = CAPACIDADES.whatsapp,
): { contenido: Contenido; forma: FormaOpciones; faltas: FaltaContenido[] } {
  const options = contenido.opciones ?? [];
  if (!options.length) return { contenido, forma: "ninguna", faltas: ajustarA(contenido, canal) };
  if (canal.opciones.maximo === 0 || options.length > canal.opciones.maximo) {
    const rows = options.map((o, i) => `${i + 1}. ${o.titulo}${o.descripcion ? ` — ${o.descripcion}` : ""}`);
    const adaptado: Contenido = { ...contenido, texto: [contenido.texto?.trim(), rows.join("\n")].filter(Boolean).join("\n\n") };
    delete adaptado.opciones;
    return { contenido: adaptado, forma: "texto", faltas: ajustarA(adaptado, canal) };
  }
  const caben = options.length <= META_LIMITS.buttons &&
    options.every((o) => !o.descripcion && !o.seccion && largo(o.titulo) <= META_LIMITS.buttonTitle);
  return { contenido, forma: caben ? "botones" : "lista", faltas: ajustarA(contenido, canal) };
}

/** Las opciones de `aMeta`. */
export type OpcionesSalida = {
  /** El id del mensaje: de él salen los ids de las opciones (`opn:<mensaje>:<n>`). Obligatorio si hay opciones. */
  idMensaje?: string;
  canal?: Capacidades;
  /** Traduce el id de un mensaje nuestro al `wamid` (para citar y reaccionar). Por defecto, el mismo. */
  wamidDe?: (id: string) => string | null;
  /** Traduce el id de un archivo al `media_id` de Meta. Por defecto, el mismo (el que se subió). */
  mediaDe?: (iarchivo: string) => string | null;
  /** El `wamid` al que se responde, cuando es literal (un entrante recién llegado). */
  citar?: string | null;
  /** Un botón de enlace (fuera del contrato: lo pide el CRM con su petición `enlace`). */
  enlace?: string | null;
  /** Los ids de opción que ya vienen decididos (la petición del CRM), por posición desde 1. */
  idsOpcion?: Record<number, string>;
  /** El texto del botón que abre la lista. */
  botonLista?: string;
};

/** Un mensaje de Meta listo para mandar. */
export type Envio = {
  /** Qué parte del mensaje es, desde 1. */
  orden: number;
  /** El cuerpo de `POST /{phone_number_id}/messages`. */
  cuerpo: Record<string, unknown>;
  /** El texto que el bot guarda de este envío. */
  texto: string;
  /** El `type` de Meta del cuerpo (lo que el bot guarda). */
  tipo: string;
};

/** El resultado de `aMeta`. */
export type Salida =
  | { ok: true; envios: Envio[]; forma: FormaOpciones; faltas: FaltaContenido[] }
  | { ok: false; error: string };

/** El destinatario viaja en `to` (un teléfono) o en `recipient` (un BSUID). Un teléfono nunca lleva punto. */
export function withRecipient(cuerpo: Record<string, unknown>, destino: string): Record<string, unknown> {
  const c = { ...cuerpo };
  if (esBsuid(destino)) c["recipient"] = destino;
  else c["to"] = destino;
  return c;
}

const BASE = { messaging_product: "whatsapp", recipient_type: "individual" };
const TIPO_DE_CLASE: Record<Clase, string> = { imagen: "image", audio: "audio", video: "video", documento: "document", sticker: "sticker" };
/** Las clases a las que Meta deja ponerles pie. */
const WITH_CAPTION = new Set<Clase>(["imagen", "video", "documento"]);

/** Los contactos de DER, agrupados por nombre: una tarjeta por persona con todos sus teléfonos. */
function tarjetas(contactos: { nombre: string; telefono: string }[]): Record<string, unknown>[] {
  const byName = new Map<string, string[]>();
  for (const c of contactos) byName.set(c.nombre, [...(byName.get(c.nombre) ?? []), c.telefono]);
  return [...byName].map(([name, telefonos]) => ({
    name: { formatted_name: name, first_name: name },
    phones: telefonos.filter((t) => t.trim()).map((t) => {
      const waId = t.replace(/\D/g, "");
      return waId.length > 10 ? { phone: `+${waId}`, type: "CELL", wa_id: waId } : { phone: t, type: "CELL" };
    }),
  }));
}

/**
 * ARMA LOS MENSAJES DE META DE UN CONTENIDO. Valida con `ZContenido`, adapta al canal (`adaptarAlCanal`) y recorta a
 * los límites de Meta lo que aún no cabe (así el mensaje sale y `faltas` dice qué se recortó).
 *
 * Un contenido puede salir en varios mensajes de Meta, en este orden: los archivos (uno por mensaje; el texto va de pie
 * del primero que admita pie), la ubicación, las tarjetas de contacto, el texto, el cobro y las opciones (siempre
 * lo último: es a lo que el cliente contesta). Una reacción va sola.
 */
export function aMeta(contenido: Contenido, destino: string, options: OpcionesSalida = {}): Salida {
  const valido = ZContenido.safeParse(contenido);
  if (!valido.success) {
    const fallo = valido.error.issues[0];
    return { ok: false, error: `${fallo?.path.join(".") || "contenido"}: ${fallo?.message ?? "no vale"}` };
  }
  const canal = options.canal ?? CAPACIDADES.whatsapp;
  const adaptado = adaptarAlCanal(contenido, canal);
  const c = adaptado.contenido;
  if (c.opciones?.length && !options.idMensaje && !options.idsOpcion) return { ok: false, error: "opciones: falta el id del mensaje para armar los ids de las opciones" };
  const wamidDe = options.wamidDe ?? ((id: string) => id);
  const cita = options.citar ?? (c.ireply ? wamidDe(c.ireply) : null);
  const envios: Envio[] = [];
  const poner = (cuerpo: Record<string, unknown>, guardado: string): void => {
    // La cita va en el primer mensaje del contenido, nunca en una reacción.
    const withQuote = cita && !envios.length && cuerpo["type"] !== "reaction" ? { ...cuerpo, context: { message_id: cita } } : cuerpo;
    envios.push({ orden: envios.length + 1, cuerpo: withRecipient(withQuote, destino), texto: guardado, tipo: String(cuerpo["type"]) });
  };
  const limiteInteractivo = META_LIMITS.interactiveText;
  const enlace = options.enlace ?? c.cobro?.enlace ?? null;
  const cobro = c.cobro ? `Valor a pagar: ${c.cobro.valor} ${c.cobro.moneda}` : null;
  const hayInteractivo = Boolean(c.opciones?.length || enlace);
  const chargeWithoutLink = Boolean(c.cobro && !enlace);
  let textBody = c.texto?.trim() ? c.texto : null;

  // Reacción: va sola.
  if (c.reaccion) {
    poner({ ...BASE, type: "reaction", reaction: { message_id: wamidDe(c.reaccion.idestino) ?? c.reaccion.idestino, emoji: c.reaccion.emoji } }, `reaccion ${c.reaccion.emoji}`);
    return { ok: true, envios, forma: adaptado.forma, faltas: adaptado.faltas };
  }

  // Archivos. El texto es el pie del primero que lo admita, si no hay interactivo que lo necesite.
  let captionOf = !hayInteractivo && !chargeWithoutLink && textBody !== null && largo(textBody) <= canal.pie;
  for (const a of c.archivos ?? []) {
    const id = (options.mediaDe ?? ((x: string) => x))(a.iarchivo);
    if (!id) return { ok: false, error: `archivos: el archivo ${a.iarchivo} no está subido al canal` };
    const tipo = TIPO_DE_CLASE[a.clase];
    const medio: Record<string, unknown> = { id };
    let pie = a.pie?.trim() ? a.pie : null;
    if (!pie && captionOf && WITH_CAPTION.has(a.clase)) {
      pie = textBody;
      textBody = null;
      captionOf = false;
    }
    // Un audio y un sticker no llevan pie en Meta: si lo tenían, va aparte para no perderlo.
    if (pie && WITH_CAPTION.has(a.clase)) medio["caption"] = recorta(pie, META_LIMITS.caption);
    if (a.clase === "documento" && a.nombre) medio["filename"] = a.nombre;
    poner({ ...BASE, type: tipo, [tipo]: medio }, pie && WITH_CAPTION.has(a.clase) ? pie : "");
    if (pie && !WITH_CAPTION.has(a.clase)) poner({ ...BASE, type: "text", text: { preview_url: false, body: recorta(pie, META_LIMITS.text) } }, pie);
  }

  // Ubicación.
  if (c.ubicacion) {
    const u = c.ubicacion;
    poner({ ...BASE, type: "location", location: { latitude: u.lat, longitude: u.lng, ...(u.nombre ? { name: u.nombre } : {}), ...(u.direccion ? { address: u.direccion } : {}) } }, u.nombre ?? "");
  }

  // Contactos.
  if (c.contactos?.length) poner({ ...BASE, type: "contacts", contacts: tarjetas(c.contactos) }, c.contactos[0]!.nombre);

  // Texto suelto: lo que no es pie ni cuerpo de un interactivo.
  if (!hayInteractivo && !chargeWithoutLink) {
    if (textBody !== null) {
      for (const parte of splitText(textBody)) poner({ ...BASE, type: "text", text: { preview_url: false, body: parte } }, parte);
    }
  }

  // Cobro sin enlace: solo se puede decir cuánto es (sin enlace no hay con qué pagar).
  if (chargeWithoutLink) {
    const cuerpo = [textBody, cobro].filter(Boolean).join("\n\n");
    poner({ ...BASE, type: "text", text: { preview_url: false, body: recorta(cuerpo, META_LIMITS.text) } }, cuerpo);
  }

  // Enlace (cobro con enlace o botón de enlace del CRM): un mensaje con su botón.
  if (enlace && !c.opciones?.length) {
    const cuerpo = recorta([textBody, cobro].filter(Boolean).join("\n\n") || enlace, limiteInteractivo);
    poner({ ...BASE, type: "interactive", interactive: { type: "cta_url", body: { text: cuerpo }, action: { name: "cta_url", parameters: { display_text: LINK_BUTTON, url: enlace } } } }, cuerpo);
  }

  // Opciones: botones o lista (si no cupieron, ya van numeradas dentro del texto).
  if (c.opciones?.length) {
    const ids = (n: number): string => options.idsOpcion?.[n] ?? optionId(options.idMensaje!, n);
    const cuerpo = textBody ?? "";
    if (adaptado.forma === "botones") {
      const visible = recorta(cuerpo, limiteInteractivo);
      poner({
        ...BASE,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: visible },
          action: { buttons: c.opciones.map((o, i) => ({ type: "reply", reply: { id: ids(i + 1), title: recorta(o.titulo, META_LIMITS.buttonTitle) } })) },
        },
      }, visible);
    } else {
      const visible = recorta(cuerpo, META_LIMITS.text);
      const secciones = new Map<string, Record<string, unknown>[]>();
      for (const [i, o] of c.opciones.entries()) {
        const theTitle = recorta(o.seccion ?? "Opciones", META_LIMITS.sectionTitle);
        // Un título que no cabe en la fila pasa entero a su descripción: no se pierde.
        const description = o.descripcion ?? (largo(o.titulo) > META_LIMITS.rowTitle ? o.titulo : null);
        secciones.set(theTitle, [...(secciones.get(theTitle) ?? []), {
          id: ids(i + 1),
          title: recorta(o.titulo, META_LIMITS.rowTitle),
          ...(description ? { description: recorta(description, META_LIMITS.rowDescription) } : {}),
        }]);
      }
      poner({
        ...BASE,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: visible },
          action: { button: recorta(options.botonLista?.trim() || LIST_BUTTON, META_LIMITS.listButton), sections: [...secciones].map(([title, rows]) => ({ title, rows })) },
        },
      }, visible);
    }
  }
  return { ok: true, envios, forma: adaptado.forma, faltas: adaptado.faltas };
}

/**
 * Si el envío va con `recipient` (BSUID) y Meta lo rechaza por parámetro, se prueba con `to` (que también acepta
 * BSUIDs). Solo para los envíos con `recipient`: los de teléfono no se duplican.
 */
export function variantes(cuerpo: Record<string, unknown>): Record<string, unknown>[] {
  const dest = cuerpo["recipient"];
  if (typeof dest !== "string" || !dest || cuerpo["to"]) return [cuerpo];
  const { recipient, ...resto } = cuerpo;
  return [cuerpo, { ...resto, to: recipient }];
}

/** Lo que dijo Meta al recibir un envío: el `wamid` si lo aceptó, o el código y el mensaje de su error. */
export function readSendAnswer(json: unknown): { wamid: string | null; codigo: number | null; mensaje: string | null } {
  const r = isRecord(json) ? json : {};
  const aceptado = listOf(r["messages"])[0];
  const failure = isRecord(r["error"]) ? r["error"] : null;
  return { wamid: aceptado ? textOf(aceptado["id"]) : null, codigo: failure && typeof failure["code"] === "number" ? failure["code"] : null, mensaje: failure ? textOf(failure["message"]) : null };
}

/** El formulario con el que se sube un archivo a Meta (`POST /{phone_number_id}/media`): su tipo y sus bytes. */
export function formularioMedio(bytes: Uint8Array<ArrayBuffer>, mime: string, name: string): FormData {
  const formulario = new FormData();
  formulario.append("messaging_product", "whatsapp");
  formulario.append("type", mime);
  formulario.append("file", new Blob([bytes as unknown as BlobPart], { type: mime }), name);
  return formulario;
}

/** El cuerpo de una plantilla aprobada (sirve fuera de la ventana de 24 h). Fuera del contrato. */
export function cuerpoPlantilla(destino: string, name: string, idioma: string, parametros: string[] = []): Record<string, unknown> {
  const components = parametros.length ? [{ type: "body", parameters: parametros.map((t) => ({ type: "text", text: t })) }] : [];
  return withRecipient({ messaging_product: "whatsapp", type: "template", template: { name: name, language: { code: idioma }, components } }, destino);
}

/** El cuerpo de «leído + escribiendo…» de un entrante. Fuera del contrato. */
export function cuerpoLeido(wamid: string): Record<string, unknown> {
  return { messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } };
}

// ─────────────────────────────────────────────────────────────── EL CABLE DEL CRM

/** Lo que sale de leer la petición `WaRequest` del CRM. */
export type DeSolicitud =
  | { tipo: "contenido"; contenido: Contenido; opciones: Pick<OpcionesSalida, "citar" | "enlace" | "idsOpcion" | "botonLista" | "wamidDe"> }
  | { tipo: "medio"; clase: Clase; pie: string | null; nombre: string | null; mime: string | null; contenido: string; citar: string | null }
  | { tipo: "plantilla"; nombre: string; idioma: string; parametros: string[] }
  | { tipo: "error"; error: string };

const CLASE_DE_PETICION: Record<string, Clase> = { imagen: "imagen", audio: "audio", video: "video", sticker: "sticker", documento: "documento" };

/**
 * LA PETICIÓN DEL CRM → `Contenido`. El CRM todavía habla `WaRequest` (botones, lista, enlace, medios…); esta es la
 * única función que lo conoce. Cuando el CRM hable el contrato (encargo `crm-mensaje-universal`), se borra con `WaRequest`.
 */
export function deSolicitudCrm(p: WaRequest): DeSolicitud {
  const citar = "citar" in p && p.citar ? p.citar : null;
  switch (p.tipo) {
    case "texto":
      return { tipo: "contenido", contenido: { texto: p.texto }, opciones: { citar } };
    case "botones": {
      const buttons = p.botones ?? [];
      const ids = Object.fromEntries(buttons.flatMap((b, i) => (b.id ? [[i + 1, b.id]] : [])));
      return { tipo: "contenido", contenido: { texto: p.texto, opciones: buttons.map((b) => ({ titulo: b.titulo })) }, opciones: { citar, idsOpcion: ids } };
    }
    case "lista": {
      const rows = (p.secciones ?? []).flatMap((s) => (s.filas ?? []).map((f) => ({ f, seccion: s.titulo ?? null })));
      const ids = Object.fromEntries(rows.flatMap(({ f }, i) => (f.id ? [[i + 1, f.id]] : [])));
      const options = rows.map(({ f, seccion }) => ({ titulo: f.titulo, ...(f.descripcion ? { descripcion: f.descripcion } : {}), ...(seccion ? { seccion } : {}) }));
      return { tipo: "contenido", contenido: { texto: p.texto, opciones: options }, opciones: { citar, idsOpcion: ids, ...(p.boton ? { botonLista: p.boton } : {}) } };
    }
    case "enlace": {
      const url = p.botones?.[0]?.url;
      if (!url) return { tipo: "error", error: "la peticion de enlace no trae url" };
      return { tipo: "contenido", contenido: { texto: p.texto || url }, opciones: { citar, enlace: url } };
    }
    case "ubicacion":
      return {
        tipo: "contenido",
        contenido: { ubicacion: { lat: Number(p.latitud), lng: Number(p.longitud), nombre: p.nombre, ...(p.direccion ? { direccion: p.direccion } : {}) } },
        opciones: { citar },
      };
    case "contacto":
      return { tipo: "contenido", contenido: { contactos: (p.telefonos ?? []).map((t) => ({ nombre: p.nombre, telefono: t })) }, opciones: { citar } };
    case "reaccion":
      // El contrato guarda ids nuestros (hasta 40 caracteres) y el de Meta es mas largo: va por fuera.
      return { tipo: "contenido", contenido: { reaccion: { idestino: "destino", emoji: p.emoji } }, opciones: { wamidDe: () => p.idMensaje } };
    case "plantilla":
      return { tipo: "plantilla", nombre: p.nombre, idioma: p.idioma, parametros: p.parametros ?? [] };
    case "imagen":
    case "audio":
    case "video":
    case "sticker":
    case "documento":
      return { tipo: "medio", clase: CLASE_DE_PETICION[p.tipo]!, pie: p.pie ?? null, nombre: p.nombre ?? null, mime: p.mime ?? null, contenido: p.contenido ?? "", citar };
    default:
      return { tipo: "error", error: `tipo de peticion desconocido: ${String((p as { tipo?: string }).tipo)}` };
  }
}
